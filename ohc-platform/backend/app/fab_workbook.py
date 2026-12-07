"""Read-only FAB setup intake. Parsing never opens a database or evaluates formulas."""

import hashlib
from datetime import datetime
from decimal import Decimal, InvalidOperation

import xlrd
from fastapi import HTTPException
from pydantic import ValidationError

from .medicine_schemas import MedicineCreate, medicine_key
from .workbooks import workbook_details, workbook_table


def expiry_date(value, datemode):
    text = value.strip()
    if text in {"", "--"}:
        return None
    try:
        number = Decimal(text)
    except InvalidOperation:
        number = None
    if number is not None:
        if not number.is_finite() or number < 0 or number >= 2958466 or (not datemode and 60 <= number < 61):
            raise ValueError("Invalid Excel expiry date")
        try:
            return xlrd.xldate_as_datetime(float(number), datemode).date().isoformat()
        except (ValueError, OverflowError, xlrd.XLDateError):
            raise ValueError("Invalid Excel expiry date") from None
    for pattern in ["%Y-%m-%d", "%d/%m/%Y", "%d-%m-%Y"]:
        try:
            return datetime.strptime(text, pattern).date().isoformat()
        except ValueError:
            pass
    try:
        # Native Excel date cells are normalized by the shared reader to ISO datetime.
        if "T" in text:
            return datetime.fromisoformat(text).date().isoformat()
    except ValueError:
        pass
    raise ValueError("Use an explicit ISO or DD/MM/YYYY expiry date, an Excel date, or blank/--")


def quantity(value):
    try:
        number = Decimal(value)
    except InvalidOperation:
        raise ValueError("Enter a non-negative whole quantity") from None
    if not number.is_finite() or not 0 <= number <= 1_000_000_000 or number != number.to_integral_value():
        raise ValueError("Enter a non-negative whole quantity up to1000000000")
    return int(number)


def parse_fab_workbook(payload, sheets, *, catalogue_only=False):
    details = workbook_details(payload)
    if not sheets:
        return {
            **details,
            "source_sha256": hashlib.sha256(payload).hexdigest(),
            "rows": [],
            "errors": [],
            "selected_sheets": [],
        }
    if (
        len(sheets) > 32
        or len(sheets) != len(set(sheets))
        or any(sheet not in details["sheets"] for sheet in sheets)
    ):
        raise HTTPException(422, "Choose each existing worksheet once, up to32 sheets")
    rows, errors, skipped = [], [], []
    for sheet in sheets:
        table = workbook_table(payload, max_rows=1100, sheet_name=sheet, with_row_numbers=True)
        header_index = next(
            (
                index
                for index, (_, cells) in enumerate(table[:100])
                if "ITEM" in [cell.strip().upper() for cell in cells]
            ),
            None,
        )
        if header_index is None:
            errors.append(
                {"sheet": sheet, "row": None, "message": "ITEM header was not found in the first100 rows"}
            )
            continue
        header = [cell.strip().upper() for cell in table[header_index][1]]
        required = ["ITEM"] if catalogue_only else ["ITEM", "QTY", "EXPIRY DATE"]
        if any(header.count(key) != 1 for key in required) or any(
            header.count(key) > 1 for key in ["CATEGORY", "UNIT", "REMARKS"]
        ):
            errors.append(
                {
                    "sheet": sheet,
                    "row": table[header_index][0],
                    "message": "Required columns must appear exactly once: " + ", ".join(required),
                }
            )
            continue
        indexes = {
            key: header.index(key)
            for key in ["ITEM", "CATEGORY", "UNIT", "QTY", "EXPIRY DATE", "REMARKS"]
            if key in header
        }
        for row_number, cells in table[header_index + 1 :]:

            def cell(key):
                index = indexes.get(key)
                return cells[index].strip() if index is not None and index < len(cells) else ""

            name, remarks = cell("ITEM"), cell("REMARKS").upper()
            if not name or name.upper().startswith("NOTE:") or remarks == "N.A.":
                skipped.append(
                    {
                        "sheet": sheet,
                        "row": row_number,
                        "reason": "N.A." if remarks == "N.A." else "Note or blank item",
                    }
                )
                continue
            try:
                if len(cell("UNIT")) > 200 or len(cell("REMARKS")) > 1000:
                    raise ValueError("Source unit/remarks exceeds the supported length")
                medicine = MedicineCreate(drug_name_and_dose=name, category=cell("CATEGORY"))
                row = {
                    "sheet": sheet,
                    "row": row_number,
                    "source_item": name,
                    "item_name": medicine.drug_name_and_dose,
                    "name_key": medicine_key(medicine.drug_name_and_dose),
                    "category": medicine.category,
                    "source_unit": cell("UNIT"),
                    "source_remarks": cell("REMARKS"),
                }
                if not catalogue_only:
                    row.update(
                        quantity=quantity(cell("QTY")),
                        expiry_date=expiry_date(cell("EXPIRY DATE"), details["datemode"]),
                    )
                rows.append(row)
            except ValidationError as error:
                errors.append(
                    {
                        "sheet": sheet,
                        "row": row_number,
                        "message": "; ".join(item["msg"] for item in error.errors(include_input=False)),
                    }
                )
            except ValueError as error:
                errors.append({"sheet": sheet, "row": row_number, "message": str(error)})
            if len(rows) + len(errors) > 1000:
                raise HTTPException(422, "FAB setup supports at most1000 item rows across selected sheets")
    if not rows and not errors:
        errors.append(
            {"sheet": None, "row": None, "message": "Selected worksheets contain no applicable items"}
        )
    return {
        **details,
        "source_sha256": hashlib.sha256(payload).hexdigest(),
        "selected_sheets": list(sheets),
        "rows": rows,
        "errors": errors,
        "skipped": skipped,
        "values_notice": "Workbook values are read as supplied; formulas are not calculated. Recalculate and save the workbook before reviewing the preview.",
    }
