import { useEffect, useState } from "react";
import { Download, Printer, RefreshCw } from "lucide-react";
import { CampusDatabase } from "../services/api";
import type { AcademicAnalyticsFilters, AcademicAnalyticsReport, User } from "../types";

const programs = ["Regular", "Extension", "Distance", "Remedial"];

function BarChart({ title, labels, values, color }: {
  title: string;
  labels: string[];
  values: number[];
  color: string;
}) {
  const max = Math.max(1, ...values);
  return (
    <section className="rounded-xl border border-slate-200 bg-white p-4">
      <h3 className="mb-4 text-sm font-bold text-slate-800">{title}</h3>
      {values.every((value) => value === 0) ? (
        <p className="py-8 text-center text-sm text-slate-500">No data for this selection.</p>
      ) : (
        <div className="space-y-3" role="img" aria-label={`${title} bar chart`}>
          {labels.map((label, index) => (
            <div key={label} className="grid grid-cols-[6rem_1fr_3rem] items-center gap-2 text-xs">
              <span className="truncate text-slate-600">{label}</span>
              <div className="h-4 overflow-hidden rounded bg-slate-100">
                <div className={`h-full rounded ${color}`} style={{ width: `${(values[index] / max) * 100}%` }} />
              </div>
              <span className="text-right font-semibold tabular-nums text-slate-700">{values[index]}</span>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

function downloadReport(report: AcademicAnalyticsReport) {
  const rows = [
    ["Academic Analytics Report"],
    ["Generated", new Date(report.generatedAt).toLocaleString()],
    ["Scope", report.scope.label],
    ["Requester role", report.requesterRole],
    ["Program", report.filters.program ?? "All"],
    ["Academic year", report.filters.academicYear ?? "All"],
    ["Semester", report.filters.semester ?? "All"],
    [],
    ["Enrollment by program", "Count"],
    ...report.enrollmentByProgram.map((item) => [item.program, item.count]),
    [],
    ["Grade", "Count"],
    ...report.grades.distribution.map((item) => [item.letterGrade, item.count]),
    ["Pass count", report.grades.passCount],
    ["Fail count", report.grades.failCount],
    ["Pass rate (%)", report.grades.passRate],
    [],
    ["Payment status", "Count", "Total"],
    ...(["approved", "pending", "rejected"] as const).map((status) => [
      status,
      report.payments[status].count,
      report.payments[status].total,
    ]),
    [],
    ["Registration metric", "Count"],
    ["Courses", report.registration.courseCount],
    ["Current enrollments", report.registration.currentEnrollments],
    ["Adds", report.registration.addCount],
    ["Drops", report.registration.dropCount],
    ...Object.entries(report.registration.slips).map(([status, count]) => [`Slips: ${status}`, count]),
  ];
  const csv = rows.map((row) => row.map((cell) => `"${String(cell ?? "").replace(/"/g, '""')}"`).join(",")).join("\r\n");
  const url = URL.createObjectURL(new Blob([`\ufeff${csv}`], { type: "text/csv;charset=utf-8" }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = "academic-analytics.csv";
  anchor.click();
  URL.revokeObjectURL(url);
}

export function AcademicAnalyticsPanel({ user, isDean, departments = [] }: {
  user: User;
  isDean: boolean;
  departments?: string[];
}) {
  const [filters, setFilters] = useState<AcademicAnalyticsFilters>({
    academicYear: user.academicYear,
    semester: user.semester,
  });
  const [report, setReport] = useState<AcademicAnalyticsReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadReport = async () => {
    setLoading(true);
    setError(null);
    try {
      setReport(await CampusDatabase.getAcademicAnalytics(filters));
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Unable to load analytics.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const enablePrintMode = () => document.body.classList.add("print-academic-analytics");
    const disablePrintMode = () => document.body.classList.remove("print-academic-analytics");
    window.addEventListener("beforeprint", enablePrintMode);
    window.addEventListener("afterprint", disablePrintMode);
    return () => {
      window.removeEventListener("beforeprint", enablePrintMode);
      window.removeEventListener("afterprint", disablePrintMode);
      disablePrintMode();
    };
  }, []);

  useEffect(() => {
    void loadReport();
  // Load initial report once; filter changes are applied explicitly.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const setFilter = (key: keyof AcademicAnalyticsFilters, value: string) => {
    setFilters((current) => ({
      ...current,
      [key]: value === "" ? undefined : key === "department" || key === "program" ? value : Number(value),
    }));
  };

  return (
    <div className="academic-analytics-report space-y-5">
      <style>{`
        @media print {
          body.print-academic-analytics * { visibility: hidden !important; }
          body.print-academic-analytics .academic-analytics-report,
          body.print-academic-analytics .academic-analytics-report * { visibility: visible !important; }
          body.print-academic-analytics .academic-analytics-report {
            position: absolute; inset: 0; width: 100%; padding: 1rem; background: white;
          }
          .analytics-controls { display: none !important; }
        }
      `}</style>
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold text-slate-900">Reports &amp; Analytics</h2>
          <p className="mt-1 text-sm text-slate-500">Live academic workflow aggregates for your reporting scope.</p>
        </div>
        <div className="analytics-controls flex flex-wrap gap-2">
          <button type="button" onClick={() => void loadReport()} disabled={loading}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-700 disabled:opacity-50">
            <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} /> Refresh
          </button>
          <button type="button" onClick={() => report && downloadReport(report)} disabled={!report}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-700 disabled:opacity-50">
            <Download className="h-4 w-4" /> Export CSV
          </button>
          <button type="button" onClick={() => window.print()} disabled={!report}
            className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-3 py-2 text-sm font-semibold text-white disabled:opacity-50">
            <Printer className="h-4 w-4" /> Print
          </button>
        </div>
      </header>

      <section className="analytics-controls grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:grid-cols-2 lg:grid-cols-4">
        {isDean && (
          <label className="text-xs font-semibold text-slate-600">
            Department
            <select value={filters.department ?? ""} onChange={(event) => setFilter("department", event.target.value)}
              className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-normal">
              <option value="">All departments</option>
              {departments.map((department) => <option key={department} value={department}>{department}</option>)}
            </select>
          </label>
        )}
        <label className="text-xs font-semibold text-slate-600">
          Program
          <select value={filters.program ?? ""} onChange={(event) => setFilter("program", event.target.value)}
            className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-normal">
            <option value="">All programs</option>
            {programs.map((program) => <option key={program}>{program}</option>)}
          </select>
        </label>
        <label className="text-xs font-semibold text-slate-600">
          Academic year
          <input type="number" min="1" value={filters.academicYear ?? ""} onChange={(event) => setFilter("academicYear", event.target.value)}
            className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-normal" placeholder="All years" />
        </label>
        <label className="text-xs font-semibold text-slate-600">
          Semester
          <select value={filters.semester ?? ""} onChange={(event) => setFilter("semester", event.target.value)}
            className="mt-1 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-normal">
            <option value="">All semesters</option><option value="1">Semester 1</option><option value="2">Semester 2</option>
          </select>
        </label>
        <button type="button" onClick={() => void loadReport()} disabled={loading}
          className="rounded-lg bg-blue-700 px-4 py-2 text-sm font-bold text-white disabled:opacity-50 sm:col-span-2 lg:col-span-4">
          Apply filters
        </button>
      </section>

      {error && <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">{error}</div>}
      {loading && <p className="py-8 text-center text-sm text-slate-500">Loading analytics…</p>}
      {!loading && report && (
        <>
          <section className="rounded-xl border border-slate-200 bg-white p-4 print:border-slate-400">
            <div className="hidden print:block">
              <h1 className="text-xl font-bold text-slate-900">Academic Analytics Report</h1>
              <p className="mt-1 text-sm text-slate-700">Generated: {new Date(report.generatedAt).toLocaleString()}</p>
              <p className="text-sm text-slate-700">Scope: {report.scope.label} · Requester role: {report.requesterRole}</p>
            </div>
            <div className="flex flex-wrap gap-x-6 gap-y-1 text-xs text-slate-500">
              <span>Scope: <strong className="text-slate-700">{report.scope.label}</strong></span>
              <span>Generated: {new Date(report.generatedAt).toLocaleString()}</span>
              <span>Requested by: {report.requesterRole}</span>
              {report.filters.academicYear && <span>Year: {report.filters.academicYear}</span>}
              {report.filters.semester && <span>Semester: {report.filters.semester}</span>}
              {report.filters.program && <span>Program: {report.filters.program}</span>}
            </div>
          </section>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <BarChart title="Enrollment by program" labels={report.enrollmentByProgram.map((item) => item.program)}
              values={report.enrollmentByProgram.map((item) => item.count)} color="bg-blue-600" />
            <BarChart title="Finalized grade distribution" labels={report.grades.distribution.map((item) => item.letterGrade)}
              values={report.grades.distribution.map((item) => item.count)} color="bg-violet-600" />
            <BarChart title="Payment status · count" labels={["Approved", "Pending", "Rejected"]}
              values={[report.payments.approved.count, report.payments.pending.count, report.payments.rejected.count]} color="bg-emerald-600" />
            <BarChart title="Registration slips" labels={Object.keys(report.registration.slips).map((status) => status.replaceAll("_", " "))}
              values={Object.values(report.registration.slips)} color="bg-amber-500" />
          </div>
          <section className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[
              ["Pass rate", `${report.grades.passRate}%`],
              ["Courses", report.registration.courseCount],
              ["Current enrollments", report.registration.currentEnrollments],
              ["Adds / drops", `${report.registration.addCount} / ${report.registration.dropCount}`],
            ].map(([label, value]) => (
              <div key={label} className="rounded-xl border border-slate-200 bg-white p-4">
                <p className="text-xs text-slate-500">{label}</p><p className="mt-1 text-xl font-bold text-slate-900">{value}</p>
              </div>
            ))}
          </section>
          {report.enrollmentByProgram.every((item) => !item.count) && !report.grades.finalizedCount
            && !report.registration.currentEnrollments && (
              <p className="rounded-xl border border-dashed border-slate-300 bg-white p-6 text-center text-sm text-slate-500">
                No academic activity is available for the selected filters.
              </p>
            )}
        </>
      )}
    </div>
  );
}
