import { useState, useEffect, useMemo, useRef } from "react";
import type { User, Course, CourseSchedule, Grade, InstructorEvaluation, Announcement, AcademicCalendarEvent } from "../types";
import { CampusDatabase, type RegistrationSlip } from "../services/api";
import { UniversityTopBar, AcademicFooter } from "./UniversityHeader";
import { FacilitiesTab } from "./FacilitiesTab";
import { AcademicAnalyticsPanel } from "./AcademicAnalyticsPanel";
import {
  Users, BookOpen, Calendar, TrendingUp, AlertTriangle, Layout, X, Check, RefreshCw,
  Sparkles, BarChart3, Award, Activity, ChevronRight, ChevronDown, Search,
  Zap, GraduationCap, Target, Radio, Cpu, Command, ArrowRight, CornerDownLeft,
  Hash, GripVertical, Layers, User as UserIcon, PartyPopper, CheckCircle2,
  AlertCircle, Sun, Sunset, Moon, Clock, Download, Send, Pin, Megaphone,
  TrendingDown, FileText, Lock, Unlock, Printer,
} from "lucide-react";
import { motion, AnimatePresence, animate, useMotionValue, useTransform } from "motion/react";
import confetti from "canvas-confetti";

type Tab = "overview" | "courses" | "schedule" | "faculty" | "evaluations" | "alerts" | "facilities" | "registration" | "analytics";
type InsightSeverity = "critical" | "warning" | "info";
type InsightAction = { kind: "tab"; target: string } | { kind: "board" };
type Insight = {
  id: string; severity: InsightSeverity; title: string; detail: string;
  icon: "unassigned" | "overload" | "idle" | "lowRating" | "lowPass";
  action?: InsightAction;
};
type FacultyWorkloadStatus = "Balanced" | "Overloaded" | "Unassigned";
type FacultySortField = "instructorName" | "creditHours" | "rating" | "weeklyHours";
interface FacultyWorkloadRow {
  key: string;
  instructorKey: string;
  instructorId: string;
  instructorName: string;
  courseId: string;
  courseCode: string;
  courseTitle: string;
  creditHours: number | null;
  rating: number | null;
  weeklyHours: number | null;
  weeklyHoursSource: string;
  status: FacultyWorkloadStatus;
}
type Circular = {
  id: string; title: string; body: string;
  audience: "Faculty" | "Students" | "Everyone";
  priority: "Normal" | "Urgent"; pinned: boolean; at: Date;
  recipientCount?: number; sentBy?: string;
};

type DataRecord = Record<string, unknown>;

const asDataRecord = (value: unknown): DataRecord =>
  value && typeof value === "object" ? value as DataRecord : {};

const firstField = (record: DataRecord, ...keys: string[]): unknown => {
  for (const key of keys) {
    if (record[key] !== undefined && record[key] !== null) return record[key];
  }
  return undefined;
};

const textField = (record: DataRecord, ...keys: string[]): string => {
  const value = firstField(record, ...keys);
  return value === undefined ? "" : String(value).trim();
};

const nonEmptyTextField = (record: DataRecord, ...keys: string[]): string => {
  for (const key of keys) {
    const value = record[key];
    if (value !== undefined && value !== null && String(value).trim()) return String(value).trim();
  }
  return "";
};

const numberField = (
  record: DataRecord,
  ...keys: string[]
): { value: number; key: string } | undefined => {
  for (const key of keys) {
    const raw = record[key];
    if (raw === undefined || raw === null || (typeof raw === "string" && raw.trim() === "")) continue;
    const value = Number(raw);
    if (Number.isFinite(value)) return { value, key };
  }
  return undefined;
};

const comparableId = (value: unknown): string => {
  const record = asDataRecord(value);
  const id = value && typeof value === "object"
    ? firstField(record, "id", "pk", "instructor_id", "instructorId", "course_id", "courseId")
    : value;
  return normId(typeof id === "string" || typeof id === "number" ? id : "").trim().toLowerCase();
};

const comparableName = (value: string): string => value.trim().toLowerCase().replace(/\s+/g, " ");

const timeDurationHours = (start: string, end: string): number | undefined => {
  const toMinutes = (time: string): number | undefined => {
    const match = time.trim().match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
    if (!match) return undefined;
    const hour = Number(match[1]);
    const minute = Number(match[2]);
    if (hour > 23 || minute > 59) return undefined;
    return hour * 60 + minute;
  };
  const startMinutes = toMinutes(start);
  const endMinutes = toMinutes(end);
  if (startMinutes === undefined || endMinutes === undefined || startMinutes === endMinutes) return undefined;
  const durationMinutes = endMinutes > startMinutes
    ? endMinutes - startMinutes
    : 24 * 60 - startMinutes + endMinutes;
  return durationMinutes / 60;
};
export function DepartmentHeadDashboard({ user, onLogout }: { user: User; onLogout: () => void }) {
  const [activeTab, setActiveTab] = useState<Tab>("overview");
  const [isMobileNavOpen, setIsMobileNavOpen] = useState(false);
  const [courses, setCourses] = useState<Course[]>([]);
  const [grades, setGrades] = useState<Grade[]>([]);
  const [instructors, setInstructors] = useState<User[]>([]);
  const [evaluations, setEvaluations] = useState<InstructorEvaluation[]>([]);
  const [students, setStudents] = useState<User[]>([]);
  const [loading, setLoading] = useState(true);
  const [reassigning, setReassigning] = useState<Course | null>(null);
  const [pickedInstructorId, setPickedInstructorId] = useState<string>("");
  const [saving, setSaving] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [isPaletteOpen, setIsPaletteOpen] = useState(false);
  const [isBoardOpen, setIsBoardOpen] = useState(false);

  const [selectedInstructor, setSelectedInstructor] = useState<User | null>(null);
  const [courseFilter, setCourseFilter] = useState<"all" | "unassigned" | "assigned">("all");
  const [courseSort, setCourseSort] = useState<"code" | "title" | "instructor">("code");
  const [courseSchedules, setCourseSchedules] = useState<CourseSchedule[]>([]);
  const [facultySearch, setFacultySearch] = useState("");
  const [facultyCourseFilter, setFacultyCourseFilter] = useState("all");
  const [facultyRatingFilter, setFacultyRatingFilter] = useState<"all" | "rated" | "4plus">("all");
  const [facultyStatusFilter, setFacultyStatusFilter] = useState<"all" | FacultyWorkloadStatus>("all");
  const [facultySort, setFacultySort] = useState<{ field: FacultySortField; direction: "asc" | "desc" }>({
    field: "instructorName",
    direction: "asc",
  });
  const [scheduleForm, setScheduleForm] = useState({
    courseId: "",
    room: "",
    dayOfWeek: "MONDAY",
    startTime: "",
    endTime: "",
    academicYear: String(user.academicYear || new Date().getFullYear()),
    semester: String(user.semester === 2 ? 2 : 1),
  });
  const [editingScheduleId, setEditingScheduleId] = useState<string | null>(null);
  const [savingSchedule, setSavingSchedule] = useState(false);
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  const [calendarEvents, setCalendarEvents] = useState<AcademicCalendarEvent[]>([]);
  const [toasts, setToasts] = useState<ToastShape[]>([]);
  const [now, setNow] = useState<Date>(new Date());
  const [registrationSlips, setRegistrationSlips] = useState<RegistrationSlip[]>([]);
  const [slipStatusSearch, setSlipStatusSearch] = useState("");
  const [slipStatusFilter, setSlipStatusFilter] = useState("all");
  const [slipStudentIds, setSlipStudentIds] = useState<string[]>([]);
  const [slipCourseIds, setSlipCourseIds] = useState<string[]>([]);
  const [slipCourseEdits, setSlipCourseEdits] = useState<Record<string, {
    title?: string;
    category?: string;
    credits?: number;
  }>>({});
  const [slipAcademicYear, setSlipAcademicYear] = useState(user.academicYear || new Date().getFullYear());
  const [slipSemester, setSlipSemester] = useState(user.semester === 2 ? 2 : 1);
  const [lockStudentId, setLockStudentId] = useState("");
  const [savingRegistration, setSavingRegistration] = useState(false);

  // R1-7: Board instructors memo — filtered to this dept or those already teaching here
  const boardInstructors = useMemo(() => {
    const dept = String(user.department || "").trim().toLowerCase();
    return instructors.filter(
      (i) =>
        !dept ||
        String(i.department || "").trim().toLowerCase() === dept ||
        courses.some((c) => normId(c.instructorId) === normId(i.id))
    );
  }, [instructors, courses, user.department]);

  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(id);
  }, []);

  const getGreeting = (d: Date) => {
    const h = d.getHours();
    if (h >= 5 && h < 12) return { text: "Good morning", icon: Sun };
    if (h >= 12 && h < 17) return { text: "Good afternoon", icon: Sun };
    if (h >= 17 && h < 21) return { text: "Good evening", icon: Sunset };
    return { text: "Good evening", icon: Moon };
  };

  const formatDate = (d: Date) =>
    d.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric" });

  const formatTime = (d: Date) =>
    d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", hour12: true });

  const pushToast = (toast: Omit<ToastShape, "id">) => {
    const id = `t_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const duration = toast.duration ?? (toast.action ? 7000 : 3500);
    setToasts((prev) => [...prev, { ...toast, id, duration }]);
    setTimeout(() => setToasts((prev) => prev.filter((t) => t.id !== id)), duration);
  };

  const dismissToast = (id: string) =>
    setToasts((prev) => prev.filter((t) => t.id !== id));

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setIsPaletteOpen((prev) => !prev);
        return;
      }
      if (e.key === "Escape") {
        setIsPaletteOpen(false);
        setIsBoardOpen(false);
        setSelectedInstructor(null);
        setReassigning(null);
        return;
      }
      const tag = (e.target as HTMLElement)?.tagName;
      const typing = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
      if (!typing && !e.metaKey && !e.ctrlKey && !e.altKey && /^[1-8]$/.test(e.key)) {
        setActiveTab(TAB_ORDER[Number(e.key) - 1]);
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);

  useEffect(() => { loadData(); }, []);

  const loadData = async () => {
    setLoading(true);
    try {
      const [coursesData, gradesData, usersData, evalsData, slipsData, announcementsData, calendarEventsData, schedulesData] = await Promise.all([
        CampusDatabase.getCourses().catch(() => []),
        CampusDatabase.getGrades().catch(() => []),
        CampusDatabase.getUsers().catch(() => []),
        CampusDatabase.getEvaluations().catch(() => []),
        CampusDatabase.getRegistrationSlips().catch(() => []),
        CampusDatabase.getAnnouncements().catch((error) => {
          console.error("Could not load announcements:", error);
          return [];
        }),
        CampusDatabase.getAcademicCalendarEvents().catch((error) => {
          console.error("Could not load academic calendar events:", error);
          return [];
        }),
        CampusDatabase.getCourseSchedules().catch((error) => {
          console.error("Could not load course schedules:", error);
          return [];
        }),
      ]);
      setCourses(Array.isArray(coursesData) ? coursesData : []);
      setGrades(Array.isArray(gradesData) ? gradesData : []);
      setStudents(Array.isArray(usersData) ? usersData.filter((u) => u.role === "STUDENT") : []);
      setRegistrationSlips(Array.isArray(slipsData) ? slipsData : []);
      setAnnouncements(Array.isArray(announcementsData) ? announcementsData : []);
      setCalendarEvents(Array.isArray(calendarEventsData) ? calendarEventsData : []);
      setCourseSchedules(Array.isArray(schedulesData) ? schedulesData : []);

      // E-1: department scoping guard
      // Client-side filtering is UX convenience only — the real gate is the
      // Django DepartmentScopedMixin (see api/mixins.py). If the API ever
      // returns cross-department instructors, we warn loudly instead of
      // silently trusting the payload.
      const dept = String(user.department || "").trim().toLowerCase();
      const rawInstructors = Array.isArray(usersData)
        ? usersData.filter((u) => u.role === "INSTRUCTOR")
        : [];
      if (dept) {
        const crossDept = rawInstructors.filter((u: any) => {
          const ud = String(u.department || "").trim().toLowerCase();
          return ud !== "" && ud !== dept;
        });
        if (crossDept.length > 0) {
          console.warn(
            `[security] API returned ${crossDept.length} instructor(s) outside ` +
            `"${user.department}". Enforce department scoping server-side via ` +
            `DepartmentScopedMixin. Client filtering is UX only, not security.`,
            crossDept.map((u: any) => `${u.fullName || u.id} (${u.department})`),
          );
          pushToast({
            type: "error",
            title: "Department scope warning",
            message: `API returned ${crossDept.length} instructor(s) outside ${user.department}. See console.`,
            duration: 8000,
          });
        }
      }

      setInstructors(rawInstructors);
      setEvaluations(Array.isArray(evalsData) ? evalsData : []);
    } catch (error) {
      console.error("Failed to load department data:", error);
    } finally {
      setLoading(false);
    }
  };

  const slipCourseRows = courses.map((course) => {
    const catalogTitle = course.courseTitle;
    const catalogCategory = course.category?.trim() || "Major Course";
    const catalogCredits = Number(course.creditHours) || 0;
    const edits = slipCourseEdits[course.id];
    const title = edits?.title ?? catalogTitle;
    const category = edits?.category ?? catalogCategory;
    const credits = edits?.credits ?? catalogCredits;
    return {
      ...course,
      catalogTitle,
      catalogCategory,
      catalogCredits,
      title,
      category,
      credits,
      edited: title !== catalogTitle || category !== catalogCategory || credits !== catalogCredits,
    };
  });
  const slipAvailableCourseRows = slipCourseRows.filter((course) =>
    !user.department || course.department.trim().toLowerCase() === user.department.trim().toLowerCase()
  );
  const selectedSlipCourses = slipAvailableCourseRows.filter((course) => slipCourseIds.includes(course.id));
  const selectedSlipTotalCredits = selectedSlipCourses.reduce((total, course) => total + course.credits, 0);
  const normalizedRegistrationSlips = registrationSlips.map((slip, index) => {
    const record = asDataRecord(slip);
    const rawItems = firstField(record, "items", "slipItems", "slip_items");
    const items = (Array.isArray(rawItems) ? rawItems : []).map((rawItem, itemIndex) => {
      const item = asDataRecord(rawItem);
      return {
        key: nonEmptyTextField(item, "courseId", "course_id", "id") || nonEmptyTextField(item, "courseCode", "course_code") || `${index}-${itemIndex}`,
        code: nonEmptyTextField(item, "courseCode", "course_code", "code"),
        title: nonEmptyTextField(item, "courseTitle", "course_title", "title"),
        category: nonEmptyTextField(item, "category", "courseCategory", "course_category"),
        credits: numberField(item, "creditHours", "credit_hours", "credits")?.value ?? 0,
      };
    });
    const year = numberField(record, "academicYear", "academic_year")?.value;
    const semester = nonEmptyTextField(record, "semester");
    const status = nonEmptyTextField(record, "status").toLowerCase().replace(/[\s-]+/g, "_") || "unknown";
    const suppliedTotal = numberField(record, "totalCredits", "total_credits")?.value;
    return {
      id: nonEmptyTextField(record, "id", "pk") || `slip-${index}`,
      studentName: nonEmptyTextField(record, "studentName", "student_name") || nonEmptyTextField(record, "studentIdentifier", "student_identifier") || "Unknown student",
      yearLabel: year === undefined ? "—" : formatAcademicYearRange(year),
      semester: semester ? `Semester ${semester}` : "—",
      items,
      totalCredits: suppliedTotal ?? items.reduce((total, item) => total + item.credits, 0),
      status,
    };
  });
  const filteredRegistrationSlips = normalizedRegistrationSlips.filter((slip) => {
    if (slipStatusFilter !== "all" && slip.status !== slipStatusFilter) return false;
    const query = slipStatusSearch.trim().toLowerCase();
    return !query || [
      slip.studentName,
      ...slip.items.flatMap((item) => [item.code, item.title]),
    ].some((value) => value.toLowerCase().includes(query));
  });
  const availableSlipStatuses = Array.from(new Set(normalizedRegistrationSlips.map((slip) => slip.status)));
  const slipStatusLabel = (status: string) => {
    const knownLabels: Record<string, string> = {
      submitted_to_student: "Submitted to student",
      submitted_to_registrar: "Submitted to registrar",
    };
    return knownLabels[status] || status.replace(/[_-]+/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
  };
  const slipStatusClass = (status: string) => {
    if (status === "approved") return "bg-emerald-100 text-emerald-800";
    if (status === "rejected") return "bg-rose-100 text-rose-800";
    if (status === "submitted_to_student" || status === "submitted_to_registrar") return "bg-blue-100 text-blue-800";
    if (status === "draft") return "bg-amber-100 text-amber-800";
    return "bg-slate-100 text-slate-700";
  };

  const updateSlipCourseEdit = (courseId: string, changes: {
    title?: string;
    category?: string;
    credits?: number;
  }) => {
    setSlipCourseEdits((current) => ({
      ...current,
      [courseId]: { ...current[courseId], ...changes },
    }));
  };
  const resetSlipCourseEdit = (courseId: string) => {
    setSlipCourseEdits((current) => {
      const next = { ...current };
      delete next[courseId];
      return next;
    });
  };

  const saveAndSendRegistrationSlips = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const selectedCourses = selectedSlipCourses;
    if (!slipStudentIds.length || !selectedCourses.length) {
      pushToast({ type: "error", title: "Incomplete slip", message: "Select at least one student and one course." });
      return;
    }
    if (selectedCourses.some((course) => !course.title.trim())) {
      pushToast({ type: "error", title: "Course title required", message: "Enter a title for every selected course." });
      return;
    }
    setSavingRegistration(true);
    try {
      const created = await CampusDatabase.createRegistrationSlips({
        studentIds: slipStudentIds,
        academicYear: Number(slipAcademicYear),
        semester: Number(slipSemester),
        items: selectedCourses.map((course) => ({
          courseId: course.id,
          title: course.title,
          category: course.category,
          creditHours: course.credits,
        })),
      });
      const sent = await Promise.all(
        created.map((slip) => CampusDatabase.sendRegistrationSlipToStudent(slip.id))
      );
      setRegistrationSlips((current) => [...sent, ...current]);
      setSlipStudentIds([]);
      setSlipCourseIds([]);
      pushToast({
        type: "success",
        title: "Registration slips sent",
        message: `${sent.length} slip${sent.length === 1 ? "" : "s"} sent to students.`,
      });
    } catch (error: any) {
      console.error("Could not create or send registration slips:", error);
      pushToast({
        type: "error",
        title: "Registration slip failed",
        message: error?.response?.data
          ? JSON.stringify(error.response.data)
          : error?.message || "Could not create or send the slips.",
      });
      try {
        setRegistrationSlips(await CampusDatabase.getRegistrationSlips());
      } catch (refreshError) {
        console.error("Could not refresh registration slips:", refreshError);
      }
    } finally {
      setSavingRegistration(false);
    }
  };

  const toggleSemesterLock = async (student: User) => {
    const locked = Boolean((student as User & { semesterRegistrationLocked?: boolean }).semesterRegistrationLocked);
    try {
      const result = await CampusDatabase.setSemesterRegistrationLock(
        student.id,
        !locked,
        Number(slipAcademicYear),
        Number(slipSemester),
      );
      setStudents((current) => current.map((item) =>
        item.id === student.id
          ? { ...item, semesterRegistrationLocked: result.locked } as User
          : item
      ));
      pushToast({
        type: "success",
        title: result.locked ? "Registration locked" : "Registration unlocked",
        message: `${student.fullName} · ${slipAcademicYear}, semester ${slipSemester}.`,
      });
    } catch (error: any) {
      console.error("Could not change semester registration lock:", error);
      pushToast({
        type: "error",
        title: "Lock update failed",
        message: error?.response?.data
          ? JSON.stringify(error.response.data)
          : error?.message || "Could not change the registration lock.",
      });
    }
  };

  const resetScheduleForm = () => {
    setScheduleForm({
      courseId: "",
      room: "",
      dayOfWeek: "MONDAY",
      startTime: "",
      endTime: "",
      academicYear: String(user.academicYear || new Date().getFullYear()),
      semester: String(user.semester === 2 ? 2 : 1),
    });
    setEditingScheduleId(null);
  };

  const submitCourseSchedule = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSavingSchedule(true);
    const wasEditing = Boolean(editingScheduleId);
    try {
      const payload = {
        courseId: scheduleForm.courseId,
        room: scheduleForm.room.trim(),
        dayOfWeek: scheduleForm.dayOfWeek,
        startTime: scheduleForm.startTime,
        endTime: scheduleForm.endTime,
        academicYear: Number(scheduleForm.academicYear),
        semester: Number(scheduleForm.semester),
      };
      const saved = editingScheduleId
        ? await CampusDatabase.updateCourseSchedule(editingScheduleId, payload)
        : await CampusDatabase.createCourseSchedule(payload);
      setCourseSchedules((current) => [
        saved,
        ...current.filter((item) => item.id !== saved.id),
      ]);
      resetScheduleForm();
      pushToast({
        type: "success",
        title: wasEditing ? "Schedule updated" : "Schedule created",
        message: `${saved.courseCode} · ${saved.dayOfWeek} ${saved.startTime}-${saved.endTime}.`,
      });
    } catch (error: any) {
      console.error("Could not save course schedule:", error);
      pushToast({
        type: "error",
        title: "Schedule save failed",
        message: error?.response?.data
          ? JSON.stringify(error.response.data)
          : error?.message || "Could not save the schedule.",
      });
    } finally {
      setSavingSchedule(false);
    }
  };

  const editCourseSchedule = (schedule: CourseSchedule) => {
    setScheduleForm({
      courseId: schedule.courseId,
      room: schedule.room,
      dayOfWeek: schedule.dayOfWeek,
      startTime: schedule.startTime.slice(0, 5),
      endTime: schedule.endTime.slice(0, 5),
      academicYear: String(schedule.academicYear),
      semester: String(schedule.semester),
    });
    setEditingScheduleId(schedule.id);
  };

  const removeCourseSchedule = async (schedule: CourseSchedule) => {
    if (!window.confirm(`Delete the ${schedule.courseCode} schedule in ${schedule.room}?`)) return;
    try {
      await CampusDatabase.deleteCourseSchedule(schedule.id);
      setCourseSchedules((current) => current.filter((item) => item.id !== schedule.id));
      if (editingScheduleId === schedule.id) resetScheduleForm();
      pushToast({ type: "success", title: "Schedule deleted", message: schedule.courseCode });
    } catch (error: any) {
      console.error("Could not delete course schedule:", error);
      pushToast({
        type: "error",
        title: "Schedule deletion failed",
        message: error?.response?.data
          ? JSON.stringify(error.response.data)
          : error?.message || "Could not delete the schedule.",
      });
    }
  };

  const gradingHandoff = useMemo(() => {
    return grades.reduce(
      (acc, g) => {
        const rec = g as Record<string, unknown>;
        const status = String(rec.status ?? "").toUpperCase();
        const isLocked = Boolean(rec.is_locked ?? rec.locked_at);
        if (isLocked || status === "APPROVED" || status === "LOCKED") {
          acc.approvedOrLocked += 1;
        } else if (status === "SUBMITTED" || status === "PENDING_REGISTRAR") {
          acc.submitted += 1;
        } else {
          acc.draft += 1;
        }
        return acc;
      },
      { submitted: 0, approvedOrLocked: 0, draft: 0 }
    );
  }, [grades]);

  const stats = useMemo(() => {
    const total = grades.length;
    const passed = grades.filter((g) => (g.totalGrade ?? 0) >= 50).length;
    const failed = total - passed;
    const passRate = total > 0 ? (passed / total) * 100 : 0;
    const failRate = total > 0 ? (failed / total) * 100 : 0;
    const avgGrade = total > 0 ? grades.reduce((s, g) => s + (g.totalGrade ?? 0), 0) / total : 0;

    // Real workload: credit hours, not course count
    const totalCredits = courses.reduce((s, c) => s + (Number(c.creditHours) || 0), 0);
    const avgLoad = instructors.length > 0 ? totalCredits / instructors.length : 0;

    // Unique students — a student is "at risk" if ANY grade < 50
    const studentGrades = new Map<string, { failed: boolean }>();
    grades.forEach((g: any) => {
      const sid = String(g.studentId ?? g.student_id ?? g.student ?? "");
      if (!sid) return;
      const prev = studentGrades.get(sid) ?? { failed: false };
      studentGrades.set(sid, {
        failed: prev.failed || (g.totalGrade ?? 0) < 50,
      });
    });
    const totalUniqueStudents = studentGrades.size;
    const atRiskStudents = Array.from(studentGrades.values()).filter((s) => s.failed).length;

    return {
      totalGrades: total, passed, failed, passRate, failRate,
      avgGrade, avgLoad, totalUniqueStudents, atRiskStudents,
    };
  }, [grades, courses, instructors.length]);

  const audienceCounts = useMemo(() => {
    const studentCount = students.length;
    const facultyCount = instructors.length;
    return { Faculty: facultyCount, Students: studentCount, Everyone: facultyCount + studentCount };
  }, [instructors, students]);

  const pulseMetrics = useMemo(() => {
    const passRate = stats.passRate;
    const IDEAL_LOAD = 3;
    const MAX_ACCEPTABLE_LOAD = 6;
    let loadHealth = 0;
    if (instructors.length > 0) {
      const totalCourses = courses.length;
      const avgLoad = totalCourses / instructors.length;
      loadHealth =
        avgLoad <= IDEAL_LOAD
          ? 100
          : Math.max(0, ((MAX_ACCEPTABLE_LOAD - avgLoad) / (MAX_ACCEPTABLE_LOAD - IDEAL_LOAD)) * 100);
    }
    const rated = evaluations.filter((e) => typeof e.overallRating === "number" && e.overallRating > 0);
    const avgRating = rated.length > 0 ? rated.reduce((s, e) => s + (e.overallRating || 0), 0) / rated.length : 0;
    const satisfaction = (avgRating / 5) * 100;
    const assigned = courses.filter((c) => c.instructorId || c.instructorName).length;
    const coverage = courses.length > 0 ? (assigned / courses.length) * 100 : 0;
    return {
      passRate: { value: passRate, label: "Pass Rate", suffix: "%" },
      loadHealth: { value: loadHealth, label: "Load Health", suffix: "%" },
          satisfaction: { value: satisfaction, label: "Satisfaction", suffix: "%", noData: rated.length === 0 },
      coverage: { value: coverage, label: "Coverage", suffix: "%" },
    };
  }, [stats.passRate, instructors.length, courses, evaluations]);

  // R1-1: openReassign uses normId
  const openReassign = (course: Course) => {
    setReassigning(course);
    const current = instructors.find((i) => normId(i.id) === normId(course.instructorId));
    setPickedInstructorId(current?.id ?? "");
  };

  // R1-2: handleSaveReassign stores normId(newInstructor.id)
  const handleSaveReassign = async () => {
    if (!reassigning || !pickedInstructorId) {
      pushToast({ type: "error", title: "No instructor selected", message: "Pick an instructor before confirming." });
      return;
    }
    setSaving(true);

    const targetCourseId = reassigning.id;
    const previousCourse = courses.find((c) => c.id === targetCourseId);

    try {
      const newInstructor = instructors.find((i) => i.id === pickedInstructorId);
      if (!newInstructor) throw new Error("Selected instructor not found.");
      const numericId = normId(newInstructor.id);

      setCourses((prev) =>
        prev.map((c) =>
          c.id === targetCourseId
            ? { ...c, instructorId: normId(newInstructor.id), instructorName: newInstructor.fullName }
            : c
        )
      );

      try {
        await CampusDatabase.updateCourse(targetCourseId, {
          instructor: Number(numericId) || numericId,
          instructor_name: newInstructor.fullName,
        });
      } catch (updateErr: any) {
        if (previousCourse) {
          setCourses((prev) =>
            prev.map((c) => (c.id === targetCourseId ? previousCourse : c))
          );
        }
        throw updateErr;
      }

      try {
        await CampusDatabase.addAuditLog(
          user.id, user.fullName, "DEPARTMENT_HEAD", "Reassign Faculty",
          "Course", targetCourseId,
          `Assigned ${newInstructor.fullName} to ${reassigning.courseCode}`
        );
      } catch (auditErr) {
        console.error("Audit log failed (assignment already saved):", auditErr);
        pushToast({
          type: "error", title: "Audit log failed",
          message: "Assignment saved, but audit log could not be written.",
        });
      }

      fireConfettiBurst();
      pushToast({
        type: "success", title: "Reassignment saved",
        message: `${newInstructor.fullName} → ${reassigning.courseCode}`,
      });

      setReassigning(null);
      setPickedInstructorId("");
    } catch (err: any) {
      const detail = err?.response?.data ? JSON.stringify(err.response.data) : err?.message || "Unknown error";
      pushToast({ type: "error", title: "Reassignment failed", message: detail });
    } finally {
      setSaving(false);
    }
  };
  // R1-3: boardReassign stores normId(newInstructor.id)
  const boardReassign = async (courseId: string, instructorId: string | null): Promise<boolean> => {
    const course = courses.find((c) => c.id === courseId);
    if (!course) return false;

    const previousCourse = course;
    const newInstructor = instructorId ? instructors.find((i) => i.id === instructorId) || null : null;

    setCourses((prev) =>
      prev.map((c) =>
        c.id === courseId
          ? {
              ...c,
              instructorId: newInstructor ? normId(newInstructor.id) : "",
              instructorName: newInstructor ? newInstructor.fullName : "",
            }
          : c
      )
    );

    try {
      if (newInstructor) {
        const numericId = normId(newInstructor.id);
        await CampusDatabase.updateCourse(courseId, {
          instructor: Number(numericId) || numericId,
          instructor_name: newInstructor.fullName,
        });
      } else {
        await CampusDatabase.updateCourse(courseId, { instructor: null, instructor_name: "" });
      }
    } catch (err: any) {
      setCourses((prev) =>
        prev.map((c) => (c.id === courseId ? previousCourse : c))
      );
      const detail = err?.response?.data ? JSON.stringify(err.response.data) : err?.message || "Unknown error";
      pushToast({ type: "error", title: "Reassignment failed", message: detail });
      return false;
    }

    try {
      await CampusDatabase.addAuditLog(
        user.id, user.fullName, "DEPARTMENT_HEAD", "Reassign Faculty (Board)",
        "Course", courseId,
        newInstructor
          ? `Assigned ${newInstructor.fullName} to ${course.courseCode}`
          : `Unassigned ${course.courseCode}`
      );
    } catch (auditErr) {
      console.error("Audit log failed (assignment already saved):", auditErr);
      pushToast({
        type: "error", title: "Audit log failed",
        message: "Assignment saved, but audit log could not be written.",
      });
    }

    fireConfettiBurst({ x: 0.8, y: 0.6, count: 45 });
    pushToast({
      type: "success",
      title: newInstructor ? "Instructor assigned" : "Course unassigned",
      message: newInstructor
        ? `${newInstructor.fullName} → ${course.courseCode}`
        : `${course.courseCode} moved to Unassigned`,
    });
    return true;
  };

  // R1-4: evaluationsByInstructor uses normId
  const evaluationsByInstructor = useMemo(() => {
    return instructors.map((inst) => {
      const instEvals = evaluations.filter((e) => normId(e.instructorId) === normId(inst.id));
      const avg = instEvals.length > 0
        ? instEvals.reduce((sum, e) => sum + (e.overallRating || 0), 0) / instEvals.length
        : null;
      return { instructor: inst, count: instEvals.length, average: avg };
    });
  }, [instructors, evaluations]);

  const facultyWorkloadRows = useMemo(() => {
    const department = comparableName(String(user.department || ""));
    const normalizedCourses = courses.map((course) => {
      const record = asDataRecord(course);
      const instructorRef = firstField(record, "instructorId", "instructor_id", "instructor");
      const instructorRecord = asDataRecord(instructorRef);
      const creditHours = numberField(record, "creditHours", "credit_hours")?.value;
      const lectureHours = numberField(record, "lectureHours", "lecture_hours")?.value;
      const labHours = numberField(record, "labHours", "lab_hours")?.value;
      return {
        id: comparableId(firstField(record, "id", "courseId", "course_id")),
        code: textField(record, "courseCode", "course_code"),
        title: textField(record, "courseTitle", "course_title"),
        department: textField(record, "department"),
        instructorId: comparableId(instructorRef)
          || comparableId(firstField(instructorRecord, "id", "pk")),
        instructorName: textField(record, "instructorName", "instructor_name")
          || textField(instructorRecord, "fullName", "full_name", "name"),
        creditHours: creditHours !== undefined && creditHours >= 0 ? creditHours : null,
        weeklyHours: numberField(record, "weeklyHours", "weekly_hours")?.value,
        weeklyLearningHours: numberField(record, "weeklyLearningHours", "weekly_learning_hours")?.value,
        lectureHours: lectureHours !== undefined && lectureHours >= 0 ? lectureHours : undefined,
        labHours: labHours !== undefined && labHours >= 0 ? labHours : undefined,
        academicYear: numberField(record, "academicYear", "academic_year")?.value,
        semester: textField(record, "semester"),
      };
    }).filter((course) =>
      course.id
      && (!department || !course.department || comparableName(course.department) === department)
    );
    const normalizedSchedules = courseSchedules.map((schedule) => {
      const record = asDataRecord(schedule);
      return {
        courseId: comparableId(firstField(record, "courseId", "course_id", "course")),
        instructorId: comparableId(firstField(record, "instructorId", "instructor_id")),
        academicYear: numberField(record, "academicYear", "academic_year")?.value,
        semester: textField(record, "semester"),
        startTime: textField(record, "startTime", "start_time"),
        endTime: textField(record, "endTime", "end_time"),
      };
    });
    const normalizedEvaluations = evaluations.map((evaluation) => {
      const record = asDataRecord(evaluation);
      const ratings = asDataRecord(firstField(record, "ratings"));
      const nestedRating = numberField(ratings, "overallRating", "overall_rating")?.value;
      const directRating = numberField(record, "overallRating", "overall_rating")?.value;
      const rating = nestedRating !== undefined && nestedRating > 0
        ? nestedRating
        : directRating !== undefined && directRating > 0 ? directRating : null;
      return {
        instructorId: comparableId(firstField(record, "instructorId", "instructor_id", "instructor")),
        instructorName: textField(record, "instructorName", "instructor_name"),
        courseId: comparableId(firstField(record, "courseId", "course_id", "course")),
        rating,
      };
    });

    return boardInstructors.flatMap((instructor, instructorIndex) => {
      const record = asDataRecord(instructor);
      const instructorId = comparableId(firstField(record, "id", "instructorId", "instructor_id"));
      const sourceName = textField(record, "fullName", "full_name", "name", "username");
      const instructorName = sourceName && sourceName.toLowerCase() !== "unknown user"
        ? sourceName
        : "Instructor name unavailable";
      const instructorNameKey = comparableName(instructorName);
      const instructorKey = instructorId || `faculty-${instructorIndex}`;
      const assignedCourses = normalizedCourses.filter((course) => {
        if (course.instructorId) return course.instructorId === instructorId;
        if (course.instructorName && comparableName(course.instructorName) === instructorNameKey) return true;
        return Boolean(instructorId) && normalizedSchedules.some((schedule) =>
          schedule.courseId === course.id && schedule.instructorId === instructorId
        );
      });
      const uniqueAssignedCourses = Array.from(
        new Map<string, (typeof normalizedCourses)[number]>(
          assignedCourses.map((course) => [course.id, course] as const),
        ).values(),
      );
      const apiWeeklyLearningField = numberField(
        record,
        "weekly_learning_hours",
        "weeklyLearningHours",
      );
      const apiWeeklyHoursField = numberField(
        record,
        "weekly_hours",
        "weeklyHours",
      );
      const apiWeeklyField = apiWeeklyLearningField && apiWeeklyLearningField.value >= 0
        ? apiWeeklyLearningField
        : apiWeeklyHoursField && apiWeeklyHoursField.value >= 0
        ? apiWeeklyHoursField
        : undefined;
      const apiWeeklyHours = apiWeeklyField?.value;
      const weeklyCourseHours = uniqueAssignedCourses.map((course) => {
        const courseLearningHours = numberField(course, "weekly_learning_hours", "weeklyLearningHours");
        const courseWeeklyHours = numberField(course, "weekly_hours", "weeklyHours");
        const courseApiHours = courseLearningHours && courseLearningHours.value >= 0
          ? courseLearningHours
          : courseWeeklyHours && courseWeeklyHours.value >= 0 ? courseWeeklyHours : undefined;
        if (courseApiHours && courseApiHours.value >= 0) {
          return {
            value: courseApiHours.value,
            source: courseApiHours.key === "weeklyLearningHours" || courseApiHours.key === "weekly_learning_hours"
              ? "course API weekly_learning_hours"
              : "course API weekly_hours",
          };
        }
        if (course.lectureHours !== undefined || course.labHours !== undefined) {
          return {
            value: (course.lectureHours ?? 0) + (course.labHours ?? 0),
            source: "course lecture/lab hours",
          };
        }
        const matchingSchedules = normalizedSchedules.filter((schedule) =>
          schedule.courseId === course.id
          && (!schedule.instructorId || schedule.instructorId === instructorId)
          && (!course.academicYear || !schedule.academicYear || course.academicYear === schedule.academicYear)
          && (!course.semester || !schedule.semester
            || comparableName(course.semester).replace(/\D/g, "") === comparableName(schedule.semester).replace(/\D/g, ""))
        );
        const durations = matchingSchedules.map((schedule) =>
          timeDurationHours(schedule.startTime, schedule.endTime)
        );
        return matchingSchedules.length > 0 && durations.every((duration) => duration !== undefined)
          ? {
              value: durations.reduce((sum, duration) => sum + (duration ?? 0), 0),
              source: "scheduled meeting durations",
            }
          : null;
      });
      const hasCompleteComputedHours = uniqueAssignedCourses.length > 0
        && weeklyCourseHours.every((value) => value !== null);
      const computedWeeklyHours = hasCompleteComputedHours
        ? weeklyCourseHours.reduce((sum, item) => sum + (item?.value ?? 0), 0)
        : null;
      const computedSources = new Set(
        weeklyCourseHours.filter(
          (value): value is { value: number; source: string } => value !== null,
        )
          .map((value) => value.source),
      );
      const weeklyHours = apiWeeklyHours ?? computedWeeklyHours;
      let weeklyHoursSource = "Unavailable: no weekly-hour value or assigned-course schedule exists.";
      if (apiWeeklyField) {
        weeklyHoursSource = `API ${apiWeeklyField.key === "weeklyLearningHours" || apiWeeklyField.key === "weekly_learning_hours"
          ? "weekly_learning_hours"
          : "weekly_hours"}`;
      } else if (hasCompleteComputedHours) {
        weeklyHoursSource = `Computed per assigned course using ${Array.from(computedSources).join(" and ")}.`;
      } else if (uniqueAssignedCourses.length > 0) {
        weeklyHoursSource = "Unavailable: at least one assigned course has no complete lecture/lab hours or scheduled time.";
      }
      const instructorEvaluations = normalizedEvaluations.filter((evaluation) =>
        (evaluation.instructorId && evaluation.instructorId === instructorId)
        || (!evaluation.instructorId
          && evaluation.instructorName
          && comparableName(evaluation.instructorName) === instructorNameKey)
      );
      const totalInstructorCredits = uniqueAssignedCourses.reduce(
        (sum, course) => sum + (course.creditHours ?? 0),
        0,
      );
      let status: FacultyWorkloadStatus = "Balanced";
      if (uniqueAssignedCourses.length === 0) {
        status = "Unassigned";
      } else if (totalInstructorCredits > 18 || (weeklyHours !== null && weeklyHours > 40)) {
        status = "Overloaded";
      }

      const rows = uniqueAssignedCourses.length > 0 ? uniqueAssignedCourses : [null];
      return rows.map((course) => {
        const instructorRatingValues = instructorEvaluations.flatMap((evaluation) =>
          evaluation.rating !== null
            ? [{ courseId: evaluation.courseId, rating: evaluation.rating }]
            : [],
        );
        const matchingCourseRatings = course
          ? instructorRatingValues.filter((evaluation) => evaluation.courseId === course.id)
          : [];
        const ratings = matchingCourseRatings.length > 0
          ? matchingCourseRatings.map((evaluation) => evaluation.rating)
          : instructorRatingValues.map((evaluation) => evaluation.rating);
        const rating = ratings.length > 0
          ? ratings.reduce((sum, value) => sum + value, 0) / ratings.length
          : null;
        return {
          key: `${instructorKey}-${course?.id || "unassigned"}`,
          instructorKey,
          instructorId,
          instructorName,
          courseId: course?.id || "",
          courseCode: course?.code || "",
          courseTitle: course?.title || "",
          creditHours: course?.creditHours ?? null,
          rating,
          weeklyHours,
          weeklyHoursSource,
          status,
        };
      });
    });
  }, [boardInstructors, courses, courseSchedules, evaluations, user.department]);

  const facultyCourseOptions = Array.from(new Map<string, { id: string; code: string; title: string }>(
    facultyWorkloadRows.filter((row) => row.courseId)
      .map((row) => [row.courseId, { id: row.courseId, code: row.courseCode, title: row.courseTitle }] as const),
  ).values()).sort((a, b) => `${a.code} ${a.title}`.localeCompare(`${b.code} ${b.title}`));
  const filteredFacultyRows = useMemo(() => {
    const query = facultySearch.trim().toLowerCase();
    const filtered = facultyWorkloadRows.filter((row) => {
      const matchesSearch = !query
        || row.instructorName.toLowerCase().includes(query)
        || row.courseCode.toLowerCase().includes(query)
        || row.courseTitle.toLowerCase().includes(query);
      const matchesCourse = facultyCourseFilter === "all" || row.courseId === facultyCourseFilter;
      const matchesRating = facultyRatingFilter === "all"
        || (facultyRatingFilter === "rated" && row.rating !== null)
        || (facultyRatingFilter === "4plus" && row.rating !== null && row.rating >= 4);
      const matchesStatus = facultyStatusFilter === "all" || row.status === facultyStatusFilter;
      return matchesSearch && matchesCourse && matchesRating && matchesStatus;
    });
    return filtered.sort((a, b) => {
      let result = 0;
      if (facultySort.field === "instructorName") {
        result = a.instructorName.localeCompare(b.instructorName);
      } else {
        const aValue = facultySort.field === "creditHours"
          ? a.creditHours
          : facultySort.field === "rating" ? a.rating : a.weeklyHours;
        const bValue = facultySort.field === "creditHours"
          ? b.creditHours
          : facultySort.field === "rating" ? b.rating : b.weeklyHours;
        if (aValue === null && bValue !== null) return 1;
        if (bValue === null && aValue !== null) return -1;
        result = (aValue ?? 0) - (bValue ?? 0);
      }
      if (result === 0) result = a.instructorName.localeCompare(b.instructorName)
        || a.courseCode.localeCompare(b.courseCode);
      return facultySort.direction === "asc" ? result : -result;
    });
  }, [facultyWorkloadRows, facultySearch, facultyCourseFilter, facultyRatingFilter, facultyStatusFilter, facultySort]);
  const facultySummary = useMemo(() => {
    const courseCredits = new Map<string, number | null>();
    const instructorWeeklyHours = new Map<string, number | null>();
    filteredFacultyRows.forEach((row) => {
      if (row.courseId && !courseCredits.has(row.courseId)) {
        courseCredits.set(row.courseId, row.creditHours);
      }
      if (!instructorWeeklyHours.has(row.instructorId || row.instructorKey)) {
        instructorWeeklyHours.set(row.instructorId || row.instructorKey, row.weeklyHours);
      }
    });
    const uniqueWeeklyHours = Array.from(instructorWeeklyHours.values());
    const uniqueCourseCredits = Array.from(courseCredits.values());
    return {
      creditHours: uniqueCourseCredits.every((credits) => credits !== null)
        ? uniqueCourseCredits.reduce((sum, credits) => sum + (credits ?? 0), 0)
        : null,
      weeklyHours: uniqueWeeklyHours.length > 0 && uniqueWeeklyHours.every((hours) => hours !== null)
        ? uniqueWeeklyHours.reduce((sum, hours) => sum + (hours ?? 0), 0)
        : null,
    };
  }, [filteredFacultyRows]);
  const toggleFacultySort = (field: FacultySortField) => {
    setFacultySort((current) => ({
        field,
        direction: current.field === field && current.direction === "asc" ? "desc" : "asc",
    }));
  };
  const exportFaculty = () => {
    downloadCSV(`faculty-workload-${new Date().toISOString().slice(0, 10)}.csv`, [
        ["Instructor Name", "Course Name", "Credit Hours", "Rating", "Weekly Learning Total Time (hours)", "Workload Status"],
        ...filteredFacultyRows.map((row) => [
          row.instructorName,
          [row.courseCode, row.courseTitle].filter(Boolean).join(" · ") || "—",
          row.creditHours ?? "—",
          row.rating === null ? "—" : row.rating.toFixed(1),
          row.weeklyHours ?? "—",
          row.status,
        ]),
        [
          "Totals / Summary",
          "",
          facultySummary.creditHours ?? "—",
          "",
          facultySummary.weeklyHours ?? "—",
          "",
        ],
    ]);
    window.print();
  };

  const insights = useMemo(
    () => buildInsights({ courses, instructors, grades, evaluations }),
    [courses, instructors, grades, evaluations]
  );

  const handleInsightAction = (a: InsightAction) => {
    if (a.kind === "board") setIsBoardOpen(true);
    else setActiveTab(a.target as Tab);
  };

  const isFree = (c: Course) => !c.instructorId && !c.instructorName;

  const filteredCourses = useMemo(() => {
    const q = searchQuery.toLowerCase();
    const list = courses.filter(
      (c) =>
        (c.courseCode.toLowerCase().includes(q) ||
          c.courseTitle.toLowerCase().includes(q) ||
          (c.instructorName || "").toLowerCase().includes(q)) &&
        (courseFilter === "all" || (courseFilter === "unassigned") === isFree(c))
    );
    const key = (c: Course) =>
      courseSort === "code" ? c.courseCode : courseSort === "title" ? c.courseTitle : c.instructorName || "~";
    return [...list].sort((a, b) => key(a).localeCompare(key(b)));
  }, [courses, searchQuery, courseFilter, courseSort]);

  const coursePerformance = useMemo(() => {
    return courses
      .map((c) => {
        const cg = grades.filter((g: any) => g.courseId != null && normId(g.courseId) === normId(c.id));
        if (cg.length === 0) return null;
        const passed = cg.filter((g) => (g.totalGrade ?? 0) >= 50).length;
        return {
          course: c, n: cg.length,
          rate: (passed / cg.length) * 100,
          avg: cg.reduce((s, g) => s + (g.totalGrade ?? 0), 0) / cg.length,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null)
      .sort((a, b) => a.rate - b.rate)
      .slice(0, 5);
  }, [courses, grades]);

  const exportCourses = () =>
    downloadCSV(`courses-${new Date().toISOString().slice(0, 10)}.csv`, [
      ["Code", "Title", "Credit Hours", "Instructor"],
      ...filteredCourses.map((c) => [c.courseCode, c.courseTitle, c.creditHours, c.instructorName || "Unassigned"]),
    ]);

  const scheduledCourseRows = courseSchedules;
  const scheduleContext = scheduledCourseRows.length > 0
    ? Array.from(new Set(scheduledCourseRows.map(
      (schedule) => `${schedule.academicYear} / Semester ${schedule.semester}`,
    ))).sort().join(" · ")
    : `${scheduleForm.academicYear} / Semester ${scheduleForm.semester}`;
  const formatScheduleDayTime = (schedule: CourseSchedule) =>
    `${schedule.dayOfWeek} · ${schedule.startTime.slice(0, 5)}–${schedule.endTime.slice(0, 5)}`;
  const exportScheduleAndPrint = () => {
    downloadCSV(`scheduled-courses-${new Date().toISOString().slice(0, 10)}.csv`, [
      ["Course Code", "Course Title", "Instructor", "Day & Time", "Room", "Academic Year", "Term"],
      ...scheduledCourseRows.map((schedule) => [
        schedule.courseCode,
        schedule.courseTitle,
        schedule.instructorName,
        formatScheduleDayTime(schedule),
        schedule.room,
        schedule.academicYear,
        `Semester ${schedule.semester}`,
      ]),
    ]);
    window.print();
  };

  const navItems: { id: Tab; label: string; shortLabel: string; Icon: typeof Layout }[] = [
    { id: "overview", label: "Department Overview", shortLabel: "Overview", Icon: Layout },
    { id: "courses", label: "Course Offerings", shortLabel: "Courses", Icon: BookOpen },
    { id: "schedule", label: "Course Schedule", shortLabel: "Schedule", Icon: Calendar },
    { id: "faculty", label: "Faculty & Workload", shortLabel: "Faculty", Icon: Users },
    { id: "evaluations", label: "Instructor Evaluations", shortLabel: "Evaluations", Icon: TrendingUp },
  ];
  const smartItems: { id: Tab; label: string; shortLabel: string; Icon: typeof Layout }[] = [
    { id: "analytics", label: "Reports & Analytics", shortLabel: "Reports", Icon: BarChart3 },
    { id: "registration", label: "Registration Slip", shortLabel: "Registration", Icon: FileText },
    { id: "alerts", label: "Broadcast Circulars", shortLabel: "Alerts", Icon: Radio },
    { id: "facilities", label: "Lab & Hall Facilities", shortLabel: "Facilities", Icon: Cpu },
  ];
  const registrationBadge = registrationSlips.filter(
    (slip) => slip.status === "draft" || slip.status === "rejected"
  ).length;

  const goToTab = (id: string) => { setActiveTab(id as Tab); setIsMobileNavOpen(false); };

  const handlePaletteAction = (action: { type: "tab" | "course" | "instructor" | "reassign"; id: string }) => {
    setIsPaletteOpen(false);
    if (action.type === "tab") { setActiveTab(action.id as Tab); return; }
    if (action.type === "reassign") {
      const course = courses.find((c) => c.id === action.id);
      if (course) { setActiveTab("courses"); openReassign(course); }
      return;
    }
    if (action.type === "course") {
      const course = courses.find((c) => c.id === action.id);
      if (course) { setActiveTab("courses"); setSearchQuery(course.courseCode); }
      return;
    }
    if (action.type === "instructor") {
      setActiveTab("faculty");
      setSelectedInstructor(instructors.find((i) => i.id === action.id) ?? null);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col font-sans" id="dept_head_dashboard_main">
      {activeTab === "faculty" && (
        <>
          <style>{`
            @media print {
              @page { margin: 14mm; }
              body * { visibility: hidden !important; }
              #department-faculty-workload-print,
              #department-faculty-workload-print * { visibility: visible !important; }
              #department-faculty-workload-print {
                display: block !important;
                position: absolute !important;
                top: 0 !important;
                left: 0 !important;
                width: 100% !important;
                padding: 0 !important;
                color: #111827 !important;
                background: #fff !important;
                font-family: Arial, sans-serif !important;
              }
              #department-faculty-workload-print table {
                width: 100%;
                border-collapse: collapse;
                font-size: 9pt;
              }
              #department-faculty-workload-print th,
              #department-faculty-workload-print td {
                border: 1px solid #9ca3af;
                padding: 6px;
                text-align: left;
              }
              #department-faculty-workload-print thead { display: table-header-group; }
              #department-faculty-workload-print tr { break-inside: avoid; }
            }
          `}</style>
          <div id="department-faculty-workload-print" className="hidden">
            <header style={{ textAlign: "center", marginBottom: "18px" }}>
              <h1 style={{ fontSize: "18pt", fontWeight: 700, margin: 0 }}>Mekdela Amba University</h1>
              <p style={{ fontSize: "11pt", margin: "8px 0 0" }}>
                Faculty &amp; Workload{user.department ? ` · ${user.department}` : ""}
              </p>
            </header>
            <table>
              <thead>
                <tr>
                  <th>Instructor Name</th>
                  <th>Course Name</th>
                  <th>Credit Hours</th>
                  <th>Rating</th>
                  <th>Weekly Learning Total Time</th>
                  <th>Workload Status</th>
                </tr>
              </thead>
              <tbody>
                {filteredFacultyRows.length === 0 ? (
                  <tr><td colSpan={6}>No faculty workload rows match the selected filters.</td></tr>
                ) : filteredFacultyRows.map((row) => (
                  <tr key={row.key}>
                    <td>{row.instructorName}</td>
                    <td>{[row.courseCode, row.courseTitle].filter(Boolean).join(" · ") || "—"}</td>
                    <td>{row.creditHours ?? "—"}</td>
                    <td>{row.rating === null ? "—" : row.rating.toFixed(1)}</td>
                    <td>{row.weeklyHours === null ? "—" : `${row.weeklyHours.toFixed(1)} h`}</td>
                    <td>{row.status}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <th colSpan={2}>Totals / Summary</th>
                  <td>{facultySummary.creditHours === null ? "—" : `${facultySummary.creditHours} credits`}</td>
                  <td>—</td>
                  <td>{facultySummary.weeklyHours === null ? "—" : `${facultySummary.weeklyHours.toFixed(1)} h`}</td>
                  <td>{filteredFacultyRows.length} rows</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </>
      )}
      {activeTab === "schedule" && (
        <>
          <style>{`
            @media print {
              @page { margin: 14mm; }
              body * { visibility: hidden !important; }
              #department-course-schedule-print,
              #department-course-schedule-print * { visibility: visible !important; }
              #department-course-schedule-print {
                display: block !important;
                position: absolute !important;
                top: 0 !important;
                left: 0 !important;
                width: 100% !important;
                padding: 0 !important;
                color: #111827 !important;
                background: #fff !important;
                font-family: Arial, sans-serif !important;
              }
              #department-course-schedule-print table {
                width: 100%;
                border-collapse: collapse;
                font-size: 10pt;
              }
              #department-course-schedule-print th,
              #department-course-schedule-print td {
                border: 1px solid #9ca3af;
                padding: 7px;
                text-align: left;
              }
              #department-course-schedule-print thead { display: table-header-group; }
              #department-course-schedule-print tr { break-inside: avoid; }
            }
          `}</style>
          <div id="department-course-schedule-print" className="hidden">
            <header style={{ textAlign: "center", marginBottom: "18px" }}>
              <h1 style={{ fontSize: "18pt", fontWeight: 700, margin: 0 }}>Mekdela Amba University</h1>
              <p style={{ fontSize: "11pt", margin: "8px 0 0" }}>Academic year / semester: {scheduleContext}</p>
            </header>
            <h2 style={{ fontSize: "13pt", fontWeight: 700, margin: "0 0 10px" }}>Scheduled Courses</h2>
            <table>
              <thead>
                <tr>
                  <th>Course Code</th>
                  <th>Course Title</th>
                  <th>Instructor</th>
                  <th>Day &amp; Time</th>
                  <th>Room</th>
                  <th>Year</th>
                  <th>Term</th>
                </tr>
              </thead>
              <tbody>
                {scheduledCourseRows.length === 0 ? (
                  <tr><td colSpan={7}>No course meetings have been scheduled.</td></tr>
                ) : scheduledCourseRows.map((schedule) => (
                  <tr key={schedule.id}>
                    <td>{schedule.courseCode}</td>
                    <td>{schedule.courseTitle}</td>
                    <td>{schedule.instructorName}</td>
                    <td>{formatScheduleDayTime(schedule)}</td>
                    <td>{schedule.room}</td>
                    <td>{schedule.academicYear}</td>
                    <td>Semester {schedule.semester}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      <UniversityTopBar
        user={user} onLogout={onLogout}
        portalTitle="Department Chair & Academic Council"
        portalSubtitle="College of Informatics • Department of Software Engineering"
        badgeText="DEPARTMENT HEAD" badgeType="faculty"
        onToggleMobileNav={() => setIsMobileNavOpen((prev) => !prev)}
        isMobileNavOpen={isMobileNavOpen}
      />

      <AnimatePresence>
        {isMobileNavOpen && (
          <div className="fixed inset-0 z-50 md:hidden">
            <motion.div
              initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
              onClick={() => setIsMobileNavOpen(false)}
              className="fixed inset-0 bg-slate-950/75 backdrop-blur-xs"
            />
            <motion.div
              initial={{ x: "-100%" }} animate={{ x: 0 }} exit={{ x: "-100%" }}
              transition={{ type: "spring", damping: 26, stiffness: 280 }}
              className="fixed inset-y-0 left-0 w-72 max-w-[85vw] bg-[#071526] text-slate-300 shadow-2xl flex flex-col border-r border-slate-800 overflow-hidden"
            >
              <div className="p-4 border-b border-slate-800/80 flex items-center justify-between bg-slate-950/60">
                <div className="flex items-center space-x-2.5">
                  <div className="w-9 h-9 rounded-xl bg-purple-500/20 border border-purple-500/40 flex items-center justify-center text-purple-300 font-bold">
                    {user.fullName.charAt(0)}
                  </div>
                  <div className="min-w-0">
                    <h4 className="text-xs font-bold text-white truncate">{user.fullName}</h4>
                    <p className="text-[10px] font-mono text-amber-400 font-bold">DEPT HEAD</p>
                  </div>
                </div>
                <button
                  type="button" onClick={() => setIsMobileNavOpen(false)}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition"
                  aria-label="Close menu"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <nav className="p-3 flex-1 overflow-y-auto space-y-1">
                <div className="pb-1 px-2">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Academic Management</span>
                </div>
                {navItems.map(({ id, label, Icon }) => (
                  <button
                    key={id} onClick={() => goToTab(id)}
                    className={`w-full flex items-center space-x-3 px-3.5 py-2.5 rounded-xl text-xs font-medium transition ${
                      activeTab === id
                        ? "bg-primary text-white border border-amber-400/20 shadow-xs"
                        : "text-slate-400 hover:bg-slate-800/60 hover:text-slate-200"
                    }`}
                  >
                    <Icon className="w-4 h-4 text-amber-400" />
                    <span>{label}</span>
                  </button>
                ))}
                <div className="pt-2 pb-1 px-2">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Smart Operations</span>
                </div>
                {smartItems.map(({ id, label, Icon }) => (
                  <button
                    key={id} onClick={() => goToTab(id)}
                    className={`w-full flex items-center space-x-3 px-3.5 py-2.5 rounded-xl text-xs font-medium transition ${
                      activeTab === id
                        ? "bg-primary text-white border border-amber-400/20 shadow-xs"
                        : "text-slate-400 hover:bg-slate-800/60 hover:text-slate-200"
                    }`}
                  >
                    <Icon className={`w-4 h-4 ${id === "alerts" ? "text-red-400" : "text-amber-400"}`} />
                    <span>{label}</span>
                    {id === "registration" && registrationBadge > 0 && (
                      <span className="ml-auto min-w-5 rounded-full bg-rose-500 px-1.5 py-0.5 text-center text-[10px] font-bold text-white">{registrationBadge}</span>
                    )}
                  </button>
                ))}
              </nav>

              <div className="p-3 border-t border-slate-800/80 bg-slate-950/60 text-xs font-mono text-slate-400">
                <p>Staff ID: <span className="text-amber-400">{user.staffId || "DH101"}</span></p>
                <p className="text-[10px] text-slate-500 pt-1 border-t border-slate-800/50">Status: Department Chair</p>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      <div className="md:hidden sticky top-[48px] sm:top-[57px] z-30 bg-[#071526] border-b border-slate-800/90 px-2 py-1.5 overflow-x-auto flex items-center space-x-1.5 shadow-md shrink-0 scrollbar-none">
        {[...navItems, ...smartItems].map(({ id, shortLabel, Icon }) => (
          <button
            key={id} onClick={() => setActiveTab(id)}
            className={`flex items-center space-x-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition shrink-0 active:scale-95 ${
              activeTab === id
                ? "bg-primary text-white border border-amber-400/40 shadow-xs"
                : "bg-slate-900/60 text-slate-300 hover:bg-slate-800 border border-slate-800"
            }`}
          >
            <Icon className={`w-3.5 h-3.5 ${activeTab === id ? "text-amber-300" : "text-amber-400/80"}`} />
            <span>{shortLabel}</span>
            {id === "registration" && registrationBadge > 0 && (
              <span className="rounded-full bg-rose-500 px-1.5 text-[9px] font-bold text-white">{registrationBadge}</span>
            )}
          </button>
        ))}
      </div>

      <div className="flex-1 flex min-w-0">
        <aside className="hidden md:flex md:w-64 bg-[#071526] text-slate-300 flex-col border-r border-slate-800/80 shrink-0">
          <div className="p-4 border-b border-slate-800/80 bg-slate-950/40 flex items-center space-x-3">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-purple-500 to-indigo-600 flex items-center justify-center text-white font-bold text-sm shadow-md">
              {user.fullName.charAt(0)}
            </div>
            <div className="min-w-0">
              <h4 className="text-xs font-bold text-white truncate">{user.fullName}</h4>
              <p className="text-[10px] font-mono text-amber-400 font-bold">DEPT OF SOFTWARE ENG.</p>
            </div>
          </div>
          <nav className="p-3.5 flex-1 space-y-1">
            <div className="pb-1 px-2">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Academic Management</span>
            </div>
            {navItems.map(({ id, label, Icon }) => (
              <button
                key={id} onClick={() => setActiveTab(id)}
                className={`w-full flex items-center space-x-3 px-3.5 py-2.5 rounded-xl text-xs sm:text-sm font-medium transition ${
                  activeTab === id
                    ? "bg-primary text-white border border-amber-400/20 shadow-xs"
                    : "text-slate-400 hover:bg-slate-800/60 hover:text-slate-200"
                }`}
              >
                <Icon className="w-4 h-4 text-amber-400" />
                <span>{label}</span>
              </button>
            ))}
            <div className="pt-3 pb-1 px-2">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Smart Operations</span>
            </div>
            {smartItems.map(({ id, label, Icon }) => (
              <button
                key={id} onClick={() => setActiveTab(id)}
                className={`w-full flex items-center space-x-3 px-3.5 py-2.5 rounded-xl text-xs sm:text-sm font-medium transition ${
                  activeTab === id
                    ? "bg-primary text-white border border-amber-400/20 shadow-xs"
                    : "text-slate-400 hover:bg-slate-800/60 hover:text-slate-200"
                }`}
              >
                <Icon className={`w-4 h-4 ${id === "alerts" ? "text-red-400" : "text-amber-400"}`} />
                <span>{label}</span>
                {id === "registration" && registrationBadge > 0 && (
                  <span className="ml-auto min-w-5 rounded-full bg-rose-500 px-1.5 py-0.5 text-center text-[10px] font-bold text-white">{registrationBadge}</span>
                )}
              </button>
            ))}
          </nav>
          <div className="p-4 border-t border-slate-800/80 bg-slate-950/60 text-xs font-mono text-slate-400 space-y-1">
            <p>Staff ID: <span className="text-amber-400">{user.staffId || "DH101"}</span></p>
            <p>College: Informatics</p>
            <p className="text-[10px] text-slate-500 pt-1 border-t border-slate-800/50">Status: Department Chair</p>
          </div>
        </aside>

        <main className="flex-1 overflow-y-auto min-w-0">
          <div className="relative overflow-hidden bg-gradient-to-br from-[#071526] via-[#0b2136] to-[#0d2942]">
            <div className="absolute -top-40 -left-40 w-[500px] h-[500px] bg-blue-500/20 rounded-full blur-3xl pointer-events-none" />
            <div className="absolute -top-20 right-0 w-[400px] h-[400px] bg-amber-500/10 rounded-full blur-3xl pointer-events-none" />

            <div className="relative px-4 sm:px-6 md:px-8 pt-8 pb-20">
              <motion.div
                initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.6 }}
                className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-8"
              >
                <div className="space-y-3 max-w-2xl">
                  <div className="inline-flex items-center space-x-2 px-3 py-1 rounded-full bg-white/10 border border-white/20 backdrop-blur-sm text-[11px] font-mono font-bold text-amber-300 tracking-wider">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                    <span>ACADEMIC YEAR {academicYearLabel()} • SEMESTER II</span>
                  </div>
                  {(() => {
                    const { text, icon: GreetIcon } = getGreeting(now);
                    return (
                      <div className="space-y-1.5">
                        <div className="flex items-center space-x-2">
                          <GreetIcon className="w-5 h-5 sm:w-6 sm:h-6 text-amber-300" />
                          <h1 className="text-2xl sm:text-3xl lg:text-4xl font-display font-black text-white tracking-tight leading-tight">
                            {text},{" "}
                            <span className="bg-gradient-to-r from-amber-300 via-amber-200 to-amber-400 bg-clip-text text-transparent">
                              {user.fullName.split(" ")[0]}
                            </span>
                          </h1>
                        </div>
                        <div className="flex items-center space-x-2 text-[11px] sm:text-xs font-mono text-slate-300/90">
                          <Clock className="w-3.5 h-3.5 text-slate-400" />
                          <span>{formatDate(now)}</span>
                          <span className="text-slate-500">·</span>
                          <span className="tabular-nums">{formatTime(now)}</span>
                        </div>
                      </div>
                    );
                  })()}
                  <p className="text-slate-300/90 text-sm leading-relaxed">
                    Here&apos;s your department at a glance — real-time academic intelligence in one view.
                  </p>
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    {insights.length > 0 ? (
                      <span className="inline-flex items-center space-x-1.5 px-2.5 py-1 rounded-lg bg-white/10 border border-white/20 text-[11px] font-mono font-bold text-amber-200">
                        <span className="w-1.5 h-1.5 rounded-full bg-amber-400 animate-pulse" />
                        <span>{insights.length} signal{insights.length !== 1 ? "s" : ""} need{insights.length === 1 ? "s" : ""} attention</span>
                      </span>
                    ) : (
                      <span className="inline-flex items-center space-x-1.5 px-2.5 py-1 rounded-lg bg-emerald-500/15 border border-emerald-400/40 text-[11px] font-mono font-bold text-emerald-200">
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                        <span>All clear</span>
                      </span>
                    )}
                    {(() => {
                      const un = courses.filter((c) => !c.instructorId && !c.instructorName).length;
                      return un > 0 ? (
                        <span className="inline-flex items-center space-x-1.5 px-2.5 py-1 rounded-lg bg-red-500/15 border border-red-400/40 text-[11px] font-mono font-bold text-red-200">
                          <BookOpen className="w-3 h-3" />
                          <span>{un} course{un !== 1 ? "s" : ""} unassigned</span>
                        </span>
                      ) : null;
                    })()}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <motion.button
                      onClick={loadData} disabled={loading}
                      whileHover={{ scale: 1.03 }} whileTap={{ scale: 0.97 }}
                      className="inline-flex items-center space-x-2 px-4 py-2.5 rounded-xl bg-white/10 hover:bg-white/20 border border-white/20 backdrop-blur-md text-white text-xs font-bold transition disabled:opacity-50"
                    >
                      <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} />
                      <span>{loading ? "Syncing…" : "Sync Data"}</span>
                    </motion.button>
                    {(() => {
                      const un = courses.filter((c) => !c.instructorId && !c.instructorName).length;
                      return un > 0 ? (
                        <motion.button
                          onClick={() => setIsBoardOpen(true)}
                          whileHover={{ scale: 1.03 }} whileTap={{ scale: 0.97 }}
                          className="inline-flex items-center space-x-2 px-4 py-2.5 rounded-xl bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-400 hover:to-orange-400 text-white text-xs font-bold shadow-lg shadow-amber-500/30 transition"
                        >
                          <Layers className="w-4 h-4" />
                          <span>Open Board</span>
                          <ArrowRight className="w-3.5 h-3.5" />
                        </motion.button>
                      ) : null;
                    })()}
                    <motion.button
                      onClick={() => {
                        const el = document.getElementById("smart-insights-panel");
                        el?.scrollIntoView({ behavior: "smooth", block: "start" });
                      }}
                      whileHover={{ scale: 1.03 }} whileTap={{ scale: 0.97 }}
                      className="inline-flex items-center space-x-2 px-4 py-2.5 rounded-xl bg-white/10 hover:bg-white/20 border border-white/20 backdrop-blur-md text-white text-xs font-bold transition"
                    >
                      <Zap className="w-4 h-4 text-amber-300" />
                      <span>View Insights</span>
                    </motion.button>
                  </div>
                </div>

                <PulseGaugesGrid
                  loading={loading}
                  metrics={[
                    { value: pulseMetrics.passRate.value, label: pulseMetrics.passRate.label, suffix: pulseMetrics.passRate.suffix, accent: "emerald" },
                    { value: pulseMetrics.loadHealth.value, label: pulseMetrics.loadHealth.label, suffix: pulseMetrics.loadHealth.suffix, accent: "blue" },
                                     { value: pulseMetrics.satisfaction.value, label: pulseMetrics.satisfaction.label, suffix: pulseMetrics.satisfaction.suffix, accent: "amber", noData: pulseMetrics.satisfaction.noData },
                    { value: pulseMetrics.coverage.value, label: pulseMetrics.coverage.label, suffix: pulseMetrics.coverage.suffix, accent: "violet" },
                  ]}
                />
              </motion.div>
            </div>

            <div className="absolute bottom-0 left-0 right-0 h-16 bg-slate-50 rounded-t-[3rem]" />
          </div>

          <div className="px-4 sm:px-6 md:px-8 -mt-16 relative z-10">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <StatCard icon={Users} label="Faculty Members" value={String(instructors.length)}
                sub={`${stats.avgLoad.toFixed(1)} avg credit hrs`} accent="from-blue-500 to-indigo-600" delay={0.05} loading={loading} />
              <StatCard icon={BookOpen} label="Active Courses" value={String(courses.length)}
                sub="Current catalogue" accent="from-violet-500 to-purple-600" delay={0.1} loading={loading} />
              <StatCard icon={Target} label="Pass Rate" value={`${stats.passRate.toFixed(1)}%`}
                sub={`${stats.passed} of ${stats.totalGrades} grade records`} accent="from-emerald-500 to-teal-600" delay={0.15} loading={loading} />
              <StatCard icon={AlertTriangle} label="At-Risk Students" value={String(stats.atRiskStudents)}
                sub={`of ${stats.totalUniqueStudents} unique students`} accent="from-amber-500 to-orange-600" delay={0.2} loading={loading} />
            </div>
          </div>

          <div className="px-4 sm:px-6 md:px-8 py-8 space-y-8">
            <AnimatePresence mode="wait">
              {activeTab === "overview" && (
                <motion.div
                  key="overview"
                  initial={{ opacity: 0, y: 15 }} animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -15 }} transition={{ duration: 0.35 }}
                  className="space-y-6"
                >
                  {loading ? <OverviewSkeleton /> : (
                    <>
                      <div id="smart-insights-panel" className="scroll-mt-24">
                        <SmartInsights insights={insights} onAction={handleInsightAction} />
                      </div>

                      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 space-y-5">
                        <div className="flex items-center justify-between">
                          <div className="flex items-center space-x-2">
                            <BarChart3 className="w-5 h-5 text-primary" />
                            <h3 className="font-display font-bold text-slate-900">Department Grade Distribution</h3>
                          </div>
                          <span className="text-[11px] font-mono text-slate-400">{stats.totalGrades} records</span>
                        </div>
                        <div className="space-y-3">
                          <DistributionBar label="Passed (≥ 50%)" value={stats.passed} total={stats.totalGrades} color="bg-gradient-to-r from-emerald-400 to-teal-500" />
                          <DistributionBar label="At Risk (< 50%)" value={stats.failed} total={stats.totalGrades} color="bg-gradient-to-r from-amber-400 to-orange-500" />
                        </div>
                        <div className="grid grid-cols-3 gap-4 pt-2">
                          <MiniStat icon={Award} label="Avg Grade" value={`${stats.avgGrade.toFixed(1)}%`} />
                          <MiniStat icon={GraduationCap} label="Distinctions" value={String(grades.filter((g) => (g.totalGrade ?? 0) >= 85).length)} />
                          <MiniStat icon={Activity} label="Evaluations" value={String(evaluations.length)} />
                        </div>
                        <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono">
                          <span className="text-slate-500">Registrar handoff (read-only):</span>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="px-2 py-0.5 rounded-md bg-amber-50 text-amber-800 border border-amber-200">
                              Submitted: {gradingHandoff.submitted}
                            </span>
                            <span className="px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-800 border border-emerald-200">
                              Approved/Locked: {gradingHandoff.approvedOrLocked}
                            </span>
                            <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-600 border border-slate-200">
                              Draft: {gradingHandoff.draft}
                            </span>
                          </div>
                        </div>
                      </div>

                      {/* C-1: Lowest-Performing Courses */}
                      {coursePerformance.length > 0 && (
                        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 space-y-4">
                          <div className="flex items-center justify-between">
                            <div className="flex items-center space-x-2">
                              <TrendingDown className="w-5 h-5 text-red-500" />
                              <div>
                                <h3 className="font-display font-bold text-slate-900">Lowest-Performing Courses</h3>
                                <p className="text-[10px] font-mono text-slate-400">
                                  Sorted by pass rate · courses with at least 1 grade record
                                </p>
                              </div>
                            </div>
                            <button
                              onClick={() => setActiveTab("courses")}
                              className="text-[11px] font-bold text-primary hover:underline flex items-center space-x-1"
                            >
                              <span>View all</span>
                              <ChevronRight className="w-3 h-3" />
                            </button>
                          </div>
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                            {coursePerformance.map(({ course, n, rate, avg }) => (
                              <div
                                key={course.id}
                                className="flex items-start justify-between gap-3 p-3 rounded-xl bg-slate-50 border border-slate-100"
                              >
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center space-x-2">
                                    <span className="text-[10px] font-mono font-bold text-primary">
                                      {course.courseCode}
                                    </span>
                                    <span className="text-[10px] font-mono text-slate-400">
                                      {n} grade{n !== 1 ? "s" : ""}
                                    </span>
                                  </div>
                                  <p className="text-sm font-semibold text-slate-800 truncate mt-0.5">
                                    {course.courseTitle}
                                  </p>
                                  <div className="mt-1.5 h-1.5 rounded-full bg-slate-200 overflow-hidden">
                                    <motion.div
                                      initial={{ width: 0 }}
                                      animate={{ width: `${Math.min(100, rate)}%` }}
                                      transition={{ duration: 0.8, ease: "easeOut" }}
                                      className={`h-full rounded-full ${
                                        rate < 40
                                          ? "bg-gradient-to-r from-red-400 to-rose-500"
                                          : rate < 60
                                          ? "bg-gradient-to-r from-amber-400 to-orange-500"
                                          : "bg-gradient-to-r from-emerald-400 to-teal-500"
                                      }`}
                                    />
                                  </div>
                                </div>
                                <div className="shrink-0 text-right">
                                  <span
                                    className={`inline-flex items-center px-2 py-1 rounded-lg border text-[10px] font-mono font-bold ${
                                      rate < 40
                                        ? "bg-red-50 text-red-700 border-red-200"
                                        : rate < 60
                                        ? "bg-amber-50 text-amber-700 border-amber-200"
                                        : "bg-emerald-50 text-emerald-700 border-emerald-200"
                                    }`}
                                  >
                                    {rate.toFixed(0)}%
                                  </span>
                                  <p className="text-[10px] font-mono text-slate-400 mt-1">
                                    avg {avg.toFixed(1)}%
                                  </p>
                                </div>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                        {/* R1-5: Top Workload uses normId */}
                        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 space-y-4">
                          <div className="flex items-center justify-between">
                            <h3 className="font-display font-bold text-slate-900">Top Workload</h3>
                            <button onClick={() => setActiveTab("faculty")} className="text-[11px] font-bold text-primary hover:underline flex items-center space-x-1">
                              <span>View all</span><ChevronRight className="w-3 h-3" />
                            </button>
                          </div>
                          <div className="space-y-3">
                            {instructors
                              .map((inst) => ({
                                inst,
                                load: courses.filter((c) => normId(c.instructorId) === normId(inst.id)).length,
                              }))
                              .sort((a, b) => b.load - a.load)
                              .slice(0, 4)
                              .map(({ inst, load }) => (
                                <div key={inst.id} className="flex items-center justify-between py-2.5 border-b border-slate-100 last:border-0">
                                  <div className="flex items-center space-x-3">
                                    <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-blue-500 to-indigo-600 flex items-center justify-center text-white text-xs font-bold">
                                      {inst.fullName.charAt(0)}
                                    </div>
                                    <div>
                                      <span className="block text-sm font-semibold text-slate-800">{inst.fullName}</span>
                                      <span className="block text-[11px] text-slate-400 font-mono">{inst.specialization || "Faculty"}</span>
                                    </div>
                                  </div>
                                  <LoadPill load={load} />
                                </div>
                              ))}
                            {instructors.length === 0 && (
                              <p className="text-xs text-slate-400 text-center py-6">No instructors yet.</p>
                            )}
                          </div>
                        </div>

                        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 space-y-4">
                          <div className="flex items-center justify-between">
                            <h3 className="font-display font-bold text-slate-900">Highest Rated Instructors</h3>
                            <button onClick={() => setActiveTab("evaluations")} className="text-[11px] font-bold text-primary hover:underline flex items-center space-x-1">
                              <span>View all</span><ChevronRight className="w-3 h-3" />
                            </button>
                          </div>
                          <div className="space-y-3">
                            {evaluationsByInstructor
                              .filter((e) => e.average != null)
                              .sort((a, b) => (b.average ?? 0) - (a.average ?? 0))
                              .slice(0, 4)
                              .map(({ instructor, average, count }) => (
                                <div key={instructor.id} className="flex items-center justify-between py-2.5 border-b border-slate-100 last:border-0">
                                  <div className="flex items-center space-x-3">
                                    <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-amber-400 to-orange-500 flex items-center justify-center text-white text-xs font-bold">
                                      {instructor.fullName.charAt(0)}
                                    </div>
                                    <div>
                                      <span className="block text-sm font-semibold text-slate-800">{instructor.fullName}</span>
                                      <span className="block text-[11px] text-slate-400 font-mono">{count} evaluation{count !== 1 ? "s" : ""}</span>
                                    </div>
                                  </div>
                                  <span className="inline-flex items-center space-x-1 px-2.5 py-1 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 font-bold text-xs">
                                    <Sparkles className="w-3 h-3" />
                                    <span>{(average ?? 0).toFixed(2)}</span>
                                  </span>
                                </div>
                              ))}
                            {evaluationsByInstructor.filter((e) => e.average != null).length === 0 && (
                              <p className="text-xs text-slate-400 text-center py-6">No evaluations yet.</p>
                            )}
                          </div>
                        </div>
                      </div>
                    </>
                  )}
                </motion.div>
              )}

              {activeTab === "courses" && (
                <motion.div
                  key="courses"
                  initial={{ opacity: 0, y: 15 }} animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -15 }} transition={{ duration: 0.35 }}
                  className="space-y-5"
                >
                  <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
                    <div>
                      <h2 className="text-2xl font-display font-bold text-slate-900">Course Offerings</h2>
                      <p className="text-sm text-slate-500">{courses.length} courses • {instructors.length} instructors</p>
                    </div>
                    <div className="flex items-center gap-2 w-full sm:w-auto flex-wrap">
                      <ExportButton onClick={exportCourses} />
                      <motion.button
                        whileHover={{ scale: 1.02 }} whileTap={{ scale: 0.98 }}
                        onClick={() => setIsBoardOpen(true)}
                        className="inline-flex items-center space-x-2 px-4 py-2.5 rounded-xl bg-gradient-to-r from-primary to-indigo-600 text-white text-xs font-bold shadow-md shadow-primary/30 hover:shadow-lg transition shrink-0"
                      >
                        <Layers className="w-4 h-4" />
                        <span>Reassign Board</span>
                      </motion.button>
                      <button
                        onClick={() => setIsPaletteOpen(true)}
                        className="flex-1 sm:flex-none sm:w-56 flex items-center justify-between px-4 py-2.5 rounded-xl border border-slate-200 bg-white text-sm text-slate-500 hover:border-primary/40 hover:shadow-sm transition group"
                      >
                        <span className="flex items-center space-x-2">
                          <Search className="w-4 h-4 text-slate-400" />
                          <span>Search…</span>
                        </span>
                        <kbd className="hidden sm:inline-flex items-center space-x-0.5 px-1.5 py-0.5 rounded-md border border-slate-200 bg-slate-50 text-[10px] font-mono font-bold text-slate-500 group-hover:border-primary/30">
                          <Command className="w-2.5 h-2.5" /><span>K</span>
                        </kbd>
                      </button>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2">
                      {([
                        ["all", "All", courses.length],
                        ["unassigned", "Unassigned", courses.filter(isFree).length],
                        ["assigned", "Assigned", courses.filter((c) => !isFree(c)).length],
                      ] as const).map(([id, label, n]) => (
                        <button
                          key={id} onClick={() => setCourseFilter(id)}
                          className={`px-3.5 py-1.5 rounded-full text-xs font-bold border transition ${
                            courseFilter === id
                              ? "bg-primary text-white border-primary shadow-sm"
                              : "bg-white text-slate-600 border-slate-200 hover:border-primary/40"
                          }`}
                        >
                          {label} <span className="opacity-70 font-mono">{n}</span>
                        </button>
                      ))}
                    </div>
                    <select
                      value={courseSort}
                      onChange={(e) => setCourseSort(e.target.value as typeof courseSort)}
                      className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-600 focus:outline-none"
                    >
                      <option value="code">Sort: Code</option>
                      <option value="title">Sort: Title</option>
                      <option value="instructor">Sort: Instructor</option>
                    </select>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {filteredCourses.map((c, i) => (
                      <motion.div
                        key={c.id}
                        initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }}
                        transition={{ delay: i * 0.03 }}
                        className="group relative bg-white rounded-2xl border border-slate-200 hover:border-primary/40 hover:shadow-lg transition-all p-5 space-y-4 overflow-hidden"
                      >
                        <div className="absolute top-0 left-0 w-1 h-full bg-gradient-to-b from-primary to-indigo-600 opacity-0 group-hover:opacity-100 transition" />
                        <div className="flex items-start justify-between gap-3">
                          <div>
                            <span className="inline-block text-[10px] font-mono font-bold text-primary bg-blue-50 border border-blue-200/60 px-2 py-0.5 rounded-lg">
                              {c.courseCode}
                            </span>
                            <h3 className="font-display font-bold text-slate-900 mt-2 leading-tight">{c.courseTitle}</h3>
                          </div>
                          <span className="shrink-0 text-[10px] font-mono font-bold text-slate-500 bg-slate-100 border border-slate-200 px-2 py-1 rounded-lg">
                            {c.creditHours} CR
                          </span>
                        </div>
                        <div className="flex items-center justify-between pt-2 border-t border-slate-100">
                          <div className="flex items-center space-x-2 min-w-0">
                            <div className="w-7 h-7 rounded-lg bg-gradient-to-br from-slate-700 to-slate-900 flex items-center justify-center text-white text-[10px] font-bold shrink-0">
                              {(c.instructorName || "?").charAt(0)}
                            </div>
                            <span className="text-xs text-slate-600 font-medium truncate">
                              {c.instructorName || "Unassigned"}
                            </span>
                          </div>
                          <button
                            onClick={() => openReassign(c)}
                            className="shrink-0 text-[11px] font-bold text-primary hover:text-primary-600 flex items-center space-x-1 transition"
                          >
                            <Zap className="w-3 h-3" /><span>Reassign</span>
                          </button>
                        </div>
                      </motion.div>
                    ))}
                  </div>
                  {filteredCourses.length === 0 && (
                    <div className="text-center py-16 text-slate-400 text-sm">No courses match your search.</div>
                  )}
                </motion.div>
              )}

              {activeTab === "faculty" && (
                <motion.div
                  key="faculty"
                  initial={{ opacity: 0, y: 15 }} animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -15 }} transition={{ duration: 0.35 }}
                  className="space-y-5"
                >
                  <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
                    <div>
                      <h2 className="text-2xl font-display font-bold text-slate-900">Faculty &amp; Workload</h2>
                      <p className="text-sm text-slate-500">
                        {boardInstructors.length} instructors · Overloaded above 18 assigned credits or 40 weekly hours.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={exportFaculty}
                      className="inline-flex shrink-0 items-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-xs font-bold text-slate-700 transition hover:border-primary/40 hover:text-primary hover:shadow-sm"
                    >
                      <Download className="h-4 w-4" />
                      <Printer className="h-4 w-4" />
                      <span>Print &amp; Download</span>
                    </button>
                  </div>

                  <div className="grid grid-cols-1 gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm md:grid-cols-2 xl:grid-cols-5">
                    <label className="text-xs font-semibold text-slate-600">
                      Search instructor / course
                      <input
                        type="search"
                        value={facultySearch}
                        onChange={(event) => setFacultySearch(event.target.value)}
                        placeholder="Name, code, or title"
                        className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm font-normal"
                      />
                    </label>
                    <label className="text-xs font-semibold text-slate-600">
                      Course
                      <select
                        value={facultyCourseFilter}
                        onChange={(event) => setFacultyCourseFilter(event.target.value)}
                        className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm font-normal"
                      >
                        <option value="all">All courses</option>
                        {facultyCourseOptions.map((course) => (
                          <option key={course.id} value={course.id}>
                            {[course.code, course.title].filter(Boolean).join(" · ") || course.id}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="text-xs font-semibold text-slate-600">
                      Rating
                      <select
                        value={facultyRatingFilter}
                        onChange={(event) => setFacultyRatingFilter(event.target.value as typeof facultyRatingFilter)}
                        className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm font-normal"
                      >
                        <option value="all">All</option>
                        <option value="rated">Rated</option>
                        <option value="4plus">4.0+</option>
                      </select>
                    </label>
                    <label className="text-xs font-semibold text-slate-600">
                      Status
                      <select
                        value={facultyStatusFilter}
                        onChange={(event) => setFacultyStatusFilter(event.target.value as typeof facultyStatusFilter)}
                        className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm font-normal"
                      >
                        <option value="all">All statuses</option>
                        <option value="Balanced">Balanced</option>
                        <option value="Overloaded">Overloaded</option>
                        <option value="Unassigned">Unassigned</option>
                      </select>
                    </label>
                    <div className="flex items-end">
                      <button
                        type="button"
                        onClick={() => {
                          setFacultySearch("");
                          setFacultyCourseFilter("all");
                          setFacultyRatingFilter("all");
                          setFacultyStatusFilter("all");
                          setFacultySort({ field: "instructorName", direction: "asc" });
                        }}
                        className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-50"
                      >
                        Reset
                      </button>
                    </div>
                  </div>

                  <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-sm">
                    <table className="w-full min-w-[1050px] text-left text-sm">
                      <thead className="bg-slate-50 text-xs font-semibold uppercase tracking-wide text-slate-500">
                        <tr>
                          <th className="px-4 py-3">Instructor Name</th>
                          <th className="px-4 py-3">Course Name</th>
                          <th className="px-4 py-3" aria-sort={facultySort.field === "creditHours" ? (facultySort.direction === "asc" ? "ascending" : "descending") : "none"}>
                            <button type="button" onClick={() => toggleFacultySort("creditHours")} className="inline-flex items-center gap-1">
                              Credit Hours {facultySort.field === "creditHours" ? (facultySort.direction === "asc" ? "▲" : "▼") : ""}
                            </button>
                          </th>
                          <th className="px-4 py-3" aria-sort={facultySort.field === "rating" ? (facultySort.direction === "asc" ? "ascending" : "descending") : "none"}>
                            <button type="button" onClick={() => toggleFacultySort("rating")} className="inline-flex items-center gap-1">
                              Rating {facultySort.field === "rating" ? (facultySort.direction === "asc" ? "▲" : "▼") : ""}
                            </button>
                          </th>
                          <th className="px-4 py-3" aria-sort={facultySort.field === "weeklyHours" ? (facultySort.direction === "asc" ? "ascending" : "descending") : "none"}>
                            <button
                              type="button"
                              title="Uses API weekly_learning_hours / weekly_hours when present; otherwise sums course lecture/lab hours or scheduled end-minus-start durations."
                              onClick={() => toggleFacultySort("weeklyHours")}
                              className="inline-flex items-center gap-1"
                            >
                              Weekly Learning Total Time {facultySort.field === "weeklyHours" ? (facultySort.direction === "asc" ? "▲" : "▼") : ""}
                            </button>
                          </th>
                          <th className="px-4 py-3">Workload Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {filteredFacultyRows.length === 0 ? (
                          <tr>
                            <td colSpan={6} className="px-4 py-14 text-center text-sm text-slate-500">
                              No faculty workload rows match the selected filters.
                            </td>
                          </tr>
                        ) : filteredFacultyRows.map((row) => (
                          <tr key={row.key} className="hover:bg-slate-50/70">
                            <td className="px-4 py-3 font-semibold text-slate-800">{row.instructorName}</td>
                            <td className="px-4 py-3 text-slate-700">
                              {[row.courseCode, row.courseTitle].filter(Boolean).join(" · ") || "—"}
                            </td>
                            <td className="px-4 py-3 tabular-nums">{row.creditHours ?? "—"}</td>
                            <td className="px-4 py-3 tabular-nums">{row.rating === null ? "—" : row.rating.toFixed(1)}</td>
                            <td className="px-4 py-3 tabular-nums" title={row.weeklyHoursSource}>
                              {row.weeklyHours === null ? "—" : `${row.weeklyHours.toFixed(1)} h`}
                            </td>
                            <td className="px-4 py-3">
                              <span
                                title="Overloaded above 18 total assigned credits or 40 weekly hours."
                                className={`inline-flex rounded-full px-2.5 py-1 text-xs font-bold ${
                                  row.status === "Overloaded"
                                    ? "bg-rose-100 text-rose-800"
                                    : row.status === "Unassigned"
                                    ? "bg-slate-100 text-slate-600"
                                    : "bg-emerald-100 text-emerald-800"
                                }`}
                              >
                                {row.status}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                      <tfoot className="border-t-2 border-slate-200 bg-slate-50 font-bold text-slate-800">
                        <tr>
                          <th colSpan={2} className="px-4 py-3 text-left">Totals / Summary</th>
                          <td className="px-4 py-3">
                            {facultySummary.creditHours === null ? "—" : `${facultySummary.creditHours} credits`}
                          </td>
                          <td className="px-4 py-3">—</td>
                          <td className="px-4 py-3" title="Weekly hours are summed once per visible instructor.">
                            {facultySummary.weeklyHours === null ? "—" : `${facultySummary.weeklyHours.toFixed(1)} h`}
                          </td>
                          <td className="px-4 py-3 text-xs font-medium text-slate-500">
                            {filteredFacultyRows.length} rows
                          </td>
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                </motion.div>
              )}

              {activeTab === "evaluations" && (
                <motion.div
                  key="evaluations"
                  initial={{ opacity: 0, y: 15 }} animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -15 }} transition={{ duration: 0.35 }}
                  className="space-y-5"
                >
                  <div>
                    <h2 className="text-2xl font-display font-bold text-slate-900">Instructor Evaluations</h2>
                    <p className="text-sm text-slate-500">Student feedback aggregated per instructor</p>
                  </div>
                  <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-sm min-w-[640px]">
                        <thead>
                          <tr className="bg-slate-50/70 border-b border-slate-200 text-[10px] font-mono text-slate-500 uppercase tracking-wider">
                            <th className="px-6 py-4">Instructor</th>
                            <th className="px-6 py-4 text-center">Evaluations</th>
                            <th className="px-6 py-4 text-center">Average</th>
                            <th className="px-6 py-4 text-center">Rating</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {evaluationsByInstructor.map(({ instructor, count, average }) => (
                            <tr key={instructor.id} className="hover:bg-slate-50/60 transition">
                              <td className="px-6 py-4">
                                <div className="flex items-center space-x-3">
                                  <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-amber-400 to-orange-500 flex items-center justify-center text-white text-xs font-bold">
                                    {instructor.fullName.charAt(0)}
                                  </div>
                                  <div>
                                    <span className="block font-semibold text-slate-800">{instructor.fullName}</span>
                                    <span className="block text-[11px] text-slate-400 font-mono">{instructor.specialization || "Faculty"}</span>
                                  </div>
                                </div>
                              </td>
                              <td className="px-6 py-4 text-center font-mono text-slate-600">{count}</td>
                              <td className="px-6 py-4 text-center">
                                {average != null ? (
                                  <span className="inline-flex items-center space-x-1 font-bold text-slate-800">
                                    <Sparkles className="w-3.5 h-3.5 text-amber-500" />
                                    <span>{average.toFixed(2)}</span>
                                  </span>
                                ) : (<span className="text-slate-400">—</span>)}
                              </td>
                              <td className="px-6 py-4 text-center"><RatingBadge average={average} /></td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    {evaluationsByInstructor.length === 0 && (
                      <div className="text-center py-16 text-slate-400 text-sm">No evaluation data available.</div>
                    )}
                  </div>
                </motion.div>
              )}

              {activeTab === "registration" && (
                <motion.div
                  key="registration"
                  initial={{ opacity: 0, y: 15 }} animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -15 }} transition={{ duration: 0.25 }}
                  className="space-y-5"
                >
                  <div>
                    <h2 className="text-2xl font-display font-bold text-slate-900">Registration Slip</h2>
                    <p className="mt-1 text-sm text-slate-500">Prepare course breakdowns and deliver them to students for confirmation.</p>
                  </div>
                  <form onSubmit={saveAndSendRegistrationSlips} className="grid gap-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm lg:grid-cols-2">
                    <div className="space-y-4">
                      <label className="block text-sm font-semibold text-slate-700">
                        Students
                        <select
                          multiple
                          value={slipStudentIds}
                          onChange={(event) => setSlipStudentIds(Array.from(event.currentTarget.selectedOptions, (option) => option.value))}
                          className="mt-2 min-h-40 w-full rounded-xl border border-slate-200 p-3 text-sm"
                        >
                          {students.map((student) => (
                            <option key={student.id} value={student.id}>{student.fullName} · {student.studentId || student.department}</option>
                          ))}
                        </select>
                        <span className="mt-1 block text-xs font-normal text-slate-500">Use Ctrl/Command to select more than one student.</span>
                      </label>
                      <div className="grid grid-cols-2 gap-3">
                        <label className="text-sm font-semibold text-slate-700">
                          <span className="flex items-center justify-between gap-2">
                            Academic year
                            <span className="text-xs font-medium text-slate-500">{formatAcademicYearRange(slipAcademicYear)}</span>
                          </span>
                          <input type="number" min={1} required value={slipAcademicYear}
                            onChange={(event) => setSlipAcademicYear(Number(event.target.value))}
                            className="mt-1.5 w-full rounded-xl border border-slate-200 p-2.5" />
                        </label>
                        <label className="text-sm font-semibold text-slate-700">
                          Semester
                          <select value={slipSemester} onChange={(event) => setSlipSemester(Number(event.target.value))}
                            className="mt-1.5 w-full rounded-xl border border-slate-200 p-2.5">
                            <option value={1}>Semester 1</option>
                            <option value={2}>Semester 2</option>
                          </select>
                        </label>
                      </div>
                    </div>
                    <div>
                      <h3 className="mb-2 text-sm font-semibold text-slate-700">Courses and credit hours</h3>
                      <div className="max-h-96 space-y-3 overflow-y-auto rounded-xl border border-slate-200 p-3">
                        {slipAvailableCourseRows.length === 0 ? (
                          <p className="p-2 text-sm text-slate-500">No courses available for this department.</p>
                        ) : slipAvailableCourseRows.map((course) => (
                          <div key={course.id} className="space-y-3 rounded-xl border border-slate-100 bg-slate-50/60 p-3">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <label className="flex min-w-0 items-center gap-2 text-sm font-semibold text-slate-800">
                                <input type="checkbox" checked={slipCourseIds.includes(course.id)}
                                  onChange={(event) => setSlipCourseIds((current) => event.target.checked
                                    ? [...current, course.id]
                                    : current.filter((id) => id !== course.id))}
                                />
                                <span><b>{course.courseCode}</b></span>
                              </label>
                              <div className="flex items-center gap-2">
                                <span className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ${course.edited ? "bg-amber-100 text-amber-800" : "bg-slate-100 text-slate-600"}`}>
                                  {course.edited ? "Edited" : "Catalog"}
                                </span>
                                {course.edited && (
                                  <button type="button" onClick={() => resetSlipCourseEdit(course.id)}
                                    className="text-xs font-semibold text-primary hover:underline">
                                    Reset
                                  </button>
                                )}
                              </div>
                            </div>
                            <label className="block text-xs font-semibold text-slate-600">
                              Course title
                              <input type="text" maxLength={200} value={course.title}
                                onChange={(event) => updateSlipCourseEdit(course.id, { title: event.target.value })}
                                className="mt-1 block w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-normal text-slate-800"
                              />
                            </label>
                            <div className="grid gap-3 sm:grid-cols-2">
                              <label className="block text-xs font-semibold text-slate-600">
                                Category
                                <select value={course.category}
                                  onChange={(event) => updateSlipCourseEdit(course.id, { category: event.target.value })}
                                  className="mt-1 block w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-normal text-slate-800">
                                  {Array.from(new Set(["Major Course", "Supporting Course", course.catalogCategory])).map((category) => (
                                    <option key={category} value={category}>{category}</option>
                                  ))}
                                </select>
                              </label>
                              <label className="block text-xs font-semibold text-slate-600">
                                Credit Hours
                                <input type="number" min={1} max={12} step={1} value={course.credits}
                                  onChange={(event) => {
                                    const value = Number(event.target.value);
                                    updateSlipCourseEdit(course.id, {
                                      credits: Math.min(12, Math.max(1, Math.round(Number.isFinite(value) ? value : 1))),
                                    });
                                  }}
                                  className="mt-1 block w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm font-normal text-slate-800"
                                />
                              </label>
                            </div>
                          </div>
                        ))}
                      </div>
                      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="rounded-full bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-800">
                            {selectedSlipCourses.length} course{selectedSlipCourses.length === 1 ? "" : "s"} selected
                          </span>
                          <span className="rounded-full bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-800">
                            {slipStudentIds.length} student{slipStudentIds.length === 1 ? "" : "s"} selected
                          </span>
                          <span className="rounded-full bg-slate-100 px-3 py-1.5 text-xs font-semibold text-slate-700">
                            Total credit hours: {selectedSlipTotalCredits}
                          </span>
                        </div>
                        <button type="submit" disabled={savingRegistration}
                          className="inline-flex items-center gap-2 rounded-xl bg-primary px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50">
                          <FileText className="h-4 w-4" />{savingRegistration ? "Sending..." : "Create and send to students"}
                        </button>
                      </div>
                    </div>
                  </form>

                  <section className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
                    <h3 className="mb-2 text-base font-bold text-slate-900">Manual semester registration lock</h3>
                    <div className="flex flex-wrap items-end gap-3">
                      <label className="min-w-60 flex-1 text-sm font-semibold text-slate-700">
                        Student
                        <select value={lockStudentId || students[0]?.id || ""}
                          onChange={(event) => setLockStudentId(event.target.value)}
                          className="mt-1.5 w-full rounded-xl border border-slate-200 p-2.5">
                          {students.map((student) => <option key={student.id} value={student.id}>{student.fullName}</option>)}
                        </select>
                      </label>
                      {(() => {
                        const student = students.find((item) => item.id === (lockStudentId || students[0]?.id));
                        const isLocked = Boolean((student as User & { semesterRegistrationLocked?: boolean } | undefined)?.semesterRegistrationLocked);
                        return (
                          <button type="button" disabled={!student || savingRegistration}
                            onClick={() => student && void toggleSemesterLock(student)}
                            className={`inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50 ${isLocked ? "bg-emerald-700" : "bg-rose-700"}`}>
                            {isLocked ? <Unlock className="h-4 w-4" /> : <Lock className="h-4 w-4" />}
                            {isLocked ? "Unlock semester" : "Lock semester"}
                          </button>
                        );
                      })()}
                    </div>
                    <p className="mt-2 text-xs text-slate-500">Applies to {formatAcademicYearRange(slipAcademicYear)} · Semester {slipSemester}. Registrar approval also unlocks the matching semester.</p>
                  </section>

                  <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
                    <div className="flex flex-col gap-3 border-b border-slate-100 p-4 sm:flex-row sm:items-center sm:justify-between">
                      <div>
                        <h3 className="text-base font-bold text-slate-900">Slip status</h3>
                        <p className="mt-0.5 text-xs text-slate-500">{filteredRegistrationSlips.length} of {normalizedRegistrationSlips.length} slips</p>
                      </div>
                      <div className="flex flex-col gap-2 sm:flex-row">
                        <label className="relative block sm:w-64">
                          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                          <input
                            type="search"
                            value={slipStatusSearch}
                            onChange={(event) => setSlipStatusSearch(event.target.value)}
                            placeholder="Search student or course"
                            aria-label="Search registration slips by student or course"
                            className="w-full rounded-lg border border-slate-200 bg-slate-50 py-2 pl-9 pr-3 text-sm text-slate-700 outline-none transition focus:border-slate-400 focus:bg-white"
                          />
                        </label>
                        <select
                          value={slipStatusFilter}
                          onChange={(event) => setSlipStatusFilter(event.target.value)}
                          aria-label="Filter registration slips by status"
                          className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-700 outline-none focus:border-slate-400"
                        >
                          <option value="all">All statuses</option>
                          {availableSlipStatuses.map((status) => (
                            <option key={status} value={status}>{slipStatusLabel(status)}</option>
                          ))}
                        </select>
                      </div>
                    </div>
                    {normalizedRegistrationSlips.length === 0 ? (
                      <p className="px-4 py-8 text-center text-sm text-slate-500">No registration slips created yet.</p>
                    ) : filteredRegistrationSlips.length === 0 ? (
                      <div className="px-4 py-10 text-center">
                        <p className="text-sm font-semibold text-slate-700">No slips match your filters</p>
                        <p className="mt-1 text-xs text-slate-500">Try another student, course, or status.</p>
                      </div>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full min-w-[860px] border-collapse text-left text-sm">
                          <thead className="bg-slate-50 text-[11px] font-bold uppercase tracking-wide text-slate-500">
                            <tr>
                              <th scope="col" className="px-4 py-3">Student</th>
                              <th scope="col" className="px-4 py-3">Term</th>
                              <th scope="col" className="px-4 py-3">Courses</th>
                              <th scope="col" className="px-4 py-3 text-right">Total Credits</th>
                              <th scope="col" className="px-4 py-3">Status</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {filteredRegistrationSlips.map((slip) => (
                              <tr key={slip.id} className="align-top transition-colors hover:bg-slate-50/70">
                                <td className="px-4 py-3.5 font-semibold text-slate-800">{slip.studentName}</td>
                                <td className="whitespace-nowrap px-4 py-3.5 text-slate-600">
                                  <span className="font-medium text-slate-700">{slip.yearLabel}</span>
                                  <span className="ml-1.5 text-xs text-slate-500">{slip.semester}</span>
                                </td>
                                <td className="max-w-md px-4 py-3">
                                  {slip.items.length ? (
                                    <ul className="space-y-1.5">
                                      {slip.items.map((item) => (
                                        <li key={item.key} className="flex flex-wrap items-center gap-x-2 gap-y-1">
                                          <span className="font-semibold text-slate-700">{item.code || "Course"}</span>
                                          {item.title && <span className="text-slate-600">{item.title}</span>}
                                          {item.category && (
                                            <span className="rounded-full bg-indigo-50 px-2 py-0.5 text-[10px] font-semibold text-indigo-700">
                                              {item.category}
                                            </span>
                                          )}
                                        </li>
                                      ))}
                                    </ul>
                                  ) : <span className="text-slate-400">—</span>}
                                </td>
                                <td className="whitespace-nowrap px-4 py-3.5 text-right font-semibold tabular-nums text-slate-700">{slip.totalCredits}</td>
                                <td className="px-4 py-3.5">
                                  <span className={`inline-flex whitespace-nowrap rounded-full px-2.5 py-1 text-[11px] font-semibold ${slipStatusClass(slip.status)}`}>
                                    {slipStatusLabel(slip.status)}
                                  </span>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </section>
                </motion.div>
              )}

              {activeTab === "alerts" && (
                <motion.div
                  key="alerts"
                  initial={{ opacity: 0, y: 15 }} animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -15 }} transition={{ duration: 0.35 }}
                >
                  <CalendarAnnouncementsPanel
                    announcements={announcements}
                    calendarEvents={calendarEvents}
                    onRefresh={() => void loadData()}
                  />
                </motion.div>
              )}
              {activeTab === "schedule" && (
                <motion.div
                  key="schedule"
                  initial={{ opacity: 0, y: 15 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -15 }}
                  className="space-y-5"
                >
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div>
                      <h2 className="text-2xl font-display font-bold text-slate-900">Semester Course Schedule</h2>
                      <p className="mt-1 text-sm text-slate-500">Assign course meeting times and rooms. Instructor and room conflicts are checked when saving.</p>
                    </div>
                    <button
                      type="button"
                      onClick={exportScheduleAndPrint}
                      className="inline-flex shrink-0 items-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-xs font-bold text-slate-700 transition hover:border-primary/40 hover:text-primary hover:shadow-sm"
                    >
                      <Download className="h-4 w-4" />
                      <Printer className="h-4 w-4" />
                      <span>Print &amp; Download</span>
                    </button>
                  </div>
                  <form onSubmit={submitCourseSchedule} className="grid grid-cols-1 gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm md:grid-cols-2 xl:grid-cols-4">
                    <label className="text-xs font-semibold text-slate-600">
                      Department course
                      <select
                        required
                        value={scheduleForm.courseId}
                        onChange={(event) => setScheduleForm((form) => ({ ...form, courseId: event.target.value }))}
                        className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                      >
                        <option value="">Select a course</option>
                        {courses
                          .filter((course) => String(course.department || "").trim().toLowerCase() === String(user.department || "").trim().toLowerCase())
                          .map((course) => (
                            <option key={course.id} value={course.id}>{course.courseCode} · {course.courseTitle}</option>
                          ))}
                      </select>
                    </label>
                    <label className="text-xs font-semibold text-slate-600">
                      Room
                      <input required maxLength={100} value={scheduleForm.room}
                        onChange={(event) => setScheduleForm((form) => ({ ...form, room: event.target.value }))}
                        className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" />
                    </label>
                    <label className="text-xs font-semibold text-slate-600">
                      Day
                      <select value={scheduleForm.dayOfWeek}
                        onChange={(event) => setScheduleForm((form) => ({ ...form, dayOfWeek: event.target.value }))}
                        className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm">
                        {["MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY", "SUNDAY"].map((day) => (
                          <option key={day} value={day}>{day.charAt(0) + day.slice(1).toLowerCase()}</option>
                        ))}
                      </select>
                    </label>
                    <label className="text-xs font-semibold text-slate-600">
                      Academic year
                      <input required type="number" min={1} value={scheduleForm.academicYear}
                        onChange={(event) => setScheduleForm((form) => ({ ...form, academicYear: event.target.value }))}
                        className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" />
                    </label>
                    <label className="text-xs font-semibold text-slate-600">
                      Semester
                      <select value={scheduleForm.semester}
                        onChange={(event) => setScheduleForm((form) => ({ ...form, semester: event.target.value }))}
                        className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm">
                        <option value="1">Semester 1</option>
                        <option value="2">Semester 2</option>
                      </select>
                    </label>
                    <label className="text-xs font-semibold text-slate-600">
                      Start time
                      <input required type="time" value={scheduleForm.startTime}
                        onChange={(event) => setScheduleForm((form) => ({ ...form, startTime: event.target.value }))}
                        className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" />
                    </label>
                    <label className="text-xs font-semibold text-slate-600">
                      End time
                      <input required type="time" min={scheduleForm.startTime || undefined} value={scheduleForm.endTime}
                        onChange={(event) => setScheduleForm((form) => ({ ...form, endTime: event.target.value }))}
                        className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm" />
                    </label>
                    <div className="flex items-end gap-2">
                      <button type="submit" disabled={savingSchedule || courses.length === 0}
                        className="rounded-lg bg-primary px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-50">
                        {savingSchedule ? "Saving…" : editingScheduleId ? "Update schedule" : "Add schedule"}
                      </button>
                      {editingScheduleId && (
                        <button type="button" onClick={resetScheduleForm}
                          className="rounded-lg border border-slate-200 px-4 py-2.5 text-sm font-semibold text-slate-600">
                          Cancel
                        </button>
                      )}
                    </div>
                  </form>

                  <section className="space-y-3">
                    <h3 className="text-lg font-display font-bold text-slate-900">Scheduled Courses</h3>
                    {scheduledCourseRows.length === 0 ? (
                      <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">
                        No course meetings have been scheduled.
                      </div>
                    ) : (
                      <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
                        <table className="w-full min-w-[760px] text-left text-sm">
                          <thead className="bg-slate-50 text-xs uppercase text-slate-500">
                            <tr>
                              <th className="p-3">Course</th><th className="p-3">Instructor</th>
                              <th className="p-3">Day & time</th><th className="p-3">Room</th>
                              <th className="p-3">Year / term</th><th className="p-3">Actions</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {scheduledCourseRows.map((schedule) => (
                              <tr key={schedule.id}>
                                <td className="p-3"><strong>{schedule.courseCode}</strong><br /><span className="text-xs text-slate-500">{schedule.courseTitle}</span></td>
                                <td className="p-3">{schedule.instructorName}</td>
                                <td className="p-3">{formatScheduleDayTime(schedule)}</td>
                                <td className="p-3">{schedule.room}</td>
                                <td className="p-3">{schedule.academicYear} / {schedule.semester}</td>
                                <td className="p-3">
                                  <div className="flex gap-2">
                                    <button type="button" onClick={() => editCourseSchedule(schedule)}
                                      className="rounded border border-slate-200 px-2 py-1 text-xs font-semibold text-slate-700">Edit</button>
                                    <button type="button" onClick={() => void removeCourseSchedule(schedule)}
                                      className="rounded border border-red-100 px-2 py-1 text-xs font-semibold text-red-600">Delete</button>
                                  </div>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </section>
                </motion.div>
              )}
              {activeTab === "facilities" && (
                <FacilitiesTab user={user} pushToast={pushToast} />
              )}
              {activeTab === "analytics" && (
                <AcademicAnalyticsPanel user={user} isDean={false} />
              )}
            </AnimatePresence>
          </div>
        </main>
      </div>

      <AnimatePresence>
        {reassigning && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
              onClick={() => !saving && setReassigning(null)}
              className="fixed inset-0 bg-slate-950/70 backdrop-blur-md"
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.94, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.94, y: 20 }}
              transition={{ type: "spring", damping: 26, stiffness: 320 }}
              className="relative bg-white w-full max-w-lg rounded-3xl shadow-2xl overflow-hidden"
            >
              <div className="relative bg-gradient-to-br from-[#071526] via-[#0b2136] to-[#0d2942] p-6 text-white overflow-hidden">
                <div className="absolute -top-20 right-0 w-64 h-64 bg-amber-500/20 rounded-full blur-3xl pointer-events-none" />
                <div className="relative flex items-center justify-between">
                  <div>
                    <span className="text-[10px] font-mono font-bold text-amber-300 tracking-wider">COURSE REASSIGNMENT</span>
                    <h3 className="font-display font-bold text-xl mt-1">{reassigning.courseCode}</h3>
                    <p className="text-xs text-slate-300/90 mt-0.5 truncate max-w-xs">{reassigning.courseTitle}</p>
                  </div>
                  <button
                    onClick={() => !saving && setReassigning(null)}
                    className="w-9 h-9 rounded-xl bg-white/10 hover:bg-white/20 border border-white/20 flex items-center justify-center transition"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              <div className="p-6 space-y-5">
                <div className="p-4 rounded-2xl bg-slate-50 border border-slate-100 space-y-1">
                  <span className="text-[10px] font-mono text-slate-400 uppercase tracking-wider">Currently assigned to</span>
                  <p className="font-semibold text-slate-800">{reassigning.instructorName || "Unassigned"}</p>
                </div>

                <div className="space-y-2">
                  <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider">
                    Select New Instructor
                  </label>
                  <select
                    value={pickedInstructorId}
                    onChange={(e) => setPickedInstructorId(e.target.value)}
                    disabled={saving}
                    className="w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary transition"
                  >
                    <option value="">— Choose an instructor —</option>
                    {instructors
                      .filter((i) => {
                        if (String(i.id) === String(reassigning?.instructorId ?? "")) return true;
                        if (!user.department) return true;
                        return (
                          String(i.department || "").trim().toLowerCase() ===
                          String(user.department).trim().toLowerCase()
                        );
                      })
                      .map((i) => (
                        <option key={i.id} value={i.id}>
                          {i.fullName}{i.specialization ? ` • ${i.specialization}` : ""}
                        </option>
                      ))}
                  </select>
                </div>

                <div className="flex space-x-3 pt-2">
                  <button
                    onClick={() => !saving && setReassigning(null)}
                    disabled={saving}
                    className="flex-1 py-3 rounded-xl border border-slate-200 text-sm font-bold text-slate-600 hover:bg-slate-50 transition disabled:opacity-60"
                  >
                    Cancel
                  </button>
                  <motion.button
                    whileHover={{ scale: 1.02 }} whileTap={{ scale: 0.98 }}
                    onClick={handleSaveReassign}
                    disabled={saving || !pickedInstructorId}
                    className="flex-1 py-3 rounded-xl bg-gradient-to-r from-primary to-indigo-600 text-white text-sm font-bold shadow-lg shadow-primary/30 disabled:opacity-50 disabled:shadow-none flex items-center justify-center space-x-2 transition"
                  >
                    {saving ? (
                      <><RefreshCw className="w-4 h-4 animate-spin" /><span>Assigning…</span></>
                    ) : (
                      <><Check className="w-4 h-4" /><span>Confirm Reassignment</span></>
                    )}
                  </motion.button>
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      <FacultyDrawer
        instructor={selectedInstructor}
        courses={courses}
        average={selectedInstructor
          ? evaluationsByInstructor.find((e) => e.instructor.id === selectedInstructor.id)?.average ?? null
          : null}
        onClose={() => setSelectedInstructor(null)}
        onAssign={(courseId, instId) => boardReassign(courseId, instId)}
        onReassignModal={(c) => {
          setSelectedInstructor(null);
          setActiveTab("courses");
          openReassign(c);
        }}
      />

      <CommandPalette
        isOpen={isPaletteOpen}
        onClose={() => setIsPaletteOpen(false)}
        courses={courses}
        instructors={instructors}
        navItems={[...navItems, ...smartItems]}
        onAction={handlePaletteAction}
      />

      {/* R1-8: Pass boardInstructors, not instructors */}
      <ReassignBoard
        isOpen={isBoardOpen}
        onClose={() => setIsBoardOpen(false)}
        courses={courses}
        instructors={boardInstructors}
        onReassign={boardReassign}
      />

      <ToastStack toasts={toasts} onDismiss={dismissToast} />
      <AcademicFooter />
    </div>
  );
}

/* ==================== SUB-COMPONENTS ==================== */

function StatCard({
  icon: Icon, label, value, sub, accent, delay = 0, loading = false,
}: {
  icon: typeof Layout; label: string; value: string; sub: string;
  accent: string; delay?: number; loading?: boolean;
}) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.5, delay }} whileHover={{ y: -4 }}
      className="relative bg-white rounded-2xl border border-slate-200 shadow-lg shadow-slate-200/40 p-5 overflow-hidden"
    >
      <div className={`absolute top-0 right-0 w-32 h-32 bg-gradient-to-br ${accent} opacity-10 rounded-full blur-2xl -mr-10 -mt-10`} />
      <div className="relative space-y-3">
        <div className={`w-11 h-11 rounded-xl bg-gradient-to-br ${accent} flex items-center justify-center shadow-md`}>
          <Icon className="w-5 h-5 text-white" />
        </div>
        <div>
          <span className="block text-[10px] font-mono font-bold text-slate-400 uppercase tracking-widest">{label}</span>
          {loading ? (
            <><Skeleton className="h-8 w-20 mt-1.5" /><Skeleton className="h-3 w-28 mt-2" /></>
          ) : (
            <>
              <strong className="block text-2xl font-display font-bold text-slate-900 mt-1">
                <AnimatedNumber value={value} delay={delay} />
              </strong>
              <span className="block text-[11px] text-slate-500 mt-0.5">{sub}</span>
            </>
          )}
        </div>
      </div>
    </motion.div>
  );
}

function DistributionBar({ label, value, total, color }: {
  label: string; value: number; total: number; color: string;
}) {
  const pct = total > 0 ? (value / total) * 100 : 0;
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between text-xs">
        <span className="font-semibold text-slate-700">{label}</span>
        <span className="font-mono text-slate-500">{value} ({pct.toFixed(1)}%)</span>
      </div>
      <div className="h-2.5 rounded-full bg-slate-100 overflow-hidden">
        <motion.div
          initial={{ width: 0 }} animate={{ width: `${pct}%` }}
          transition={{ duration: 0.8, ease: "easeOut" }}
          className={`h-full rounded-full ${color}`}
        />
      </div>
    </div>
  );
}

function MiniStat({ icon: Icon, label, value }: { icon: typeof Layout; label: string; value: string }) {
  return (
    <div className="flex items-center space-x-3 p-3 rounded-xl bg-slate-50 border border-slate-100">
      <div className="w-9 h-9 rounded-lg bg-white border border-slate-200 flex items-center justify-center shrink-0">
        <Icon className="w-4 h-4 text-slate-600" />
      </div>
      <div className="min-w-0">
        <span className="block text-[10px] font-mono text-slate-400 uppercase">{label}</span>
        <strong className="block text-sm text-slate-800 truncate">{value}</strong>
      </div>
    </div>
  );
}

function LoadPill({ load }: { load: number }) {
  const cls =
    load > 4 ? "bg-red-50 text-red-700 border-red-200"
    : load > 2 ? "bg-amber-50 text-amber-700 border-amber-200"
    : "bg-emerald-50 text-emerald-700 border-emerald-200";
  return (
    <span className={`inline-flex items-center px-2.5 py-1 rounded-lg border text-[11px] font-mono font-bold ${cls}`}>
      {load} course{load !== 1 ? "s" : ""}
    </span>
  );
}

function RatingBadge({ average }: { average: number | null }) {
  if (average == null) {
    return <span className="text-[10px] font-mono font-bold px-2.5 py-1 rounded-lg bg-slate-100 text-slate-500 border border-slate-200">NO DATA</span>;
  }
  if (average >= 4.5) {
    return <span className="text-[10px] font-mono font-bold px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200">EXCELLENT</span>;
  }
  if (average >= 3.5) {
    return <span className="text-[10px] font-mono font-bold px-2.5 py-1 rounded-lg bg-blue-50 text-blue-700 border border-blue-200">GOOD</span>;
  }
  if (average >= 2.5) {
    return <span className="text-[10px] font-mono font-bold px-2.5 py-1 rounded-lg bg-amber-50 text-amber-700 border border-amber-200">OK</span>;
  }
  return <span className="text-[10px] font-mono font-bold px-2.5 py-1 rounded-lg bg-red-50 text-red-700 border border-red-200">REVIEW</span>;
}

/* ==================== COMMAND PALETTE (⌘K) ==================== */

type PaletteAction = { type: "tab" | "course" | "instructor" | "reassign"; id: string };
type PaletteItem = {
  key: string; group: "Actions" | "Navigate" | "Courses" | "Instructors";
  label: string; sub?: string; icon: typeof Layout; action: PaletteAction;
};

function CommandPalette({
  isOpen, onClose, courses, instructors, navItems, onAction,
}: {
  isOpen: boolean; onClose: () => void; courses: Course[]; instructors: User[];
  navItems: { id: string; label: string; Icon: typeof Layout }[];
  onAction: (action: PaletteAction) => void;
}) {
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (isOpen) {
      setQuery(""); setActiveIndex(0);
      setTimeout(() => inputRef.current?.focus(), 50);
    }
  }, [isOpen]);

  const items = useMemo<PaletteItem[]>(() => {
    const q = query.trim().toLowerCase();
    const match = (...fields: (string | undefined)[]) =>
      !q || fields.some((f) => (f || "").toLowerCase().includes(q));

    const navResults: PaletteItem[] = navItems.filter((n) => match(n.label)).map((n) => ({
      key: `nav-${n.id}`, group: "Navigate", label: n.label, icon: n.Icon,
      action: { type: "tab", id: n.id },
    }));
    const courseResults: PaletteItem[] = courses
      .filter((c) => match(c.courseCode, c.courseTitle, c.instructorName))
      .slice(0, 6)
      .map((c) => ({
        key: `course-${c.id}`, group: "Courses", label: c.courseTitle,
        sub: `${c.courseCode} · ${c.instructorName || "Unassigned"}`,
        icon: BookOpen, action: { type: "course", id: c.id },
      }));
    const instructorResults: PaletteItem[] = instructors
      .filter((i) => match(i.fullName, i.specialization, i.department))
      .slice(0, 6)
      .map((i) => ({
        key: `inst-${i.id}`, group: "Instructors", label: i.fullName,
        sub: i.specialization || i.department || "Faculty",
        icon: UserIcon, action: { type: "instructor", id: i.id },
      }));
    const reassignResults: PaletteItem[] = courses
      .filter((c) => match(c.courseCode, c.courseTitle))
      .slice(0, 4)
      .map((c) => ({
        key: `reassign-${c.id}`, group: "Actions",
        label: `Reassign ${c.courseCode}`,
        sub: c.instructorName ? `Currently: ${c.instructorName}` : "Unassigned",
        icon: Zap, action: { type: "reassign", id: c.id },
      }));
    return [...reassignResults, ...navResults, ...courseResults, ...instructorResults];
  }, [query, courses, instructors, navItems]);

  useEffect(() => {
    if (activeIndex >= items.length) setActiveIndex(items.length > 0 ? items.length - 1 : 0);
  }, [items.length, activeIndex]);

  // R1-9: Enter fires onAction exactly once (no duplicate onOpenReassign)
  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIndex((i) => Math.min(i + 1, items.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIndex((i) => Math.max(i - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      const item = items[activeIndex];
      if (item) onAction(item.action);
    } else if (e.key === "Escape") {
      onClose();
    }
  };

  useEffect(() => {
    const el = listRef.current?.querySelector<HTMLElement>(`[data-idx="${activeIndex}"]`);
    el?.scrollIntoView({ block: "nearest" });
  }, [activeIndex]);

  const grouped = useMemo(() => {
    const groups: { name: string; entries: { item: PaletteItem; index: number }[] }[] = [];
    items.forEach((item, index) => {
      let g = groups.find((x) => x.name === item.group);
      if (!g) { g = { name: item.group, entries: [] }; groups.push(g); }
      g.entries.push({ item, index });
    });
    return groups;
  }, [items]);

  // R1-10: Item click calls onAction exactly once
  return (
    <AnimatePresence>
      {isOpen && (
        <div className="fixed inset-0 z-[60] flex items-start justify-center pt-[10vh] px-4">
          <motion.div
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            onClick={onClose}
            className="fixed inset-0 bg-slate-950/60 backdrop-blur-sm"
          />
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: -10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: -10 }}
            transition={{ type: "spring", damping: 28, stiffness: 320 }}
            className="relative w-full max-w-xl bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden"
          >
            <div className="flex items-center space-x-3 px-4 py-3.5 border-b border-slate-100">
              <Search className="w-4 h-4 text-slate-400 shrink-0" />
              <input
                ref={inputRef} value={query}
                onChange={(e) => { setQuery(e.target.value); setActiveIndex(0); }}
                onKeyDown={handleKeyDown}
                placeholder="Search courses, faculty, actions…"
                className="flex-1 bg-transparent text-sm text-slate-800 placeholder-slate-400 outline-none"
              />
              <kbd className="hidden sm:inline-flex items-center px-1.5 py-0.5 rounded-md border border-slate-200 bg-slate-50 text-[10px] font-mono font-bold text-slate-500">
                ESC
              </kbd>
            </div>

            <div ref={listRef} className="max-h-[55vh] overflow-y-auto p-2">
              {items.length === 0 && (
                <div className="text-center py-10 text-sm text-slate-400">
                  No results for "<span className="font-semibold text-slate-600">{query}</span>"
                </div>
              )}
              {grouped.map((group) => (
                <div key={group.name} className="mb-1">
                  <div className="px-3 pt-2 pb-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    {group.name}
                  </div>
                  {group.entries.map(({ item, index }) => {
                    const isActive = index === activeIndex;
                    const Icon = item.icon;
                    return (
                      <button
                        key={item.key}
                        data-idx={index}
                        onMouseEnter={() => setActiveIndex(index)}
                        onClick={() => onAction(item.action)}
                        className={`w-full flex items-center space-x-3 px-3 py-2.5 rounded-xl text-left transition ${
                          isActive ? "bg-primary text-white shadow-sm" : "text-slate-700 hover:bg-slate-50"
                        }`}
                      >
                        <div className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                          isActive ? "bg-white/20 text-white" : "bg-slate-100 text-slate-500"
                        }`}>
                          <Icon className="w-4 h-4" />
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="text-sm font-semibold truncate">{item.label}</div>
                          {item.sub && (
                            <div className={`text-[11px] font-mono truncate ${isActive ? "text-white/70" : "text-slate-400"}`}>
                              {item.sub}
                            </div>
                          )}
                        </div>
                        {isActive && <CornerDownLeft className="w-3.5 h-3.5 text-white/80 shrink-0" />}
                      </button>
                    );
                  })}
                </div>
              ))}
            </div>

            <div className="flex items-center justify-between px-4 py-2.5 border-t border-slate-100 bg-slate-50/60 text-[10px] font-mono text-slate-500">
              <div className="flex items-center space-x-3">
                <span className="flex items-center space-x-1">
                  <kbd className="px-1.5 py-0.5 rounded border border-slate-200 bg-white">↑</kbd>
                  <kbd className="px-1.5 py-0.5 rounded border border-slate-200 bg-white">↓</kbd>
                  <span>navigate</span>
                </span>
                <span className="flex items-center space-x-1">
                  <kbd className="px-1.5 py-0.5 rounded border border-slate-200 bg-white">↵</kbd>
                  <span>select</span>
                </span>
              </div>
              <span className="flex items-center space-x-1">
                <Command className="w-2.5 h-2.5" /><span>K to toggle</span>
              </span>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}

/* ==================== ANIMATED NUMBER ==================== */

function AnimatedNumber({ value, delay = 0, duration = 1.1 }: {
  value: string | number; delay?: number; duration?: number;
}) {
  const raw = String(value);
  const match = raw.match(/^([^\d.-]*)(-?[\d.,]+)(.*)$/);
  const prefix = match?.[1] ?? "";
  const numericStr = match?.[2] ?? raw;
  const suffix = match?.[3] ?? "";
  const hasComma = numericStr.includes(",");
  const cleaned = numericStr.replace(/,/g, "");
  const target = parseFloat(cleaned);
  const decimals = cleaned.includes(".") ? cleaned.split(".")[1].length : 0;
  const isNumeric = Number.isFinite(target);

  const motionVal = useMotionValue(0);
  const display = useTransform(motionVal, (latest) => {
    if (!isNumeric) return numericStr;
    const fixed = latest.toFixed(decimals);
    return hasComma
      ? Number(fixed).toLocaleString("en-US", { minimumFractionDigits: decimals, maximumFractionDigits: decimals })
      : fixed;
  });

  useEffect(() => {
    if (!isNumeric) return;
    const controls = animate(motionVal, target, { duration, delay, ease: [0.22, 1, 0.36, 1] });
    return () => controls.stop();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target, delay, duration, isNumeric]);

  if (!isNumeric) return <span>{raw}</span>;
  return (
    <span className="tabular-nums inline-flex items-baseline">
      {prefix && <span>{prefix}</span>}
      <motion.span>{display}</motion.span>
      {suffix && <span>{suffix}</span>}
    </span>
  );
}

/* ==================== SKELETON PRIMITIVES ==================== */

function Skeleton({ className = "" }: { className?: string }) {
  return (
    <div className={`relative overflow-hidden bg-slate-200/70 rounded-md ${className}`}>
      <motion.div
        initial={{ x: "-100%" }} animate={{ x: "100%" }}
        transition={{ repeat: Infinity, duration: 1.4, ease: "linear" }}
        className="absolute inset-0 bg-gradient-to-r from-transparent via-white/70 to-transparent"
      />
    </div>
  );
}

function OverviewSkeleton() {
  return (
    <>
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 space-y-5">
        <div className="flex items-center justify-between">
          <div className="flex items-center space-x-2">
            <Skeleton className="w-5 h-5 rounded" />
            <Skeleton className="h-5 w-56" />
          </div>
          <Skeleton className="h-3 w-16" />
        </div>
        <div className="space-y-4">
          {[0, 1].map((i) => (
            <div key={i} className="space-y-2">
              <div className="flex items-center justify-between">
                <Skeleton className="h-3 w-32" />
                <Skeleton className="h-3 w-20" />
              </div>
              <Skeleton className="h-2.5 w-full rounded-full" />
            </div>
          ))}
        </div>
        <div className="grid grid-cols-3 gap-4 pt-2">
          {[0, 1, 2].map((i) => (
            <div key={i} className="flex items-center space-x-3 p-3 rounded-xl bg-slate-50 border border-slate-100">
              <Skeleton className="w-9 h-9 rounded-lg shrink-0" />
              <div className="flex-1 space-y-1.5">
                <Skeleton className="h-2.5 w-16" />
                <Skeleton className="h-3.5 w-12" />
              </div>
            </div>
          ))}
        </div>
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {[0, 1].map((col) => (
          <div key={col} className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 space-y-4">
            <div className="flex items-center justify-between">
              <Skeleton className="h-5 w-32" />
              <Skeleton className="h-3 w-14" />
            </div>
            <div className="space-y-3">
              {[0, 1, 2, 3].map((row) => (
                <div key={row} className="flex items-center justify-between py-2.5 border-b border-slate-100 last:border-0">
                  <div className="flex items-center space-x-3">
                    <Skeleton className="w-9 h-9 rounded-xl shrink-0" />
                    <div className="space-y-1.5">
                      <Skeleton className="h-3 w-28" />
                      <Skeleton className="h-2.5 w-20" />
                    </div>
                  </div>
                  <Skeleton className="h-6 w-16 rounded-lg" />
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </>
  );
}

/* ==================== PULSE GAUGES ==================== */

type GaugeAccent = "emerald" | "blue" | "amber" | "violet";

const GAUGE_ACCENTS: Record<GaugeAccent, { stroke: string; glow: string; text: string; track: string }> = {
  emerald: { stroke: "#34d399", glow: "rgba(52, 211, 153, 0.45)", text: "text-emerald-300", track: "rgba(52, 211, 153, 0.15)" },
  blue: { stroke: "#60a5fa", glow: "rgba(96, 165, 250, 0.45)", text: "text-blue-300", track: "rgba(96, 165, 250, 0.15)" },
  amber: { stroke: "#fbbf24", glow: "rgba(251, 191, 36, 0.45)", text: "text-amber-300", track: "rgba(251, 191, 36, 0.15)" },
  violet: { stroke: "#a78bfa", glow: "rgba(167, 139, 250, 0.45)", text: "text-violet-300", track: "rgba(167, 139, 250, 0.15)" },
};

function PulseGauge({
  value, label, suffix = "%", accent, delay = 0, size = 92, stroke = 8, noData = false,
}: {
  value: number; label: string; suffix?: string; accent: GaugeAccent;
  delay?: number; size?: number; stroke?: number; noData?: boolean;
}) {
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const clamped = Math.max(0, Math.min(100, value));
  const offset = circumference * (1 - clamped / 100);
  const theme = GAUGE_ACCENTS[accent];

  return (
    <motion.div
      initial={{ opacity: 0, y: 12, scale: 0.94 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ duration: 0.55, delay, type: "spring", stiffness: 140 }}
      className="flex flex-col items-center"
    >
      <div className="relative" style={{ width: size, height: size }}>
        <motion.div
          initial={{ opacity: 0 }} animate={{ opacity: [0, 0.9, 0.55] }}
          transition={{ duration: 2.4, delay: delay + 0.3, repeat: Infinity, repeatType: "reverse" }}
          className="absolute inset-0 rounded-full blur-xl"
          style={{ background: theme.glow }}
        />
        <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="relative -rotate-90">
          <circle cx={size / 2} cy={size / 2} r={radius} fill="none" stroke={theme.track} strokeWidth={stroke} />
          <motion.circle
            cx={size / 2} cy={size / 2} r={radius} fill="none"
            stroke={theme.stroke} strokeWidth={stroke} strokeLinecap="round"
            strokeDasharray={circumference}
            initial={{ strokeDashoffset: circumference }}
            animate={{ strokeDashoffset: offset }}
            transition={{ duration: 1.4, delay: delay + 0.15, ease: [0.22, 1, 0.36, 1] }}
            style={{ filter: `drop-shadow(0 0 6px ${theme.glow})` }}
          />
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center">
          <span className={`font-display font-black tabular-nums ${noData ? "text-[11px] uppercase tracking-wider" : "text-base"} ${theme.text}`}>
            {noData ? "No data" : <AnimatedNumber value={`${Math.round(clamped)}${suffix}`} delay={delay + 0.2} duration={1.2} />}
          </span>
        </div>
      </div>
      <span className="mt-2 text-[10px] font-mono font-bold uppercase tracking-wider text-white/60">{label}</span>
    </motion.div>
  );
}

function PulseGaugesGrid({ metrics, loading }: {
  metrics: { value: number; label: string; suffix?: string; accent: GaugeAccent; noData?: boolean }[];
  loading: boolean;
}) {
  return (
    <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-2 xl:grid-cols-4 gap-4 lg:gap-3 shrink-0">
      {metrics.map((m, i) => (
        <PulseGauge
          key={m.label}
          value={loading ? 0 : m.value}
          label={m.label}
          suffix={m.suffix}
          accent={m.accent}
          noData={!loading && m.noData}
          delay={0.15 + i * 0.1}
          size={86}
          stroke={7}
        />
      ))}
    </div>
  );
}

/* ==================== REASSIGN BOARD (Drag & Drop) ==================== */

function ReassignBoard({
  isOpen, onClose, courses, instructors, onReassign,
}: {
  isOpen: boolean; onClose: () => void; courses: Course[]; instructors: User[];
  onReassign: (courseId: string, instructorId: string | null) => Promise<boolean>;
}) {
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [hoverColumnId, setHoverColumnId] = useState<string | null>(null);
  const [savingId, setSavingId] = useState<string | null>(null);

  const MAX_LOAD = 5;
  const unassigned = courses.filter((c) => !c.instructorId && !c.instructorName);

  // R1-11: coursesFor uses normId
  const coursesFor = (inst: User) =>
    courses.filter((c) => normId(c.instructorId) === normId(inst.id));

  const handleDrop = async (targetInstructorId: string | null) => {
    if (!draggingId) return;
    setHoverColumnId(null);

    const course = courses.find((c) => c.id === draggingId);
    if (!course) return;

    const currentInstId = course.instructorId ? normId(course.instructorId) : "";
    const targetId = targetInstructorId ? normId(targetInstructorId) : "";

    if (currentInstId === targetId) { setDraggingId(null); return; }

    setSavingId(draggingId);
    setDraggingId(null);
    await onReassign(course.id, targetInstructorId);
    setSavingId(null);
  };

  const columns = [
    { id: null as string | null, name: "Unassigned", subtitle: undefined, courses: unassigned, load: unassigned.length },
    ...instructors.map((inst) => {
      const list = coursesFor(inst);
      return { id: inst.id as string | null, name: inst.fullName, subtitle: inst.specialization, courses: list, load: list.length };
    }),
  ];

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
          className="fixed inset-0 z-[55] flex flex-col bg-slate-950/85 backdrop-blur-md"
        >
          <motion.div
            initial={{ y: -20, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: -20, opacity: 0 }}
            transition={{ type: "spring", damping: 26, stiffness: 300 }}
            className="flex items-center justify-between px-4 sm:px-6 py-3.5 bg-slate-900 border-b border-slate-800 shrink-0"
          >
            <div className="flex items-center space-x-3 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-primary to-indigo-600 flex items-center justify-center shadow-lg shadow-primary/30 shrink-0">
                <Layers className="w-4 h-4 text-white" />
              </div>
              <div className="min-w-0">
                <h2 className="font-display font-bold text-white text-sm sm:text-base truncate">
                  Faculty Reassignment Board
                </h2>
                <p className="text-[10px] sm:text-xs font-mono text-slate-400 truncate">
                  Drag a course card onto an instructor column · Changes save instantly
                </p>
              </div>
            </div>
            <button
              onClick={onClose}
              className="w-9 h-9 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 flex items-center justify-center text-slate-300 transition shrink-0"
              aria-label="Close board"
            >
              <X className="w-4 h-4" />
            </button>
          </motion.div>

          <div className="flex-1 overflow-x-auto overflow-y-hidden p-4 sm:p-6">
            <div className="flex items-stretch gap-3 sm:gap-4 h-full min-w-max">
              {columns.map((col, i) => {
                const isOverloaded = col.load >= MAX_LOAD;
                const isWarn = col.load === MAX_LOAD - 1;
                const isHover = hoverColumnId === col.id;
                const isUnassigned = col.id === null;

                return (
                  <motion.div
                    key={col.id ?? "__unassigned__"}
                    initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }}
                    transition={{ delay: i * 0.04 }}
                    onDragOver={(e) => { e.preventDefault(); setHoverColumnId(col.id); }}
                    onDragLeave={() => { if (hoverColumnId === col.id) setHoverColumnId(null); }}
                    onDrop={(e) => { e.preventDefault(); handleDrop(col.id); }}
                    className={`relative flex flex-col w-64 shrink-0 rounded-2xl border transition-colors overflow-hidden ${
                      isUnassigned
                        ? "bg-slate-900/60 border-slate-700"
                        : isHover
                        ? "bg-emerald-950/40 border-emerald-500/60"
                        : "bg-slate-900/60 border-slate-800"
                    }`}
                  >
                    <div className="p-3 border-b border-slate-800 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center space-x-1.5">
                          <span className="text-xs font-bold text-white truncate">{col.name}</span>
                          {!isUnassigned && isOverloaded && <AlertTriangle className="w-3 h-3 text-red-400 shrink-0" />}
                          {!isUnassigned && isWarn && <AlertTriangle className="w-3 h-3 text-amber-400 shrink-0" />}
                        </div>
                        {col.subtitle && (
                          <p className="text-[10px] font-mono text-slate-500 truncate">{col.subtitle}</p>
                        )}
                      </div>
                      <span className={`shrink-0 inline-flex items-center px-2 py-0.5 rounded-md border text-[10px] font-mono font-bold ${
                        isUnassigned ? "bg-slate-800 text-slate-400 border-slate-700"
                        : isOverloaded ? "bg-red-500/15 text-red-300 border-red-500/40"
                        : isWarn ? "bg-amber-500/15 text-amber-300 border-amber-500/40"
                        : "bg-emerald-500/15 text-emerald-300 border-emerald-500/40"
                      }`}>
                        {col.load}{!isUnassigned && `/${MAX_LOAD}`}
                      </span>
                    </div>

                    <div className="p-2 flex-1 space-y-2 overflow-y-auto min-h-[200px]">
                      {col.courses.map((c) => {
                        const isSaving = savingId === c.id;
                        const isDragging = draggingId === c.id;
                        return (
                          <motion.div
                            key={c.id} layout
                            draggable={!isSaving}
                            onDragStart={(e) => {
                              if (isSaving) { e.preventDefault(); return; }
                              setDraggingId(c.id);
                              try { (e as any).dataTransfer?.setData("text/plain", c.id); } catch {}
                            }}
                            onDragEnd={() => { setDraggingId(null); setHoverColumnId(null); }}
                            whileDrag={{ scale: 1.04, rotate: 2, zIndex: 50 }}
                            whileHover={{ y: -1 }}
                            className={`group relative bg-slate-800 border border-slate-700 rounded-xl p-2.5 cursor-grab active:cursor-grabbing transition shadow-sm hover:shadow-md hover:border-primary/40 ${
                              isDragging ? "opacity-40 border-dashed"
                              : isSaving ? "opacity-70 cursor-wait"
                              : ""
                            }`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <span className="inline-block text-[9px] font-mono font-bold text-primary bg-primary/10 border border-primary/30 px-1.5 py-0.5 rounded">
                                  {c.courseCode}
                                </span>
                                <p className="text-[11px] text-slate-300 font-medium truncate mt-1.5">{c.courseTitle}</p>
                              </div>
                              {isSaving
                                ? <RefreshCw className="w-3 h-3 text-amber-400 animate-spin shrink-0 mt-1" />
                                : <GripVertical className="w-3.5 h-3.5 text-slate-500 group-hover:text-slate-300 shrink-0 mt-0.5 transition" />}
                            </div>
                            <div className="flex items-center justify-between mt-2 pt-1.5 border-t border-slate-700/60">
                              <span className="text-[9px] font-mono text-slate-500">{c.creditHours ?? "?"} CR</span>
                              {/* R1-12: Unassign button directly calls onReassign */}
                              {!isUnassigned && (
                                <button
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setSavingId(c.id);
                                    onReassign(c.id, null).finally(() => setSavingId(null));
                                  }}
                                  className="text-[9px] font-mono font-bold text-slate-500 hover:text-red-400 transition"
                                  title="Unassign"
                                >
                                  × unassign
                                </button>
                              )}
                            </div>
                          </motion.div>
                        );
                      })}

                      {col.courses.length === 0 && (
                        <div className={`flex flex-col items-center justify-center py-8 rounded-xl border-2 border-dashed transition ${
                          isHover ? "border-emerald-500/60 bg-emerald-500/5" : "border-slate-700/60"
                        }`}>
                          <p className="text-[10px] font-mono text-slate-500">{isHover ? "Drop here" : "Empty"}</p>
                        </div>
                      )}
                    </div>

                    {isHover && (
                      <motion.div
                        initial={{ opacity: 0 }} animate={{ opacity: 1 }}
                        className="pointer-events-none absolute inset-0 rounded-2xl ring-2 ring-emerald-400/40"
                      />
                    )}
                  </motion.div>
                );
              })}
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

/* ==================== CONFETTI ==================== */

function fireConfettiBurst({ x = 0.5, y = 0.7, count = 70 }: { x?: number; y?: number; count?: number } = {}) {
  const palette = ["#3b82f6", "#8b5cf6", "#10b981", "#fbbf24", "#a78bfa"];
  confetti({
    particleCount: count, spread: 70, origin: { x, y }, colors: palette,
    scalar: 0.95, ticks: 180, gravity: 0.9, decay: 0.92, startVelocity: 45, zIndex: 9999,
  });
  setTimeout(() => {
    confetti({
      particleCount: Math.floor(count * 0.55), spread: 110, origin: { x, y },
      colors: palette, scalar: 0.7, ticks: 140, gravity: 0.8, zIndex: 9999,
    });
  }, 120);
}

/* ==================== TOAST STACK ==================== */

type ToastShape = {
  id: string; type: "success" | "error"; title: string; message?: string;
  duration?: number; action?: { label: string; onClick: () => void };
};

function ToastStack({ toasts, onDismiss }: { toasts: ToastShape[]; onDismiss: (id: string) => void }) {
  return (
    <div className="fixed top-4 right-4 z-[70] flex flex-col items-end space-y-2 pointer-events-none">
      <AnimatePresence>
        {toasts.map((t) => {
          const isSuccess = t.type === "success";
          const Icon = isSuccess ? CheckCircle2 : AlertCircle;
          return (
            <motion.div
              key={t.id} layout
              initial={{ opacity: 0, x: 60, scale: 0.9 }}
              animate={{ opacity: 1, x: 0, scale: 1 }}
              exit={{ opacity: 0, x: 60, scale: 0.9 }}
              transition={{ type: "spring", damping: 24, stiffness: 300 }}
              className="pointer-events-auto w-full max-w-sm bg-white rounded-2xl shadow-2xl shadow-slate-900/10 border border-slate-200 overflow-hidden"
            >
              <div className={`h-1 w-full ${
                isSuccess ? "bg-gradient-to-r from-emerald-400 to-teal-500" : "bg-gradient-to-r from-red-400 to-orange-500"
              }`} />
              <div className="p-3.5 flex items-start space-x-3">
                <motion.div
                  initial={{ scale: 0, rotate: -90 }} animate={{ scale: 1, rotate: 0 }}
                  transition={{ type: "spring", damping: 12, stiffness: 260, delay: 0.08 }}
                  className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                    isSuccess ? "bg-emerald-50 text-emerald-600 border border-emerald-200"
                    : "bg-red-50 text-red-600 border border-red-200"
                  }`}
                >
                  <Icon className="w-5 h-5" />
                </motion.div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center space-x-1.5">
                    <h4 className="text-sm font-bold text-slate-900 truncate">{t.title}</h4>
                    {isSuccess && <PartyPopper className="w-3.5 h-3.5 text-amber-500 shrink-0" />}
                  </div>
                  {t.message && (
                    <p className="text-[11px] text-slate-500 font-mono mt-0.5 line-clamp-2 break-words">{t.message}</p>
                  )}
                </div>
                <button
                  onClick={() => onDismiss(t.id)}
                  className="w-6 h-6 rounded-md flex items-center justify-center text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition shrink-0"
                  aria-label="Dismiss"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              {/* R1-13: progress bar respects per-toast duration */}
              <motion.div
                initial={{ width: "100%" }} animate={{ width: "0%" }}
                transition={{ duration: (t.duration ?? 3500) / 1000, ease: "linear" }}
                className={`h-0.5 ${isSuccess ? "bg-emerald-400/70" : "bg-red-400/70"}`}
              />
            </motion.div>
          );
        })}
      </AnimatePresence>
    </div>
  );
}

/* ==================== UPGRADE HELPERS ==================== */

function normId(id: string | number | null | undefined): string {
  return String(id ?? "").replace(/^U_/, "");
}

function academicYearLabel(now: Date = new Date()): string {
  const year = now.getFullYear();
  const month = now.getMonth();
  const startYear = month >= 8 ? year : year - 1;
  return `${startYear}/${startYear + 1}`;
}

function formatAcademicYearRange(year: number): string {
  return Number.isFinite(year) && year > 0 ? `${year}/${year + 1}` : "—";
}

const TAB_ORDER: Tab[] = ["overview", "courses", "schedule", "faculty", "evaluations", "alerts", "facilities", "analytics"];

function downloadCSV(filename: string, rows: (string | number | null | undefined)[][]) {
  const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const csv = "\ufeff" + rows.map((r) => r.map(esc).join(",")).join("\n");
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8;" }));
  const a = document.createElement("a");
  a.href = url; a.download = filename; a.click();
  URL.revokeObjectURL(url);
}

function ExportButton({ onClick, label = "Export CSV" }: { onClick: () => void; label?: string }) {
  return (
    <button
      onClick={onClick}
      className="inline-flex items-center space-x-2 px-3.5 py-2.5 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-600 hover:border-primary/40 hover:text-primary hover:shadow-sm transition"
    >
      <Download className="w-4 h-4" /><span>{label}</span>
    </button>
  );
}

/* ==================== INSIGHTS ENGINE ==================== */

function buildInsights({ courses, instructors, grades, evaluations }: {
  courses: Course[]; instructors: User[]; grades: Grade[]; evaluations: InstructorEvaluation[];
}): Insight[] {
  const out: Insight[] = [];
  const unassigned = courses.filter((c) => !c.instructorId && !c.instructorName);
  if (unassigned.length > 0) {
    out.push({
      id: "unassigned-courses",
      severity: unassigned.length >= 3 ? "critical" : "warning",
      title: unassigned.length === 1 ? "1 course has no instructor" : `${unassigned.length} courses have no instructor`,
      detail: unassigned.slice(0, 3).map((c) => c.courseCode).join(", ") + (unassigned.length > 3 ? "…" : ""),
      icon: "unassigned", action: { kind: "board" },
    });
  }
  const overloaded = instructors
    .map((inst) => ({ inst, load: courses.filter((c) => normId(c.instructorId) === normId(inst.id)).length }))
    .filter((x) => x.load >= 5);
  if (overloaded.length > 0) {
    out.push({
      id: "overloaded-instructors", severity: "critical",
      title: overloaded.length === 1 ? "1 instructor is overloaded" : `${overloaded.length} instructors are overloaded`,
      detail: overloaded.map((x) => `${x.inst.fullName} (${x.load})`).slice(0, 3).join(" · "),
      icon: "overload", action: { kind: "tab", target: "faculty" },
    });
  }
  if (courses.length > 0) {
    const idle = instructors.filter(
      (inst) => courses.filter((c) => normId(c.instructorId) === normId(inst.id)).length === 0
    );
    if (idle.length > 0) {
      out.push({
        id: "idle-instructors", severity: "info",
        title: idle.length === 1 ? "1 instructor has no courses" : `${idle.length} instructors have no courses`,
        detail: idle.map((i) => i.fullName).slice(0, 3).join(" · ") + (idle.length > 3 ? "…" : ""),
        icon: "idle", action: { kind: "tab", target: "faculty" },
      });
    }
  }
  const ratings = instructors
    .map((inst) => {
      const evs = evaluations.filter((e) => normId(e.instructorId) === normId(inst.id));
      if (evs.length < 3) return null;
      const avg = evs.reduce((s, e) => s + (e.overallRating || 0), 0) / evs.length;
      return { inst, avg };
    })
    .filter((x): x is { inst: User; avg: number } => x !== null && x.avg < 3.0);
  if (ratings.length > 0) {
    out.push({
      id: "low-rated", severity: "warning",
      title: ratings.length === 1 ? "1 instructor rated below 3.0" : `${ratings.length} instructors rated below 3.0`,
      detail: ratings.map((x) => `${x.inst.fullName} (${x.avg.toFixed(1)}★)`).slice(0, 3).join(" · "),
      icon: "lowRating", action: { kind: "tab", target: "evaluations" },
    });
  }
  const gradesWithCourse = grades.filter((g: any) => typeof g.courseId !== "undefined" && g.courseId !== null);
  if (gradesWithCourse.length > 0) {
    const lowPass: { code: string; rate: number }[] = [];
    courses.forEach((c) => {
      const cg = gradesWithCourse.filter((g: any) => normId(g.courseId) === normId(c.id));
      if (cg.length < 5) return;
      const passed = cg.filter((g) => (g.totalGrade ?? 0) >= 50).length;
      const rate = (passed / cg.length) * 100;
      if (rate < 50) lowPass.push({ code: c.courseCode, rate });
    });
    if (lowPass.length > 0) {
      out.push({
        id: "low-pass-courses", severity: "critical",
        title: lowPass.length === 1 ? "1 course has pass rate below 50%" : `${lowPass.length} courses have pass rate below 50%`,
        detail: lowPass.map((x) => `${x.code} (${x.rate.toFixed(0)}%)`).slice(0, 3).join(" · "),
        icon: "lowPass", action: { kind: "tab", target: "courses" },
      });
    }
  }
  const rank = { critical: 0, warning: 1, info: 2 } as const;
  return out.sort((a, b) => rank[a.severity] - rank[b.severity]);
}

/* ==================== SMART INSIGHTS PANEL ==================== */

function SmartInsights({ insights, onAction }: { insights: Insight[]; onAction: (a: InsightAction) => void }) {
  if (insights.length === 0) {
    return (
      <div className="bg-gradient-to-br from-emerald-50 to-teal-50 rounded-2xl border border-emerald-200 p-6 flex items-center space-x-4">
        <div className="w-12 h-12 rounded-xl bg-emerald-500/15 border border-emerald-300/60 flex items-center justify-center text-emerald-600 shrink-0">
          <CheckCircle2 className="w-6 h-6" />
        </div>
        <div>
          <h3 className="font-display font-bold text-emerald-900">All clear</h3>
          <p className="text-xs text-emerald-700 mt-0.5">No faculty, course, or student issues need attention right now.</p>
        </div>
      </div>
    );
  }

  const severityStyles: Record<InsightSeverity, {
    container: string; iconWrap: string; iconColor: string;
    titleColor: string; detailColor: string; badge: string; badgeLabel: string;
  }> = {
    critical: {
      container: "bg-red-50/80 border-red-200 hover:border-red-300 hover:bg-red-50",
      iconWrap: "bg-red-500/15 border-red-300/60", iconColor: "text-red-600",
      titleColor: "text-red-900", detailColor: "text-red-700",
      badge: "bg-red-500/15 text-red-700 border-red-300/60", badgeLabel: "CRITICAL",
    },
    warning: {
      container: "bg-amber-50/80 border-amber-200 hover:border-amber-300 hover:bg-amber-50",
      iconWrap: "bg-amber-500/15 border-amber-300/60", iconColor: "text-amber-600",
      titleColor: "text-amber-900", detailColor: "text-amber-700",
      badge: "bg-amber-500/15 text-amber-700 border-amber-300/60", badgeLabel: "WARNING",
    },
    info: {
      container: "bg-blue-50/80 border-blue-200 hover:border-blue-300 hover:bg-blue-50",
      iconWrap: "bg-blue-500/15 border-blue-300/60", iconColor: "text-blue-600",
      titleColor: "text-blue-900", detailColor: "text-blue-700",
      badge: "bg-blue-500/15 text-blue-700 border-blue-300/60", badgeLabel: "INFO",
    },
  };

  const iconFor = (icon: Insight["icon"]) => {
    switch (icon) {
      case "unassigned": return BookOpen;
      case "overload": return AlertTriangle;
      case "idle": return Users;
      case "lowRating": return Sparkles;
      case "lowPass": return Target;
      default: return AlertCircle;
    }
  };

  return (
    <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-5 space-y-3">
      <div className="flex items-center justify-between">
        <div className="flex items-center space-x-2">
          <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-primary to-indigo-600 flex items-center justify-center shadow-sm">
            <Zap className="w-4 h-4 text-white" />
          </div>
          <div>
            <h3 className="font-display font-bold text-slate-900 text-sm">What needs your attention</h3>
            <p className="text-[10px] font-mono text-slate-400">{insights.length} signal{insights.length !== 1 ? "s" : ""} · computed from live data</p>
          </div>
        </div>
      </div>
      <div className="space-y-2">
        {insights.map((insight, i) => {
          const style = severityStyles[insight.severity];
          const Icon = iconFor(insight.icon);
          const clickable = Boolean(insight.action);
          return (
            <motion.button
              key={insight.id} type="button"
              initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }}
              transition={{ delay: i * 0.04 }}
              onClick={() => insight.action && onAction(insight.action)}
              disabled={!clickable}
              className={`w-full text-left rounded-xl border p-3 transition-all flex items-start space-x-3 ${style.container} ${clickable ? "cursor-pointer" : "cursor-default"}`}
            >
              <div className={`w-9 h-9 rounded-lg border flex items-center justify-center shrink-0 ${style.iconWrap}`}>
                <Icon className={`w-4 h-4 ${style.iconColor}`} />
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center space-x-2 flex-wrap gap-y-0.5">
                  <span className={`text-xs font-bold ${style.titleColor}`}>{insight.title}</span>
                  <span className={`text-[9px] font-mono font-bold px-1.5 py-0.5 rounded border ${style.badge}`}>
                    {style.badgeLabel}
                  </span>
                </div>
                <p className={`text-[11px] mt-0.5 truncate ${style.detailColor}`}>{insight.detail}</p>
              </div>
              {clickable && <ChevronRight className={`w-4 h-4 shrink-0 mt-1 ${style.iconColor} opacity-60`} />}
            </motion.button>
          );
        })}
      </div>
    </div>
  );
}

/* ==================== FACULTY DRAWER ==================== */

function FacultyDrawer({
  instructor, courses, average, onClose, onAssign, onReassignModal,
}: {
  instructor: User | null; courses: Course[]; average: number | null;
  onClose: () => void;
  onAssign: (courseId: string, instructorId: string | null) => Promise<boolean>;
  onReassignModal: (c: Course) => void;
}) {
  const [pick, setPick] = useState("");
  useEffect(() => setPick(""), [instructor?.id]);

  const mine = instructor ? courses.filter((c) => normId(c.instructorId) === normId(instructor.id)) : [];
  const free = courses.filter((c) => !c.instructorId && !c.instructorName);
  const credits = mine.reduce((s, c) => s + (Number(c.creditHours) || 0), 0);
  const MAX = 5;
  const pct = Math.min(100, (mine.length / MAX) * 100);
  const bar =
    mine.length >= MAX ? "from-red-400 to-rose-500"
    : mine.length === MAX - 1 ? "from-amber-400 to-orange-500"
    : "from-emerald-400 to-teal-500";

  return (
    <AnimatePresence>
      {instructor && (
        <div className="fixed inset-0 z-[58]">
          <motion.div
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            onClick={onClose}
            className="absolute inset-0 bg-slate-950/50 backdrop-blur-sm"
          />
          <motion.aside
            initial={{ x: "100%" }} animate={{ x: 0 }} exit={{ x: "100%" }}
            transition={{ type: "spring", damping: 30, stiffness: 300 }}
            className="absolute right-0 inset-y-0 w-full max-w-md bg-white shadow-2xl flex flex-col"
          >
            <div className="relative bg-gradient-to-br from-[#071526] via-[#0b2136] to-[#0d2942] p-6 text-white overflow-hidden">
              <div className="absolute -top-16 right-0 w-56 h-56 bg-amber-500/20 rounded-full blur-3xl pointer-events-none" />
              <button
                onClick={onClose}
                className="absolute top-4 right-4 w-9 h-9 rounded-xl bg-white/10 hover:bg-white/20 border border-white/20 flex items-center justify-center"
                aria-label="Close"
              >
                <X className="w-4 h-4" />
              </button>
              <div className="relative flex items-center space-x-4">
                <div className="w-14 h-14 rounded-2xl bg-gradient-to-br from-blue-500 via-indigo-500 to-purple-600 flex items-center justify-center text-xl font-bold shadow-lg">
                  {instructor.fullName.charAt(0)}
                </div>
                <div className="min-w-0">
                  <h3 className="font-display font-bold text-lg truncate">{instructor.fullName}</h3>
                  <p className="text-xs font-mono text-slate-300/90 truncate">
                    {instructor.specialization || "Faculty"} • {instructor.department || "SE"}
                  </p>
                  {instructor.officeHours && (
                    <p className="text-[11px] font-mono text-amber-300 mt-1 flex items-center space-x-1">
                      <Clock className="w-3 h-3" /><span>{instructor.officeHours}</span>
                    </p>
                  )}
                </div>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-6 space-y-6">
              <div className="grid grid-cols-3 gap-3">
                {[
                  { l: "COURSES", v: String(mine.length) },
                  { l: "CREDITS", v: String(credits) },
                  { l: "RATING", v: average != null ? average.toFixed(1) : "—" },
                ].map((s) => (
                  <div key={s.l} className="bg-slate-50 rounded-xl p-3 border border-slate-100 text-center">
                    <span className="block text-[10px] font-mono text-slate-400">{s.l}</span>
                    <strong className="block text-xl text-slate-900 mt-0.5">{s.v}</strong>
                  </div>
                ))}
              </div>

              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-bold text-slate-700">Workload</span>
                  <span className="font-mono text-slate-500">{mine.length}/{MAX}</span>
                </div>
                <div className="h-2.5 rounded-full bg-slate-100 overflow-hidden">
                  <motion.div
                    initial={{ width: 0 }} animate={{ width: `${pct}%` }}
                    transition={{ duration: 0.7, ease: "easeOut" }}
                    className={`h-full rounded-full bg-gradient-to-r ${bar}`}
                  />
                </div>
              </div>

              <div className="space-y-2">
                <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500">Assigned courses</h4>
                {mine.length === 0 && <p className="text-xs text-slate-400 py-4 text-center">No courses yet.</p>}
                {mine.map((c) => (
                  <div key={c.id} className="flex items-center justify-between p-3 rounded-xl border border-slate-200">
                    <div className="min-w-0">
                      <span className="text-[10px] font-mono font-bold text-primary">{c.courseCode}</span>
                      <p className="text-sm font-semibold text-slate-800 truncate">{c.courseTitle}</p>
                    </div>
                    <div className="flex items-center space-x-3 shrink-0">
                      <button onClick={() => onReassignModal(c)} className="text-[11px] font-bold text-primary hover:underline">Move</button>
                      <button onClick={() => onAssign(c.id, null)} className="text-[11px] font-bold text-slate-400 hover:text-red-500">Unassign</button>
                    </div>
                  </div>
                ))}
              </div>

              <div className="space-y-2">
                <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500">Quick assign</h4>
                {free.length === 0 ? (
                  <p className="text-xs text-slate-400">Every course has an instructor.</p>
                ) : (
                  <div className="flex gap-2">
                    <select
                      value={pick}
                      onChange={(e) => setPick(e.target.value)}
                      className="flex-1 rounded-xl border border-slate-200 px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary/20"
                    >
                      <option value="">Unassigned course…</option>
                      {free.map((c) => (
                        <option key={c.id} value={c.id}>{c.courseCode} · {c.courseTitle}</option>
                      ))}
                    </select>
                    <button
                      disabled={!pick}
                      onClick={async () => { await onAssign(pick, instructor.id); setPick(""); }}
                      className="px-4 rounded-xl bg-gradient-to-r from-primary to-indigo-600 text-white text-xs font-bold disabled:opacity-50"
                    >
                      Assign
                    </button>
                  </div>
                )}
              </div>
            </div>
          </motion.aside>
        </div>
      )}
    </AnimatePresence>
  );
}

/* ==================== CIRCULARS PANEL ==================== */

function CircularsPanel({
  circulars, onSend, onTogglePin, onDelete, audienceCounts,
}: {
  circulars: Circular[];
  onSend: (c: Pick<Circular, "title" | "body" | "audience" | "priority">) => Promise<void>;
  onTogglePin: (id: string) => void;
  onDelete: (id: string) => void;
  audienceCounts: { Faculty: number; Students: number; Everyone: number };
}) {
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [audience, setAudience] = useState<Circular["audience"]>("Faculty");
  const [priority, setPriority] = useState<Circular["priority"]>("Normal");
  const [sending, setSending] = useState(false);
  const [audienceMenuOpen, setAudienceMenuOpen] = useState(false);
  const LIMIT = 500;

  useEffect(() => {
    if (!audienceMenuOpen) return;
    const handler = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      if (!target.closest("[data-audience-menu]")) setAudienceMenuOpen(false);
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [audienceMenuOpen]);

  const ready = title.trim().length > 0 && body.trim().length > 0 && !sending;

  const sorted = [...circulars].sort(
    (a, b) => Number(b.pinned) - Number(a.pinned) || b.at.getTime() - a.at.getTime()
  );

  const handleSend = async () => {
    if (!ready) return;
    setSending(true);
    try {
      await onSend({ title: title.trim(), body: body.trim(), audience, priority });
      setTitle(""); setBody(""); setPriority("Normal");
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-5 gap-6">
      <div className="lg:col-span-2 bg-white rounded-2xl border border-slate-200 shadow-sm p-6 space-y-4 self-start">
        <div className="flex items-center space-x-2">
          <Megaphone className="w-5 h-5 text-red-500" />
          <h3 className="font-display font-bold text-slate-900">New circular</h3>
        </div>
        <input
          value={title} onChange={(e) => setTitle(e.target.value)} disabled={sending}
          placeholder="Title"
          className="w-full rounded-xl border border-slate-200 px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary disabled:opacity-60"
        />
        <div>
          <textarea
            value={body}
            onChange={(e) => setBody(e.target.value.slice(0, LIMIT))}
            disabled={sending} rows={5} placeholder="Write your message…"
            className="w-full rounded-xl border border-slate-200 px-4 py-2.5 text-sm resize-none focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary disabled:opacity-60"
          />
          <p className="text-[10px] font-mono text-slate-400 text-right">{body.length}/{LIMIT}</p>
        </div>
        <div className="flex items-center gap-2">
          <div className="relative flex-1" data-audience-menu>
            <button
              type="button"
              onClick={() => setAudienceMenuOpen((o) => !o)}
              disabled={sending}
              className="w-full flex items-center justify-between px-3 py-2.5 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-700 hover:border-primary/40 transition disabled:opacity-60"
            >
              <span className="flex items-center space-x-2">
                <Users className="w-3.5 h-3.5 text-slate-400" />
                <span>{audience}</span>
                <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-100 text-slate-500">
                  {audienceCounts[audience]}
                </span>
              </span>
              <ChevronDown className={`w-4 h-4 text-slate-400 transition-transform ${audienceMenuOpen ? "rotate-180" : ""}`} />
            </button>
            <AnimatePresence>
              {audienceMenuOpen && !sending && (
                <motion.div
                  initial={{ opacity: 0, y: -4, scale: 0.98 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: -4, scale: 0.98 }}
                  transition={{ duration: 0.15 }}
                  className="absolute top-full left-0 right-0 mt-1 z-10 bg-white rounded-xl border border-slate-200 shadow-lg overflow-hidden"
                >
                  {(["Faculty", "Students", "Everyone"] as const).map((a) => (
                    <button
                      key={a} type="button"
                      onClick={() => { setAudience(a); setAudienceMenuOpen(false); }}
                      className={`w-full flex items-center justify-between px-3 py-2.5 text-xs font-bold transition ${
                        audience === a ? "bg-primary/5 text-primary" : "text-slate-600 hover:bg-slate-50"
                      }`}
                    >
                      <span className="flex items-center space-x-2">
                        {audience === a && <Check className="w-3.5 h-3.5 text-primary" />}
                        {audience !== a && <span className="w-3.5 h-3.5" />}
                        <span>{a}</span>
                      </span>
                      <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-100 text-slate-500">
                        {audienceCounts[a]}
                      </span>
                    </button>
                  ))}
                </motion.div>
              )}
            </AnimatePresence>
          </div>
          <button
            onClick={() => setPriority((p) => (p === "Urgent" ? "Normal" : "Urgent"))}
            disabled={sending}
            className={`shrink-0 px-3 py-2.5 rounded-xl text-xs font-bold border transition ${
              priority === "Urgent"
                ? "bg-red-50 text-red-700 border-red-300"
                : "bg-white text-slate-500 border-slate-200 hover:border-red-200"
            }`}
          >
            {priority === "Urgent" ? "● Urgent" : "Mark urgent"}
          </button>
        </div>
        <motion.button
          whileHover={{ scale: ready ? 1.02 : 1 }}
          whileTap={{ scale: ready ? 0.98 : 1 }}
          disabled={!ready} onClick={handleSend}
          className="w-full py-3 rounded-xl bg-gradient-to-r from-primary to-indigo-600 text-white text-sm font-bold shadow-lg shadow-primary/30 disabled:opacity-50 disabled:shadow-none flex items-center justify-center space-x-2"
        >
          {sending ? (
            <><RefreshCw className="w-4 h-4 animate-spin" /><span>Saving draft for {audienceCounts[audience]}…</span></>
          ) : (
            <><Send className="w-4 h-4" /><span>Save draft to {audience} ({audienceCounts[audience]})</span></>
          )}
        </motion.button>
      </div>

      <div className="lg:col-span-3 space-y-3">
        <AnimatePresence initial={false}>
          {sorted.map((c) => (
            <motion.div
              key={c.id} layout
              initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96 }}
              className={`bg-white rounded-2xl border p-5 space-y-2 ${
                c.priority === "Urgent" ? "border-red-200" : "border-slate-200"
              }`}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center flex-wrap gap-2">
                    <h4 className="font-bold text-slate-900 truncate">{c.title}</h4>
                    {c.priority === "Urgent" && (
                      <span className="text-[9px] font-mono font-bold px-1.5 py-0.5 rounded border bg-red-50 text-red-700 border-red-200">
                        URGENT
                      </span>
                    )}
                    <span className="text-[9px] font-mono font-bold px-1.5 py-0.5 rounded border bg-slate-50 text-slate-500 border-slate-200">
                      {c.audience.toUpperCase()}
                      {c.recipientCount ? ` · ${c.recipientCount} recipients` : ""}
                    </span>
                  </div>
                  <p className="text-[11px] font-mono text-slate-400 mt-0.5">
                    {c.at.toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}
                  </p>
                </div>
                <div className="flex items-center space-x-1 shrink-0">
                  <button
                    onClick={() => onTogglePin(c.id)}
                    className={`p-1.5 rounded-lg hover:bg-slate-100 transition ${c.pinned ? "text-amber-500" : "text-slate-400"}`}
                    aria-label="Pin" title={c.pinned ? "Unpin" : "Pin to top"}
                  >
                    <Pin className="w-4 h-4" />
                  </button>
                  <button
                    onClick={() => onDelete(c.id)}
                    className="p-1.5 rounded-lg text-slate-400 hover:text-red-500 hover:bg-slate-100 transition"
                    aria-label="Delete" title="Delete circular"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>
              <p className="text-sm text-slate-600 whitespace-pre-wrap">{c.body}</p>
            </motion.div>
          ))}
        </AnimatePresence>
        {sorted.length === 0 && (
          <div className="bg-white rounded-2xl border border-dashed border-slate-300 p-10 text-center space-y-2">
            <Megaphone className="w-10 h-10 text-slate-300 mx-auto" />
            <p className="text-sm text-slate-400">Sent circulars will appear here.</p>
            <p className="text-[11px] text-slate-400">Write your first message on the left to get started.</p>
          </div>
        )}
      </div>
    </div>
  );
}

function CalendarAnnouncementsPanel({
  announcements,
  calendarEvents,
  onRefresh,
}: {
  announcements: Announcement[];
  calendarEvents: AcademicCalendarEvent[];
  onRefresh: () => void;
}) {
  const bulletins = announcements.filter((announcement) => announcement.courseTitle !== "Academic Calendar");

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-display font-bold text-slate-900">Academic bulletin & calendar</h2>
          <p className="mt-1 text-sm text-slate-500">Published university updates for department heads.</p>
        </div>
        <button
          type="button"
          onClick={onRefresh}
          className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-700"
        >
          <RefreshCw className="h-4 w-4" />
          Refresh
        </button>
      </div>

      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <h3 className="font-display font-bold text-slate-900">Academic calendar</h3>
        {calendarEvents.length === 0 ? (
          <p className="mt-3 text-sm text-slate-500">No published calendar events.</p>
        ) : (
          <div className="mt-3 divide-y divide-slate-100">
            {calendarEvents.map((event) => (
              <article key={event.id} className="py-3 first:pt-0 last:pb-0">
                <p className="text-[10px] font-mono uppercase tracking-wide text-slate-400">
                  {event.eventType.replaceAll("_", " ")} · Year {event.academicYear}, Semester {event.semester}
                </p>
                <h4 className="mt-1 font-semibold text-slate-900">{event.title}</h4>
                <p className="mt-1 text-xs text-slate-500">
                  {new Date(`${event.startDate}T00:00:00`).toLocaleDateString()} – {new Date(`${event.endDate}T00:00:00`).toLocaleDateString()}
                </p>
              </article>
            ))}
          </div>
        )}
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <h3 className="font-display font-bold text-slate-900">Announcements</h3>
        {bulletins.length === 0 ? (
          <p className="mt-3 text-sm text-slate-500">No published announcements.</p>
        ) : (
          <div className="mt-3 divide-y divide-slate-100">
            {bulletins.map((announcement) => (
              <article key={announcement.id} className="py-3 first:pt-0 last:pb-0">
                <p className="text-[10px] font-mono text-slate-400">
                  {new Date(announcement.postedAt).toLocaleDateString()} · {announcement.postedBy}
                </p>
                <h4 className="mt-1 font-semibold text-slate-900">{announcement.title}</h4>
                <p className="mt-1 whitespace-pre-wrap text-sm text-slate-600">{announcement.content}</p>
              </article>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}