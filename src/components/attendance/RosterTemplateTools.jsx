import { useMemo, useState } from "react";
import ExcelJS from "exceljs";
import { saveAs } from "file-saver";
import * as XLSX from "xlsx";
import api from "../../api/axios";

const MIME_XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

function RosterTemplateTools({ month, rows, rosterCodes, locked, hasUnsavedChanges, onImported }) {
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const staffRows = useMemo(() => rows.filter((row) => !row.inactive), [rows]);

  const downloadTemplate = async () => {
    try {
      setError("");
      setNotice("");
      const dayCount = new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0).getDate();
      const workbook = new ExcelJS.Workbook();
      workbook.creator = "Dream Attendance";
      workbook.created = new Date();

      const sheet = workbook.addWorksheet("Roster", {
        views: [{ state: "frozen", xSplit: 4, ySplit: 4, activeCell: "E5" }],
      });
      sheet.mergeCells(1, 1, 1, dayCount + 4);
      sheet.getCell("A1").value = `Monthly roster template · ${month}`;
      sheet.getCell("A1").font = { bold: true, size: 16, color: { argb: "FFFFFFFF" } };
      sheet.getCell("A1").fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1F4E78" } };
      sheet.getCell("A2").value = "Choose a shift code from each date cell’s dropdown. Keep employee IDs unchanged. Upload this whole workbook in Attendance → Monthly roster.";
      sheet.mergeCells(2, 1, 2, dayCount + 4);
      sheet.getCell("A2").font = { italic: true, color: { argb: "FF555555" } };
      sheet.getRow(2).height = 28;

      const headers = ["Employee ID", "Name", "Designation", "Category", ...Array.from({ length: dayCount }, (_, index) => String(index + 1).padStart(2, "0"))];
      const headerRow = sheet.getRow(4);
      headerRow.values = headers;
      headerRow.height = 28;
      headerRow.eachCell((cell) => {
        cell.font = { bold: true, color: { argb: "FFFFFFFF" } };
        cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF4472C4" } };
        cell.alignment = { vertical: "middle", horizontal: "center", wrapText: true };
      });

      sheet.columns = [
        { width: 18 },
        { width: 26 },
        { width: 22 },
        { width: 18 },
        ...Array.from({ length: dayCount }, () => ({ width: 11 })),
      ];

      const codeOptions = rosterCodes.map((item) => item.code);
      const validation = {
        type: "list",
        allowBlank: true,
        formulae: [`"${codeOptions.join(",")}"`],
        showInputMessage: true,
        promptTitle: "Select a shift",
        prompt: "Choose a roster code from the list.",
        showErrorMessage: true,
        errorStyle: "stop",
        errorTitle: "Choose a listed shift code",
        error: "Select a value from the dropdown list.",
      };
      staffRows.forEach((person, index) => {
        const excelRow = index + 5;
        const currentDays = Object.fromEntries(Object.values(person.days || {}).map((day) => [day.date, day]));
        const values = [person.employee_code, person.name, person.designation || "", person.category || ""];
        for (let day = 1; day <= dayCount; day += 1) {
          const date = `${month}-${String(day).padStart(2, "0")}`;
          values.push(currentDays[date]?.roster_code || "");
        }
        const row = sheet.getRow(excelRow);
        row.values = values;
        row.height = 21;
        row.eachCell((cell, column) => {
          cell.alignment = { vertical: "middle", horizontal: column > 4 ? "center" : "left" };
          cell.border = { bottom: { style: "hair", color: { argb: "FFD9E2F3" } } };
          if (column > 4) {
            cell.dataValidation = validation;
            cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF3F6FC" } };
          }
        });
      });
      sheet.autoFilter = { from: { row: 4, column: 1 }, to: { row: 4, column: dayCount + 4 } };

      const codesSheet = workbook.addWorksheet("Shift codes");
      codesSheet.columns = [{ header: "Code", key: "code", width: 22 }, { header: "Meaning", key: "label", width: 34 }];
      codesSheet.addRows(rosterCodes.map(({ code, label }) => ({ code, label })));
      codesSheet.getRow(1).font = { bold: true, color: { argb: "FFFFFFFF" } };
      codesSheet.getRow(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF4472C4" } };

      const buffer = await workbook.xlsx.writeBuffer();
      saveAs(new Blob([buffer], { type: MIME_XLSX }), `roster-${month}-template.xlsx`);
      setNotice("Roster template downloaded. Edit the daily dropdowns, then upload the completed workbook here.");
    } catch (err) {
      setError(err.message || "Could not create the roster template.");
    }
  };

  const uploadTemplate = async (file) => {
    if (!file) return;
    if (locked) return setError("Unlock this month before uploading a roster.");
    if (hasUnsavedChanges) return setError("Save or discard the current grid edits before uploading a workbook.");
    try {
      setUploading(true);
      setError("");
      setNotice("");
      const workbook = XLSX.read(await file.arrayBuffer(), { type: "array", raw: false });
      const sheet = workbook.Sheets.Roster || workbook.Sheets[workbook.SheetNames[0]];
      if (!sheet) throw new Error("The workbook has no roster sheet.");
      const matrix = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: "", raw: false });
      const title = String(matrix[0]?.[0] || "");
      if (!title.includes(month)) throw new Error(`This template is not for ${month}. Download a fresh template for the selected month.`);

      let headerIndex = -1;
      let employeeIdColumn = -1;
      let firstDayColumn = -1;
      for (let index = 0; index < Math.min(matrix.length, 20); index += 1) {
        const headers = matrix[index].map((value) => String(value || "").trim().toUpperCase());
        employeeIdColumn = headers.findIndex((value) => ["EMPLOYEE ID", "ID NO", "I.D.NO."].includes(value));
        const nameColumn = headers.findIndex((value) => value === "NAME");
        firstDayColumn = headers.findIndex((value, column) => column > nameColumn && value === "01");
        if (employeeIdColumn >= 0 && nameColumn >= 0 && firstDayColumn >= 0) {
          headerIndex = index;
          break;
        }
      }
      if (headerIndex < 0) throw new Error("Could not find the template headers. Use the roster template downloaded from this screen.");

      const staffByCode = new Map(staffRows.map((person) => [String(person.employee_code).trim().toUpperCase(), person]));
      const allowedCodes = new Set(rosterCodes.map((item) => item.code));
      const seen = new Set();
      const importRows = [];
      const unknownIds = [];
      const duplicates = [];
      const invalidCodes = [];
      const dayCount = new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0).getDate();
      for (const cells of matrix.slice(headerIndex + 1)) {
        const code = String(cells[employeeIdColumn] || "").trim().toUpperCase();
        if (!code) continue;
        const person = staffByCode.get(code);
        if (!person) { unknownIds.push(code); continue; }
        if (seen.has(String(person.staff_id))) { duplicates.push(code); continue; }
        seen.add(String(person.staff_id));
        const days = Array.from({ length: dayCount }, (_, index) => {
          const value = String(cells[firstDayColumn + index] || "").trim().toUpperCase();
          if (value && !allowedCodes.has(value)) invalidCodes.push(`${code}, day ${index + 1}: ${value}`);
          return value;
        });
        importRows.push({ staff_id: person.staff_id, days });
      }

      const missing = staffRows.filter((person) => !seen.has(String(person.staff_id))).map((person) => person.employee_code);
      if (unknownIds.length || duplicates.length || invalidCodes.length || missing.length) {
        const details = [
          unknownIds.length ? `Unknown IDs: ${unknownIds.slice(0, 5).join(", ")}` : "",
          duplicates.length ? `Duplicate IDs: ${duplicates.slice(0, 5).join(", ")}` : "",
          invalidCodes.length ? `Invalid shift values: ${invalidCodes.slice(0, 5).join("; ")}` : "",
          missing.length ? `Missing staff rows: ${missing.slice(0, 5).join(", ")}` : "",
        ].filter(Boolean).join(". ");
        throw new Error(`Roster upload stopped so no rows were changed. ${details}`);
      }
      if (importRows.length === 0) throw new Error("The roster template has no staff rows.");
      if (!window.confirm(`Upload the complete ${month} roster for ${importRows.length} staff accounts? Blank day cells will clear existing shifts.`)) return;
      const response = await api.post(`/api/attendance/monthly/${month}/import`, { mode: "roster", replace_all: true, rows: importRows });
      setNotice(`${response.data.matched_rows} staff rosters uploaded for ${month}.`);
      await onImported?.();
    } catch (err) {
      setError(err.response?.data?.message || err.message || "Could not upload this roster workbook.");
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="flex flex-wrap items-center gap-2 rounded-lg border border-blue-900/60 bg-blue-950/30 p-3">
      <div className="mr-auto min-w-56"><p className="text-sm font-medium text-white">Excel roster workflow</p><p className="text-xs text-gray-400">Download dropdown-enabled roster cells, edit in Excel, then upload the whole roster.</p></div>
      <button type="button" onClick={downloadTemplate} disabled={staffRows.length === 0} className="rounded bg-gray-700 px-3 py-2 text-sm text-white hover:bg-gray-600 disabled:opacity-50">Download roster template</button>
      <label className={`cursor-pointer rounded px-3 py-2 text-sm text-white ${locked || hasUnsavedChanges ? "bg-gray-700 opacity-50" : "bg-blue-600 hover:bg-blue-500"}`}>
        {uploading ? "Uploading…" : "Upload completed roster"}
        <input type="file" accept=".xlsx,.xls" disabled={uploading || locked || hasUnsavedChanges} onChange={(event) => { uploadTemplate(event.target.files?.[0]); event.target.value = ""; }} className="hidden" />
      </label>
      {notice && <p role="status" className="basis-full text-sm text-green-300">{notice}</p>}
      {error && <p role="alert" className="basis-full text-sm text-red-300">{error}</p>}
    </div>
  );
}

export default RosterTemplateTools;
