import { useState, useEffect, useRef, useCallback, DragEvent, ChangeEvent, FormEvent } from "react";
import type { User, Course, CourseMaterial, CourseSchedule, Announcement, AcademicCalendarEvent, Assignment, Submission, Exam, ExamAttempt, Grade, LibraryResource, OfficialSemesterGradeReport, OfficialAcademicTranscript } from "../types";
import {
  CampusDatabase,
  type ManualPayment,
  type ManualPaymentFeeType,
  type RegistrationSlip,
} from "../services/api";
import { UniversityTopBar, AcademicFooter, UniversitySeal } from "./UniversityHeader";
import { SmartAICopilot } from "./SmartAICopilot";
import { SmartCampusAlerts } from "./SmartCampusAlerts";
import { ExamResultsModal } from "./ExamResultsModal";
// ===== CLINIC IMPORT (ADDED) =====
import { StudentClinicDashboard } from "./StudentClinicDashboard";
import {
  BookOpen, Calendar, FileText, CheckCircle2, AlertCircle, Play, Clock, Upload,
  Download, CreditCard, Star, Check, Award, Sparkles, Cpu, ShieldCheck, Radio, Video, X, Search, Lock, LayoutGrid, List, ArrowLeft, Maximize2,
  Hand, Home,
  // ===== CLINIC ICON (ADDED) =====
  HeartPulse,
} from "lucide-react";
import { motion, AnimatePresence } from "motion/react";
import { StudentZoomLearningHub } from "./StudentZoomLearningHub";
import { StudentAttendanceCheckIn } from "./StudentAttendanceCheckIn";
import { DormitoryManagement } from "../pages/Dormitory";
import { WebcamMonitor } from "./WebcamMonitor";
import { FaceCaptureModal } from "./FaceCaptureModal";
import { FaceVerificationModal } from "./FaceVerificationModal";
import {
  deriveNotifications,
  getReadIds,
  markRead,
  markAllRead,
} from "../utils/notifications";
import { useReadingList } from "../hooks/useReadingList";
import { ReadingListButton } from "./ReadingListButton";
import { MyReadingList } from "./MyReadingList";
import { ResourceReader } from "./ResourceReader";
import { toast } from "sonner";
import { ConfirmDialog } from "./ConfirmDialog";
interface StudentDashboardProps {
  user: User;
  onLogout: () => void;
}

// The full University Clearance System frontend (embedded in the Clearance tab)
const CLEARANCE_PORTAL_URL = "https://university-clearance-system-lake.vercel.app";

// CareSync Student Clinic Portal (deployed)
const CARESYNC_PORTAL_URL = "https://frontend-kappa-lime-39.vercel.app";

// Compare ids regardless of format ("U_5", "5", 5)
const digits = (v: unknown) => String(v ?? "").replace(/\D/g, "");

export default function StudentDashboard({ user, onLogout }: StudentDashboardProps) {
  // ===== CLINIC TAB (ADDED "clinic" to union) =====
  const [activeTab, setActiveTab] = useState<
    "dashboard" | "courses" | "materials" | "library" | "exams" | "zoom" | "grades" |
    "attendance" | "transcript" | "fees" | "dormitory" | "copilot" | "facilities" | "alerts" | "clearance" | "clinic" | "registration"
  >("dashboard");

  const [isMobileNavOpen, setIsMobileNavOpen] = useState(false);
  const [courses, setCourses] = useState<Course[]>([]);
  const [materials, setMaterials] = useState<CourseMaterial[]>([]);
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  const [calendarEvents, setCalendarEvents] = useState<AcademicCalendarEvent[]>([]);
  const [courseSchedules, setCourseSchedules] = useState<CourseSchedule[]>([]);
  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [submissions, setSubmissions] = useState<Submission[]>([]);
  const [exams, setExams] = useState<Exam[]>([]);
  const [examAttempts, setExamAttempts] = useState<ExamAttempt[]>([]);
  const [grades, setGrades] = useState<Grade[]>([]);
  const [transcripts, setTranscripts] = useState<any[]>([]);
  const [officialSemesterReport, setOfficialSemesterReport] = useState<OfficialSemesterGradeReport | null>(null);
  const [officialTranscriptReport, setOfficialTranscriptReport] = useState<OfficialAcademicTranscript | null>(null);
  const [officialReportError, setOfficialReportError] = useState<string | null>(null);
  const [settings, setSettings] = useState<any>(null);
  const [registrationSlips, setRegistrationSlips] = useState<RegistrationSlip[]>([]);
  const [loadingRegistrationSlips, setLoadingRegistrationSlips] = useState(false);
  const [submittingSlipId, setSubmittingSlipId] = useState<string | null>(null);

  const [studentFacilities, setStudentFacilities] = useState<any[]>([]);
  const [studentFacilityBookings, setStudentFacilityBookings] = useState<any[]>([]);
  const [loadingStudentFacilities, setLoadingStudentFacilities] = useState(false);
  const [facilityInstructorFilter, setFacilityInstructorFilter] = useState("ALL");
  const [facilityCourseFilter, setFacilityCourseFilter] = useState("ALL");
  const [facilityRoomFilter, setFacilityRoomFilter] = useState("ALL");
  const [facilityDateFilter, setFacilityDateFilter] = useState("");

  // Library resources
  const [libraryResources, setLibraryResources] = useState<LibraryResource[]>([]);
  const [librarySearch, setLibrarySearch] = useState("");
  const [libraryType, setLibraryType] = useState<string>("ALL");
  const [downloadingLibraryResourceId, setDownloadingLibraryResourceId] = useState<string | null>(null);
  const [confirmDeleteLibraryResourceId, setConfirmDeleteLibraryResourceId] = useState<string | null>(null);
  const [deletingLibraryResourceId, setDeletingLibraryResourceId] = useState<string | null>(null);

  const [instructors, setInstructors] = useState<User[]>([]);
  const [evaluationCourseId, setEvaluationCourseId] = useState<string>("");

  const [currentExam, setCurrentExam] = useState<Exam | null>(null);
  const [isQuestionsBlurred, setIsQuestionsBlurred] = useState(false);
  const [showFaceCapture, setShowFaceCapture] = useState(false);
  const [localAvatarUrl, setLocalAvatarUrl] = useState<string | undefined>(user.avatarUrl);
  const [pendingExam, setPendingExam] = useState<Exam | null>(null);
  const [showVerification, setShowVerification] = useState(false);
  const [currentAttemptId, setCurrentAttemptId] = useState<number | null>(null);
  const [examAnswers, setExamAnswers] = useState<{ [index: number]: string }>({});
  const [examTimeRemaining, setExamTimeRemaining] = useState<number>(0);
  const [examCurrentIndex, setExamCurrentIndex] = useState<number>(0);

  const examTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const isExamSubmittingRef = useRef(false);
  const examEndAtRef = useRef<number | null>(null);
  const localSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const serverSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastSavedAnswersRef = useRef<string>("");

  const [viewingAttempt, setViewingAttempt] = useState<ExamAttempt | null>(null);

  const [evaluatorInstructorId, setEvaluatorInstructorId] = useState<string | null>(null);
  const [evaluationFeedback, setEvaluationFeedback] = useState("");
  const [evaluationRating, setEvaluationRating] = useState(5);

  const [payAmount, setPayAmount] = useState<number>(0);
  const [cardNumber, setCardNumber] = useState("");
  const [showPayModal, setShowPayModal] = useState(false);
  const [manualFeeType, setManualFeeType] = useState<ManualPaymentFeeType | "">("");
  const [manualPaymentAmount, setManualPaymentAmount] = useState("");
  const [manualTransactionReference, setManualTransactionReference] = useState("");
  const [manualPaymentReceipt, setManualPaymentReceipt] = useState<File | null>(null);
  const [manualPayments, setManualPayments] = useState<ManualPayment[]>([]);
  const [loadingManualPayments, setLoadingManualPayments] = useState(false);
  const [submittingManualPayment, setSubmittingManualPayment] = useState(false);
  const manualPaymentReceiptInputRef = useRef<HTMLInputElement>(null);

  const [draggingAssignmentId, setDraggingAssignmentId] = useState<string | null>(null);
  const [uploadedFiles, setUploadedFiles] = useState<{ [assignmentId: string]: string }>({});
  const [uploadProgress, setUploadProgress] = useState<{ [assignmentId: string]: number }>({});
  const uploadAbortRefs = useRef<{ [assignmentId: string]: AbortController }>({});

  const [courseSearch, setCourseSearch] = useState("");
  const [materialSearch, setMaterialSearch] = useState("");
  const [materialViewMode, setMaterialViewMode] = useState<"EXTRA_LARGE" | "LIST">("EXTRA_LARGE");
  const [assignmentSearch, setAssignmentSearch] = useState("");
  const [downloadProgress, setDownloadProgress] = useState<{ [id: string]: number }>({});

  const [catalogSearch, setCatalogSearch] = useState("");
  const [catalogSort, setCatalogSort] = useState<"code" | "title" | "credits" | "enrollment">("code");
  const [catalogDept, setCatalogDept] = useState("ALL");
  const [readIds, setReadIds] = useState<Set<string>>(getReadIds());
  const [loading, setLoading] = useState(true);
    const [clinicSsoToken, setClinicSsoToken] = useState<string | null>(null);
  const readingList = useReadingList(user.id);
  const [libraryView, setLibraryView] = useState<"CATALOG" | "MY_LIST">("CATALOG");  // Clearance iframe layout
    const [openReaderResource, setOpenReaderResource] = useState<LibraryResource | null>(null);
  const clearanceFrameRef = useRef<HTMLDivElement | null>(null);
  const [clearanceHeight, setClearanceHeight] = useState<number | null>(null);
  const [clearanceFullscreen, setClearanceFullscreen] = useState(false);
  // ── Confirm dialog state ─────────────────────────────
  const [confirmState, setConfirmState] = useState<{
    open: boolean;
    title: string;
    description?: string;
    confirmLabel?: string;
    variant?: "default" | "danger" | "warning" | "primary";
    onConfirm: () => void;
  }>({ open: false, title: "", onConfirm: () => {} });

  const showConfirm = (opts: {
    title: string;
    description?: string;
    confirmLabel?: string;
    variant?: "default" | "danger" | "warning" | "primary";
    onConfirm: () => void;
  }) => {
    setConfirmState({ ...opts, open: true });
  };

  const closeConfirm = () => {
    setConfirmState((prev) => ({ ...prev, open: false }));
  };
  // ────────────────────────────────────────────────────
  // True when an id from the API ("5") refers to the logged-in user ("U_5")
  const isMe = (id: unknown) => digits(id) !== "" && digits(id) === digits(user.id);

  const handleDownloadTranscriptPdf = async () => {
    const API = import.meta.env.VITE_API_URL || "https://unifed-smart-campus.onrender.com/api";
    let token = localStorage.getItem("access_token");
    if (!token) {
      toast.error("Sign in required", {
        description: "Please log in again to download your transcript.",
      });
      return;
    }

    const requestPdf = (accessToken: string) =>
      fetch(`${API}/transcripts/download/`, {
        headers: { Authorization: `Bearer ${accessToken}` },
      });

    try {
      let res = await requestPdf(token);

      if (res.status === 401) {
        const refresh = localStorage.getItem("refresh_token");
        if (refresh) {
          const refreshRes = await fetch(`${API}/auth/token/refresh/`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ refresh }),
          });
          if (refreshRes.ok) {
            const refreshed = await refreshRes.json().catch(() => ({}));
            if (refreshed?.access) {
              token = refreshed.access;
              localStorage.setItem("access_token", token);
              res = await requestPdf(token);
            }
          }
        }
      }

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        const msg =
          res.status === 401
            ? data?.detail || "Session expired (401). Please log out and sign in again."
            : data?.error || data?.detail || `Request failed (${res.status}).`;
        toast.error("Cannot download transcript", {
          description: msg,
        });
        return;
      }

      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `transcript-${(user as any).student_id || user.studentId || user.id}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      toast.success("Transcript downloaded");
    } catch (err: any) {
      toast.error("Download failed", {
        description: err?.message || "Network error.",
      });
    }
  };

  const handlePrintSemesterReport = async () => {
    if (!officialSemesterReport || officialSemesterReport.locked || !officialSemesterReport.signature) return;
    try {
      await CampusDatabase.auditOfficialSemesterReportExport({
        academicYear: officialSemesterReport.academicYear,
        semester: officialSemesterReport.semester,
      });
      document.body.classList.add("print-official-semester-report");
      window.addEventListener("afterprint", () => {
        document.body.classList.remove("print-official-semester-report");
      }, { once: true });
      window.print();
      document.body.classList.remove("print-official-semester-report");
    } catch (error: any) {
      toast.error("Could not print the official semester report", {
        description: error?.response?.data?.reason || error?.message || "Export audit failed.",
      });
    }
  };
useEffect(() => {
    loadData();
  }, []);

useEffect(() => {
    if (activeTab !== "clinic" || clinicSsoToken) return;
    const API = import.meta.env.VITE_API_URL || "https://unifed-smart-campus.onrender.com/api";
    const token = localStorage.getItem("access_token");
    if (!token) return;

void (async () => {
      try {
        const r = await fetch(`${API}/clinic-sso/`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({}),
        });
        if (!r.ok) {
          setClinicSsoToken(null);
          return;
        }
        const data = await r.json();
        setClinicSsoToken(data?.token ?? null);
      } catch {
        setClinicSsoToken(null);
      }
    })();
  }, [activeTab, clinicSsoToken]);
  // Fit the Clearance iframe exactly to the visible screen (no overlap, no double scroll)
  useEffect(() => {
    if (activeTab !== "clearance" || clearanceFullscreen) return;

    const measure = () => {
      const el = clearanceFrameRef.current;
      if (!el) return;
      const absoluteTop = el.getBoundingClientRect().top + window.scrollY;
      const vh = window.visualViewport?.height ?? window.innerHeight;
      setClearanceHeight(Math.max(480, Math.round(vh - absoluteTop)));
    };

    window.scrollTo({ top: 0 });
    measure();
    const t1 = setTimeout(measure, 150);
    const t2 = setTimeout(measure, 450); // after the tab animation settles
    window.addEventListener("resize", measure);
    window.addEventListener("orientationchange", measure);
    window.visualViewport?.addEventListener("resize", measure);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
      window.removeEventListener("resize", measure);
      window.removeEventListener("orientationchange", measure);
      window.visualViewport?.removeEventListener("resize", measure);
    };
  }, [activeTab, clearanceFullscreen, isMobileNavOpen]);

  // Full-screen Clearance: lock page scroll + Escape to exit
  useEffect(() => {
    if (!clearanceFullscreen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setClearanceFullscreen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKey);
    };
  }, [clearanceFullscreen]);

  // Leaving the Clearance tab always exits full screen
  useEffect(() => {
    if (activeTab !== "clearance") setClearanceFullscreen(false);
  }, [activeTab]);

  const loadData = async () => {
    setLoading(true);
    try {
      const results = await Promise.allSettled([
        CampusDatabase.getCourses(),
        CampusDatabase.getMaterials(),
        CampusDatabase.getAnnouncements(),
        CampusDatabase.getAssignments(),
        CampusDatabase.getSubmissions(),
        CampusDatabase.getExams(),
        CampusDatabase.getExamAttempts(),
        CampusDatabase.getGrades(),
        CampusDatabase.getSettings(),
        CampusDatabase.getUsers(),
        (CampusDatabase as any).getLibraryResources?.(),
        (CampusDatabase as any).getTranscripts?.(),
        CampusDatabase.getAcademicCalendarEvents(),
        CampusDatabase.getCourseSchedules(),
        CampusDatabase.getRegistrationSlips(),
      ]);

      const getSafe = (index: number, defaultVal: any) => {
        const res = results[index];
        return res.status === "fulfilled" && res.value !== undefined && res.value !== null
          ? res.value
          : defaultVal;
      };

      if (results[12].status === "rejected") {
        console.error("Failed to load academic calendar events:", results[12].reason);
      }
      if (results[13].status === "rejected") {
        console.error("Failed to load course schedules:", results[13].reason);
      }
      setCourses(Array.isArray(getSafe(0, [])) ? getSafe(0, []) : []);
      setMaterials(Array.isArray(getSafe(1, [])) ? getSafe(1, []) : []);
      setAnnouncements(Array.isArray(getSafe(2, [])) ? getSafe(2, []) : []);
      setCalendarEvents(Array.isArray(getSafe(12, [])) ? getSafe(12, []) : []);
      setCourseSchedules(Array.isArray(getSafe(13, [])) ? getSafe(13, []) : []);
      setAssignments(Array.isArray(getSafe(3, [])) ? getSafe(3, []) : []);
      setSubmissions(Array.isArray(getSafe(4, [])) ? getSafe(4, []) : []);
      setExams(Array.isArray(getSafe(5, [])) ? getSafe(5, []) : []);
      setExamAttempts(Array.isArray(getSafe(6, [])) ? getSafe(6, []) : []);
      setGrades(Array.isArray(getSafe(7, [])) ? getSafe(7, []) : []);
      setSettings(getSafe(8, null));
      const libraryData = (Array.isArray(getSafe(10, [])) ? getSafe(10, []) : []) as Array<LibraryResource & {
        resource_type?: string;
        file_url?: string;
        extension?: string;
        file_size?: string;
        downloads_count?: number;
        access_level?: LibraryResource["accessLevel"];
        uploaded_by?: string;
        uploaded_at?: string;
      }>;
      setLibraryResources(libraryData.map((resource) => ({
        ...resource,
        id: String(resource.id),
        resourceType: resource.resource_type ?? resource.resourceType,
        fileUrl: resource.file_url ?? resource.fileUrl ?? "",
        extension: resource.extension ?? "",
        fileSize: resource.file_size ?? resource.fileSize ?? "",
        downloadsCount: resource.downloads_count ?? resource.downloadsCount ?? 0,
        accessLevel: resource.access_level ?? resource.accessLevel,
        uploadedBy: resource.uploaded_by ?? resource.uploadedBy ?? "",
        uploadedAt: resource.uploaded_at ?? resource.uploadedAt ?? "",
      })) as LibraryResource[]);
      setTranscripts(Array.isArray(getSafe(11, [])) ? getSafe(11, []) : []);
      const loadedCourses = Array.isArray(getSafe(0, [])) ? getSafe(0, []) as Course[] : [];
      const loadedSettings = getSafe(8, null);
      const loadedSchedules = Array.isArray(getSafe(13, [])) ? getSafe(13, []) as CourseSchedule[] : [];
      const loadedSlips = Array.isArray(getSafe(14, [])) ? getSafe(14, []) as RegistrationSlip[] : [];
      setRegistrationSlips(loadedSlips);

      const academicYearCandidates = [
        Number(user.academicYear),
        Number((loadedSettings as any)?.academicYear),
        Number((loadedSettings as any)?.academic_year),
        ...loadedSlips.map((slip) => Number(slip.academicYear)),
        ...loadedCourses.map((course) => Number(course.academicYear)),
        ...loadedSchedules.map((schedule) => Number(schedule.academicYear)),
      ];
      const academicYear = academicYearCandidates.find((value) => Number.isInteger(value) && value > 0)
        ?? new Date().getFullYear();
      const semesterCandidates = [
        Number(user.semester),
        ...loadedSlips.map((slip) => Number(slip.semester)),
        ...loadedSchedules.map((schedule) => Number(schedule.semester)),
      ];
      const semester = semesterCandidates.find((value) => value === 1 || value === 2) ?? 1;

      const officialRecordResults = await Promise.allSettled([
        CampusDatabase.getOfficialSemesterGradeReport({
          studentId: user.studentId,
          academicYear,
          semester,
        }),
        CampusDatabase.getOfficialAcademicTranscript({
          studentId: user.studentId,
          academicYear,
        }),
      ]);
      if (officialRecordResults[0].status === "fulfilled") {
        setOfficialSemesterReport(officialRecordResults[0].value);
      }
      if (officialRecordResults[1].status === "fulfilled") {
        setOfficialTranscriptReport(officialRecordResults[1].value);
      }
      if (officialRecordResults[0].status === "rejected" || officialRecordResults[1].status === "rejected") {
        const reason = officialRecordResults[0].status === "rejected"
          ? officialRecordResults[0].reason
          : officialRecordResults[1].reason;
        console.error("Failed to load official academic record status:", reason);
        setOfficialReportError("Unable to load the official academic record lock status.");
      } else {
        setOfficialReportError(null);
      }

      const allUsers: User[] = Array.isArray(getSafe(9, [])) ? getSafe(9, []) : [];
      setInstructors(
        allUsers.filter(
          (u) =>
            u.role === "INSTRUCTOR" ||
            u.role === "DEPARTMENT_HEAD" ||
            u.role === "DEAN"
        )
      );
    } catch (error) {
      console.error("Critical failure loading student data:", error);
    } finally {
      setLoading(false);
    }
  };

  const refreshManualPayments = useCallback(async () => {
    setLoadingManualPayments(true);
    try {
      setManualPayments(await CampusDatabase.getManualPayments());
    } catch (error: any) {
      const detail = error?.response?.data
        ? JSON.stringify(error.response.data)
        : error?.message || "Unknown error";
      toast.error("Couldn't load payment submissions", { description: detail });
    } finally {
      setLoadingManualPayments(false);
    }
  }, []);

  const refreshRegistrationSlips = useCallback(async () => {
    setLoadingRegistrationSlips(true);
    try {
      setRegistrationSlips(await CampusDatabase.getRegistrationSlips());
    } catch (error: any) {
      console.error("Could not load registration slips:", error);
      toast.error("Couldn't load registration slips", {
        description: error?.response?.data
          ? JSON.stringify(error.response.data)
          : error?.message || "Unknown error",
      });
    } finally {
      setLoadingRegistrationSlips(false);
    }
  }, []);

  useEffect(() => {
    if (activeTab === "registration") void refreshRegistrationSlips();
  }, [activeTab, refreshRegistrationSlips]);

  const submitSlipToRegistrar = async (slip: RegistrationSlip) => {
    setSubmittingSlipId(slip.id);
    try {
      const submitted = await CampusDatabase.submitRegistrationSlipToRegistrar(slip.id);
      setRegistrationSlips((current) => current.map((item) => item.id === submitted.id ? submitted : item));
      toast.success("Registration slip submitted to the Registrar.");
    } catch (error: any) {
      console.error("Could not submit registration slip:", error);
      toast.error("Couldn't submit registration slip", {
        description: error?.response?.data
          ? JSON.stringify(error.response.data)
          : error?.message || "Unknown error",
      });
    } finally {
      setSubmittingSlipId(null);
    }
  };

  useEffect(() => {
    if (activeTab === "fees") void refreshManualPayments();
  }, [activeTab, refreshManualPayments, user.id]);

  useEffect(() => {
    if (activeTab !== "facilities") return;

    let mounted = true;
    setLoadingStudentFacilities(true);
    Promise.all([
      CampusDatabase.getFacilities(),
      CampusDatabase.getFacilityBookings(),
    ])
      .then(([facilities, bookings]) => {
        if (!mounted) return;
        setStudentFacilities(Array.isArray(facilities) ? facilities : []);
        setStudentFacilityBookings(Array.isArray(bookings) ? bookings : []);
      })
      .catch((error) => {
        if (!mounted) return;
        console.warn("[student facilities] Failed to load real facility data:", error);
        setStudentFacilities([]);
        setStudentFacilityBookings([]);
      })
      .finally(() => {
        if (mounted) setLoadingStudentFacilities(false);
      });

    return () => {
      mounted = false;
    };
  }, [activeTab]);

  const handleManualPaymentSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const amount = Number(manualPaymentAmount);
    if (!manualFeeType || !Number.isFinite(amount) || amount <= 0 || !manualPaymentReceipt) {
      toast.error("Enter a fee type and positive amount, and attach a receipt.");
      return;
    }

    setSubmittingManualPayment(true);
    try {
      const created = await CampusDatabase.submitManualPayment({
        feeType: manualFeeType,
        amount: manualPaymentAmount,
        transactionReference: manualTransactionReference.trim(),
        receipt: manualPaymentReceipt,
      });
      setManualPayments((previous) => [created, ...previous]);
      setManualFeeType("");
      setManualPaymentAmount("");
      setManualTransactionReference("");
      setManualPaymentReceipt(null);
      if (manualPaymentReceiptInputRef.current) {
        manualPaymentReceiptInputRef.current.value = "";
      }
      toast.success("Payment submitted", {
        description: "Your receipt and payment details were submitted for review.",
      });
    } catch (error: any) {
      const detail = error?.response?.data
        ? JSON.stringify(error.response.data)
        : error?.message || "Unknown error";
      toast.error("Payment submission failed", { description: detail });
    } finally {
      setSubmittingManualPayment(false);
    }
  };

  useEffect(() => {
    if (!currentExam) {
      examEndAtRef.current = null;
      return;
    }

    if (examEndAtRef.current === null) {
      examEndAtRef.current = Date.now() + currentExam.durationMinutes * 60 * 1000;
    }

    const tick = () => {
      if (isExamSubmittingRef.current) return;
      const endAt = examEndAtRef.current;
      if (!endAt) return;

      const remainingMs = endAt - Date.now();
      const remainingSec = Math.max(0, Math.floor(remainingMs / 1000));
      setExamTimeRemaining(remainingSec);

      if (remainingMs <= 0 && !isExamSubmittingRef.current) {
        isExamSubmittingRef.current = true;
        if (examTimerRef.current) {
          clearInterval(examTimerRef.current);
          examTimerRef.current = null;
        }
        toast.warning("Time's up!", {
          description: "Your answers are being submitted automatically.",
          duration: 6000,
        });
        completeExamSubmission();
      }
    };

    tick();
    examTimerRef.current = setInterval(tick, 250);

    return () => {
      if (examTimerRef.current) {
        clearInterval(examTimerRef.current);
        examTimerRef.current = null;
      }
    };
  }, [currentExam]);
  // ── Autosave exam answers (localStorage + server, debounced) ──
  useEffect(() => {
    if (!currentExam || !currentAttemptId) return;
    if (isExamSubmittingRef.current) return;

    const serialized = JSON.stringify(examAnswers);
    // Nothing changed since the last save — skip
    if (serialized === lastSavedAnswersRef.current) return;

    // Clear any pending timers
    if (localSaveTimerRef.current) clearTimeout(localSaveTimerRef.current);
    if (serverSaveTimerRef.current) clearTimeout(serverSaveTimerRef.current);

    // Save to localStorage after 500ms of inactivity
    localSaveTimerRef.current = setTimeout(() => {
      try {
        localStorage.setItem(
          `exam_draft_${currentAttemptId}`,
          JSON.stringify({ answers: examAnswers, savedAt: Date.now() })
        );
        lastSavedAnswersRef.current = serialized;
      } catch (err) {
        console.warn("[autosave] localStorage failed:", err);
      }
    }, 500);

    // Save to server after 3s of inactivity
    serverSaveTimerRef.current = setTimeout(async () => {
      try {
        await CampusDatabase.updateExamAttempt(String(currentAttemptId), {
          answers: examAnswers,
        });
      } catch (err) {
        console.warn("[autosave] server save failed:", err);
      }
    }, 3000);

    return () => {
      if (localSaveTimerRef.current) clearTimeout(localSaveTimerRef.current);
      if (serverSaveTimerRef.current) clearTimeout(serverSaveTimerRef.current);
    };
  }, [examAnswers, currentExam, currentAttemptId]);
  const isAlreadyRegistered = (courseId: string) =>
    grades.some((g) => isMe(g.studentId) && String(g.courseId) === String(courseId));

  const checkPrerequisites = (course: Course): { ok: boolean; missing: string[] } => {
    if (!course.prerequisites || course.prerequisites.length === 0) {
      return { ok: true, missing: [] };
    }
    const missing: string[] = [];
    course.prerequisites.forEach((p) => {
      const prereqCode = p.split(" ")[0];
      const passed = grades.some(
        (g) => isMe(g.studentId) && g.courseCode === prereqCode && g.totalGrade >= 50
      );
      if (!passed) missing.push(p);
    });
    return { ok: missing.length === 0, missing };
  };

  const handleEnroll = async (course: Course, force = false) => {
    if (isAlreadyRegistered(course.id)) {
      toast.info("Already registered", {
        description: `You're already enrolled in ${course.courseCode}.`,
      });
      return;
    }
    if (!force) {
      const prereqCheck = checkPrerequisites(course);
      if (!prereqCheck.ok) {
        showConfirm({
          title: "Missing prerequisite",
          description: `You have not completed: ${prereqCheck.missing.join(", ")}. Override and enroll anyway?`,
          confirmLabel: "Override & Enroll",
          variant: "warning",
          onConfirm: () => {
            closeConfirm();
            handleEnroll(course, true);
          },
        });
        return;
      }

      if (user.outstandingFees && user.outstandingFees > 0) {
        toast.error("Enrollment blocked", {
          description: `Outstanding balance of ${user.outstandingFees.toLocaleString()} ETB. Please clear your fees first.`,
        });
        return;
      }

      if (course.enrolledStudentsCount >= course.capacity) {
        toast.warning("Course is full", {
          description: `${course.courseCode} has reached capacity. You've been added to the waitlist.`,
        });
        return;
      }
    }

    try {
      const updated: any = await CampusDatabase.updateCourse(course.id, {
        enrolled_students_count: course.enrolledStudentsCount + 1,
      });
      const normalized: Course = {
        ...course,
        enrolledStudentsCount:
          updated?.enrolled_students_count ?? updated?.enrolledStudentsCount ?? course.enrolledStudentsCount + 1,
      };
      setCourses((prev) => prev.map((c) => (c.id === course.id ? normalized : c)));

      const createdGrade: any = await CampusDatabase.addGrade({
        student: Number(String(user.id).replace(/^U_/, "")),
        student_name: user.fullName,
        course: Number(String(course.id)),
        course_title: course.courseTitle,
        course_code: course.courseCode,
        credit_hours: course.creditHours,
        continuous_assessment_score: 0,
        mid_exam_score: 0,
        final_exam_score: 0,
        total_grade: 0,
        semester: course.semester,
        status: "CALCULATED",
      });

      const newGrade: Grade = {
        id: String(createdGrade?.id ?? "G_" + Date.now()),
        studentId: user.id,
        studentName: user.fullName,
        courseId: course.id,
        courseTitle: course.courseTitle,
        courseCode: course.courseCode,
        creditHours: course.creditHours,
        continuousAssessmentScore: 0,
        midExamScore: 0,
        finalExamScore: 0,
        totalGrade: 0,
        letterGrade: "-",
        gradePoint: 0,
        semester: course.semester,
        status: "CALCULATED",
      };
      setGrades((prev) => [...prev, newGrade]);
      await CampusDatabase.addAuditLog(
        user.id, user.fullName, "STUDENT", "Enroll Course", "Course", course.id,
        `Student registered for course: ${course.courseCode} - ${course.courseTitle}${force ? " (dev override)" : ""}`
      );

      toast.success("Registered!", {
        description: `You're now enrolled in ${course.courseCode} — ${course.courseTitle}.`,
      });
    } catch (err: any) {
      console.error(err);
      toast.error("Enrollment failed", {
        description: err?.message || "Unknown error. Please try again.",
      });
    }
  };

  const handleDragOver = (e: DragEvent, assignmentId: string) => {
    e.preventDefault();
    setDraggingAssignmentId(assignmentId);
  };

  const handleDragLeave = () => setDraggingAssignmentId(null);

  const handleDrop = (e: DragEvent, assignmentId: string) => {
    e.preventDefault();
    setDraggingAssignmentId(null);
    const files = e.dataTransfer.files;
    if (files && files.length > 0) {
      setUploadedFiles((prev) => ({ ...prev, [assignmentId]: files[0].name }));
      triggerAssignmentSubmit(assignmentId, files[0]);
    }
  };
  const handleFileSelect = (e: ChangeEvent<HTMLInputElement>, assignmentId: string) => {
    const files = e.target.files;
    if (files && files.length > 0) {
      setUploadedFiles((prev) => ({ ...prev, [assignmentId]: files[0].name }));
            triggerAssignmentSubmit(assignmentId, files[0]);
    }
  };

  const validateAssignmentFile = (file: File): string | null => {
    const MAX_SIZE = 25 * 1024 * 1024;
    if (file.size > MAX_SIZE) {
      return `File too large (${(file.size / (1024 * 1024)).toFixed(1)} MB). Max is 25 MB.`;
    }
    const allowed = [
      "application/pdf",
      "application/msword",
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      "application/zip",
      "application/x-zip-compressed",
      "image/png",
      "image/jpeg",
      "text/plain",
    ];
    const okByName = /\.(pdf|doc|docx|zip|png|jpe?g|txt)$/i.test(file.name);
    if (!allowed.includes(file.type) && !okByName) {
      return `Unsupported file type: ${file.type || "unknown"}. Allowed: PDF, DOC, DOCX, ZIP, PNG, JPG, TXT.`;
    }
    return null;
  };

  const triggerAssignmentSubmit = async (assignmentId: string, file: File) => {
    const validationError = validateAssignmentFile(file);
    if (validationError) {
      toast.error("Cannot upload file", { description: validationError });
      return;
    }
    if (uploadAbortRefs.current[assignmentId]) {
      uploadAbortRefs.current[assignmentId].abort();
    }
    const controller = new AbortController();
    uploadAbortRefs.current[assignmentId] = controller;
    setUploadProgress((prev) => ({ ...prev, [assignmentId]: 0 }));

    try {
      const matchedAssignment = assignments.find(
        (a) => String(a.id) === String(assignmentId)
      );

      const formData = new FormData();
      formData.append("assignment", String(parseInt(String(assignmentId).replace(/\D/g, "")) || assignmentId));
      formData.append("assignment_title", matchedAssignment?.title || "Assignment");
      formData.append("course", String(matchedAssignment?.courseId || "").trim());
      formData.append("status", "PENDING");
      formData.append("file", file);

      const created = await CampusDatabase.uploadSubmission(formData, (pct) => {
        setUploadProgress((prev) => ({ ...prev, [assignmentId]: pct }));
      }, controller.signal);

      const normalized: Submission = {
        id: String(created?.id ?? "SUB_" + Date.now()),
        assignmentId,
        assignmentTitle: matchedAssignment?.title || "Assignment",
        courseId: matchedAssignment?.courseId || "",
        studentId: user.id,
        studentName: user.fullName,
        submittedAt: new Date().toISOString(),
        fileName: file.name,
        status: "PENDING",
      };
      setSubmissions((prev) => [normalized, ...prev]);
      setUploadProgress((prev) => ({ ...prev, [assignmentId]: 100 }));
      await CampusDatabase.addAuditLog(
        user.id, user.fullName, "STUDENT", "Submit Assignment", "Submission", normalized.id,
        `Submitted assignment file: ${file.name} (${(file.size / 1024).toFixed(1)} KB)`
      );
      toast.success("Assignment submitted", {
        description: `${file.name} (${(file.size / 1024).toFixed(1)} KB) uploaded successfully.`,
      });
      setTimeout(() => {
        setUploadProgress((prev) => {
          const copy = { ...prev };
          delete copy[assignmentId];
          return copy;
        });
        delete uploadAbortRefs.current[assignmentId];
      }, 1500);
    } catch (err: any) {
      console.error("[upload] failed:", err);
      const detail = err?.response?.data
        ? JSON.stringify(err.response.data)
        : err?.message || "Unknown error";
      toast.error("Upload failed", { description: detail });
      setUploadProgress((prev) => {
        const copy = { ...prev };
        delete copy[assignmentId];
        return copy;
      });
      delete uploadAbortRefs.current[assignmentId];
    }
  };
  const startExam = async (exam: Exam) => {
    if (!exam) {
      toast.error("No exam selected", {
        description: "Please select an exam to start.",
      });
      return;
    }

    try {
      const API = import.meta.env.VITE_API_URL || "https://unifed-smart-campus.onrender.com/api";
      const token = localStorage.getItem("access_token");

      if (!token) {
       throw new Error("No access_token in localStorage — please log out and log in again.");
      }

      // 1. Request verification token
      const tokenRes = await fetch(`${API}/face-verification/request_token/`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ exam_id: exam.id }),
      });

      if (!tokenRes.ok) {
        const errText = await tokenRes.text();
        throw new Error(`Token request failed (${tokenRes.status}): ${errText}`);
      }

      await tokenRes.json();

      // 2. Create exam attempt
      const createdAttempt: any = await CampusDatabase.createExamAttempt({
        exam: exam.id,
        student: user.id,
        student_name: user.fullName,
        answers: {},
        status: "IN_PROGRESS",
      });

      if (!createdAttempt || createdAttempt.id == null) {
        throw new Error(
          "Attempt creation returned no id. Server said: " + JSON.stringify(createdAttempt)
        );
      }

      // 3. Open exam
      examEndAtRef.current = Date.now() + exam.durationMinutes * 60 * 1000;
      setCurrentAttemptId(Number(createdAttempt.id));
      setCurrentExam(exam);
      setExamAnswers({});
      setExamTimeRemaining(exam.durationMinutes * 60);
      lastSavedAnswersRef.current = "{}"; // reset autosave baseline
      setExamCurrentIndex(0);
      isExamSubmittingRef.current = false;

      // ── Restore any locally saved draft for this attempt ──
      try {
        const draftRaw = localStorage.getItem(
          `exam_draft_${createdAttempt.id}`
        );
        if (draftRaw) {
          const draft = JSON.parse(draftRaw);
          if (draft?.answers && Object.keys(draft.answers).length > 0) {
            setExamAnswers(draft.answers);
            lastSavedAnswersRef.current = JSON.stringify(draft.answers);
            toast.info("Restored your previous answers", {
              description: `Resumed from ${new Date(
                draft.savedAt
              ).toLocaleTimeString()}`,
            });
          }
        }
      } catch (err) {
        console.warn("[autosave] draft restore failed:", err);
      }

      await CampusDatabase.addAuditLog(
        user.id, user.fullName, "STUDENT", "Start Exam", "Exam", exam.id,
        `Started online exam: ${exam.examTitle}`
      );
    } catch (err: any) {
      console.error("START EXAM FAILED:", err);
      const detail =
        err?.response?.data?.detail ||
        err?.response?.data?.error ||
        (err?.response?.data && typeof err.response.data === "object"
          ? JSON.stringify(err.response.data)
          : null) ||
        err?.message ||
        String(err);

      toast.error("Failed to start exam", { description: detail, duration: 8000 });
    }
  };

  const handleSelectAnswer = (questionIndex: number, answer: string) => {
    setExamAnswers((prev) => ({ ...prev, [questionIndex]: answer }));
  };

  const submitExamManual = () => {
    if (!currentExam) return;
    const total = currentExam.questions.length;
    const answered = Object.keys(examAnswers).length;
    const unanswered = total - answered;

    showConfirm({
      title: "Submit exam answers?",
      description:
        unanswered > 0
          ? `You have ${unanswered} unanswered question${unanswered !== 1 ? "s" : ""}. This cannot be undone.`
          : "All questions answered. Submit your exam now?",
      confirmLabel: "Submit Exam",
      variant: unanswered > 0 ? "danger" : "primary",
      onConfirm: () => {
        closeConfirm();
        isExamSubmittingRef.current = true;
        completeExamSubmission();
      },
    });
  };

  const completeExamSubmission = async () => {
    if (!currentExam || !currentAttemptId) return;
    if (examTimerRef.current) {
      clearInterval(examTimerRef.current);
      examTimerRef.current = null;
    }
    examEndAtRef.current = null;

    let calculatedScore = 0;
    currentExam.questions.forEach((q, idx) => {
      const studentAns = examAnswers[idx];
      if (studentAns && studentAns === q.correctAnswer) {
        calculatedScore += q.marks;
      }
    });

    try {
      const updated: any = await CampusDatabase.updateExamAttempt(String(currentAttemptId), {
        answers: examAnswers,
        score: calculatedScore,
        status: "SUBMITTED",
        submitted_at: new Date().toISOString(),
        exam: currentExam.id,
        student: user.id,
        student_name: user.fullName,
        exam_title: currentExam.examTitle,
      });

      const normalizedAttempt: ExamAttempt = {
        id: String(updated?.id ?? currentAttemptId),
        examId: currentExam.id,
        examTitle: currentExam.examTitle,
        studentId: user.id,
        studentName: user.fullName,
        answers: examAnswers,
        score: calculatedScore,
        status: "SUBMITTED",
        startedAt: updated.started_at || new Date().toISOString(),
        submittedAt: updated.submitted_at || new Date().toISOString(),
      };

      setExamAttempts((prev) => [...prev, normalizedAttempt]);

      const allGrades = await CampusDatabase.getGrades();
      const gradeList = Array.isArray(allGrades) ? allGrades : [];
      const existingGrade = gradeList.find(
        (g) => isMe(g.studentId) && String(g.courseId) === String(currentExam.courseId)
      );

      if (existingGrade) {
        const updatedGrade: any = await CampusDatabase.updateGrade(existingGrade.id, {
          mid_exam_score: calculatedScore,
        });
        const normalizedGrade: Grade = {
          ...existingGrade,
          midExamScore: updatedGrade?.mid_exam_score ?? calculatedScore,
          totalGrade:
            updatedGrade?.total_grade ??
            (existingGrade.continuousAssessmentScore +
              calculatedScore +
              existingGrade.finalExamScore),
        };
        setGrades((prev) => prev.map((g) => (g.id === normalizedGrade.id ? normalizedGrade : g)));
      }

      await CampusDatabase.addAuditLog(
        user.id, user.fullName, "STUDENT", "Submit Exam", "ExamAttempt", normalizedAttempt.id,
        `Submitted attempt for ${currentExam.examTitle}. Scored ${calculatedScore}/${currentExam.totalMarks}`
      );

      // Clear the autosave draft on successful submit
      try {
        localStorage.removeItem(`exam_draft_${currentAttemptId}`);
      } catch (err) {
        console.warn("[autosave] draft cleanup failed:", err);
      }
      lastSavedAnswersRef.current = "";
      if (localSaveTimerRef.current) {
        clearTimeout(localSaveTimerRef.current);
        localSaveTimerRef.current = null;
      }
      if (serverSaveTimerRef.current) {
        clearTimeout(serverSaveTimerRef.current);
        serverSaveTimerRef.current = null;
      }

      setViewingAttempt(normalizedAttempt);
      setCurrentExam(null);
      setCurrentAttemptId(null);
    } catch (err: any) {
      console.error(err);
      const detail = err?.response?.data
        ? JSON.stringify(err.response.data, null, 2)
        : err?.message || "Unknown error";
      toast.error("Exam submission failed", { description: detail, duration: 8000 });
    }
  };
  const submitInstructorEvaluation = async () => {
    if (!evaluatorInstructorId) {
      toast.warning("Select an instructor", {
        description: "Please choose an instructor to evaluate.",
      });
      return;
    }
    if (!evaluationCourseId) {
      toast.warning("Select a course", {
        description: "Please choose a course for this evaluation.",
      });
      return;
    }
    if (!evaluationFeedback.trim()) {
      toast.warning("Write your feedback", {
        description: "Your comments are required before submitting.",
      });
      return;
    }
    const instructor = instructors.find((i) => i.id === evaluatorInstructorId);
    const course = courses.find((c) => String(c.id) === String(evaluationCourseId));

    try {
      await CampusDatabase.addEvaluation({
        studentId: user.id,
        studentName: user.fullName,
        instructorId: evaluatorInstructorId,
        instructorName: instructor?.fullName || "Unknown",
        courseId: evaluationCourseId,
        courseCode: course?.courseCode || "",
        clarity: evaluationRating,
        punctuality: evaluationRating,
        helpfulness: evaluationRating,
        assessmentFairness: evaluationRating,
        overallRating: evaluationRating,
        comments: evaluationFeedback,
        semester: course?.semester || "1",
      });

      await CampusDatabase.addAuditLog(
        user.id, user.fullName, "STUDENT", "Submit Evaluation", "InstructorEvaluation", evaluatorInstructorId,
       `Submitted evaluation for ${instructor?.fullName || "instructor"} — ${evaluationRating}/5`
      );

      toast.success("Evaluation submitted", {
        description: `Thank you for evaluating ${instructor?.fullName || "your instructor"}. Rating: ${evaluationRating}/5 (anonymous).`,
      });
      setEvaluatorInstructorId(null);
      setEvaluationCourseId("");
      setEvaluationFeedback("");
      setEvaluationRating(5);
    } catch (err: any) {
      console.error(err);
      const detail = err?.response?.data
        ? JSON.stringify(err.response.data)
        : err?.message || "Unknown error";
      toast.error("Evaluation failed", { description: detail });
    }
  };
  const handleDownloadTranscript = async () => {
    try {
      const API = import.meta.env.VITE_API_URL || "https://unifed-smart-campus.onrender.com/api";
      const token = localStorage.getItem("access_token");
      if (!token) {
        toast.error("Not signed in", { description: "Please log in again." });
        return;
      }

      const res = await fetch(`${API}/transcripts/download/`, {
        method: "GET",
        headers: { Authorization: `Bearer ${token}` },
      });

      if (res.status === 403) {
        toast.error("Transcript locked", {
          description: "Clear your outstanding fees first (BR-05).",
        });
        return;
      }
      if (res.status === 404) {
        toast.warning("No transcript yet", {
          description: "No approved grades on record. Contact your registrar.",
        });
        return;
      }
      if (!res.ok) {
        const text = await res.text();
        toast.error("Download failed", { description: text || "Unknown error" });
        return;
      }

      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
    a.download = `transcript-${(user as any).student_id || user.studentId || user.id}.pdf`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);

      await CampusDatabase.addAuditLog(
        user.id, user.fullName, "STUDENT", "Download Transcript",
        "Transcript", transcripts[0]?.id || "", "Downloaded official transcript PDF."
      );

      toast.success("Transcript downloaded", {
        description: "Your official academic transcript PDF is ready.",
      });
    } catch (err: any) {
      console.error("[transcript] download failed:", err);
      toast.error("Download failed", {
        description: err?.message || "Unknown error.",
      });
    }
  };

  const getMyGrades = () =>
    grades.filter(
      (g) =>
        isMe(g.studentId) &&
        (g.status === "SUBMITTED" || g.status === "APPROVED")
    );

  const hasSubmitted = (assignmentId: string) =>
    submissions.some((s) => String(s.assignmentId) === String(assignmentId) && isMe(s.studentId));

  const getCourseProgress = (courseId: string) => {
    const courseAssignments = assignments.filter((a) => a.courseId === courseId);
    if (courseAssignments.length === 0) return 100;
    const submittedCount = courseAssignments.filter((a) => hasSubmitted(a.id)).length;
    return Math.round((submittedCount / courseAssignments.length) * 100);
  };

  const handlePreviewMaterial = (material: CourseMaterial) => {
    if (!material.fileData) {
      toast.info("No preview available", {
        description: `"${material.title}" has no attached file. Contact your instructor.`,
      });
      return;
    }

    try {
      const newWindow = window.open();
      if (newWindow) {
        const fileData = material.fileData;
        let content = "";

        if (material.fileType === "Video") {
          content = `<video src="${fileData}" controls autoplay style="width: 100%; height: 100vh; object-fit: contain;"></video>`;
        } else if (fileData.startsWith("data:image")) {
          content = `<img src="${fileData}" alt="${material.title}" style="max-width: 100%; height: auto; margin: 20px auto; display: block; box-shadow: 0 4px 6px rgba(0,0,0,0.1);" />`;
        } else {
          content = `<iframe src="${fileData}" style="width: 100%; height: 100vh; border: none;"></iframe>`;
        }

        newWindow.document.write(`
          <html>
            <head>
              <title>${material.title} - Preview</title>
              <style>
                body { margin: 0; padding: 0; background-color: #f1f5f9; font-family: sans-serif; }
                .header { background: #1e293b; color: white; padding: 12px 20px; display: flex; justify-content: space-between; align-items: center; }
                .header h1 { margin: 0; font-size: 16px; }
                .header a { color: #fbbf24; text-decoration: none; font-weight: bold; font-size: 14px; }
              </style>
            </head>
            <body>
              <div class="header">
                <h1>${material.title}</h1>
                <a href="${fileData}" download="${material.fileName || 'download'}">Download Original</a>
              </div>
              ${content}
            </body>
          </html>
        `);
        newWindow.document.close();
      }
    } catch (err) {
      toast.error("Could not open preview", {
        description: "The file may be corrupted or too large.",
      });
      console.error("Preview error:", err);
    }
  };

  const handleRealDownload = async (material: CourseMaterial) => {
    const materialId = material.id;
    setDownloadProgress((prev) => ({ ...prev, [materialId]: 0 }));

    try {
      if (material.fileData && material.fileData.startsWith("data:")) {
        let progress = 0;
        const timer = setInterval(() => {
          progress += 20;
          setDownloadProgress((prev) => ({ ...prev, [materialId]: Math.min(progress, 100) }));
          if (progress >= 100) clearInterval(timer);
        }, 80);

        await new Promise((r) => setTimeout(r, 500));

        const a = document.createElement("a");
        a.href = material.fileData;
        a.download = material.fileName || material.title;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
      } else if (material.fileData) {
        const response = await fetch(material.fileData);
        const contentLength = response.headers.get("content-length");
        const total = contentLength ? parseInt(contentLength, 10) : 0;

        if (!response.body || !response.ok) {
          throw new Error("No file data available");
        }

        const reader = response.body.getReader();
        const chunks: Uint8Array[] = [];
        let received = 0;

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          chunks.push(value);
          received += value.length;
          if (total > 0) {
            setDownloadProgress((prev) => ({
              ...prev,
              [materialId]: Math.round((received / total) * 100),
            }));
          }
        }

        const blob = new Blob(chunks as BlobPart[]);
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = material.fileName || material.title;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
      } else {
        toast.info("No file to download", {
          description: `"${material.title}" has no attached file. Contact your instructor.`,
        });
        setDownloadProgress((prev) => {
          const copy = { ...prev };
          delete copy[materialId];
          return copy;
        });
        return;
      }

      setDownloadProgress((prev) => ({ ...prev, [materialId]: 100 }));
      setTimeout(() => {
        setDownloadProgress((prev) => {
          const copy = { ...prev };
          delete copy[materialId];
          return copy;
        });
      }, 1500);
    } catch (err: any) {
      console.error("Download failed:", err);
      toast.error("Download failed", {
        description: err?.message || "Unknown error.",
      });
      setDownloadProgress((prev) => {
        const copy = { ...prev };
        delete copy[materialId];
        return copy;
      });
    }
  };

  const filteredCourses = courses.filter((c) =>
    courseSearch === "" ||
    c.courseCode?.toLowerCase().includes(courseSearch.toLowerCase()) ||
    c.courseTitle?.toLowerCase().includes(courseSearch.toLowerCase()) ||
    c.instructorName?.toLowerCase().includes(courseSearch.toLowerCase())
  );

  const filteredMaterials = materials.filter((m) =>
    materialSearch === "" ||
    m.title?.toLowerCase().includes(materialSearch.toLowerCase()) ||
    m.description?.toLowerCase().includes(materialSearch.toLowerCase()) ||
    m.fileType?.toLowerCase().includes(materialSearch.toLowerCase())
  );

  const filteredAssignments = assignments.filter((a) =>
    assignmentSearch === "" ||
    a.title?.toLowerCase().includes(assignmentSearch.toLowerCase()) ||
    a.description?.toLowerCase().includes(assignmentSearch.toLowerCase())
  );

  const catalogDepartments = ["ALL", ...Array.from(new Set(courses.map((c) => c.department).filter(Boolean)))];

  const catalogCourses = courses
    .filter((c) => catalogDept === "ALL" || c.department === catalogDept)
    .filter((c) =>
      catalogSearch === "" ||
      c.courseCode?.toLowerCase().includes(catalogSearch.toLowerCase()) ||
      c.courseTitle?.toLowerCase().includes(catalogSearch.toLowerCase()) ||
      c.instructorName?.toLowerCase().includes(catalogSearch.toLowerCase())
    )
    .sort((a, b) => {
      if (catalogSort === "code") return (a.courseCode || "").localeCompare(b.courseCode || "");
      if (catalogSort === "title") return (a.courseTitle || "").localeCompare(b.courseTitle || "");
      if (catalogSort === "credits") return (b.creditHours || 0) - (a.creditHours || 0);
      if (catalogSort === "enrollment")
        return (b.enrolledStudentsCount / b.capacity) - (a.enrolledStudentsCount / a.capacity);
      return 0;
    });

  const totalCreditsRequired = 180;
  const creditsEarned = getMyGrades()
    .filter((g) => g.totalGrade >= 50)
    .reduce((sum, g) => sum + (g.creditHours || 0), 0);
  const degreeProgressPercent = Math.min(100, Math.round((creditsEarned / totalCreditsRequired) * 100));

  const SkeletonBox = ({ className = "" }: { className?: string }) => (
    <div className={`bg-slate-200 rounded animate-pulse ${className}`} />
  );

  const formatTime = (seconds: number) => {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins}:${secs < 10 ? "0" : ""}${secs}`;
  };

  const getDueStatus = (dueDate: string) => {
    const now = new Date();
    const due = new Date(dueDate);
    const diffMs = due.getTime() - now.getTime();
    const diffDays = Math.ceil(diffMs / (1000 * 60 * 60 * 24));

    if (diffDays < 0) {
      const overdue = Math.abs(diffDays);
      return {
        label: `Overdue by ${overdue} day${overdue !== 1 ? "s" : ""}`,
        className: "bg-red-50 text-red-700 border-red-200",
      };
    }
    if (diffDays === 0) {
      return { label: "Due today", className: "bg-red-50 text-red-700 border-red-200" };
    }
    if (diffDays === 1) {
      return { label: "Due tomorrow", className: "bg-amber-50 text-amber-700 border-amber-200" };
    }
    if (diffDays <= 7) {
      return { label: `Due in ${diffDays} days`, className: "bg-amber-50 text-amber-700 border-amber-200" };
    }
    return { label: `Due in ${diffDays} days`, className: "bg-emerald-50 text-emerald-700 border-emerald-200" };
  };

  const visibleLibraryResources = libraryResources
    .filter((r) => r.accessLevel !== "FACULTY_ONLY")
    .filter((r) => libraryType === "ALL" || r.resourceType === libraryType)
    .filter(
      (r) =>
        librarySearch === "" ||
        r.title.toLowerCase().includes(librarySearch.toLowerCase()) ||
        r.author.toLowerCase().includes(librarySearch.toLowerCase()) ||
        (r.isbn && r.isbn.includes(librarySearch))
    );

  const getLibraryFileExtension = (resource: LibraryResource) =>
    String((resource as LibraryResource & { extension?: string }).extension ?? resource.fileUrl ?? "")
      .split("?")[0].split(".").pop()?.toUpperCase() ?? "";

  const canDeleteLibraryResource = (resource: LibraryResource) =>
    user.role === "ADMIN" ||
    user.role === "LIBRARY_STAFF" ||
    String(resource.uploadedBy ?? "").trim().toLowerCase() === user.fullName.trim().toLowerCase();

  const getLibraryPrimaryAction = (resource: LibraryResource) => {
    if (resource.resourceType === "VIDEO") return "Watch";
    if (String(resource.resourceType) === "AUDIO") return "Listen";
    if (getLibraryFileExtension(resource) === "PDF") return "Study";
    return "Open";
  };

  const stopLibraryMedia = () => {
    document.querySelectorAll<HTMLMediaElement>("[data-library-media]").forEach((media) => media.pause());
  };

  const openLibraryReader = (resource: LibraryResource) => {
    stopLibraryMedia();
    setOpenReaderResource(resource);
  };

  const closeLibraryReader = () => {
    stopLibraryMedia();
    setOpenReaderResource(null);
  };

  const handleLibraryDownload = async (res: LibraryResource) => {
    setDownloadingLibraryResourceId(res.id);
    try {
      const nextCount = (res.downloadsCount ?? 0) + 1;
      await CampusDatabase.downloadLibraryResource(res.id);
      setLibraryResources((prev) =>
        prev.map((r) => (r.id === res.id ? { ...r, downloadsCount: nextCount } : r))
      );
      await CampusDatabase.addAuditLog(
        user.id,
        user.fullName,
        "STUDENT",
        "Download Library Resource",
        "LibraryResource",
        res.id,
        `Downloaded "${res.title}" by ${res.author}`
      );
      toast.success("Download started", {
        description: `"${res.title}"${res.fileSize ? ` · ${res.fileSize}` : ""}`,
      });
    } catch (err: any) {
      const detail = err?.response?.data
        ? JSON.stringify(err.response.data)
        : err?.message || "Unknown error";
      toast.error("Download failed", { description: detail });
    } finally {
      setDownloadingLibraryResourceId(null);
    }
  };

  const handleLibraryDelete = async (resource: LibraryResource) => {
    if (!canDeleteLibraryResource(resource)) return;
    setDeletingLibraryResourceId(resource.id);
    try {
      await CampusDatabase.deleteLibraryResource(resource.id);
      setLibraryResources((previous) => previous.filter((item) => item.id !== resource.id));
      setConfirmDeleteLibraryResourceId(null);
      toast.success("Resource deleted", { description: `"${resource.title}" was removed from the library.` });
    } catch (error: any) {
      const detail = error?.response?.data
        ? JSON.stringify(error.response.data)
        : error?.message || "Unknown error";
      toast.error("Delete failed", { description: detail });
    } finally {
      setDeletingLibraryResourceId(null);
    }
  };

  const navItems = [
    { id: "dashboard", label: "Academic Dashboard", shortLabel: "Dashboard", Icon: BookOpen },
    { id: "courses", label: "Browse & Register", shortLabel: "Courses", Icon: Calendar },
    { id: "materials", label: "Course Materials", shortLabel: "Materials", Icon: FileText },
    { id: "library", label: "Digital Library", shortLabel: "Library", Icon: BookOpen },
    { id: "zoom", label: "Zoom Classroom", shortLabel: "Zoom", Icon: Video, isZoom: true },
    { id: "exams", label: "Online Examinations", shortLabel: "Exams", Icon: Play },
    { id: "attendance", label: "Live Attendance", shortLabel: "Attendance", Icon: CheckCircle2 },
    { id: "grades", label: "Grades & Assessments", shortLabel: "Grades", Icon: CheckCircle2 },
    { id: "transcript", label: "Official Transcript", shortLabel: "Transcript", Icon: Award },
    { id: "fees", label: "Finance & Tuition", shortLabel: "Tuition", Icon: CreditCard, isFees: true },
  ] as const;

  const facilityInstructorOptions = Array.from(new Set(
    studentFacilityBookings
      .map((booking: any) => String(booking.requester_name ?? booking.requested_by_name ?? booking.bookedBy ?? "").trim())
      .filter(Boolean)
  )).sort();
  const facilityCourseOptions = Array.from(new Set(
    studentFacilityBookings
      .map((booking: any) => String(booking.department ?? booking.course ?? booking.purpose ?? "").trim())
      .filter(Boolean)
  )).sort();
  const getBookingRoomName = (booking: any): string => {
    const directName = String(
      booking.facility_name ??
      booking.facilityName ??
      ""
    ).trim();
    if (directName) return directName;

    const facilityId = String(
      booking.facility ??
      booking.facility_id ??
      ""
    ).trim();
    const matchedFacility = studentFacilities.find((facility: any) =>
      String(facility.id ?? "") === facilityId
      || String(facility.facility_code ?? "") === facilityId
    );
    if (!matchedFacility) return "Room name unavailable";

    return String(
      matchedFacility.name ??
      matchedFacility.facility_code ??
      ""
    ).trim() || "Room name unavailable";
  };

  const facilityRoomOptions = Array.from(new Set(
    studentFacilityBookings
      .map((booking: any) => getBookingRoomName(booking))
      .filter((room: string) => room && room !== "Room name unavailable")
  )).sort();
  const filteredStudentFacilityBookings = studentFacilityBookings.filter((booking: any) => {
    const status = String(booking.status ?? "").toUpperCase();
    if (["CANCELLED", "REJECTED"].includes(status)) return false;
    const instructor = String(booking.requester_name ?? booking.requested_by_name ?? booking.bookedBy ?? "").trim();
    const course = String(booking.department ?? booking.course ?? booking.purpose ?? "").trim();
    const room = getBookingRoomName(booking);
    const date = String(booking.date ?? "");

    return (facilityInstructorFilter === "ALL" || instructor === facilityInstructorFilter)
      && (facilityCourseFilter === "ALL" || course === facilityCourseFilter)
      && (facilityRoomFilter === "ALL" || room === facilityRoomFilter)
      && (!facilityDateFilter || date === facilityDateFilter);
  });

  // ===== CLINIC ENTRY ADDED to smartItems (auto-wires sidebar + drawer + mobile quick-nav) =====
  const smartItems = [
    { id: "copilot", label: "Smart AI Copilot", shortLabel: "AI Copilot", Icon: Sparkles, isCopilot: true },
    { id: "registration", label: "Registration Slip", shortLabel: "Registration", Icon: FileText },
    { id: "clearance", label: "Digital Clearance", shortLabel: "Clearance", Icon: ShieldCheck },
    { id: "facilities", label: "Smart Labs & Facilities", shortLabel: "Facilities", Icon: Cpu },
    { id: "alerts", label: "Campus Alerts", shortLabel: "Alerts", Icon: Radio },
  ] as const;
  const registrationBadge = registrationSlips.filter(
    (slip) => slip.status === "submitted_to_student"
  ).length;

  const clearancePortalSrc = user.studentId
    ? `${CLEARANCE_PORTAL_URL}?studentId=${encodeURIComponent(user.studentId)}`
    : CLEARANCE_PORTAL_URL;

  const openClearancePortal = () => {
    window.open(clearancePortalSrc, "_blank", "noopener,noreferrer");
  };

  const goToTab = (id: string) => {
    setActiveTab(id as any);
    setIsMobileNavOpen(false);
  };

  const evaluationCoursesToShow =
    courses.filter((c) => String(c.instructorId) === String(evaluatorInstructorId).replace(/\D/g, "")).length > 0
      ? courses.filter((c) => String(c.instructorId) === String(evaluatorInstructorId).replace(/\D/g, ""))
      : courses;

  const derivedNotifications = deriveNotifications({
    user,
    grades,
    assignments,
    exams,
    materials,
    announcements,
    courses,
  });

  const notificationsWithReadState = derivedNotifications.map((n) => ({
    ...n,
    read: readIds.has(n.id),
  }));

  const handleNotificationClick = (targetTab: string, id: string) => {
    const next = markRead(id);
    setReadIds(new Set(next));
    setActiveTab(targetTab as any);
  };

  const handleMarkAllRead = () => {
    const next = markAllRead(derivedNotifications.map((n) => n.id));
    setReadIds(new Set(next));
  };

  const pendingTasksCount = assignments.filter((a) => !hasSubmitted(a.id)).length;

  const now = new Date();
  const hours = now.getHours();
  const greeting =
    hours < 12 ? "Good morning" : hours < 17 ? "Good afternoon" : "Good evening";
  const firstName = (user.fullName || "").split(" ")[0] || "Student";
  const todayLabel = now.toLocaleDateString("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
  });

  const nextExam = exams
    .filter((e) => {
      const d = new Date(e.examDate).getTime();
      return d > now.getTime() && e.status !== "DRAFT";
    })
    .sort(
      (a, b) => new Date(a.examDate).getTime() - new Date(b.examDate).getTime()
    )[0];

  const daysToNextExam = nextExam
    ? Math.max(
        0,
        Math.ceil(
          (new Date(nextExam.examDate).getTime() - now.getTime()) /
            (1000 * 60 * 60 * 24)
        )
      )
    : null;

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col font-sans" id="student_dashboard_main">
      <UniversityTopBar
        user={user}
        onLogout={onLogout}
        portalTitle="Student Information System (SIS)"
       portalSubtitle="College of Informatics & Technology · Software Engineering"
        badgeText={user.studentId ? `STUDENT · ${user.studentId}` : "STUDENT"}
        badgeType="student"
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
                  <div className="w-9 h-9 rounded-xl bg-primary/20 border border-primary/40 flex items-center justify-center text-primary font-bold">
                    {user.fullName.charAt(0)}
                  </div>
                  <div className="min-w-0">
                    <h4 className="text-xs font-bold text-white truncate">{user.fullName}</h4>
                    <p className="text-[10px] font-mono text-amber-400 font-bold">{user.studentId || "STUDENT"}</p>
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
                {navItems.map(({ id, label, Icon, isFees }: any) => (
                  <button
                    key={id}
                    onClick={() => goToTab(id)}
                    className={`w-full flex items-center space-x-3 px-3.5 py-2.5 rounded-xl text-xs font-medium transition ${activeTab === id
                        ? "bg-primary text-white border border-amber-400/20 shadow-xs"
                        : "text-slate-400 hover:bg-slate-800/60 hover:text-slate-200"
                      }`}
                  >
                    <Icon className={`w-4 h-4 ${id === "zoom" ? "text-blue-400" : "text-amber-400"}`} />
                    <span>{label}</span>
                    {isFees && Number(user.outstandingFees ?? 0) > 0 && (
                      <span className="ml-auto rounded-full bg-red-500 px-1.5 py-0.5 text-[10px] font-bold text-white">!</span>
                    )}
                  </button>
                ))}

                <div className="pt-3 pb-1 px-2">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                    Smart Campus Hub
                  </span>
                </div>

                {smartItems.map(({ id, label, Icon }) => (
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

              <div className="p-3 border-t border-slate-800/80 bg-slate-950/60 text-xs font-mono text-slate-400">
                <div className="flex justify-between items-center text-[10px]">
                  <span className="text-slate-500">CGPA</span>
                  <span className="text-amber-400 font-bold">{user.cgpa?.toFixed(2)}</span>
                </div>
                <div className="flex justify-between items-center text-[10px] mt-1">
                  <span className="text-slate-500">STANDING</span>
                  <span className="text-emerald-400 font-bold">Good Standing</span>
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* MOBILE HORIZONTAL QUICK-NAV */}
      <div className="md:hidden sticky top-[48px] sm:top-[57px] z-30 bg-[#071526] border-b border-slate-800/90 px-2 py-1.5 overflow-x-auto flex items-center space-x-1.5 shadow-md shrink-0 scrollbar-none">
        {[...navItems, ...smartItems].map(({ id, shortLabel, Icon }) => (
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

      <div className="flex-1 flex min-w-0" id="student_workspace_inner">
        {/* DESKTOP SIDEBAR */}
        <aside className="hidden md:flex md:w-64 bg-[#071526] text-slate-300 flex-col border-r border-slate-800/80 shrink-0">
          <nav className="p-3.5 flex-1 space-y-1">
            {navItems.map(({ id, label, Icon, isZoom, isFees }: any) => (
              <button
                key={id}
                onClick={() => setActiveTab(id)}
                className={`w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl text-xs sm:text-sm font-medium transition ${activeTab === id
                    ? "bg-primary text-white border border-amber-400/20 shadow-xs"
                    : "text-slate-400 hover:bg-slate-800/60 hover:text-slate-200"
                  }`}
              >
                <div className="flex items-center space-x-3">
                  <Icon className={`w-4 h-4 ${isZoom ? "text-blue-400" : "text-amber-400"}`} />
                  <span>{label}</span>
                </div>
                {isZoom && (
                  <span className="inline-flex items-center space-x-1 px-1.5 py-0.5 rounded-full bg-emerald-500/20 text-emerald-400 text-[10px] font-bold border border-emerald-400/30">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                    <span>LIVE</span>
                  </span>
                )}
                {isFees && Number(user.outstandingFees ?? 0) > 0 && (
                  <span className="bg-red-500 text-white text-[10px] font-mono font-bold px-1.5 py-0.5 rounded-full">!</span>
                )}
              </button>
            ))}

            <div className="pt-3 pb-1 px-2">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                Smart Campus Hub
              </span>
            </div>

            {smartItems.map(({ id, label, Icon, isCopilot }: any) => (
              <button
                key={id}
                onClick={() => setActiveTab(id)}
                className={`w-full flex items-center space-x-3 px-3.5 py-2.5 rounded-xl text-xs sm:text-sm font-medium transition ${
                  activeTab === id
                    ? isCopilot
                      ? "bg-gradient-to-r from-cyan-700 to-blue-700 text-white border border-cyan-400/30 shadow-xs"
                      : "bg-primary text-white border border-amber-400/20 shadow-xs"
                    : "text-slate-400 hover:bg-slate-800/60 hover:text-slate-200"
                  }`}
              >
                <Icon className={`w-4 h-4 ${isCopilot ? "text-cyan-400" : "text-amber-400"}`} />
                <span>{label}</span>
                {id === "registration" && registrationBadge > 0 && (
                  <span className="ml-auto rounded-full bg-rose-500 px-1.5 py-0.5 text-[10px] font-bold text-white">{registrationBadge}</span>
                )}
                {isCopilot && (
                  <span className="ml-auto px-1.5 py-0.5 rounded text-[9px] font-bold bg-cyan-500/20 text-cyan-300">AI</span>
                )}
              </button>
            ))}
          </nav>

          <div className="p-3.5 border-t border-slate-800/80 bg-slate-950/60 space-y-2">
            <div className="flex justify-between items-center">
              <span className="text-[10px] font-mono uppercase tracking-wider text-slate-500 font-bold">
                Degree Progress
              </span>
              <span className="text-[10px] font-mono font-bold text-amber-400">
                {creditsEarned}/{totalCreditsRequired} CH
              </span>
            </div>
            <div className="w-full h-2 bg-slate-800 rounded-full overflow-hidden">
              <div
                className="h-full bg-gradient-to-r from-amber-400 to-amber-600 transition-all duration-500"
                style={{ width: `${degreeProgressPercent}%` }}
              />
            </div>
            <div className="flex justify-between items-center text-[10px] font-mono">
              <span className="text-slate-500">COMPLETED</span>
              <span className="text-amber-300 font-bold">{degreeProgressPercent}%</span>
            </div>
          </div>

          <div className="p-4 border-t border-slate-800/80 bg-slate-950/60 text-xs font-mono text-slate-400 space-y-1">
            <div className="flex justify-between items-center text-[10px]">
              <span className="text-slate-500">CURRICULUM</span>
              <span className="text-amber-400 font-bold">MoE Harm. v3</span>
            </div>
            <div className="flex justify-between items-center text-[10px]">
              <span className="text-slate-500">ACADEMIC STANDING</span>
              <span className="text-emerald-400 font-bold">Good Standing</span>
            </div>
            <div className="flex justify-between items-center text-[10px] pt-1 border-t border-slate-800/50">
              <span className="text-slate-500">CAMPUS NODE</span>
              <span className="text-slate-300">Tulu Awlia (Main)</span>
            </div>
          </div>
        </aside>

        <main
          className={`flex-1 min-w-0 ${
            activeTab === "clearance" ? "p-0 overflow-x-hidden" : "p-3.5 sm:p-6 md:p-8 overflow-y-auto"
          }`}
        >
          <AnimatePresence mode="wait">
            {activeTab === "dashboard" && (
              <motion.div
                key="student-dashboard-tab"
                initial={{ opacity: 0, y: 15 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -15 }}
                className="space-y-6"
              >
                {/* Hero Greeting Card */}
                <div className="relative rounded-2xl p-5 sm:p-7 bg-gradient-to-br from-blue-950 via-indigo-900 to-slate-900 text-white shadow-xl border border-blue-800/40 overflow-hidden">
                  <div className="absolute top-0 right-0 w-72 h-72 bg-amber-400/15 rounded-full blur-3xl pointer-events-none" />
                  <div className="absolute bottom-0 left-1/3 w-56 h-56 bg-blue-500/20 rounded-full blur-3xl pointer-events-none" />

                  <div className="relative z-10 flex flex-col sm:flex-row sm:items-end justify-between gap-4">
                    <div className="min-w-0">
                      <p className="text-[10px] sm:text-[11px] font-mono font-bold uppercase tracking-widest text-amber-400">
                        {todayLabel}
                      </p>
                      <h1 className="mt-1.5 text-2xl sm:text-3xl font-display font-bold leading-tight">
                       {greeting}, {firstName} <Hand className="inline-block w-6 h-6 ml-1 text-amber-400" />
                      </h1>
                      <p className="mt-1.5 text-xs sm:text-sm text-blue-200 max-w-xl">
                        {pendingTasksCount > 0
                          ? `You have ${pendingTasksCount} pending task${pendingTasksCount !== 1 ? "s" : ""}${
                              daysToNextExam !== null
                                ? ` and ${daysToNextExam} day${daysToNextExam !== 1 ? "s" : ""} until your next exam`
                                : ""
                            }.`
                          : daysToNextExam !== null
                          ? `All caught up! ${daysToNextExam} day${daysToNextExam !== 1 ? "s" : ""} until your next exam.`
                          : "You're all caught up. Keep up the good work."}
                      </p>
                    </div>

                    <div className="shrink-0 flex items-center gap-3 bg-white/10 backdrop-blur-md border border-white/15 rounded-xl px-4 py-3">
                      <div>
                        <p className="text-[9px] font-mono uppercase tracking-wider text-blue-200">CGPA</p>
                        <p className="text-xl font-display font-bold text-white leading-tight">
                          {user.cgpa?.toFixed(2) || "0.00"}
                        </p>
                      </div>
                      <div className="w-px h-9 bg-white/20" />
                      <div>
                        <p className="text-[9px] font-mono uppercase tracking-wider text-blue-200">Credits</p>
                        <p className="text-xl font-display font-bold text-amber-300 leading-tight">
                          {creditsEarned}
                        </p>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Summary Stats Row */}
                {loading ? (
                  <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
                    {[0, 1, 2, 3].map((i) => (
                      <div key={i} className="bg-white border border-slate-200 rounded-xl p-4 shadow-sm">
                        <div className="flex items-center justify-between mb-2">
                          <SkeletonBox className="w-9 h-9 rounded-lg" />
                          <SkeletonBox className="w-12 h-3" />
                        </div>
                        <SkeletonBox className="w-16 h-7 mb-1" />
                        <SkeletonBox className="w-20 h-3" />
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
                    <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-sm hover:shadow-md transition">
                      <div className="flex items-center justify-between mb-2">
                        <div className="w-9 h-9 rounded-lg bg-primary/10 border border-primary/20 flex items-center justify-center">
                          <BookOpen className="w-4 h-4 text-primary" />
                        </div>
                        <span className="text-[10px] font-mono text-slate-400 uppercase tracking-wider">Courses</span>
                      </div>
                      <p className="text-2xl font-display font-bold text-slate-900">{getMyGrades().length}</p>
                      <p className="text-[11px] text-slate-500 mt-0.5">Active enrollments</p>
                    </div>

                    <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-sm hover:shadow-md transition">
                      <div className="flex items-center justify-between mb-2">
                        <div className="w-9 h-9 rounded-lg bg-amber-50 border border-amber-200 flex items-center justify-center">
                          <Award className="w-4 h-4 text-amber-600" />
                        </div>
                        <span className="text-[10px] font-mono text-slate-400 uppercase tracking-wider">CGPA</span>
                      </div>
                      <p className="text-2xl font-display font-bold text-slate-900">
                        {user.cgpa?.toFixed(2) || "0.00"}
                      </p>
                      <p className="text-[11px] text-slate-500 mt-0.5">Out of 4.00</p>
                    </div>

                    <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-sm hover:shadow-md transition">
                      <div className="flex items-center justify-between mb-2">
                        <div
                          className={`w-9 h-9 rounded-lg border flex items-center justify-center ${
                            pendingTasksCount > 0 ? "bg-amber-50 border-amber-200" : "bg-emerald-50 border-emerald-200"
                          }`}
                        >
                          <FileText
                            className={`w-4 h-4 ${pendingTasksCount > 0 ? "text-amber-600" : "text-emerald-600"}`}
                          />
                        </div>
                        <span className="text-[10px] font-mono text-slate-400 uppercase tracking-wider">Tasks</span>
                      </div>
                      <p className="text-2xl font-display font-bold text-slate-900">{pendingTasksCount}</p>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                       {pendingTasksCount > 0 ? "Pending submissions" : "All caught up ✓"}
                      </p>
                    </div>

                    <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-sm hover:shadow-md transition">
                      <div className="flex items-center justify-between mb-2">
                        <div
                          className={`w-9 h-9 rounded-lg border flex items-center justify-center ${
                            (user.outstandingFees ?? 0) > 0
                              ? "bg-red-50 border-red-200"
                              : "bg-emerald-50 border-emerald-200"
                          }`}
                        >
                          <CreditCard
                            className={`w-4 h-4 ${
                              (user.outstandingFees ?? 0) > 0 ? "text-red-600" : "text-emerald-600"
                            }`}
                          />
                        </div>
                        <span className="text-[10px] font-mono text-slate-400 uppercase tracking-wider">Fees</span>
                      </div>
                      <p className="text-2xl font-display font-bold text-slate-900">
                        {(user.outstandingFees ?? 0) > 0 ? `${(user.outstandingFees ?? 0).toLocaleString()}` : "0"}
                      </p>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                       {(user.outstandingFees ?? 0) > 0 ? "ETB due now" : "Cleared ✓"}
                      </p>
                    </div>
                  </div>
                )}

                <div className="rounded-2xl p-4 bg-gradient-to-r from-blue-900 via-indigo-900 to-slate-900 text-white shadow-md border border-blue-800/40 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-center space-x-3">
                    <div className="p-2.5 rounded-xl bg-blue-500/20 text-blue-300 border border-blue-400/30">
                      <Video className="w-5 h-5 text-blue-400" />
                    </div>
                    <div>
                      <div className="flex items-center space-x-2">
                        <span className="text-xs font-bold font-mono text-emerald-400">
                          MAU LIVE DISTANCE LEARNING
                        </span>
                        <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                      </div>
                      <h3 className="text-sm font-bold text-white">
                        Interactive Zoom Classrooms & Recorded Archives
                      </h3>
                      <p className="text-xs text-blue-200">
                        Join real-time video lectures, raise hand for questions, and access past lecture recordings.
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveTab("zoom")}
                    className="flex items-center space-x-1.5 px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-xs font-semibold shadow-xs transition shrink-0"
                  >
                    <Video className="w-3.5 h-3.5" />
                    <span>Join Zoom Classroom</span>
                  </button>
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                  <div className="lg:col-span-2 space-y-6">
                    <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-6 shadow-sm">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
                        <h3 className="text-lg font-display font-bold text-slate-800 flex items-center space-x-2">
                          <BookOpen className="w-5 h-5 text-primary" />
                          <span>Registered Courses</span>
                        </h3>
                        <div className="relative w-full sm:w-64">
                          <Search className="absolute left-3 top-2.5 w-4 h-4 text-slate-400" />
                          <input
                            type="text"
                            placeholder="Search courses..."
                            value={courseSearch}
                            onChange={(e) => setCourseSearch(e.target.value)}
                            className="w-full border border-slate-200 rounded-lg pl-9 pr-3 py-2 text-xs focus:outline-none focus:border-primary"
                          />
                        </div>
                      </div>
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        {filteredCourses.map((c) => {
                          const progress = getCourseProgress(c.id);
                          return (
                            <div key={c.id} className="border border-slate-100 rounded-lg p-4 hover:shadow-md transition">
                              <div className="flex items-center justify-between">
                                <span className="text-xs font-mono font-bold text-primary bg-blue-50 px-2 py-0.5 rounded">
                                  {c.courseCode}
                                </span>
                                <span className={`text-[10px] font-mono font-bold px-2 py-0.5 rounded ${progress === 100 ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-700"
                                  }`}>
                                 {progress === 100 ? "✓ Complete" : `${progress}%`}
                                </span>
                              </div>
                              <h4 className="font-semibold text-slate-800 mt-2 line-clamp-1">{c.courseTitle}</h4>
                              <p className="text-xs text-slate-500 mt-1">Instructor: {c.instructorName}</p>
                              <p className="text-xs text-slate-400 mt-1">{c.creditHours} Credit Hours</p>

                              <div className="mt-3 space-y-1">
                                <div className="flex justify-between text-[10px] font-mono text-slate-400">
                                  <span>Course Progress</span>
                                  <span>{progress}%</span>
                                </div>
                                <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
                                  <div
                                    className={`h-full transition-all duration-500 ${progress === 100
                                        ? "bg-gradient-to-r from-emerald-400 to-emerald-600"
                                        : "bg-gradient-to-r from-blue-400 to-blue-600"
                                      }`}
                                    style={{ width: `${progress}%` }}
                                  />
                                </div>
                              </div>
                            </div>
                          );
                        })}
                        {filteredCourses.length === 0 && (
                          <div className="col-span-full text-center py-10">
                            <div className="w-14 h-14 mx-auto rounded-full bg-slate-100 flex items-center justify-center mb-3">
                              <BookOpen className="w-7 h-7 text-slate-400" />
                            </div>
                            <h4 className="font-semibold text-slate-700 text-sm">
                              {courses.length === 0 ? "No courses enrolled yet" : "No matches"}
                            </h4>
                            <p className="text-xs text-slate-500 mt-1">
                              {courses.length === 0
                                ? "Browse the course catalog to register for your first course."
                                : "Try a different search term."}
                            </p>
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-6 shadow-sm">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
                        <h3 className="text-lg font-display font-bold text-slate-800 flex items-center space-x-2">
                          <FileText className="w-5 h-5 text-primary" />
                          <span>Upcoming Assignments & File Upload</span>
                        </h3>
                        <div className="relative w-full sm:w-64">
                          <Search className="absolute left-3 top-2.5 w-4 h-4 text-slate-400" />
                          <input
                            type="text"
                            placeholder="Search assignments..."
                            value={assignmentSearch}
                            onChange={(e) => setAssignmentSearch(e.target.value)}
                            className="w-full border border-slate-200 rounded-lg pl-9 pr-3 py-2 text-xs focus:outline-none focus:border-primary"
                          />
                        </div>
                      </div>
                      <div className="space-y-4">
                        {filteredAssignments.map((as) => {
                          const isSubmitted = hasSubmitted(as.id);
                          return (
                            <div
                              key={as.id}
                              onDragOver={(e) => handleDragOver(e, as.id)}
                              onDragLeave={handleDragLeave}
                              onDrop={(e) => handleDrop(e, as.id)}
                              className={`border rounded-xl p-5 transition ${draggingAssignmentId === as.id
                                  ? "border-primary bg-blue-50/50"
                                  : isSubmitted
                                    ? "border-emerald-100 bg-emerald-50/10"
                                    : "border-slate-200 bg-white"
                                }`}
                            >
                              <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
                                <div>
                                  <h4 className="font-semibold text-slate-800 text-sm md:text-base">{as.title}</h4>
                                  <p className="text-xs text-slate-500 mt-1 line-clamp-2">{as.description}</p>
                                  {(() => {
                                    const status = getDueStatus(as.dueDate);
                                    return (
                                      <span
                                        className={`inline-block text-xs font-mono mt-2 px-2 py-0.5 rounded border ${status.className}`}
                                      >
                                        {status.label}
                                      </span>
                                    );
                                  })()}
                                </div>
                                <div className="w-full md:w-auto text-right flex flex-col items-end gap-2 flex-shrink-0">
                                  {isSubmitted ? (
                                    <div className="flex items-center space-x-1.5 text-success">
                                      <CheckCircle2 className="w-4 h-4" />
                                      <span className="text-xs font-bold font-mono">Submitted</span>
                                    </div>
                                                                ) : (
                                  <div className="w-full">
                                    {uploadProgress[as.id] !== undefined ? (
                                      <div className="border-2 border-solid border-primary bg-blue-50/50 rounded-lg p-3 text-center">
                                        <div className="flex items-center justify-center space-x-2 mb-2">
                                          <div className="w-4 h-4 border-2 border-primary border-t-transparent rounded-full animate-spin" />
                                          <span className="text-xs font-mono font-bold text-primary">
                                            Uploading… {uploadProgress[as.id]}%
                                          </span>
                                        </div>
                                        <div className="w-full h-1.5 bg-white rounded-full overflow-hidden border border-primary/20">
                                          <div
                                            className="h-full bg-primary transition-all duration-300"
                                            style={{ width: `${uploadProgress[as.id]}%` }}
                                          />
                                        </div>
                                        <button
                                          onClick={() => {
                                            const ctrl = uploadAbortRefs.current[as.id];
                                            if (ctrl) ctrl.abort();
                                          }}
                                          className="mt-2 text-[10px] font-semibold text-red-600 hover:underline"
                                        >
                                          Cancel upload
                                        </button>
                                      </div>
                                    ) : (
                                      <div className="border-2 border-dashed border-slate-200 rounded-lg p-3 text-center cursor-pointer hover:border-primary transition">
                                        <Upload className="w-4 h-4 text-slate-400 mx-auto mb-1" />
                                        <p className="text-[10px] text-slate-500">Drag file here or click to upload</p>
                                        <p className="text-[9px] text-slate-400 mt-0.5">PDF, DOCX, ZIP, PNG, JPG · max 25 MB</p>
                                        <input
                                          type="file"
                                          className="hidden"
                                          id={`file-${as.id}`}
                                          onChange={(e) => handleFileSelect(e, as.id)}
                                        />
                                        <button
                                          onClick={() => document.getElementById(`file-${as.id}`)?.click()}
                                          className="mt-2 text-xs font-semibold text-primary hover:underline"
                                        >
                                          Select File
                                        </button>
                                      </div>
                                    )}
                                  </div>
                                  )}
                                </div>
                              </div>
                            </div>
                          );
                        })}
                        {filteredAssignments.length === 0 && (
                          <div className="text-center py-12">
                            <div className="w-14 h-14 mx-auto rounded-full bg-slate-100 flex items-center justify-center mb-3">
                              <FileText className="w-7 h-7 text-slate-400" />
                            </div>
                            <h4 className="font-semibold text-slate-700 text-sm">
                              {assignments.length === 0 ? "No assignments yet" : "No matches"}
                            </h4>
                            <p className="text-xs text-slate-500 mt-1">
                              {assignments.length === 0
                                ? "Your instructors haven't posted any assignments. Check back soon."
                                : "Try a different search term."}
                            </p>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="space-y-6">
                    <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-6 shadow-sm">
                      <h3 className="text-lg font-display font-bold text-slate-800 mb-4 flex items-center space-x-2">
                        <AlertCircle className="w-5 h-5 text-primary" />
                        <span>Bulletin Board</span>
                      </h3>
                      <div className="space-y-4">
                        {announcements.filter((an) => an.courseTitle !== "Academic Calendar").map((an) => (
                          <div key={an.id} className="border-l-4 border-primary pl-4 py-2 space-y-1">
                            <span className="text-[10px] font-mono text-slate-400">
                            {new Date(an.postedAt).toLocaleDateString()} · {an.postedBy}
                            </span>
                            <h4 className="font-semibold text-slate-800 text-xs md:text-sm line-clamp-1">{an.title}</h4>
                            <p className="text-xs text-slate-500 line-clamp-2">{an.content}</p>
                          </div>
                        ))}
                        {calendarEvents.map((event) => (
                          <div key={`calendar-${event.id}`} className="border-l-4 border-amber-400 pl-4 py-2 space-y-1">
                            <span className="text-[10px] font-mono text-slate-400">
                              Academic calendar · Year {event.academicYear}, Semester {event.semester}
                            </span>
                            <h4 className="font-semibold text-slate-800 text-xs md:text-sm line-clamp-1">{event.title}</h4>
                            <p className="text-xs text-slate-500">
                              {event.eventType.replaceAll("_", " ")} · {new Date(`${event.startDate}T00:00:00`).toLocaleDateString()} – {new Date(`${event.endDate}T00:00:00`).toLocaleDateString()}
                            </p>
                          </div>
                        ))}
                      </div>
                    </div>
                    <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-6 shadow-sm">
                      <h3 className="text-lg font-display font-bold text-slate-800 mb-4 flex items-center space-x-2">
                        <Calendar className="w-5 h-5 text-primary" />
                        <span>My Course Schedule</span>
                      </h3>
                      {courseSchedules.length === 0 ? (
                        <p className="text-xs text-slate-500">No course meetings are scheduled for your enrolled courses.</p>
                      ) : (
                        <div className="space-y-3">
                          {courseSchedules.map((schedule) => (
                            <article key={schedule.id} className="rounded-lg border border-slate-100 bg-slate-50 p-3">
                              <div className="flex flex-wrap justify-between gap-2">
                                <h4 className="text-sm font-semibold text-slate-800">{schedule.courseCode} · {schedule.courseTitle}</h4>
                                <span className="text-xs font-mono text-primary">{schedule.dayOfWeek} {schedule.startTime.slice(0, 5)}–{schedule.endTime.slice(0, 5)}</span>
                              </div>
                              <p className="mt-1 text-xs text-slate-500">{schedule.room} · {schedule.instructorName} · Year {schedule.academicYear}, Semester {schedule.semester}</p>
                            </article>
                          ))}
                        </div>
                      )}
                    </div>

                    {user.outstandingFees && user.outstandingFees > 0 && (
                      <div className="bg-red-50 border border-red-200 rounded-xl p-4 sm:p-6 text-red-950 space-y-3">
                        <div className="flex items-center space-x-2 text-danger">
                          <AlertCircle className="w-5 h-5" />
                          <h4 className="font-display font-bold">Outstanding Fees Warning</h4>
                        </div>
                        <p className="text-xs">
                          You have an unpaid balance of <strong>{user.outstandingFees} ETB</strong>. Per university academic regulation (BR-05), your transcript generation is currently locked until balance is cleared.
                        </p>
                        <button
                          onClick={() => setActiveTab("fees")}
                          className="bg-danger hover:bg-red-700 text-white px-4 py-2 rounded-lg text-xs font-semibold transition"
                        >
                          Clear Fees Now
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </motion.div>
            )}

            {activeTab === "courses" && (
              <motion.div
                key="student-courses-tab"
                initial={{ opacity: 0, y: 15 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -15 }}
                className="space-y-6"
              >
                <div>
                  <h2 className="text-xl sm:text-2xl font-display font-bold text-slate-900">Academic Course Catalog</h2>
                  <p className="text-slate-500 text-xs sm:text-sm">
                    Browse and register for courses available in the current academic semester.
                  </p>
                </div>

                <div className="bg-gradient-to-r from-amber-50 via-white to-emerald-50 border border-amber-200 rounded-xl p-4 sm:p-5 shadow-sm">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="flex items-center space-x-3">
                      <div className="w-11 h-11 rounded-xl bg-amber-100 border border-amber-300 flex items-center justify-center text-amber-700">
                        <Award className="w-6 h-6" />
                      </div>
                      <div>
                        <h4 className="font-display font-bold text-slate-800 text-sm">Degree Progress</h4>
                        <p className="text-xs text-slate-500">
                          {creditsEarned} of {totalCreditsRequired} credit hours completed
                        </p>
                      </div>
                    </div>
                    <div className="text-right">
                      <span className="text-2xl font-display font-bold text-amber-700">{degreeProgressPercent}%</span>
                      <p className="text-[10px] font-mono text-slate-500 uppercase">Complete</p>
                    </div>
                  </div>
                  <div className="w-full h-2.5 bg-white border border-amber-100 rounded-full overflow-hidden mt-3">
                    <div
                      className="h-full bg-gradient-to-r from-amber-400 to-amber-600 transition-all duration-500"
                      style={{ width: `${degreeProgressPercent}%` }}
                    />
                  </div>
                </div>

                <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-sm">
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                    <div className="relative md:col-span-1">
                      <Search className="absolute left-3 top-2.5 w-4 h-4 text-slate-400" />
                      <input
                        type="text"
                        placeholder="Search by code, title, or instructor..."
                        value={catalogSearch}
                        onChange={(e) => setCatalogSearch(e.target.value)}
                        className="w-full border border-slate-200 rounded-lg pl-9 pr-3 py-2 text-xs focus:outline-none focus:border-primary"
                      />
                    </div>
                    <div>
                      <select
                        value={catalogDept}
                        onChange={(e) => setCatalogDept(e.target.value)}
                        className="w-full border border-slate-200 rounded-lg px-3 py-2 text-xs bg-white focus:outline-none focus:border-primary"
                      >
                        {catalogDepartments.map((d) => (
                          <option key={d} value={d}>
                            {d === "ALL" ? "All Departments" : d}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <select
                        value={catalogSort}
                        onChange={(e) => setCatalogSort(e.target.value as any)}
                        className="w-full border border-slate-200 rounded-lg px-3 py-2 text-xs bg-white focus:outline-none focus:border-primary"
                      >
                        <option value="code">Sort by Course Code</option>
                        <option value="title">Sort by Title</option>
                        <option value="credits">Sort by Credit Hours (high to low)</option>
                        <option value="enrollment">Sort by Popularity</option>
                      </select>
                    </div>
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-slate-500 font-mono mt-3">
                    <span>{catalogCourses.length} course{catalogCourses.length !== 1 ? "s" : ""} found</span>
                    <span>Total credits available: {catalogCourses.reduce((s, c) => s + c.creditHours, 0)}</span>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                  {catalogCourses.map((c) => {
                    const isFull = c.enrolledStudentsCount >= c.capacity;
                    const alreadyIn = isAlreadyRegistered(c.id);
                    const prereqCheck = checkPrerequisites(c);
                    const enrollPercent = Math.round((c.enrolledStudentsCount / c.capacity) * 100);

                    return (
                      <div key={c.id} className={`bg-white border rounded-xl overflow-hidden shadow-sm flex flex-col h-full ${alreadyIn ? "border-emerald-300" : "border-slate-200"
                        }`}>
                        <div className="p-6 flex-1 space-y-4">
                          <div className="flex justify-between items-center">
                            <span className="text-xs font-mono font-bold bg-blue-50 text-primary px-2.5 py-1 rounded">
                              {c.courseCode}
                            </span>
                            <span className="text-xs text-slate-400 font-mono">{c.creditHours} CH</span>
                          </div>
                          <div>
                            <h3 className="font-display font-bold text-lg text-slate-800 line-clamp-1">{c.courseTitle}</h3>
                            <p className="text-xs text-slate-400 mt-1">Instructor: {c.instructorName}</p>
                          </div>
                          <p className="text-xs text-slate-600 line-clamp-3 leading-relaxed">{c.description}</p>
                          {c.prerequisites && c.prerequisites.length > 0 && (
                            <div className="space-y-1">
                              <span className="text-[10px] font-mono text-slate-400 uppercase tracking-wider block">
                                Prerequisites
                              </span>
                              <div className="flex flex-wrap gap-1.5">
                                {c.prerequisites.map((p, pIdx) => {
                                  const met = !prereqCheck.missing.includes(p);
                                  return (
                                    <span key={pIdx} className={`text-[10px] px-2 py-0.5 rounded font-medium flex items-center space-x-1 ${met ? "bg-emerald-50 text-emerald-700 border border-emerald-200" : "bg-red-50 text-red-700 border border-red-200"
                                      }`}>
                                      {met ? <Check className="w-3 h-3" /> : <Lock className="w-3 h-3" />}
                                      <span>{p}</span>
                                    </span>
                                  );
                                })}
                              </div>
                            </div>
                          )}
                          <div className="space-y-1">
                            <div className="flex justify-between text-[10px] font-mono text-slate-400">
                              <span>Enrollment</span>
                              <span>{c.enrolledStudentsCount}/{c.capacity}</span>
                            </div>
                            <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
                              <div
                                className={`h-full transition-all duration-500 ${enrollPercent >= 90 ? "bg-red-500" : enrollPercent >= 60 ? "bg-amber-500" : "bg-emerald-500"
                                  }`}
                                style={{ width: `${enrollPercent}%` }}
                              />
                            </div>
                          </div>
                        </div>
                        <div className="bg-slate-50 border-t border-slate-100 px-6 py-4 flex items-center justify-between">
                          <span className="text-xs font-mono text-slate-500">
                            Enrolled: {c.enrolledStudentsCount}/{c.capacity}
                          </span>
                          {alreadyIn ? (
                            <span className="inline-flex items-center space-x-1 px-3 py-2 rounded-lg bg-emerald-50 text-emerald-700 text-xs font-bold border border-emerald-200">
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              <span>Registered</span>
                            </span>
                          ) : (
                            <button
                              onClick={() => handleEnroll(c)}
                              disabled={isFull}
                              className={`px-4 py-2 rounded-lg text-xs font-semibold transition ${isFull
                                  ? "bg-slate-200 text-slate-400 cursor-not-allowed"
                                  : "bg-primary hover:bg-primary-600 text-white shadow-sm"
                                }`}
                            >
                              {isFull ? "Course Full" : "Register / Enroll"}
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                  {catalogCourses.length === 0 && (
                    <div className="col-span-full text-center py-16 bg-white border border-slate-200 rounded-xl">
                      <div className="w-16 h-16 mx-auto rounded-full bg-slate-100 flex items-center justify-center mb-4">
                        <Search className="w-8 h-8 text-slate-400" />
                      </div>
                      <h4 className="font-display font-bold text-slate-800 text-sm">No courses match your filters</h4>
                      <p className="text-xs text-slate-500 mt-1 max-w-xs mx-auto">
                        Try adjusting the search or department filter, or clear all filters to see the full catalog.
                      </p>
                      <button
                        onClick={() => {
                          setCatalogSearch("");
                          setCatalogDept("ALL");
                        }}
                        className="mt-4 inline-flex items-center space-x-1 px-3 py-1.5 rounded-lg bg-primary hover:bg-primary-600 text-white text-xs font-semibold transition"
                      >
                        Clear filters
                      </button>
                    </div>
                  )}
                </div>
              </motion.div>
            )}

            {activeTab === "materials" && (
              <motion.div
                key="student-materials-tab"
                initial={{ opacity: 0, y: 15 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -15 }}
                className="space-y-6"
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <h2 className="text-xl sm:text-2xl font-display font-bold text-slate-900">
                      Learning Materials & Handouts
                    </h2>
                    <p className="text-slate-500 text-xs sm:text-sm">
                      Access lecture syllabus slides, digital books, and stream video content shared by instructors.
                    </p>
                  </div>

                  <div className="flex items-center space-x-2 bg-white border border-slate-200 p-1.5 rounded-xl shadow-sm">
                    <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider px-2">View:</span>
                    <button
                      onClick={() => setMaterialViewMode("EXTRA_LARGE")}
                      className={`p-1.5 rounded-lg transition ${materialViewMode === "EXTRA_LARGE" ? "bg-primary text-white shadow-sm" : "text-slate-500 hover:bg-slate-100"}`}
                      title="Extra Large Icons"
                    >
                      <LayoutGrid className="w-4 h-4" />
                    </button>
                    <button
                      onClick={() => setMaterialViewMode("LIST")}
                      className={`p-1.5 rounded-lg transition ${materialViewMode === "LIST" ? "bg-primary text-white shadow-sm" : "text-slate-500 hover:bg-slate-100"}`}
                      title="List View"
                    >
                      <List className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                <div className="relative w-full sm:w-72">
                  <Search className="absolute left-3 top-3 w-4 h-4 text-slate-400" />
                  <input
                    type="text"
                    placeholder="Search by title, type, or description..."
                    value={materialSearch}
                    onChange={(e) => setMaterialSearch(e.target.value)}
                    className="w-full border border-slate-200 rounded-lg pl-9 pr-3 py-2.5 text-xs focus:outline-none focus:border-primary"
                  />
                </div>

                {materialViewMode === "EXTRA_LARGE" && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-5">
                    {filteredMaterials.map((m) => {
                      const associatedCourse = courses.find((c) => c.id === m.courseId);
                      const progress = downloadProgress[m.id];
                      const isDownloading = progress !== undefined && progress < 100;
                      return (
                        <div key={m.id} className="bg-white border border-slate-200 rounded-2xl p-5 flex flex-col items-center text-center shadow-sm hover:shadow-lg hover:border-primary/30 transition group">
                          <div className="w-full aspect-square max-h-[160px] bg-slate-50 rounded-xl flex flex-col items-center justify-center border border-slate-100 mb-4 group-hover:bg-blue-50/50 transition">
                            <FileText className="w-14 h-14 text-slate-300 group-hover:text-primary transition" />
                            <span className="text-[10px] font-mono font-bold text-slate-400 mt-2 bg-white px-2 py-0.5 rounded shadow-sm border border-slate-100">
                              {m.fileType}
                            </span>
                          </div>

                          <span className="text-[10px] font-mono font-bold text-primary bg-blue-50 px-2 py-0.5 rounded uppercase mb-2">
                            {associatedCourse?.courseCode || "General"}
                          </span>
                          <h3 className="font-semibold text-slate-800 text-sm line-clamp-2 leading-tight w-full">{m.title}</h3>
                          <p className="text-[10px] text-slate-400 mt-1">Uploaded: {new Date(m.uploadedAt).toLocaleDateString()}</p>

                          <div className="mt-4 w-full flex items-center space-x-2">
                            <button
                              onClick={() => handlePreviewMaterial(m)}
                              className="flex-1 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 py-2 rounded-lg flex items-center justify-center space-x-1.5 text-xs font-bold transition shadow-sm"
                            >
                              <BookOpen className="w-3.5 h-3.5" />
                              <span>View</span>
                            </button>
                            <button
                              onClick={() => handleRealDownload(m)}
                              disabled={isDownloading}
                              className="flex-1 bg-primary hover:bg-primary-600 disabled:opacity-70 text-white py-2 rounded-lg flex items-center justify-center space-x-1.5 text-xs font-bold transition shadow-sm relative overflow-hidden"
                            >
                              {progress !== undefined ? (
                              <span className="text-[10px] font-mono font-bold relative z-10">{progress < 100 ? `${progress}%` : "✓"}</span>
                              ) : (
                                <>
                                  <Download className="w-3.5 h-3.5 relative z-10" />
                                  <span className="relative z-10">Save</span>
                                </>
                              )}
                              {isDownloading && <div className="absolute inset-0 bg-emerald-500/60 transition-all" style={{ width: `${progress}%` }} />}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {materialViewMode === "LIST" && (
                  <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-sm">
                    <div className="divide-y divide-slate-100">
                      {filteredMaterials.map((m) => {
                        const associatedCourse = courses.find((c) => c.id === m.courseId);
                        const progress = downloadProgress[m.id];
                        const isDownloading = progress !== undefined && progress < 100;
                        return (
                          <div key={m.id} className="p-4 sm:p-5 flex flex-col md:flex-row justify-between items-start md:items-center gap-4 hover:bg-slate-50/50 transition">
                            <div className="flex items-start space-x-4 flex-1 min-w-0">
                              <div className="w-12 h-12 rounded-xl bg-slate-50 border border-slate-100 flex items-center justify-center shrink-0 mt-1">
                                <FileText className="w-6 h-6 text-slate-400" />
                              </div>
                              <div className="space-y-1 min-w-0">
                                <div className="flex items-center space-x-2">
                                  <span className="text-[10px] font-mono font-bold text-primary uppercase bg-blue-50 px-2 py-0.5 rounded">
                                    {associatedCourse?.courseCode || "General"}
                                  </span>
                                  <span className="text-[10px] text-slate-400 font-mono">
                                    {new Date(m.uploadedAt).toLocaleDateString()}
                                  </span>
                                </div>
                                <h3 className="font-semibold text-slate-800 text-sm md:text-base truncate">{m.title}</h3>
                                <p className="text-xs text-slate-500 line-clamp-1">{m.description}</p>
                                {isDownloading && (
                                  <div className="w-full max-w-[200px] h-1.5 bg-slate-100 rounded-full overflow-hidden mt-2">
                                    <div className="h-full bg-emerald-500 transition-all" style={{ width: `${progress}%` }} />
                                  </div>
                                )}
                              </div>
                            </div>

                            <div className="flex items-center space-x-3 shrink-0 w-full md:w-auto justify-end">
                              <span className="text-xs font-semibold px-3 py-1 rounded bg-slate-100 text-slate-600 font-mono hidden sm:block">
                                {m.fileType}
                              </span>
                              <button
                                onClick={() => handlePreviewMaterial(m)}
                                className="bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 px-3 py-2 rounded-lg flex items-center space-x-1.5 text-xs font-bold transition shadow-sm"
                              >
                                <BookOpen className="w-3.5 h-3.5" />
                                <span>View</span>
                              </button>
                              <button
                                onClick={() => handleRealDownload(m)}
                                disabled={isDownloading}
                                className="bg-primary hover:bg-primary-600 disabled:opacity-70 text-white px-3 py-2 rounded-lg flex items-center justify-center space-x-1.5 text-xs font-bold transition shadow-sm relative overflow-hidden min-w-[44px]"
                              >
                                {progress !== undefined ? (
                                 <span className="text-[10px] font-mono font-bold relative z-10">{progress < 100 ? `${progress}%` : "✓"}</span>
                                ) : (
                                  <>
                                    <Download className="w-3.5 h-3.5 relative z-10" />
                                    <span className="relative z-10">Save</span>
                                  </>
                                )}
                                {isDownloading && <div className="absolute inset-0 bg-emerald-500/60 transition-all" style={{ width: `${progress}%` }} />}
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {filteredMaterials.length === 0 && (
                  <div className="text-center py-16 bg-white border border-slate-200 rounded-xl shadow-sm">
                    <div className="w-16 h-16 mx-auto rounded-full bg-slate-100 flex items-center justify-center mb-4">
                      <FileText className="w-8 h-8 text-slate-400" />
                    </div>
                    <h4 className="font-display font-bold text-slate-800 text-sm">
                      {materials.length === 0 ? "No materials available yet" : "No materials match your search"}
                    </h4>
                    <p className="text-xs text-slate-500 mt-1 max-w-xs mx-auto">
                      {materials.length === 0
                        ? "Your instructors haven't uploaded any course materials. Check back soon."
                        : `Try a different keyword, or clear "${materialSearch}".`}
                    </p>
                  </div>
                )}
              </motion.div>
            )}

            {activeTab === "library" && (
              <motion.div
                key="student-library-tab"
                initial={{ opacity: 0, y: 15 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -15 }}
                className="space-y-6"
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <h2 className="text-xl sm:text-2xl font-display font-bold text-slate-900">
                      Digital Library & E-Resources
                    </h2>
                    <p className="text-slate-500 text-xs sm:text-sm">
                      Browse textbooks, lecture videos, research articles, and curriculum
                      materials published by the University Library Directorate.
                    </p>
                  </div>

                  <div className="flex items-center gap-1 bg-white border border-slate-200 p-1.5 rounded-xl shadow-sm shrink-0">
                    <button
                      onClick={() => setLibraryView("CATALOG")}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                        libraryView === "CATALOG"
                          ? "bg-primary text-white shadow-sm"
                          : "text-slate-600 hover:bg-slate-100"
                      }`}
                    >
                      Catalog
                    </button>
                    <button
                      onClick={() => setLibraryView("MY_LIST")}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition flex items-center gap-1.5 ${
                        libraryView === "MY_LIST"
                          ? "bg-primary text-white shadow-sm"
                          : "text-slate-600 hover:bg-slate-100"
                      }`}
                    >
                      My Reading List
                      {readingList.items.length > 0 && (
                        <span
                          className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold ${
                            libraryView === "MY_LIST"
                              ? "bg-white/20 text-white"
                              : "bg-amber-100 text-amber-700"
                          }`}
                        >
                          {readingList.items.length}
                        </span>
                      )}
                    </button>
                  </div>
                </div>

                {libraryView === "CATALOG" ? (
                  <>
                    <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-sm grid grid-cols-1 md:grid-cols-2 gap-3">
                      <div className="relative">
                        <Search className="absolute left-3 top-3 w-4 h-4 text-slate-400" />
                        <input
                          type="text"
                          placeholder="Search by title, author, or ISBN..."
                          value={librarySearch}
                          onChange={(e) => setLibrarySearch(e.target.value)}
                          className="w-full border border-slate-200 rounded-lg pl-9 pr-3 py-2.5 text-xs focus:outline-none focus:border-primary"
                        />
                      </div>
                      <select
                        value={libraryType}
                        onChange={(e) => setLibraryType(e.target.value)}
                        className="w-full border border-slate-200 rounded-lg px-3 py-2.5 text-xs bg-white focus:outline-none focus:border-primary"
                      >
                        <option value="ALL">All Media Types</option>
                        <option value="BOOK">Digital Books (PDF / ePub)</option>
                        <option value="VIDEO">Video Lectures (MP4)</option>
                        <option value="AUDIO">Audio Files</option>
                        <option value="ARTICLE">Articles & Papers</option>
                        <option value="LECTURE_NOTE">Lecture Slides</option>
                      </select>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
                      {loading ? Array.from({ length: 6 }, (_, index) => (
                        <div key={`library-skeleton-${index}`} className="rounded-2xl border border-slate-200 bg-white p-5 animate-pulse">
                          <div className="h-5 w-28 rounded bg-slate-200 mb-5" />
                          <div className="h-4 w-3/4 rounded bg-slate-200 mb-2" />
                          <div className="h-3 w-1/2 rounded bg-slate-100 mb-5" />
                          <div className="h-20 rounded-xl bg-slate-100 mb-5" />
                          <div className="h-9 rounded-lg bg-slate-100" />
                        </div>
                      )) : visibleLibraryResources.map((res) => (
                        <div
                          key={res.id}
                          className="bg-white border border-slate-200 rounded-2xl p-5 shadow-sm hover:shadow-md hover:border-primary/40 transition flex flex-col justify-between focus-within:ring-2 focus-within:ring-primary/30"
                        >
                          <div className="space-y-3">
                            <div className="flex justify-between items-start gap-2">
                              <span
                                className={`text-[10px] font-mono font-bold px-2 py-0.5 rounded-md uppercase tracking-wider ${
                                  res.resourceType === "BOOK"
                                    ? "bg-blue-50 text-blue-700 border border-blue-200"
                                    : res.resourceType === "VIDEO"
                                    ? "bg-purple-50 text-purple-700 border border-purple-200"
                                    : String(res.resourceType) === "AUDIO"
                                    ? "bg-amber-50 text-amber-700 border border-amber-200"
                                    : "bg-emerald-50 text-emerald-700 border border-emerald-200"
                                }`}
                              >
                                {res.resourceType} • {getLibraryFileExtension(res) || "FILE"} • {res.fileSize ?? "—"}
                              </span>

                              <div className="flex items-center gap-1.5 shrink-0">
                                <span className="text-[10px] font-mono text-slate-400 flex items-center space-x-1">
                                  <Download className="w-3 h-3" />
                                  <span>{res.downloadsCount}</span>
                                </span>
                                <ReadingListButton
                                  size="sm"
                                  saved={readingList.isSaved(res.id)}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    readingList.toggleSave(res.id);
                                  }}
                                />
                              </div>
                            </div>

                            <div>
                              <h3 className="font-semibold text-slate-800 text-sm line-clamp-2">
                                {res.title}
                              </h3>
                              <p className="text-xs text-slate-500 mt-1">
                                By <span className="font-medium text-slate-700">{res.author}</span>
                              </p>
                            </div>

                            <p className="text-xs text-slate-600 line-clamp-3 leading-relaxed">
                              {res.description}
                            </p>

                            {res.fileUrl && res.resourceType === "VIDEO" && (
                              <video
                                className="w-full max-h-56 rounded-lg bg-black"
                                src={res.fileUrl}
                                controls
                                preload="metadata"
                                playsInline
                                data-library-media
                              >
                                Your browser does not support video playback.
                              </video>
                            )}
                            {res.fileUrl && String(res.resourceType) === "AUDIO" && (
                              <div className="rounded-xl border border-amber-100 bg-amber-50/60 p-3 space-y-2">
                                <div className="flex items-center justify-between text-[10px] font-semibold text-amber-800">
                                  <span>Audio preview</span>
                                  <span>{getLibraryFileExtension(res)}</span>
                                </div>
                                <div className="flex items-center justify-center gap-1 h-5" aria-hidden="true">
                                  {Array.from({ length: 24 }, (_, index) => (
                                    <span key={index} className="w-1 rounded-full bg-amber-400/80" style={{ height: `${6 + ((index * 7) % 15)}px` }} />
                                  ))}
                                </div>
                                <audio className="w-full" src={res.fileUrl} controls preload="metadata" data-library-media>
                                  Your browser does not support audio playback.
                                </audio>
                              </div>
                            )}

                            <div className="flex flex-wrap gap-1.5 text-[10px] font-mono">
                              <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-600">
                                {res.category}
                              </span>
                              {res.isbn && (
                                <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-500">
                                  ISBN: {res.isbn}
                                </span>
                              )}
                            </div>
                          </div>

                          <div className="pt-4 mt-4 border-t border-slate-100 space-y-3">
                            <span className="block text-[10px] font-mono text-slate-400">
                              {res.accessLevel === "PUBLIC" ? "Public" : "Students Only"} · {res.category}
                            </span>
                            <div className="flex flex-wrap gap-2">
                              <button
                                type="button"
                                onClick={() => openLibraryReader(res)}
                                disabled={!res.fileUrl}
                                className="flex-1 min-w-[100px] bg-primary hover:bg-primary-600 disabled:opacity-50 disabled:cursor-not-allowed text-white px-3 py-2 rounded-lg text-xs font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
                              >
                                {getLibraryPrimaryAction(res)}
                              </button>
                              {getLibraryFileExtension(res) === "PDF" && res.fileUrl && (
                                <a
                                  href={res.fileUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="px-3 py-2 rounded-lg border border-slate-200 text-slate-700 text-xs font-semibold hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                                >
                                  New tab
                                </a>
                              )}
                              <button
                                type="button"
                                onClick={() => handleLibraryDownload(res)}
                                disabled={!res.fileUrl || downloadingLibraryResourceId === res.id}
                                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-200 text-slate-700 text-xs font-semibold hover:bg-slate-50 disabled:opacity-50 disabled:cursor-wait focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                              >
                                {downloadingLibraryResourceId === res.id ? "Downloading…" : <><Download className="w-3.5 h-3.5" />Download</>}
                              </button>
                              {canDeleteLibraryResource(res) && (
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteLibraryResourceId(res.id)}
                                  disabled={deletingLibraryResourceId === res.id}
                                  className="px-3 py-2 rounded-lg border border-rose-200 text-rose-700 text-xs font-semibold hover:bg-rose-50 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500"
                                >
                                  Delete
                                </button>
                              )}
                            </div>
                            {confirmDeleteLibraryResourceId === res.id && canDeleteLibraryResource(res) && (
                              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-rose-200 bg-rose-50 p-3" role="group" aria-label={`Confirm deletion of ${res.title}`}>
                                <span className="text-xs text-rose-800">Remove this resource?</span>
                                {deletingLibraryResourceId === res.id ? (
                                  <div className="flex items-center gap-2 animate-pulse" role="status" aria-label="Deleting resource">
                                    <span className="h-2 w-14 rounded bg-rose-200" />
                                    <span className="text-xs text-rose-700">Deleting…</span>
                                  </div>
                                ) : (
                                  <div className="flex gap-2">
                                    <button
                                      type="button"
                                      onClick={() => setConfirmDeleteLibraryResourceId(null)}
                                      className="rounded-md px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                                    >
                                      Cancel
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handleLibraryDelete(res)}
                                      className="rounded-md bg-rose-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-rose-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500"
                                    >
                                      Confirm delete
                                    </button>
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        </div>
                      ))}

                      {!loading && visibleLibraryResources.length === 0 && (
                        <div className="col-span-full text-center py-16 bg-white border border-slate-200 rounded-xl">
                          <div className="w-16 h-16 mx-auto rounded-full bg-slate-100 flex items-center justify-center mb-4">
                            <BookOpen className="w-8 h-8 text-slate-400" />
                          </div>
                          <h4 className="font-display font-bold text-slate-800 text-sm">
                            {libraryResources.length === 0
                              ? "Library is empty"
                              : "No resources match your filters"}
                          </h4>
                          <p className="text-xs text-slate-500 mt-1 max-w-xs mx-auto">
                            {libraryResources.length === 0
                              ? "The University Library Directorate hasn't published any resources yet. Check back soon."
                              : "Try a different media type or clear your search."}
                          </p>
                        </div>
                      )}
                    </div>
                  </>
                ) : (
                  <MyReadingList
                    readingList={readingList}
                    resources={libraryResources}
                    onOpen={(res) => {
                      openLibraryReader(res);
                    }}
                    onGoToCatalog={() => setLibraryView("CATALOG")}
                  />
                )}
              </motion.div>
            )}

            {activeTab === "exams" && (
              <motion.div
                key="student-exams-tab"
                initial={{ opacity: 0, y: 15 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -15 }}
                className="space-y-6"
              >
                <div>
                  <h2 className="text-xl sm:text-2xl font-display font-bold text-slate-900">
                    Secure Online Examinations
                  </h2>
                  <p className="text-slate-500 text-xs sm:text-sm">
                    Participate in scheduled course mid-exams or quizzes. Each examination has a strict active timer.
                  </p>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  {exams.filter((e) => e.status !== "DRAFT" && (e.isPushed || e.status === "ACTIVE" || e.status === "SCHEDULED")).length === 0 && (
                    <div className="col-span-full text-center py-16 bg-white border border-slate-200 rounded-xl">
                      <div className="w-16 h-16 mx-auto rounded-full bg-slate-100 flex items-center justify-center mb-4">
                        <Play className="w-8 h-8 text-slate-400" />
                      </div>
                      <h4 className="font-display font-bold text-slate-800 text-sm">No active exams</h4>
                      <p className="text-xs text-slate-500 mt-1 max-w-xs mx-auto">
                        Your instructors haven't scheduled any online examinations yet. Exams appear here when pushed live.
                      </p>
                    </div>
                  )}
                  {exams
                    .filter((e) => e.status !== "DRAFT" && (e.isPushed || e.status === "ACTIVE" || e.status === "SCHEDULED"))
                    .map((exam) => {
                      const attempt = examAttempts
                        .filter(
                          (att) =>
                            digits(att.examId) === digits(exam.id) &&
                            digits(att.studentId) === digits(user.id)
                        )
                        .filter((att) => att.status === "SUBMITTED")
                        .sort((a, b) => new Date(b.submittedAt || 0).getTime() - new Date(a.submittedAt || 0).getTime())[0] || null;

                      const isAttempted = !!attempt;
                      return (
                        <div key={exam.id} className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-sm flex flex-col justify-between">
                          <div className="p-6 space-y-4">
                            <div className="flex justify-between items-center">
                              <span className="text-xs font-mono font-bold bg-amber-50 text-warning px-2.5 py-1 rounded">
                                {exam.courseTitle}
                              </span>
                              <div className="flex items-center space-x-1.5">
                                {exam.isPushed && (
                                  <span className="inline-flex items-center space-x-1 px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 text-[10px] font-bold border border-emerald-200">
                                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                                   <span>🔥 LIVE PUSHED</span>
                                  </span>
                                )}
                                <div className="flex items-center space-x-1.5 text-xs text-slate-500 font-mono">
                                  <Clock className="w-3.5 h-3.5" />
                                  <span>{exam.durationMinutes} Mins</span>
                                </div>
                              </div>
                            </div>
                            <h3 className="font-display font-bold text-lg text-slate-800">{exam.examTitle}</h3>
                            <p className="text-xs text-slate-500">
                              Scheduled Date: {new Date(exam.examDate).toLocaleString()}
                            </p>
                            <p className="text-xs text-slate-400 bg-slate-50 p-3 rounded border border-slate-100 line-clamp-3 leading-relaxed">
                              {exam.instructions}
                            </p>
                          </div>
                          <div className="bg-slate-50 border-t border-slate-100 px-6 py-4 flex items-center justify-between">
                            <span className="text-xs text-slate-500 font-mono font-bold">
                              Total Marks: {exam.totalMarks}
                            </span>
                            {isAttempted ? (
                              <button
                                onClick={() => setViewingAttempt(attempt)}
                                className="text-xs font-mono font-bold text-primary hover:underline flex items-center space-x-1"
                              >
                                <CheckCircle2 className="w-4 h-4" />
                                <span>View Results ({attempt?.score}/{exam.totalMarks})</span>
                              </button>
                            ) : (
                              <button
                                onClick={() => {
                                  if (!user.avatarUrl) {
                                    setPendingExam(exam);
                                    setShowFaceCapture(true);
                                  } else {
                                    setPendingExam(exam);
                                    setShowVerification(true);
                                  }
                                }}
                                className="bg-primary hover:bg-primary-600 text-white px-5 py-2 rounded-lg text-xs font-semibold shadow-sm flex items-center space-x-1.5 transition"
                              >
                                <Play className="w-3 h-3 fill-current" />
                                <span>Start Examination</span>
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                </div>
              </motion.div>
            )}

            {activeTab === "zoom" && (
              <motion.div
                key="student-zoom-tab"
                initial={{ opacity: 0, y: 15 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -15 }}
              >
                <StudentZoomLearningHub student={user} enrolledCourses={courses} />
              </motion.div>
            )}

            {activeTab === "attendance" && (
              <motion.div
                key="student-attendance-tab"
                initial={{ opacity: 0, y: 15 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -15 }}
                className="space-y-6"
              >
                <StudentAttendanceCheckIn student={user} courses={courses} />
              </motion.div>
            )}

            {activeTab === "grades" && (
              <motion.div
                key="student-grades-tab"
                initial={{ opacity: 0, y: 15 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -15 }}
                className="official-semester-grade-screen space-y-6"
              >
                <style>{`
                  @media print {
                    body.print-official-semester-report * { visibility: hidden !important; }
                    body.print-official-semester-report .official-semester-grade-report,
                    body.print-official-semester-report .official-semester-grade-report * { visibility: visible !important; }
                    body.print-official-semester-report .official-semester-grade-report {
                      position: absolute; inset: 0; width: 100%; padding: 1.5rem; background: white;
                    }
                  }
                `}</style>
                <div>
                  <h2 className="text-xl sm:text-2xl font-display font-bold text-slate-900">
                    Continuous Assessment & Grades
                  </h2>
                  <p className="text-slate-500 text-xs sm:text-sm">
                    View your academic score sheets, continuous assessment component breakdowns, and verified letter grades.
                  </p>
                </div>

                {officialReportError ? (
                  <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
                    {officialReportError}
                  </div>
                ) : officialSemesterReport?.locked ? (
                  <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
                    <span className="font-bold">Semester results locked.</span> {officialSemesterReport.reason}
                  </div>
                ) : officialSemesterReport?.signature ? (
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900 print:border-emerald-500">
                    <span><span className="font-bold">Official semester report · Digitally signed by </span>
                      {officialSemesterReport.signature.registrarName} · {new Date(officialSemesterReport.signature.signedAt).toLocaleString()}</span>
                    <button type="button" onClick={() => void handlePrintSemesterReport()}
                      className="print:hidden rounded-lg border border-emerald-300 px-3 py-1.5 text-xs font-bold">
                      Print signed report
                    </button>
                  </div>
                ) : null}

                {officialSemesterReport && !officialSemesterReport.locked && (
                  <section className="official-semester-grade-report rounded-xl border border-slate-300 bg-white p-5 shadow-sm print:shadow-none">
                    <header className="mb-4 border-b border-slate-200 pb-3">
                      <p className="text-xs font-bold uppercase tracking-wider text-slate-500">Mekdela Amba University · Official Semester Grade Report</p>
                      <h3 className="mt-1 text-lg font-bold text-slate-900">
                        Academic Year {officialSemesterReport.academicYear} · Semester {officialSemesterReport.semester}
                      </h3>
                      <p className="text-sm text-slate-600">{user.fullName} · Student ID {user.studentId || "—"}</p>
                    </header>
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-slate-100 text-slate-600 uppercase">
                          <tr><th className="p-2">Course code</th><th className="p-2">Course</th><th className="p-2">Credits</th><th className="p-2">Score</th><th className="p-2">Grade</th></tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {officialSemesterReport.grades.map((grade) => (
                            <tr key={grade.id}>
                              <td className="p-2 font-mono">{grade.courseCode}</td><td className="p-2">{grade.courseTitle}</td>
                              <td className="p-2">{grade.creditHours}</td><td className="p-2">{grade.totalGrade}%</td><td className="p-2 font-bold">{grade.letterGrade}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    {officialSemesterReport.signature && (
                      <footer className="mt-5 border-t border-slate-200 pt-3 text-sm text-slate-800">
                        Digitally signed by <strong>{officialSemesterReport.signature.registrarName}</strong>
                        <span className="block text-xs text-slate-500">Active Registrar · {new Date(officialSemesterReport.signature.signedAt).toLocaleString()}</span>
                      </footer>
                    )}
                  </section>
                )}

                <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                  <div className="lg:col-span-2 bg-white border border-slate-200 rounded-xl overflow-hidden shadow-sm">
                    <div className="p-4 sm:p-6 border-b border-slate-100 bg-slate-50/50">
                      <h3 className="font-display font-bold text-slate-800 text-base">Semester Score Sheet</h3>
                    </div>
                    <div className="divide-y divide-slate-100">
                      {getMyGrades().map((g) => (
                        <div key={g.id} className="p-4 sm:p-6 space-y-4">
                          <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-2">
                            <div>
                              <span className="text-xs font-mono font-bold text-primary bg-blue-50 px-2 py-0.5 rounded">
                                {g.courseCode}
                              </span>
                              <h4 className="font-display font-bold text-slate-800 mt-1.5 text-base md:text-lg">
                                {g.courseTitle}
                              </h4>
                              <p className="text-xs text-slate-400">
                              Credit Hours: {g.creditHours} · Status: {g.status}
                              </p>
                            </div>
                            <div className="flex items-center space-x-4 bg-slate-50 px-4 py-2.5 rounded-xl border border-slate-100 flex-shrink-0">
                              <div className="text-center border-r border-slate-200 pr-4">
                                <span className="block text-[10px] text-slate-400 font-mono font-bold">GRADE</span>
                                <span className="text-2xl font-display font-bold text-slate-800">{g.letterGrade}</span>
                              </div>
                              <div className="text-center">
                                <span className="block text-[10px] text-slate-400 font-mono font-bold">TOTAL</span>
                                <span className="text-lg font-mono font-bold text-slate-700">{g.totalGrade}%</span>
                              </div>
                            </div>
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 text-center text-xs font-mono">
                            <div className="bg-slate-50 p-2.5 rounded border border-slate-100">
                              <span className="block text-[10px] text-slate-400 uppercase">Assessment (50%)</span>
                              <span className="font-bold text-slate-700">{g.continuousAssessmentScore} / 50</span>
                            </div>
                            <div className="bg-slate-50 p-2.5 rounded border border-slate-100">
                              <span className="block text-[10px] text-slate-400 uppercase">Mid-Exam (20%)</span>
                              <span className="font-bold text-slate-700">{g.midExamScore} / 20</span>
                            </div>
                            <div className="bg-slate-50 p-2.5 rounded border border-slate-100">
                              <span className="block text-[10px] text-slate-400 uppercase">Final Exam (30%)</span>
                              <span className="font-bold text-slate-700">{g.finalExamScore} / 30</span>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-6">
                    <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-6 shadow-sm space-y-4">
                      <div className="flex items-center space-x-2 text-primary">
                        <Star className="w-5 h-5 fill-current" />
                        <h3 className="font-display font-bold text-slate-800 text-base">
                          Evaluate Instructor Efficiency
                        </h3>
                      </div>
                      <p className="text-xs text-slate-500 leading-relaxed">
                        Submit feedback regarding course teaching quality. Your feedback assists the department in quality auditing.
                      </p>
                      <div className="space-y-3 pt-2">
                        <label className="block text-xs font-medium text-slate-700">
                          Select Instructor{" "}
                          {instructors.length > 0 && (
                            <span className="text-slate-400 font-normal">({instructors.length} available)</span>
                          )}
                        </label>
                        <select
                          value={evaluatorInstructorId || ""}
                          className="w-full border border-slate-200 rounded-lg p-2.5 text-xs bg-white focus:outline-none focus:border-primary"
                          onChange={(e) => {
                            setEvaluatorInstructorId(e.target.value);
                            setEvaluationCourseId("");
                          }}
                        >
                          <option value="">-- Choose Instructor --</option>
                          {instructors.length === 0 ? (
                            <option value="" disabled>No instructors available</option>
                          ) : (
                            instructors.map((inst) => (
                              <option key={inst.id} value={inst.id}>
                                {inst.fullName}
                                {inst.department ? ` (${inst.department})` : ""}
{inst.role === "DEPARTMENT_HEAD"
  ? " — Dept. Head"
  : inst.role === "DEAN"
    ? " — Dean"
    : ""}
                              </option>
                            ))
                          )}
                        </select>
                        {instructors.length === 0 && (
                          <p className="text-[10px] text-amber-700 bg-amber-50 border border-amber-200 rounded px-2 py-1">
                            No instructors found in the system. Contact ICT if this is unexpected.
                          </p>
                        )}

                        {evaluatorInstructorId && (
                          <div>
                            <label className="block text-xs font-medium text-slate-700 mb-1 mt-2">Select Course</label>
                            <select
                              value={evaluationCourseId}
                              className="w-full border border-slate-200 rounded-lg p-2.5 text-xs bg-white focus:outline-none focus:border-primary"
                              onChange={(e) => setEvaluationCourseId(e.target.value)}
                            >
                              <option value="">-- Choose Course --</option>
                              {evaluationCoursesToShow.map((c) => (
                                <option key={c.id} value={c.id}>
                                {c.courseCode} — {c.courseTitle}
                                </option>
                              ))}
                            </select>
                          </div>
                        )}

                        <div className="space-y-1">
                          <label className="block text-xs font-medium text-slate-700">
                            Rating: {evaluationRating}/5
                          </label>
                          <div className="flex space-x-1.5">
                            {[1, 2, 3, 4, 5].map((num) => (
                              <button
                                key={num}
                                type="button"
                                onClick={() => setEvaluationRating(num)}
                                className="p-1 text-warning focus:outline-none"
                              >
                                <Star className={`w-5 h-5 ${evaluationRating >= num ? "fill-current" : ""}`} />
                              </button>
                            ))}
                          </div>
                        </div>
                        <textarea
                          rows={3}
                          value={evaluationFeedback}
                          onChange={(e) => setEvaluationFeedback(e.target.value)}
                          placeholder="Your anonymous comments here..."
                          className="w-full border border-slate-200 rounded-lg p-3 text-xs"
                        />
                        <button
                          onClick={submitInstructorEvaluation}
                          disabled={!evaluatorInstructorId || !evaluationCourseId || !evaluationFeedback}
                          className="w-full bg-primary hover:bg-primary-600 disabled:bg-slate-200 disabled:text-slate-400 text-white py-2 rounded-lg text-xs font-semibold transition"
                        >
                          Submit Anonymous Evaluation
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              </motion.div>
            )}

{activeTab === "transcript" && (
  <motion.div
    key="student-transcript-tab"
    initial={{ opacity: 0, y: 15 }}
    animate={{ opacity: 1, y: 0 }}
    exit={{ opacity: 0, y: -15 }}
    className="space-y-6"
  >
    <div>
      <h2 className="text-xl sm:text-2xl font-display font-bold text-slate-900">
        Official Academic Transcript {officialTranscriptReport?.academicYear ? `(Academic Year ${officialTranscriptReport.academicYear})` : ""}
      </h2>
      <p className="text-slate-500 text-xs sm:text-sm">
        Download your official transcript as a signed PDF. Locked if you have an
        outstanding balance (BR-05).
      </p>
    </div>

    {(() => {
      const t = transcripts[0];
      const approvedGrades = officialTranscriptReport?.grades ?? [];
      const blocked = (user.outstandingFees ?? 0) > 0;
      const recordLocked = !officialTranscriptReport || officialTranscriptReport.locked;

      return (
<div className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 shadow-sm space-y-5">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
                    <span
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold ${
                        t?.is_approved
                          ? "bg-emerald-50 text-emerald-800 border border-emerald-200"
                          : "bg-amber-50 text-amber-800 border border-amber-200"
                      }`}
                    >
                      {t?.is_approved ? (
                        <>
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Official / Issued
                        </>
                      ) : (
                        <>
                          <Clock className="w-3.5 h-3.5" />
                          Pending Registrar Sign-Off
                        </>
                      )}
                    </span>
                    <span className="text-xs text-slate-500 font-mono">
                      {officialTranscriptReport?.signature
                        ? `Digitally signed by: ${officialTranscriptReport.signature.registrarName}`
                        : t?.issued_by ? `Issued by: ${t.issued_by}` : "Awaiting official annual release"}
                    </span>
                  </div>

                  {officialTranscriptReport?.signature && (
                    <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-900 print:border-emerald-600">
                      Official transcript digitally signed by <strong>{officialTranscriptReport.signature.registrarName}</strong>
                      <span className="block text-[11px]">Active Registrar · {new Date(officialTranscriptReport.signature.signedAt).toLocaleString()}</span>
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="p-4 rounded-xl bg-slate-50 border border-slate-200">
                      <span className="text-[10px] font-mono uppercase tracking-wider text-slate-500 block">
                        Student
                      </span>
                      <p className="text-sm font-bold text-slate-800">{user.fullName}</p>
                      <p className="text-xs text-slate-500 font-mono">{user.studentId || "—"}</p>
                    </div>
                    <div className="p-4 rounded-xl bg-slate-50 border border-slate-200">
                      <span className="text-[10px] font-mono uppercase tracking-wider text-slate-500 block">
                        CGPA
                      </span>
                      <p className="text-2xl font-display font-black text-slate-900">
                        {Number(t?.cgpa ?? user.cgpa ?? 0).toFixed(2)}
                      </p>
                      <p className="text-xs text-slate-500">
                        Earned credits: {t?.total_credits ?? 0} · Attempted:{" "}
                        {approvedGrades.reduce((s, g) => s + (g.creditHours || 0), 0)}
                      </p>
                    </div>
                  </div>

{t?.verification_code && (
                    <div className="p-3 rounded-xl bg-cyan-50 border border-cyan-200 flex items-start space-x-3 text-xs">
                      <ShieldCheck className="w-4 h-4 text-cyan-600 mt-0.5 shrink-0" />
                      <div className="min-w-0 flex-1 space-y-1">
                        <span className="font-bold text-cyan-900">Verification Code</span>
                        <p className="font-mono text-cyan-800 break-all">
                          {t.verification_code}
                        </p>
                        {t?.document_hash && (
                          <p className="font-mono text-[11px] text-cyan-700 break-all">
                            SHA-256: {t.document_hash}
                          </p>
                        )}
                      </div>
                    </div>
                  )}

                  {t?.is_approved && (
                    <div className="p-5 rounded-xl bg-gradient-to-br from-amber-50 via-white to-emerald-50 border-2 border-amber-300/80 shadow-sm space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 text-[11px] font-mono uppercase tracking-wider font-bold text-amber-800">
                          <Award className="w-4 h-4 text-amber-600" />
                          Certificate of Academic Record
                        </span>
                        <span className="text-[11px] font-mono text-emerald-700 bg-emerald-100/80 px-2 py-0.5 rounded-full">
                          Verified
                        </span>
                      </div>
                      <p className="text-sm text-slate-700">
                        This certifies that <strong className="text-slate-900">{user.fullName}</strong>{" "}
                        ({user.studentId || "—"}) holds an official transcript record with CGPA{" "}
                        <strong className="text-slate-900">
                          {Number(t?.cgpa ?? user.cgpa ?? 0).toFixed(2)}
                        </strong>{" "}
                        and <strong className="text-slate-900">{t?.total_credits ?? 0}</strong> earned
                        credits, issued by{" "}
                        <strong className="text-slate-900">{t?.issued_by || "Registrar"}</strong>.
                      </p>
                      <div className="text-[11px] font-mono text-slate-500 flex flex-wrap gap-x-6 gap-y-1 pt-1 border-t border-amber-200/60">
                        <span>Code: {t.verification_code || "—"}</span>
                        {t?.document_hash && (
                          <span className="break-all">SHA-256: {t.document_hash}</span>
                        )}
                      </div>
                    </div>
                  )}
          {blocked ? (
            <div className="p-4 rounded-xl bg-red-50 border border-red-200 text-xs text-red-900 flex items-start space-x-3">
              <Lock className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
              <div>
                <span className="font-bold block mb-1">Transcript locked (BR-05)</span>
                Outstanding balance:{" "}
                <strong>{(user.outstandingFees ?? 0).toLocaleString()} ETB</strong>.
                Clear your fees via the Finance tab first.
              </div>
            </div>
          ) : recordLocked ? (
            <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900">
              <span className="font-bold block mb-1">Academic-year transcript locked.</span>
              {officialTranscriptReport?.reason || "Transcript lock status is unavailable. Refresh before exporting."}
            </div>
          ) : approvedGrades.length === 0 ? (
            <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900">
              No finalized grades are available for this academic year.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-100 text-slate-600 font-mono uppercase text-[10px] tracking-wider">
                  <tr>
                    <th className="text-left p-2">Code</th>
                    <th className="text-left p-2">Course</th>
                    <th className="text-right p-2">Cr</th>
                    <th className="text-right p-2">Grade</th>
                    <th className="text-right p-2">GP</th>
                  </tr>
                </thead>
                <tbody>
                  {approvedGrades.map((g) => (
                    <tr key={g.id} className="border-t border-slate-100">
                      <td className="p-2 font-mono font-bold text-primary">
                        {g.courseCode}
                      </td>
                      <td className="p-2">{g.courseTitle}</td>
                      <td className="p-2 text-right">{g.creditHours}</td>
                      <td className="p-2 text-right font-bold">{g.letterGrade}</td>
                      <td className="p-2 text-right">{g.gradePoint?.toFixed(2)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

<button
                    onClick={handleDownloadTranscriptPdf}
                    disabled={blocked || recordLocked || approvedGrades.length === 0}
                    className="w-full sm:w-auto px-5 py-2.5 rounded-xl bg-primary hover:bg-primary-600 disabled:opacity-50 disabled:cursor-not-allowed text-white font-bold text-sm flex items-center justify-center space-x-2 transition"
                  >
            <Download className="w-4 h-4" />
            <span>Download Official Transcript (PDF)</span>
          </button>
        </div>
      );
    })()}
  </motion.div>
)}
            {activeTab === "fees" && (
              <motion.div
                key="student-fees-tab"
                initial={{ opacity: 0, y: 15 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -15 }}
                className="space-y-6"
              >
                <div>
                  <h2 className="text-xl sm:text-2xl font-display font-bold text-slate-900">
                    Outstanding Semester Fees
                  </h2>
                  <p className="text-slate-500 text-xs sm:text-sm">
                    Review your tuition balance and verify manual payments directly.
                  </p>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                  <div className="bg-white border border-slate-200 rounded-xl p-6 shadow-sm space-y-3 md:col-span-2 text-xs">
                    <h4 className="font-display font-bold text-slate-800 text-sm">Payment Methods & Instructions</h4>
                    <p className="text-slate-500 leading-relaxed">
                      Pay your tuition via Commercial Bank of Ethiopia (CBE), then submit the transaction reference and receipt below for Finance Officer verification.
                    </p>
                    <div className="border-t border-slate-100 pt-3 space-y-2">
                      <div className="flex justify-between py-1">
                        <span className="text-slate-400 font-mono">Account Bank</span>
                        <strong className="text-slate-800">Commercial Bank of Ethiopia (CBE)</strong>
                      </div>
                      <div className="flex justify-between py-1">
                        <span className="text-slate-400 font-mono">Account Name</span>
                        <strong className="text-slate-800">Mekdela Amba University</strong>
                      </div>
                      <div className="flex justify-between py-1">
                        <span className="text-slate-400 font-mono">Account Number</span>
                        <strong className="text-slate-800 font-mono">1000625351132</strong>
                      </div>
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                  <form
                    onSubmit={handleManualPaymentSubmit}
                    className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 shadow-sm space-y-4"
                  >
                    <div>
                      <h3 className="font-display font-bold text-slate-900">Submit a Manual Payment</h3>
                      <p className="text-xs text-slate-500 mt-1">
                        Enter your payment details and attach the receipt for review.
                      </p>
                    </div>
                    <div className="space-y-1.5">
                      <label htmlFor="manual-payment-fee-type" className="block text-xs font-semibold text-slate-600">
                        Fee type
                      </label>
                      <select
                        id="manual-payment-fee-type"
                        required
                        value={manualFeeType}
                        onChange={(event) => setManualFeeType(event.target.value as ManualPaymentFeeType | "")}
                        className="w-full border border-slate-200 rounded-lg px-3 py-2.5 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-primary/30"
                      >
                        <option value="">Select fee type</option>
                        <option value="Course Fee">Course Fee</option>
                        <option value="Due Date Fee">Due Date Fee</option>
                        <option value="Lost ID Card">Lost ID Card</option>
                        <option value="Other">Other</option>
                      </select>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="space-y-1.5">
                        <label htmlFor="manual-payment-amount" className="block text-xs font-semibold text-slate-600">
                          Amount (ETB)
                        </label>
                        <input
                          id="manual-payment-amount"
                          type="number"
                          min="0.01"
                          step="0.01"
                          required
                          value={manualPaymentAmount}
                          onChange={(event) => setManualPaymentAmount(event.target.value)}
                          className="w-full border border-slate-200 rounded-lg px-3 py-2.5 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-primary/30"
                        />
                      </div>
                      <div className="space-y-1.5">
                        <label htmlFor="manual-payment-reference" className="block text-xs font-semibold text-slate-600">
                          Transaction reference
                        </label>
                        <input
                          id="manual-payment-reference"
                          type="text"
                          maxLength={100}
                          required
                          value={manualTransactionReference}
                          onChange={(event) => setManualTransactionReference(event.target.value)}
                          className="w-full border border-slate-200 rounded-lg px-3 py-2.5 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-primary/30"
                        />
                      </div>
                    </div>
                    <div className="space-y-1.5">
                      <label htmlFor="manual-payment-receipt" className="block text-xs font-semibold text-slate-600">
                        Receipt (PDF, JPG, PNG, or WEBP; max 10 MB)
                      </label>
                      <input
                        ref={manualPaymentReceiptInputRef}
                        id="manual-payment-receipt"
                        type="file"
                        accept=".pdf,.jpg,.jpeg,.png,.webp,application/pdf,image/jpeg,image/png,image/webp"
                        required
                        onChange={(event) => setManualPaymentReceipt(event.target.files?.[0] ?? null)}
                        className="w-full text-xs text-slate-600 file:mr-3 file:rounded-md file:border-0 file:bg-slate-100 file:px-3 file:py-2 file:text-xs file:font-semibold file:text-slate-700 hover:file:bg-slate-200"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={submittingManualPayment}
                      className="w-full rounded-lg bg-primary px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-primary-600 disabled:cursor-wait disabled:opacity-60"
                    >
                      {submittingManualPayment ? "Submitting…" : "Submit Payment"}
                    </button>
                  </form>

                  <section className="bg-white border border-slate-200 rounded-xl p-5 sm:p-6 shadow-sm space-y-3">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <h3 className="font-display font-bold text-slate-900">My Payment Submissions</h3>
                        <p className="text-xs text-slate-500 mt-1">Track the status of receipts you have submitted.</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => void refreshManualPayments()}
                        disabled={loadingManualPayments}
                        className="rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:cursor-wait disabled:opacity-50"
                      >
                        Refresh
                      </button>
                    </div>
                    {loadingManualPayments ? (
                      <p className="text-xs text-slate-500 py-3" role="status">Loading submissions…</p>
                    ) : manualPayments.length === 0 ? (
                      <p className="text-xs text-slate-500 py-3">No manual payments submitted yet.</p>
                    ) : (
                      <ul className="divide-y divide-slate-100">
                        {manualPayments.map((payment) => (
                          <li key={payment.id} className="flex items-start justify-between gap-3 py-3 first:pt-1">
                            <div className="min-w-0">
                              <p className="text-sm font-semibold text-slate-800">
                                {payment.feeType} · {Number(payment.amount).toLocaleString()} ETB
                              </p>
                              <p className="mt-1 text-[11px] text-slate-500">
                                Ref: {payment.transactionReference} · {new Date(payment.createdAt).toLocaleDateString()}
                              </p>
                              {payment.status === "Rejected" && payment.rejectionReason && (
                                <p className="mt-1 text-[11px] text-rose-700">
                                  Reason: {payment.rejectionReason}
                                </p>
                              )}
                              {payment.reviewedAt && (
                                <p className="mt-1 text-[11px] text-slate-500">
                                  Reviewed by {payment.reviewedByName || "Finance Officer"} · {new Date(payment.reviewedAt).toLocaleDateString()}
                                </p>
                              )}
                            </div>
                            <span
                              className={`shrink-0 rounded-full border px-2 py-1 text-[10px] font-semibold ${
                                payment.status === "Approved"
                                  ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                                  : payment.status === "Rejected"
                                  ? "border-rose-200 bg-rose-50 text-rose-700"
                                  : "border-amber-200 bg-amber-50 text-amber-700"
                              }`}
                            >
                              {payment.status}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </section>
                </div>

                {showPayModal && (
                  <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
                    <div className="bg-white w-full max-w-md rounded-xl overflow-hidden shadow-2xl p-6 space-y-4">
                      <h3 className="font-display font-bold text-lg text-slate-800 border-b border-slate-100 pb-3">
                        Secure Card Payment
                      </h3>
                      <div className="space-y-3 text-xs">
                        <div className="space-y-1">
                          <label className="block text-slate-600 font-medium">Payment Amount (ETB)</label>
                          <input
                            type="number"
                            className="w-full border border-slate-200 rounded-lg p-2.5 font-mono"
                            value={payAmount}
                            onChange={(e) => setPayAmount(parseFloat(e.target.value) || 0)}
                          />
                        </div>
                        <div className="space-y-1">
                          <label className="block text-slate-600 font-medium">Credit Card Number</label>
                          <input
                            type="text"
                            placeholder="4111 2222 3333 4444"
                            maxLength={19}
                            className="w-full border border-slate-200 rounded-lg p-2.5 font-mono"
                            value={cardNumber}
                            onChange={(e) => setCardNumber(e.target.value)}
                          />
                        </div>
                        <div className="grid grid-cols-2 gap-3">
                          <div className="space-y-1">
                            <label className="block text-slate-600 font-medium">Expiry</label>
                            <input
                              type="text"
                              placeholder="MM/YY"
                              maxLength={5}
                              className="w-full border border-slate-200 rounded-lg p-2.5 text-center font-mono"
                            />
                          </div>
                          <div className="space-y-1">
                            <label className="block text-slate-600 font-medium">CVV</label>
                            <input
                              type="password"
                              placeholder="***"
                              maxLength={3}
                              className="w-full border border-slate-200 rounded-lg p-2.5 text-center font-mono"
                            />
                          </div>
                        </div>
                      </div>
                      <div className="flex space-x-3 pt-4">
                        <button
                          onClick={() => setShowPayModal(false)}
                          className="flex-1 py-2.5 border border-slate-200 rounded-lg text-xs font-semibold text-slate-600 hover:bg-slate-50 transition"
                        >
                          Cancel
                        </button>
                        <button
                          onClick={handlePayment}
                          className="flex-1 py-2.5 bg-primary hover:bg-primary-600 text-white rounded-lg text-xs font-semibold shadow-sm transition"
                        >
                          Process Payment
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </motion.div>
            )}

          {activeTab === "registration" && (
  <motion.div
    key="student-registration-slips"
    initial={{ opacity: 0, y: 12 }}
    animate={{ opacity: 1, y: 0 }}
    exit={{ opacity: 0, y: -12 }}
    className="space-y-6"
  >
    {/* Top Action Bar (hidden when printing) */}
    <div className="flex flex-wrap items-start justify-between gap-3 print:hidden">
      <div>
        <h2 className="text-xl font-display font-bold text-slate-900 sm:text-2xl">
          Registration Slip
        </h2>
        <p className="mt-1 text-sm text-slate-500">
          Review your courses and credit hours before submitting to the Registrar.
        </p>
      </div>
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => void refreshRegistrationSlips()}
          disabled={loadingRegistrationSlips}
          className="rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm font-semibold text-slate-700 shadow-sm transition hover:bg-slate-50 disabled:opacity-50"
        >
          {loadingRegistrationSlips ? "Refreshing..." : "Refresh"}
        </button>
        {registrationSlips.length > 0 && (
          <button
            type="button"
            onClick={() => window.print()}
            className="rounded-xl bg-slate-900 px-3.5 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-slate-800"
          >
            Print / Download PDF
          </button>
        )}
      </div>
    </div>

    {(user as User & { semesterRegistrationLocked?: boolean }).semesterRegistrationLocked && (
      <div className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-sm text-amber-900 print:hidden">
        Registration for this semester is currently locked. An approved slip will unlock the matching semester.
      </div>
    )}

    {loadingRegistrationSlips && registrationSlips.length === 0 ? (
      <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500 shadow-sm">
        Loading registration slips...
      </div>
    ) : registrationSlips.length === 0 ? (
      <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center text-sm text-slate-500">
        Your department head has not sent a registration slip yet.
      </div>
    ) : (
      <div className="space-y-6">
        {registrationSlips.map((slip) => {
          const statusClasses =
            slip.status === "approved"
              ? "bg-emerald-50 text-emerald-700 border-emerald-200"
              : slip.status === "rejected"
                ? "bg-rose-50 text-rose-700 border-rose-200"
                : "bg-amber-50 text-amber-700 border-amber-200";

          return (
            <article
              key={slip.id}
className="w-full overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm print:mx-auto print:max-w-4xl print:border-slate-300 print:shadow-none"
            >
              {/* Official University Letterhead */}
              <div className="border-b-2 border-slate-900 bg-slate-50/70 px-6 py-5 sm:px-8">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-slate-500">
                      Mekdela Amba University
                    </p>
                    <h3 className="mt-1 text-lg font-display font-bold text-slate-900 sm:text-xl">
                      Official Course Registration Slip
                    </h3>
                    <p className="mt-0.5 text-xs text-slate-500">
                      Office of the Registrar · Student Information System
                    </p>
                  </div>
                  <div className="flex flex-col items-end gap-1.5">
                    <span
                      className={`inline-flex items-center rounded-full border px-3 py-1 text-xs font-bold capitalize ${statusClasses}`}
                    >
                      {slip.status.replace(/_/g, " ")}
                    </span>
                    <span className="text-[11px] font-medium text-slate-500">
                      Academic Year {slip.academicYear} · Semester {slip.semester}
                    </span>
                  </div>
                </div>
              </div>

              <div className="space-y-6 p-6 sm:p-8">
                {/* Student & Term Metadata Grid */}
                <div className="grid grid-cols-1 gap-4 rounded-lg border border-slate-100 bg-slate-50/80 p-4 sm:grid-cols-3">
                  <div>
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                      Academic Term
                    </p>
                    <p className="mt-0.5 text-sm font-semibold text-slate-900">
                      {slip.academicYear} · Semester {slip.semester}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                      Prepared By
                    </p>
                    <p className="mt-0.5 text-sm font-semibold capitalize text-slate-900">
                      {slip.deptHeadName || "Department Head"}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                      Student Name
                    </p>
                    <p className="mt-0.5 text-sm font-semibold text-slate-900">
                      {user?.fullName || user?.name || user?.username || "Student"}
                    </p>
                  </div>
                </div>

                {/* Courses Table */}
                <div className="overflow-x-auto rounded-lg border border-slate-200">
                  <table className="w-full border-collapse text-left text-sm">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-bold uppercase tracking-wider text-slate-600">
                        <th className="w-12 px-4 py-3">#</th>
                        <th className="w-36 px-4 py-3">Course Code</th>
                        <th className="px-4 py-3">Course Title</th>
                        <th className="w-32 px-4 py-3 text-right">Credit Hours</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {slip.items.map((item, idx) => (
                        <tr key={`${slip.id}-${item.courseId}`} className="hover:bg-slate-50/50">
                          <td className="px-4 py-3 text-slate-500">{idx + 1}</td>
                          <td className="px-4 py-3 font-mono text-xs font-bold uppercase text-slate-800">
                            {item.courseCode}
                          </td>
                          <td className="px-4 py-3 font-medium capitalize text-slate-800">
                            {item.courseTitle}
                          </td>
                          <td className="px-4 py-3 text-right font-semibold text-slate-800">
                            {item.creditHours}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr className="border-t-2 border-slate-200 bg-slate-50/90 font-bold text-slate-900">
                        <td colSpan={3} className="px-4 py-3 text-right text-xs uppercase tracking-wider text-slate-600">
                          Total Credit Hours
                        </td>
                        <td className="px-4 py-3 text-right text-sm">
                          {slip.totalCredits}
                        </td>
                      </tr>
                    </tfoot>
                  </table>
                </div>

                {/* Rejection Feedback */}
                {slip.status === "rejected" && slip.rejectionReason && (
                  <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-900">
                    <b>Registrar feedback:</b> {slip.rejectionReason}
                  </div>
                )}

                {/* Official Verification / Action Footer */}
                <div className="flex flex-wrap items-end justify-between gap-4 border-t border-slate-200 pt-5">
                  <div className="text-xs text-slate-500">
                    {slip.status === "approved" ? (
                      <p className="font-medium text-emerald-700">
                        ✓ Electronically approved and verified via MAU Smart Campus.
                      </p>
                    ) : (
                      <p>Student Signature: _________________________</p>
                    )}
                    <p className="mt-1">
                      Department Head: <span className="font-medium capitalize text-slate-700">{slip.deptHeadName || "Department Head"}</span>
                    </p>
                  </div>

                  <div className="flex items-center gap-3 print:hidden">
                    {slip.status === "submitted_to_student" && (
                      <button
                        type="button"
                        onClick={() => void submitSlipToRegistrar(slip)}
                        disabled={submittingSlipId === slip.id}
                        className="rounded-xl bg-primary px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:opacity-95 disabled:opacity-50"
                      >
                        {submittingSlipId === slip.id
                          ? "Submitting..."
                          : "Verify and submit to Registrar"}
                      </button>
                    )}
                  </div>
                </div>
              </div>
            </article>
          );
        })}
      </div>
    )}
  </motion.div>
)}
            {/* DIGITAL CLEARANCE: the full Clearance System embedded edge-to-edge */}
            {activeTab === "clearance" && (
              <motion.div
                key="student-clearance-tab"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                className="flex flex-col"
              >
                {!clearanceFullscreen && (
                  <div className="flex items-center justify-between gap-3 px-3.5 sm:px-6 md:px-8 py-3 bg-slate-50">
                    <div className="min-w-0">
                      <h2 className="text-lg sm:text-2xl font-display font-bold text-slate-900 truncate">
                        Digital Clearance
                      </h2>
                      <p className="text-slate-500 text-[11px] sm:text-sm hidden sm:block">
                        The full University Clearance System, running inside Smart Campus.
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        onClick={() => setClearanceFullscreen(true)}
                        className="inline-flex items-center space-x-1.5 bg-primary hover:bg-primary-600 text-white px-3 py-2 rounded-lg text-xs font-semibold transition"
                      >
                        <Maximize2 className="w-3.5 h-3.5" />
                        <span>Full screen</span>
                      </button>
                      <button
                        onClick={openClearancePortal}
                        className="hidden sm:block bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 px-3 py-2 rounded-lg text-xs font-semibold transition"
                      >
                        Open in new tab
                      </button>
                    </div>
                  </div>
                )}

                {/* One wrapper + one iframe: switching to full screen only changes classes, so the
                    Clearance session is NOT reloaded. */}
                <div
                  ref={clearanceFrameRef}
                  className={
                    clearanceFullscreen
                      ? "fixed inset-0 z-[70] bg-white flex flex-col"
                      : "w-full bg-white border-t border-slate-200"
                  }
                >
                  {clearanceFullscreen && (
                    <div
                      className="flex items-center justify-between gap-3 bg-[#071526] text-white px-3 pb-2 shrink-0"
                      style={{ paddingTop: "calc(env(safe-area-inset-top, 0px) + 0.5rem)" }}
                    >
                      <button
                        onClick={() => setClearanceFullscreen(false)}
                        className="inline-flex items-center space-x-1.5 px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-semibold transition"
                      >
                        <ArrowLeft className="w-4 h-4" />
                        <span>Back to Smart Campus</span>
                      </button>
                      <span className="text-xs font-semibold truncate">Digital Clearance</span>
                    </div>
                  )}
                  <iframe
                    title="University Clearance System"
                    src={clearancePortalSrc}
                    className={clearanceFullscreen ? "w-full flex-1 border-0 block" : "w-full border-0 block"}
                    style={
                      clearanceFullscreen
                        ? { minHeight: 0 }
                        : { height: clearanceHeight ?? "calc(100dvh - 200px)" }
                    }
                    allow="clipboard-write; fullscreen"
                  />
                </div>
              </motion.div>
            )}

            {activeTab === "copilot" && (
              <motion.div
                key="student-copilot-tab"
                initial={{ opacity: 0, y: 15 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -15 }}
              >
<SmartAICopilot
  user={user}
  courses={courses}
  grades={getMyGrades()}
  examAttempts={examAttempts}
  assignments={assignments}   // 👈 Add
  submissions={submissions}   // 👈 Add
/>
              </motion.div>
            )}

            {activeTab === "dormitory" && (
              <motion.div
                key="student-dormitory-tab"
                initial={{ opacity: 0, y: 15 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -15 }}
                className="space-y-6"
              >
                <DormitoryManagement user={user} />
              </motion.div>
            )}

            {activeTab === "facilities" && (
              <motion.div
                key="student-facilities-tab"
                initial={{ opacity: 0, y: 15 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -15 }}
              >
                <div className="space-y-6">
                  <h2 className="font-serif font-bold text-xl text-slate-900 flex items-center space-x-2">
                    <Cpu className="w-5 h-5 text-primary" />
                    <span>Lab Availability &amp; Timetable</span>
                  </h2>

                  {loadingStudentFacilities ? (
                    <div className="text-center py-8 text-xs text-slate-400 bg-white rounded-2xl border border-slate-200">
                      Loading facilities…
                    </div>
                  ) : studentFacilities.length === 0 ? (
                    <div className="text-center py-8 text-xs text-slate-400 bg-white rounded-2xl border border-slate-200">
                      No facilities are available.
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                      {studentFacilities.map((facility: any) => (
                        <div
                          key={facility.id ?? facility.facility_code}
                          className="p-5 rounded-2xl bg-white border border-slate-200 shadow-xs space-y-3"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <span className="px-2.5 py-0.5 rounded-md text-[10px] font-mono font-bold bg-cyan-50 text-cyan-700 border border-cyan-200">
                              {facility.facility_code ?? "—"}
                            </span>
                            {facility.is_active === false ? (
                              <span className="text-[11px] font-bold text-rose-600">Inactive</span>
                            ) : (
                              <span className="text-[11px] font-bold text-emerald-600">Active</span>
                            )}
                          </div>
                          <div>
                            <h4 className="font-serif font-bold text-sm text-slate-900">
                              {facility.name ?? "Unnamed facility"}
                            </h4>
                            <p className="text-xs text-slate-500 mt-1">
                              {[facility.building, facility.room_number].filter(Boolean).join(" · ") || "Room details unavailable"}
                            </p>
                          </div>
                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 pt-2 border-t border-slate-100">
                            <span>{facility.facility_type ?? "Facility"}</span>
                            <span className="font-semibold text-primary">{facility.campus ?? "Campus unavailable"}</span>
                          </div>
                          {Number(facility.capacity ?? 0) > 0 && (
                            <p className="text-xs text-slate-500">Capacity: {facility.capacity}</p>
                          )}
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="space-y-3">
                    <h4 className="font-serif font-bold text-base text-slate-900 flex items-center space-x-2">
                      <Calendar className="w-5 h-5 text-primary" />
                      <span>Confirmed Facility Schedules &amp; Passes</span>
                    </h4>

                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 bg-white p-3 rounded-2xl border border-slate-200">
                      <label className="text-xs text-slate-600">
                        <span className="block mb-1 font-bold">Instructor</span>
                        <select
                          value={facilityInstructorFilter}
                          onChange={(event) => setFacilityInstructorFilter(event.target.value)}
                          className="w-full rounded-lg border border-slate-200 px-2.5 py-2 text-xs"
                        >
                          <option value="ALL">All instructors</option>
                          {facilityInstructorOptions.map((name) => (
                            <option key={name} value={name}>{name}</option>
                          ))}
                        </select>
                      </label>
                      <label className="text-xs text-slate-600">
                        <span className="block mb-1 font-bold">Course</span>
                        <select
                          value={facilityCourseFilter}
                          onChange={(event) => setFacilityCourseFilter(event.target.value)}
                          className="w-full rounded-lg border border-slate-200 px-2.5 py-2 text-xs"
                        >
                          <option value="ALL">All courses</option>
                          {facilityCourseOptions.map((course) => (
                            <option key={course} value={course}>{course}</option>
                          ))}
                        </select>
                      </label>
                      <label className="text-xs text-slate-600">
                        <span className="block mb-1 font-bold">Lab / Room</span>
                        <select
                          value={facilityRoomFilter}
                          onChange={(event) => setFacilityRoomFilter(event.target.value)}
                          className="w-full rounded-lg border border-slate-200 px-2.5 py-2 text-xs"
                        >
                          <option value="ALL">All labs & rooms</option>
                          {facilityRoomOptions.map((room) => (
                            <option key={room} value={room}>{room}</option>
                          ))}
                        </select>
                      </label>
                      <label className="text-xs text-slate-600">
                        <span className="block mb-1 font-bold">Day / Date</span>
                        <input
                          type="date"
                          value={facilityDateFilter}
                          onChange={(event) => setFacilityDateFilter(event.target.value)}
                          className="w-full rounded-lg border border-slate-200 px-2.5 py-2 text-xs"
                        />
                      </label>
                      <div className="flex items-end">
                        <button
                          type="button"
                          onClick={() => {
                            setFacilityInstructorFilter("ALL");
                            setFacilityCourseFilter("ALL");
                            setFacilityRoomFilter("ALL");
                            setFacilityDateFilter("");
                          }}
                          className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50"
                        >
                          Reset filters
                        </button>
                      </div>
                    </div>

                    {loadingStudentFacilities ? (
                      <div className="text-center py-8 text-xs text-slate-400 bg-white rounded-2xl border border-slate-200">
                        Loading reservations…
                      </div>
                    ) : filteredStudentFacilityBookings.length === 0 ? (
                      <div className="text-center py-8 text-xs text-slate-400 bg-white rounded-2xl border border-slate-200">
                        No reservations match the current filters.
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 gap-3">
                        {filteredStudentFacilityBookings.map((booking: any) => (
                          <div
                            key={booking.id}
                            className="p-4 sm:p-5 rounded-2xl bg-white border border-slate-200 shadow-xs"
                          >
                            <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
                              <div className="space-y-1.5">
                                <p className="font-bold text-sm text-slate-900">
                                  {getBookingRoomName(booking)}
                                </p>
                                <p className="text-xs text-slate-600">
                                  <span className="font-bold">Purpose / Course:</span>{" "}
                                  {booking.department || booking.purpose
                                    ? [booking.department, booking.purpose].filter(Boolean).join(" · ")
                                    : "Not specified"}
                                </p>
                                <p className="text-xs text-slate-600">
                                  <span className="font-bold">Booked by:</span>{" "}
                                  {booking.requester_name ?? booking.requested_by_name ?? booking.bookedBy ?? "Instructor"}
                                </p>
                              </div>
                              <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500">
                                <span className="flex items-center space-x-1">
                                  <Calendar className="w-3.5 h-3.5 text-primary" />
                                  <span>{booking.date ?? "Date unavailable"}</span>
                                </span>
                                {(booking.start_time || booking.startTime) && (
                                  <span className="flex items-center space-x-1">
                                    <Clock className="w-3.5 h-3.5 text-cyan-600" />
                                    <span>
                                      {booking.start_time ?? booking.startTime}
                                      {" - "}
                                      {booking.end_time ?? booking.endTime ?? "—"}
                                    </span>
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </motion.div>
            )}

            {activeTab === "alerts" && (
              <motion.div
                key="student-alerts-tab"
                initial={{ opacity: 0, y: 15 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -15 }}
              >
                <SmartCampusAlerts user={user} />
              </motion.div>
            )}

            {/* ===== CLINIC TAB — RENDER BLOCK (ADDED) ===== */}
            {activeTab === "clinic" && (
              <motion.div
                key="student-clinic-tab"
                initial={{ opacity: 0, y: 15 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -15 }}
              >
                <div className="space-y-4">
                  <div className="flex items-center justify-between bg-white border border-slate-200 rounded-xl p-4">
                    <div>
                      <h3 className="font-bold text-slate-800 flex items-center gap-2">
                        <HeartPulse className="w-5 h-5 text-teal-700" />
                        MAU CareSync — Student Clinic Portal
                      </h3>
                      <p className="text-xs text-slate-500">
                        Digital health pass, queue status, exam excuses, and self-service.
                      </p>
                    </div>
                    <a
                      href={`${CARESYNC_PORTAL_URL}/?studentId=${encodeURIComponent(user.studentId || "")}${clinicSsoToken ? `&token=${encodeURIComponent(clinicSsoToken)}` : ""}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-3 py-2 bg-teal-700 hover:bg-teal-800 text-white text-xs font-semibold rounded-lg"
                    >
                      Open in new tab
                    </a>
                  </div>

                  <iframe
                    src={`${CARESYNC_PORTAL_URL}/?studentId=${encodeURIComponent(user.studentId || "")}${clinicSsoToken ? `&token=${encodeURIComponent(clinicSsoToken)}` : ""}`}
                    title="MAU CareSync Student Portal"
                    className="w-full rounded-xl border border-slate-200 bg-white"
                    style={{ height: "calc(100vh - 220px)", minHeight: 600, border: "none" }}
                  />
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </main>
      </div>

      {/* ACTIVE EXAM OVERLAY */}
      {currentExam && (() => {
        const total = currentExam.questions.length;
        const answered = Object.keys(examAnswers).length;
        const completedPct = total > 0 ? Math.round((answered / total) * 100) : 0;
        const q = currentExam.questions[examCurrentIndex];
        const isLast = examCurrentIndex === total - 1;
        const isFirst = examCurrentIndex === 0;

        const goTo = (i: number) => {
          if (i < 0 || i >= total) return;
          setExamCurrentIndex(i);
        };

        return (
          <div className="fixed inset-0 z-50 bg-[#eef6f1] overflow-y-auto print:hidden">
            <div className="max-w-6xl mx-auto p-4 sm:p-6 md:p-8">

              <div className="bg-white rounded-2xl shadow-sm border border-emerald-100 px-4 sm:px-6 py-4 mb-5">
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 items-center">

                  <div className="border-l-0 sm:border-l-0 lg:border-r border-slate-200 lg:pr-6">
                    <p className="text-[11px] font-bold uppercase tracking-wide text-slate-700 mb-1">Exam Type</p>
                    <div className="flex items-center space-x-2 text-slate-800">
                      <Clock className="w-4 h-4" />
                      <span className="text-sm font-semibold">
                        {currentExam.examTitle?.includes("Final")
                          ? "Final Exam"
                          : currentExam.examTitle?.includes("Quiz")
                            ? "Quiz"
                            : "Model Test"}
                      </span>
                    </div>
                  </div>

                  <div className="lg:border-r border-slate-200 lg:pr-6">
                    <p className="text-[11px] font-bold uppercase tracking-wide text-slate-700 mb-1">Subject</p>
                    <div className="flex items-center space-x-2 text-slate-800">
                      <BookOpen className="w-4 h-4" />
                      <span className="text-sm font-semibold truncate">{currentExam.courseTitle}</span>
                    </div>
                  </div>

                  <div className="lg:pr-6">
                    <div className="flex items-center justify-between mb-2">
                      <span className="text-[11px] font-bold uppercase tracking-wide text-slate-700">
                        Completed ({answered}/{total})
                      </span>
                      <span className="text-[11px] font-bold text-emerald-700">{completedPct}%</span>
                    </div>
                    <div className="w-full h-1.5 bg-slate-200 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-emerald-600 transition-all duration-300"
                        style={{ width: `${completedPct}%` }}
                      />
                    </div>
                  </div>

                  <div className="flex lg:justify-end">
                    <button
                      onClick={submitExamManual}
                      className="bg-[#2fa47a] hover:bg-[#288f6b] text-white px-6 py-2.5 rounded-full text-sm font-semibold shadow-sm transition w-full lg:w-auto"
                    >
                      Submit Answer
                    </button>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">

                <div className="lg:col-span-2 space-y-5">
                  {isQuestionsBlurred && (
                    <div className="bg-red-50 border border-red-200 p-4 rounded-xl">
                   <p className="text-sm font-bold text-red-800">⚠️ Your questions are temporarily hidden.</p>
                      <p className="text-xs text-red-700 mt-1">
                        Please return your face to the center of the camera to resume the exam.
                      </p>
                    </div>
                  )}

                  <div
                    className={`transition-all duration-500 ${isQuestionsBlurred ? "blur-md pointer-events-none select-none" : ""
                      }`}
                  >
                    <div className="bg-white rounded-2xl shadow-sm border border-emerald-100 p-5 sm:p-8">
                      <span className="inline-block text-[11px] font-semibold text-slate-600 bg-slate-100 px-3 py-1 rounded-full mb-5">
                        Question : {examCurrentIndex + 1}
                      </span>

                      <div className="flex items-start justify-between gap-4 mb-6">
                        <h2 className="text-xl sm:text-2xl font-bold text-slate-900 leading-snug flex-1">
                          {q?.questionText}
                        </h2>
                        <span className="text-[11px] font-mono bg-amber-50 text-amber-700 border border-amber-200 px-2.5 py-1 rounded-full font-bold shrink-0">
                          {q?.marks} Marks
                        </span>
                      </div>

                      {q?.questionType === "short_answer" ? (
                        <textarea
                          rows={5}
                          className="w-full border border-slate-200 focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20 rounded-xl p-3 text-sm"
                          placeholder="Type your response here..."
                          value={examAnswers[examCurrentIndex] || ""}
                          onChange={(e) => handleSelectAnswer(examCurrentIndex, e.target.value)}
                        />
                      ) : (
                        <div className="space-y-3">
                          {(q?.options || []).map((opt, optIdx) => {
                            const letter = String.fromCharCode(65 + optIdx);
                            const selected = examAnswers[examCurrentIndex] === opt;
                            return (
                              <button
                                key={optIdx}
                                onClick={() => handleSelectAnswer(examCurrentIndex, opt)}
                                className={`w-full flex items-center text-left rounded-xl border-2 transition group ${selected
                                    ? "border-[#5b5bd6] bg-[#5b5bd6] text-white"
                                    : "border-slate-200 bg-white text-slate-800 hover:border-[#5b5bd6]/50"
                                  }`}
                              >
                                <span
                                  className={`w-11 h-11 flex items-center justify-center font-bold text-sm rounded-l-lg border-r-2 shrink-0 ${selected
                                      ? "bg-white/15 border-white/20 text-white"
                                      : "bg-slate-50 border-slate-200 text-slate-700"
                                    }`}
                                >
                                  {letter}
                                </span>
                                <span className="px-4 py-3 text-sm font-medium flex-1">{opt}</span>
                                {selected && <Check className="w-4 h-4 mr-4 shrink-0" />}
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      onClick={() => goTo(0)}
                      disabled={isFirst}
                      className="px-4 py-2 bg-white border border-slate-200 rounded-lg text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                    >
                      First
                    </button>
                    <button
                      onClick={() => goTo(examCurrentIndex - 1)}
                      disabled={isFirst}
                      className="px-4 py-2 bg-white border border-slate-200 rounded-lg text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                    >
                      Back
                    </button>
                    <span className="px-4 py-2 bg-[#5b5bd6] text-white rounded-lg text-xs font-bold">
                      {examCurrentIndex + 1} / {total}
                    </span>
                    <button
                      onClick={() => goTo(examCurrentIndex + 1)}
                      disabled={isLast}
                      className="px-4 py-2 bg-white border border-slate-200 rounded-lg text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                    >
                      Next
                    </button>
                    <button
                      onClick={() => goTo(total - 1)}
                      disabled={isLast}
                      className="px-4 py-2 bg-white border border-slate-200 rounded-lg text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                    >
                      Last
                    </button>
                  </div>
                </div>

                <div className="space-y-5">
                  <WebcamMonitor
                    onEventDetected={async (type, details) => {
                      if (!currentAttemptId) return;
                      try {
                        await CampusDatabase.logMonitoringEvent({
                          attempt: currentAttemptId,
                          event_type: type,
                          details: details
                        });
                      } catch (err) {
                        console.error("Failed to log monitoring event", err);
                      }
                    }}
                    onResolved={() => setIsQuestionsBlurred(false)}
                    onCriticalWarning={() => setIsQuestionsBlurred(true)}
                  />

                  <div className="bg-white rounded-2xl shadow-sm border border-emerald-100 p-6 flex flex-col items-center">
                    <div className="relative w-32 h-32">
                      <svg className="w-32 h-32 -rotate-90" viewBox="0 0 120 120">
                        <circle cx="60" cy="60" r="52" fill="none" stroke="#e2e8f0" strokeWidth="8" />
                        <circle
                          cx="60" cy="60" r="52"
                          fill="none"
                          stroke="#2fa47a"
                          strokeWidth="8"
                          strokeLinecap="round"
                          strokeDasharray={`${2 * Math.PI * 52}`}
                          strokeDashoffset={
                            2 * Math.PI * 52 *
                            (1 - examTimeRemaining / Math.max(1, currentExam.durationMinutes * 60))
                          }
                          className="transition-all duration-1000 ease-linear"
                        />
                      </svg>
                      <div className="absolute inset-0 flex items-center justify-center">
                        <span className="text-xl font-bold text-slate-800 font-mono">
                          {formatTime(examTimeRemaining)}
                        </span>
                      </div>
                    </div>
                    <p className="text-xs text-slate-500 mt-3">Timer Remaining:</p>
                  </div>

                  <div className="bg-white rounded-2xl shadow-sm border border-emerald-100 p-5">
                    <button
                      onClick={() => goTo(examCurrentIndex)}
                      className="w-full mb-3 px-4 py-2 bg-[#5b5bd6] hover:bg-[#4a4ac2] text-white rounded-full text-xs font-semibold"
                    >
                      View Bookmarked
                    </button>
                    <button
                      onClick={() => {
                        const firstUnanswered = currentExam.questions.findIndex(
                          (_, i) => examAnswers[i] === undefined
                        );
                        if (firstUnanswered >= 0) goTo(firstUnanswered);
                      }}
                      className="w-full mb-3 px-4 py-2 bg-white border border-slate-200 rounded-full text-xs font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      View Un Answered
                    </button>
                    <button
                      onClick={submitExamManual}
                      className="w-full mb-4 px-4 py-2 bg-white border border-slate-200 rounded-full text-xs font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      Save for Revision
                    </button>

                    <div className="flex flex-wrap gap-1.5 justify-center">
                      {currentExam.questions.map((_, idx) => {
                        const isAnswered = examAnswers[idx] !== undefined;
                        const isActive = idx === examCurrentIndex;
                        return (
                          <button
                            key={idx}
                            onClick={() => goTo(idx)}
                            className={`w-8 h-8 rounded-md text-xs font-bold transition ${isActive
                                ? "bg-[#5b5bd6] text-white"
                                : isAnswered
                                  ? "bg-emerald-100 text-emerald-700 border border-emerald-200"
                                  : "bg-slate-100 text-slate-600 border border-slate-200"
                              }`}
                          >
                            {idx + 1}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      <ExamResultsModal
        exam={exams.find((e) => e.id === viewingAttempt?.examId) ?? null}
        attempt={viewingAttempt}
        onClose={() => setViewingAttempt(null)}
      />

      {showFaceCapture && (
        <FaceCaptureModal
          isOpen={showFaceCapture}
          onClose={() => {
            setShowFaceCapture(false);
          }}
          onCapture={async (base64Image) => {
            try {
              await CampusDatabase.uploadAvatar(user.id, base64Image);
              setLocalAvatarUrl(base64Image);
              setShowFaceCapture(false);
              if (pendingExam) {
                setShowVerification(true);
              }
            } catch (err: any) {
              console.error("AVATAR UPLOAD FAILED:", {
                name: err?.name,
                message: err?.message,
                code: err?.code,
                status: err?.response?.status,
                data: err?.response?.data,
              });
              toast.error("Failed to save photo", {
                description: err?.message || err?.response?.data?.detail || "Unknown error",
              });
            }
          }}
        />
      )}
      {showVerification && pendingExam && (localAvatarUrl || user.avatarUrl) && (
        <FaceVerificationModal
          isOpen={showVerification}
          savedPhotoUrl={localAvatarUrl || user.avatarUrl || ""}
          onVerified={async () => {
            const examToStart = pendingExam;
            setShowVerification(false);
            setPendingExam(null);
            if (!examToStart) {
              toast.error("No exam selected", {
                description: "Please click Start Examination again.",
              });
              return;
            }
            await startExam(examToStart);
          }}
          onFailed={(reason) => {
            toast.error("Verification failed", {
              description: `${reason} — You cannot take this exam. Please contact your instructor.`,
              duration: 8000,
            });
            setShowVerification(false);
            setPendingExam(null);
          }}
          onClose={() => {
            setShowVerification(false);
            setPendingExam(null);
          }}
        />
      )}
      {openReaderResource && (
        <ResourceReader
          resource={openReaderResource}
          initialProgress={
            readingList.findItem(openReaderResource.id)?.progressPercent ?? 0
          }
          initialLocation={
            readingList.findItem(openReaderResource.id)?.lastLocation
          }
          onClose={closeLibraryReader}
          onProgress={(percent, location) => {
            readingList.updateProgress(
              openReaderResource.id,
              percent,
              location
            );
          }}
          onMarkFinished={() => {
            readingList.markFinished(openReaderResource.id);
          }}
        />
      )}
      <AcademicFooter />

      {/* ── Confirm Dialog (mounts modals for exam submit / enrollment override) ── */}
      <ConfirmDialog
        open={confirmState.open}
        title={confirmState.title}
        description={confirmState.description}
        confirmLabel={confirmState.confirmLabel}
        variant={
          confirmState.variant === "default"
            ? "primary"
            : (confirmState.variant as "danger" | "warning" | "primary" | undefined)
        }
        onConfirm={confirmState.onConfirm}
        onCancel={closeConfirm}
      />
    </div>
  );
}
