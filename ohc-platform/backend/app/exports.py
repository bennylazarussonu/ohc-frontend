"""Small typed XLSX exports using inline strings (never spreadsheet formulas)."""

from io import BytesIO
from xml.etree.ElementTree import Element, SubElement, tostring
from xml.sax.saxutils import escape
from zipfile import ZIP_DEFLATED, ZipFile

MIME_XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
NS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"


def _sheet(headers, rows, styled=False, text_columns=()):
    sheet = Element("worksheet", xmlns=NS)
    if styled:
        views = SubElement(sheet, "sheetViews")
        view = SubElement(views, "sheetView", workbookViewId="0")
        SubElement(view, "pane", ySplit="1", topLeftCell="A2", activePane="bottomLeft", state="frozen")
        columns = SubElement(sheet, "cols")
        for index, label in enumerate(headers, 1):
            width = max(
                14,
                min(42, max([len(str(label)), *[len(str(row[index - 1] or "")) for row in rows[:200]]]) + 2),
            )
            column = SubElement(columns, "col", min=str(index), max=str(index), width=str(width), customWidth="1")
            if index - 1 in text_columns:
                column.set("style", "2")
    data = SubElement(sheet, "sheetData")
    for index, values in enumerate([headers, *rows], 1):
        row = SubElement(data, "row", r=str(index))
        for column, value in enumerate(values, 1):
            letters = ""
            while column:
                column, rem = divmod(column - 1, 26)
                letters = chr(65 + rem) + letters
            cell = SubElement(row, "c", r=f"{letters}{index}")
            if styled and index == 1:
                cell.set("s", "1")
            if isinstance(value, (int, float)):
                SubElement(cell, "v").text = str(value)
            else:
                cell.set("t", "inlineStr")
                text = SubElement(SubElement(cell, "is"), "t")
                # XML 1.0 excludes control characters, which can occur in imported names.
                text.text = "".join(c for c in str(value or "") if c in "\n\r\t" or ord(c) >= 32)
                text.set("{http://www.w3.org/XML/1998/namespace}space", "preserve")
    if styled:
        SubElement(sheet, "autoFilter", ref=f"A1:{letters}{len(rows) + 1}")
    return tostring(sheet, encoding="utf-8", xml_declaration=True)


def xlsx(headers, rows, *, sheet_name="Examinations", metadata=None, text_columns=None):
    """Keep existing clinical files unchanged; worker downloads opt into metadata and styling."""
    styled = metadata is not None or text_columns is not None
    sheets = [(sheet_name, _sheet(headers, rows, styled=styled, text_columns=text_columns or ()))]
    if metadata is not None:
        sheets.append(("Download details", _sheet(["Detail", "Value"], metadata, styled=True)))
    output = BytesIO()
    with ZipFile(output, "w", ZIP_DEFLATED) as archive:
        archive.writestr(
            "[Content_Types].xml",
            '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
            + "".join(
                f'<Override PartName="/xl/worksheets/sheet{i}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
                for i in range(1, len(sheets) + 1)
            )
            + (
                '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>'
                if styled
                else ""
            )
            + "</Types>",
        )
        archive.writestr(
            "_rels/.rels",
            '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>',
        )
        archive.writestr(
            "xl/workbook.xml",
            f'<workbook xmlns="{NS}" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>'
            + "".join(
                f'<sheet name="{escape(name)}" sheetId="{i}" r:id="rId{i}"/>'
                for i, (name, _) in enumerate(sheets, 1)
            )
            + "</sheets></workbook>",
        )
        archive.writestr(
            "xl/_rels/workbook.xml.rels",
            '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
            + "".join(
                f'<Relationship Id="rId{i}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet{i}.xml"/>'
                for i in range(1, len(sheets) + 1)
            )
            + (
                f'<Relationship Id="rId{len(sheets) + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>'
                if styled
                else ""
            )
            + "</Relationships>",
        )
        if styled:
            archive.writestr(
                "xl/styles.xml",
                f'<styleSheet xmlns="{NS}"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF14123D"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/><xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>',
            )
        for index, (_, content) in enumerate(sheets, 1):
            archive.writestr(f"xl/worksheets/sheet{index}.xml", content)
    return output.getvalue()
