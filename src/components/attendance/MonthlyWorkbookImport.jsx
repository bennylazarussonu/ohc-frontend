import { useEffect, useMemo, useState } from "react";
import * as XLSX from "xlsx";
import api from "../../api/axios";

const rosterCodeSet = new Set(["D", "D1", "D1'", "D2", "DK", "DM", "N", "G", "B", "NS", "O", "PH", "L", "CO", "A", "NEW JOINING", "RELIEVER DUTY", "RESIGNED", "TERMINATED"]);
const attendanceCodeSet = new Set(["P", "W", "PH", "CO", "A", "L"]);
const monthNumbers = { JAN: "01", FEB: "02", MAR: "03", APR: "04", MAY: "05", JUN: "06", JUL: "07", AUG: "08", SEP: "09", OCT: "10", NOV: "11", DEC: "12" };

function norm(value) {
  return String(value || "").trim().toUpperCase().replace(/[^A-Z0-9]+/g, " ").trim();
}

function findHeader(matrix) {
  for (let r = 0; r < Math.min(matrix.length, 20); r += 1) {
    const row = matrix[r].map(norm);
    const nameCol = row.findIndex((value) => ["NAME OF EMPLOYEE", "EMPLOYEE NAME", "STAFF NAME", "NAME"].includes(value));
    const idCol = row.findIndex((value) => ["ID NO", "I D NO", "EMPLOYEE ID", "EMPLOYEE CODE", "STAFF ID", "CODE"].includes(value));
    if (nameCol >= 0 && (idCol >= 0 || row.some((value) => value === "SR NO" || value === "S NO"))) {
      const firstDay = row.findIndex((value, index) => index > nameCol && /^(0?[1-9]|[12][0-9]|3[01])$/.test(value));
      const rateCol = row.findIndex((value) => value === "RATE" || value === "MONTHLY RATE" || value === "SALARY");
      return { headerRow: r, nameCol, idCol, rateCol, dayStart: firstDay >= 0 ? firstDay : (idCol >= 0 ? Math.max(nameCol, idCol, 5) + 1 : nameCol + 1) };
    }
  }
  return null;
}

function cleanCell(value) {
  if (value === null || value === undefined) return "";
  return String(value).trim();
}

function inferMonth(sheetName) {
  const match = String(sheetName).toUpperCase().match(/\b(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)\s*'?\s*(\d{2}|\d{4})\b/);
  if (!match) return null;
  const year = match[2].length === 2 ? `20${match[2]}` : match[2];
  return `${year}-${monthNumbers[match[1]]}`;
}

function MonthlyWorkbookImport({ month, onImported }) {
  const [book, setBook] = useState(null);
  const [sheetName, setSheetName] = useState("");
  const [mode, setMode] = useState("roster");
  const [staff, setStaff] = useState([]);
  const [preview, setPreview] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  useEffect(() => {
    api.get("/api/attendance/staff").then((response) => setStaff(response.data)).catch(() => setError("Could not load the staff list for matching."));
  }, []);

  const availableSheets = useMemo(() => book ? book.SheetNames.filter((name) => mode === "roster" ? /roster|schedule/i.test(name) : /atten|attendance/i.test(name)) : [], [book, mode]);

  const buildPreview = (sourceBook, selectedSheet, selectedMode) => {
    const sheet = sourceBook?.Sheets[selectedSheet];
    if (!sheet) { setPreview(null); return; }
    const matrix = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: "", raw: false });
    const header = findHeader(matrix);
    if (!header) { setPreview(null); setError("Could not find the employee and day columns in this sheet. Use a monthly roster or attendance-register sheet."); return; }
    const codeSet = selectedMode === "roster" ? rosterCodeSet : attendanceCodeSet;
    const staffByCode = new Map();
    const staffByName = new Map();
    staff.forEach((person) => {
      staffByCode.set(norm(person.employee_code), person);
      const key = norm(person.name).replace(/^(DR|BRO|MR|MRS|MS)\s+/, "").replace(/\s/g, "");
      if (!staffByName.has(key)) staffByName.set(key, []);
      staffByName.get(key).push(person);
    });
    const dayCount = new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0).getDate();
    const parsed = [];
    let unmatched = 0;
    let invalid = 0;
    const used = new Set();
    for (const cells of matrix.slice(header.headerRow + 1)) {
      const employeeCode = header.idCol >= 0 ? norm(cells[header.idCol]) : "";
      const name = cleanCell(cells[header.nameCol]);
      if (!name) continue;
      let person = employeeCode ? staffByCode.get(employeeCode) : null;
      if (!person) {
        const nameKey = norm(name).replace(/^(DR|BRO|MR|MRS|MS)\s+/, "").replace(/\s/g, "");
        const matches = staffByName.get(nameKey) || [];
        if (matches.length === 1) person = matches[0];
      }
      if (!person) { unmatched += 1; continue; }
      if (used.has(String(person._id))) { unmatched += 1; continue; }
      const days = Array.from({ length: dayCount }, (_, index) => {
        const code = cleanCell(cells[header.dayStart + index]).toUpperCase();
        if (!code || code === "0" || code === "--") return "";
        if (!codeSet.has(code)) { invalid += 1; return ""; }
        return code;
      });
      if (days.some(Boolean)) {
        used.add(String(person._id));
        const rateText = header.rateCol >= 0 ? cleanCell(cells[header.rateCol]).replace(/[^\d.-]/g, "") : "";
        const monthly_rate = rateText && Number.isFinite(Number(rateText)) ? Number(rateText) : undefined;
        parsed.push({ staff_id: person._id, employee_code: person.employee_code, monthly_rate, days });
      }
    }
    setPreview({ rows: parsed, unmatched, invalid, sheet: selectedSheet, mode: selectedMode, detectedMonth: inferMonth(selectedSheet) });
    setError("");
  };

  useEffect(() => {
    if (book && sheetName) buildPreview(book, sheetName, mode);
    // The selection controls the parsing pass; staff loading triggers a rerender and a new match pass.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [book, sheetName, mode, staff, month]);

  const chooseFile = (file) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        const parsed = XLSX.read(event.target.result, { type: "array", cellDates: true });
        setBook(parsed);
        const match = parsed.SheetNames.find((name) => mode === "roster" ? /roster/i.test(name) : /atten|attendance/i.test(name));
        setSheetName(match || parsed.SheetNames[0] || "");
        setError("");
        setSuccess("");
      } catch {
        setError("This file could not be read as an Excel workbook.");
      }
    };
    reader.readAsArrayBuffer(file);
  };

  const importRows = async () => {
    if (!preview?.rows.length) return;
    const sourceWarning = preview.detectedMonth && preview.detectedMonth !== month ? ` The sheet name suggests ${preview.detectedMonth}, while this screen is set to ${month}.` : "";
    if (!window.confirm(`Import ${preview.rows.length} matched staff rows into ${month}?${sourceWarning} Nonblank daily codes will be updated; the other attendance view will be preserved.`)) return;
    try {
      setLoading(true);
      setError("");
      const response = await api.post(`/api/attendance/monthly/${month}/import`, { mode, rows: preview.rows.map(({ staff_id, monthly_rate, days }) => ({ staff_id, monthly_rate, days })) });
      setSuccess(`${response.data.matched_rows} staff rows imported into ${month}.`);
      await onImported?.();
    } catch (err) {
      setError(err.response?.data?.message || "Monthly import failed.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <section className="space-y-3 rounded-lg border border-gray-700 bg-gray-800 p-4">
      <div><h2 className="font-semibold">Import monthly roster or attendance</h2><p className="mt-1 text-xs text-gray-400">Select a sheet from the HR workbook. Match by employee ID where available; attendance sheets without IDs match by exact name. Blank cells are left unchanged.</p></div>
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-xs text-gray-300">Import type<select value={mode} onChange={(event) => { const nextMode = event.target.value; setMode(nextMode); setPreview(null); const nextSheet = book?.SheetNames.find((name) => nextMode === "roster" ? /roster/i.test(name) : /atten|attendance/i.test(name)); if (nextSheet) setSheetName(nextSheet); }} className="mt-1 block rounded bg-gray-900 px-3 py-2 text-sm text-white"><option value="roster">Planned roster</option><option value="attendance">Actual attendance</option></select></label>
        <label className="text-xs text-gray-300">Workbook<input type="file" accept=".xlsx,.xls" onChange={(event) => chooseFile(event.target.files?.[0])} className="mt-1 block max-w-full text-sm text-gray-300 file:mr-3 file:rounded file:border-0 file:bg-gray-700 file:px-3 file:py-2 file:text-white" /></label>
        {book && <label className="text-xs text-gray-300">Sheet<select value={sheetName} onChange={(event) => setSheetName(event.target.value)} className="mt-1 block max-w-64 rounded bg-gray-900 px-3 py-2 text-sm text-white">{(availableSheets.length ? availableSheets : book.SheetNames).map((name) => <option key={name}>{name}</option>)}</select></label>}
        {preview?.rows.length > 0 && <button type="button" disabled={loading} onClick={importRows} className="rounded bg-blue-600 px-4 py-2 text-sm text-white disabled:opacity-50">{loading ? "Importing…" : `Import ${preview.rows.length} rows`}</button>}
      </div>
      {book && <p className="text-xs text-gray-500">Selected month: {month}. Choose the matching monthly sheet from the workbook.</p>}
      {preview?.detectedMonth && preview.detectedMonth !== month && <p className="text-sm text-amber-300">This sheet appears to be for {preview.detectedMonth}, but the selected month is {month}. Please check before importing.</p>}
      {preview && <div className="flex flex-wrap gap-2 text-xs"><span className="rounded bg-green-900/50 px-2 py-1 text-green-200">Matched: {preview.rows.length}</span><span className="rounded bg-gray-700 px-2 py-1 text-gray-200">Unmatched or duplicate: {preview.unmatched}</span><span className="rounded bg-amber-900/50 px-2 py-1 text-amber-200">Unknown codes skipped: {preview.invalid}</span></div>}
      {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
      {success && <p role="status" className="text-sm text-green-300">{success}</p>}
    </section>
  );
}

export default MonthlyWorkbookImport;
