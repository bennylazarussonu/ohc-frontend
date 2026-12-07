"""Styled, values-only comparative statement exports; no spreadsheet formulas."""

from datetime import datetime, timezone
from decimal import Decimal
from io import BytesIO
from xml.etree.ElementTree import Element, SubElement, tostring
from zipfile import ZIP_DEFLATED, ZipFile

from .exports import NS


def column(index):
    result = ""
    while index:
        index, rem = divmod(index - 1, 26)
        result = chr(65 + rem) + result
    return result


def clean(value):
    return "".join(c for c in str(value or "") if c in "\n\r\t" or 0x20 <= ord(c) <= 0xD7FF or 0xE000 <= ord(c) <= 0xFFFD or 0x10000 <= ord(c) <= 0x10FFFF)


class Sheet:
    def __init__(self, widths, frozen_rows=4, frozen_columns=4):
        self.root = Element("worksheet", xmlns=NS)
        SubElement(SubElement(self.root, "sheetPr"), "pageSetUpPr", fitToPage="1")
        views = SubElement(self.root, "sheetViews")
        view = SubElement(views, "sheetView", workbookViewId="0")
        SubElement(view, "pane", xSplit=str(frozen_columns), ySplit=str(frozen_rows),
                   topLeftCell=f"{column(frozen_columns + 1)}{frozen_rows + 1}", activePane="bottomRight", state="frozen")
        SubElement(self.root, "sheetFormatPr", defaultRowHeight="20")
        cols = SubElement(self.root, "cols")
        for index, width in enumerate(widths, 1):
            SubElement(cols, "col", min=str(index), max=str(index), width=str(width), customWidth="1")
        self.data = SubElement(self.root, "sheetData")
        self.merges = []
        self.number = 0

    def row(self, values, style=0, height=None):
        self.number += 1
        row = SubElement(self.data, "row", r=str(self.number))
        if height:
            row.set("ht", str(height))
            row.set("customHeight", "1")
        for index, value in enumerate(values, 1):
            cell = SubElement(row, "c", r=f"{column(index)}{self.number}", s=str(style))
            if isinstance(value, (Decimal, int)):
                # Exact decimal literals. Excel applies its normal numeric display precision.
                if isinstance(value, Decimal):
                    cell.set("s", "4" if style == 3 else "2")
                SubElement(cell, "v").text = str(value)
            else:
                cell.set("t", "inlineStr")
                SubElement(SubElement(cell, "is"), "t").text = clean(value)
        return self.number

    def merge(self, start, end, row, last_row=None):
        self.merges.append(f"{column(start)}{row}:{column(end)}{last_row or row}")

    def xml(self):
        if self.merges:
            merges = SubElement(self.root, "mergeCells", count=str(len(self.merges)))
            for ref in self.merges:
                SubElement(merges, "mergeCell", ref=ref)
        SubElement(self.root, "printOptions", horizontalCentered="1")
        SubElement(self.root, "pageMargins", left="0.25", right="0.25", top="0.35", bottom="0.35", header="0.15", footer="0.15")
        SubElement(self.root, "pageSetup", orientation="landscape", paperSize="8", fitToWidth="1", fitToHeight="0")
        return tostring(self.root, encoding="utf-8", xml_declaration=True)


STYLES = '''<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="2"><numFmt numFmtId="164" formatCode="#,##0.00"/><numFmt numFmtId="165" formatCode="#,##0.0000"/></numFmts>
<fonts count="2"><font><sz val="11"/><name val="Calibri"/><color rgb="FF14123D"/></font><font><b/><sz val="11"/><name val="Calibri"/><color rgb="FF14123D"/></font></fonts>
<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFF4EDE0"/><bgColor indexed="64"/></patternFill></fill></fills>
<borders count="2"><border/><border><left style="thin"><color rgb="FFB4B2BE"/></left><right style="thin"><color rgb="FFB4B2BE"/></right><top style="thin"><color rgb="FFB4B2BE"/></top><bottom style="thin"><color rgb="FFB4B2BE"/></bottom></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="6"><xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0"><alignment vertical="center" wrapText="1"/></xf><xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0"><alignment horizontal="center" vertical="center" wrapText="1"/></xf><xf numFmtId="164" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1"><alignment horizontal="right" vertical="center"/></xf><xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0"><alignment vertical="center" wrapText="1"/></xf><xf numFmtId="164" fontId="1" fillId="2" borderId="1" xfId="0" applyNumberFormat="1"><alignment horizontal="right" vertical="center"/></xf><xf numFmtId="165" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1"><alignment horizontal="right" vertical="center"/></xf></cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>'''


def comparison_workbook(statement):
    rows, totals = statement["comparison"], statement["comparison_totals"]
    width = 5 + 2 * len(totals)
    sheet = Sheet([7, 46, 12, 12, *([16, 19] * len(totals)), 28])
    sheet.row(["COMPARATIVE STATEMENT — " + statement["buyer_name"]] + [""] * (width - 1), 3, 27)
    sheet.merge(1, width, 1)
    subtitle = f"{statement['code']} · Revision {statement['request_revision']} · {statement.get('buyer_site') or 'OHC'} · Amounts in INR"
    if statement.get("ioc"):
        subtitle += f" · {statement['ioc']['code']} · {statement['ioc']['status']}"
        if statement["ioc"].get("stale"):
            subtitle += " · SUPERSEDED — fresh approval required"
    sheet.row([subtitle] + [""] * (width - 1), 0, 24)
    sheet.merge(1, width, 2)
    sheet.row(["S.No.", "Item description", "UOM", "Quantity", *[value for supplier in totals for value in (supplier["supplier_name"], "")], "Remarks"], 1, 30)
    sheet.row(["", "", "", "", *[value for _ in totals for value in ("Rate incl. GST", "Value incl. GST")], ""], 1, 24)
    for col in [1, 2, 3, 4, width]:
        sheet.merge(col, col, 3, 4)
    for i in range(len(totals)):
        sheet.merge(5 + i * 2, 6 + i * 2, 3)
    for index, item in enumerate(rows, 1):
        values = [index, item["name"], item["unit"], item["quantity"]]
        for supplier in totals:
            offer = next((offer for offer in item["offers"] if offer["supplier_id"] == supplier["supplier_id"]), None)
            values.extend([Decimal(offer["comparable_rate"]) if offer and offer["eligible"] else "—",
                           Decimal(offer["value_for_requirement"]) if offer and offer["eligible"] and offer["value_for_requirement"] is not None else "Partial / not offered"])
        values.append("Requested brand: " + item["brand"] if item.get("brand") else "")
        sheet.row(values, height=28)
        for i in range(len(totals)):
            cell = sheet.data[-1][4 + i * 2]
            if cell.find("v") is not None:
                cell.set("s", "5")
    for label, key in [("Goods after discount", "net"), ("GST", "tax"), ("Delivery", "delivery_charge"), ("TOTAL COST", "total"), ("OVERALL RANKING", "rank"), ("Response", "status")]:
        values = [label, "", "", ""]
        for supplier in totals:
            value = supplier[key]
            values.extend(["", f"L{value}" if key == "rank" and value else "Not ranked" if key == "rank" else Decimal(value) if key in {"net", "tax", "delivery_charge", "total"} and value is not None else value or "—"])
        sheet.row(values + [""], 3 if key in {"total", "rank"} else 0, 26)
        sheet.merge(1, 4, sheet.number)
    notes = [
        "Ranking basis: full requested quantities, line discount, GST and one delivery charge per supplier. Partial, expired, disconnected or minimum-order-ineligible offers are not ranked. Equal totals share a rank.",
        "Reference: supplier quotations against request revision " + str(statement["request_revision"]) + ". See Quotation details for brands, packages, item-wise ranks and commercial terms.",
    ]
    if statement.get("ioc"):
        ioc = statement["ioc"]
        notes.extend(["Doctor recommendation: " + (ioc.get("reason") or "As per the selected supplier allocations."),
                      "Recommended by " + (ioc.get("recommended_by") or {}).get("name", "Unknown") + " · " + ioc["recommended_at"],
                      "Selected split total: INR " + ioc["preview"]["total"] + ". Overall supplier ranks compare whole baskets; the approved split can use several suppliers."])
        if ioc.get("stale"):
            notes.append("SUPERSEDED IOC: this historical comparison cannot authorise the current order. A fresh Doctor recommendation and Project Manager approval are required.")
        if ioc.get("decided_at"):
            notes.append(f"Project Manager decision: {ioc['status']} · {(ioc.get('decided_by') or {}).get('name', 'Unknown')} · {ioc['decided_at']}" + (" · " + ioc["decision_reason"] if ioc.get("decision_reason") else ""))
    notes.append("Exported " + datetime.now(timezone.utc).isoformat())
    for note in notes:
        sheet.row([note] + [""] * (width - 1), height=32)
        sheet.merge(1, width, sheet.number)
    details = Sheet([35, 46, 14, 12, 24, 24, 14, 14, 14, 18, 14, 20, 22, 16, 16, 18], 1, 2)
    details.row(["Supplier", "Item", "Requested UOM", "Offered qty", "Brand", "Package", "Unit rate", "Discount %", "GST %", "Rate incl. GST", "Item rank", "Availability", "Value for requirement", "Delivery", "Delivery days", "Valid until"], 1, 30)
    for item in rows:
        for offer in item["offers"]:
            details.row([offer["supplier_name"], item["name"], item["unit"], offer["quantity"], offer["brand"],
                         f"{offer['pack_size']} {item['unit']} / {offer['pack_type']}" + (f" · {offer['measure_value']} {offer['measure_unit']}" if offer.get("measure_value") else ""),
                         Decimal(offer["unit_price"]), Decimal(offer["discount_percent"]), Decimal(offer["tax_percent"]), Decimal(offer["comparable_rate"]),
                         f"L{offer['rank']}" if offer["rank"] else "Not ranked", offer["availability"],
                         Decimal(offer["value_for_requirement"]) if offer["value_for_requirement"] is not None else "Partial / not offered",
                         Decimal(offer["delivery_charge"]), offer["delivery_days"], offer["valid_until"]], height=30)
            for index in (6, 9):
                details.data[-1][index].set("s", "5")
    return package_workbook([("Comparative statement", sheet.xml()), ("Quotation details", details.xml())])


def package_workbook(sheets):
    root = Element("workbook", xmlns=NS, attrib={"xmlns:r": "http://schemas.openxmlformats.org/officeDocument/2006/relationships"})
    book_sheets = SubElement(root, "sheets")
    relationships = Element("Relationships", xmlns="http://schemas.openxmlformats.org/package/2006/relationships")
    types = Element("Types", xmlns="http://schemas.openxmlformats.org/package/2006/content-types")
    SubElement(types, "Default", Extension="rels", ContentType="application/vnd.openxmlformats-package.relationships+xml")
    SubElement(types, "Default", Extension="xml", ContentType="application/xml")
    for index, (name, _) in enumerate(sheets, 1):
        SubElement(book_sheets, "sheet", name=name, sheetId=str(index), attrib={"r:id": f"rId{index}"})
        SubElement(relationships, "Relationship", Id=f"rId{index}", Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet", Target=f"worksheets/sheet{index}.xml")
        SubElement(types, "Override", PartName=f"/xl/worksheets/sheet{index}.xml", ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml")
    SubElement(types, "Override", PartName="/xl/workbook.xml", ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml")
    SubElement(types, "Override", PartName="/xl/styles.xml", ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml")
    SubElement(relationships, "Relationship", Id="styles", Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles", Target="styles.xml")
    output = BytesIO()
    with ZipFile(output, "w", ZIP_DEFLATED) as archive:
        archive.writestr("[Content_Types].xml", tostring(types))
        archive.writestr("_rels/.rels", '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>')
        archive.writestr("xl/workbook.xml", tostring(root))
        archive.writestr("xl/_rels/workbook.xml.rels", tostring(relationships))
        archive.writestr("xl/styles.xml", STYLES)
        for index, (_, xml) in enumerate(sheets, 1):
            archive.writestr(f"xl/worksheets/sheet{index}.xml", xml)
    return output.getvalue()
