import { ATTENDANCE_MINIMUM } from "./instructorConstants";

/** Strip the legacy "U_" prefix everywhere, in one place. */
export const normalizeId = (v: unknown): string => String(v ?? "").replace(/^U_/, "");

/** Numeric ids become numbers; anything else (e.g. "CRS-2026-014") is left untouched. */
export const toApiId = (id: string | number): string | number => {
  const s = String(id);
  return /^\d+$/.test(s) ? Number(s) : s;
};

export const attendancePercent = (attended: number, total: number): number =>
  total > 0 ? (attended / total) * 100 : 0;

export const meetsAttendanceMinimum = (pct: number) => pct >= ATTENDANCE_MINIMUM;

export function findAttendance(records: any[], studentId: unknown, courseId: unknown) {
  return records.find(
    (r) =>
      normalizeId(r.studentId) === normalizeId(studentId) &&
      String(r.courseId) === String(courseId)
  );
}

/** Default due date = one week from now, in datetime-local format (never stale). */
export function defaultDueDate(daysAhead = 7): string {
  const d = new Date(Date.now() + daysAhead * 86_400_000);
  d.setSeconds(0, 0);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/**
 * Continuous assessment out of 50 = average of all GRADED submissions
 * (each scaled by its assignment's maxScore, default 100), not just the latest one.
 */
export function computeContinuousAssessment(
  submissions: any[],
  assignments: any[],
  studentId: unknown,
  courseId: unknown
): number {
  const graded = submissions.filter(
    (s) =>
      s.status === "GRADED" &&
      normalizeId(s.studentId) === normalizeId(studentId) &&
      String(s.courseId) === String(courseId) &&
      typeof s.score === "number"
  );
  if (graded.length === 0) return 0;
  const ratios = graded.map((s) => {
    const a = assignments.find((x) => String(x.id) === String(s.assignmentId));
    const max = a?.maxScore || 100;
    return Math.min(1, Math.max(0, s.score / max));
  });
  const avg = ratios.reduce((a, b) => a + b, 0) / ratios.length;
  return parseFloat((avg * 50).toFixed(1));
}

/**
 * Create questions one by one; if any fails, roll back the ones already created
 * (needs CampusDatabase.deleteQuestion — if it doesn't exist yet, add it to your API).
 */
export async function createQuestionsWithRollback(
  api: { addQuestion: (q: any) => Promise<any>; deleteQuestion?: (id: number) => Promise<any> },
  questions: any[]
): Promise<number[]> {
  const ids: number[] = [];
  try {
    for (const q of questions) {
      const created = await api.addQuestion({
        question_text: q.questionText,
        question_type: q.questionType || "MCQ",
        options: q.options || [],
        correct_answer: q.correctAnswer,
        marks: q.marks || 5,
      });
      if (!created?.id) throw new Error("Server did not return a question id.");
      ids.push(Number(created.id));
    }
    return ids;
  } catch (err) {
    if (api.deleteQuestion) {
      await Promise.allSettled(ids.map((id) => api.deleteQuestion!(id)));
    }
    throw err;
  }
}

/** Reject oversized/wrong files before base64-encoding them into the DB payload. */
export const MAX_UPLOAD_MB = 10;
const ALLOWED_EXT = ["pdf", "doc", "docx", "ppt", "pptx", "txt"];
export function validateUpload(file: File): string | null {
  const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
  if (!ALLOWED_EXT.includes(ext)) return `.${ext} files are not allowed.`;
  if (file.size > MAX_UPLOAD_MB * 1024 * 1024) return `File exceeds ${MAX_UPLOAD_MB} MB.`;
  return null;
}