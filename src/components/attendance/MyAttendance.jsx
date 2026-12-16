import { useEffect, useState } from "react";
import api from "../../api/axios";

function MyAttendance() {
  const [month, setMonth] = useState(() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  });
  const [record, setRecord] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    api.get("/api/attendance/my-monthly", { params: { month } })
      .then((response) => { if (active) setRecord(response.data); })
      .catch((err) => { if (active) { setRecord(null); setError(err.response?.data?.message || "Could not load your attendance."); } })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [month]);

  const daysInMonth = new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0).getDate();
  const dayMap = new Map((record?.days || []).map((day) => [day.date, day]));
  const dates = Array.from({ length: daysInMonth }, (_, index) => `${month}-${String(index + 1).padStart(2, "0")}`);
  const dayNames = { P: "Present", W: "Weekly off", PH: "Holiday", A: "Absent", L: "Leave", CO: "Comp off" };

  return (
    <div className="w-full space-y-5 text-white">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div><h1 className="text-xl font-semibold">My attendance</h1><p className="mt-1 text-sm text-gray-400">View your roster and recorded attendance for the month.</p></div>
        <label className="text-sm text-gray-300">Month<input type="month" value={month} onChange={(event) => setMonth(event.target.value)} className="ml-2 rounded border border-gray-700 bg-gray-800 px-3 py-2 text-white" /></label>
      </header>

      {error && <div role="alert" className="rounded border border-amber-800 bg-amber-900/30 p-4 text-sm text-amber-200">{error}</div>}
      {loading ? <p className="p-6 text-gray-400">Loading attendance…</p> : record && <>
        <section className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="rounded-lg border border-gray-700 bg-gray-800 p-4"><p className="text-xs text-gray-400">Staff member</p><p className="mt-1 font-semibold">{record.staff.name}</p><p className="text-xs text-gray-500">{record.staff.employee_code}{record.staff.designation ? ` · ${record.staff.designation}` : ""}</p></div>
          <div className="rounded-lg border border-gray-700 bg-gray-800 p-4"><p className="text-xs text-gray-400">Paid days</p><p className="mt-1 text-2xl font-semibold">{record.summary?.paid_days ?? 0}</p></div>
          <div className="rounded-lg border border-gray-700 bg-gray-800 p-4"><p className="text-xs text-gray-400">Attendance recorded</p><p className="mt-1 text-2xl font-semibold">{(record.days || []).filter((day) => day.attendance_code).length} / {daysInMonth}</p></div>
        </section>
        <section className="overflow-hidden rounded-lg border border-gray-700 bg-gray-800">
          <h2 className="border-b border-gray-700 p-4 font-semibold">Daily details</h2>
          <div className="overflow-x-auto"><table className="w-full min-w-[680px] text-sm"><thead className="bg-gray-700 text-left text-xs uppercase text-gray-300"><tr><th className="p-3">Date</th><th className="p-3">Day</th><th className="p-3">Planned shift</th><th className="p-3">Attendance</th><th className="p-3">Note</th></tr></thead><tbody>{dates.map((date) => {
            const day = dayMap.get(date) || {};
            const dateObj = new Date(`${date}T12:00:00`);
            return <tr key={date} className="border-b border-gray-700"><td className="p-3">{date}</td><td className="p-3">{dateObj.toLocaleDateString("en-IN", { weekday: "short" })}</td><td className="p-3">{day.roster_code || "—"}</td><td className="p-3">{day.attendance_code ? `${day.attendance_code} · ${dayNames[day.attendance_code] || ""}` : "—"}</td><td className="p-3 text-gray-400">{day.note || "—"}</td></tr>;
          })}</tbody></table></div>
        </section>
      </>}
    </div>
  );
}

export default MyAttendance;
