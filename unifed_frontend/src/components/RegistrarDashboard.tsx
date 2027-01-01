import { useState, useEffect, useRef, useCallback, type FormEvent } from "react";
import type { User, Course, Grade, SystemSettings, OfficialSemesterGradeReport, OfficialAcademicTranscript } from "../types";
import {
  CampusDatabase,
  type AcademicCalendarEvent,
  type RegistrationSlip,
} from "../services/api";
import { UniversityTopBar, AcademicFooter } from "./UniversityHeader";
import { SmartClearancePortal } from "./SmartClearancePortal";
import { SmartCampusAlerts } from "./SmartCampusAlerts";
import { RegistrarCommandCenter } from "./RegistrarCommandCenter";
import { StudentPortfolio } from "./StudentPortfolio";
import { CopyableId } from "./CopyableId";
import {
  Users,
  FileText,
  Calendar,
  ShieldCheck,
  Radio,
  Search,
  X,
  GraduationCap,
  Mail,
  Phone,
  Award,
  TrendingUp,
  AlertCircle,
  CheckCircle2,
  Pencil,
  Plus,
  Save,
  UserCircle2,
  RefreshCw,
  Home,
  Trash2,
} from "lucide-react";
import { motion, AnimatePresence } from "motion/react";
import { Toaster, toast } from "sonner";
import {
  deriveRegistrarNotifications,
  getReadIds,
  markRead,
  markAllRead,
} from "../utils/notifications";

const STUDENT_PROGRAM_OPTIONS = ["Regular", "Extension", "Distance", "Remedial"] as const;

/**
 * Small animated count-up used by the hero + stat cards.
 * Runs once on mount, then stays at the target value.
 */
function useCountUp(target: number, duration = 700) {
  const [value, setValue] = useState(0);
  const valueRef = useRef(0);

  // keep ref in sync so we can animate *from* the current value
  useEffect(() => {
    valueRef.current = value;
  }, [value]);

  useEffect(() => {
    const from = valueRef.current;
    if (from === target) return;

    const start = performance.now();
    let raf = 0;
    const tick = (now: number) => {
      const progress = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - progress, 3);
      const next = Math.round(from + (target - from) * eased);
      setValue(next);
      if (progress < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, duration]);

  return value;
}

/**
 * Stat card: big number, small label, hover lift.
 */
function StatCard({
  label,
  value,
  icon: Icon,
  tone = "gold",
}: {
  label: string;
  value: number;
  icon: React.ComponentType<{ className?: string }>;
  tone?: "gold" | "danger" | "info" | "success";
}) {
  const toneMap: Record<string, { bg: string; fg: string }> = {
    gold: { bg: "bg-[#c59b27]/10", fg: "text-[#a8811f]" },
    danger: { bg: "bg-red-50", fg: "text-red-600" },
    info: { bg: "bg-blue-50", fg: "text-blue-600" },
    success: { bg: "bg-emerald-50", fg: "text-emerald-600" },
  };
  const t = toneMap[tone];

  return (
    <div className="group bg-white border border-slate-200/70 rounded-2xl p-4 sm:p-5 hover:border-slate-300 hover:shadow-[0_8px_30px_-12px_rgba(15,23,42,0.12)] transition-all duration-200">
      <div className="flex items-center justify-between mb-3">
        <span className="text-[10px] sm:text-[11px] font-mono uppercase tracking-[0.15em] text-slate-500">
          {label}
        </span>
        <div
          className={`w-8 h-8 rounded-lg ${t.bg} flex items-center justify-center ${t.fg} transition-transform group-hover:scale-110`}
        >
          <Icon className="w-4 h-4" />
        </div>
      </div>
      <p className="font-display text-3xl sm:text-4xl leading-none text-slate-900 tabular-nums">
        {value}
      </p>
    </div>
  );
}

export function RegistrarDashboard({ user, onLogout }: { user: User; onLogout: () => void }) {
const [activeTab, setActiveTab] = useState<
  "overview" | "records" | "grades" | "calendar" | "clearance" | "alerts" | "registration" | "add_drop"
>("overview");
  const [isMobileNavOpen, setIsMobileNavOpen] = useState(false);
  const [students, setStudents] = useState<User[]>([]);
  const [courses, setCourses] = useState<Course[]>([]);
  const [grades, setGrades] = useState<Grade[]>([]);
  const [enrollmentStudentId, setEnrollmentStudentId] = useState("");
  const [enrollmentCourseId, setEnrollmentCourseId] = useState("");
  const [submittingEnrollment, setSubmittingEnrollment] = useState(false);
  const [settings, setSettings] = useState<SystemSettings | null>(null);
  const [calendarEvents, setCalendarEvents] = useState<AcademicCalendarEvent[]>([]);
  const [calendarForm, setCalendarForm] = useState({
    title: "",
    eventType: "SEMESTER",
    startDate: "",
    endDate: "",
    academicYear: String(user.academicYear || new Date().getFullYear()),
    semester: String(user.semester === 2 ? 2 : 1),
  });
  const [editingCalendarEventId, setEditingCalendarEventId] = useState<string | null>(null);
  const [submittingCalendarEvent, setSubmittingCalendarEvent] = useState(false);
const [searchQuery, setSearchQuery] = useState("");
const searchInputRef = useRef<HTMLInputElement>(null);
const [currentPage, setCurrentPage] = useState(1);

// ── Filters (NEW) ────────────────────────────────────────────
const [filterProgram, setFilterProgram] = useState<string>("");
const [filterYear, setFilterYear] = useState<string>("");
const [filterFeeStatus, setFilterFeeStatus] = useState<"all" | "cleared" | "owing">("all");
const [filterCgpaBand, setFilterCgpaBand] = useState<"all" | "high" | "mid" | "low" | "risk">("all");
// ── Bulk selection (NEW) ─────────────────────────────────────
const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
const [bulkBusy, setBulkBusy] = useState(false);
const [studentsPerPage, setStudentsPerPage] = useState(10);
const [jumpToPage, setJumpToPage] = useState("");
const [editingStudent, setEditingStudent] = useState<User | null>(null);
const [registrationSlips, setRegistrationSlips] = useState<RegistrationSlip[]>([]);
const [rejectingRegistrationSlip, setRejectingRegistrationSlip] = useState<RegistrationSlip | null>(null);
const [registrationRejectionReason, setRegistrationRejectionReason] = useState("");
const [processingRegistrationSlipId, setProcessingRegistrationSlipId] = useState<string | null>(null);
const [officialStudentId, setOfficialStudentId] = useState("");
const [officialAcademicYear, setOfficialAcademicYear] = useState(String(new Date().getFullYear()));
const [officialSemester, setOfficialSemester] = useState("1");
const [officialReportMode, setOfficialReportMode] = useState<"semester" | "transcript">("semester");
const [officialSemesterReport, setOfficialSemesterReport] = useState<OfficialSemesterGradeReport | null>(null);
const [officialTranscriptReport, setOfficialTranscriptReport] = useState<OfficialAcademicTranscript | null>(null);
const [loadingOfficialReport, setLoadingOfficialReport] = useState(false);
const [officialReportError, setOfficialReportError] = useState<string | null>(null);

const refreshRegistrationSlips = useCallback(async () => {
  try {
    setRegistrationSlips(await CampusDatabase.getRegistrationSlips());
  } catch (error: any) {
    console.error("Could not load registration slip queue:", error);
    toast.error("Couldn't load registration slip queue", {
      description: error?.response?.data
        ? JSON.stringify(error.response.data)
        : error?.message || "Unknown error",
    });
  }
}, []);

useEffect(() => {
  void refreshRegistrationSlips();
}, [refreshRegistrationSlips]);

useEffect(() => {
  if (activeTab === "registration") void refreshRegistrationSlips();
}, [activeTab, refreshRegistrationSlips]);

const approveSlip = async (slip: RegistrationSlip) => {
  setProcessingRegistrationSlipId(slip.id);
  try {
    const updated = await CampusDatabase.approveRegistrationSlip(slip.id);
    setRegistrationSlips((current) => current.map((item) => item.id === updated.id ? updated : item));
    toast.success("Registration slip approved.");
  } catch (error: any) {
    console.error("Could not approve registration slip:", error);
    toast.error("Couldn't approve registration slip", {
      description: error?.response?.data
        ? JSON.stringify(error.response.data)
        : error?.message || "Unknown error",
    });
  } finally {
    setProcessingRegistrationSlipId(null);
  }
};

const loadOfficialRecord = async () => {
  if (!officialStudentId) {
    setOfficialReportError("Select a student to view their official academic record.");
    return;
  }
  const academicYear = Number(officialAcademicYear);
  if (!Number.isInteger(academicYear) || academicYear < 1) {
    setOfficialReportError("Enter a valid academic year.");
    return;
  }
  setLoadingOfficialReport(true);
  setOfficialReportError(null);
  try {
    if (officialReportMode === "semester") {
      setOfficialSemesterReport(await CampusDatabase.getOfficialSemesterGradeReport({
        studentId: officialStudentId,
        academicYear,
        semester: Number(officialSemester),
      }));
      setOfficialTranscriptReport(null);
    } else {
      setOfficialTranscriptReport(await CampusDatabase.getOfficialAcademicTranscript({
        studentId: officialStudentId,
        academicYear,
      }));
      setOfficialSemesterReport(null);
    }
  } catch (error: any) {
    setOfficialReportError(
      error?.response?.data?.detail
      || error?.response?.data?.academic_year
      || error?.message
      || "Could not load the official academic record.",
    );
    setOfficialSemesterReport(null);
    setOfficialTranscriptReport(null);
  } finally {
    setLoadingOfficialReport(false);
  }
};

const printOfficialRecord = async () => {
  const academicYear = Number(officialAcademicYear);
  try {
    if (officialReportMode === "semester" && officialSemesterReport?.signature) {
      await CampusDatabase.auditOfficialSemesterReportExport({
        studentId: officialStudentId,
        academicYear,
        semester: Number(officialSemester),
      });
    } else if (officialReportMode === "transcript" && officialTranscriptReport?.signature) {
      await CampusDatabase.auditOfficialTranscriptExport({
        studentId: officialStudentId,
        academicYear,
      });
    } else {
      setOfficialReportError("The record is locked and cannot be exported.");
      return;
    }
    document.body.classList.add("print-official-registrar-record");
    window.addEventListener("afterprint", () => {
      document.body.classList.remove("print-official-registrar-record");
    }, { once: true });
    window.print();
    document.body.classList.remove("print-official-registrar-record");
  } catch (error: any) {
    setOfficialReportError(
      error?.response?.data?.reason
      || error?.response?.data?.detail
      || error?.message
      || "Could not audit the report export.",
    );
  }
};

const rejectSlip = async (event: FormEvent<HTMLFormElement>) => {
  event.preventDefault();
  if (!rejectingRegistrationSlip || !registrationRejectionReason.trim()) return;
  setProcessingRegistrationSlipId(rejectingRegistrationSlip.id);
  try {
    const updated = await CampusDatabase.rejectRegistrationSlip(
      rejectingRegistrationSlip.id,
      registrationRejectionReason.trim(),
    );
    setRegistrationSlips((current) => current.map((item) => item.id === updated.id ? updated : item));
    setRejectingRegistrationSlip(null);
    setRegistrationRejectionReason("");
    toast.success("Registration slip rejected with feedback.");
  } catch (error: any) {
    console.error("Could not reject registration slip:", error);
    toast.error("Couldn't reject registration slip", {
      description: error?.response?.data
        ? JSON.stringify(error.response.data)
        : error?.message || "Unknown error",
    });
  } finally {
    setProcessingRegistrationSlipId(null);
  }
};
const [saving, setSaving] = useState(false);
const [deletingStudent, setDeletingStudent] = useState<User | null>(null);
const [deleteConfirmText, setDeleteConfirmText] = useState("");
const [deleting, setDeleting] = useState(false);
const [viewingStudent, setViewingStudent] = useState<User | null>(null);
// ── Load state (NEW) ─────────────────────────────────────────
const [loading, setLoading] = useState(true);
const [loadError, setLoadError] = useState<string | null>(null);
const [lastUpdated, setLastUpdated] = useState<Date | null>(null);

// ── Create-student mode ──────────────────────────────────────
const [isCreating, setIsCreating] = useState(false);
  const [readIds, setReadIds] = useState<Set<string>>(getReadIds());
  const [newStudentDraft, setNewStudentDraft] = useState<Partial<User>>({
    fullName: "",
    email: "",
    username: "",
    studentId: "",
    program: "",
    academicYear: undefined,
    semester: undefined,
    phoneNumber: "",
    outstandingFees: 0,
  });
  useEffect(() => {
    loadData();
  }, []);
  // ── Auto-focus the search input when opening the Records tab ──
  useEffect(() => {
    if (activeTab === "records" && searchInputRef.current) {
      // Small delay to let the tab transition render first
      const t = setTimeout(() => {
        searchInputRef.current?.focus();
      }, 80);
      return () => clearTimeout(t);
    }
  }, [activeTab]);
const loadData = async () => {
  setLoading(true);
  setLoadError(null);
  try {
    const [usersData, gradesData, settingsData, coursesData] = await Promise.all([
      CampusDatabase.getUsers(),
      CampusDatabase.getGrades(),
      CampusDatabase.getSettings().catch(() => null),
      CampusDatabase.getCourses(),
    ]);

    setStudents(
      Array.isArray(usersData) ? usersData.filter((u) => u.role === "STUDENT") : []
    );
    setGrades(Array.isArray(gradesData) ? gradesData : []);
    setCourses(Array.isArray(coursesData) ? coursesData : []);
    setSettings(settingsData || null);
    void refreshCalendarEvents();
    setLastUpdated(new Date());
  } catch (error: any) {
    console.error("Failed to load registrar data:", error);
    setLoadError(error?.message ?? "Failed to load data from server");
    // Deliberately do NOT wipe students/grades/settings —
    // if this is a refresh, keep showing last-known-good data.
  } finally {
    setLoading(false);
  }
};

const addEnrollment = async (event: FormEvent<HTMLFormElement>) => {
  event.preventDefault();
  if (!enrollmentStudentId || !enrollmentCourseId) return;
  setSubmittingEnrollment(true);
  try {
    const enrollment = await CampusDatabase.addRegistrarEnrollment({
      studentId: enrollmentStudentId,
      courseId: enrollmentCourseId,
    });
    setGrades((current) => [...current, enrollment]);
    setCourses((current) => current.map((course) =>
      course.id === enrollmentCourseId
        ? { ...course, enrolledStudentsCount: course.enrolledStudentsCount + 1 }
        : course
    ));
    setEnrollmentStudentId("");
    setEnrollmentCourseId("");
    toast.success("Student added to course", {
      description: "The Student, Instructor, and Department Head were notified.",
    });
  } catch (error: any) {
    toast.error("Could not add student to course", {
      description: error?.response?.data
        ? JSON.stringify(error.response.data)
        : error?.message || "Unknown error",
    });
  } finally {
    setSubmittingEnrollment(false);
  }
};

const dropEnrollment = async (enrollment: Grade) => {
  try {
    await CampusDatabase.dropRegistrarEnrollment({
      studentId: enrollment.studentId,
      courseId: enrollment.courseId,
    });
    setGrades((current) => current.filter((item) => item.id !== enrollment.id));
    setCourses((current) => current.map((course) =>
      course.id === enrollment.courseId
        ? { ...course, enrolledStudentsCount: Math.max(0, course.enrolledStudentsCount - 1) }
        : course
    ));
    toast.success("Student dropped from course", {
      description: "The Student, Instructor, and Department Head were notified.",
    });
  } catch (error: any) {
    toast.error("Could not drop student from course", {
      description: error?.response?.data
        ? JSON.stringify(error.response.data)
        : error?.message || "Unknown error",
    });
  }
};

const refreshCalendarEvents = async () => {
  try {
    setCalendarEvents(await CampusDatabase.getAcademicCalendarEvents());
  } catch (error: any) {
    console.error("Could not load academic calendar events:", error);
    toast.error("Couldn't load academic calendar events", {
      description: error?.response?.data
        ? JSON.stringify(error.response.data)
        : error?.message || "Unknown error",
    });
  }
};

const resetCalendarForm = () => {
  setCalendarForm({
    title: "",
    eventType: "SEMESTER",
    startDate: "",
    endDate: "",
    academicYear: String(user.academicYear || new Date().getFullYear()),
    semester: String(user.semester === 2 ? 2 : 1),
  });
  setEditingCalendarEventId(null);
};

const submitCalendarEvent = async (event: FormEvent<HTMLFormElement>) => {
  event.preventDefault();
  setSubmittingCalendarEvent(true);
  const toastId = toast.loading("Submitting calendar event…");
  try {
    const payload = {
      title: calendarForm.title.trim(),
      eventType: calendarForm.eventType,
      startDate: calendarForm.startDate,
      endDate: calendarForm.endDate,
      academicYear: Number(calendarForm.academicYear),
      semester: Number(calendarForm.semester),
    };
    const saved = editingCalendarEventId
      ? await CampusDatabase.updateAcademicCalendarEvent(editingCalendarEventId, payload)
      : await CampusDatabase.createAcademicCalendarEvent(payload);
    const published = saved.isPublished
      ? saved
      : await CampusDatabase.broadcastAcademicCalendarEvent(saved.id);
    setCalendarEvents((current) => [
      published,
      ...current.filter((item) => item.id !== published.id),
    ].sort((a, b) => a.startDate.localeCompare(b.startDate)));
    resetCalendarForm();
    toast.success("Calendar event submitted and broadcast", { id: toastId });
  } catch (error: any) {
    console.error("Could not submit calendar event:", error);
    toast.error("Couldn't submit calendar event", {
      id: toastId,
      description: error?.response?.data
        ? JSON.stringify(error.response.data)
        : error?.message || "Unknown error",
    });
  } finally {
    setSubmittingCalendarEvent(false);
  }
};

const editCalendarEvent = (event: AcademicCalendarEvent) => {
  setCalendarForm({
    title: event.title,
    eventType: event.eventType,
    startDate: event.startDate,
    endDate: event.endDate,
    academicYear: String(event.academicYear),
    semester: String(event.semester),
  });
  setEditingCalendarEventId(event.id);
};

const removeCalendarEvent = async (event: AcademicCalendarEvent) => {
  if (!window.confirm(`Delete "${event.title}" and its bulletin announcements?`)) return;
  try {
    await CampusDatabase.deleteAcademicCalendarEvent(event.id);
    setCalendarEvents((current) => current.filter((item) => item.id !== event.id));
    if (editingCalendarEventId === event.id) resetCalendarForm();
    toast.success("Calendar event deleted");
  } catch (error: any) {
    console.error("Could not delete calendar event:", error);
    toast.error("Couldn't delete calendar event", {
      description: error?.response?.data
        ? JSON.stringify(error.response.data)
        : error?.message || "Unknown error",
    });
  }
};

  const handleUpdateStudent = async () => {
    if (!editingStudent) return;
    setSaving(true);
    const tId = toast.loading("Saving student record…");
    try {
      const numericId = String(editingStudent.id).replace(/^U_/, "");

      await CampusDatabase.updateUser({
        id: numericId,
        username: editingStudent.username,
        email: editingStudent.email,
        first_name: editingStudent.fullName?.split(" ")[0] || "",
        last_name: editingStudent.fullName?.split(" ").slice(1).join(" ") || "",
        student_id: editingStudent.studentId || null,
        program: editingStudent.program || null,
        academic_year: editingStudent.academicYear ?? null,
        semester: editingStudent.semester ?? null,
        cgpa: editingStudent.cgpa ?? null,
        gpa: editingStudent.gpa ?? null,
        outstanding_fees: editingStudent.outstandingFees ?? 0,
        phone_number: editingStudent.phoneNumber || null,
      } as any);

      await CampusDatabase.addAuditLog(
        user.id,
        user.fullName,
        "REGISTRAR",
        "Update Student Record",
        "User",
        editingStudent.id,
        `Updated record details for student: ${editingStudent.fullName}`
      );

      toast.success("Record updated", {
        id: tId,
        description: `${editingStudent.fullName}'s profile was saved.`,
        duration: 4000,
      });
      setEditingStudent(null);
      await loadData();
    } catch (error: any) {
      console.error("Failed to update student:", error);
      const detail = error?.response?.data
        ? JSON.stringify(error.response.data, null, 2)
        : error?.message || "Unknown error";
      toast.error("Couldn't save record", {
        id: tId,
        description: detail,
        duration: 8000,
      });
    } finally {
      setSaving(false);
    }
  };

  // ── DELETE a student ───────────────────────────────────────
  const handleDeleteStudent = async () => {
    if (!deletingStudent) return;
    if (deleteConfirmText.trim().toUpperCase() !== "DELETE") {
      toast.error("Please type DELETE to confirm");
      return;
    }

    setDeleting(true);
    const tId = toast.loading(`Deleting ${deletingStudent.fullName}…`);

    try {
      const numericId = String(deletingStudent.id).replace(/^U_/, "");

      await CampusDatabase.deleteUser(numericId);

      await CampusDatabase.addAuditLog(
        user.id,
        user.fullName,
        "REGISTRAR",
        "Delete Student Record",
        "User",
        deletingStudent.id,
        `Deleted student: ${deletingStudent.fullName} (${deletingStudent.studentId || "no ID"})`
      );

      toast.success("Student deleted", {
        id: tId,
        description: `${deletingStudent.fullName} has been removed.`,
        duration: 4000,
      });

      setDeletingStudent(null);
      setDeleteConfirmText("");
      await loadData();
    } catch (error: any) {
      console.error("Failed to delete student:", error);
      const detail =
        error?.response?.data?.detail ||
        error?.response?.data?.message ||
        error?.message ||
        "Unknown error";
      toast.error("Couldn't delete student", {
        id: tId,
        description: detail,
        duration: 8000,
      });
    } finally {
      setDeleting(false);
    }
  };

  // ── CREATE a new student ─────────────────────────────────────
  const handleCreateStudent = async () => {
    if (!isCreating) return;

    // Basic required-field checks (the server does the real validation)
    if (!newStudentDraft.fullName?.trim()) {
      toast.error("Full name is required");
      return;
    }
    if (!newStudentDraft.username?.trim()) {
      toast.error("Username is required");
      return;
    }
    if (!newStudentDraft.email?.trim()) {
      toast.error("Email is required");
      return;
    }
    if (!newStudentDraft.studentId?.trim()) {
      toast.error("Student ID is required");
      return;
    }
    const selectedProgram = STUDENT_PROGRAM_OPTIONS.find(
      (program) => program === newStudentDraft.program
    );
    if (!selectedProgram) {
      toast.error("Select a program");
      return;
    }

    setSaving(true);
    const tId = toast.loading("Creating student record…");

    // Split fullName → first_name + last_name (matches Django's User model)
    const fullName = newStudentDraft.fullName.trim();
    const nameParts = fullName.split(/\s+/);
    const firstName = nameParts[0] || "";
    const lastName = nameParts.slice(1).join(" ") || "";

    // Generate a temporary password (student changes it on first login)
    const tempPassword = `${newStudentDraft.studentId.replace(/[^A-Za-z0-9]/g, "")}${Math.random().toString(36).slice(2, 6)}`;

    try {
      const created: any = await CampusDatabase.addUser({
        username: newStudentDraft.username.trim(),
        email: newStudentDraft.email.trim(),
        first_name: firstName,
        last_name: lastName,
        password: tempPassword,
        role: "STUDENT",
        student_id: newStudentDraft.studentId.trim(),
        program: selectedProgram,
        academic_year: newStudentDraft.academicYear ?? null,
        semester: newStudentDraft.semester ?? null,
        outstanding_fees: newStudentDraft.outstandingFees ?? 0,
        phone_number: newStudentDraft.phoneNumber || null,
      } as any);

      await CampusDatabase.addAuditLog(
        user.id,
        user.fullName,
        "REGISTRAR",
        "Create Student Record",
        "User",
        String(created?.id ?? "unknown"),
        `Created new student: ${fullName} (${newStudentDraft.studentId})`
      );

      toast.success("Student created", {
        id: tId,
        description: `${fullName} · Temp password: ${tempPassword}`,
        duration: 8000,
      });

      // Reset + close + refresh
      setNewStudentDraft({
        fullName: "",
        email: "",
        username: "",
        studentId: "",
        program: "",
        academicYear: undefined,
        semester: undefined,
        phoneNumber: "",
        outstandingFees: 0,
      });
      setIsCreating(false);
      await loadData();
    } catch (error: any) {
      console.error("Failed to create student:", error);
      const detail =
        error?.response?.data?.username?.[0] ||
        error?.response?.data?.email?.[0] ||
        error?.response?.data?.student_id?.[0] ||
        error?.response?.data?.password?.[0] ||
        (error?.response?.data
          ? JSON.stringify(error.response.data, null, 2)
          : error?.message) ||
        "Unknown error";
      toast.error("Couldn't create student", {
        id: tId,
        description: detail,
        duration: 8000,
      });
    } finally {
      setSaving(false);
    }
  };

  const handleApproveGrade = async (gradeId: string) => {
    const prevSnapshot = grades;
    setGrades((prev) =>
      prev.map((g) =>
        g.id === gradeId ? { ...g, status: "APPROVED" as Grade["status"] } : g
      )
    );
    const tId = toast.loading("Approving grade…");

    try {
      const updated: any = await CampusDatabase.updateGrade(gradeId, {
        status: "APPROVED",
      });

      setGrades((prev) =>
        prev.map((g) =>
          g.id === gradeId
            ? { ...g, status: (updated?.status ?? "APPROVED") as Grade["status"] }
            : g
        )
      );

      await CampusDatabase.addAuditLog(
        user.id,
        user.fullName,
        "REGISTRAR",
        "Approve Semester Grade",
        "Grade",
        gradeId,
        "Officially approved student score to be stamped on transcripts."
      );

      toast.success("Grade approved", {
        id: tId,
        description: "Posted to the student's transcript.",
        duration: 4000,
      });
    } catch (error: any) {
      setGrades(prevSnapshot);
      const detail = error?.response?.data
        ? JSON.stringify(error.response.data)
        : error?.message || "Unknown error";
      toast.error("Approval failed", {
        id: tId,
        description: detail,
        duration: 8000,
      });
    }
  };
  const handleRejectGrade = async (gradeId: string) => {
    const prevSnapshot = grades;
    setGrades((prev) =>
      prev.map((g) =>
        g.id === gradeId ? { ...g, status: "RETURNED" as Grade["status"] } : g
      )
    );
    const tId = toast.loading("Returning to instructor…");

    try {
      const updated: any = await CampusDatabase.updateGrade(gradeId, {
        status: "RETURNED",
      });

      setGrades((prev) =>
        prev.map((g) =>
          g.id === gradeId
            ? { ...g, status: (updated?.status ?? "RETURNED") as Grade["status"] }
            : g
        )
      );

      await CampusDatabase.addAuditLog(
        user.id,
        user.fullName,
        "REGISTRAR",
        "Reject Semester Grade",
        "Grade",
        gradeId,
        "Returned grades to subject instructor for revision."
      );

      toast.success("Returned to instructor", {
        id: tId,
        description: "Grade marked for revision.",
        duration: 4000,
      });
    } catch (error: any) {
      setGrades(prevSnapshot);
      const detail = error?.response?.data
        ? JSON.stringify(error.response.data)
        : error?.message || "Unknown error";
      toast.error("Could not return grade", {
        id: tId,
        description: detail,
        duration: 8000,
      });
    }
  };
const filteredStudents = Array.isArray(students)
  ? students.filter((st) => {
      // ── Text search (existing) ──────────────────────────────
      const q = searchQuery.toLowerCase();
      const matchesSearch =
        !q ||
        st.fullName?.toLowerCase().includes(q) ||
        st.studentId?.toLowerCase().includes(q) ||
        st.program?.toLowerCase().includes(q) ||
        st.username?.toLowerCase().includes(q);

      if (!matchesSearch) return false;

      // ── Program filter (NEW) ────────────────────────────────
      if (filterProgram && st.program !== filterProgram) return false;

      // ── Year filter (NEW) ───────────────────────────────────
      if (filterYear && String(st.academicYear ?? "") !== filterYear) return false;

      // ── Fee status filter (NEW) ─────────────────────────────
      if (filterFeeStatus === "cleared" && (st.outstandingFees ?? 0) > 0) return false;
      if (filterFeeStatus === "owing" && (st.outstandingFees ?? 0) === 0) return false;

      // ── CGPA band filter (NEW) ──────────────────────────────
      if (filterCgpaBand !== "all") {
        const cgpa = st.cgpa ?? 0;
        if (filterCgpaBand === "high" && cgpa < 3.5) return false;
        if (filterCgpaBand === "mid" && (cgpa < 3.0 || cgpa >= 3.5)) return false;
       if (filterCgpaBand === "low" && (cgpa < 2.0 || cgpa >= 3.0)) return false;
        if (filterCgpaBand === "risk" && cgpa >= 2.0) return false;
      }

      return true;
    })
  : [];
  // ── Pagination ───────────────────────────────────────────────
  const totalPages = Math.ceil(filteredStudents.length / studentsPerPage);

  // Guard: if currentPage > totalPages (e.g., after changing page size
  // or filtering down), snap back to page 1
  const safeCurrentPage = Math.min(Math.max(1, currentPage), Math.max(1, totalPages));

  const indexOfLastStudent = safeCurrentPage * studentsPerPage;
  const indexOfFirstStudent = indexOfLastStudent - studentsPerPage;
  const currentStudents = filteredStudents.slice(indexOfFirstStudent, indexOfLastStudent);

  const handlePageChange = (page: number) => {
    if (page >= 1 && page <= totalPages) {
      setCurrentPage(page);
    }
  };
  // dashboard stats
  const totalStudents = students.length;
    // ── Bulk selection helpers (NEW) ─────────────────────────────
  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectAll = () => {
    const visibleIds = currentStudents.map((s) => s.id);
    const allSelected =
      visibleIds.length > 0 && visibleIds.every((id) => selectedIds.has(id));
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allSelected) {
        visibleIds.forEach((id) => next.delete(id));
      } else {
        visibleIds.forEach((id) => next.add(id));
      }
      return next;
    });
  };

  const clearSelection = () => setSelectedIds(new Set());
  const studentsWithFees = students.filter((s) => (s.outstandingFees ?? 0) > 0).length;
  const pendingGrades = grades.filter((g) => g.status === "SUBMITTED").length;
  const approvedGrades = grades.filter((g) => g.status === "APPROVED").length;
  const finalizedGrades = grades.filter(
    (g) => g.status === "SUBMITTED" || g.status === "APPROVED"
  );

  // animated hero + stat-card values (run once on first load)
  const animTotal = useCountUp(totalStudents);
  const animFees = useCountUp(studentsWithFees);
  const animPending = useCountUp(pendingGrades);
  const animApproved = useCountUp(approvedGrades);

  // ── Grades grouped by course (for the grades tab) ─────────────
  const gradeGroups = (() => {
    const map = new Map<string, Grade[]>();
    for (const g of finalizedGrades) {
      const key = g.courseCode || "—";
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push(g);
    }
    return Array.from(map.entries())
      .map(([code, rows]) => ({
        code,
        rows: rows.sort((a, b) =>
          (a.studentName || "").localeCompare(b.studentName || "")
        ),
        pending: rows.filter((r) => r.status === "SUBMITTED").length,
        approved: rows.filter((r) => r.status === "APPROVED").length,
      }))
      .sort((a, b) => {
        // courses with pending first, then alpha by code
        if (b.pending !== a.pending) return b.pending - a.pending;
        return a.code.localeCompare(b.code);
      });
  })();

  // Batch-approve every SUBMITTED grade in a given course group
  const handleBatchApprove = async (courseCode: string) => {
    const target = grades.filter(
      (g) => g.courseCode === courseCode && g.status === "SUBMITTED"
    );
    if (target.length === 0) return;

    const tId = toast.loading(
      `Approving ${target.length} grade${target.length !== 1 ? "s" : ""}…`
    );
    const prevSnapshot = grades;

    // optimistic: flip all of them
    setGrades((prev) =>
      prev.map((g) =>
        g.courseCode === courseCode && g.status === "SUBMITTED"
          ? { ...g, status: "APPROVED" as Grade["status"] }
          : g
      )
    );

    try {
      await Promise.all(
        target.map((g) =>
          CampusDatabase.updateGrade(g.id, { status: "APPROVED" })
        )
      );
      await CampusDatabase.addAuditLog(
        user.id,
        user.fullName,
        "REGISTRAR",
        "Batch Approve Grades",
        "Grade",
        courseCode,
        `Batch-approved ${target.length} grade(s) for course ${courseCode}.`
      );
      toast.success("Grades approved", {
        id: tId,
        description: `${target.length} grade${target.length !== 1 ? "s" : ""} in ${courseCode} posted to transcripts.`,
        duration: 4000,
      });
    } catch (error: any) {
      setGrades(prevSnapshot);
      const detail = error?.response?.data
        ? JSON.stringify(error.response.data)
        : error?.message || "Unknown error";
      toast.error("Batch approval failed", {
        id: tId,
        description: detail,
        duration: 8000,
      });
    }
  };
const navItems = [
  { id: "overview", label: "Command Center", shortLabel: "Home", Icon: Home },
  { id: "records", label: "Student Records", shortLabel: "Records", Icon: Users },
  { id: "grades", label: "Verify Instructor Grades", shortLabel: "Grades", Icon: FileText },
  { id: "calendar", label: "Academic Calendar", shortLabel: "Calendar", Icon: Calendar },
  { id: "registration", label: "Registration Slip", shortLabel: "Registration", Icon: FileText },
  { id: "add_drop", label: "Add & Drop Management", shortLabel: "Add & Drop", Icon: GraduationCap },
  { id: "clearance", label: "Digital Clearance", shortLabel: "Clearance", Icon: ShieldCheck },
  { id: "alerts", label: "Broadcast Circulars", shortLabel: "Alerts", Icon: Radio },
] as const;
const registrationBadge = registrationSlips.filter(
  (slip) => slip.status === "submitted_to_registrar"
).length;

  const goToTab = (id: string) => {
    setActiveTab(id as any);
    setIsMobileNavOpen(false);
  };

  // ── Derived notifications ────────────────────────────────────
  const derivedNotifications = deriveRegistrarNotifications({
    students,
    grades,
    settings,
  });

  const notificationsWithReadState = derivedNotifications.map((n) => ({
    ...n,
    read: readIds.has(n.id),
  }));

  const handleNotificationClick = (targetTab: string, id: string) => {
    const next = markRead(id);
    setReadIds(new Set(next));
    setActiveTab(targetTab as any);
    setIsMobileNavOpen(false);
  };

  const handleMarkAllRead = () => {
    const next = markAllRead(derivedNotifications.map((n) => n.id));
    setReadIds(new Set(next));
  };

  return (
   <div
  className="min-h-screen bg-[#FDFCF8] flex flex-col font-sans antialiased"
  id="registrar_dashboard_main"
>
      <Toaster
        position="bottom-right"
        toastOptions={{
          className: "font-sans",
          style: {
            background: "#071526",
            color: "#F8FAFC",
            border: "1px solid rgba(197, 155, 39, 0.25)",
            borderRadius: "12px",
            fontSize: "13px",
          },
        }}
      />

      <UniversityTopBar
        user={user}
        onLogout={onLogout}
        portalTitle="Office of the University Registrar"
        portalSubtitle="Directorate of Academic Records, Enrollment & Grade Certification"
        badgeText="REGISTRAR GENERAL"
        badgeType="admin"
        onToggleMobileNav={() => setIsMobileNavOpen((prev) => !prev)}
        isMobileNavOpen={isMobileNavOpen}
        notifications={notificationsWithReadState}
        onNotificationClick={handleNotificationClick}
        onMarkAllRead={handleMarkAllRead}
      />

      {/* MOBILE SLIDE-OUT DRAWER */}
      <AnimatePresence>
        {isMobileNavOpen && (
          <div className="fixed inset-0 z-50 md:hidden">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setIsMobileNavOpen(false)}
              className="fixed inset-0 bg-slate-950/75 backdrop-blur-xs"
            />
            <motion.div
              initial={{ x: "-100%" }}
              animate={{ x: 0 }}
              exit={{ x: "-100%" }}
              transition={{ type: "spring", damping: 26, stiffness: 280 }}
              className="fixed inset-y-0 left-0 w-72 max-w-[85vw] bg-[#071526] text-slate-300 shadow-2xl flex flex-col border-r border-slate-800 overflow-hidden"
            >
              <div className="p-4 border-b border-slate-800/80 flex items-center justify-between bg-slate-950/60">
                <div className="flex items-center space-x-2.5">
                  <div className="w-9 h-9 rounded-xl bg-blue-500/20 border border-blue-500/40 flex items-center justify-center text-blue-300 font-bold">
                    {user.fullName.charAt(0)}
                  </div>
                  <div className="min-w-0">
                    <h4 className="text-xs font-bold text-white truncate">{user.fullName}</h4>
                    <p className="text-[10px] font-mono text-amber-400 font-bold">REGISTRAR GENERAL</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setIsMobileNavOpen(false)}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition"
                  aria-label="Close menu"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <nav className="p-3 flex-1 overflow-y-auto space-y-1">
                {navItems.map(({ id, label, Icon }) => (
                  <button
                    key={id}
                    onClick={() => goToTab(id)}
                    className={`w-full flex items-center space-x-3 px-3.5 py-2.5 rounded-xl text-xs font-medium transition ${
                      activeTab === id
                        ? "bg-primary text-white border border-amber-400/20 shadow-xs"
                        : "text-slate-400 hover:bg-slate-800/60 hover:text-slate-200"
                    }`}
                  >
                    <Icon className="w-4 h-4 text-amber-400" />
                    <span>{label}</span>
                    {id === "registration" && registrationBadge > 0 && (
                      <span className="ml-auto min-w-5 rounded-full bg-rose-500 px-1.5 py-0.5 text-center text-[10px] font-bold text-white">{registrationBadge}</span>
                    )}
                  </button>
                ))}
              </nav>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* MOBILE HORIZONTAL QUICK-NAV */}
      <div className="md:hidden sticky top-[48px] sm:top-[57px] z-30 bg-[#071526] border-b border-slate-800/90 px-2 py-1.5 overflow-x-auto flex items-center space-x-1.5 shadow-md shrink-0 scrollbar-none">
        {navItems.map(({ id, shortLabel, Icon }) => (
          <button
            key={id}
            onClick={() => setActiveTab(id as any)}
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
        {/* DESKTOP SIDEBAR */}
        <aside className="hidden md:flex md:w-64 bg-[#071526] text-slate-300 flex-col border-r border-slate-800/60 shrink-0">
          <div className="px-4 py-3.5 border-b border-slate-800/60">
            <div className="flex items-center gap-2 mb-1">
              <GraduationCap className="w-3.5 h-3.5 text-[#c59b27]" />
              <span className="text-[10px] font-mono text-[#c59b27] font-semibold uppercase tracking-[0.15em]">
                Registrar
              </span>
            </div>
            <p className="text-[11px] text-slate-500">Mekdela Amba University</p>
          </div>

          <nav className="p-3 flex-1 space-y-0.5">
            {navItems.map(({ id, label, Icon }) => (
              <button
                key={id}
                onClick={() => setActiveTab(id as any)}
                className={`w-full flex items-center gap-3 px-3 py-2 rounded-lg text-sm font-medium transition-colors border-l-2 ${
                  activeTab === id
                    ? "bg-white/5 text-white border-[#c59b27]"
                    : "text-slate-400 hover:bg-white/5 hover:text-slate-200 border-transparent"
                }`}
              >
                <Icon
                  className={`w-4 h-4 ${
                    activeTab === id
                      ? "text-[#c59b27]"
                      : id === "alerts"
                      ? "text-red-400/80"
                      : "text-slate-500"
                  }`}
                />
                <span>{label}</span>
                {id === "registration" && registrationBadge > 0 && (
                  <span className="ml-auto rounded-full bg-rose-500 px-1.5 py-0.5 text-[10px] font-bold text-white">{registrationBadge}</span>
                )}
              </button>
            ))}
          </nav>

          <div className="p-4 border-t border-slate-800/60 bg-slate-950/40">
            <p className="text-[10px] font-mono uppercase tracking-[0.15em] text-slate-500 mb-2.5">
              This Semester
            </p>
            <div className="space-y-2 text-[11px]">
              <div className="flex justify-between">
                <span className="text-slate-400">Week</span>
                <span className="text-white font-mono tabular-nums">
                  {(() => {
                    const s: any = settings;
                    if (!s?.semester_start || !s?.semester_end) return "—";
                    const start = new Date(s.semester_start).getTime();
                    const end = new Date(s.semester_end).getTime();
                    const now = Date.now();
                    if (now < start || now > end) return "—";
                    const weeks = Math.round((end - start) / (7 * 24 * 60 * 60 * 1000));
                    const current = Math.floor(
                      (now - start) / (7 * 24 * 60 * 60 * 1000)
                    ) + 1;
                    return `${current} / ${weeks}`;
                  })()}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Pending grades</span>
                <span
                  className={`font-mono tabular-nums ${
                    pendingGrades > 0 ? "text-amber-400" : "text-white"
                  }`}
                >
                  {pendingGrades}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Fee holds</span>
                <span
                  className={`font-mono tabular-nums ${
                    studentsWithFees > 0 ? "text-amber-400" : "text-white"
                  }`}
                >
                  {studentsWithFees}
                </span>
              </div>
            </div>
          </div>
        </aside>

        <main className="flex-1 p-4 sm:p-6 md:p-8 overflow-y-auto min-w-0 space-y-6">
          {/* ============ OVERVIEW / COMMAND CENTER TAB ============ */}
          {activeTab === "overview" && (
            <RegistrarCommandCenter
              user={user}
              students={students}
              grades={grades}
              settings={settings}
              loading={loading}
              lastUpdated={lastUpdated}
              onRefresh={loadData}
              onNavigate={goToTab}
            />
          )}

          {/* ============ STUDENT RECORDS TAB ============ */}
          {activeTab === "records" && (
  <motion.div
    initial={{ opacity: 0, y: 15 }}
    animate={{ opacity: 1, y: 0 }}
    transition={{ duration: 0.35 }}
    className="space-y-6"
  >
    {/* NEW — error banner */}
    {loadError && (
      <div className="bg-red-50 border border-red-200 rounded-xl px-4 py-3 flex items-center gap-2">
        <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
        <p className="text-sm text-red-800 flex-1">{loadError}</p>
        <button
          onClick={loadData}
          className="text-xs font-semibold text-red-700 hover:underline shrink-0"
        >
          Retry
        </button>
      </div>
    )}

    {/* HERO */}
    <div className="relative overflow-hidden rounded-2xl bg-[#071526] text-white">
                <div
                  aria-hidden="true"
                  className="absolute inset-0 opacity-[0.06] pointer-events-none"
                  style={{
                    backgroundImage:
                      "linear-gradient(rgba(255,255,255,0.5) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.5) 1px, transparent 1px)",
                    backgroundSize: "40px 40px",
                  }}
                />
                <div
                  aria-hidden="true"
                  className="absolute -bottom-32 -right-32 w-96 h-96 rounded-full bg-[#c59b27]/10 blur-3xl pointer-events-none"
                />

                <div className="relative px-6 sm:px-9 py-7 sm:py-10">
                  <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-6">
                    <div className="max-w-xl">
                      <div className="flex items-center gap-2 flex-wrap">
                        <p className="text-[11px] font-mono uppercase tracking-[0.2em] text-[#c59b27]/90 font-semibold">
                          Academic Records
                        </p>
                        {lastUpdated && (
                          <>
                            <span className="text-slate-700">·</span>
                            <span className="text-[11px] font-mono text-slate-500 tabular-nums">
                              Updated {lastUpdated.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                            </span>
                          </>
                        )}
                        <button
                          type="button"
                          onClick={loadData}
                          disabled={loading}
                          aria-label="Refresh data"
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white/5 hover:bg-white/10 border border-white/10 text-[10px] font-mono font-semibold text-slate-300 hover:text-white transition disabled:opacity-50 disabled:cursor-not-allowed"
                        >
                          <RefreshCw className={`w-3 h-3 ${loading ? "animate-spin" : ""}`} />
                          <span>Refresh</span>
                        </button>
                      </div>
                      <h1 className="font-display text-3xl sm:text-4xl leading-[1.1] mt-2.5 tracking-tight">
                        Student Records
                      </h1>
                      <p className="mt-3 text-sm text-slate-400 leading-relaxed">
                        Complete academic profiles for all enrolled students. Edit
                        personal data, academic status, and financial records.
                      </p>
                    </div>
                    <div className="sm:text-right shrink-0">
                      <p className="text-[10px] font-mono uppercase tracking-[0.2em] text-slate-500">
                        Total Enrolled
                      </p>
                      <p className="font-display text-6xl leading-none mt-1.5 tabular-nums">
                        {animTotal}
                      </p>
                      <p className="text-[11px] text-slate-500 mt-1.5 font-mono">
                        students
                      </p>
                    </div>
                  </div>
                </div>
              </div>

              {/* STAT CARDS — staggered entry */}
              <motion.div
                initial="hidden"
                animate="show"
                variants={{
                  hidden: {},
                  show: {
                    transition: { staggerChildren: 0.06, delayChildren: 0.05 },
                  },
                }}
                className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4"
              >
                {[
                  { label: "Students", value: animTotal, icon: Users, tone: "gold" as const },
                  { label: "Outstanding Fees", value: animFees, icon: AlertCircle, tone: "danger" as const },
                  { label: "Pending Grades", value: animPending, icon: FileText, tone: "info" as const },
                  { label: "Approved Grades", value: animApproved, icon: CheckCircle2, tone: "success" as const },
                ].map((s) => (
                  <motion.div
                    key={s.label}
                    variants={{
                      hidden: { opacity: 0, y: 12, filter: "blur(2px)" },
                      show: {
                        opacity: 1,
                        y: 0,
                        filter: "blur(0px)",
                        transition: {
                          type: "spring",
                          stiffness: 300,
                          damping: 28,
                        },
                      },
                    }}
                  >
                    <StatCard
                      label={s.label}
                      value={s.value}
                      icon={s.icon}
                      tone={s.tone}
                    />
                  </motion.div>
                ))}
              </motion.div>

              {/* SEARCH */}
              <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3">
                <div>
                  <h3 className="font-display text-xl text-slate-900 leading-tight">
                    Academic Records
                  </h3>
                  <p className="text-xs text-slate-500 mt-1">
                    Showing{" "}
                    <span className="font-mono tabular-nums text-slate-700">
                      {filteredStudents.length}
                    </span>{" "}
                    of{" "}
                    <span className="font-mono tabular-nums text-slate-700">
                      {totalStudents}
                    </span>{" "}
                    students
                    {(filterProgram || filterYear || filterFeeStatus !== "all" || filterCgpaBand !== "all") && (
                      <span className="text-amber-700 font-medium"> (filtered)</span>
                    )}
                  </p>
                </div>
                <div className="flex items-center gap-2 w-full sm:w-auto">
                  <button
                    type="button"
                    onClick={() => {
                      setNewStudentDraft({
                        fullName: "",
                        email: "",
                        username: "",
                        studentId: "",
                        program: "",
                        academicYear: undefined,
                        semester: undefined,
                        phoneNumber: "",
                        outstandingFees: 0,
                      });
                      setIsCreating(true);
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-sm font-semibold active:scale-[0.98] transition shrink-0"
                  >
                    <Plus className="w-4 h-4" />
                    <span className="hidden sm:inline">New Student</span>
                  </button>
                  <div className="relative flex-1 sm:w-96">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 pointer-events-none" />
                    <input
                      ref={searchInputRef}
                      type="text"
                      placeholder="Search by name, ID, program, or username…"
                      className="w-full bg-white border border-slate-200 rounded-lg pl-9 pr-9 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-900/5 focus:border-slate-900 transition"
                      value={searchQuery}
                      onChange={(e) => {
                        setSearchQuery(e.target.value);
                        setCurrentPage(1); // Reset to page 1 on search
                      }}
                    />
                    {searchQuery && (
                      <button
                        type="button"
                        onClick={() => setSearchQuery("")}
                        className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded text-slate-400 hover:text-slate-700 transition"
                        aria-label="Clear search"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {/* ============ FILTER BAR (NEW) ============ */}
              <div className="bg-white border border-slate-200/70 rounded-2xl p-3 flex flex-wrap items-center gap-2">
                <span className="text-[10px] font-mono uppercase tracking-[0.15em] text-slate-500 font-semibold px-1">
                  Filters
                </span>

                {/* Program */}
                <select
                  value={filterProgram}
                  onChange={(e) => {
                    setFilterProgram(e.target.value);
                    setCurrentPage(1);
                  }}
                  className="bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-slate-900/5 focus:border-slate-900 transition"
                >
                  <option value="">All programs</option>
{Array.from(
  new Set(
    students
      .map((s) => s.program)
      .filter((p): p is string => typeof p === "string" && p.length > 0)
  )
)
  .sort()
  .map((p) => (
    <option key={p} value={p}>
      {p}
    </option>
  ))}
                </select>

                {/* Year */}
                <select
                  value={filterYear}
                  onChange={(e) => {
                    setFilterYear(e.target.value);
                    setCurrentPage(1);
                  }}
                  className="bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-slate-900/5 focus:border-slate-900 transition"
                >
                  <option value="">All years</option>
                  {[1, 2, 3, 4, 5, 6, 7].map((y) => (
                    <option key={y} value={String(y)}>
                      Year {y}
                    </option>
                  ))}
                </select>

                {/* Fee status */}
                <select
                  value={filterFeeStatus}
                  onChange={(e) => {
                    setFilterFeeStatus(e.target.value as any);
                    setCurrentPage(1);
                  }}
                  className="bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-slate-900/5 focus:border-slate-900 transition"
                >
                  <option value="all">All fee statuses</option>
                  <option value="cleared">Cleared</option>
                  <option value="owing">Owing fees</option>
                </select>

                {/* CGPA band */}
                <select
                  value={filterCgpaBand}
                  onChange={(e) => {
                    setFilterCgpaBand(e.target.value as any);
                    setCurrentPage(1);
                  }}
                  className="bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-slate-900/5 focus:border-slate-900 transition"
                >
                  <option value="all">All CGPA bands</option>
                  <option value="high">High (≥ 3.50)</option>
                  <option value="mid">Mid (3.00 – 3.49)</option>
                  <option value="low">Low (2.00 – 2.99)</option>
                  <option value="risk">At Risk (&lt; 2.00)</option>
                </select>

                {/* Active count + Clear all */}
                {(filterProgram || filterYear || filterFeeStatus !== "all" || filterCgpaBand !== "all") && (
                  <div className="flex items-center gap-2 ml-auto">
                    <span className="text-[10px] font-mono text-amber-700 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-full">
                      {[
                        filterProgram,
                        filterYear,
                        filterFeeStatus !== "all" ? "fees" : "",
                        filterCgpaBand !== "all" ? "cgpa" : "",
                      ].filter(Boolean).length}{" "}
                      active
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setFilterProgram("");
                        setFilterYear("");
                        setFilterFeeStatus("all");
                        setFilterCgpaBand("all");
                        setCurrentPage(1);
                      }}
                      className="text-xs font-semibold text-slate-600 hover:text-slate-900 underline underline-offset-4 transition"
                    >
                      Clear all
                    </button>
                  </div>
                )}
              </div>

              {/* TABLE */}
              {/* TABLE */}
              <div className="bg-white border border-slate-200/70 rounded-2xl overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm min-w-[1000px]">
                    <thead className="sticky top-0 z-10">
                      <tr className="bg-[#FAFAF9] border-b border-slate-200">
                        <th className="w-10 px-3 py-3">
                          <input
                            type="checkbox"
                            checked={
                              currentStudents.length > 0 &&
                              currentStudents.every((s) => selectedIds.has(s.id))
                            }
                            onChange={toggleSelectAll}
                            aria-label="Select all on this page"
                            className="w-4 h-4 rounded border-slate-300 cursor-pointer accent-slate-900"
                          />
                        </th>
                        <th className="px-5 py-3 text-[10px] font-mono uppercase tracking-[0.12em] text-slate-500 font-semibold">
                          Student
                        </th>
                        <th className="px-5 py-3 text-[10px] font-mono uppercase tracking-[0.12em] text-slate-500 font-semibold">
                          Student ID
                        </th>
                        <th className="px-5 py-3 text-[10px] font-mono uppercase tracking-[0.12em] text-slate-500 font-semibold">
                          Program
                        </th>
                        <th className="px-5 py-3 text-[10px] font-mono uppercase tracking-[0.12em] text-slate-500 font-semibold">
                          Year / Sem
                        </th>
                        <th className="px-5 py-3 text-[10px] font-mono uppercase tracking-[0.12em] text-slate-500 font-semibold">
                          CGPA
                        </th>
                        <th className="px-5 py-3 text-[10px] font-mono uppercase tracking-[0.12em] text-slate-500 font-semibold">
                          Fees
                        </th>
                        <th className="px-5 py-3 text-[10px] font-mono uppercase tracking-[0.12em] text-slate-500 font-semibold text-right">
                          Actions
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {/* NEW — skeleton rows while first load is in flight */}
                      {loading && currentStudents.length === 0 &&
                        Array.from({ length: 8 }).map((_, i) => (
                          <tr key={`sk-${i}`} className="animate-pulse">
                            <td colSpan={8} className="px-5 py-4">
                              <div className="h-4 bg-slate-100 rounded w-full" />
                            </td>
                          </tr>
                        ))}

                      {/* Empty state — only show when NOT loading */}
                      {!loading && filteredStudents.length === 0 && (
                        <tr>
                                                   <td colSpan={8} className="px-5 py-20 text-center">
                            <div className="inline-flex items-center justify-center w-14 h-14 rounded-full bg-slate-50 border border-slate-100 mb-4">
                              <UserCircle2 className="w-6 h-6 text-slate-400" />
                            </div>
                            <h4 className="font-display text-lg text-slate-900">
                              {searchQuery
                                ? `No matches for "${searchQuery}"`
                                : "No students enrolled yet"}
                            </h4>
                            <p className="text-sm text-slate-500 mt-1.5 max-w-sm mx-auto leading-relaxed">
                              {searchQuery
                                ? "Try a different name, ID, or program."
                                : "Student records will appear here once enrollment opens for the semester."}
                            </p>
                            {searchQuery && (
                              <button
                                onClick={() => setSearchQuery("")}
                                className="mt-4 text-xs font-semibold text-slate-900 hover:text-slate-700 underline underline-offset-4 transition"
                              >
                                Clear search
                              </button>
                            )}
                          </td>
                        </tr>
                      )}
                      {currentStudents.map((st) => {
                        const hasFees = (st.outstandingFees ?? 0) > 0;
                        const hasCGPA = (st.cgpa ?? 0) > 0;
                        return (
                          <tr
                            key={st.id}
                            className={`group hover:bg-[#FAFAF9] transition-colors ${
                              selectedIds.has(st.id) ? "bg-amber-50/60" : ""
                            }`}
                          >
                            {/* CHECKBOX */}
                            <td className="w-10 px-3 py-4">
                              <input
                                type="checkbox"
                                checked={selectedIds.has(st.id)}
                                onChange={() => toggleSelect(st.id)}
                                aria-label={`Select ${st.fullName || st.username || "student"}`}
                                className="w-4 h-4 rounded border-slate-300 cursor-pointer accent-slate-900"
                              />
                            </td>

                            {/* PHOTO + NAME */}
                            <td className="px-5 py-4">
                              <div className="flex items-center gap-3">
                                {st.avatarUrl ? (
                                  <img
                                    src={st.avatarUrl}
                                    alt={st.fullName}
                                    className="w-9 h-9 rounded-full object-cover ring-1 ring-slate-200"
                                  />
                                ) : (
                                  <div className="w-9 h-9 rounded-full bg-slate-900 text-white flex items-center justify-center text-xs font-semibold">
                                    {st.fullName?.charAt(0).toUpperCase() || "?"}
                                  </div>
                                )}
                                <div className="min-w-0">
                                  <button
                                    type="button"
                                    onClick={() => setViewingStudent(st)}
                                    className="font-medium text-blue-600 text-sm truncate hover:text-blue-800 hover:underline underline-offset-2 text-left w-full"
                                  >
                                    {st.fullName || st.username || "Unnamed"}
                                  </button>
                                  <p className="text-[11px] text-slate-400 truncate font-mono">
                                    @{st.username || "—"}
                                  </p>
                                </div>
                              </div>
                            </td>

                            {/* STUDENT ID */}
                            <td className="px-5 py-4">
                              <CopyableId id={st.studentId} size="sm" />
                            </td>

                            {/* PROGRAM */}
                            <td className="px-5 py-4">
                              {st.program ? (
                                <span className="inline-flex items-center px-2 py-0.5 rounded bg-blue-50 text-blue-700 text-[10px] font-semibold border border-blue-100">
                                  {st.program}
                                </span>
                              ) : (
                                <span className="text-slate-300 text-xs">—</span>
                              )}
                            </td>

                            {/* YEAR / SEMESTER */}
                            <td className="px-5 py-4">
                              {st.academicYear || st.semester ? (
                                <span className="font-mono text-xs text-slate-600 tabular-nums">
                                  Yr {st.academicYear || "?"} · Sem {st.semester || "?"}
                                </span>
                              ) : (
                                <span className="text-slate-300 text-xs">—</span>
                              )}
                            </td>

                            {/* CGPA */}
                            <td className="px-5 py-4">
                              {hasCGPA ? (
                                <span className="font-mono text-xs font-semibold text-slate-900 tabular-nums">
                                  {st.cgpa!.toFixed(2)}
                                </span>
                              ) : (
                                <span className="text-slate-300 text-xs">—</span>
                              )}
                            </td>

                            {/* FEES — dot + text, no pill */}
                            <td className="px-5 py-4">
                              <div className="flex items-center gap-1.5">
                                <span
                                  className={`w-1.5 h-1.5 rounded-full ${
                                    hasFees ? "bg-red-500" : "bg-emerald-500"
                                  }`}
                                />
                                <span className="text-xs font-mono tabular-nums text-slate-700">
                                  {hasFees
                                    ? `${st.outstandingFees?.toLocaleString()} ETB`
                                    : "Cleared"}
                                </span>
                              </div>
                            </td>

                            {/* ACTION — hover reveal */}
                            <td className="px-5 py-4 text-right">
                              <div className="inline-flex items-center gap-1 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity">
                                <button
                                  onClick={() => setEditingStudent(st)}
                                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold text-slate-500 hover:bg-slate-100 hover:text-slate-900 transition-all"
                                  title="Edit student"
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                  <span className="hidden sm:inline">Edit</span>
                                </button>
                                <button
                                  onClick={() => {
                                    setDeletingStudent(st);
                                    setDeleteConfirmText("");
                                  }}
                                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold text-slate-400 hover:bg-red-50 hover:text-red-700 transition-all"
                                  title="Delete student"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                  <span className="hidden sm:inline">Delete</span>
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {/* ── PAGINATION CONTROLS (ENHANCED) ────────────────── */}
                {filteredStudents.length > 0 && (
                  <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 px-5 py-3 border-t border-slate-200 bg-[#FAFAF9]">
                    {/* Left: showing X-Y of Z + page size selector */}
                    <div className="flex items-center gap-3 text-xs text-slate-500 font-mono flex-wrap">
                      <span>
                        Showing{" "}
                        <span className="text-slate-700 tabular-nums font-semibold">
                          {filteredStudents.length === 0 ? 0 : indexOfFirstStudent + 1}-
                          {Math.min(indexOfLastStudent, filteredStudents.length)}
                        </span>{" "}
                        of{" "}
                        <span className="text-slate-700 tabular-nums font-semibold">
                          {filteredStudents.length}
                        </span>
                      </span>

                      <span className="hidden sm:inline text-slate-300">·</span>

                      <div className="flex items-center gap-1.5">
                        <span className="text-slate-500">Show</span>
                        <select
                          value={studentsPerPage}
                          onChange={(e) => {
                            setStudentsPerPage(Number(e.target.value));
                            setCurrentPage(1);
                          }}
                          className="bg-white border border-slate-200 rounded-md px-1.5 py-1 text-xs text-slate-700 font-mono focus:outline-none focus:ring-2 focus:ring-slate-900/5 focus:border-slate-900 transition cursor-pointer"
                        >
                          {[10, 25, 50, 100, 500].map((n) => (
                            <option key={n} value={n}>
                              {n}
                            </option>
                          ))}
                        </select>
                        <span className="text-slate-500">per page</span>
                      </div>
                    </div>

                    {/* Right: jump to page + nav buttons */}
                    {totalPages > 1 && (
                      <div className="flex items-center gap-3 flex-wrap">
                        {/* Jump to page */}
                        <div className="flex items-center gap-1.5 text-xs text-slate-500 font-mono">
                          <span className="hidden sm:inline">Jump to</span>
                          <input
                            type="number"
                            min={1}
                            max={totalPages}
                            value={jumpToPage}
                            onChange={(e) => setJumpToPage(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") {
                                const n = parseInt(jumpToPage);
                                if (!isNaN(n) && n >= 1 && n <= totalPages) {
                                  handlePageChange(n);
                                  setJumpToPage("");
                                }
                              }
                            }}
                            onBlur={() => {
                              // Also accept on blur if valid
                              const n = parseInt(jumpToPage);
                              if (!isNaN(n) && n >= 1 && n <= totalPages) {
                                handlePageChange(n);
                                setJumpToPage("");
                              } else if (jumpToPage !== "") {
                                // Reset invalid input
                                setJumpToPage("");
                              }
                            }}
                            placeholder="—"
                            className="w-12 text-center bg-white border border-slate-200 rounded-md px-1.5 py-1 text-xs text-slate-700 font-mono focus:outline-none focus:ring-2 focus:ring-slate-900/5 focus:border-slate-900 transition"
                          />
                          <span className="text-slate-400">/ {totalPages}</span>
                        </div>

                        {/* Prev / Next + first/last */}
                        <div className="flex items-center gap-1">
                          <button
                            onClick={() => handlePageChange(1)}
                            disabled={currentPage === 1}
                            title="First page"
                            className="w-7 h-7 rounded-md text-xs font-semibold text-slate-600 hover:bg-slate-200 disabled:opacity-40 disabled:cursor-not-allowed transition"
                          >
                            «
                          </button>
                          <button
                            onClick={() => handlePageChange(currentPage - 1)}
                            disabled={currentPage === 1}
                            className="px-2.5 py-1.5 rounded-md text-xs font-semibold text-slate-600 hover:bg-slate-200 disabled:opacity-50 disabled:cursor-not-allowed transition"
                          >
                            Previous
                          </button>
                          <button
                            onClick={() => handlePageChange(currentPage + 1)}
                            disabled={currentPage === totalPages}
                            className="px-2.5 py-1.5 rounded-md text-xs font-semibold text-slate-600 hover:bg-slate-200 disabled:opacity-50 disabled:cursor-not-allowed transition"
                          >
                            Next
                          </button>
                          <button
                            onClick={() => handlePageChange(totalPages)}
                            disabled={currentPage === totalPages}
                            title="Last page"
                            className="w-7 h-7 rounded-md text-xs font-semibold text-slate-600 hover:bg-slate-200 disabled:opacity-40 disabled:cursor-not-allowed transition"
                          >
                            »
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* ============ BULK ACTION BAR (NEW) ============ */}
              {selectedIds.size > 0 && (
                <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-40 w-[92%] max-w-2xl">
                  <div className="bg-slate-900 text-white rounded-2xl shadow-[0_20px_50px_-12px_rgba(0,0,0,0.4)] px-4 py-3 flex flex-wrap items-center gap-2">
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="inline-flex items-center justify-center w-8 h-8 rounded-full bg-amber-400 text-slate-900 font-bold text-sm">
                        {selectedIds.size}
                      </span>
                      <span className="text-sm font-medium">selected</span>
                    </div>

                    <div className="h-6 w-px bg-slate-700 mx-1 hidden sm:block" />

                    <div className="flex items-center gap-1.5 flex-wrap">
                      {/* Export CSV */}
                      <button
                        type="button"
                        onClick={() => {
                          const selected = students.filter((s) => selectedIds.has(s.id));
                          if (selected.length === 0) return;
                          const headers = [
                            "Student ID", "Full Name", "Username", "Email", "Phone",
                            "Program", "Year", "Semester", "CGPA", "Outstanding Fees (ETB)",
                          ];
                          const rows = selected.map((s) => [
                            s.studentId ?? "",
                            s.fullName ?? "",
                            s.username ?? "",
                            s.email ?? "",
                            s.phoneNumber ?? "",
                            s.program ?? "",
                            String(s.academicYear ?? ""),
                            String(s.semester ?? ""),
                            s.cgpa != null ? s.cgpa.toFixed(2) : "",
                            String(s.outstandingFees ?? 0),
                          ]);
                          const csv = [headers, ...rows]
                            .map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(","))
                            .join("\n");
                          const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
                          const url = URL.createObjectURL(blob);
                          const a = document.createElement("a");
                          a.href = url;
                          a.download = `students-selected-${new Date().toISOString().slice(0, 10)}.csv`;
                          document.body.appendChild(a);
                          a.click();
                          document.body.removeChild(a);
                          URL.revokeObjectURL(url);
                          toast.success(`Exported ${selected.length} student${selected.length !== 1 ? "s" : ""} to CSV`);
                        }}
                        disabled={bulkBusy}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-semibold transition disabled:opacity-50"
                      >
                        📥 Export CSV
                      </button>

                      {/* Clear fee hold */}
                      <button
                        type="button"
                        onClick={async () => {
                          const selected = students.filter(
                            (s) => selectedIds.has(s.id) && (s.outstandingFees ?? 0) > 0
                          );
                          if (selected.length === 0) {
                            toast.info("No selected students have outstanding fees");
                            return;
                          }
                          if (!confirm(`Clear outstanding fees for ${selected.length} student${selected.length !== 1 ? "s" : ""}?`)) return;
                          setBulkBusy(true);
                          const tId = toast.loading(`Clearing fees for ${selected.length} student${selected.length !== 1 ? "s" : ""}…`);
                          const prevSnapshot = students;
                          try {
                            setStudents((prev) =>
                              prev.map((s) =>
                                selectedIds.has(s.id) ? { ...s, outstandingFees: 0 } : s
                              )
                            );
                            await Promise.all(
                              selected.map((s) =>
                                CampusDatabase.updateUser({
                                  id: String(s.id).replace(/^U_/, ""),
                                  outstanding_fees: 0,
                                } as any)
                              )
                            );
                            await CampusDatabase.addAuditLog(
                              user.id, user.fullName, "REGISTRAR", "Bulk Clear Fees",
                              "User", `${selected.length} students`,
                              `Bulk cleared outstanding fees for ${selected.length} students.`
                            );
                            toast.success("Fees cleared", {
                              id: tId,
                              description: `${selected.length} student${selected.length !== 1 ? "s" : ""} updated.`,
                              duration: 4000,
                            });
                            setSelectedIds(new Set());
                          } catch (error: any) {
                            setStudents(prevSnapshot);
                            toast.error("Bulk clear failed", {
                              id: tId,
                              description: error?.message || "Unknown error",
                              duration: 8000,
                            });
                          } finally {
                            setBulkBusy(false);
                          }
                        }}
                        disabled={bulkBusy}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-semibold transition disabled:opacity-50"
                      >
                        💰 Clear fee hold
                      </button>

                      {/* Notify */}
                      <button
                        type="button"
                        onClick={() => {
                          toast.success(`Notification queued for ${selectedIds.size} student${selectedIds.size !== 1 ? "s" : ""}`, {
                            description: "Will be delivered via email in a future release.",
                            duration: 5000,
                          });
                        }}
                        disabled={bulkBusy}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-semibold transition disabled:opacity-50"
                      >
                        📧 Notify
                      </button>

                      <button
                        type="button"
                        onClick={clearSelection}
                        disabled={bulkBusy}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/15 text-xs font-semibold transition disabled:opacity-50"
                      >
                        ✕ Clear
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* ============ EDIT MODAL ============ */}
              <AnimatePresence>
                {(editingStudent || isCreating) && (
                  <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
                    <motion.div
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      exit={{ opacity: 0 }}
                      transition={{ duration: 0.2 }}
                      onClick={() => {
                        if (saving) return;
                        setEditingStudent(null);
                        setIsCreating(false);
                      }}
                      className="fixed inset-0 bg-slate-950/50 backdrop-blur-sm"
                    />
                    <motion.div
                      initial={{ opacity: 0, scale: 0.96, y: 12 }}
                      animate={{ opacity: 1, scale: 1, y: 0 }}
                      exit={{ opacity: 0, scale: 0.96, y: 12 }}
                      transition={{ type: "spring", damping: 28, stiffness: 320, mass: 0.8 }}
                      className="relative bg-white w-full max-w-2xl rounded-2xl shadow-[0_24px_64px_-12px_rgba(15,23,42,0.25)] overflow-hidden max-h-[92vh] flex flex-col"
                    >
                      {/* HEADER — white record header (dual mode) */}
                      <div className="border-b border-slate-200 bg-white px-6 py-5 shrink-0">
                        <div className="flex items-start justify-between gap-4">
                          <div className="flex items-center gap-4 min-w-0">
                            {isCreating ? (
                              <div className="w-14 h-14 rounded-full bg-slate-900 flex items-center justify-center text-white shrink-0">
                                <Plus className="w-6 h-6" />
                              </div>
                            ) : editingStudent?.avatarUrl ? (
                              <img
                                src={editingStudent.avatarUrl}
                                alt={editingStudent.fullName}
                                className="w-14 h-14 rounded-full object-cover ring-2 ring-slate-100 shrink-0"
                              />
                            ) : (
                              <div className="w-14 h-14 rounded-full bg-slate-900 flex items-center justify-center text-white font-display text-xl shrink-0">
                                {editingStudent?.fullName?.charAt(0).toUpperCase() || "?"}
                              </div>
                            )}
                            <div className="min-w-0">
                              <h3 className="font-display text-xl text-slate-900 leading-tight truncate">
                                {isCreating
                                  ? "Create Student Record"
                                  : editingStudent?.fullName || "Unnamed Student"}
                              </h3>
                              <div className="flex items-center gap-2 mt-0.5 flex-wrap">
                                {isCreating ? (
                                  <span className="text-xs font-mono text-slate-500">
                                    Fill in the details below
                                  </span>
                                ) : editingStudent?.studentId ? (
                                  <CopyableId id={editingStudent.studentId} size="sm" />
                                ) : (
                                  <span className="text-xs font-mono text-slate-500">
                                    No ID assigned
                                  </span>
                                )}
                                {!isCreating && editingStudent?.program && (
                                  <>
                                    <span className="text-slate-300">·</span>
                                    <span className="text-xs font-mono text-slate-500">
                                      {editingStudent.program}
                                    </span>
                                  </>
                                )}
                              </div>
                            </div>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <span
                              className={`hidden sm:inline-flex items-center px-2.5 py-1 rounded-full text-[10px] font-mono font-semibold uppercase tracking-wider ${
                                isCreating
                                  ? "bg-blue-50 text-blue-800 border border-blue-200"
                                  : "bg-amber-50 text-amber-800 border border-amber-200"
                              }`}
                            >
                              {isCreating ? "New Record" : "Editing Record"}
                            </span>
                            <button
                              onClick={() => {
                                if (saving) return;
                                setEditingStudent(null);
                                setIsCreating(false);
                              }}
                              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition"
                              aria-label="Close"
                            >
                              <X className="w-4 h-4" />
                            </button>
                          </div>
                        </div>
                      </div>

                      {/* BODY */}
                      <div className="flex-1 overflow-y-auto">
                        {(() => {
                          const current = isCreating ? newStudentDraft : editingStudent!;
                          const setCurrent = (patch: Partial<User>) => {
                            if (isCreating) {
                              setNewStudentDraft((prev) => ({ ...prev, ...patch }));
                            } else if (editingStudent) {
                              setEditingStudent({ ...editingStudent, ...patch });
                            }
                          };
                          return (
                            <>
                        {/* ACADEMIC */}
                        <section className="px-6 py-5">
                          <h4 className="font-display text-base text-slate-900 flex items-center gap-2 mb-4">
                            <GraduationCap className="w-4 h-4 text-slate-400" />
                            <span>Academic Information</span>
                          </h4>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <div>
                              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                                Student ID
                              </label>
                              <input
                                type="text"
                                className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-sm text-slate-900 font-mono placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-900/5 focus:border-slate-900 transition"
                                value={current.studentId || ""}
                                onChange={(e) => setCurrent({ studentId: e.target.value })}
                                placeholder="MAU1406159"
                              />
                            </div>
                            <div>
                              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                                Program
                              </label>
                              {isCreating ? (
                                <select
                                  required
                                  className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900/5 focus:border-slate-900 transition"
                                  value={current.program || ""}
                                  onChange={(e) => setCurrent({ program: e.target.value })}
                                >
                                  <option value="">Select a program</option>
                                  {STUDENT_PROGRAM_OPTIONS.map((program) => (
                                    <option key={program} value={program}>
                                      {program}
                                    </option>
                                  ))}
                                </select>
                              ) : (
                                <input
                                  type="text"
                                  className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-900/5 focus:border-slate-900 transition"
                                  value={current.program || ""}
                                  onChange={(e) => setCurrent({ program: e.target.value })}
                                  placeholder="Software Engineering"
                                />
                              )}
                            </div>
                            <div>
                              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                                Academic Year
                              </label>
                              <input
                                type="number"
                                min={1}
                                max={7}
                                className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-sm text-slate-900 font-mono placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-900/5 focus:border-slate-900 transition"
                                value={current.academicYear ?? ""}
                                onChange={(e) =>
                                  setCurrent({ academicYear: parseInt(e.target.value) || undefined })
                                }
                                placeholder="4"
                              />
                            </div>
                            <div>
                              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                                Semester
                              </label>
                              <input
                                type="number"
                                min={1}
                                max={3}
                                className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-sm text-slate-900 font-mono placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-900/5 focus:border-slate-900 transition"
                                value={current.semester ?? ""}
                                onChange={(e) =>
                                  setCurrent({ semester: parseInt(e.target.value) || undefined })
                                }
                                placeholder="2"
                              />
                            </div>
                            {!isCreating && (
                              <div className="sm:col-span-2">
                                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                                  CGPA (0.00 – 4.00)
                                </label>
                                <input
                                  type="number"
                                  step="0.01"
                                  min={0}
                                  max={4}
                                  className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-sm text-slate-900 font-mono placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-900/5 focus:border-slate-900 transition"
                                  value={current.cgpa ?? ""}
                                  onChange={(e) =>
                                    setCurrent({ cgpa: parseFloat(e.target.value) || undefined })
                                  }
                                  placeholder="3.50"
                                />
                              </div>
                            )}
                          </div>
                        </section>

                        <div className="border-t border-slate-100" />

                        {/* PERSONAL */}
                        <section className="px-6 py-5">
                          <h4 className="font-display text-base text-slate-900 flex items-center gap-2 mb-4">
                            <UserCircle2 className="w-4 h-4 text-slate-400" />
                            <span>Personal Information</span>
                          </h4>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <div className="sm:col-span-2">
                              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                                Full Name
                              </label>
                              <input
                                type="text"
                                className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-900/5 focus:border-slate-900 transition"
                                value={current.fullName || ""}
                                onChange={(e) => setCurrent({ fullName: e.target.value })}
                              />
                            </div>
                            {isCreating && (
                              <div className="sm:col-span-2">
                                <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                                  Username
                                </label>
                                <input
                                  type="text"
                                  className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-sm text-slate-900 font-mono placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-900/5 focus:border-slate-900 transition"
                                  value={current.username || ""}
                                  onChange={(e) => setCurrent({ username: e.target.value })}
                                  placeholder="e.g. abebe.bekele"
                                />
                                <p className="text-[11px] text-slate-400 mt-1.5">
                                  Used for login. Must be unique.
                                </p>
                              </div>
                            )}
                            <div>
                              <label className="block text-[11px] font-semibold text-slate-600 mb-1 flex items-center gap-1.5">
                                <Mail className="w-3 h-3 text-slate-400" />
                                <span>Email</span>
                              </label>
                              <input
                                type="email"
                                className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-900/5 focus:border-slate-900 transition"
                                value={current.email || ""}
                                onChange={(e) => setCurrent({ email: e.target.value })}
                              />
                            </div>
                            <div>
                              <label className="block text-[11px] font-semibold text-slate-600 mb-1 flex items-center gap-1.5">
                                <Phone className="w-3 h-3 text-slate-400" />
                                <span>Phone</span>
                              </label>
                              <input
                                type="tel"
                                className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-900/5 focus:border-slate-900 transition"
                                value={current.phoneNumber || ""}
                                onChange={(e) => setCurrent({ phoneNumber: e.target.value })}
                                placeholder="+251 9XX XXX XXX"
                              />
                            </div>
                          </div>
                        </section>

                        <div className="border-t border-slate-100" />

                        {/* FINANCE */}
                        <section className="px-6 py-5">
                          <h4 className="font-display text-base text-slate-900 flex items-center gap-2 mb-4">
                            <TrendingUp className="w-4 h-4 text-slate-400" />
                            <span>Financial</span>
                          </h4>
                          <div>
                            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                              Outstanding Fees (ETB)
                            </label>
                            <input
                              type="number"
                              min={0}
                              className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-sm text-slate-900 font-mono placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-slate-900/5 focus:border-slate-900 transition"
                              value={current.outstandingFees ?? 0}
                              onChange={(e) =>
                                setCurrent({ outstandingFees: parseFloat(e.target.value) || 0 })
                              }
                            />
                            <p className="text-[11px] text-slate-400 mt-1.5">
                              Set to 0 if the student has cleared all dues.
                            </p>
                          </div>
                        </section>
                            </>
                          );
                        })()}
                      </div>

                      {/* FOOTER */}
                      <div className="px-6 py-4 border-t border-slate-200 bg-[#FAFAF9] flex items-center justify-end gap-2 shrink-0">
                        <button
                          onClick={() => {
                            if (saving) return;
                            setEditingStudent(null);
                            setIsCreating(false);
                          }}
                          disabled={saving}
                          className="px-4 py-2 rounded-lg text-sm font-medium text-slate-600 hover:bg-white hover:border-slate-200 border border-transparent transition disabled:opacity-50"
                        >
                          Cancel
                        </button>
                        <button
                          onClick={isCreating ? handleCreateStudent : handleUpdateStudent}
                          disabled={saving || (isCreating && !newStudentDraft.fullName)}
                          className="px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-sm font-semibold active:scale-[0.98] transition disabled:opacity-60 disabled:cursor-not-allowed flex items-center gap-2"
                        >
                          {saving ? (
                            <>
                              <div className="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                              <span>Saving…</span>
                            </>
                          ) : isCreating ? (
                            <>
                              <Plus className="w-3.5 h-3.5" />
                              <span>Create Student</span>
                            </>
                          ) : (
                            <>
                              <Save className="w-3.5 h-3.5" />
                              <span>Save Changes</span>
                            </>
                          )}
                        </button>
                      </div>
                    </motion.div>
                  </div>
                )}
              </AnimatePresence>

              {/* ============ DELETE CONFIRMATION MODAL (NEW) ============ */}
              <AnimatePresence>
                {deletingStudent && (
                  <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
                    <motion.div
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      exit={{ opacity: 0 }}
                      transition={{ duration: 0.2 }}
                      onClick={() => {
                        if (deleting) return;
                        setDeletingStudent(null);
                        setDeleteConfirmText("");
                      }}
                      className="fixed inset-0 bg-slate-950/60 backdrop-blur-sm"
                    />
                    <motion.div
                      initial={{ opacity: 0, scale: 0.96, y: 12 }}
                      animate={{ opacity: 1, scale: 1, y: 0 }}
                      exit={{ opacity: 0, scale: 0.96, y: 12 }}
                      transition={{ type: "spring", damping: 28, stiffness: 320, mass: 0.8 }}
                      className="relative bg-white w-full max-w-md rounded-2xl shadow-[0_24px_64px_-12px_rgba(15,23,42,0.25)] overflow-hidden"
                    >
                      {/* Header */}
                      <div className="px-6 py-5 border-b border-slate-200 flex items-start gap-4">
                        <div className="w-12 h-12 rounded-full bg-red-50 flex items-center justify-center shrink-0">
                          <Trash2 className="w-5 h-5 text-red-600" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <h3 className="font-display text-lg text-slate-900 leading-tight">
                            Delete student record?
                          </h3>
                          <p className="text-xs text-slate-500 mt-1">
                            This action cannot be undone.
                          </p>
                        </div>
                      </div>

                      {/* Body */}
                      <div className="px-6 py-5 space-y-4">
                        <div className="bg-red-50 border border-red-100 rounded-lg px-4 py-3">
                          <p className="text-sm text-red-900 font-medium truncate">
                            {deletingStudent.fullName || "Unnamed Student"}
                          </p>
                          <p className="text-xs font-mono text-red-700 mt-0.5">
                            {deletingStudent.studentId || "No ID"} ·{" "}
                            {deletingStudent.program || "No program"}
                          </p>
                        </div>

                        <div>
                          <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                            Type <span className="font-mono text-red-600">DELETE</span> to confirm
                          </label>
                          <input
                            type="text"
                            value={deleteConfirmText}
                            onChange={(e) => setDeleteConfirmText(e.target.value)}
                            placeholder="DELETE"
                            autoFocus
                            className="w-full bg-white border border-slate-200 rounded-lg px-3 py-2 text-sm text-slate-900 font-mono placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-red-500/20 focus:border-red-500 transition"
                          />
                        </div>

                        <p className="text-[11px] text-slate-400 leading-relaxed">
                          The record will be permanently removed. Audit history is retained for compliance.
                        </p>
                      </div>

                      {/* Footer */}
                      <div className="px-6 py-4 border-t border-slate-200 bg-[#FAFAF9] flex items-center justify-end gap-2">
                        <button
                          onClick={() => {
                            if (deleting) return;
                            setDeletingStudent(null);
                            setDeleteConfirmText("");
                          }}
                          disabled={deleting}
                          className="px-4 py-2 rounded-lg text-sm font-medium text-slate-600 hover:bg-white hover:border-slate-200 border border-transparent transition disabled:opacity-50"
                        >
                          Cancel
                        </button>
                        <button
                          onClick={handleDeleteStudent}
                          disabled={
                            deleting ||
                            deleteConfirmText.trim().toUpperCase() !== "DELETE"
                          }
                          className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white text-sm font-semibold active:scale-[0.98] transition disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2"
                        >
                          {deleting ? (
                            <>
                              <div className="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                              <span>Deleting…</span>
                            </>
                          ) : (
                            <>
                              <Trash2 className="w-3.5 h-3.5" />
                              <span>Delete permanently</span>
                            </>
                          )}
                        </button>
                      </div>
                    </motion.div>
                  </div>
                )}
              </AnimatePresence>

              {/* Student Portfolio (NEW) */}
              <AnimatePresence>
                {viewingStudent && (
                  <StudentPortfolio
                    student={viewingStudent}
                    allGrades={grades}
                    onClose={() => setViewingStudent(null)}
                    onEdit={(s) => {
                      setViewingStudent(null);
                      setEditingStudent(s);
                    }}
                  />
                )}
              </AnimatePresence>
            </motion.div>
          )}

          {/* ============ GRADES TAB ============ */}
          {activeTab === "grades" && (
            <motion.div
              key="grades-tab"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.25 }}
              className="space-y-6"
            >
              <div>
                <p className="text-[11px] font-mono uppercase tracking-[0.2em] text-[#a8811f] font-semibold">
                  Grade Verification
                </p>
                <h2 className="font-display text-3xl text-slate-900 mt-1.5">
                  Verify Instructor Grades
                </h2>
                <p className="text-sm text-slate-500 mt-1.5">
                  Review and approve grades submitted by instructors before
                  transcript posting.
                </p>
              </div>

              <section className="official-registrar-record rounded-2xl border border-slate-200 bg-white p-5 space-y-4">
                <style>{`
                  @media print {
                    body.print-official-registrar-record * { visibility: hidden !important; }
                    body.print-official-registrar-record .official-registrar-record,
                    body.print-official-registrar-record .official-registrar-record * { visibility: visible !important; }
                    body.print-official-registrar-record .official-registrar-record {
                      position: absolute; inset: 0; width: 100%; padding: 1.5rem; background: white;
                    }
                  }
                `}</style>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h3 className="font-display text-xl font-bold text-slate-900">Official Academic Record</h3>
                    <p className="mt-1 text-xs text-slate-500">Check semester release status or the two-semester transcript lock.</p>
                  </div>
                  <button type="button" onClick={() => void printOfficialRecord()}
                    disabled={!(officialSemesterReport || officialTranscriptReport) || Boolean(officialSemesterReport?.locked ?? officialTranscriptReport?.locked)}
                    className="print:hidden rounded-lg border border-slate-300 px-3 py-2 text-xs font-bold text-slate-700 disabled:opacity-50">
                    Print signed report
                  </button>
                </div>
                <div className="print:hidden grid grid-cols-1 gap-3 md:grid-cols-4">
                  <label className="text-xs font-semibold text-slate-600">
                    Student
                    <select value={officialStudentId} onChange={(event) => {
                      const selected = students.find((student) => student.id === event.target.value);
                      setOfficialStudentId(event.target.value);
                      if (selected?.academicYear) setOfficialAcademicYear(String(selected.academicYear));
                    }} className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-normal">
                      <option value="">Select a student</option>
                      {students.map((student) => (
                        <option key={student.id} value={student.id}>{student.fullName} · {student.studentId || student.id}</option>
                      ))}
                    </select>
                  </label>
                  <label className="text-xs font-semibold text-slate-600">
                    Report
                    <select value={officialReportMode} onChange={(event) => {
                      setOfficialReportMode(event.target.value as "semester" | "transcript");
                      setOfficialSemesterReport(null);
                      setOfficialTranscriptReport(null);
                    }} className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-normal">
                      <option value="semester">Semester grade report</option>
                      <option value="transcript">Academic-year transcript</option>
                    </select>
                  </label>
                  <label className="text-xs font-semibold text-slate-600">
                    Academic year
                    <input type="number" min="1" value={officialAcademicYear}
                      onChange={(event) => setOfficialAcademicYear(event.target.value)}
                      className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-normal" />
                  </label>
                  {officialReportMode === "semester" ? (
                    <label className="text-xs font-semibold text-slate-600">
                      Semester
                      <select value={officialSemester} onChange={(event) => setOfficialSemester(event.target.value)}
                        className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-normal">
                        <option value="1">Semester 1</option><option value="2">Semester 2</option>
                      </select>
                    </label>
                  ) : <div />}
                  <button type="button" onClick={() => void loadOfficialRecord()} disabled={loadingOfficialReport}
                    className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-bold text-white disabled:opacity-50 md:col-span-4">
                    {loadingOfficialReport ? "Loading…" : "Load official record"}
                  </button>
                </div>
                {officialReportError && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{officialReportError}</p>}
                {(officialSemesterReport?.locked ?? officialTranscriptReport?.locked) && (
                  <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
                    <strong>Official record locked.</strong> {officialSemesterReport?.reason || officialTranscriptReport?.reason}
                  </div>
                )}
                {(officialSemesterReport?.signature || officialTranscriptReport?.signature) && (
                  <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900 print:border-emerald-600">
                    <div className="hidden print:block mb-2">
                      <h4 className="font-bold">Mekdela Amba University · Official Academic Record</h4>
                      <p>Student: {students.find((student) => student.id === officialStudentId)?.fullName || officialStudentId}</p>
                      <p>Academic year {officialAcademicYear}{officialReportMode === "semester" ? ` · Semester ${officialSemester}` : " · Full-year transcript"}</p>
                    </div>
                    <strong>Digitally signed by {officialSemesterReport?.signature?.registrarName || officialTranscriptReport?.signature?.registrarName}</strong>
                    <span className="block text-xs">
                      Active Registrar · {new Date((officialSemesterReport?.signature || officialTranscriptReport?.signature)!.signedAt).toLocaleString()}
                    </span>
                  </div>
                )}
                {(officialSemesterReport?.grades || officialTranscriptReport?.grades) && (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-100 text-slate-600 uppercase">
                        <tr><th className="p-2">Course</th><th className="p-2">Student</th><th className="p-2">Grade</th><th className="p-2">Status</th></tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {(officialSemesterReport?.grades ?? officialTranscriptReport?.grades ?? []).map((grade) => (
                          <tr key={grade.id}><td className="p-2">{grade.courseCode} · {grade.courseTitle}</td>
                            <td className="p-2">{grade.studentName}</td><td className="p-2">{grade.letterGrade} ({grade.totalGrade}%)</td>
                            <td className="p-2">{grade.status}</td></tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>

              {/* Stat row */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-4">
                <StatCard
                  label="Pending Approval"
                  value={pendingGrades}
                  icon={AlertCircle}
                  tone="info"
                />
                <StatCard
                  label="Approved"
                  value={approvedGrades}
                  icon={CheckCircle2}
                  tone="success"
                />
                <StatCard
                  label="Total Records"
                  value={finalizedGrades.length}
                  icon={FileText}
                  tone="gold"
                />
              </div>

              {/* Empty state */}
              {gradeGroups.length === 0 && (
                <div className="bg-white border border-slate-200/70 rounded-2xl py-20 text-center">
                  <div className="inline-flex items-center justify-center w-14 h-14 rounded-full bg-slate-50 border border-slate-100 mb-4">
                    <FileText className="w-6 h-6 text-slate-400" />
                  </div>
                  <h4 className="font-display text-lg text-slate-900">
                    No grade records yet
                  </h4>
                  <p className="text-sm text-slate-500 mt-1.5 max-w-sm mx-auto leading-relaxed">
                    Grade submissions from instructors will appear here for
                    verification.
                  </p>
                </div>
              )}

              {/* Grade groups — one card per course */}
              <div className="space-y-4">
                {gradeGroups.map((group) => (
                  <div
                    key={group.code}
                    className="bg-white border border-slate-200/70 rounded-2xl overflow-hidden"
                  >
                    {/* Group header */}
                    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 px-5 py-3.5 bg-[#FAFAF9] border-b border-slate-200">
                      <div className="flex items-center gap-3 min-w-0">
                        <span className="font-mono text-sm font-semibold text-slate-900 tracking-wide">
                          {group.code}
                        </span>
                        <span className="text-[11px] text-slate-500 font-mono">
                          {group.rows.length} student
                          {group.rows.length !== 1 ? "s" : ""}
                        </span>
                        {group.pending > 0 && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-mono font-semibold">
                            <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
                            {group.pending} pending
                          </span>
                        )}
                      </div>
                      {group.pending > 0 && (
                        <button
                          onClick={() => handleBatchApprove(group.code)}
                          className="self-start sm:self-auto inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold transition"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Approve all {group.pending}</span>
                        </button>
                      )}
                    </div>

                    {/* Table */}
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-sm min-w-[800px]">
                        <thead>
                          <tr className="border-b border-slate-200">
                            <th className="px-5 py-2.5 text-[10px] font-mono uppercase tracking-[0.12em] text-slate-500 font-semibold">
                              Student
                            </th>
                            <th className="px-5 py-2.5 text-[10px] font-mono uppercase tracking-[0.12em] text-slate-500 font-semibold">
                              CA
                            </th>
                            <th className="px-5 py-2.5 text-[10px] font-mono uppercase tracking-[0.12em] text-slate-500 font-semibold">
                              Final
                            </th>
                            <th className="px-5 py-2.5 text-[10px] font-mono uppercase tracking-[0.12em] text-slate-500 font-semibold">
                              Total
                            </th>
                            <th className="px-5 py-2.5 text-[10px] font-mono uppercase tracking-[0.12em] text-slate-500 font-semibold">
                              Grade
                            </th>
                            <th className="px-5 py-2.5 text-[10px] font-mono uppercase tracking-[0.12em] text-slate-500 font-semibold">
                              Status
                            </th>
                            <th className="px-5 py-2.5 text-[10px] font-mono uppercase tracking-[0.12em] text-slate-500 font-semibold text-right">
                              Actions
                            </th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {group.rows.map((g) => {
                            const isPending = g.status === "SUBMITTED";
                            const isApproved = g.status === "APPROVED";
                            return (
                              <tr
                                key={g.id}
                                className="group hover:bg-[#FAFAF9] transition-colors"
                              >
                                <td className="px-5 py-3.5 text-sm text-slate-900 font-medium">
                                  {g.studentName}
                                </td>
                                <td className="px-5 py-3.5 font-mono text-xs text-slate-600 tabular-nums">
                                  {g.continuousAssessmentScore}
                                </td>
                                <td className="px-5 py-3.5 font-mono text-xs text-slate-600 tabular-nums">
                                  {g.finalExamScore}
                                </td>
                                <td className="px-5 py-3.5 font-mono text-xs font-semibold text-slate-900 tabular-nums">
                                  {g.totalGrade}%
                                </td>
                                <td className="px-5 py-3.5 font-semibold text-slate-900">
                                  {g.letterGrade}
                                </td>
                                <td className="px-5 py-3.5">
                                  <span className="inline-flex items-center gap-1.5">
                                    <span
                                      className={`w-1.5 h-1.5 rounded-full ${
                                        isApproved
                                          ? "bg-emerald-500"
                                          : isPending
                                          ? "bg-amber-500"
                                          : "bg-slate-400"
                                      }`}
                                    />
                                    <span className="text-[11px] font-mono uppercase tracking-wider text-slate-600">
                                      {g.status}
                                    </span>
                                  </span>
                                </td>
                                <td className="px-5 py-3.5 text-right">
                                  {isPending ? (
                                    <div className="inline-flex items-center gap-1.5 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity">
                                      <button
                                        onClick={() => handleApproveGrade(g.id)}
                                        className="px-2.5 py-1.5 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold transition"
                                      >
                                        Approve
                                      </button>
                                      <button
                                        onClick={() => handleRejectGrade(g.id)}
                                        className="px-2.5 py-1.5 rounded-md text-slate-600 hover:bg-red-50 hover:text-red-700 border border-transparent hover:border-red-200 text-xs font-semibold transition"
                                      >
                                        Return
                                      </button>
                                    </div>
                                  ) : (
                                    <span className="text-[11px] text-slate-400 font-mono">
                                      {isApproved ? "Locked" : "—"}
                                    </span>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                ))}
              </div>
            </motion.div>
          )}

          {activeTab === "calendar" && (
            <motion.div
              key="calendar-tab"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.25 }}
              className="space-y-6"
            >
              <div>
                <p className="text-[11px] font-mono uppercase tracking-[0.2em] text-[#a8811f] font-semibold">
                  Academic Year
                </p>
                <h2 className="font-display text-3xl text-slate-900 mt-1.5">
                  Academic Calendar
                </h2>
                <p className="text-sm text-slate-500 mt-1.5">
                  Create, update, and broadcast dates to students, instructors, and department heads.
                </p>
              </div>

              <form onSubmit={submitCalendarEvent} className="bg-white border border-slate-200/70 rounded-2xl p-5 sm:p-6 space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <label className="space-y-1.5 text-xs font-semibold text-slate-600">
                    Event title
                    <input
                      required
                      maxLength={200}
                      value={calendarForm.title}
                      onChange={(e) => setCalendarForm((form) => ({ ...form, title: e.target.value }))}
                      className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                    />
                  </label>
                  <label className="space-y-1.5 text-xs font-semibold text-slate-600">
                    Event type
                    <select
                      value={calendarForm.eventType}
                      onChange={(e) => setCalendarForm((form) => ({ ...form, eventType: e.target.value }))}
                      className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                    >
                      <option value="SEMESTER">Semester</option>
                      <option value="REGISTRATION">Registration</option>
                      <option value="EXAM">Examination</option>
                      <option value="HOLIDAY">Holiday</option>
                      <option value="OTHER">Other</option>
                    </select>
                  </label>
                  <label className="space-y-1.5 text-xs font-semibold text-slate-600">
                    Start date
                    <input
                      required
                      type="date"
                      value={calendarForm.startDate}
                      onChange={(e) => setCalendarForm((form) => ({ ...form, startDate: e.target.value }))}
                      className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                    />
                  </label>
                  <label className="space-y-1.5 text-xs font-semibold text-slate-600">
                    End date
                    <input
                      required
                      type="date"
                      min={calendarForm.startDate || undefined}
                      value={calendarForm.endDate}
                      onChange={(e) => setCalendarForm((form) => ({ ...form, endDate: e.target.value }))}
                      className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                    />
                  </label>
                  <label className="space-y-1.5 text-xs font-semibold text-slate-600">
                    Academic year
                    <input
                      required
                      min={1}
                      type="number"
                      value={calendarForm.academicYear}
                      onChange={(e) => setCalendarForm((form) => ({ ...form, academicYear: e.target.value }))}
                      className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                    />
                  </label>
                  <label className="space-y-1.5 text-xs font-semibold text-slate-600">
                    Semester
                    <select
                      value={calendarForm.semester}
                      onChange={(e) => setCalendarForm((form) => ({ ...form, semester: e.target.value }))}
                      className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
                    >
                      <option value="1">Semester 1</option>
                      <option value="2">Semester 2</option>
                    </select>
                  </label>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="submit"
                    disabled={submittingCalendarEvent}
                    className="rounded-lg bg-primary px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-60"
                  >
                    {submittingCalendarEvent ? "Submitting…" : "Submit & Broadcast"}
                  </button>
                  {editingCalendarEventId && (
                    <button
                      type="button"
                      onClick={resetCalendarForm}
                      className="rounded-lg border border-slate-200 px-4 py-2.5 text-sm font-semibold text-slate-600"
                    >
                      Cancel edit
                    </button>
                  )}
                </div>
              </form>

              <section className="space-y-3">
                <h3 className="font-display text-xl text-slate-900">Calendar events</h3>
                {calendarEvents.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">
                    No academic calendar events have been created.
                  </div>
                ) : (
                  <div className="space-y-3">
                    {calendarEvents.map((event) => (
                      <article key={event.id} className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-4">
                        <div>
                          <h4 className="font-semibold text-slate-900">{event.title}</h4>
                          <p className="mt-1 text-xs text-slate-500">
                            {event.eventType.replaceAll("_", " ")} · {new Date(`${event.startDate}T00:00:00`).toLocaleDateString()} – {new Date(`${event.endDate}T00:00:00`).toLocaleDateString()} · Year {event.academicYear}, Semester {event.semester}
                          </p>
                          <span className={`mt-2 inline-flex rounded-full px-2.5 py-1 text-[10px] font-bold uppercase ${event.isPublished ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-700"}`}>
                            {event.isPublished ? "Published" : "Draft"}
                          </span>
                        </div>
                        <div className="flex gap-2">
                          <button
                            type="button"
                            onClick={() => editCalendarEvent(event)}
                            className="rounded-lg border border-slate-200 p-2 text-slate-600 hover:bg-slate-50"
                            aria-label={`Edit ${event.title}`}
                          >
                            <Pencil className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void removeCalendarEvent(event)}
                            className="rounded-lg border border-red-100 p-2 text-red-600 hover:bg-red-50"
                            aria-label={`Delete ${event.title}`}
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>
                      </article>
                    ))}
                  </div>
                )}
              </section>
            </motion.div>
          )}

          {activeTab === "add_drop" && (
            <section className="space-y-5">
              <div>
                <h2 className="text-2xl font-display font-bold text-slate-900">Add & Drop Course Enrollment</h2>
                <p className="mt-1 text-sm text-slate-500">
                  Update the course enrollment records. Each change notifies the Student, course Instructor, and Department Head.
                </p>
              </div>

              <form onSubmit={addEnrollment} className="grid gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm md:grid-cols-[1fr_1fr_auto] md:items-end">
                <label className="block text-xs font-semibold text-slate-600">
                  Student
                  <select
                    required
                    value={enrollmentStudentId}
                    onChange={(event) => setEnrollmentStudentId(event.target.value)}
                    className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white p-3 text-sm"
                  >
                    <option value="">Select a student</option>
                    {students.map((student) => (
                      <option key={student.id} value={student.id}>
                        {student.fullName} · {student.studentId || student.username}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block text-xs font-semibold text-slate-600">
                  Course
                  <select
                    required
                    value={enrollmentCourseId}
                    onChange={(event) => setEnrollmentCourseId(event.target.value)}
                    className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white p-3 text-sm"
                  >
                    <option value="">Select a course</option>
                    {courses.map((course) => (
                      <option key={course.id} value={course.id}>
                        {course.courseCode} · {course.courseTitle} ({course.enrolledStudentsCount}/{course.capacity})
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  type="submit"
                  disabled={submittingEnrollment || !enrollmentStudentId || !enrollmentCourseId}
                  className="inline-flex items-center justify-center gap-2 rounded-xl bg-primary px-5 py-3 text-sm font-bold text-white disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {submittingEnrollment ? <RefreshCw className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
                  Add student
                </button>
              </form>

              <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
                <div className="border-b border-slate-100 px-5 py-4">
                  <h3 className="font-bold text-slate-900">Current course enrollments</h3>
                  <p className="mt-1 text-xs text-slate-500">{grades.length} enrollment records</p>
                </div>
                {grades.length === 0 ? (
                  <p className="p-8 text-center text-sm text-slate-500">No course enrollments are available.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[700px] text-left text-sm">
                      <thead className="bg-slate-50 text-[10px] uppercase tracking-wider text-slate-500">
                        <tr>
                          <th className="px-5 py-3">Student</th>
                          <th className="px-5 py-3">Course</th>
                          <th className="px-5 py-3">Semester</th>
                          <th className="px-5 py-3">Result status</th>
                          <th className="px-5 py-3 text-right">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {grades.map((enrollment) => (
                          <tr key={enrollment.id}>
                            <td className="px-5 py-3 font-medium text-slate-800">{enrollment.studentName}</td>
                            <td className="px-5 py-3">{enrollment.courseCode} · {enrollment.courseTitle}</td>
                            <td className="px-5 py-3">{enrollment.semester}</td>
                            <td className="px-5 py-3">{enrollment.status}</td>
                            <td className="px-5 py-3 text-right">
                              <button
                                type="button"
                                disabled={enrollment.status === "SUBMITTED" || enrollment.status === "APPROVED"}
                                onClick={() => {
                                  if (window.confirm(`Drop ${enrollment.studentName} from ${enrollment.courseCode}?`)) {
                                    void dropEnrollment(enrollment);
                                  }
                                }}
                                className="rounded-lg border border-red-200 px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-40"
                              >
                                Drop
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </section>
          )}

          {activeTab === "registration" && (
            <section className="space-y-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="text-2xl font-display font-bold text-slate-900">Registration Slip Review</h2>
                  <p className="mt-1 text-sm text-slate-500">Verify submitted courses and credits, then approve or return with a reason.</p>
                </div>
                <button type="button" onClick={() => void refreshRegistrationSlips()}
                  className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-700">
                  Refresh queue
                </button>
              </div>
              {registrationSlips.filter((slip) => slip.status === "submitted_to_registrar").length === 0 ? (
                <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">
                  There are no registration slips awaiting review.
                </div>
              ) : (
                <div className="space-y-4">
                  {registrationSlips.filter((slip) => slip.status === "submitted_to_registrar").map((slip) => (
                    <article key={slip.id} className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
                      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 p-4 sm:p-5">
                        <div>
                          <h3 className="font-bold text-slate-900">{slip.studentName} · {slip.studentIdentifier || "Student"}</h3>
                          <p className="mt-1 text-xs text-slate-500">Academic year {slip.academicYear}, Semester {slip.semester} · Sent by {slip.deptHeadName}</p>
                        </div>
                        <span className="rounded-full bg-amber-100 px-3 py-1 text-xs font-bold text-amber-800">Awaiting review</span>
                      </div>
                      <div className="divide-y divide-slate-100">
                        {slip.items.map((item) => (
                          <div key={`${slip.id}-${item.courseId}`} className="flex items-center justify-between gap-3 px-4 py-3 sm:px-5">
                            <span className="text-sm font-medium text-slate-800">{item.courseCode} · {item.courseTitle}</span>
                            <span className="shrink-0 text-sm font-semibold text-slate-700">{item.creditHours} credits</span>
                          </div>
                        ))}
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-50 px-4 py-4 sm:px-5">
                        <span className="text-sm font-bold text-slate-900">Total: {slip.totalCredits} credit hours</span>
                        <div className="flex gap-2">
                          <button type="button" disabled={processingRegistrationSlipId === slip.id}
                            onClick={() => void approveSlip(slip)}
                            className="rounded-xl bg-emerald-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
                            {processingRegistrationSlipId === slip.id ? "Processing..." : "Approve"}
                          </button>
                          <button type="button" disabled={processingRegistrationSlipId === slip.id}
                            onClick={() => { setRejectingRegistrationSlip(slip); setRegistrationRejectionReason(""); }}
                            className="rounded-xl bg-rose-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
                            Reject
                          </button>
                        </div>
                      </div>
                    </article>
                  ))}
                </div>
              )}
              {rejectingRegistrationSlip && (
                <div className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-950/60 p-4" role="dialog" aria-modal="true" aria-labelledby="registration-reject-title">
                  <form onSubmit={rejectSlip} className="w-full max-w-lg space-y-4 rounded-2xl bg-white p-5 shadow-2xl">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <h3 id="registration-reject-title" className="text-lg font-bold text-slate-900">Reject registration slip</h3>
                        <p className="mt-1 text-sm text-slate-500">A clear reason will be shared with {rejectingRegistrationSlip.studentName}.</p>
                      </div>
                      <button type="button" onClick={() => setRejectingRegistrationSlip(null)}
                        className="rounded-lg p-1 text-slate-500 hover:bg-slate-100" aria-label="Close reject dialog">
                        <X className="h-5 w-5" />
                      </button>
                    </div>
                    <label className="block text-sm font-semibold text-slate-700">
                      Rejection reason
                      <textarea required minLength={1} value={registrationRejectionReason}
                        onChange={(event) => setRegistrationRejectionReason(event.target.value)}
                        className="mt-2 min-h-28 w-full rounded-xl border border-slate-200 p-3 font-normal"
                        placeholder="Explain what needs correction..." />
                    </label>
                    <div className="flex justify-end gap-2">
                      <button type="button" onClick={() => setRejectingRegistrationSlip(null)}
                        className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-700">Cancel</button>
                      <button type="submit" disabled={!registrationRejectionReason.trim() || processingRegistrationSlipId === rejectingRegistrationSlip.id}
                        className="rounded-xl bg-rose-700 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
                        {processingRegistrationSlipId === rejectingRegistrationSlip.id ? "Rejecting..." : "Confirm rejection"}
                      </button>
                    </div>
                  </form>
                </div>
              )}
            </section>
          )}

          {activeTab === "clearance" && (
            <div className="space-y-6">
              <SmartClearancePortal user={user} isOfficerMode={true} />
            </div>
          )}

          {activeTab === "alerts" && (
            <div className="space-y-6">
              <SmartCampusAlerts user={user} />
            </div>
          )}
        </main>
      </div>

      <AcademicFooter />
    </div>
  );
}