import { useEffect, useMemo, useState } from "react";
import * as XLSX from "xlsx";
import api from "../../api/axios";

function normalizeHeader(value) {
  return String(value || "").trim().toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function findColumn(headers, candidates) {
  return headers.findIndex((header) => candidates.includes(normalizeHeader(header)));
}

function StaffDirectory() {
  const [staff, setStaff] = useState([]);
  const [search, setSearch] = useState("");
  const [editingId, setEditingId] = useState(null);
  const [form, setForm] = useState({ attendance_name: "", attendance_designation: "", attendance_category: "", attendance_monthly_rate: "0" });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [workbook, setWorkbook] = useState(null);
  const [sheetName, setSheetName] = useState("");
  const [importRows, setImportRows] = useState([]);
  const [importMessage, setImportMessage] = useState("");

  const load = async () => {
    try {
      setLoading(true);
      const response = await api.get("/api/attendance/staff");
      setStaff(response.data);
    } catch (err) {
      setError(err.response?.data?.message || "Could not load employee and doctor user accounts.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, []);

  const visibleStaff = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return staff;
    return staff.filter((person) => [person.employee_code, person.name, person.designation, person.category, person.role].some((value) => String(value || "").toLowerCase().includes(query)));
  }, [staff, search]);

  const edit = (person) => {
    setEditingId(person._id);
    setForm({
      attendance_name: person.name === person.employee_code ? "" : person.name,
      attendance_designation: person.designation === person.role ? "" : person.designation,
      attendance_category: person.category === person.role ? "" : person.category,
      attendance_monthly_rate: String(person.monthly_rate || 0),
    });
    setError("");
  };

  const cancelEdit = () => {
    setEditingId(null);
    setForm({ attendance_name: "", attendance_designation: "", attendance_category: "", attendance_monthly_rate: "0" });
  };

  const save = async (event) => {
    event.preventDefault();
    try {
      setSaving(true);
      setError("");
      await api.put(`/api/attendance/staff/${editingId}`, { ...form, attendance_monthly_rate: Number(form.attendance_monthly_rate || 0) });
      setSuccess("Attendance details saved to the user account.");
      cancelEdit();
      await load();
    } catch (err) {
      setError(err.response?.data?.message || "Could not save attendance details.");
    } finally {
      setSaving(false);
    }
  };

  const parseWorkbook = (file) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        const parsed = XLSX.read(event.target.result, { type: "array" });
        setWorkbook(parsed);
        const preferred = parsed.SheetNames.find((name) => name.toLowerCase() === "sheet1") || parsed.SheetNames[0] || "";
        setSheetName(preferred);
        buildPreview(parsed, preferred);
        setError("");
      } catch {
        setError("This file could not be read. Choose an Excel or CSV file.");
      }
    };
    reader.readAsArrayBuffer(file);
  };

  const buildPreview = (book, selectedSheet) => {
    const sheet = book?.Sheets[selectedSheet];
    if (!sheet) return setImportRows([]);
    const matrix = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: "", raw: false });
    let headerIndex = -1;
    let columns = {};
    for (let index = 0; index < Math.min(matrix.length, 30); index += 1) {
      const row = matrix[index];
      const employeeCode = findColumn(row, ["id no", "i d no", "employee id", "employee code", "staff id", "staff code", "code"]);
      const name = findColumn(row, ["name", "employee name", "name of employee", "staff name"]);
      if (employeeCode >= 0 && name >= 0) {
        headerIndex = index;
        columns = {
          employee_code: employeeCode,
          name,
          designation: findColumn(row, ["designation", "job title"]),
          category: findColumn(row, ["category", "staff category", "status"]),
          monthly_rate: findColumn(row, ["rate", "monthly rate", "salary", "monthly salary"]),
        };
        break;
      }
    }
    if (headerIndex < 0) {
      setImportRows([]);
      setError("Could not find Employee ID and Name columns. Choose the sheet with the staff master list.");
      return;
    }
    const rows = matrix.slice(headerIndex + 1).map((cells) => ({
      employee_code: String(cells[columns.employee_code] || "").trim(),
      name: String(cells[columns.name] || "").trim(),
      designation: columns.designation >= 0 ? String(cells[columns.designation] || "").trim() : "",
      category: columns.category >= 0 ? String(cells[columns.category] || "").trim() : "",
      monthly_rate: columns.monthly_rate >= 0 ? Number(String(cells[columns.monthly_rate] || "0").replace(/[^\d.-]/g, "")) || 0 : 0,
    })).filter((row) => row.employee_code);
    setImportRows(rows);
    setError(rows.length ? "" : "No staff IDs found under the detected headers.");
  };

  const importStaff = async () => {
    try {
      setSaving(true);
      setError("");
      const result = await api.post("/api/attendance/staff/import", { rows: importRows });
      setImportMessage(`${result.data.matched} existing user accounts updated · ${result.data.unmatched} IDs did not match an account.`);
      setWorkbook(null);
      setImportRows([]);
      await load();
    } catch (err) {
      setError(err.response?.data?.message || "Staff details could not be imported.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      <section className="rounded-lg border border-gray-700 bg-gray-800 p-4">
        <div><h2 className="text-lg font-semibold text-white">Staff accounts</h2><p className="mt-1 text-sm text-gray-400">Attendance uses active employee and doctor accounts from Users. Create accounts in Staff or Doctors management; this page doesn’t create a second staff list.</p></div>
        {editingId && <form onSubmit={save} className="mt-4 grid grid-cols-1 gap-3 rounded bg-gray-900/60 p-4 sm:grid-cols-2 lg:grid-cols-4">
          <label className="text-xs text-gray-300">Display name<input value={form.attendance_name} onChange={(e) => setForm({ ...form, attendance_name: e.target.value })} placeholder="Defaults to login ID" className="mt-1 w-full rounded border border-gray-700 bg-gray-800 p-2 text-sm text-white" /></label>
          <label className="text-xs text-gray-300">Designation<input value={form.attendance_designation} onChange={(e) => setForm({ ...form, attendance_designation: e.target.value })} placeholder="Defaults to role" className="mt-1 w-full rounded border border-gray-700 bg-gray-800 p-2 text-sm text-white" /></label>
          <label className="text-xs text-gray-300">Category<input value={form.attendance_category} onChange={(e) => setForm({ ...form, attendance_category: e.target.value })} placeholder="Optional" className="mt-1 w-full rounded border border-gray-700 bg-gray-800 p-2 text-sm text-white" /></label>
          <label className="text-xs text-gray-300">Monthly rate<input type="number" min="0" step="0.01" value={form.attendance_monthly_rate} onChange={(e) => setForm({ ...form, attendance_monthly_rate: e.target.value })} className="mt-1 w-full rounded border border-gray-700 bg-gray-800 p-2 text-sm text-white" /></label>
          <div className="flex gap-2 sm:col-span-2 lg:col-span-4"><button type="submit" disabled={saving} className="rounded bg-blue-600 px-4 py-2 text-sm text-white disabled:opacity-50">{saving ? "Saving…" : "Save details"}</button><button type="button" onClick={cancelEdit} className="rounded bg-gray-700 px-4 py-2 text-sm text-white">Cancel</button></div>
        </form>}
        <div className="mt-5 rounded border border-gray-700 p-4">
          <h3 className="font-medium text-white">Import staff details</h3>
          <p className="mt-1 text-xs text-gray-400">Matches Employee ID to an existing User ID. This updates display name, designation, category, and monthly rate; unmatched rows do not create accounts.</p>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <input type="file" accept=".xlsx,.xls,.csv" onChange={(e) => parseWorkbook(e.target.files?.[0])} className="max-w-full text-sm text-gray-300 file:mr-3 file:rounded file:border-0 file:bg-gray-700 file:px-3 file:py-2 file:text-white" />
            {workbook && <select value={sheetName} onChange={(e) => { setSheetName(e.target.value); buildPreview(workbook, e.target.value); }} className="rounded bg-gray-700 px-3 py-2 text-sm text-white">{workbook.SheetNames.map((name) => <option key={name}>{name}</option>)}</select>}
            {importRows.length > 0 && <><span className="text-sm text-gray-300">{importRows.length} rows ready</span><button type="button" disabled={saving} onClick={importStaff} className="rounded bg-blue-600 px-4 py-2 text-sm text-white disabled:opacity-50">{saving ? "Importing…" : "Update matching users"}</button><button type="button" onClick={() => { setWorkbook(null); setImportRows([]); }} className="text-sm text-gray-400">Clear</button></>}
          </div>
          {importRows.length > 0 && <p className="mt-2 text-xs text-gray-500">Preview: {importRows.slice(0, 3).map((row) => row.employee_code).join(" · ")}{importRows.length > 3 ? " …" : ""}</p>}
          {importMessage && <p className="mt-2 text-sm text-green-400">{importMessage}</p>}
        </div>
      </section>

      {error && <p className="rounded border border-red-800 bg-red-900/30 p-3 text-sm text-red-300">{error}</p>}
      {success && <p className="text-sm text-green-400">{success}</p>}
      <section className="rounded-lg border border-gray-700 bg-gray-800 p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3"><h3 className="font-medium text-white">{staff.length} employee and doctor accounts</h3><input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search user ID or name" className="w-full rounded border border-gray-700 bg-gray-900 px-3 py-2 text-sm text-white sm:w-72" /></div>
        {loading ? <p className="text-sm text-gray-400">Loading user accounts…</p> : visibleStaff.length === 0 ? <p className="text-sm text-gray-400">No employee or doctor accounts found. Add them in Staff or Doctors management.</p> : <div className="overflow-x-auto"><table className="w-full min-w-[720px] text-left text-sm"><thead className="bg-gray-700 text-xs uppercase text-gray-300"><tr><th className="p-3">User ID</th><th className="p-3">Display name</th><th className="p-3">Role</th><th className="p-3">Designation</th><th className="p-3 text-right">Monthly rate</th><th className="p-3">Status</th><th className="p-3"> </th></tr></thead><tbody>{visibleStaff.map((person) => <tr key={person._id} className="border-b border-gray-700"><td className="p-3 font-mono text-xs text-white">{person.employee_code}</td><td className="p-3">{person.name}</td><td className="p-3">{person.role}</td><td className="p-3">{person.designation || "—"}</td><td className="p-3 text-right">{Number(person.monthly_rate || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 })}</td><td className="p-3"><span className={person.active ? "text-green-400" : "text-gray-500"}>{person.active ? "Active" : "Inactive"}</span></td><td className="p-3 text-right"><button type="button" onClick={() => edit(person)} className="rounded bg-gray-700 px-3 py-1.5 text-xs text-white hover:bg-gray-600">Attendance details</button></td></tr>)}</tbody></table></div>}
      </section>
    </div>
  );
}

export default StaffDirectory;
