import { useEffect, useState } from "react";
import { Download, Printer, RefreshCw } from "lucide-react";
import { CampusDatabase } from "../services/api";
import type { AcademicAnalyticsFilters, AcademicAnalyticsReport, User } from "../types";

const programs = ["Regular", "Extension", "Distance", "Remedial"];

interface ChartDatum {
  label: string;
  value: number;
  detail?: string;
  color?: string;
}

const chartPalette = ["#2563eb", "#7c3aed", "#059669", "#d97706", "#dc2626", "#0891b2", "#db2777"];

function PieChart({ title, data }: {
  title: string;
  data: ChartDatum[];
}) {
  const total = data.reduce((sum, item) => sum + Math.max(0, item.value), 0);
  const circumference = 2 * Math.PI * 62;
  const coloredData = data.map((item, index) => ({
    ...item,
    color: item.color || chartPalette[index % chartPalette.length],
  }));
  const positiveData = coloredData.filter((item) => item.value > 0);
  const segments = positiveData.map((item, index) => {
    const length = (item.value / total) * circumference;
    const precedingValue = positiveData.slice(0, index).reduce((sum, previous) => sum + previous.value, 0);
    return {
      ...item,
      length,
      offset: (precedingValue / total) * circumference,
    };
  });

  return (
    <section className="analytics-chart rounded-xl border border-slate-200 bg-white p-4">
      <h3 className="mb-4 text-sm font-bold text-slate-800">{title}</h3>
      {total === 0 ? (
        <p className="py-8 text-center text-sm text-slate-500">No data for this selection.</p>
      ) : (
        <div className="grid grid-cols-1 items-center gap-4 sm:grid-cols-[180px_minmax(0,1fr)]">
          <svg viewBox="0 0 180 180" className="mx-auto h-44 w-44" role="img" aria-label={`${title} pie chart`}>
            <title>{title}: {total} total</title>
            <circle cx="90" cy="90" r="62" fill="none" stroke="#e2e8f0" strokeWidth="28" />
            {segments.map((segment) => (
              <circle
                key={segment.label}
                cx="90"
                cy="90"
                r="62"
                fill="none"
                stroke={segment.color}
                strokeWidth="28"
                strokeDasharray={`${segment.length} ${circumference - segment.length}`}
                strokeDashoffset={-segment.offset}
                transform="rotate(-90 90 90)"
              >
                <title>{segment.label}: {segment.value}{segment.detail ? ` · ${segment.detail}` : ""}</title>
              </circle>
            ))}
            <text x="90" y="87" textAnchor="middle" className="fill-slate-900 text-2xl font-bold">{total}</text>
            <text x="90" y="108" textAnchor="middle" className="fill-slate-500 text-[10px]">Total</text>
          </svg>
          <ul className="space-y-2 text-sm">
            {coloredData.map((item) => (
              <li key={item.label} title={`${item.label}: ${item.value}${item.detail ? ` · ${item.detail}` : ""}`}
                className="flex items-start justify-between gap-3">
                <span className="flex min-w-0 items-start gap-2 text-slate-700">
                  <span className="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-sm" style={{ backgroundColor: item.color }} />
                  <span className="break-words">{item.label}</span>
                </span>
                <strong className="shrink-0 tabular-nums text-slate-900">{item.value}</strong>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

function BarChart({ title, data, color }: {
  title: string;
  data: ChartDatum[];
  color: string;
}) {
  const max = Math.max(0, ...data.map((item) => item.value));
  return (
    <section className="analytics-chart rounded-xl border border-slate-200 bg-white p-4">
      <h3 className="mb-4 text-sm font-bold text-slate-800">{title}</h3>
      {max === 0 ? (
        <p className="py-8 text-center text-sm text-slate-500">No data for this selection.</p>
      ) : (
        <div className="space-y-3" role="list" aria-label={`${title} bar chart`}>
          {data.map((item) => (
            <div key={item.label} title={`${item.label}: ${item.value}${item.detail ? ` · ${item.detail}` : ""}`}
              className="grid grid-cols-[minmax(8rem,0.8fr)_minmax(0,2fr)_2.5rem] items-center gap-3 text-xs">
              <span className="break-words text-slate-600">{item.label}</span>
              <svg viewBox="0 0 400 24" preserveAspectRatio="none" className="h-5 w-full"
                role="img" aria-label={`${item.label}: ${item.value}`}>
                <title>{item.label}: {item.value}</title>
                <rect x="0" y="2" width="400" height="20" rx="5" fill="#f1f5f9" />
                <rect x="0" y="2" width={(Math.max(0, item.value) / max) * 400} height="20" rx="5" fill={color} />
              </svg>
              <span className="text-right font-semibold tabular-nums text-slate-700">{item.value}</span>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

function gradeBands(report: AcademicAnalyticsReport): ChartDatum[] {
  return ["A", "B", "C", "D", "E", "F"].map((letter) => ({
    label: letter,
    value: report.grades.distribution.reduce((sum, grade) => {
      const actualLetter = grade.letterGrade.trim().toUpperCase().charAt(0);
      return actualLetter === letter ? sum + grade.count : sum;
    }, 0),
  }));
}

function registrationSlipData(report: AcademicAnalyticsReport): ChartDatum[] {
  return Object.entries(report.registration.slips).map(([status, count]) => ({
    label: status.replaceAll("_", " "),
    value: count,
  }));
}

function reportCharts(report: AcademicAnalyticsReport) {
  return {
    enrollment: report.enrollmentByProgram.map((item) => ({ label: item.program, value: item.count })),
    grades: gradeBands(report),
    payments: (["approved", "pending", "rejected"] as const).map((status) => ({
      label: status.charAt(0).toUpperCase() + status.slice(1),
      value: report.payments[status].count,
      detail: `Total ${report.payments[status].total}`,
      color: status === "approved" ? "#059669" : status === "pending" ? "#d97706" : "#dc2626",
    })),
    slips: registrationSlipData(report),
  };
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
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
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
  const charts = report ? reportCharts(report) : null;

  return (
    <div className="academic-analytics-report space-y-5">
      <style>{`
        @media print {
          @page { margin: 14mm; }
          body.print-academic-analytics * { visibility: hidden !important; }
          body.print-academic-analytics .academic-analytics-report,
          body.print-academic-analytics .academic-analytics-report * { visibility: visible !important; }
          body.print-academic-analytics .academic-analytics-report {
            position: absolute; top: 0; left: 0; width: 100%; padding: 1rem; background: white;
          }
          .analytics-controls { display: none !important; }
          .analytics-print-header { display: block !important; }
          .analytics-chart, .analytics-summary-strip { break-inside: avoid; page-break-inside: avoid; }
          .academic-analytics-report svg {
            print-color-adjust: exact;
            -webkit-print-color-adjust: exact;
          }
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
            <div className="analytics-print-header mb-3 hidden text-center">
              <h1 className="text-xl font-bold text-slate-900">Mekdela Amba University</h1>
              <p className="mt-1 text-sm text-slate-700">Academic Analytics Report</p>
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
          {charts && (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              <PieChart title="Enrollment by Program" data={charts.enrollment} />
              <BarChart title="Finalized Grade Distribution (A–F)" data={charts.grades} color="#7c3aed" />
              <PieChart title="Payment Status" data={charts.payments} />
              <BarChart title="Registration Slips" data={charts.slips} color="#d97706" />
            </div>
          )}
          <section className="analytics-summary-strip grid grid-cols-2 gap-3 sm:grid-cols-4">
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
        </>
      )}
    </div>
  );
}
