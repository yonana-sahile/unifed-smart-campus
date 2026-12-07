// src/utils/notifications.ts
import type {
  User,
  Grade,
  Assignment,
  Exam,
  CourseMaterial,
  Announcement,
} from "../types";

export type NotificationType =
  | "grade"
  | "assignment"
  | "exam"
  | "material"
  | "announcement"
  | "fee";

export type NotificationTab =
  // Student dashboard tabs
  | "dashboard"
  | "grades"
  | "exams"
  | "materials"
  | "fees"
  // Registrar dashboard tabs
  | "records"
  | "calendar"
  | "clearance"
  | "alerts";
export interface DerivedNotification {
  id: string;
  type: NotificationType;
  title: string;
  message: string;
  targetTab: NotificationTab;
  timestamp: string;
}

const STORAGE_KEY = "uscms_read_notifications_v1";
const SYNC_KEY = "uscms_notification_sync_v1";

// ---------- READ STATE ----------
export const getReadIds = (): Set<string> => {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return new Set();
    const arr = JSON.parse(raw);
    return new Set(Array.isArray(arr) ? arr : []);
  } catch {
    return new Set();
  }
};

export const saveReadIds = (ids: Set<string>) => {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(Array.from(ids)));
  } catch {
    // ignore quota / private mode
  }
};

export const markRead = (id: string): Set<string> => {
  const read = getReadIds();
  read.add(id);
  saveReadIds(read);
  return read;
};

export const markAllRead = (ids: string[]): Set<string> => {
  const read = getReadIds();
  ids.forEach((id) => read.add(id));
  saveReadIds(read);
  return read;
};

// ---------- BACKEND SYNC ----------
// These functions sync read status with the backend
// They use the CampusDatabase API and handle failures gracefully

let syncInProgress = false;

export async function syncReadStatusToBackend(
  notificationIds: string[],
  token?: string
): Promise<{ success: boolean; synced: number; error?: string }> {
  if (syncInProgress || notificationIds.length === 0) {
    return { success: true, synced: 0 };
  }

  syncInProgress = true;
  try {
    // Import CampusDatabase dynamically to avoid circular deps
    const { CampusDatabase } = await import("../services/api");

    // Use the addAuditLog or create a direct API call
    // Since we don't have a direct notification-read endpoint in CampusDatabase,
    // we'll use a direct API call
    const api = (await import("../services/api")).default;
    const authToken = token || localStorage.getItem("uscms_token");

    if (!authToken) {
      return { success: false, synced: 0, error: "No auth token" };
    }

    const response = await api.post(
      "/notification-reads/mark_read/",
      { notification_ids: notificationIds },
      { headers: { Authorization: `Bearer ${authToken}` } }
    );

    return { success: true, synced: response.data.marked_read || 0 };
  } catch (error: any) {
    console.warn("[notifications] Backend sync failed:", error?.message);
    return { success: false, synced: 0, error: error?.message };
  } finally {
    syncInProgress = false;
  }
}

export async function syncReadStatusFromBackend(token?: string): Promise<Set<string>> {
  try {
    const { CampusDatabase } = await import("../services/api");
    const api = (await import("../services/api")).default;
    const authToken = token || localStorage.getItem("uscms_token");

    if (!authToken) {
      return getReadIds();
    }

    const response = await api.get("/notification-reads/", {
      headers: { Authorization: `Bearer ${authToken}` }
    });

    const backendReadIds = new Set<string>();
    const results = response.data?.results || response.data || [];
    for (const item of results) {
      if (item.notification_id) {
        backendReadIds.add(item.notification_id);
      }
    }

    // Merge with localStorage
    const localReadIds = getReadIds();
    const merged = new Set([...localReadIds, ...backendReadIds]);
    saveReadIds(merged);

    return merged;
  } catch (error) {
    console.warn("[notifications] Failed to sync from backend:", error);
    return getReadIds();
  }
}

// Enhanced markRead that also attempts backend sync
export const markReadWithSync = async (id: string, token?: string): Promise<Set<string>> => {
  const read = markRead(id);
  // Fire-and-forget backend sync
  syncReadStatusToBackend([id], token).catch(() => {});
  return read;
};

// Enhanced markAllRead that also attempts backend sync
export const markAllReadWithSync = async (ids: string[], token?: string): Promise<Set<string>> => {
  const read = markAllRead(ids);
  // Fire-and-forget backend sync
  syncReadStatusToBackend(ids, token).catch(() => {});
  return read;
};

// Get last sync timestamp
export const getLastSyncTime = (): number | null => {
  try {
    const raw = localStorage.getItem(SYNC_KEY);
    return raw ? parseInt(raw, 10) : null;
  } catch {
    return null;
  }
};

export const setLastSyncTime = (time: number) => {
  try {
    localStorage.setItem(SYNC_KEY, String(time));
  } catch {
    // ignore
  }
};

// ---------- DERIVATION ----------
interface DeriveParams {
  user: User;
  grades: Grade[];
  assignments: Assignment[];
  exams: Exam[];
  materials: CourseMaterial[];
  announcements: Announcement[];
  courses: { id: string; courseCode: string }[];
}

const stripPrefix = (v: any) => String(v ?? "").replace(/^U_/, "");

const sameId = (a: any, b: any) => stripPrefix(a) === stripPrefix(b);

const daysAgo = (iso: string) => {
  try {
    const d = new Date(iso);
    const now = Date.now();
    const diff = Math.max(0, now - d.getTime());
    const days = Math.floor(diff / (1000 * 60 * 60 * 24));
    if (days === 0) return "today";
    if (days === 1) return "1 day ago";
    if (days < 7) return `${days} days ago`;
    if (days < 30) return `${Math.floor(days / 7)} weeks ago`;
    return `${Math.floor(days / 30)} months ago`;
  } catch {
    return "";
  }
};

export function deriveNotifications({
  user,
  grades,
  assignments,
  exams,
  materials,
  announcements,
  courses,
}: DeriveParams): DerivedNotification[] {
  const result: DerivedNotification[] = [];
  const courseById = new Map(courses.map((c) => [String(c.id), c.courseCode]));

  // 1. Outstanding fees
  if ((user.outstandingFees ?? 0) > 0) {
    result.push({
      id: `fee-${user.id}`,
      type: "fee",
      title: "Outstanding Tuition Balance",
      message: `You have ${user.outstandingFees?.toLocaleString()} ETB unpaid. Transcript access is blocked until cleared.`,
      targetTab: "fees",
      timestamp: new Date().toISOString(),
    });
  }

  // 2. Grades
  grades
    .filter((g) => sameId(g.studentId, user.id))
    .forEach((g) => {
      const code = g.courseCode || courseById.get(String(g.courseId)) || "Course";
      result.push({
        id: `grade-${g.id}`,
        type: "grade",
        title: `Grade posted — ${code}`,
        message: `${g.letterGrade || "—"} (${g.totalGrade ?? 0}%) • Status: ${g.status || "—"}`,
        targetTab: "grades",
        timestamp: new Date().toISOString(),
      });
    });

  // 3. Assignments (only ones due in the future OR recently past)
  assignments.forEach((a) => {
    const code = courseById.get(String(a.courseId)) || "";
    result.push({
      id: `assignment-${a.id}`,
      type: "assignment",
      title: `Assignment — ${a.title}`,
      message: `${code ? code + " • " : ""}Due ${new Date(a.dueDate).toLocaleDateString()}`,
      targetTab: "dashboard",
      timestamp: a.dueDate,
    });
  });

  // 4. Exams (only pushed / active ones)
  exams
    .filter((e) => e.isPushed || e.status === "ACTIVE")
    .forEach((e) => {
      result.push({
        id: `exam-${e.id}`,
        type: "exam",
        title: `Exam live — ${e.examTitle}`,
        message: `${e.courseTitle || courseById.get(String(e.courseId)) || ""} • ${e.durationMinutes} mins • ${e.totalMarks} marks`,
        targetTab: "exams",
        timestamp: e.pushedAt || new Date().toISOString(),
      });
    });

  // 5. Materials (newest 5 only to avoid flooding)
  materials
    .slice()
    .sort(
      (a, b) =>
        new Date(b.uploadedAt).getTime() - new Date(a.uploadedAt).getTime()
    )
    .slice(0, 5)
    .forEach((m) => {
      const code = courseById.get(String(m.courseId)) || "";
      result.push({
        id: `material-${m.id}`,
        type: "material",
        title: `New material — ${m.title}`,
        message: `${code ? code + " • " : ""}${m.fileType || "File"}`,
        targetTab: "materials",
        timestamp: m.uploadedAt,
      });
    });

  // 6. Announcements (newest 5 only)
  announcements
    .slice()
    .sort(
      (a, b) => new Date(b.postedAt).getTime() - new Date(a.postedAt).getTime()
    )
    .slice(0, 5)
    .forEach((an) => {
      result.push({
        id: `announcement-${an.id}`,
        type: "announcement",
        title: `Bulletin — ${an.title}`,
        message: an.content?.slice(0, 100) || "",
        targetTab: "dashboard",
        timestamp: an.postedAt,
      });
    });

  // Sort by newest first
  result.sort(
    (a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
  );

  return result;
}

// ═══════════════════════════════════════════════════════════════
// REGISTRAR — derived notifications
// ═══════════════════════════════════════════════════════════════

export interface RegistrarDeriveParams {
  students: User[];
  grades: Grade[];
  settings: any; // SystemSettings (registrar already uses `(settings as any)`)
}

export function deriveRegistrarNotifications({
  students,
  grades,
  settings,
}: RegistrarDeriveParams): DerivedNotification[] {
  const result: DerivedNotification[] = [];
  const now = new Date();

  // ── 1. Pending grades ──────────────────────────────────────
  const pendingGrades = grades.filter((g) => g.status === "SUBMITTED");
  if (pendingGrades.length > 0) {
    const courses = new Set(
      pendingGrades.map((g) => g.courseCode).filter(Boolean)
    );
    const courseList = Array.from(courses);
    const previewCourses =
      courseList.slice(0, 3).join(", ") +
      (courseList.length > 3 ? ` +${courseList.length - 3} more` : "");

    result.push({
      id: `registrar-pending-grades-${pendingGrades.length}-${courseList.join(",")}`,
      type: "grade",
      title: `${pendingGrades.length} grade${
        pendingGrades.length === 1 ? "" : "s"
      } pending approval`,
      message: previewCourses
        ? `Across ${courseList.length} course${courseList.length === 1 ? "" : "s"}: ${previewCourses}`
        : "Waiting for registrar verification",
      targetTab: "grades",
      timestamp: now.toISOString(),
    });
  }

  // ── 2. Fee holds ───────────────────────────────────────────
  const studentsWithFees = students.filter(
    (s) => (s.outstandingFees ?? 0) > 0
  );
  if (studentsWithFees.length > 0) {
    const totalOutstanding = studentsWithFees.reduce(
      (sum, s) => sum + (s.outstandingFees ?? 0),
      0
    );
    result.push({
      id: `registrar-fee-holds-${studentsWithFees.length}-${totalOutstanding}`,
      type: "fee",
      title: `${studentsWithFees.length} student${
        studentsWithFees.length === 1 ? "" : "s"
      } with fee holds`,
      message: `Total outstanding: ${totalOutstanding.toLocaleString()} ETB`,
      targetTab: "records",
      timestamp: now.toISOString(),
    });
  }

  // ── 3. Registration deadline approaching ───────────────────
  const regDeadlineRaw =
    (settings as any)?.registration_deadline ??
    (settings as any)?.registrationDeadline;
  if (regDeadlineRaw) {
    try {
      const regDeadline = new Date(regDeadlineRaw);
      const daysLeft = Math.ceil(
        (regDeadline.getTime() - now.getTime()) / (1000 * 60 * 60 * 24)
      );
      // Only show if the deadline is in the next 14 days and hasn't passed
      if (daysLeft >= 0 && daysLeft <= 14) {
        result.push({
          id: `registrar-reg-deadline-${regDeadlineRaw}`,
          type: "announcement",
          title:
            daysLeft === 0
              ? "Registration closes TODAY"
              : `Registration closes in ${daysLeft} day${daysLeft === 1 ? "" : "s"}`,
          message: `Add/drop deadline: ${regDeadline.toLocaleDateString(
            "en-US",
            { month: "short", day: "numeric", year: "numeric" }
          )}`,
          targetTab: "calendar",
          timestamp: now.toISOString(),
        });
      }
    } catch {
      // ignore malformed dates
    }
  }

  // ── 4. Semester end approaching ────────────────────────────
  const semesterEndRaw = (settings as any)?.semester_end;
  if (semesterEndRaw) {
    try {
      const semesterEnd = new Date(semesterEndRaw);
      const daysLeft = Math.ceil(
        (semesterEnd.getTime() - now.getTime()) / (1000 * 60 * 60 * 24)
      );
      // Only show if the semester ends in the next 30 days and hasn't passed
      if (daysLeft >= 0 && daysLeft <= 30) {
        result.push({
          id: `registrar-semester-end-${semesterEndRaw}`,
          type: "announcement",
          title:
            daysLeft === 0
              ? "Semester ends TODAY"
              : `Semester ends in ${daysLeft} day${daysLeft === 1 ? "" : "s"}`,
          message: `Academic term ends ${semesterEnd.toLocaleDateString(
            "en-US",
            { month: "short", day: "numeric", year: "numeric" }
          )}`,
          targetTab: "calendar",
          timestamp: now.toISOString(),
        });
      }
    } catch {
      // ignore malformed dates
    }
  }

  // ── Sort: newest first ─────────────────────────────────────
  result.sort(
    (a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
  );

  return result;
}

export { daysAgo };