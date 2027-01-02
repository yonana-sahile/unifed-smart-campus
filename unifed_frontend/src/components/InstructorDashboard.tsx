import { useState, useEffect, useRef, ChangeEvent, FormEvent } from "react";
import {
  User, Course, CourseMaterial, Announcement, Assignment, Submission, Exam, ExamAttempt, Grade, Question,
  MaterialInventoryItem, MaterialRequisition,
  MMSDepartment,
  MMSItemCategory, CourseSchedule, AcademicCalendarEvent
} from "../types";
import { CampusDatabase } from "../services/api";
import { UniversityTopBar, AcademicFooter, UniversitySeal } from "./UniversityHeader";
import { SmartCampusFacilities } from "./SmartCampusFacilities";
import { SmartCampusAlerts } from "./SmartCampusAlerts";
import { CourseMaterialModal } from "./CourseMaterialModal";
import { ExamSubmissionsModal } from "./ExamSubmissionsModal";
import { downloadCourseMaterial } from "../utils/fileDownloader";
import { notify } from "../utils/notify";
import { ConfirmDialog } from "./ConfirmDialog";
import { DashboardTab } from "./DashboardTab";
import { useInstructorNotifications } from "../hooks/useInstructorNotifications";
import {
  BookOpen, FileText, PlusCircle, Award, AlertTriangle, Users, Volume2, Calendar, CheckCircle2,
  ChevronRight, Activity, BrainCircuit, Sparkles, Send, Trash, Layout, Check, Shield, Cpu,
  Radio, Video, Clock, Upload, Eye, Download, Play, Pause, HelpCircle, CheckCircle, FileUp,
  FilePlus, Copy, Rocket, CheckSquare, Layers, Search, Filter, Plus, ListChecks, X,
  Package, Boxes, Printer
} from "lucide-react";
import { motion, AnimatePresence } from "motion/react";
import { InstructorZoomManager } from "./InstructorZoomManager";
import { InstructorAttendanceManager } from "./InstructorAttendanceManager";

interface InstructorDashboardProps {
  user: User;
  onLogout: () => void;
}

type ConfirmAction =
  | { kind: "delete-material"; materialId: string; title: string }
  | { kind: "delete-exam"; examId: string; title: string }
  | { kind: "override-attendance"; gradeId: string; studentName: string }
  | { kind: "toggle-exam-push"; examId: string; examTitle: string; nextPushed: boolean }
  | null;

export default function InstructorDashboard({ user, onLogout }: InstructorDashboardProps) {
  const [activeTab, setActiveTab] = useState<"dashboard" | "materials" | "assignments" | "exams" | "grades" | "attendance" | "analytics" | "facilities" | "alerts" | "zoom" | "store_requisitions">("dashboard");
  const [isMobileNavOpen, setIsMobileNavOpen] = useState(false);
  const [courses, setCourses] = useState<Course[]>([]);
  const [materials, setMaterials] = useState<CourseMaterial[]>([]);
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  const [calendarEvents, setCalendarEvents] = useState<AcademicCalendarEvent[]>([]);
  const [courseSchedules, setCourseSchedules] = useState<CourseSchedule[]>([]);
  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [submissions, setSubmissions] = useState<Submission[]>([]);
  const [exams, setExams] = useState<Exam[]>([]);
  const [grades, setGrades] = useState<Grade[]>([]);
  const [examAttempts, setExamAttempts] = useState<ExamAttempt[]>([]);

  const [selectedCourseId, setSelectedCourseId] = useState<string>("");

  const [newMaterialTitle, setNewMaterialTitle] = useState("");
  const [newMaterialType, setNewMaterialType] = useState<"PDF" | "Video" | "Document" | "Slide">("PDF");
  const [newMaterialDesc, setNewMaterialDesc] = useState("");
  const [newMaterialFileName, setNewMaterialFileName] = useState("");
  const [newMaterialFileSize, setNewMaterialFileSize] = useState("");
  const [newMaterialFileData, setNewMaterialFileData] = useState("");
  const [newMaterialChapter, setNewMaterialChapter] = useState("");
  const [previewMaterial, setPreviewMaterial] = useState<CourseMaterial | null>(null);
  const [materialFilterFormat, setMaterialFilterFormat] = useState<string>("ALL");
  const [showUploadMaterial, setShowUploadMaterial] = useState(false);

  const [newAnnounceTitle, setNewAnnounceTitle] = useState("");
  const [newAnnounceContent, setNewAnnounceContent] = useState("");

  const [newAssignTitle, setNewAssignTitle] = useState("");
  const [newAssignDueDate, setNewAssignDueDate] = useState("2026-07-15T23:59");
  const [newAssignDesc, setNewAssignDesc] = useState("");
  const [showCreateAssignment, setShowCreateAssignment] = useState(false);
  const [newAssignAttachment, setNewAssignAttachment] = useState<File | null>(null);
  const newAssignAttachmentRef = useRef<HTMLInputElement | null>(null);

  const [examSubTab, setExamSubTab] = useState<"author" | "manage" | "ai">("author");
  const [authorExamTitle, setAuthorExamTitle] = useState("");
  const [authorExamCategory, setAuthorExamCategory] = useState<"MID_EXAM" | "FINAL_EXAM" | "QUIZ" | "PRACTICE">("MID_EXAM");
  const [authorExamDuration, setAuthorExamDuration] = useState<number>(30);
  const [authorExamInstructions, setAuthorExamInstructions] = useState("Answer all questions carefully. The countdown timer runs in real-time. Continuous auto-save is enabled.");
  const [authorQuestions, setAuthorQuestions] = useState<Question[]>([
    {
      questionText: "What is the primary architectural purpose of an API Gateway in distributed university platforms?",
      questionType: "MCQ",
      options: [
        "Unified request routing, SSL termination, and rate limiting",
        "Disabling all client credentials and authentication",
        "Storing monolithic frontend HTML directly in database",
        "Bypassing network security firewalls without SSL"
      ],
      correctAnswer: "Unified request routing, SSL termination, and rate limiting",
      marks: 5
    },
    {
      questionText: "True or False: In Mekdela Amba University grading policy, continuous assessment accounts for 50% of the course grade.",
      questionType: "TF",
      options: ["True", "False"],
      correctAnswer: "True",
      marks: 5
    },
    {
      questionText: "Which database index structure provides logarithmic time complexity O(log N) for equality and range queries?",
      questionType: "MCQ",
      options: [
        "B-Tree Index",
        "Linear Linked List",
        "Unsorted Heap Array",
        "Random Shuffle Buffer"
      ],
      correctAnswer: "B-Tree Index",
      marks: 5
    },
    {
      questionText: "Which HTTP status code signifies that an asynchronous transaction or batch job has been accepted for processing but is not yet completed?",
      questionType: "MCQ",
      options: [
        "202 Accepted",
        "200 OK",
        "301 Moved Permanently",
        "400 Bad Request"
      ],
      correctAnswer: "202 Accepted",
      marks: 5
    }
  ]);
  const [selectedExamForSubmissions, setSelectedExamForSubmissions] = useState<Exam | null>(null);

  const [newExamTitle, setNewExamTitle] = useState("");
  const [newExamDuration, setNewExamDuration] = useState(45);
  const [newExamInstructions, setNewExamInstructions] = useState("");

  const [smartTopic, setSmartTopic] = useState("");
  const [smartQty, setSmartQty] = useState(4);
  const [smartDifficulty, setSmartDifficulty] = useState("Medium");
  const [generatingExam, setGeneratingExam] = useState(false);
  const [generatedQuestions, setGeneratedQuestions] = useState<any[]>([]);

  const [attendanceDate, setAttendanceDate] = useState(new Date().toISOString().split("T")[0]);
  const [attendanceMap, setAttendanceMap] = useState<{ [studentId: string]: boolean }>({
    "U_ST01": true,
    "U_ST02": true,
    "U_ST03": false
  });

  const [attendanceRecords, setAttendanceRecords] = useState<any[]>([]);
  const [editingAttendance, setEditingAttendance] = useState<any | null>(null);
  const [attendedInput, setAttendedInput] = useState(0);
  const [totalInput, setTotalInput] = useState(1);

  const [selectedSubmission, setSelectedSubmission] = useState<Submission | null>(null);
  const [gradingScore, setGradingScore] = useState<number>(0);
  const [gradingFeedback, setGradingFeedback] = useState("");

  const [analyzingStudentId, setAnalyzingStudentId] = useState<string>("");
  const [analyticsResult, setAnalyticsResult] = useState<any>(null);
  const [calculatingPredictor, setCalculatingPredictor] = useState(false);

  const [studentOptions, setStudentOptions] = useState<
    { id: string; studentId: string; name: string }[]
  >([]);
  const [loadingStudents, setLoadingStudents] = useState(false);

  // ✅ Store Requisitions State
  const [storeCatalog, setStoreCatalog] = useState<MaterialInventoryItem[]>([]);
  const [storeDepartments, setStoreDepartments] = useState<MMSDepartment[]>([]);
  const [storeCategories, setStoreCategories] = useState<MMSItemCategory[]>([]);
  const [myStoreRequisitions, setMyStoreRequisitions] = useState<MaterialRequisition[]>([]);
  const [showNewRequisitionModal, setShowNewRequisitionModal] = useState(false);
  const [activeRequisitionVoucher, setActiveRequisitionVoucher] = useState<MaterialRequisition | null>(null);

  // New Requisition Form State
  const [reqPurpose, setReqPurpose] = useState("Course Lab Practical Sessions & Hardware Prototyping");
  const [reqUrgency, setReqUrgency] = useState<"ROUTINE" | "URGENT" | "CRITICAL">("ROUTINE");
  const [reqSelectedItemId, setReqSelectedItemId] = useState("");
  const [reqDepartment, setReqDepartment] = useState(user.department || "");
  const [reqCategory, setReqCategory] = useState("ALL");
  const [reqItemQty, setReqItemQty] = useState<number>(5);
  const [reqRemarks, setReqRemarks] = useState("");
  const [reqSubmitting, setReqSubmitting] = useState(false);

  // ✅ unified confirm dialog state
  const [confirmAction, setConfirmAction] = useState<ConfirmAction>(null);
  const [confirmLoading, setConfirmLoading] = useState(false);

  // ✅ Phase 1C: real notifications from real data
  const { notifications, markAsRead, markAllAsRead } = useInstructorNotifications({
    userId: user.id,
    submissions,
    grades,
    exams,
    examAttempts,
    attendanceRecords,
  });

  // ✅ FIX: safely filter this instructor's / department's requisitions
  const filterMyRequisitions = (list: any): MaterialRequisition[] => {
    const arr: any[] = Array.isArray(list) ? list : [];
    const dept = (user.department || "").trim().toLowerCase();
    return arr.filter(
      (r: any) =>
        String(r?.requesterId ?? "") === String(user.id) ||
        (Boolean(dept) && String(r?.department ?? "").toLowerCase() === dept)
    );
  };

  // ✅ FIX: getInventoryItems() returns a Promise — always await it
  const refreshStoreData = async () => {
    try {
      const [reqData, catalogData, departmentData, categoryData] = await Promise.all([
        Promise.resolve(CampusDatabase.getMaterialRequisitions()).catch(() => []),
        Promise.resolve(CampusDatabase.getInventoryItems()).catch(() => []),
        Promise.resolve(CampusDatabase.getMMSDepartments()).catch(() => []),
        Promise.resolve(CampusDatabase.getMMSItemCategories()).catch(() => []),
      ]);
      setMyStoreRequisitions(filterMyRequisitions(reqData));
      setStoreCatalog(Array.isArray(catalogData) ? (catalogData as MaterialInventoryItem[]) : []);
      const activeDepartments = (Array.isArray(departmentData) ? departmentData : []).filter((entry: MMSDepartment) => entry.isActive);
      setStoreDepartments(activeDepartments);
      setStoreCategories((Array.isArray(categoryData) ? categoryData : []).filter((entry: MMSItemCategory) => entry.isActive));
      const matchingDepartment = activeDepartments.find((entry: MMSDepartment) =>
        [entry.code, entry.name].some((value) => value.trim().toLowerCase() === (user.department || "").trim().toLowerCase())
      );
      if (matchingDepartment) setReqDepartment(matchingDepartment.code);
    } catch (err) {
      console.error("❌ [refreshStoreData] failed:", err);
    }
  };

  const availableStoreCatalog = storeCatalog.filter((item) =>
    (item.department === reqDepartment || storeDepartments.some((department) => department.code === item.department && department.isShared))
      && storeCategories.some((category) => category.code === item.category)
      && (reqCategory === "ALL" || item.category === reqCategory)
  );

  useEffect(() => {
    loadData();
    void refreshStoreData();

    const handleMaterialsChange = async () => {
      const data = await CampusDatabase.getMaterials();
      setMaterials(Array.isArray(data) ? data : []);
    };
    const handleExamsChange = async () => {
      const data = await CampusDatabase.getExams();
      setExams(Array.isArray(data) ? data : []);
    };
    const handleAttemptsChange = async () => {
      const data = await CampusDatabase.getExamAttempts();
      setExamAttempts(Array.isArray(data) ? data : []);
    };
    // ✅ Listen for requisition and inventory changes
    const handleRequisitionsChange = () => {
      void refreshStoreData();
    };

    window.addEventListener("uscms_materials_changed", handleMaterialsChange);
    window.addEventListener("uscms_exams_changed", handleExamsChange);
    window.addEventListener("uscms_exam_attempts_changed", handleAttemptsChange);
    window.addEventListener("uscms_requisitions_changed", handleRequisitionsChange);
    window.addEventListener("uscms_inventory_changed", handleRequisitionsChange);

    return () => {
      window.removeEventListener("uscms_materials_changed", handleMaterialsChange);
      window.removeEventListener("uscms_exams_changed", handleExamsChange);
      window.removeEventListener("uscms_exam_attempts_changed", handleAttemptsChange);
      window.removeEventListener("uscms_requisitions_changed", handleRequisitionsChange);
      window.removeEventListener("uscms_inventory_changed", handleRequisitionsChange);
    };
  }, [user.id, user.department]);

  useEffect(() => {
    if (!showCreateAssignment) return;
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setShowCreateAssignment(false);
    };
    window.addEventListener("keydown", handleEscape);
    return () => window.removeEventListener("keydown", handleEscape);
  }, [showCreateAssignment]);

  useEffect(() => {
    if (!showUploadMaterial) return;
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setShowUploadMaterial(false);
    };
    window.addEventListener("keydown", handleEscape);
    return () => window.removeEventListener("keydown", handleEscape);
  }, [showUploadMaterial]);

  useEffect(() => {
    if (activeTab !== "analytics") return;

    let cancelled = false;
    setLoadingStudents(true);

    CampusDatabase.getUsers()
      .then((users) => {
        if (cancelled) return;
        const students = users
          .filter((u) => u.role === "STUDENT")
          .map((u) => ({
            id: u.studentId || u.username || String(u.id).replace(/^U_/, ""),
            studentId: u.studentId || "",
            name: u.fullName || u.username || "Unnamed Student",
          }));
        setStudentOptions(students);
        if (students.length > 0 && !analyzingStudentId) {
          setAnalyzingStudentId(students[0].id);
        }
      })
      .catch((err) => console.error("Failed to load students:", err))
      .finally(() => {
        if (!cancelled) setLoadingStudents(false);
      });

    return () => {
      cancelled = true;
    };
  }, [activeTab]);

  const loadData = async () => {
    try {
      const coursesData = await CampusDatabase.getCourses();
      const allCourses = Array.isArray(coursesData) ? coursesData : [];
      const normalizeId = (v: any) => String(v ?? "").replace(/^U_/, "");
      const myCourses = allCourses.filter(
        (c) => normalizeId(c.instructorId) === normalizeId(user.id)
      );
      setCourses(myCourses);
      const firstCourse = myCourses[0];
      if (firstCourse) {
        setSelectedCourseId(String(firstCourse.id));
      }
    } catch (err) {
      console.error("❌ [loadData] Failed to load courses:", err);
      setCourses([]);
    }

    try {
      const [
        materialsData, announcementsData, assignmentsData,
        submissionsData, examsData, gradesData, attemptsData, attendanceData,
        reqData, catalogData, calendarEventsData, courseSchedulesData
      ] = await Promise.all([
        CampusDatabase.getMaterials().catch(() => []),
        CampusDatabase.getAnnouncements().catch(() => []),
        CampusDatabase.getAssignments().catch(() => []),
        CampusDatabase.getSubmissions().catch(() => []),
        CampusDatabase.getExams().catch(() => []),
        CampusDatabase.getGrades().catch(() => []),
        CampusDatabase.getExamAttempts().catch(() => []),
        CampusDatabase.getAttendance().catch(() => []),
        Promise.resolve(CampusDatabase.getMaterialRequisitions()).catch(() => []),
        Promise.resolve(CampusDatabase.getInventoryItems()).catch(() => []),
        CampusDatabase.getAcademicCalendarEvents().catch((error) => {
          console.error("Failed to load academic calendar events:", error);
          return [];
        }),
        CampusDatabase.getCourseSchedules().catch((error) => {
          console.error("Failed to load course schedules:", error);
          return [];
        }),
      ]);

      setMaterials(Array.isArray(materialsData) ? materialsData : []);
      setAnnouncements(Array.isArray(announcementsData) ? announcementsData : []);
      setCalendarEvents(Array.isArray(calendarEventsData) ? calendarEventsData : []);
      setCourseSchedules(Array.isArray(courseSchedulesData) ? courseSchedulesData : []);
      setAssignments(Array.isArray(assignmentsData) ? assignmentsData : []);
      setSubmissions(Array.isArray(submissionsData) ? submissionsData : []);
      setExams(Array.isArray(examsData) ? examsData : []);
      setGrades(Array.isArray(gradesData) ? gradesData : []);
      setExamAttempts(Array.isArray(attemptsData) ? attemptsData : []);
      setAttendanceRecords(Array.isArray(attendanceData) ? attendanceData : []);

      // ✅ Requisitions + catalog
      setMyStoreRequisitions(filterMyRequisitions(reqData));
      setStoreCatalog(Array.isArray(catalogData) ? (catalogData as MaterialInventoryItem[]) : []);
    } catch (err) {
      console.error("❌ [loadData] Failed to load secondary data:", err);
    }
  };

  const getActiveCourse = () => {
    return (
      courses.find((c) => String(c.id) === String(selectedCourseId)) ||
      courses[0] ||
      undefined
    );
  };

  const handlePostAnnouncement = async () => {
    if (!newAnnounceTitle || !newAnnounceContent) {
      notify.warning("Missing fields", "Both title and content are required.");
      return;
    }
    const activeCourse = getActiveCourse();
    if (!activeCourse) {
      notify.error("No active course selected", "Pick a course from the sidebar dropdown first.");
      return;
    }

    try {
      const created: any = await CampusDatabase.createAnnouncement({
        course: activeCourse.id,
        courseTitle: activeCourse.courseTitle,
        title: newAnnounceTitle,
        content: newAnnounceContent,
        postedBy: user.fullName,
        postedAt: new Date().toISOString(),
      });

      const normalized: Announcement = {
        id: String(created?.id ?? "AN_" + Date.now()),
        courseId: created?.course ?? activeCourse.id,
        courseTitle: created?.course_title ?? activeCourse.courseTitle,
        title: created?.title ?? newAnnounceTitle,
        content: created?.content ?? newAnnounceContent,
        postedBy: created?.posted_by ?? user.fullName,
        postedAt: created?.posted_at ?? new Date().toISOString(),
      };
      setAnnouncements((prev) => [normalized, ...prev]);

      await CampusDatabase.addAuditLog(
        user.id,
        user.fullName,
        "INSTRUCTOR",
        "Post Announcement",
        "Announcement",
        normalized.id,
        `Posted bulletin in ${activeCourse.courseCode}: ${newAnnounceTitle}`
      );

      setNewAnnounceTitle("");
      setNewAnnounceContent("");
      notify.success("Announcement broadcasted", `Posted to ${activeCourse.courseCode}.`);
    } catch (err: any) {
      notify.error("Failed to post announcement", err?.message ?? "Unknown error");
    }
  };

  const handleMaterialFileUpload = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const sizeInMb = (file.size / (1024 * 1024)).toFixed(1);
    const formattedSize = file.size >= 1024 * 1024 ? `${sizeInMb} MB` : `${Math.round(file.size / 1024)} KB`;

    setNewMaterialFileName(file.name);
    setNewMaterialFileSize(formattedSize);

    const ext = file.name.split(".").pop()?.toLowerCase();
    if (ext === "pdf") {
      setNewMaterialType("PDF");
    } else if (ext === "docx" || ext === "doc") {
      setNewMaterialType("Document");
    } else if (ext === "pptx" || ext === "ppt") {
      setNewMaterialType("Slide");
    }

    if (!newMaterialTitle) {
      const cleanTitle = file.name.replace(/\.[^/.]+$/, "").replace(/[-_]/g, " ");
      setNewMaterialTitle(cleanTitle);
    }

    const reader = new FileReader();
    reader.onload = () => {
      setNewMaterialFileData(reader.result as string);
    };
    reader.readAsDataURL(file);
  };

  const handleInsertSamplePdf = () => {
    setNewMaterialTitle("Chapter 3: Object-Oriented System Architecture & Design Patterns");
    setNewMaterialType("PDF");
    setNewMaterialFileName("SWE401_Chapter3_OOA_Architecture.pdf");
    setNewMaterialFileSize("2.8 MB");
    setNewMaterialChapter("Week 3 • Architectural Patterns");
    setNewMaterialDesc("Comprehensive PDF slides and class notes detailing GoF structural patterns, sequence diagrams, and microservice boundary contexts.");
  };

  const handleInsertSampleDocx = () => {
    setNewMaterialTitle("Microservices & Distributed Transactions Comprehensive Guide");
    setNewMaterialType("Document");
    setNewMaterialFileName("SWE401_Microservices_Transactions_Guide.docx");
    setNewMaterialFileSize("1.6 MB");
    setNewMaterialChapter("Week 5 • Distributed Systems");
    setNewMaterialDesc("Microsoft Word (.docx) laboratory study manual covering saga patterns, two-phase commits, idempotency tokens, and Kafka message brokers.");
  };

  const handleAddMaterial = async () => {
    if (!newMaterialTitle.trim()) {
      notify.warning("Title required", "Please provide a material title.");
      return false;
    }
    const activeCourse = getActiveCourse();
    if (!activeCourse) {
      notify.error("No active course selected", "Pick a course from the sidebar, or create one in Django admin first.");
      return false;
    }

    const ext = newMaterialType === "PDF" ? "pdf" : newMaterialType === "Document" ? "docx" : "pptx";
    const generatedFileName = newMaterialFileName || `${newMaterialTitle.replace(/[^a-zA-Z0-9_-]/g, "_")}.${ext}`;

    const newMat: CourseMaterial = {
      id: "MAT_" + Date.now(),
      courseId: activeCourse.id,
      title: newMaterialTitle,
      fileType: newMaterialType,
      fileName: generatedFileName,
      fileSize: newMaterialFileSize || (newMaterialType === "PDF" ? "2.4 MB" : newMaterialType === "Document" ? "1.8 MB" : "3.1 MB"),
      fileData: newMaterialFileData || undefined,
      chapterWeek: newMaterialChapter || "Chapter Resource",
      instructorName: user.fullName,
      uploadedAt: new Date().toISOString(),
      description: newMaterialDesc || `Official instructional material for ${activeCourse.courseTitle}. Review prior to scheduled assessments.`
    };

    try {
      const created: any = await CampusDatabase.addMaterial({
        course: activeCourse.id,
        title: newMat.title,
        file_type: newMat.fileType,
        file_name: newMat.fileName,
        file_size: newMat.fileSize,
        file_data: newMat.fileData,
        chapter_week: newMat.chapterWeek,
        instructor_name: newMat.instructorName,
        description: newMat.description,
      });
      const normalized: CourseMaterial = {
        id: String(created?.id ?? newMat.id),
        courseId: created?.course ?? activeCourse.id,
        title: created?.title ?? newMat.title,
        fileType: created?.file_type ?? created?.fileType ?? newMat.fileType,
        fileName: created?.file_name ?? created?.fileName ?? newMat.fileName,
        fileSize: created?.file_size ?? created?.fileSize ?? newMat.fileSize,
        fileData: created?.file_data ?? created?.fileData ?? newMat.fileData,
        chapterWeek: created?.chapter_week ?? created?.chapterWeek ?? newMat.chapterWeek,
        instructorName: created?.instructor_name ?? created?.instructorName ?? newMat.instructorName,
        uploadedAt: created?.uploaded_at ?? created?.uploadedAt ?? newMat.uploadedAt,
        description: created?.description ?? newMat.description,
      };
      setMaterials((prev) => [normalized, ...prev]);

      await CampusDatabase.addAuditLog(
        user.id,
        user.fullName,
        "INSTRUCTOR",
        "Upload Material",
        "CourseMaterial",
        normalized.id,
        `Uploaded course handout (${newMaterialType}): ${newMaterialTitle}`
      );

      setNewMaterialTitle("");
      setNewMaterialDesc("");
      setNewMaterialFileName("");
      setNewMaterialFileSize("");
      setNewMaterialFileData("");
      setNewMaterialChapter("");
      notify.success("Material published", `${normalized.title} (${normalized.fileType}) is now visible to students.`);
      return true;
    } catch (err: any) {
      console.error(err);
      const detail = err?.response?.data ? JSON.stringify(err.response.data) : (err?.message || "Unknown error");
      notify.error("Upload failed", detail);
      return false;
    }
  };

  const handleAddQuestion = () => {
    const newQ: Question = {
      questionText: "",
      questionType: "MCQ",
      options: ["Option A", "Option B", "Option C", "Option D"],
      correctAnswer: "Option A",
      marks: 5
    };
    setAuthorQuestions([...authorQuestions, newQ]);
  };

  const handleUpdateQuestion = (index: number, updated: Partial<Question>) => {
    const updatedQuestions = [...authorQuestions];
    updatedQuestions[index] = { ...updatedQuestions[index], ...updated };
    setAuthorQuestions(updatedQuestions);
  };

  const handleRemoveQuestion = (index: number) => {
    if (authorQuestions.length <= 1) {
      notify.warning("Cannot remove", "An exam must contain at least one question.");
      return;
    }
    setAuthorQuestions(authorQuestions.filter((_, i) => i !== index));
  };

  const handleLoadSampleExam = () => {
    setAuthorExamTitle("Distributed Systems & Cloud Architecture Midterm Exam");
    setAuthorExamDuration(30);
    setAuthorExamCategory("MID_EXAM");
    setAuthorExamInstructions("Answer all questions. Strict 30-minute timer. Auto-saves continuously. Preliminary scores are evaluated immediately upon submission.");
    setAuthorQuestions([
      {
        questionText: "What is the primary architectural purpose of an API Gateway in distributed university platforms?",
        questionType: "MCQ",
        options: [
          "Unified request routing, SSL termination, and rate limiting",
          "Disabling all client credentials and authentication",
          "Storing monolithic frontend HTML directly in database",
          "Bypassing network security firewalls without SSL"
        ],
        correctAnswer: "Unified request routing, SSL termination, and rate limiting",
        marks: 5
      },
      {
        questionText: "True or False: In Mekdela Amba University grading policy, continuous assessment accounts for 50% of the course grade.",
        questionType: "TF",
        options: ["True", "False"],
        correctAnswer: "True",
        marks: 5
      },
      {
        questionText: "Which database index structure provides logarithmic time complexity O(log N) for equality and range queries?",
        questionType: "MCQ",
        options: [
          "B-Tree Index",
          "Linear Linked List",
          "Unsorted Heap Array",
          "Random Shuffle Buffer"
        ],
        correctAnswer: "B-Tree Index",
        marks: 5
      },
      {
        questionText: "Which HTTP status code signifies that an asynchronous transaction or batch job has been accepted for processing but is not yet completed?",
        questionType: "MCQ",
        options: [
          "202 Accepted",
          "200 OK",
          "301 Moved Permanently",
          "400 Bad Request"
        ],
        correctAnswer: "202 Accepted",
        marks: 5
      }
    ]);
  };

  const handlePushExam = async (publishImmediately: boolean = true) => {
    if (!authorExamTitle.trim()) {
      notify.warning("Exam title required");
      return;
    }
    if (authorQuestions.length === 0) {
      notify.warning("No questions", "Add at least one question before pushing.");
      return;
    }
    const activeCourse = getActiveCourse();
    if (!activeCourse) {
      notify.error("No active course selected", "Pick a course from the sidebar dropdown.");
      return;
    }

    const totalMarks = authorQuestions.reduce((sum, q) => sum + (q.marks || 5), 0);

    try {
      const questionIds: number[] = [];
      for (const q of authorQuestions) {
        const createdQ: any = await CampusDatabase.addQuestion({
          question_text: q.questionText,
          question_type: q.questionType,
          options: q.options,
          correct_answer: q.correctAnswer,
          marks: q.marks || 5,
        });
        if (createdQ?.id) questionIds.push(Number(createdQ.id));
      }

      if (questionIds.length === 0) {
        notify.error("Question creation failed", "Please check the form and try again.");
        return;
      }

      const created: any = await CampusDatabase.createExam({
        course:
          parseInt(String(activeCourse.id).replace(/\D/g, "")) ||
          activeCourse.id,
        course_title: activeCourse.courseTitle,
        exam_title: authorExamTitle,
        exam_date: new Date().toISOString(),
        duration_minutes: authorExamDuration,
        total_marks: totalMarks,
        instructions: authorExamInstructions,
        question_ids: questionIds,
        status: publishImmediately ? "ACTIVE" : "DRAFT",
        is_pushed: publishImmediately,
        created_by: user.fullName,
        category: authorExamCategory,
      });

      const normalized: Exam = {
        id: String(created?.id ?? "EX_" + Date.now()),
        courseId: String(created?.course ?? activeCourse.id),
        courseTitle: created?.course_title ?? activeCourse.courseTitle,
        examTitle: created?.exam_title ?? authorExamTitle,
        examDate: created?.exam_date ?? new Date().toISOString(),
        durationMinutes: created?.duration_minutes ?? authorExamDuration,
        totalMarks: created?.total_marks ?? totalMarks,
        instructions: created?.instructions ?? authorExamInstructions,
        questions: authorQuestions,
        status: created?.status ?? (publishImmediately ? "ACTIVE" : "DRAFT"),
        isPushed: created?.is_pushed ?? publishImmediately,
        pushedAt:
          created?.pushed_at ??
          (publishImmediately ? new Date().toISOString() : undefined),
        createdBy: created?.created_by ?? user.fullName,
        category: created?.category ?? authorExamCategory,
      };
      setExams((prev) => [normalized, ...prev]);

      void CampusDatabase.addAuditLog(
        user.id,
        user.fullName,
        "INSTRUCTOR",
        publishImmediately ? "Push Exam" : "Create Exam Draft",
        "Exam",
        normalized.id,
        `${publishImmediately ? "Pushed live exam" : "Saved draft"}: ${authorExamTitle} (${authorExamDuration} mins)`
      );

      notify.success(
        publishImmediately ? "🚀 Exam pushed live" : "Exam draft saved",
        publishImmediately
          ? `${authorExamTitle} · ${questionIds.length} questions · ${authorExamDuration} ደቂቃ`
          : `${questionIds.length} questions saved.`
      );

      setAuthorExamTitle("");
      setExamSubTab("manage");
    } catch (err: any) {
      console.error(err);
      const detail = err?.response?.data
        ? JSON.stringify(err.response.data)
        : err?.message || "Unknown error";
      notify.error("Failed to save exam", detail);
    }
  };

  const handleTogglePush = (exam: Exam) => {
    setConfirmAction({
      kind: "toggle-exam-push",
      examId: exam.id,
      examTitle: exam.examTitle,
      nextPushed: !exam.isPushed,
    });
  };

  const executeTogglePush = async (examId: string, nextPushed: boolean) => {
    const exam = exams.find((e) => e.id === examId);
    if (!exam) return;

    setConfirmLoading(true);
    try {
      const updated: any = await CampusDatabase.pushExam(exam.id, nextPushed);
      const normalized: Exam = {
        ...exam,
        isPushed: updated?.is_pushed ?? nextPushed,
        pushedAt: updated?.pushed_at ?? (nextPushed ? new Date().toISOString() : undefined),
        status: updated?.status ?? (nextPushed ? "ACTIVE" : "DRAFT"),
      };
      setExams((prev) => prev.map((e) => (e.id === exam.id ? normalized : e)));

      await CampusDatabase.addAuditLog(
        user.id,
        user.fullName,
        "INSTRUCTOR",
        nextPushed ? "Push Exam" : "Unpublish Exam",
        "Exam",
        exam.id,
        `${nextPushed ? "Pushed" : "Unpublished"} exam: ${exam.examTitle}`
      );

      notify.success(
        nextPushed ? "Exam pushed live" : "Exam unpublished",
        nextPushed ? "Students can now see it." : "It's back to draft."
      );
    } catch (err: any) {
      console.error(err);
      notify.error("Failed to update exam", err?.message ?? "Unknown error");
    } finally {
      setConfirmLoading(false);
      setConfirmAction(null);
    }
  };

  const handleCopyAiQuestionsToBuilder = () => {
    if (generatedQuestions.length === 0) return;
    setAuthorExamTitle(`Smart Assessment: ${smartTopic || "Course Exam"} (${smartDifficulty})`);
    setAuthorQuestions(generatedQuestions);
    setExamSubTab("author");
    notify.success("Questions loaded into builder", "Adjust the duration (ደቂቃ), review questions, then push live.");
  };

  const handleAddAssignment = async () => {
    if (!newAssignTitle || !newAssignDesc) {
      notify.warning("Missing fields", "Title and description are required.");
      return;
    }
    const activeCourse = getActiveCourse();
    if (!activeCourse) {
      notify.error("No active course selected", "Pick a course from the sidebar dropdown.");
      return;
    }

    const newAs: Assignment = {
      id: "ASG_" + Date.now(),
      courseId: activeCourse.id,
      title: newAssignTitle,
      dueDate: new Date(newAssignDueDate).toISOString(),
      maxScore: 100,
      description: newAssignDesc
    };

    try {
      const created: any = await CampusDatabase.addAssignment({
        course: activeCourse.id,
        title: newAssignTitle,
        due_date: newAs.dueDate,
        max_score: 100,
        description: newAssignDesc,
      });
      const normalized: Assignment = {
        id: String(created?.id ?? newAs.id),
        courseId: created?.course ?? activeCourse.id,
        title: created?.title ?? newAssignTitle,
        dueDate: created?.due_date ?? newAs.dueDate,
        maxScore: created?.max_score ?? 100,
        description: created?.description ?? newAssignDesc,
      };
      setAssignments((prev) => [normalized, ...prev]);

      await CampusDatabase.addAuditLog(
        user.id,
        user.fullName,
        "INSTRUCTOR",
        "Create Assignment",
        "Assignment",
        normalized.id,
        `Created assignment outline in ${activeCourse.courseCode}: ${newAssignTitle}`
      );

      setNewAssignTitle("");
      setNewAssignDesc("");
      setNewAssignAttachment(null);
      if (newAssignAttachmentRef.current) newAssignAttachmentRef.current.value = "";
      notify.success("Assignment published", `${newAssignTitle} is now visible to students.`);
    } catch (err: any) {
      console.error(err);
      notify.error("Failed to create assignment", err?.message ?? "Unknown error");
    }
  };

  const handleGradeSubmission = async () => {
    if (!selectedSubmission) return;

    try {
      const updatedSub: any = await CampusDatabase.updateSubmission(selectedSubmission.id, {
        score: gradingScore,
        feedback: gradingFeedback,
        status: "GRADED",
      });
      const normalizedSub: Submission = {
        ...selectedSubmission,
        score: updatedSub?.score ?? gradingScore,
        feedback: updatedSub?.feedback ?? gradingFeedback,
        status: updatedSub?.status ?? "GRADED",
      };
      setSubmissions((prev) => prev.map((s) => (s.id === normalizedSub.id ? normalizedSub : s)));

      const currentGrades = await CampusDatabase.getGrades();
      const gradeList = Array.isArray(currentGrades) ? currentGrades : [];
      const studentGrade = gradeList.find(
        (g) => g.studentId === selectedSubmission.studentId && g.courseId === selectedSubmission.courseId
      );

      if (studentGrade) {
        const nextCAScore = parseFloat(((gradingScore / 100) * 50).toFixed(1));
        const updatedGrade: any = await CampusDatabase.updateGrade(studentGrade.id, {
          continuous_assessment_score: nextCAScore,
        });
        const normalizedGrade: Grade = {
          ...studentGrade,
          continuousAssessmentScore: updatedGrade?.continuous_assessment_score ?? nextCAScore,
          totalGrade:
            updatedGrade?.total_grade ??
            (nextCAScore + studentGrade.midExamScore + studentGrade.finalExamScore),
        };
        setGrades((prev) => prev.map((g) => (g.id === normalizedGrade.id ? normalizedGrade : g)));
      }

      await CampusDatabase.addAuditLog(
        user.id,
        user.fullName,
        "INSTRUCTOR",
        "Grade Assessment",
        "Submission",
        selectedSubmission.id,
        `Graded student submission for ${selectedSubmission.studentName}. Score: ${gradingScore}/100`
      );

      notify.success(
        "Submission graded",
        `${selectedSubmission.studentName} · ${gradingScore}/100`
      );
      setSelectedSubmission(null);
      setGradingFeedback("");
      setGradingScore(0);
      await loadData();
    } catch (err: any) {
      console.error(err);
      notify.error("Failed to grade submission", err?.message ?? "Unknown error");
    }
  };

  const handleSubmitFinalGrade = (gradeId: string) => {
    const activeCourse = getActiveCourse();
    if (!activeCourse) {
      notify.error("No active course selected", "Pick a course from the sidebar dropdown.");
      return;
    }

    const gradeObj = grades.find((g) => g.id === gradeId);
    if (!gradeObj) return;

    const needsAttendanceOverride =
      gradeObj.studentName.includes("Tarekegn") || gradeObj.studentId === "U_ST03";

    if (needsAttendanceOverride) {
      setConfirmAction({
        kind: "override-attendance",
        gradeId,
        studentName: gradeObj.studentName,
      });
      return;
    }

    executeSubmitFinalGrade(gradeId);
  };

  const executeSubmitFinalGrade = async (gradeId: string) => {
    const gradeObj = grades.find((g) => g.id === gradeId);
    if (!gradeObj) return;

    setConfirmLoading(true);
    try {
      const updated = await CampusDatabase.submitFinalGradeResult(gradeId);
      const normalized: Grade = { ...gradeObj, ...updated, status: "SUBMITTED" };
      setGrades((prev) => prev.map((g) => (g.id === gradeId ? normalized : g)));

      notify.success(
        "Grade submitted to Registrar",
        `${gradeObj.studentName} · ${gradeObj.totalGrade}% (${gradeObj.letterGrade})`
      );
    } catch (err: any) {
      console.error(err);
      notify.error("Failed to submit grade", err?.message ?? "Unknown error");
    } finally {
      setConfirmLoading(false);
      setConfirmAction(null);
    }
  };

  const handleGenerateSmartExam = async () => {
    if (!smartTopic) {
      notify.warning("Topic required", "Provide a topic for AI question generation.");
      return;
    }

    const activeCourse = getActiveCourse();
    if (!activeCourse) {
      notify.error("No active course selected");
      return;
    }

    setGeneratingExam(true);
    setGeneratedQuestions([]);

    try {
      const data = await CampusDatabase.generateExamQuestions({
        courseId: activeCourse.id,
        topic: smartTopic,
        numberOfQuestions: smartQty,
        difficulty: smartDifficulty
      });

      if (data.success && data.questions) {
        setGeneratedQuestions(data.questions);
      } else {
        throw new Error(data.error || "Failed to parse API questions.");
      }
    } catch (err: any) {
      notify.error("AI generation failed", err?.message ?? "Unknown error");
    } finally {
      setGeneratingExam(false);
    }
  };

  const handleSaveGeneratedExam = async () => {
    if (generatedQuestions.length === 0) return;
    const activeCourse = getActiveCourse();
    if (!activeCourse) {
      notify.error("No active course selected", "Pick a course from the sidebar dropdown.");
      return;
    }

    const totalMarks = generatedQuestions.reduce((sum, q) => sum + (q.marks || 5), 0);

    try {
      const questionIds: number[] = [];
      for (const q of generatedQuestions) {
        const createdQ: any = await CampusDatabase.addQuestion({
          question_text: q.questionText,
          question_type: q.questionType || "MCQ",
          options: q.options || [],
          correct_answer: q.correctAnswer,
          marks: q.marks || 5,
        });
        if (createdQ?.id) questionIds.push(Number(createdQ.id));
      }

      if (questionIds.length === 0) {
        notify.error("No questions saved", "Please try again.");
        return;
      }

      const created: any = await CampusDatabase.createExam({
        course: parseInt(String(activeCourse.id).replace(/\D/g, "")) || activeCourse.id,
        course_title: activeCourse.courseTitle,
        exam_title: `Smart Exam: ${smartTopic} (${smartDifficulty})`,
        exam_date: new Date(Date.now() + 86400000).toISOString(),
        duration_minutes: 60,
        total_marks: totalMarks,
        instructions: "This exam was dynamically modeled using the server-side AI engine. All standard testing regulations apply.",
        question_ids: questionIds,
        status: "SCHEDULED",
      });

      const normalized: Exam = {
        id: String(created?.id ?? "EX_" + Date.now()),
        courseId: String(created?.course ?? activeCourse.id),
        courseTitle: created?.course_title ?? activeCourse.courseTitle,
        examTitle: created?.exam_title ?? `Smart Exam: ${smartTopic} (${smartDifficulty})`,
        examDate: created?.exam_date ?? new Date().toISOString(),
        durationMinutes: created?.duration_minutes ?? 60,
        totalMarks: created?.total_marks ?? totalMarks,
        instructions: created?.instructions ?? "",
        questions: generatedQuestions,
        status: created?.status ?? "SCHEDULED",
        isPushed: false,
        createdBy: created?.created_by ?? user.fullName,
        category: "EXAM",
      };
      setExams((prev) => [normalized, ...prev]);

      await CampusDatabase.addAuditLog(
        user.id,
        user.fullName,
        "INSTRUCTOR",
        "Publish AI Exam",
        "Exam",
        normalized.id,
        `Published AI-generated exam on ${smartTopic} inside ${activeCourse.courseCode}`
      );

      notify.success(
        "AI exam published",
        `${questionIds.length} questions · "${smartTopic}"`
      );
      setGeneratedQuestions([]);
      setSmartTopic("");
      setActiveTab("exams");
    } catch (err: any) {
      console.error(err);
      const detail = err?.response?.data
        ? JSON.stringify(err.response.data)
        : err?.message || "Unknown error";
      notify.error("Failed to publish AI exam", detail);
    }
  };

  const handleSaveAttendance = async () => {
    if (!editingAttendance) return;
    try {
      const percentage = totalInput > 0 ? (attendedInput / totalInput) * 100 : 0;
      await CampusDatabase.updateAttendance(editingAttendance.id, {
        attended_sessions: attendedInput,
        total_sessions: totalInput,
        attendance_percentage: parseFloat(percentage.toFixed(2)),
        meets_minimum: percentage >= 80,
      });

      const refreshed = await CampusDatabase.getAttendance();
      setAttendanceRecords(Array.isArray(refreshed) ? refreshed : []);

      await CampusDatabase.addAuditLog(
        user.id,
        user.fullName,
        "INSTRUCTOR",
        "Update Attendance",
        "AttendanceRecord",
        editingAttendance.id,
        `Updated attendance for ${editingAttendance.studentName}: ${attendedInput}/${totalInput}`
      );

      notify.success(
        "Attendance updated",
        `${editingAttendance.studentName}: ${attendedInput}/${totalInput}`
      );
      setEditingAttendance(null);
    } catch (err: any) {
      console.error(err);
      notify.error(
        "Failed to save attendance",
        err?.response?.data ? JSON.stringify(err.response.data) : err?.message ?? "Unknown error"
      );
    }
  };

  const handlePredictDropoutRisk = async () => {
    if (!analyzingStudentId) {
      notify.warning("No student selected", "Choose a student first.");
      return;
    }
    setCalculatingPredictor(true);
    setAnalyticsResult(null);

    try {
      const result: any = await CampusDatabase.predictStudentRisk(analyzingStudentId);

      const status =
        result.classification === "HIGH_RISK" ? "High Risk"
        : result.classification === "MODERATE_RISK" ? "Moderate Risk"
        : result.classification === "INSUFFICIENT_DATA" ? "Insufficient Data"
        : "Not At-Risk";

      const mapped = {
        status,
        riskProbability: ((result.dropoutProbability || 0) * 100).toFixed(1),
        metrics: {
          attendance: result.attendancePercentage ?? 0,
          grade: result.continuousAssessmentAvg ?? 0,
          submissions: result.submissionRate ?? result.continuousAssessmentAvg ?? 0,
          library: result.libraryLogins ?? "N/A",
        },
        feedback: result.recommendedAction || "No further action.",
        interventions: result.keyRiskFactors || [],
      };
      setAnalyticsResult(mapped);
    } catch (err: any) {
      console.error(err);
      const detail = err?.response?.data
        ? (err.response.data.error || JSON.stringify(err.response.data))
        : err?.message || "Unknown error";
      notify.error("Risk prediction failed", detail);
    } finally {
      setCalculatingPredictor(false);
    }
  };

  // ✅ FIXED: Submit Material Requisition (async, string-safe ids, real error handling)
  const handleSubmitStoreRequisition = async (e: FormEvent) => {
    e.preventDefault();
    if (reqSubmitting) return;

    if (!reqSelectedItemId) {
      alert("Please choose an item from the university store catalog.");
      return;
    }

    // select values are strings, backend ids may be numbers → compare as strings
    const itemObj = availableStoreCatalog.find((i) => String(i.id) === String(reqSelectedItemId));
    if (!itemObj) {
      alert("Selected item was not found in the store catalog. Please reselect the item.");
      return;
    }

    // Let the backend generate id / requisitionNumber / requestedDate
    const payload: any = {
      requesterId: String(user.id),
      requesterName: user.fullName,
      requesterRole: user.role,
      department: reqDepartment,
      urgency: reqUrgency,
      purpose: reqPurpose.trim() || `Course Materials for ${getActiveCourse()?.courseCode || "Department"}`,
      items: [
        {
          itemId: String(itemObj.id),
          itemCode: itemObj.itemCode,
          itemName: itemObj.name,
          quantityRequested: Number(reqItemQty),
          unit: itemObj.unit
        }
      ],
      status: "PENDING_APPROVAL",
      remarks: reqRemarks.trim() || undefined
    };

    setReqSubmitting(true);
    try {
      const saved: any = await Promise.resolve(CampusDatabase.addMaterialRequisition(payload));

      await refreshStoreData();
      setShowNewRequisitionModal(false);
      setReqRemarks("");
      setReqSelectedItemId("");

      void CampusDatabase.addAuditLog(
        user.id,
        user.fullName,
        "INSTRUCTOR",
        "Submit Store Requisition",
        "MaterialRequisition",
        String(saved?.id ?? "NEW"),
        `Submitted Model 20 Requisition ${saved?.requisitionNumber ?? ""} for ${itemObj.name} (${reqItemQty} ${itemObj.unit}) to Property & Store Administration.`
      );

      alert(`Model 20 Requisition ${saved?.requisitionNumber || ""} submitted to Store Manager! Status: PENDING_APPROVAL`);
    } catch (error: any) {
      console.error("[Requisition] submit failed:", error);
      alert(
        `Failed to submit requisition: ${
          error?.response?.data ? JSON.stringify(error.response.data) : error?.message || "Unknown error"
        }`
      );
    } finally {
      setReqSubmitting(false);
    }
  };

  const navItems = [
    { id: "dashboard", label: "Bulletin & Syllabus", shortLabel: "Bulletin", Icon: Layout },
    { id: "zoom", label: "Zoom Live Teaching", shortLabel: "Zoom Live", Icon: Video, isZoom: true },
    { id: "materials", label: "Course Materials", shortLabel: "Materials", Icon: FileText },
    { id: "store_requisitions", label: "Store Requisitions", shortLabel: "Store Reqs", Icon: Boxes },
    { id: "assignments", label: "Grade Submissions", shortLabel: "Grading", Icon: PlusCircle },
    { id: "exams", label: "Exams & Push Portal", shortLabel: "Push Exams", Icon: CheckSquare, isExams: true },
    { id: "grades", label: "Submit Final Grades", shortLabel: "Final Grades", Icon: Award },
    { id: "attendance", label: "Student Attendance", shortLabel: "Attendance", Icon: Users },
    { id: "analytics", label: "AI Student Analytics", shortLabel: "AI Analytics", Icon: BrainCircuit },
  ] as const;

  const smartItems = [
    { id: "facilities", label: "Lab & Hall Bookings", shortLabel: "Facilities", Icon: Cpu },
    { id: "alerts", label: "Broadcast Alerts", shortLabel: "Alerts", Icon: Radio },
  ] as const;

  const goToTab = (id: string) => {
    setActiveTab(id as any);
    setIsMobileNavOpen(false);
  };

  const liveExamCount = exams.filter((e) => e.isPushed || e.status === "ACTIVE").length;

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col font-sans" id="instructor_dashboard_main">
      <UniversityTopBar
        user={user}
        onLogout={onLogout}
        portalTitle="Faculty Academic Management Console"
        portalSubtitle={`${user.department || "Academic Department"} • Academic Staff Directorate`}
        badgeText={user.department ? `${user.department} FACULTY` : "FACULTY"}
        badgeType="faculty"
        onToggleMobileNav={() => setIsMobileNavOpen((prev) => !prev)}
        isMobileNavOpen={isMobileNavOpen}
        notifications={notifications}
        onNotificationClick={(targetTab, id) => {
          setActiveTab(targetTab as any);
          markAsRead(id);
        }}
        onMarkAllRead={() => markAllAsRead(notifications.map((n) => n.id))}
      />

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
                  <div className="w-9 h-9 rounded-xl bg-amber-500/20 border border-amber-500/40 flex items-center justify-center text-amber-300 font-bold">
                    {user.fullName.charAt(0)}
                  </div>
                  <div className="min-w-0">
                    <h4 className="text-xs font-bold text-white truncate">{user.fullName}</h4>
                    <p className="text-[10px] font-mono text-amber-400 font-bold">{user.department || "FACULTY"}</p>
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

              <div className="p-3.5 border-b border-slate-800/80 space-y-1.5 bg-slate-950/40">
                <label className="text-[10px] font-mono text-amber-400/90 uppercase tracking-widest font-bold">Active Course</label>
                <select
                  className="w-full bg-[#0d2238] text-slate-100 rounded-xl p-2.5 text-xs border border-slate-700/80 font-medium focus:border-amber-400 focus:outline-none"
                  value={selectedCourseId}
                  onChange={(e) => setSelectedCourseId(e.target.value)}
                >
                  {courses.length > 0 ? (
                    courses.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.courseCode}: {c.courseTitle}
                      </option>
                    ))
                  ) : (
                    <option value="">No courses assigned</option>
                  )}
                </select>
              </div>

              <nav className="p-3 flex-1 overflow-y-auto space-y-1">
                {navItems.map(({ id, label, Icon }) => (
                  <button
                    key={id}
                    onClick={() => goToTab(id)}
                    className={`w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl text-xs font-medium transition ${activeTab === id
                        ? "bg-primary text-white border border-amber-400/20 shadow-xs"
                        : "text-slate-400 hover:bg-slate-800/60 hover:text-slate-200"
                      }`}
                  >
                    <div className="flex items-center space-x-3">
                      <Icon className={`w-4 h-4 ${id === "zoom" ? "text-blue-400" : "text-amber-400"}`} />
                      <span>{label}</span>
                    </div>
                    {id === "zoom" && (
                      <span className="inline-flex items-center space-x-1 px-1.5 py-0.5 rounded-full bg-emerald-500/20 text-emerald-400 text-[9px] font-bold border border-emerald-400/30">
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                        <span>LIVE</span>
                      </span>
                    )}
                    {id === "exams" && liveExamCount > 0 && (
                      <span className="px-1.5 py-0.5 rounded-full bg-emerald-500/20 text-emerald-400 text-[10px] font-mono font-bold">
                        {liveExamCount} Live
                      </span>
                    )}
                  </button>
                ))}

                <div className="pt-2 pb-1 px-2">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                    Smart Operations
                  </span>
                </div>

                {smartItems.map(({ id, label, Icon }) => (
                  <button
                    key={id}
                    onClick={() => goToTab(id)}
                    className={`w-full flex items-center space-x-3 px-3.5 py-2.5 rounded-xl text-xs font-medium transition ${activeTab === id
                        ? "bg-primary text-white border border-amber-400/20 shadow-xs"
                        : "text-slate-400 hover:bg-slate-800/60 hover:text-slate-200"
                      }`}
                  >
                    <Icon className="w-4 h-4 text-amber-400" />
                    <span>{label}</span>
                  </button>
                ))}
              </nav>

              <div className="p-3 border-t border-slate-800/80 bg-slate-950/60 text-xs font-mono text-slate-400">
                <p>Faculty ID: <span className="text-amber-400">INST001</span></p>
                <p className="text-[10px] text-slate-500 pt-1 border-t border-slate-800/50">Status: Teaching Active</p>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      <div className="md:hidden sticky top-[48px] sm:top-[57px] z-30 bg-[#071526] border-b border-slate-800/90 px-2 py-1.5 overflow-x-auto flex items-center space-x-1.5 shadow-md shrink-0 scrollbar-none">
        {[...navItems, ...smartItems].map(({ id, shortLabel, Icon }) => (
          <button
            key={id}
            onClick={() => setActiveTab(id as any)}
            className={`flex items-center space-x-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition shrink-0 active:scale-95 ${activeTab === id
                ? "bg-primary text-white border border-amber-400/40 shadow-xs"
                : "bg-slate-900/60 text-slate-300 hover:bg-slate-800 border border-slate-800"
              }`}
          >
            <Icon className={`w-3.5 h-3.5 ${activeTab === id ? "text-amber-300" : "text-amber-400/80"}`} />
            <span>{shortLabel}</span>
          </button>
        ))}
      </div>

      <div className="flex-1 flex min-w-0" id="instructor_workspace_inner">
        <aside className="hidden md:flex md:w-64 bg-[#071526] text-slate-300 flex-col border-r border-slate-800/80 shrink-0">
          <div className="p-3.5 border-b border-slate-800/80 space-y-1.5 bg-slate-950/40">
            <label className="text-[10px] font-mono text-amber-400/90 uppercase tracking-widest font-bold">Active Course Context</label>
            <select
              className="w-full bg-[#0d2238] text-slate-100 rounded-xl p-2.5 text-xs border border-slate-700/80 font-medium focus:border-amber-400 focus:outline-none"
              value={selectedCourseId}
              onChange={(e) => setSelectedCourseId(e.target.value)}
            >
              {courses.length > 0 ? (
                courses.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.courseCode}: {c.courseTitle}
                  </option>
                ))
              ) : (
                <option value="">No courses assigned</option>
              )}
            </select>
          </div>

          <nav className="p-3.5 flex-1 space-y-1">
            {navItems.map(({ id, label, Icon, isZoom, isExams }: any) => (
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
                {isExams && liveExamCount > 0 && (
                  <span className="px-1.5 py-0.5 rounded-full bg-emerald-500/20 text-emerald-400 text-[10px] font-mono font-bold">
                    {liveExamCount} Live
                  </span>
                )}
              </button>
            ))}

            <div className="pt-3 pb-1 px-2">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                Smart Operations
              </span>
            </div>

            {smartItems.map(({ id, label, Icon }) => (
              <button
                key={id}
                onClick={() => setActiveTab(id as any)}
                className={`w-full flex items-center space-x-3 px-3.5 py-2.5 rounded-xl text-xs sm:text-sm font-medium transition ${activeTab === id
                    ? "bg-primary text-white border border-amber-400/20 shadow-xs"
                    : "text-slate-400 hover:bg-slate-800/60 hover:text-slate-200"
                  }`}
              >
                <Icon className="w-4 h-4 text-amber-400" />
                <span>{label}</span>
              </button>
            ))}
          </nav>

          <div className="p-4 border-t border-slate-800/80 bg-slate-950/60 text-xs font-mono text-slate-400 space-y-1">
            <p>Faculty ID: <span className="text-amber-400">INST001</span></p>
            <p>Dept Chair: Dr. Befekadu</p>
            <p className="text-[10px] text-slate-500 pt-1 border-t border-slate-800/50">Status: Teaching Active</p>
          </div>
        </aside>

        <main className="flex-1 p-3.5 sm:p-6 md:p-8 overflow-y-auto min-w-0">
          <AnimatePresence mode="wait">
            {activeTab === "dashboard" && (
              <>
                <DashboardTab
                  user={user}
                  courses={courses}
                  grades={grades}
                  exams={exams}
                  submissions={submissions}
                  attendanceRecords={attendanceRecords}
                  liveExamCount={liveExamCount}
                  onGoToTab={(tab) => setActiveTab(tab)}
                />

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 mt-6">
                  <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-6 shadow-sm space-y-4">
                    <h3 className="font-display font-bold text-slate-800 text-base flex items-center space-x-2">
                      <Volume2 className="w-5 h-5 text-primary" />
                      <span>Broadcast Bulletin / Announcement</span>
                    </h3>
                    <div className="space-y-3">
                      <input
                        type="text"
                        placeholder="Announcement Title"
                        className="w-full border border-slate-200 rounded-lg p-2.5 text-xs font-medium"
                        value={newAnnounceTitle}
                        onChange={(e) => setNewAnnounceTitle(e.target.value)}
                      />
                      <textarea
                        rows={4}
                        placeholder="Write detailed announcements and notices here..."
                        className="w-full border border-slate-200 rounded-lg p-3 text-xs"
                        value={newAnnounceContent}
                        onChange={(e) => setNewAnnounceContent(e.target.value)}
                      />
                      <button
                        onClick={handlePostAnnouncement}
                        className="bg-primary hover:bg-primary-600 text-white px-5 py-2 rounded-lg text-xs font-semibold shadow-sm transition flex items-center space-x-1.5"
                      >
                        <Send className="w-3.5 h-3.5" />
                        <span>Broadcast Bulletin</span>
                      </button>
                    </div>
                  </div>

                  <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-6 shadow-sm space-y-4">
                    <h3 className="font-display font-bold text-slate-800 text-base">Active Course Announcements</h3>
                    <div className="divide-y divide-slate-100 max-h-72 overflow-y-auto space-y-3 pr-2">
                      {announcements
                        .filter((an) => String(an.courseId) === String(selectedCourseId))
                        .map((an) => (
                          <div key={an.id} className="pt-3 first:pt-0 space-y-1">
                            <span className="text-[10px] font-mono text-slate-400">
                              {new Date(an.postedAt).toLocaleDateString()}
                            </span>
                            <h4 className="font-semibold text-slate-800 text-xs md:text-sm">{an.title}</h4>
                            <p className="text-xs text-slate-500">{an.content}</p>
                          </div>
                        ))}
                    </div>
                  </div>
                </div>
                <section className="mt-6 rounded-xl border border-slate-200 bg-white p-4 sm:p-6 shadow-sm">
                  <h3 className="font-display font-bold text-slate-800 text-base flex items-center gap-2">
                    <Calendar className="h-5 w-5 text-primary" />
                    Academic Calendar
                  </h3>
                  {calendarEvents.length === 0 ? (
                    <p className="mt-3 text-xs text-slate-500">No published academic calendar events.</p>
                  ) : (
                    <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-2">
                      {calendarEvents.map((event) => (
                        <article key={event.id} className="rounded-lg border border-slate-100 bg-slate-50 p-3">
                          <p className="text-[10px] font-mono uppercase tracking-wide text-slate-400">
                            {event.eventType.replaceAll("_", " ")} · Year {event.academicYear}, Semester {event.semester}
                          </p>
                          <h4 className="mt-1 text-sm font-semibold text-slate-800">{event.title}</h4>
                          <p className="mt-1 text-xs text-slate-500">
                            {new Date(`${event.startDate}T00:00:00`).toLocaleDateString()} – {new Date(`${event.endDate}T00:00:00`).toLocaleDateString()}
                          </p>
                        </article>
                      ))}
                    </div>
                  )}
                </section>
                <section className="mt-6 rounded-xl border border-slate-200 bg-white p-4 sm:p-6 shadow-sm">
                  <h3 className="font-display font-bold text-slate-800 text-base flex items-center gap-2">
                    <Calendar className="h-5 w-5 text-primary" />
                    My Teaching Schedule
                  </h3>
                  {courseSchedules.length === 0 ? (
                    <p className="mt-3 text-xs text-slate-500">No course meetings are scheduled for your courses.</p>
                  ) : (
                    <div className="mt-3 divide-y divide-slate-100">
                      {courseSchedules.map((schedule) => (
                        <article key={schedule.id} className="flex flex-wrap items-center justify-between gap-2 py-3 first:pt-0 last:pb-0">
                          <div>
                            <h4 className="text-sm font-semibold text-slate-800">{schedule.courseCode} · {schedule.courseTitle}</h4>
                            <p className="mt-1 text-xs text-slate-500">{schedule.room} · Year {schedule.academicYear}, Semester {schedule.semester}</p>
                          </div>
                          <span className="text-xs font-mono text-primary">{schedule.dayOfWeek} {schedule.startTime.slice(0, 5)}–{schedule.endTime.slice(0, 5)}</span>
                        </article>
                      ))}
                    </div>
                  )}
                </section>
              </>
            )}


            {activeTab === "materials" && (
              <motion.div
                initial={{ opacity: 0, y: 15 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -15 }}
                className="space-y-6"
                key="instructor-materials-tab"
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <h2 className="text-xl sm:text-2xl font-display font-bold text-slate-900 flex items-center space-x-2">
                      <FileText className="w-6 h-6 text-primary" />
                      <span>Course Materials & Syllabus Handouts</span>
                    </h2>
                    <p className="text-slate-500 text-xs sm:text-sm">
                      Upload and publish lecture slides (.pdf), Word study guides (.docx), and handouts for {getActiveCourse()?.courseCode || "—"}: {getActiveCourse()?.courseTitle || "No course selected"}.
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setShowUploadMaterial(true)}
                      className="px-3 py-1.5 rounded-lg bg-primary hover:bg-primary-600 text-white text-xs font-semibold flex items-center space-x-1.5 transition cursor-pointer shadow-2xs"
                    >
                      <PlusCircle className="w-3.5 h-3.5" />
                      <span>+ Upload Material</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        handleInsertSamplePdf();
                        setShowUploadMaterial(true);
                      }}
                      className="px-3 py-1.5 rounded-lg border border-red-200 bg-red-50 hover:bg-red-100 text-red-700 text-xs font-semibold flex items-center space-x-1.5 transition cursor-pointer shadow-2xs"
                    >
                      <FileUp className="w-3.5 h-3.5" />
                      <span>Quick Sample PDF</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        handleInsertSampleDocx();
                        setShowUploadMaterial(true);
                      }}
                      className="px-3 py-1.5 rounded-lg border border-blue-200 bg-blue-50 hover:bg-blue-100 text-blue-700 text-xs font-semibold flex items-center space-x-1.5 transition cursor-pointer shadow-2xs"
                    >
                      <FilePlus className="w-3.5 h-3.5" />
                      <span>Quick Sample DOCX</span>
                    </button>
                  </div>
                </div>

                {showUploadMaterial && (
                  <div
                    className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-xs"
                    onClick={() => setShowUploadMaterial(false)}
                  >
                    <div
                      role="dialog"
                      aria-modal="true"
                      aria-labelledby="upload-material-title"
                      className="max-w-xl w-full max-h-[85vh] overflow-y-auto bg-white border border-slate-200 rounded-2xl p-4 sm:p-6 shadow-2xl space-y-4"
                      onClick={(event) => event.stopPropagation()}
                    >
                    <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                      <h3 id="upload-material-title" className="font-display font-bold text-slate-800 text-base flex items-center space-x-2">
                        <Upload className="w-4 h-4 text-primary" />
                        <span>Upload Course Handout</span>
                      </h3>
                      <button
                        type="button"
                        onClick={() => setShowUploadMaterial(false)}
                        className="flex h-8 w-8 items-center justify-center rounded-lg text-xl text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
                        aria-label="Close Upload Course Handout"
                      >
                        ×
                      </button>
                    </div>

                    <div className="space-y-3.5 text-xs">
                      <div className="space-y-1">
                        <label className="block font-semibold text-slate-700">Material Title *</label>
                        <input
                          type="text"
                          className="w-full border border-slate-200 rounded-xl p-2.5 text-xs font-medium focus:ring-2 focus:ring-primary/20 focus:border-primary transition"
                          placeholder="e.g. Chapter 4: Microservices & Domain Events"
                          value={newMaterialTitle}
                          onChange={(e) => setNewMaterialTitle(e.target.value)}
                        />
                      </div>

                      <div className="space-y-1.5">
                        <label className="block font-semibold text-slate-700">
                          Attach Document File (.pdf, .docx, .doc, .pptx)
                        </label>
                        <label className="border-2 border-dashed border-slate-200 hover:border-primary/50 hover:bg-slate-50/80 rounded-xl p-4 flex flex-col items-center justify-center cursor-pointer transition text-center group">
                          <input
                            type="file"
                            accept=".pdf,.docx,.doc,.pptx,.ppt,.txt"
                            onChange={handleMaterialFileUpload}
                            className="hidden"
                          />
                          <Upload className="w-6 h-6 text-slate-400 group-hover:text-primary transition mb-1" />
                          {newMaterialFileName ? (
                            <div className="space-y-0.5">
                              <span className="font-bold text-slate-800 text-xs block truncate max-w-[200px]">
                                {newMaterialFileName}
                              </span>
                              <span className="text-[10px] font-mono text-emerald-600 font-semibold block">
                                {newMaterialFileSize} • Ready to upload
                              </span>
                            </div>
                          ) : (
                            <div className="space-y-0.5">
                              <span className="text-xs font-semibold text-slate-700 block">
                                Click or drag file to attach
                              </span>
                              <span className="text-[10px] text-slate-400 font-mono block">
                                PDF, Microsoft Word (DOCX), Slides
                              </span>
                            </div>
                          )}
                        </label>
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        <div className="space-y-1">
                          <label className="block font-semibold text-slate-700">Format</label>
                          <select
                            className="w-full border border-slate-200 rounded-xl p-2.5 bg-white text-xs font-medium"
                            value={newMaterialType}
                            onChange={(e) => setNewMaterialType(e.target.value as any)}
                          >
                            <option value="PDF">PDF Presentation</option>
                            <option value="Document">Word Document (.docx)</option>
                            <option value="Slide">Lecture Slides (.pptx)</option>
                            <option value="Video">Video Lecture URL</option>
                          </select>
                        </div>

                        <div className="space-y-1">
                          <label className="block font-semibold text-slate-700">Chapter / Week</label>
                          <input
                            type="text"
                            className="w-full border border-slate-200 rounded-xl p-2.5 text-xs font-medium"
                            placeholder="e.g. Week 4"
                            value={newMaterialChapter}
                            onChange={(e) => setNewMaterialChapter(e.target.value)}
                          />
                        </div>
                      </div>

                      <div className="space-y-1">
                        <label className="block font-semibold text-slate-700">Description & Syllabus Targets</label>
                        <textarea
                          rows={3}
                          className="w-full border border-slate-200 rounded-xl p-2.5 text-xs font-medium focus:ring-2 focus:ring-primary/20 focus:border-primary transition"
                          placeholder="Specify chapter concepts, prerequisites, or reading goals..."
                          value={newMaterialDesc}
                          onChange={(e) => setNewMaterialDesc(e.target.value)}
                        />
                      </div>

                      <button
                        type="button"
                        onClick={async () => {
                          const published = await handleAddMaterial();
                          if (published) setShowUploadMaterial(false);
                        }}
                        className="w-full bg-primary hover:bg-primary-600 text-white py-2.5 rounded-xl font-bold flex items-center justify-center space-x-2 transition shadow-xs cursor-pointer text-xs"
                      >
                        <Upload className="w-4 h-4" />
                        <span>Publish Handout to Students</span>
                      </button>
                    </div>
                  </div>
                  </div>
                )}

                <div className="grid grid-cols-1 gap-6">
                  <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-6 shadow-xs space-y-4">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 pb-3">
                      <div>
                        <h3 className="font-display font-bold text-slate-800 text-base">Published Resources</h3>
                        <p className="text-xs text-slate-400 font-mono">
                          {materials.filter((m) => String(m.courseId) === String(selectedCourseId)).length} Resources active in {getActiveCourse()?.courseCode || "—"}
                        </p>
                      </div>

                      <div className="flex items-center space-x-1 bg-slate-100 p-1 rounded-xl text-[11px] font-medium overflow-x-auto scrollbar-none">
                        {["ALL", "PDF", "Document", "Slide"].map((fmt) => (
                          <button
                            key={fmt}
                            type="button"
                            onClick={() => setMaterialFilterFormat(fmt)}
                            className={`px-2.5 py-1 rounded-lg transition cursor-pointer font-semibold whitespace-nowrap ${materialFilterFormat === fmt
                                ? "bg-white text-slate-900 shadow-2xs font-bold"
                                : "text-slate-500 hover:text-slate-800"
                              }`}
                          >
                            {fmt === "ALL" ? "All Formats" : fmt === "Document" ? "DOCX" : fmt}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="divide-y divide-slate-100 max-h-[65vh] overflow-y-auto pr-1 space-y-2">
                      {materials
                        .filter((m) => String(m.courseId) === String(selectedCourseId))
                        .filter((m) => (materialFilterFormat === "ALL" ? true : m.fileType === materialFilterFormat))
                        .map((m) => {
                          const isPdf = m.fileType === "PDF" || m.fileName?.endsWith(".pdf");
                          const isDocx = m.fileType === "Document" || m.fileName?.endsWith(".docx");

                          return (
                            <div
                              key={m.id}
                              className="p-3 sm:p-4 rounded-xl border border-slate-100 hover:border-slate-200 hover:bg-slate-50/50 transition flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                            >
                              <div className="space-y-1.5 flex-1">
                                <div className="flex items-center space-x-2 flex-wrap gap-y-1">
                                  <span
                                    className={`text-[10px] font-mono font-bold uppercase px-2 py-0.5 rounded-md ${isPdf
                                        ? "bg-red-100 text-red-700 border border-red-200"
                                        : isDocx
                                          ? "bg-blue-100 text-blue-700 border border-blue-200"
                                          : "bg-amber-100 text-amber-700 border border-amber-200"
                                      }`}
                                  >
                                    {isPdf ? "PDF" : isDocx ? "DOCX" : m.fileType}
                                  </span>

                                  {m.chapterWeek && (
                                    <span className="text-[10px] font-mono font-medium text-slate-500 bg-slate-100 px-2 py-0.5 rounded">
                                      {m.chapterWeek}
                                    </span>
                                  )}

                                  <span className="text-[10px] font-mono text-slate-400">
                                    {m.fileSize || "1.8 MB"}
                                  </span>

                                  <span className="text-[10px] font-mono text-slate-400">
                                    • {new Date(m.uploadedAt).toLocaleDateString()}
                                  </span>
                                </div>

                                <h4 className="font-bold text-slate-800 text-sm">{m.title}</h4>
                                <p className="text-xs text-slate-500 line-clamp-2 leading-relaxed">{m.description}</p>
                              </div>

                              <div className="flex items-center space-x-2 self-end sm:self-center shrink-0">
                                <button
                                  type="button"
                                  onClick={() => setPreviewMaterial(m)}
                                  className="px-2.5 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-100 text-slate-700 text-xs font-semibold flex items-center space-x-1 transition cursor-pointer"
                                  title="Preview Document"
                                >
                                  <Eye className="w-3.5 h-3.5 text-primary" />
                                  <span>Preview</span>
                                </button>

                                <button
                                  type="button"
                                  onClick={() => downloadCourseMaterial(m.title, m.fileName, m.fileType, m.fileData, m.description)}
                                  className="px-2.5 py-1.5 rounded-lg border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 text-xs font-semibold flex items-center space-x-1 transition cursor-pointer"
                                  title="Download File"
                                >
                                  <Download className="w-3.5 h-3.5" />
                                  <span>Download</span>
                                </button>

                                <button
                                  type="button"
                                  onClick={() => setConfirmAction({ kind: "delete-material", materialId: m.id, title: m.title })}
                                  className="p-1.5 text-slate-400 hover:text-red-500 rounded-lg hover:bg-red-50 transition cursor-pointer"
                                  title="Delete Resource"
                                >
                                  <Trash className="w-4 h-4" />
                                </button>
                              </div>
                            </div>
                          );
                        })}

                      {materials.filter((m) => String(m.courseId) === String(selectedCourseId)).length === 0 && (
                        <div className="text-center py-12 text-slate-400 space-y-2">
                          <FileText className="w-10 h-10 mx-auto text-slate-200" />
                          <p className="text-xs">No materials uploaded yet for this course. Use + Upload Material or a sample button above to add PDF or DOCX handouts.</p>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </motion.div>
            )}

            {/* ✅ STORE REQUISITIONS TAB */}
            {activeTab === "store_requisitions" && (
              <motion.div
                initial={{ opacity: 0, y: 15 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -15 }}
                key="instructor-store-requisitions-tab"
                className="space-y-6"
              >
                {/* Header Banner */}
                <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                  <div>
                    <h3 className="font-bold text-slate-900 text-base flex items-center space-x-2">
                      <Boxes className="w-5 h-5 text-amber-600" />
                      <span>Laboratory & Course Material Requisitions (የዕቃ መጠየቂያ)</span>
                    </h3>
                    <p className="text-xs text-slate-500 mt-1 max-w-2xl">
                      Submit Model 20 requisitions for laboratory microcontrollers, sensors, cables, exam printing paper, and classroom teaching aids directly to Property & Store Administration.
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => setShowNewRequisitionModal(true)}
                    className="px-4 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold transition flex items-center space-x-1.5 shadow-xs cursor-pointer whitespace-nowrap"
                  >
                    <Plus className="w-4 h-4" />
                    <span>Submit New Requisition (M20)</span>
                  </button>
                </div>

                {/* KPI Metrics */}
                <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
                  <div className="p-4 bg-white border border-slate-200 rounded-2xl shadow-xs space-y-1">
                    <span className="text-[11px] text-slate-500">My Total Requisitions</span>
                    <div className="text-xl font-bold font-mono text-slate-900 tabular-nums">
                      {myStoreRequisitions.length}
                    </div>
                    <span className="text-[10px] text-slate-400">{user.department || "Department not registered"}</span>
                  </div>

                  <div className="p-4 bg-white border border-slate-200 rounded-2xl shadow-xs space-y-1">
                    <span className="text-[11px] text-slate-500">Pending Review</span>
                    <div className="text-xl font-bold font-mono text-amber-600 tabular-nums">
                      {myStoreRequisitions.filter((r) => r.status === "PENDING_APPROVAL").length}
                    </div>
                    <span className="text-[10px] text-slate-400">At Store Directorate</span>
                  </div>

                  <div className="p-4 bg-white border border-slate-200 rounded-2xl shadow-xs space-y-1">
                    <span className="text-[11px] text-slate-500">Approved & Dispatched</span>
                    <div className="text-xl font-bold font-mono text-emerald-600 tabular-nums">
                      {myStoreRequisitions.filter((r) => r.status === "APPROVED" || r.status === "DISPATCHED").length}
                    </div>
                    <span className="text-[10px] text-slate-400">With Model 22 Vouchers</span>
                  </div>

                  <div className="p-4 bg-white border border-slate-200 rounded-2xl shadow-xs space-y-1">
                    <span className="text-[11px] text-slate-500">Store Catalog Items</span>
                    <div className="text-xl font-bold font-mono text-blue-600 tabular-nums">
                      {storeCatalog.length}
                    </div>
                    <span className="text-[10px] text-slate-400">Available to Request</span>
                  </div>
                </div>

                {/* Requisitions List */}
                <div className="bg-white border border-slate-200 rounded-2xl shadow-xs overflow-hidden">
                  <div className="p-4 border-b border-slate-100 flex items-center justify-between">
                    <h4 className="font-bold text-xs text-slate-800 uppercase tracking-wider font-mono">
                      Department Requisition History & Status
                    </h4>
                    <span className="text-xs text-slate-400 font-mono">
                      Store Officer: Solomon Kassa
                    </span>
                  </div>

                  {myStoreRequisitions.length === 0 ? (
                    <div className="p-8 text-center text-slate-400 text-xs">
                      No requisitions submitted yet. Click "Submit New Requisition" to request lab kits or teaching supplies.
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-100">
                      {myStoreRequisitions.map((req) => (
                        <div key={req.id} className="p-4 hover:bg-slate-50/50 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-xs">
                          <div className="space-y-1 min-w-0">
                            <div className="flex items-center space-x-2">
                              <span className="font-mono font-bold text-slate-900">{req.requisitionNumber}</span>
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-slate-100 text-slate-700">
                                {req.urgency}
                              </span>
                              <span
                                className={`px-2 py-0.5 rounded-full text-[10px] font-mono font-bold ${
                                  req.status === "PENDING_APPROVAL"
                                    ? "bg-amber-100 text-amber-800"
                                    : req.status === "APPROVED"
                                    ? "bg-blue-100 text-blue-800"
                                    : req.status === "DISPATCHED"
                                    ? "bg-emerald-100 text-emerald-800"
                                    : "bg-red-100 text-red-800"
                                }`}
                              >
                                {req.status}
                              </span>
                            </div>
                            <div className="font-semibold text-slate-800">{req.purpose}</div>
                            <div className="text-[11px] text-slate-500 flex items-center space-x-2">
                              <span>Items: {(req.items || []).map((i) => `${i.itemName} (${i.quantityRequested} ${i.unit})`).join(", ")}</span>
                              <span>·</span>
                              <span className="font-mono">{req.requestedDate}</span>
                              {req.dispatchVoucherNumber && (
                                <>
                                  <span>·</span>
                                  <span className="font-mono text-emerald-700 font-bold">Issue Note: {req.dispatchVoucherNumber}</span>
                                </>
                              )}
                            </div>
                          </div>

                          <button
                            type="button"
                            onClick={() => setActiveRequisitionVoucher(req)}
                            className="px-3 py-1.5 rounded-xl border border-slate-200 text-slate-700 hover:bg-slate-100 text-xs font-semibold flex items-center space-x-1 shrink-0"
                          >
                            <Printer className="w-3.5 h-3.5" />
                            <span>Official Voucher</span>
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Available Store Items Quick Picker */}
                <div className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs space-y-3">
                  <h4 className="font-bold text-xs text-slate-800 uppercase tracking-wider font-mono flex items-center space-x-1.5">
                    <Package className="w-4 h-4 text-primary" />
                    <span>Available Store Catalog Items (የሚገኙ እቃዎች)</span>
                  </h4>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                    {availableStoreCatalog.map((item) => (
                      <div
                        key={item.id}
                        className="p-3 bg-slate-50 rounded-xl border border-slate-200 space-y-1.5 flex flex-col justify-between"
                      >
                        <div>
                          <div className="flex items-center justify-between text-[11px] font-mono">
                            <span className="font-bold text-slate-900">{item.itemCode}</span>
                            <span className="text-emerald-700 font-bold">{item.quantityInStock} {item.unit} in stock</span>
                          </div>
                          <h5 className="font-semibold text-xs text-slate-800 mt-1 truncate">{item.name}</h5>
                          <p className="text-[11px] text-slate-400 truncate">{item.warehouseLocation}</p>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setReqSelectedItemId(String(item.id));
                            setShowNewRequisitionModal(true);
                          }}
                          className="w-full py-1.5 bg-slate-200 hover:bg-slate-300 text-slate-800 rounded-lg text-xs font-bold transition flex items-center justify-center space-x-1 mt-2 cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          <span>Request This Item</span>
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              </motion.div>
            )}

            {activeTab === "assignments" && (
              <motion.div
                initial={{ opacity: 0, y: 15 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -15 }}
                className="space-y-6"
                key="instructor-assignments-tab"
              >
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                  <div>
                    <h2 className="text-xl sm:text-2xl font-display font-bold text-slate-900">Grade Student Submissions</h2>
                    <p className="text-slate-500 text-xs sm:text-sm">Review uploaded files from students, evaluate continuous assessment points, and record feedback.</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowCreateAssignment((current) => !current)}
                    aria-expanded={showCreateAssignment}
                    className="shrink-0 inline-flex items-center justify-center space-x-1.5 rounded-lg bg-primary px-4 py-2.5 text-xs font-semibold text-white shadow-sm transition hover:bg-primary-600"
                  >
                    <PlusCircle className="w-4 h-4" />
                    <span>+ Create New Assignment</span>
                  </button>
                </div>

                {showCreateAssignment && (
                  <div
                    className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-xs"
                    onClick={() => setShowCreateAssignment(false)}
                  >
                    <div
                      role="dialog"
                      aria-modal="true"
                      aria-labelledby="create-assignment-title"
                      className="max-w-2xl w-full max-h-[85vh] overflow-y-auto bg-white border border-slate-200 rounded-2xl p-4 sm:p-6 shadow-2xl space-y-3"
                      onClick={(event) => event.stopPropagation()}
                    >
                      <div className="flex items-center justify-between gap-3 border-b border-slate-100 pb-3">
                        <h3 id="create-assignment-title" className="font-display font-bold text-slate-800 text-base flex items-center space-x-2">
                          <PlusCircle className="w-5 h-5 text-primary" />
                          <span>Create New Assignment</span>
                        </h3>
                        <button
                          type="button"
                          onClick={() => setShowCreateAssignment(false)}
                          className="flex h-8 w-8 items-center justify-center rounded-lg text-xl text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
                          aria-label="Close Create New Assignment"
                        >
                          ×
                        </button>
                      </div>

                      <div className="space-y-2 text-xs">
                    <label className="block font-semibold text-slate-700">Title *</label>
                    <input
                      type="text"
                      className="w-full border border-slate-200 rounded-lg p-2.5 text-xs"
                      placeholder="e.g. Chapter 4 Lab Report"
                      value={newAssignTitle}
                      onChange={(e) => setNewAssignTitle(e.target.value)}
                    />

                    <label className="block font-semibold text-slate-700">Due Date *</label>
                    <input
                      type="datetime-local"
                      className="w-full border border-slate-200 rounded-lg p-2.5 text-xs"
                      value={newAssignDueDate}
                      onChange={(e) => setNewAssignDueDate(e.target.value)}
                    />

                    <label className="block font-semibold text-slate-700">Description *</label>
                    <textarea
                      rows={3}
                      className="w-full border border-slate-200 rounded-lg p-2.5 text-xs"
                      placeholder="Instructions for students"
                      value={newAssignDesc}
                      onChange={(e) => setNewAssignDesc(e.target.value)}
                    />

                    <label className="block font-semibold text-slate-700">Attach Material / Reference File <span className="font-normal text-slate-400">(optional)</span></label>
                    <input
                      ref={newAssignAttachmentRef}
                      type="file"
                      accept=".pdf,.doc,.docx,.ppt,.pptx,.xls,.xlsx,.txt,.zip"
                      className="w-full border border-slate-200 rounded-lg p-2.5 text-xs file:mr-3 file:border-0 file:bg-slate-100 file:px-3 file:py-1.5 file:rounded-md file:text-xs file:font-semibold file:text-slate-700"
                      onChange={(event) => setNewAssignAttachment(event.target.files?.[0] ?? null)}
                    />
                    <p className="text-[10px] text-slate-400">
                      Accepted formats: PDF, DOC, DOCX, PPT, PPTX, XLS, XLSX, TXT, ZIP
                    </p>
                    {newAssignAttachment && (
                      <div className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                        <div className="min-w-0">
                          <p className="truncate font-semibold text-slate-700">{newAssignAttachment.name}</p>
                          <p className="text-[10px] font-mono text-slate-400">
                            {newAssignAttachment.size < 1024
                              ? `${newAssignAttachment.size} B`
                              : newAssignAttachment.size < 1024 * 1024
                              ? `${(newAssignAttachment.size / 1024).toFixed(1)} KB`
                              : `${(newAssignAttachment.size / (1024 * 1024)).toFixed(1)} MB`}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setNewAssignAttachment(null);
                            if (newAssignAttachmentRef.current) newAssignAttachmentRef.current.value = "";
                          }}
                          className="shrink-0 inline-flex items-center space-x-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[10px] font-bold text-slate-600 hover:text-red-600"
                          aria-label="Remove attached file"
                        >
                          <X className="w-3 h-3" />
                          <span>Clear</span>
                        </button>
                      </div>
                    )}

                    <button
                      type="button"
                      onClick={handleAddAssignment}
                      disabled={!newAssignTitle || !newAssignDesc}
                      className="w-full bg-primary hover:bg-primary-600 disabled:bg-slate-200 disabled:text-slate-400 text-white px-5 py-2.5 rounded-lg text-xs font-semibold shadow-sm transition flex items-center justify-center space-x-1.5"
                    >
                      <PlusCircle className="w-3.5 h-3.5" />
                      <span>Publish Assignment to Students</span>
                    </button>
                  </div>
                </div>
                  </div>
                )}
                <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
                  <div className="lg:col-span-2 bg-white border border-slate-200 rounded-xl p-4 sm:p-6 shadow-sm space-y-4">
                    <h3 className="font-display font-bold text-slate-800 text-base">Student Submissions</h3>
                    <div className="divide-y divide-slate-100">
                      {submissions
                        .filter((sub) => String(sub.courseId) === String(selectedCourseId))
                        .map((sub) => (
                          <div
                            key={sub.id}
                            className={`py-4 first:py-0 flex justify-between items-center gap-4 cursor-pointer hover:bg-slate-50/50 p-2 rounded transition ${selectedSubmission?.id === sub.id ? "bg-blue-50/60" : ""
                              }`}
                            onClick={() => {
                              setSelectedSubmission(sub);
                              setGradingScore(sub.score || 0);
                              setGradingFeedback(sub.feedback || "");
                            }}
                          >
                            <div className="space-y-1">
                              <div className="flex items-center space-x-2">
                                <h4 className="font-semibold text-slate-800 text-sm">{sub.studentName}</h4>
                                <span className={`text-[10px] font-mono font-bold px-2 py-0.5 rounded ${sub.status === "GRADED" ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-warning"
                                  }`}>
                                  {sub.status}
                                </span>
                              </div>
                              <p className="text-xs text-slate-500">{sub.assignmentTitle}</p>
                              <p className="text-[10px] font-mono text-slate-400">File: {sub.fileName || "None"}</p>
                            </div>

                            <div className="text-right flex items-center space-x-2">
                              {sub.status === "GRADED" && (
                                <span className="font-mono text-sm font-bold text-slate-800">{sub.score} / 100</span>
                              )}
                              <ChevronRight className="w-4 h-4 text-slate-400" />
                            </div>
                          </div>
                        ))}
                    </div>
                  </div>

                  <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-6 shadow-sm space-y-4 h-fit">
                    <h3 className="font-display font-bold text-slate-800 text-base">Grading Console</h3>
                    {selectedSubmission ? (
                      <div className="space-y-4 text-xs">
                        <div className="p-3 bg-slate-50 rounded-lg space-y-1">
                          <p className="text-[10px] uppercase text-slate-400 font-mono font-bold">Student</p>
                          <p className="font-semibold text-slate-800 text-sm">{selectedSubmission.studentName}</p>
                          <p className="text-[10px] text-slate-500 font-mono">Submitted: {new Date(selectedSubmission.submittedAt).toLocaleString()}</p>
                        </div>

                        <div className="space-y-1">
                          <label className="block font-medium text-slate-600">Assign Score (0 - 100)</label>
                          <input
                            type="number"
                            min={0}
                            max={100}
                            className="w-full border border-slate-200 rounded-lg p-2.5 font-mono text-base font-bold text-slate-800"
                            value={gradingScore}
                            onChange={(e) => setGradingScore(parseInt(e.target.value) || 0)}
                          />
                        </div>

                        <div className="space-y-1">
                          <label className="block font-medium text-slate-600">Feedback Comments</label>
                          <textarea
                            rows={4}
                            className="w-full border border-slate-200 rounded-lg p-2.5"
                            placeholder="Write constructive evaluation notes here..."
                            value={gradingFeedback}
                            onChange={(e) => setGradingFeedback(e.target.value)}
                          />
                        </div>

                        <button
                          onClick={handleGradeSubmission}
                          className="w-full bg-primary hover:bg-primary-600 text-white py-2.5 rounded-lg font-semibold transition"
                        >
                          Submit Score & Feedback
                        </button>
                      </div>
                    ) : (
                      <div className="text-center py-12 text-slate-400 space-y-2">
                        <AlertTriangle className="w-8 h-8 mx-auto text-slate-300" />
                        <p className="text-xs">Select a submission from the list to begin grading.</p>
                      </div>
                    )}
                  </div>
                </div>
              </motion.div>
            )}

            {activeTab === "exams" && (
              <motion.div
                initial={{ opacity: 0, y: 15 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -15 }}
                className="space-y-6"
                key="instructor-exams-tab"
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 pb-4">
                  <div>
                    <h2 className="text-xl sm:text-2xl font-display font-bold text-slate-900 flex items-center space-x-2">
                      <CheckSquare className="w-6 h-6 text-primary" />
                      <span>Exam Preparation & Live Push Portal</span>
                    </h2>
                    <p className="text-slate-500 text-xs sm:text-sm">
                      ፈተና አዘጋጅቶ ደቂቃውን ሞልቶ Push ማድረጊያ — Create exams, configure duration in minutes (ደቂቃ), and push live to enrolled students.
                    </p>
                  </div>

                  <div className="flex items-center space-x-1 bg-slate-100 p-1 rounded-xl overflow-x-auto scrollbar-none">
                    <button
                      type="button"
                      onClick={() => setExamSubTab("manage")}
                      className={`px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer flex items-center space-x-1.5 whitespace-nowrap ${examSubTab === "manage"
                          ? "bg-white text-slate-900 shadow-2xs"
                          : "text-slate-600 hover:text-slate-900"
                        }`}
                    >
                      <ListChecks className="w-3.5 h-3.5 text-primary" />
                      <span>Pushed Exams ({exams.filter((e) => String(e.courseId) === String(selectedCourseId)).length})</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setExamSubTab("author")}
                      className={`px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer flex items-center space-x-1.5 whitespace-nowrap ${examSubTab === "author"
                          ? "bg-white text-slate-900 shadow-2xs"
                          : "text-slate-600 hover:text-slate-900"
                        }`}
                    >
                      <PlusCircle className="w-3.5 h-3.5 text-emerald-600" />
                      <span>Exam Builder (ደቂቃ)</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setExamSubTab("ai")}
                      className={`px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer flex items-center space-x-1.5 whitespace-nowrap ${examSubTab === "ai"
                          ? "bg-white text-slate-900 shadow-2xs"
                          : "text-slate-600 hover:text-slate-900"
                        }`}
                    >
                      <Sparkles className="w-3.5 h-3.5 text-amber-500" />
                      <span>Groq AI Modeler</span>
                    </button>
                  </div>
                </div>

                {examSubTab === "manage" && (
                  <div className="space-y-4">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white border border-slate-200 rounded-2xl p-4 shadow-xs">
                      <div>
                        <h3 className="font-display font-bold text-slate-800 text-sm">
                          Course Assessments for {getActiveCourse()?.courseCode || "—"}: {getActiveCourse()?.courseTitle || "No course selected"}
                        </h3>
                        <p className="text-xs text-slate-500">
                          Click "Push to Students" to broadcast an assessment live into the student Online Examination console.
                        </p>
                      </div>

                      <div className="flex items-center gap-2 flex-wrap">
                        <button
                          type="button"
                          onClick={() => {
                            handleLoadSampleExam();
                            setExamSubTab("author");
                          }}
                          className="px-3 py-1.5 rounded-xl border border-blue-200 bg-blue-50 hover:bg-blue-100 text-blue-700 text-xs font-bold flex items-center space-x-1.5 transition cursor-pointer shadow-2xs"
                        >
                          <FileText className="w-3.5 h-3.5" />
                          <span>Load Midterm Template</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setExamSubTab("author")}
                          className="px-3.5 py-1.5 rounded-xl bg-primary hover:bg-primary-600 text-white text-xs font-bold flex items-center space-x-1.5 transition cursor-pointer shadow-xs"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          <span>Create New Exam</span>
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 gap-4">
                      {exams
                        .filter((ex) => String(ex.courseId) === String(selectedCourseId))
                        .map((ex) => {
                          const isPushed = ex.isPushed || ex.status === "ACTIVE";
                          const attemptsForThisExam = examAttempts.filter((a) => String(a.examId) === String(ex.id));

                          return (
                            <div
                              key={ex.id}
                              className={`p-4 sm:p-5 rounded-2xl border transition bg-white shadow-xs ${isPushed ? "border-emerald-200 bg-emerald-50/10" : "border-slate-200"
                                }`}
                            >
                              <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                                <div className="space-y-2 flex-1">
                                  <div className="flex items-center space-x-2 flex-wrap gap-y-1">
                                    <span
                                      className={`inline-flex items-center space-x-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold border ${isPushed
                                          ? "bg-emerald-100 text-emerald-800 border-emerald-300"
                                          : "bg-slate-100 text-slate-600 border-slate-200"
                                        }`}
                                    >
                                      <span
                                        className={`w-1.5 h-1.5 rounded-full ${isPushed ? "bg-emerald-500 animate-pulse" : "bg-slate-400"
                                          }`}
                                      />
                                      <span>{isPushed ? "LIVE / PUSHED TO STUDENTS" : "DRAFT / UNPUSHED"}</span>
                                    </span>

                                    <span className="px-2 py-0.5 rounded-md bg-blue-50 text-blue-700 text-[10px] font-mono font-bold uppercase">
                                      {ex.category || "EXAM"}
                                    </span>

                                    <span className="px-2 py-0.5 rounded-md bg-amber-50 text-amber-800 text-[11px] font-mono font-bold flex items-center space-x-1">
                                      <Clock className="w-3 h-3 text-amber-600" />
                                      <span>{ex.durationMinutes} ደቂቃ (Mins)</span>
                                    </span>

                                    <span className="text-xs text-slate-500 font-mono">
                                      {ex.questions?.length || 0} Questions • Total {ex.totalMarks} Marks
                                    </span>
                                  </div>

                                  <h4 className="text-base font-display font-bold text-slate-900">{ex.examTitle}</h4>
                                  <p className="text-xs text-slate-600 leading-relaxed max-w-3xl">{ex.instructions}</p>

                                  {ex.pushedAt && (
                                    <p className="text-[10px] font-mono text-emerald-700 font-medium">
                                      🚀 Pushed to students on: {new Date(ex.pushedAt).toLocaleString()}
                                    </p>
                                  )}
                                </div>

                                <div className="flex flex-wrap items-center gap-2 self-start md:self-center shrink-0">
                                  <button
                                    type="button"
                                    onClick={() => setSelectedExamForSubmissions(ex)}
                                    className="px-3 py-2 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-bold flex items-center space-x-1.5 transition cursor-pointer"
                                  >
                                    <Eye className="w-3.5 h-3.5 text-primary" />
                                    <span>Submissions ({attemptsForThisExam.length})</span>
                                  </button>

                                  <button
                                    type="button"
                                    onClick={() => handleTogglePush(ex)}
                                    className={`px-3.5 py-2 rounded-xl text-xs font-bold flex items-center space-x-1.5 transition cursor-pointer shadow-xs ${isPushed
                                        ? "bg-amber-500 hover:bg-amber-600 text-white"
                                        : "bg-emerald-600 hover:bg-emerald-700 text-white"
                                      }`}
                                  >
                                    <Send className="w-3.5 h-3.5" />
                                    <span>{isPushed ? "Unpublish / Recall" : "Push Live to Students"}</span>
                                  </button>

                                  <button
                                    type="button"
                                    onClick={() => setConfirmAction({ kind: "delete-exam", examId: ex.id, title: ex.examTitle })}
                                    className="p-2 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-xl transition cursor-pointer"
                                    title="Delete Exam"
                                  >
                                    <Trash className="w-4 h-4" />
                                  </button>
                                </div>
                              </div>
                            </div>
                          );
                        })}

                      {exams.filter((ex) => String(ex.courseId) === String(selectedCourseId)).length === 0 && (
                        <div className="text-center py-16 bg-white border border-slate-200 rounded-2xl text-slate-400 space-y-3">
                          <CheckSquare className="w-12 h-12 mx-auto text-slate-300" />
                          <p className="text-sm font-semibold text-slate-600">No exams authored for this course yet</p>
                          <p className="text-xs text-slate-400 max-w-md mx-auto">
                            Use the Exam Builder to prepare questions, specify the timer in minutes (ደቂቃ), and push directly to students.
                          </p>
                          <button
                            type="button"
                            onClick={() => {
                              handleLoadSampleExam();
                              setExamSubTab("author");
                            }}
                            className="px-4 py-2 bg-primary hover:bg-primary-600 text-white text-xs font-bold rounded-xl transition cursor-pointer shadow-xs"
                          >
                            Load Sample Midterm & Push
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {examSubTab === "author" && (
                  <div className="space-y-6">
                    <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-6 shadow-xs space-y-5">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-4">
                        <div>
                          <h3 className="font-display font-bold text-slate-800 text-base sm:text-lg">
                            Exam Authoring Studio (ፈተና አዘጋጅቶ ደቂቃውን ሞልቶ Push ማድረጊያ)
                          </h3>
                          <p className="text-xs text-slate-500">
                            Configure assessment parameters, timer duration in minutes (ደቂቃ), question marks, and push live.
                          </p>
                        </div>

                        <button
                          type="button"
                          onClick={handleLoadSampleExam}
                          className="px-3 py-1.5 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 text-xs font-bold transition cursor-pointer flex items-center space-x-1.5"
                        >
                          <FileText className="w-3.5 h-3.5 text-primary" />
                          <span>Fill with Standard Midterm</span>
                        </button>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
                        <div className="md:col-span-2 space-y-1">
                          <label className="block font-semibold text-slate-700">Exam Title *</label>
                          <input
                            type="text"
                            className="w-full border border-slate-200 rounded-xl p-2.5 text-xs font-medium focus:ring-2 focus:ring-primary/20 focus:border-primary"
                            placeholder="e.g. Distributed Systems & Cloud Midterm Examination"
                            value={authorExamTitle}
                            onChange={(e) => setAuthorExamTitle(e.target.value)}
                          />
                        </div>

                        <div className="space-y-1">
                          <label className="block font-semibold text-slate-700">Assessment Category</label>
                          <select
                            className="w-full border border-slate-200 rounded-xl p-2.5 bg-white text-xs font-medium"
                            value={authorExamCategory}
                            onChange={(e) => setAuthorExamCategory(e.target.value as any)}
                          >
                            <option value="MID_EXAM">Midterm Exam (50%)</option>
                            <option value="FINAL_EXAM">Final Exam (50%)</option>
                            <option value="QUIZ">Quiz Assessment</option>
                            <option value="TEST">Laboratory Test</option>
                          </select>
                        </div>
                      </div>

                      <div className="p-4 rounded-xl border border-amber-200 bg-amber-50/60 space-y-2">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                          <label className="block font-bold text-amber-900 text-xs flex items-center space-x-1.5">
                            <Clock className="w-4 h-4 text-amber-600" />
                            <span>የፈተናው የጊዜ ርዝማኔ በደቂቃ (Exam Duration in Minutes) *</span>
                          </label>
                          <span className="text-[11px] font-mono font-bold text-amber-800 bg-amber-100 px-2 py-0.5 rounded">
                            {authorExamDuration} ደቂቃ (Minutes)
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <input
                            type="number"
                            min={5}
                            max={240}
                            step={5}
                            className="w-28 border border-amber-300 bg-white rounded-xl p-2 text-sm font-mono font-bold text-slate-900 focus:ring-2 focus:ring-amber-400"
                            value={authorExamDuration}
                            onChange={(e) => setAuthorExamDuration(Math.max(5, parseInt(e.target.value) || 10))}
                          />
                          <span className="text-xs font-medium text-amber-900">ደቂቃ</span>

                          <div className="flex items-center space-x-1.5 sm:ml-auto flex-wrap">
                            <span className="text-[10px] uppercase font-bold text-amber-700 mr-1">Presets:</span>
                            {[15, 20, 30, 45, 60, 90, 120].map((mins) => (
                              <button
                                key={mins}
                                type="button"
                                onClick={() => setAuthorExamDuration(mins)}
                                className={`px-2 py-1 rounded-lg text-xs font-bold font-mono transition cursor-pointer ${authorExamDuration === mins
                                    ? "bg-amber-600 text-white shadow-2xs"
                                    : "bg-white/80 hover:bg-white text-amber-900 border border-amber-200"
                                  }`}
                              >
                                {mins} ደቂቃ
                              </button>
                            ))}
                          </div>
                        </div>
                      </div>

                      <div className="space-y-1 text-xs">
                        <label className="block font-semibold text-slate-700">Instructions to Candidates</label>
                        <textarea
                          rows={2}
                          className="w-full border border-slate-200 rounded-xl p-2.5 text-xs font-medium"
                          placeholder="Instructions, academic integrity policy, continuous auto-saving details..."
                          value={authorExamInstructions}
                          onChange={(e) => setAuthorExamInstructions(e.target.value)}
                        />
                      </div>

                      <div className="space-y-4 pt-3 border-t border-slate-100">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                          <h4 className="font-display font-bold text-slate-800 text-sm flex items-center space-x-2 flex-wrap">
                            <span>Questions Pool</span>
                            <span className="text-xs font-mono font-bold bg-slate-100 text-slate-700 px-2 py-0.5 rounded-full">
                              {authorQuestions.length} Questions • Total {authorQuestions.reduce((sum, q) => sum + (q.marks || 5), 0)} Marks
                            </span>
                          </h4>

                          <button
                            type="button"
                            onClick={handleAddQuestion}
                            className="px-3 py-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold flex items-center space-x-1 transition cursor-pointer w-fit"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            <span>Add Question</span>
                          </button>
                        </div>

                        <div className="space-y-4">
                          {authorQuestions.map((q, qIndex) => (
                            <div key={qIndex} className="p-3 sm:p-4 rounded-2xl border border-slate-200 bg-slate-50/60 space-y-3">
                              <div className="flex flex-wrap items-center justify-between gap-3">
                                <span className="font-bold text-slate-800 text-xs flex items-center space-x-2">
                                  <span className="w-5 h-5 rounded-full bg-primary text-white text-[10px] flex items-center justify-center font-bold">
                                    {qIndex + 1}
                                  </span>
                                  <span>Question {qIndex + 1}</span>
                                </span>

                                <div className="flex items-center space-x-2 flex-wrap gap-y-1">
                                  <select
                                    className="border border-slate-200 bg-white rounded-lg px-2 py-1 text-xs font-medium"
                                    value={q.questionType}
                                    onChange={(e) => {
                                      const nextType = e.target.value as "MCQ" | "TF";
                                      handleUpdateQuestion(qIndex, {
                                        questionType: nextType,
                                        options: nextType === "TF" ? ["True", "False"] : ["Option A", "Option B", "Option C", "Option D"],
                                        correctAnswer: nextType === "TF" ? "True" : "Option A"
                                      });
                                    }}
                                  >
                                    <option value="MCQ">Multiple Choice</option>
                                    <option value="TF">True / False</option>
                                  </select>

                                  <div className="flex items-center space-x-1">
                                    <input
                                      type="number"
                                      min={1}
                                      max={50}
                                      className="w-14 border border-slate-200 bg-white rounded-lg px-2 py-1 text-xs font-mono font-bold text-center"
                                      value={q.marks || 5}
                                      onChange={(e) =>
                                        handleUpdateQuestion(qIndex, { marks: Math.max(1, parseInt(e.target.value) || 5) })
                                      }
                                    />
                                    <span className="text-[10px] font-semibold text-slate-500">Marks</span>
                                  </div>

                                  <button
                                    type="button"
                                    onClick={() => handleRemoveQuestion(qIndex)}
                                    className="text-slate-400 hover:text-red-500 p-1 transition cursor-pointer"
                                    title="Remove Question"
                                  >
                                    <Trash className="w-4 h-4" />
                                  </button>
                                </div>
                              </div>

                              <input
                                type="text"
                                className="w-full border border-slate-200 rounded-xl p-2.5 bg-white text-xs font-medium focus:ring-2 focus:ring-primary/20"
                                placeholder="Enter question stem here..."
                                value={q.questionText}
                                onChange={(e) => handleUpdateQuestion(qIndex, { questionText: e.target.value })}
                              />

                              <div className="space-y-2 pt-1">
                                <p className="text-[10px] uppercase font-bold text-slate-500">
                                  Options (Select radio button for the correct key answer):
                                </p>
                                <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                                  {q.options?.map((opt, optIndex) => (
                                    <div
                                      key={optIndex}
                                      className={`p-2 rounded-xl border flex items-center space-x-2 transition ${q.correctAnswer === opt
                                          ? "bg-emerald-50/80 border-emerald-300"
                                          : "bg-white border-slate-200"
                                        }`}
                                    >
                                      <input
                                        type="radio"
                                        name={`correct_${qIndex}`}
                                        checked={q.correctAnswer === opt}
                                        onChange={() => handleUpdateQuestion(qIndex, { correctAnswer: opt })}
                                        className="text-emerald-600 focus:ring-emerald-500 cursor-pointer"
                                      />
                                      <input
                                        type="text"
                                        disabled={q.questionType === "TF"}
                                        className="w-full border-none p-0 text-xs font-medium bg-transparent focus:ring-0"
                                        value={opt}
                                        onChange={(e) => {
                                          const newOpts = [...(q.options || [])];
                                          const oldVal = newOpts[optIndex];
                                          newOpts[optIndex] = e.target.value;
                                          const updatedCorrect = q.correctAnswer === oldVal ? e.target.value : q.correctAnswer;
                                          handleUpdateQuestion(qIndex, { options: newOpts, correctAnswer: updatedCorrect });
                                        }}
                                      />
                                    </div>
                                  ))}
                                </div>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>

                      <div className="flex flex-col sm:flex-row items-center justify-end gap-3 pt-4 border-t border-slate-100">
                        <button
                          type="button"
                          onClick={() => handlePushExam(false)}
                          className="w-full sm:w-auto px-4 py-2.5 rounded-xl border border-slate-300 hover:bg-slate-50 text-slate-700 text-xs font-bold transition cursor-pointer"
                        >
                          Save as Draft (Unpushed)
                        </button>

                        <button
                          type="button"
                          onClick={() => handlePushExam(true)}
                          className="w-full sm:w-auto px-6 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center justify-center space-x-2 transition cursor-pointer shadow-sm"
                        >
                          <Send className="w-4 h-4" />
                          <span>🚀 Push Live to Students ({authorExamDuration} ደቂቃ)</span>
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                {examSubTab === "ai" && (
                  <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                    <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-6 shadow-xs space-y-4 h-fit">
                      <h3 className="font-display font-bold text-slate-800 text-base flex items-center space-x-2">
                        <Sparkles className="w-4 h-4 text-amber-500" />
                        <span>AI Question Parameters</span>
                      </h3>
                      <div className="space-y-4 text-xs">
                        <div className="space-y-1">
                          <label className="block font-medium text-slate-600">Topic Outline / Learning Objective</label>
                          <input
                            type="text"
                            className="w-full border border-slate-200 rounded-xl p-2.5 font-medium"
                            placeholder="e.g. Unified Modeling Language Diagrams"
                            value={smartTopic}
                            onChange={(e) => setSmartTopic(e.target.value)}
                          />
                        </div>

                        <div className="space-y-1">
                          <label className="block font-medium text-slate-600">Quantity of Questions</label>
                          <select
                            className="w-full border border-slate-200 rounded-xl p-2.5 bg-white font-mono"
                            value={smartQty}
                            onChange={(e) => setSmartQty(parseInt(e.target.value))}
                          >
                            <option value={3}>3 Questions</option>
                            <option value={4}>4 Questions</option>
                            <option value={5}>5 Questions</option>
                            <option value={8}>8 Questions</option>
                          </select>
                        </div>

                        <div className="space-y-1">
                          <label className="block font-medium text-slate-600">Difficulty Grade</label>
                          <div className="grid grid-cols-3 gap-2">
                            {["Easy", "Medium", "Hard"].map((lvl) => (
                              <button
                                key={lvl}
                                type="button"
                                onClick={() => setSmartDifficulty(lvl)}
                                className={`py-2 rounded-xl font-semibold text-center transition cursor-pointer ${smartDifficulty === lvl
                                    ? "bg-primary text-white"
                                    : "bg-slate-100 hover:bg-slate-200 text-slate-600"
                                  }`}
                              >
                                {lvl}
                              </button>
                            ))}
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={handleGenerateSmartExam}
                          disabled={generatingExam}
                          className="w-full bg-slate-900 hover:bg-slate-800 text-white py-3 rounded-xl font-semibold flex items-center justify-center space-x-2 transition disabled:bg-slate-200 disabled:text-slate-400 shadow-xs cursor-pointer"
                        >
                          {generatingExam ? (
                            <>
                              <div className="w-4 h-4 border-2 border-slate-400 border-t-white rounded-full animate-spin" />
                              <span>Modeling Exam Patterns...</span>
                            </>
                          ) : (
                            <>
                              <BrainCircuit className="w-4 h-4 text-primary" />
                              <span>Generate Questions via AI</span>
                            </>
                          )}
                        </button>
                      </div>
                    </div>

                    <div className="lg:col-span-2 bg-white border border-slate-200 rounded-2xl p-4 sm:p-6 shadow-xs space-y-4">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 pb-3">
                        <h3 className="font-display font-bold text-slate-800 text-base">Generated Questions Output</h3>
                        {generatedQuestions.length > 0 && (
                          <div className="flex items-center space-x-2 flex-wrap gap-y-2">
                            <button
                              type="button"
                              onClick={handleCopyAiQuestionsToBuilder}
                              className="bg-blue-600 hover:bg-blue-700 text-white px-3 py-1.5 rounded-xl text-xs font-semibold shadow-xs transition cursor-pointer flex items-center space-x-1"
                            >
                              <Plus className="w-3.5 h-3.5" />
                              <span>Load into Builder & Set ደቂቃ</span>
                            </button>
                            <button
                              type="button"
                              onClick={handleSaveGeneratedExam}
                              className="bg-emerald-600 hover:bg-emerald-700 text-white px-3.5 py-1.5 rounded-xl text-xs font-semibold shadow-xs transition cursor-pointer flex items-center space-x-1"
                            >
                              <Send className="w-3.5 h-3.5" />
                              <span>Publish Direct</span>
                            </button>
                          </div>
                        )}
                      </div>

                      <div className="space-y-6 max-h-[60vh] overflow-y-auto pr-2">
                        {generatedQuestions.length > 0 ? (
                          generatedQuestions.map((q, idx) => (
                            <div key={idx} className="bg-slate-50 border border-slate-100 rounded-2xl p-4 sm:p-5 space-y-3">
                              <div className="flex flex-wrap justify-between items-start gap-2">
                                <h4 className="font-semibold text-slate-800 text-sm flex-1">
                                  Question {idx + 1}: <span className="font-normal text-slate-700">{q.questionText}</span>
                                </h4>
                                <span className="text-[10px] font-mono bg-blue-50 text-primary px-2.5 py-0.5 rounded font-bold uppercase">
                                  {q.questionType} • {q.marks || 5} Marks
                                </span>
                              </div>

                              {q.options && q.options.length > 0 && (
                                <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-xs">
                                  {q.options.map((opt: string, optIdx: number) => (
                                    <div
                                      key={optIdx}
                                      className={`p-2.5 rounded-xl border flex items-center space-x-2 ${opt === q.correctAnswer
                                          ? "bg-emerald-50 border-emerald-200 text-emerald-900 font-semibold"
                                          : "bg-white border-slate-200"
                                        }`}
                                    >
                                      <div
                                        className={`w-3.5 h-3.5 rounded-full flex items-center justify-center border shrink-0 ${opt === q.correctAnswer
                                            ? "bg-emerald-600 text-white border-emerald-300"
                                            : "border-slate-300"
                                          }`}
                                      >
                                        {opt === q.correctAnswer && <Check className="w-2.5 h-2.5" />}
                                      </div>
                                      <span>{opt}</span>
                                    </div>
                                  ))}
                                </div>
                              )}

                              <p className="text-xs font-mono text-emerald-700">
                                <strong>Key Answer:</strong> {q.correctAnswer}
                              </p>
                            </div>
                          ))
                        ) : (
                          <div className="text-center py-20 text-slate-400 space-y-3">
                            <Sparkles className="w-12 h-12 mx-auto text-slate-200 animate-pulse" />
                            <p className="text-xs">
                              Define your topic and click generate. Our server-side Gemini auditor will generate high-fidelity examination pools.
                            </p>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                )}
              </motion.div>
            )}

            {activeTab === "grades" && (
              <motion.div
                initial={{ opacity: 0, y: 15 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -15 }}
                className="space-y-6"
                key="instructor-grades-tab"
              >
                <div>
                  <h2 className="text-xl sm:text-2xl font-display font-bold text-slate-900">Calculate & Submit Final Grades</h2>
                  <p className="text-slate-500 text-xs sm:text-sm">
                    Submit evaluated scores to the Registrar. Final grade submission automatically validates student attendance metrics (UC-I-09).
                  </p>
                </div>

                <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-sm">
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs md:text-sm min-w-[820px]">
                      <thead>
                        <tr className="border-b border-slate-200 bg-slate-50/50 text-slate-400 font-mono text-xs">
                          <th className="p-4">Student Name</th>
                          <th className="p-4">Assessment (50)</th>
                          <th className="p-4">Mid-Exam (20)</th>
                          <th className="p-4">Final Exam (30)</th>
                          <th className="p-4">Total (100)</th>
                          <th className="p-4">Grade Point</th>
                          <th className="p-4">Status</th>
                          <th className="p-4 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 text-slate-700">
                        {grades
                          .filter((g) => String(g.courseId) === String(selectedCourseId))
                          .map((g) => (
                            <tr key={g.id}>
                              <td className="p-4 font-semibold text-slate-800">{g.studentName}</td>
                              <td className="p-4 font-mono">{g.continuousAssessmentScore}</td>
                              <td className="p-4 font-mono">{g.midExamScore}</td>
                              <td className="p-4 font-mono">{g.finalExamScore}</td>
                              <td className="p-4 font-mono font-bold text-slate-950">{g.totalGrade}%</td>
                              <td className="p-4 font-mono text-slate-800 font-bold">{g.letterGrade} ({g.gradePoint.toFixed(2)})</td>
                              <td className="p-4">
                                <span className={`text-[10px] font-mono font-bold px-2 py-0.5 rounded ${g.status === "APPROVED"
                                    ? "bg-emerald-50 text-emerald-700"
                                    : g.status === "SUBMITTED"
                                      ? "bg-blue-50 text-primary"
                                      : "bg-slate-100 text-slate-500"
                                  }`}>
                                  {g.status}
                                </span>
                              </td>
                              <td className="p-4 text-right">
                                <div className="flex items-center justify-end space-x-2">
                                  {g.status === "CALCULATED" && (
                                    <button
                                      onClick={() => handleSubmitFinalGrade(g.id)}
                                      className="bg-primary hover:bg-primary-600 text-white px-3.5 py-1.5 rounded-lg text-xs font-semibold shadow-sm transition"
                                    >
                                      Submit Final Grade
                                    </button>
                                  )}

                                  {g.status === "SUBMITTED" && (
                                    <span className="text-xs text-blue-700 font-semibold flex items-center space-x-1 bg-blue-50 px-2.5 py-1 rounded-lg border border-blue-200">
                                      <Clock className="w-3.5 h-3.5" />
                                      <span>Awaiting Registrar Approval</span>
                                    </span>
                                  )}

                                  {g.status === "APPROVED" && (
                                    <span className="text-xs text-emerald-700 font-semibold flex items-center space-x-1 bg-emerald-50 px-2.5 py-1 rounded-lg border border-emerald-200">
                                      <CheckCircle2 className="w-3.5 h-3.5" />
                                      <span>Approved & Locked</span>
                                    </span>
                                  )}

                                  {g.status === "RETURNED" && (
                                    <button
                                      onClick={() => handleSubmitFinalGrade(g.id)}
                                      className="bg-amber-600 hover:bg-amber-700 text-white px-3.5 py-1.5 rounded-lg text-xs font-semibold transition"
                                    >
                                      Resubmit
                                    </button>
                                  )}
                                </div>
                              </td>
                            </tr>
                          ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </motion.div>
            )}

            {activeTab === "attendance" && (
              <motion.div
                initial={{ opacity: 0, y: 15 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -15 }}
                className="space-y-6"
                key="instructor-attendance-tab"
              >
                <InstructorAttendanceManager
                  instructor={user}
                  courses={courses}
                  selectedCourseId={selectedCourseId}
                  onAttendanceUpdated={loadData}
                />

                <div>
                  <h2 className="text-xl sm:text-2xl font-display font-bold text-slate-900">
                    Course Attendance Ledger
                  </h2>
                  <p className="text-slate-500 text-xs sm:text-sm">
                    Live records from the database. Filtered by your active course. Attendance below 80% triggers a warning.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-xs">
                    <span className="text-[10px] font-mono text-slate-500 uppercase tracking-wider">Total Students</span>
                    <div className="text-2xl font-display font-bold text-slate-900 mt-1">
                      {attendanceRecords.filter((a) => String(a.courseId) === String(selectedCourseId)).length}
                    </div>
                  </div>
                  <div className="bg-white border border-emerald-200 rounded-xl p-4 shadow-xs">
                    <span className="text-[10px] font-mono text-emerald-700 uppercase tracking-wider">Meeting Minimum (≥80%)</span>
                    <div className="text-2xl font-display font-bold text-emerald-700 mt-1">
                      {attendanceRecords.filter(
                        (a) => String(a.courseId) === String(selectedCourseId) && a.attendancePercentage >= 80
                      ).length}
                    </div>
                  </div>
                  <div className="bg-white border border-red-200 rounded-xl p-4 shadow-xs">
                    <span className="text-[10px] font-mono text-red-700 uppercase tracking-wider">Below Minimum (&lt;80%)</span>
                    <div className="text-2xl font-display font-bold text-red-700 mt-1">
                      {attendanceRecords.filter(
                        (a) => String(a.courseId) === String(selectedCourseId) && a.attendancePercentage < 80
                      ).length}
                    </div>
                  </div>
                </div>

                <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-sm">
                  <div className="p-4 border-b border-slate-100 bg-slate-50/50 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <h3 className="font-display font-bold text-slate-800 text-base">
                      Attendance Roster — {getActiveCourse()?.courseCode || "—"}
                    </h3>
                    <button
                      type="button"
                      onClick={loadData}
                      className="px-3 py-1.5 rounded-xl border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-semibold transition cursor-pointer"
                    >
                      Refresh
                    </button>
                  </div>

                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs md:text-sm min-w-[720px]">
                      <thead>
                        <tr className="border-b border-slate-200 bg-slate-50/50 text-slate-400 font-mono text-[11px]">
                          <th className="p-4">Student</th>
                          <th className="p-4">Course</th>
                          <th className="p-4 text-center">Attended</th>
                          <th className="p-4 text-center">Total</th>
                          <th className="p-4 text-center">Percentage</th>
                          <th className="p-4 text-center">Status</th>
                          <th className="p-4 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 text-slate-700">
                        {attendanceRecords
                          .filter((a) => String(a.courseId) === String(selectedCourseId))
                          .map((rec) => (
                            <tr key={rec.id} className="hover:bg-slate-50/40">
                              <td className="p-4">
                                <div className="font-semibold text-slate-800">{rec.studentName || "Unnamed"}</div>
                                <div className="text-[10px] font-mono text-slate-400">ID: {rec.studentId}</div>
                              </td>
                              <td className="p-4 font-mono text-xs">{rec.courseCode || "—"}</td>
                              <td className="p-4 text-center font-mono">{rec.attendedSessions}</td>
                              <td className="p-4 text-center font-mono">{rec.totalSessions}</td>
                              <td className="p-4 text-center">
                                <span className={`font-mono font-bold ${rec.attendancePercentage >= 80 ? "text-emerald-700" : "text-red-700"
                                  }`}>
                                  {rec.attendancePercentage.toFixed(1)}%
                                </span>
                              </td>
                              <td className="p-4 text-center">
                                {rec.attendancePercentage >= 80 ? (
                                  <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200">
                                    ✓ OK
                                  </span>
                                ) : (
                                  <span className="text-[10px] font-mono font-bold px-2 py-0.5 rounded bg-red-50 text-red-700 border border-red-200">
                                    ⚠ BELOW MIN
                                  </span>
                                )}
                              </td>
                              <td className="p-4 text-right">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingAttendance(rec);
                                    setAttendedInput(rec.attendedSessions);
                                    setTotalInput(rec.totalSessions);
                                  }}
                                  className="px-3 py-1.5 rounded-lg bg-primary hover:bg-primary-600 text-white text-xs font-semibold transition cursor-pointer"
                                >
                                  Update
                                </button>
                              </td>
                            </tr>
                          ))}

                        {attendanceRecords.filter((a) => String(a.courseId) === String(selectedCourseId)).length === 0 && (
                          <tr>
                            <td colSpan={7} className="p-8 text-center text-slate-400 text-xs">
                              No attendance records for {getActiveCourse()?.courseCode || "this course"} yet.
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>

                {editingAttendance && (
                  <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
                    <div className="bg-white w-full max-w-md rounded-2xl overflow-hidden shadow-2xl p-6 space-y-4">
                      <h3 className="font-display font-bold text-lg text-slate-800 border-b border-slate-100 pb-3">
                        Update Attendance
                      </h3>
                      <div className="space-y-3 text-xs">
                        <div className="p-3 bg-slate-50 rounded-lg">
                          <p className="text-[10px] font-mono text-slate-400 uppercase tracking-wider">Student</p>
                          <p className="font-semibold text-slate-800 text-sm">{editingAttendance.studentName}</p>
                          <p className="text-[10px] font-mono text-slate-500">Course: {editingAttendance.courseCode}</p>
                        </div>

                        <div className="grid grid-cols-2 gap-3">
                          <div className="space-y-1">
                            <label className="block text-slate-600 font-medium">Attended Sessions</label>
                            <input
                              type="number"
                              min={0}
                              className="w-full border border-slate-200 rounded-lg p-2.5 font-mono"
                              value={attendedInput}
                              onChange={(e) => setAttendedInput(parseInt(e.target.value) || 0)}
                            />
                          </div>
                          <div className="space-y-1">
                            <label className="block text-slate-600 font-medium">Total Sessions</label>
                            <input
                              type="number"
                              min={1}
                              className="w-full border border-slate-200 rounded-lg p-2.5 font-mono"
                              value={totalInput}
                              onChange={(e) => setTotalInput(parseInt(e.target.value) || 1)}
                            />
                          </div>
                        </div>

                        <div className="bg-blue-50 border border-blue-100 rounded-lg p-3 text-xs">
                          <span className="text-slate-500">New Percentage: </span>
                          <strong className="text-blue-800 font-mono">
                            {totalInput > 0 ? ((attendedInput / totalInput) * 100).toFixed(1) : 0}%
                          </strong>
                          {totalInput > 0 && (attendedInput / totalInput) * 100 < 80 && (
                            <span className="ml-2 text-red-600 font-semibold">(Below minimum)</span>
                          )}
                        </div>
                      </div>

                      <div className="flex space-x-3 pt-4">
                        <button
                          type="button"
                          onClick={() => setEditingAttendance(null)}
                          className="flex-1 py-2.5 border border-slate-200 rounded-lg text-xs font-semibold text-slate-600 hover:bg-slate-50 transition cursor-pointer"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          onClick={handleSaveAttendance}
                          className="flex-1 py-2.5 bg-primary hover:bg-primary-600 text-white rounded-lg text-xs font-semibold shadow-sm transition cursor-pointer"
                        >
                          Save
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </motion.div>
            )}

            {activeTab === "analytics" && (
              <motion.div
                initial={{ opacity: 0, y: 15 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -15 }}
                className="space-y-6"
                key="instructor-analytics-tab"
              >
                <div>
                  <h2 className="text-xl sm:text-2xl font-display font-bold text-slate-900 flex items-center space-x-2">
                    <Activity className="w-6 h-6 text-primary" />
                    <span>Predictive Student Analytics </span>
                  </h2>
                  <p className="text-slate-500 text-xs sm:text-sm">
                    Classify students as at-risk or not at-risk based on attendance rate, assessment trends
                  </p>
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                  <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-6 shadow-sm space-y-4 h-fit">
                    <h3 className="font-display font-bold text-slate-800 text-base">Select Student</h3>
                    <div className="space-y-3 text-xs">
                      <select
                        className="w-full border border-slate-200 rounded-lg p-2.5 bg-white font-medium"
                        value={analyzingStudentId}
                        onChange={(e) => setAnalyzingStudentId(e.target.value)}
                        disabled={loadingStudents}
                      >
                        {loadingStudents ? (
                          <option value="">Loading students…</option>
                        ) : studentOptions.length === 0 ? (
                          <option value="">No students in database</option>
                        ) : (
                          studentOptions.map((s) => (
                            <option key={s.id} value={s.id}>
                              {s.name} {s.studentId ? `(${s.studentId})` : ""}
                            </option>
                          ))
                        )}
                      </select>

                      <button
                        onClick={handlePredictDropoutRisk}
                        disabled={calculatingPredictor || !analyzingStudentId}
                        className="w-full bg-slate-950 hover:bg-slate-800 text-white py-2.5 rounded-lg font-semibold flex items-center justify-center space-x-2 transition disabled:bg-slate-100 disabled:text-slate-400 shadow"
                      >
                        {calculatingPredictor ? (
                          <>
                            <div className="w-4 h-4 border-2 border-slate-400 border-t-white rounded-full animate-spin" />
                            <span>Computing risk logit...</span>
                          </>
                        ) : (
                          <>
                            <Sparkles className="w-4 h-4 text-warning" />
                            <span>Run AI Risk Prediction</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>

                  <div className="lg:col-span-2 bg-white border border-slate-200 rounded-xl p-4 sm:p-6 shadow-sm space-y-6">
                    <h3 className="font-display font-bold text-slate-800 text-base border-b border-slate-100 pb-3">
                      Risk Prediction Report
                    </h3>

                    {analyticsResult ? (
                      <div className="space-y-6 text-xs md:text-sm">
                        <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 bg-slate-50 p-4 sm:p-5 rounded-xl border border-slate-100">
                          <div>
                            <span className="text-[10px] font-mono text-slate-400 uppercase font-bold tracking-wider">Classification Status</span>
                            <h4 className={`text-xl font-display font-bold mt-1 ${analyticsResult.status === "High Risk" ? "text-red-600"
                                : analyticsResult.status === "Moderate Risk" ? "text-amber-600"
                                : analyticsResult.status === "Insufficient Data" ? "text-slate-500"
                                : "text-emerald-600"
                              }`}>
                              {analyticsResult.status}
                            </h4>
                          </div>

                          <div className="text-right">
                            <span className="text-[10px] font-mono text-slate-400 uppercase font-bold tracking-wider">Dropout Probability</span>
                            <span className="block text-2xl font-display font-bold text-slate-800">
                              {analyticsResult.riskProbability}%
                            </span>
                          </div>
                        </div>

                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-center">
                          <div className="bg-slate-50/50 p-3 rounded-lg border border-slate-100">
                            <span className="block text-[10px] text-slate-400 font-mono">ATTENDANCE</span>
                            <strong className="block text-base mt-1 text-slate-800">{analyticsResult.metrics?.attendance}%</strong>
                          </div>
                          <div className="bg-slate-50/50 p-3 rounded-lg border border-slate-100">
                            <span className="block text-[10px] text-slate-400 font-mono">AVG GRADE</span>
                            <strong className="block text-base mt-1 text-slate-800">{analyticsResult.metrics?.grade}%</strong>
                          </div>
                          <div className="bg-slate-50/50 p-3 rounded-lg border border-slate-100">
                            <span className="block text-[10px] text-slate-400 font-mono">SUBMISSIONS</span>
                            <strong className="block text-base mt-1 text-slate-800">{analyticsResult.metrics?.submissions}%</strong>
                          </div>
                          <div className="bg-slate-50/50 p-3 rounded-lg border border-slate-100">
                            <span className="block text-[10px] text-slate-400 font-mono">LIBRARY LOGINS</span>
                            <strong className="block text-base mt-1 text-slate-800">{analyticsResult.metrics?.library}</strong>
                          </div>
                        </div>

                        <div className="space-y-2">
                          <span className="block text-[10px] uppercase font-mono tracking-wider text-slate-400">Advisor Evaluation & Justification</span>
                          <p className="bg-blue-50/30 text-slate-700 p-4 rounded-xl border border-blue-50 text-xs md:text-sm leading-relaxed">
                            {analyticsResult.feedback}
                          </p>
                        </div>

                        {analyticsResult.interventions && analyticsResult.interventions.length > 0 && (
                          <div className="space-y-2">
                            <span className="block text-[10px] uppercase font-mono tracking-wider text-slate-400">Intervention Protocols</span>
                            <ul className="list-disc pl-5 space-y-1.5 text-slate-600 text-xs">
                              {analyticsResult.interventions.map((item: string, idx: number) => (
                                <li key={idx}>{item}</li>
                              ))}
                            </ul>
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="text-center py-20 text-slate-400 space-y-2">
                        <Sparkles className="w-12 h-12 mx-auto text-slate-200" />
                        <p className="text-xs">Select a student and trigger risk analysis to compute regression status.</p>
                      </div>
                    )}
                  </div>
                </div>
              </motion.div>
            )}

            {activeTab === "facilities" && (
              <motion.div
                initial={{ opacity: 0, y: 15 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -15 }}
                key="instructor-facilities-tab"
              >
                <SmartCampusFacilities user={user} />
              </motion.div>
            )}

            {activeTab === "zoom" && (
              <motion.div
                initial={{ opacity: 0, y: 15 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -15 }}
                key="instructor-zoom-tab"
              >
                <InstructorZoomManager
                  instructor={user}
                  courses={courses}
                  selectedCourseId={selectedCourseId}
                />
              </motion.div>
            )}

            {activeTab === "alerts" && (
              <motion.div
                initial={{ opacity: 0, y: 15 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -15 }}
                key="instructor-alerts-tab"
              >
                <SmartCampusAlerts user={user} />
              </motion.div>
            )}
          </AnimatePresence>
        </main>
      </div>

      <CourseMaterialModal
        material={previewMaterial}
        onClose={() => setPreviewMaterial(null)}
      />

      <ExamSubmissionsModal
        exam={selectedExamForSubmissions}
        attempts={examAttempts}
        onClose={() => setSelectedExamForSubmissions(null)}
      />

      <ConfirmDialog
        open={confirmAction !== null}
        loading={confirmLoading}
        variant={
          confirmAction?.kind === "delete-material" || confirmAction?.kind === "delete-exam"
            ? "danger"
            : confirmAction?.kind === "override-attendance"
            ? "warning"
            : "primary"
        }
        title={
          confirmAction?.kind === "delete-material"
            ? "Delete this material?"
            : confirmAction?.kind === "delete-exam"
            ? "Delete this exam?"
            : confirmAction?.kind === "override-attendance"
            ? "Attendance below minimum"
            : confirmAction?.kind === "toggle-exam-push"
            ? confirmAction.nextPushed
              ? "Push exam live to students?"
              : "Unpublish this exam?"
            : ""
        }
        description={
          confirmAction?.kind === "delete-material" ? (
            <>
              <strong>{confirmAction.title}</strong> will be permanently removed. Students
              will no longer be able to download or preview it.
            </>
          ) : confirmAction?.kind === "delete-exam" ? (
            <>
              <strong>{confirmAction.title}</strong> and all its submissions will be permanently deleted.
            </>
          ) : confirmAction?.kind === "override-attendance" ? (
            <>
              <strong>{confirmAction.studentName}</strong> has only met 70% attendance. University policy
              (UC-I-09) requires 80% minimum. Do you have official clearance to proceed with grade submission?
            </>
          ) : confirmAction?.kind === "toggle-exam-push" ? (
            confirmAction.nextPushed ? (
              <>Students will see <strong>{confirmAction.examTitle}</strong> immediately in their exam console.</>
            ) : (
              <>Students will lose access to <strong>{confirmAction.examTitle}</strong>. It will return to draft.</>
            )
          ) : null
        }
        confirmLabel={
          confirmAction?.kind === "delete-material"
            ? "Delete material"
            : confirmAction?.kind === "delete-exam"
            ? "Delete exam"
            : confirmAction?.kind === "override-attendance"
            ? "Override & submit"
            : confirmAction?.kind === "toggle-exam-push"
            ? confirmAction.nextPushed
              ? "Push live"
              : "Unpublish"
            : "Confirm"
        }
        onCancel={() => {
          if (confirmLoading) return;
          setConfirmAction(null);
        }}
        onConfirm={async () => {
          if (!confirmAction) return;

          setConfirmLoading(true);
          try {
            if (confirmAction.kind === "delete-material") {
              await CampusDatabase.deleteMaterial(confirmAction.materialId);
              setMaterials((prev) => prev.filter((x) => x.id !== confirmAction.materialId));
              notify.success("Material deleted", confirmAction.title);
            }

            if (confirmAction.kind === "delete-exam") {
              await CampusDatabase.deleteExam(confirmAction.examId);
              setExams((prev) => prev.filter((x) => x.id !== confirmAction.examId));
              notify.success("Exam deleted", confirmAction.title);
            }

            if (confirmAction.kind === "override-attendance") {
              await executeSubmitFinalGrade(confirmAction.gradeId);
              return;
            }

            if (confirmAction.kind === "toggle-exam-push") {
              await executeTogglePush(confirmAction.examId, confirmAction.nextPushed);
              return;
            }
          } catch (err: any) {
            notify.error("Action failed", err?.message ?? "Unknown error");
          } finally {
            setConfirmLoading(false);
            setConfirmAction(null);
          }
        }}
      />

      {/* ✅ NEW REQUISITION MODAL FOR INSTRUCTOR (z-[999] so assistants/top bars can never cover it) */}
      <AnimatePresence>
        {showNewRequisitionModal && (
          <div className="fixed inset-0 z-[999] flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-xs">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="bg-white text-slate-900 rounded-3xl max-w-lg w-full shadow-2xl overflow-hidden font-sans border border-slate-200"
            >
              <div className="university-gradient p-5 text-white flex items-center justify-between border-b border-amber-500/20">
                <div className="flex items-center space-x-2.5">
                  <Package className="w-5 h-5 text-amber-400" />
                  <div>
                    <h3 className="font-bold text-sm">Submit Material Requisition (Model 20)</h3>
                    <p className="text-[11px] text-amber-300 font-mono">የዕቃ መጠየቂያ እና ማዘዣ</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowNewRequisitionModal(false)}
                  className="p-1 rounded-lg text-slate-300 hover:text-white"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <form onSubmit={handleSubmitStoreRequisition} className="p-6 space-y-4 text-xs max-h-[80vh] overflow-y-auto">
                <div className="space-y-1">
                  <label className="font-bold text-slate-800">Department / Laboratory *</label>
                  <select required value={reqDepartment} onChange={(event) => { setReqDepartment(event.target.value); setReqSelectedItemId(""); }} className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-slate-900">
                    <option value="">Select your registered department / lab</option>
                    {storeDepartments.filter((department) =>
                      [department.code, department.name].some((value) => value.trim().toLowerCase() === (user.department || "").trim().toLowerCase())
                    ).map((department) => <option key={department.id} value={department.code}>{department.name}</option>)}
                  </select>
                  {!storeDepartments.some((department) =>
                    [department.code, department.name].some((value) => value.trim().toLowerCase() === (user.department || "").trim().toLowerCase())
                  ) && <p className="text-[11px] text-amber-700">Your staff department must be registered and active before submitting a requisition.</p>}
                </div>
                <div className="space-y-1">
                  <label className="font-bold text-slate-800">Item Category</label>
                  <select value={reqCategory} onChange={(event) => { setReqCategory(event.target.value); setReqSelectedItemId(""); }} className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-slate-900">
                    <option value="ALL">All registered categories</option>
                    {storeCategories.map((category) => <option key={category.id} value={category.code}>{category.name}</option>)}
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="font-bold text-slate-800">Select Item From University Store *</label>
                  <select
                    required
                    value={reqSelectedItemId}
                    onChange={(e) => setReqSelectedItemId(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-slate-900 focus:outline-none"
                  >
                    <option value="">-- Choose item --</option>
                    {availableStoreCatalog.map((it) => (
                      <option key={it.id} value={String(it.id)}>
                        {it.itemCode} - {it.name} (Stock: {it.quantityInStock} {it.unit})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="font-bold text-slate-800">Quantity Required *</label>
                    <input
                      type="number"
                      min={1}
                      required
                      value={reqItemQty}
                      onChange={(e) => setReqItemQty(Number(e.target.value))}
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 font-mono text-slate-900"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="font-bold text-slate-800">Urgency Level *</label>
                    <select
                      value={reqUrgency}
                      onChange={(e) => setReqUrgency(e.target.value as any)}
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-slate-900"
                    >
                      <option value="ROUTINE">Routine Academic</option>
                      <option value="URGENT">Urgent (Lab Session)</option>
                      <option value="CRITICAL">Critical (Final Exam/Accreditation)</option>
                    </select>
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="font-bold text-slate-800">Purpose / Course / Lab Justification *</label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. Course SOFT401 Embedded Hardware Lab"
                    value={reqPurpose}
                    onChange={(e) => setReqPurpose(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-slate-900"
                  />
                </div>

                <div className="space-y-1">
                  <label className="font-bold text-slate-800">Additional Remarks / Delivery Instructions</label>
                  <textarea
                    rows={2}
                    placeholder="e.g. Please deliver to Block B, Lab 1 before Monday 9:00 AM..."
                    value={reqRemarks}
                    onChange={(e) => setReqRemarks(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-slate-900"
                  />
                </div>

                <div className="flex justify-end space-x-2 pt-3 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() => setShowNewRequisitionModal(false)}
                    className="px-4 py-2 rounded-xl border border-slate-200 text-slate-600 font-bold cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={reqSubmitting}
                    className="px-5 py-2 rounded-xl bg-amber-600 hover:bg-amber-500 disabled:opacity-60 disabled:cursor-not-allowed text-white font-bold transition shadow-xs cursor-pointer"
                  >
                    {reqSubmitting ? "Sending..." : "Send to Store Manager"}
                  </button>
                </div>
              </form>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* ✅ PRINTABLE VOUCHER MODAL FOR INSTRUCTOR */}
      <AnimatePresence>
        {activeRequisitionVoucher && (
          <div className="fixed inset-0 z-[999] flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-xs">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="bg-white text-slate-900 rounded-3xl max-w-2xl w-full shadow-2xl overflow-hidden font-sans border border-slate-200"
            >
              <div className="bg-slate-900 text-white p-4 flex items-center justify-between">
                <div className="flex items-center space-x-2">
                  <Printer className="w-5 h-5 text-amber-400" />
                  <span className="font-bold text-sm">Official Model 20 / 22 Material Voucher</span>
                </div>
                <div className="flex items-center space-x-2">
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="px-3 py-1 bg-amber-500 hover:bg-amber-400 text-slate-950 rounded-lg text-xs font-bold transition flex items-center space-x-1 cursor-pointer"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>Print Voucher</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveRequisitionVoucher(null)}
                    className="p-1 rounded-lg text-slate-400 hover:text-white"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>
              </div>

              <div className="p-8 space-y-6 max-h-[75vh] overflow-y-auto text-xs font-serif">
                <div className="text-center space-y-1 border-b-2 border-slate-900 pb-4">
                  <div className="flex items-center justify-center space-x-3 mb-2">
                    <UniversitySeal className="w-12 h-12" />
                  </div>
                  <h2 className="font-bold text-sm tracking-wide uppercase">Federal Democratic Republic of Ethiopia</h2>
                  <h3 className="font-bold text-base text-slate-900">MEKDELA AMBA UNIVERSITY</h3>
                  <p className="text-xs text-slate-700 italic">Property Administration & Store Directorate</p>
                  <div className="inline-block border border-slate-900 px-3 py-1 rounded mt-2 font-mono font-bold text-xs bg-slate-50">
                    MODEL 20: MATERIAL REQUISITION & ISSUE VOUCHER
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-4 text-xs font-sans">
                  <div>
                    <div><strong>Requisition No:</strong> <span className="font-mono">{activeRequisitionVoucher.requisitionNumber}</span></div>
                    <div><strong>Issue Note:</strong> <span className="font-mono text-emerald-700 font-bold">{activeRequisitionVoucher.dispatchVoucherNumber || "M22-PENDING"}</span></div>
                    <div><strong>Department:</strong> {activeRequisitionVoucher.department}</div>
                  </div>
                  <div className="text-right">
                    <div><strong>Date:</strong> <span className="font-mono">{activeRequisitionVoucher.requestedDate}</span></div>
                    <div><strong>Requester:</strong> {activeRequisitionVoucher.requesterName}</div>
                    <div><strong>Status:</strong> <span className="font-mono font-bold uppercase">{activeRequisitionVoucher.status}</span></div>
                  </div>
                </div>

                <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg text-xs font-sans">
                  <strong>Purpose:</strong> {activeRequisitionVoucher.purpose}
                </div>

                <table className="w-full text-left text-xs border border-slate-300 font-sans">
                  <thead className="bg-slate-100 font-mono text-[11px] uppercase border-b border-slate-300">
                    <tr>
                      <th className="py-2 px-3 border-r border-slate-300">Item Code</th>
                      <th className="py-2 px-3 border-r border-slate-300">Description</th>
                      <th className="py-2 px-3 border-r border-slate-300 text-right">Qty Requested</th>
                      <th className="py-2 px-3 text-right">Qty Issued</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {(activeRequisitionVoucher.items || []).map((item, idx) => (
                      <tr key={idx}>
                        <td className="py-2 px-3 border-r border-slate-300 font-mono font-bold">{item.itemCode}</td>
                        <td className="py-2 px-3 border-r border-slate-300">{item.itemName}</td>
                        <td className="py-2 px-3 border-r border-slate-300 text-right font-mono">{item.quantityRequested} {item.unit}</td>
                        <td className="py-2 px-3 text-right font-mono font-bold text-emerald-700">
                          {activeRequisitionVoucher.status === "APPROVED" || activeRequisitionVoucher.status === "DISPATCHED" ? item.quantityRequested : 0} {item.unit}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="bg-slate-50 p-4 border-t border-slate-200 flex justify-end">
                <button
                  type="button"
                  onClick={() => setActiveRequisitionVoucher(null)}
                  className="px-5 py-2 bg-slate-800 hover:bg-slate-700 text-white rounded-xl text-xs font-bold cursor-pointer"
                >
                  Close Document
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      <AcademicFooter />
    </div>
  );
}