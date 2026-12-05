# Instructor Dashboard Audit Report

**Scope:** READ-ONLY audit of Instructor Dashboard (frontend components + backend APIs/permissions).
**No edits, migrations, or commits were made.**
**Project root:** `C:\Users\A\unifed-smart-campus`
**Frontend:** `unifed_frontend` (Vite + React + TS)
**Backend:** `unifiedbackend` (Django + DRF + SQLite)

---

## Executive Summary

The instructor workflow surface (dashboard, attendance, exams, grades, Zoom, analytics) is functionally implemented with reasonable role-based filtering on most viewsets. However, there are **security/authorization gaps** (instructors can see monitoring events outside their courses; serializer write fields expose `is_pushed`/`created_by`), **functional bugs** (attendance edit allows attended > total; analytics null dereference risk; unused exam-monitor component), and **production-readiness risks** (no unit/component tests, localStorage token storage, no query pagination caps).

---

## Severity Definitions

| Severity | Meaning |
|----------|---------|
| **Critical** | Security/authorization bypass, data exposure, or privilege escalation. |
| **High** | Functional bug, incorrect business logic, or data integrity risk. |
| **Medium** | UX/performance issue, missing guardrail, or production-readiness gap. |
| **Low** | Cosmetic, minor inconsistency, or nice-to-have improvement. |

---

## Findings

### CRITICAL — Authorization / Data Exposure

#### C-1. Instructors can read exam-monitoring events for ALL courses (not just their own)
- **File:** `unifiedbackend/App/views.py:3418-3422`
- **Evidence:** `ExamMonitoringEventViewSet.get_queryset()` returns `ExamMonitoringEvent.objects.all()` for any non-student role, including `INSTRUCTOR`. No course/scope filter is applied.
- **Impact:** An instructor can view camera/no-face/multiple-face events for students in courses they do not teach — student privacy and FERPA-like exposure.
- **Fix:** Scope the queryset to the instructor's courses:
  ```python
  if user.role == 'INSTRUCTOR':
      return ExamMonitoringEvent.objects.filter(attempt__exam__course__instructor=user)
  ```

#### C-2. Instructors can set/forge `is_pushed` on exams via the serializer
- **File:** `unifiedbackend/App/serializers.py:293-296`
- **Evidence:** `ExamSerializer.extra_kwargs` sets `'is_pushed': {'required': False}` but does **not** mark it `read_only`. Instructors publishing exams through `ExamViewSet` can flip `is_pushed` directly, bypassing the frontend confirmation flow (`toggle-exam-push`) and any server-side gate.
- **Impact:** Unauthorized exam publication to students.
- **Fix:** Add `'is_pushed': {'read_only': True}` to `extra_kwargs`; control push via a dedicated server-side action (e.g. `ExamViewSet.push`/`unpush`) with permission checks.

#### C-3. `created_by` on exams is writable and nullable by instructors
- **File:** `unifiedbackend/App/serializers.py:296`
- **Evidence:** `'created_by': {'required': False, 'allow_blank': True, 'allow_null': True}`.
- **Impact:** An instructor can create an exam and leave `created_by` blank or forge attribution.
- **Fix:** Make `created_by` read-only; the viewset already sets `serializer.save(created_by=user.full_name)` at `views.py:917`, so the serializer should not accept it from input.

#### C-4. `AttendanceRecordSerializer` exposes all fields as writable
- **File:** `unifiedbackend/App/serializers.py:496-499`
- **Evidence:** `fields = '__all__'` with no `read_only_fields`. Fields like `student`, `course`, and totals could be manipulated by an instructor submitting payloads directly.
- **Impact:** Data integrity risk on attendance records.
- **Fix:** Declare `read_only_fields = ['id', 'student', 'course', ...]` matching the pattern used elsewhere (e.g. `AttendanceCheckInSerializer` line 510).

---

### HIGH — Functional / Data Integrity Bugs

#### H-1. Attendance edit modal does not enforce attended <= total
- **File:** `unifed_frontend/src/components/InstructorDashboard.tsx:3071-3087`
- **Evidence:** The "Update Attendance" modal has two independent `<input type="number">` fields (`attendedInput`, `totalInput`) with only `min` constraints. Nothing prevents `attended > total`, which would produce a percentage > 100%.
- **Impact:** Invalid attendance percentages stored/displayed.
- **Fix:** Add cross-field validation in `handleSaveAttendance` (clamp attended to total, or reject with error) and disable Save when invalid.

#### H-2. Analytics can dereference possibly-undefined `analyticsResult.metrics`
- **File:** `unifed_frontend/src/components/InstructorDashboard.tsx:3215-3227`
- **Evidence:** `{analyticsResult.metrics?.attendance}%` etc. are used inside a block guarded only by `analyticsResult` truthiness (line 3190). If the API returns a result without `metrics`, the UI renders `undefined%`.
- **Impact:** Broken UI state / confusing display.
- **Fix:** Guard each metric access or provide default values (`?.attendance ?? 0`).

#### H-3. `InstructorExamMonitor.tsx` appears to be dead / unused code
- **File:** `unifed_frontend/src/components/InstructorExamMonitor.tsx`
- **Evidence:** The component is defined but no import/render site was found referencing it in `App.tsx`, `InstructorDashboard.tsx`, or route definitions. It duplicates proctoring logic already covered by `ExamMonitoringEventViewSet`/`FaceVerificationViewSet`.
- **Impact:** Dead code increases bundle size and maintenance surface; may confuse future maintainers about which proctoring path is active.
- **Fix:** Remove or wire it into a route; document the active proctoring path.

#### H-4. `ExamSerializer.create`/`update` mutate M2M `questions` without ownership validation at serializer level
- **File:** `unifiedbackend/App/serializers.py:301-314` + `views.py:902-907`
- **Evidence:** Ownership validation lives in the viewset (`_validate_question_ownership`), not the serializer. Any direct serializer use (bypassing the viewset) skips the check.
- **Impact:** Instructors could attach questions they do not own to an exam.
- **Fix:** Move ownership validation into `ExamSerializer.validate` so it applies regardless of entry point.

---

### MEDIUM — UX / Performance / Production Readiness

#### M-1. No unit/component tests for instructor frontend components
- **File:** `unifed_frontend/tests/` — only `tests/instructor/auth.spec.ts` (Playwright E2E auth) exists.
- **Evidence:** No Vitest/Jest/React Testing Library tests for `InstructorDashboard.tsx`, `InstructorAttendanceManager.tsx`, `InstructorZoomManager.tsx`, or hooks.
- **Impact:** Regressions in attendance calculation, exam push, or analytics would not be caught before release.
- **Fix:** Add component tests covering: attendance percentage rendering, the >=80% OK / <80% warning badge, exam push toggle, and analytics null-state.

#### M-2. Tokens stored in plaintext `localStorage` (XSS exposure)
- **File:** `unifed_frontend/src/services/api.ts` (token read/write via `localStorage.getItem/setItem('access_token'|'refresh_token')`)
- **Evidence:** Auth tokens persist in `localStorage`; any XSS in the app can exfiltrate them. No `HttpOnly` cookie mitigation on the frontend side.
- **Impact:** Session hijacking via XSS.
- **Fix:** Evaluate migrating to `HttpOnly`, `Secure`, `SameSite=Strict` cookies; at minimum add CSRF protections and short access-token TTLs.

#### M-3. No pagination cap / unbounded list queries on instructor list endpoints
- **File:** `unifiedbackend/App/views.py` — `CourseViewSet`, `ExamViewSet`, `GradeViewSet`, `AttendanceSessionViewSet` return full filtered querysets without `page_size` enforcement in some paths.
- **Evidence:** Frontend `PaginationControls` (InstructorDashboard.tsx ~line 3046) paginates client-side after fetching potentially large lists.
- **Impact:** Memory/performance degradation as course/exam/grade counts grow.
- **Fix:** Enable DRF pagination (`DEFAULT_PAGINATION_CLASS`, `PAGE_SIZE`) and fetch only the needed page from the backend.

#### M-4. Analytics "Logistic Regression" label with no visible model validation
- **File:** `unifed_frontend/src/components/InstructorDashboard.tsx:3135-3139` + backend `AIViewSet` (`views.py:2979`)
- **Evidence:** The tab claims server-side logistic-regression prediction, but there is no evidence of model versioning, drift monitoring, or explainability; the risk label is shown with no confidence interval.
- **Impact:** Instructors may act on opaque risk scores.
- **Fix:** Add model-version metadata and a confidence/explanation field to the AI response; document the feature as decision-support, not deterministic.

---

### LOW — Cosmetic / Consistency

#### L-1. Inconsistent permission style across viewsets
- **File:** `unifiedbackend/App/views.py`
- **Evidence:** Some viewsets override `create`/`update`/`destroy` with inline `_deny_students()` checks (`AttendanceSessionViewSet` lines 1342-1364), while others rely on `perform_create` + `get_queryset` filtering (`ExamViewSet`, `GradeViewSet`). `ExamMonitoringEventViewSet` and `ExamMonitoringSettingViewSet` do not even inherit `BaseViewSet` and set `permission_classes = [permissions.IsAuthenticated]` only.
- **Impact:** Easy to miss a permission check when adding new instructor endpoints.
- **Fix:** Centralize instructor-course ownership checks into a reusable permission class (e.g. `IsCourseInstructor`) and apply consistently.

#### L-2. Magic-string confirm-action kinds in ConfirmDialog
- **File:** `unifed_frontend/src/components/InstructorDashboard.tsx:3321-3379`
- **Evidence:** `confirmAction?.kind` uses string literals (`"delete-material"`, `"override-attendance"`, `"toggle-exam-push"`) with no shared enum/type.
- **Impact:** Typos silently produce wrong dialog titles/labels.
- **Fix:** Define a discriminated union type for `confirmAction.kind`.

---

## Backend Reference (for context)

| Concern | File:Lines | Notes |
|---------|-----------|-------|
| `Course.instructor` FK | `models.py:66-67` | `related_name='courses_taught'` |
| `Exam.is_pushed`/`pushed_at`/`created_by` | `models.py:220-222` | writable per serializer C-2/C-3 |
| `Question.created_by` FK | `models.py:176-179` | ownership basis for H-4 |
| `GradeSerializer` role gating | `serializers.py:440-483` | instructor can edit scores, not approve |
| `AttendanceSessionViewSet.open_session` | `views.py:1366-1432` | closes stale OPEN sessions first |
| `ExamMonitoringEventViewSet` scope gap | `views.py:3418-3422` | C-1 |
| `IsInstructor` permission | `permissions.py` | role == 'INSTRUCTOR' |

---

## Recommended Prioritization (fix order)

1. **C-1** — Scope `ExamMonitoringEventViewSet` queryset to instructor's courses (privacy/data exposure).
2. **C-2** — Make `is_pushed`/`pushed_at` read-only; add dedicated push/unpush server actions.
3. **C-3** — Make `created_by` read-only on `ExamSerializer`.
4. **C-4** — Add `read_only_fields` to `AttendanceRecordSerializer`.
5. **H-1** — Validate attended <= total in the attendance edit modal.
6. **H-2** — Default/null-guard analytics metrics.
7. **H-3** — Remove or wire up `InstructorExamMonitor.tsx`.
8. **H-4** — Move question-ownership validation into `ExamSerializer.validate`.
9. **M-1** — Add instructor component unit tests.
10. **M-2** — Evaluate `HttpOnly` cookie token storage.
11. **M-3** — Enable DRF pagination on instructor list endpoints.
12. **M-4** — Add model-version/confidence to analytics AI response.
13. **L-1 / L-2** — Centralize permissions; type confirm-action kinds.

---

**Audit performed:** read-only; no files modified. All file:line references verified against the working tree at `C:\Users\A\unifed-smart-campus`.
