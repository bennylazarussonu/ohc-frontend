// Minimal, dependency-free OpenXML export. Text is always a literal inline string.
const encode = value => new TextEncoder().encode(value);
// XML 1.0 forbids these control characters, including when written as entities.
// eslint-disable-next-line no-control-regex
const xml = value => String(value).replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[char]);
const column = index => { let value = ''; for (index++; index; index = Math.floor((index - 1) / 26)) value = String.fromCharCode(65 + (index - 1) % 26) + value; return value; };
function crc(bytes) { let value = -1; for (const byte of bytes) { value ^= byte; for (let bit = 0; bit < 8; bit++) value = (value >>> 1) ^ ((value & 1) ? 0xEDB88320 : 0); } return (value ^ -1) >>> 0; }
const join = arrays => { const result = new Uint8Array(arrays.reduce((n, array) => n + array.length, 0)); let offset = 0; for (const array of arrays) { result.set(array, offset); offset += array.length; } return result; };
function zip(files) {
  const local = [], directory = []; let offset = 0;
  for (const [path, content] of files) {
    const name = encode(path), body = encode(content), checksum = crc(body);
    const header = new Uint8Array(30), view = new DataView(header.buffer);
    view.setUint32(0, 0x04034B50, true); view.setUint16(4, 20, true); view.setUint16(6, 0x800, true); view.setUint16(12, 0x21, true);
    view.setUint32(14, checksum, true); view.setUint32(18, body.length, true); view.setUint32(22, body.length, true); view.setUint16(26, name.length, true);
    const entry = new Uint8Array(46), central = new DataView(entry.buffer);
    central.setUint32(0, 0x02014B50, true); central.setUint16(4, 20, true); central.setUint16(6, 20, true); central.setUint16(8, 0x800, true); central.setUint16(14, 0x21, true);
    central.setUint32(16, checksum, true); central.setUint32(20, body.length, true); central.setUint32(24, body.length, true); central.setUint16(28, name.length, true); central.setUint32(42, offset, true);
    local.push(header, name, body); directory.push(entry, name); offset += header.length + name.length + body.length;
  }
  const table = join(directory), end = new Uint8Array(22), view = new DataView(end.buffer);
  view.setUint32(0, 0x06054B50, true); view.setUint16(8, files.length, true); view.setUint16(10, files.length, true); view.setUint32(12, table.length, true); view.setUint32(16, offset, true);
  return join([...local, table, end]);
}
const declaration = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
export function registerWorkbook(sheets) {
  const files = [
    ['[Content_Types].xml', `${declaration}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`],
    ['_rels/.rels', `${declaration}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ['xl/workbook.xml', `${declaration}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets.map((sheet, i) => `<sheet name="${xml(sheet.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`],
    ['xl/_rels/workbook.xml.rels', `${declaration}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="style" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`],
    ['xl/styles.xml', `${declaration}<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="10"/><name val="Calibri"/></font><font><b/><sz val="10"/><color rgb="FF142F54"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE8EFF7"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="2"><border/><border><left style="thin"><color rgb="FFDCE2E9"/></left><right style="thin"><color rgb="FFDCE2E9"/></right><top style="thin"><color rgb="FFDCE2E9"/></top><bottom style="thin"><color rgb="FFDCE2E9"/></bottom></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0"><alignment vertical="center" wrapText="1"/></xf><xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0"><alignment vertical="center" wrapText="1"/></xf></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`],
  ];
  sheets.forEach((sheet, index) => {
    const last = sheet.widths.length - 1, titleEnd = Math.min(3, last - 1);
    const merges = [`A1:${column(titleEnd)}1`, ...sheet.rows.slice(1, 8).flatMap((_, i) => [`A${i + 2}:B${i + 2}`, `C${i + 2}:${column(last)}${i + 2}`]), `A9:${column(last)}9`];
    const columns = sheet.widths.map((width, i) => `<col min="${i + 1}" max="${i + 1}" width="${width}" customWidth="1"/>`).join('');
    const rows = sheet.rows.map((original, i) => {
      const row = i === 0 ? [original[0], ...Array(titleEnd).fill(''), original[1]] : i < 8 ? [original[0], '', original[1]] : original;
      return `<row r="${i + 1}" ht="${i === sheet.headerRow - 1 ? 36 : i === 0 || i === 8 ? 30 : 24}" customHeight="1">${row.map((value, j) => {
      const ref = `${column(j)}${i + 1}`, style = i === sheet.headerRow - 1 || i === 0 ? 2 : i >= sheet.headerRow ? 1 : 0;
      return typeof value === 'number' && Number.isFinite(value) ? `<c r="${ref}" s="${style}"><v>${value}</v></c>` : `<c r="${ref}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${xml(value ?? '')}</t></is></c>`;
    }).join('')}</row>`; }).join('');
    files.push([`xl/worksheets/sheet${index + 1}.xml`, `${declaration}<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="${sheet.headerRow}" topLeftCell="A${sheet.headerRow + 1}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${columns}</cols><sheetData>${rows}</sheetData><autoFilter ref="A${sheet.headerRow}:${column(last)}${Math.max(sheet.headerRow, sheet.rows.length)}"/><mergeCells count="${merges.length}">${merges.map(ref => `<mergeCell ref="${ref}"/>`).join('')}</mergeCells><pageSetup orientation="landscape" paperSize="9" fitToWidth="1" fitToHeight="0"/></worksheet>`]);
  });
  return new Blob([zip(files)], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}
