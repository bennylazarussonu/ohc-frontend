import { useCallback, useEffect, useMemo, useState } from "react";
import api from "../../api/axios";
import StaffDirectory from "./StaffDirectory";
import MonthlyWorkbookImport from "./MonthlyWorkbookImport";
import RosterTemplateTools from "./RosterTemplateTools";

const dayLabels = ["P", "W", "PH", "CO", "A", "L"];
const paidWeights = { P: 1, W: 1, PH: 1, CO: 1, A: 0, L: 0 };

function currentMonth() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}

function summaryFor(row, month, dayCount, weights = paidWeights) {
  const counts = Object.fromEntries(dayLabels.map((code) => [code, 0]));
  Object.values(row.days || {}).forEach((day) => {
    if (day.attendance_code && counts[day.attendance_code] !== undefined) counts[day.attendance_code] += 1;
  });
  const paid = dayLabels.reduce((sum, code) => sum + counts[code] * (weights[code] ?? paidWeights[code]), 0);
  const quantity = dayCount ? paid / dayCount : 0;
  return { counts, paid, quantity, amount: Number((Number(row.monthly_rate || 0) * quantity).toFixed(2)) };
}

function displayAuditValue(value) {
  if (value === null || value === undefined || value === "") return "—";
  return typeof value === "object" ? JSON.stringify(value) : String(value);
}

function AdminAttendance() {
  const [month, setMonth] = useState(currentMonth);
  const [view, setView] = useState("roster");
  const [rows, setRows] = useState([]);
  const [dates, setDates] = useState([]);
  const [rosterCodes, setRosterCodes] = useState([]);
  const [attendanceCodes, setAttendanceCodes] = useState([]);
  const [period, setPeriod] = useState({ status: "OPEN" });
  const [weights, setWeights] = useState(paidWeights);
  const [dirtyRows, setDirtyRows] = useState(() => new Set());
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [copying, setCopying] = useState(false);
  const [report, setReport] = useState(null);
  const [savingPolicy, setSavingPolicy] = useState(false);
  const [auditLogs, setAuditLogs] = useState([]);
  const [showAudit, setShowAudit] = useState(false);
  const [auditLoading, setAuditLoading] = useState(false);

  const loadMonth = useCallback(async () => {
    try {
      setLoading(true);
      setError("");
      const response = await api.get("/api/attendance/monthly", { params: { month } });
      setDates(response.data.dates);
      setRosterCodes(response.data.roster_codes);
      setAttendanceCodes(response.data.attendance_codes);
      setPeriod(response.data.period);
      setWeights(response.data.period.paid_day_weights || paidWeights);
      setRows(response.data.rows.map((row) => ({
        ...row,
        days: Object.fromEntries((row.days || []).map((day) => [day.date, day])),
      })));
      setDirtyRows(new Set());
    } catch (err) {
      setError(err.response?.data?.message || "Could not load the attendance month.");
    } finally {
      setLoading(false);
    }
  }, [month]);

  useEffect(() => { loadMonth(); }, [loadMonth]);

  useEffect(() => {
    if (view !== "summary") return;
    api.get(`/api/attendance/monthly/${month}/report`)
      .then((response) => setReport(response.data))
      .catch((err) => setError(err.response?.data?.message || "Could not load the report."));
  }, [month, view]);

  const visibleRows = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return rows;
    return rows.filter((row) => [row.employee_code, row.name, row.designation, row.category].some((value) => String(value || "").toLowerCase().includes(query)));
  }, [rows, search]);

  const updateCell = (staffId, date, field, value) => {
    setRows((current) => current.map((row) => row.staff_id !== staffId ? row : {
      ...row,
      days: {
        ...row.days,
        [date]: { ...(row.days[date] || { date }), [field]: value },
      },
    }));
    setDirtyRows((current) => new Set(current).add(staffId));
  };

  const saveChanges = async () => {
    const changed = rows.filter((row) => dirtyRows.has(row.staff_id));
    if (!changed.length) return;
    try {
      setSaving(true);
      setError("");
      const payload = changed.map((row) => ({
        staff_id: row.staff_id,
        monthly_rate: row.monthly_rate,
        days: dates.map((date) => ({
          date,
          roster_code: row.days[date]?.roster_code || "",
          attendance_code: row.days[date]?.attendance_code || "",
          note: row.days[date]?.note || "",
        })),
      }));
      await api.put(`/api/attendance/monthly/${month}/rows`, { rows: payload });
      setNotice(`${changed.length} staff ${changed.length === 1 ? "row" : "rows"} saved.`);
      await loadMonth();
    } catch (err) {
      setError(err.response?.data?.message || "Could not save attendance changes.");
    } finally {
      setSaving(false);
    }
  };

  const copyPreviousRoster = async () => {
    if (!window.confirm(`Replace ${month} planned shifts with the previous month’s pattern? Actual attendance entries will stay as entered.`)) return;
    const [year, monthNumber] = month.split("-").map(Number);
    const previousDate = new Date(year, monthNumber - 2, 1);
    const previousMonth = `${previousDate.getFullYear()}-${String(previousDate.getMonth() + 1).padStart(2, "0")}`;
    try {
      setCopying(true);
      setError("");
      const response = await api.get("/api/attendance/monthly", { params: { month: previousMonth } });
      const previousRows = new Map(response.data.rows.map((row) => [row.employee_code, row]));
      setRows((current) => current.map((row) => {
        const prior = previousRows.get(row.employee_code);
        if (!prior) return row;
        const copiedDays = { ...row.days };
        dates.forEach((date, index) => {
          const priorDay = prior.days?.find((day) => Number(day.date.slice(-2)) === index + 1);
          copiedDays[date] = { ...(copiedDays[date] || { date }), roster_code: priorDay?.roster_code || "" };
        });
        return { ...row, days: copiedDays };
      }));
      setDirtyRows(new Set(rows.map((row) => row.staff_id)));
      setNotice(`Roster copied from ${previousMonth}. Review it, then save.`);
    } catch (err) {
      setError(err.response?.data?.message || "Could not copy last month’s roster.");
    } finally {
      setCopying(false);
    }
  };

  const toggleLock = async () => {
    if (dirtyRows.size) {
      setError("Save your changes before locking this month.");
      return;
    }
    const locking = period.status !== "LOCKED";
    if (locking && !window.confirm(`Lock ${month}? Attendance entries will become read-only until an admin unlocks the month.`)) return;
    try {
      setSaving(true);
      const response = await api.patch(`/api/attendance/monthly/${month}/lock`, { locked: locking });
      setPeriod(response.data.period);
      setNotice(locking ? "Month locked." : "Month unlocked for editing.");
    } catch (err) {
      setError(err.response?.data?.message || "Could not change the month status.");
    } finally {
      setSaving(false);
    }
  };

  const savePolicy = async () => {
    if (dirtyRows.size) return setError("Save attendance changes before updating the paid-day policy.");
    if (period.status === "LOCKED") return setError("Unlock the month before changing its paid-day policy.");
    try {
      setSavingPolicy(true);
      setError("");
      const response = await api.patch(`/api/attendance/monthly/${month}/policy`, { paid_day_weights: weights });
      setPeriod(response.data.period);
      const result = await api.get(`/api/attendance/monthly/${month}/report`);
      setReport(result.data);
      setNotice("Paid-day policy saved for this month.");
    } catch (err) {
      setError(err.response?.data?.message || "Could not save the paid-day policy.");
    } finally {
      setSavingPolicy(false);
    }
  };

  const toggleAudit = async () => {
    if (showAudit) return setShowAudit(false);
    try {
      setAuditLoading(true);
      const response = await api.get(`/api/attendance/monthly/${month}/audit`);
      setAuditLogs(response.data.logs || []);
      setShowAudit(true);
    } catch (err) {
      setError(err.response?.data?.message || "Could not load change history.");
    } finally {
      setAuditLoading(false);
    }
  };

  const changeView = async (nextView) => {
    if (nextView === view) return;
    if (dirtyRows.size) {
      if (!window.confirm("Discard unsaved attendance changes before changing views?")) return;
      await loadMonth();
    }
    setView(nextView);
  };

  const exportWorkbook = async () => {
    try {
      const response = await api.get(`/api/attendance/monthly/${month}/export`, { responseType: "blob" });
      const url = URL.createObjectURL(response.data);
      const link = document.createElement("a");
      link.href = url;
      link.download = `attendance-${month}.xlsx`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err.response?.data?.message || "Could not export this month.");
    }
  };

  const shownCodes = view === "roster" ? rosterCodes : attendanceCodes;
  const dayOfWeek = (date) => new Date(`${date}T12:00:00`).toLocaleDateString("en-IN", { weekday: "short" });

  const table = (mode) => (
    <div className="overflow-auto rounded-lg border border-gray-700" style={{ maxHeight: "calc(100vh - 360px)" }}>
      <table className="border-separate border-spacing-0 text-sm">
        <thead className="sticky top-0 z-30 bg-gray-700 text-gray-200">
          <tr>
            <th className="sticky left-0 z-40 min-w-28 border-b border-r border-gray-600 bg-gray-700 p-2 text-left">ID</th>
            <th className="sticky left-28 z-40 min-w-48 border-b border-r border-gray-600 bg-gray-700 p-2 text-left">Staff member</th>
            <th className="min-w-32 border-b border-r border-gray-600 p-2 text-left">Designation</th>
            {dates.map((date) => <th key={date} title={date} className="min-w-16 border-b border-r border-gray-600 px-1 py-2 text-center"><span className="block text-xs text-gray-400">{dayOfWeek(date)}</span>{Number(date.slice(-2))}</th>)}
            {mode === "attendance" && <><th className="min-w-20 border-b border-r border-gray-600 p-2 text-center">Paid</th><th className="min-w-24 border-b border-r border-gray-600 p-2 text-right">Amount</th></>}
          </tr>
        </thead>
        <tbody>
          {visibleRows.map((row) => {
            const summary = summaryFor(row, month, dates.length, weights);
            return <tr key={row.staff_id} className="hover:bg-gray-700/40">
              <td className="sticky left-0 z-20 border-b border-r border-gray-700 bg-gray-800 p-2 font-mono text-xs text-gray-300">{row.employee_code}</td>
              <td className="sticky left-28 z-20 border-b border-r border-gray-700 bg-gray-800 p-2"><span className="block text-white">{row.name}</span><span className="text-xs text-gray-500">{row.category || ""}{row.inactive ? " · inactive" : ""}</span></td>
              <td className="border-b border-r border-gray-700 p-2 text-xs text-gray-400">{row.designation || "—"}</td>
              {dates.map((date) => <td key={date} className="border-b border-r border-gray-700 p-1 text-center"><select aria-label={`${row.name}, ${date}`} disabled={period.status === "LOCKED" || row.inactive} value={row.days[date]?.[mode === "roster" ? "roster_code" : "attendance_code"] || ""} onChange={(event) => updateCell(row.staff_id, date, mode === "roster" ? "roster_code" : "attendance_code", event.target.value)} className={`w-14 rounded border border-gray-700 p-1 text-center text-xs text-white disabled:opacity-60 ${mode === "attendance" && row.days[date]?.attendance_code === "A" ? "bg-red-900" : "bg-gray-900"}`}><option value="">—</option>{shownCodes.map((item) => <option key={item.code} value={item.code}>{item.code}</option>)}</select></td>)}
              {mode === "attendance" && <><td className="border-b border-r border-gray-700 p-2 text-center font-semibold">{summary.paid}</td><td className="border-b border-gray-700 p-2 text-right">{summary.amount.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td></>}
            </tr>;
          })}
          {!loading && visibleRows.length === 0 && <tr><td colSpan={dates.length + 5} className="p-8 text-center text-gray-400">No matching staff. Add staff in the Staff directory tab.</td></tr>}
        </tbody>
      </table>
    </div>
  );

  return (
    <div className="w-full space-y-4 text-white">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div><h1 className="text-xl font-bold">Attendance</h1><p className="mt-1 text-sm text-gray-400">Plan shifts, record attendance, and prepare monthly summaries.</p></div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="text-sm text-gray-300">Month <input type="month" value={month} onChange={(event) => { if (dirtyRows.size && !window.confirm("Discard unsaved attendance changes?")) return; setMonth(event.target.value); setNotice(""); setError(""); }} className="ml-2 rounded border border-gray-700 bg-gray-800 px-3 py-2 text-sm text-white" /></label>
          {view !== "staff" && <span className={`rounded px-2.5 py-1 text-xs ${period.status === "LOCKED" ? "bg-amber-900 text-amber-200" : "bg-green-900/60 text-green-300"}`}>{period.status === "LOCKED" ? "Locked" : "Open"}</span>}
        </div>
      </header>

      <nav className="flex flex-wrap gap-2 rounded-lg bg-gray-800 p-2" aria-label="Attendance views">
        {[ ["roster", "Monthly roster"], ["attendance", "Actual attendance"], ["summary", "Summary & export"], ["import", "Import workbook"], ["staff", "Staff directory"] ].map(([key, label]) => <button key={key} type="button" onClick={() => changeView(key)} className={`rounded px-3 py-2 text-sm ${view === key ? "bg-blue-600 text-white" : "text-gray-300 hover:bg-gray-700"}`}>{label}</button>)}
      </nav>

      {error && <div role="alert" className="rounded border border-red-800 bg-red-900/30 p-3 text-sm text-red-300">{error}</div>}
      {notice && <div role="status" className="rounded border border-green-800 bg-green-900/20 p-3 text-sm text-green-300">{notice}</div>}

      {view === "staff" ? <StaffDirectory /> : <>
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-gray-700 bg-gray-800 p-3">
          <div className="flex flex-wrap items-center gap-2">
            <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search staff" className="w-48 rounded border border-gray-700 bg-gray-900 px-3 py-2 text-sm text-white" />
            <span className="text-xs text-gray-400">{visibleRows.length} staff · {dates.length} days</span>
          </div>
          <div className="flex flex-wrap gap-2">
          {!['summary', 'import'].includes(view) && <>
              {view === "roster" && <button type="button" disabled={copying || period.status === "LOCKED" || rows.length === 0} onClick={copyPreviousRoster} className="rounded bg-gray-700 px-3 py-2 text-sm hover:bg-gray-600 disabled:opacity-50">{copying ? "Copying…" : "Copy last month’s roster"}</button>}
              <button type="button" onClick={saveChanges} disabled={saving || dirtyRows.size === 0 || period.status === "LOCKED"} className="rounded bg-blue-600 px-4 py-2 text-sm font-medium disabled:opacity-50">{saving ? "Saving…" : `Save changes${dirtyRows.size ? ` (${dirtyRows.size})` : ""}`}</button>
              <button type="button" onClick={toggleLock} disabled={saving || rows.length === 0} className="rounded bg-gray-700 px-3 py-2 text-sm hover:bg-gray-600 disabled:opacity-50">{period.status === "LOCKED" ? "Unlock month" : "Lock month"}</button>
            </>}
            <button type="button" onClick={exportWorkbook} disabled={dirtyRows.size > 0} title={dirtyRows.size ? "Save or discard changes before exporting" : "Export roster, attendance, and summary"} className="rounded bg-gray-700 px-3 py-2 text-sm hover:bg-gray-600 disabled:opacity-50">Export Excel</button>
          </div>
        </div>

        {loading ? <p className="p-6 text-sm text-gray-400">Loading {month}…</p> : view === "summary" ? (
          <section className="space-y-4 rounded-lg border border-gray-700 bg-gray-800 p-4">
            <div className="flex flex-wrap items-start justify-between gap-3"><div><h2 className="text-lg font-semibold">Monthly summary</h2><p className="text-sm text-gray-400">Set how each attendance code contributes to paid days for this month.</p></div><button type="button" onClick={savePolicy} disabled={savingPolicy || period.status === "LOCKED"} className="rounded bg-blue-600 px-3 py-2 text-sm disabled:opacity-50">{savingPolicy ? "Saving policy…" : "Save paid-day policy"}</button></div>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4"><SummaryCard label="Staff in directory" value={report?.totals.staff_count ?? 0} /><SummaryCard label="Paid days" value={report?.totals.paid_days ?? 0} /><SummaryCard label="Total amount" value={Number(report?.totals.amount || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} /><SummaryCard label="Month length" value={report?.calendar_days ?? dates.length} /></div>
            <div className="flex flex-wrap gap-3">{attendanceCodes.map((code) => <label key={code.code} className="flex items-center gap-2 rounded bg-gray-700 px-2.5 py-1.5 text-xs"><span><b>{code.code}</b> · {code.label}</span><input aria-label={`${code.label} paid-day weight`} type="number" min="0" max="1" step="0.25" value={weights[code.code] ?? code.paidDayWeight} disabled={period.status === "LOCKED"} onChange={(event) => setWeights((current) => ({ ...current, [code.code]: Number(event.target.value) }))} className="w-16 rounded bg-gray-900 px-2 py-1 text-right text-white" /></label>)}</div>
            <div className="overflow-x-auto"><table className="w-full min-w-[800px] text-sm"><thead className="bg-gray-700 text-left text-xs uppercase text-gray-300"><tr><th className="p-3">ID</th><th className="p-3">Staff member</th><th className="p-3">Present</th><th className="p-3">Off</th><th className="p-3">Holiday</th><th className="p-3">Absent</th><th className="p-3">Leave</th><th className="p-3">Comp off</th><th className="p-3">Paid days</th><th className="p-3 text-right">Rate</th><th className="p-3 text-right">Amount</th></tr></thead><tbody>{(report?.rows || []).map((row) => <tr key={row.employee_code} className="border-b border-gray-700"><td className="p-3 font-mono text-xs">{row.employee_code}</td><td className="p-3">{row.name}</td><td className="p-3">{row.summary.counts.P}</td><td className="p-3">{row.summary.counts.W}</td><td className="p-3">{row.summary.counts.PH}</td><td className="p-3">{row.summary.counts.A}</td><td className="p-3">{row.summary.counts.L}</td><td className="p-3">{row.summary.counts.CO}</td><td className="p-3 font-semibold">{row.summary.paid_days}</td><td className="p-3 text-right">{row.summary.monthly_rate.toLocaleString("en-IN")}</td><td className="p-3 text-right">{row.summary.amount.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td></tr>)}</tbody></table></div>
            <div><button type="button" onClick={toggleAudit} disabled={auditLoading} className="rounded bg-gray-700 px-3 py-2 text-sm text-white hover:bg-gray-600 disabled:opacity-50">{auditLoading ? "Loading history…" : showAudit ? "Hide change history" : "View change history"}</button>{showAudit && <div className="mt-3 overflow-x-auto rounded border border-gray-700"><table className="w-full min-w-[720px] text-left text-xs"><thead className="bg-gray-700 text-gray-300"><tr><th className="p-2">Changed</th><th className="p-2">By</th><th className="p-2">Staff</th><th className="p-2">Date / field</th><th className="p-2">Change</th></tr></thead><tbody>{auditLogs.map((entry) => <tr key={entry._id} className="border-b border-gray-700"><td className="p-2">{new Date(entry.createdAt).toLocaleString("en-IN")}</td><td className="p-2">{entry.changed_by?.userId || "—"}</td><td className="p-2">{entry.staff_name || "Month settings"}</td><td className="p-2">{entry.date ? `${entry.date} · ${entry.field}` : entry.field}</td><td className="p-2"><span className="text-gray-400">{displayAuditValue(entry.before_value)}</span> → <span className="text-white">{displayAuditValue(entry.after_value)}</span></td></tr>)}{auditLogs.length === 0 && <tr><td colSpan="5" className="p-4 text-center text-gray-400">No changes recorded for this month.</td></tr>}</tbody></table></div>}</div>
          </section>
        ) : view === "import" ? <MonthlyWorkbookImport month={month} onImported={loadMonth} /> : <section className="space-y-3">
          {view === "roster" && <RosterTemplateTools month={month} rows={rows} rosterCodes={rosterCodes} locked={period.status === "LOCKED"} hasUnsavedChanges={dirtyRows.size > 0} onImported={loadMonth} />}
          <div className="flex flex-wrap gap-2 text-xs text-gray-300">{shownCodes.map((code) => <span key={code.code} className="rounded bg-gray-800 px-2 py-1"><b>{code.code}</b> {code.label}</span>)}</div>
          {view === "attendance" && <p className="text-xs text-gray-500">Paid-day weights for this month: {attendanceCodes.map((code) => `${code.code} ${weights[code.code] ?? code.paidDayWeight}`).join(" · ")}. Adjust them in Summary &amp; export.</p>}
          {table(view)}
        </section>}
      </>}
    </div>
  );
}

function SummaryCard({ label, value }) {
  return <div className="rounded border border-gray-700 bg-gray-900/60 p-3"><p className="text-xs text-gray-400">{label}</p><p className="mt-1 text-xl font-semibold">{value}</p></div>;
}

export default AdminAttendance;
