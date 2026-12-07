"""Procurement Excel exchange. Preview never creates receipts, medicines or stock."""

import re
from datetime import date
from decimal import Decimal, InvalidOperation

from fastapi import HTTPException
from pydantic import ValidationError

from .exports import xlsx
from .inventory import money
from .inventory_schemas import ReceiptItem
from .medicine_schemas import medicine_key
from .workbooks import workbook_table

HEADERS = [
    "S.No",
    "Item Name",
    "Brand",
    "Units",
    "Rate Excl GST",
    "GST %",
    "Rate Incl GST",
    "Cost Per Unit",
    "Expiry",
    "Amount",
    "Medicine ID",
    "Medicine Version",
]
KEYS = [
    "serial",
    "name",
    "brand",
    "units",
    "exclusive",
    "gst_rate",
    "inclusive",
    "unit_cost",
    "expiry_date",
    "amount",
    "medicine_id",
    "medicine_version",
]


def number(value):
    try:
        result = Decimal(value)
        if not result.is_finite() or result < 0 or result > Decimal("1000000000000"):
            raise ValueError("Enter finite non-negative prices and quantities within supported limits")
        return result
    except InvalidOperation:
        raise ValueError("Enter numeric prices and quantities") from None


class ProcurementWorkbooks:
    def __init__(self, service):
        self.service, self.db = service, service.db

    def template(self, principal, draft=None):
        rows = []
        if draft:
            for index, item in enumerate(draft.items, 1):
                master = self.service.medicines.get(principal, item.medicine_id)
                if master["version"] != item.medicine_version:
                    raise HTTPException(409, "A worksheet medicine changed. Reload its catalogue details.")
                unit = number(item.unit_cost) if item.unit_cost else None
                gst = number(item.gst_rate) if item.gst_rate else None
                units = number(item.units) if item.units else None
                rows.append(
                    [
                        index,
                        master["drug_name_and_dose"],
                        item.brand,
                        item.units,
                        str(money(unit / (1 + gst / 100), 4)) if unit is not None and gst is not None else "",
                        item.gst_rate,
                        item.unit_cost,
                        item.unit_cost,
                        item.expiry_date,
                        str(money(unit * units)) if unit is not None and units is not None else "",
                        item.medicine_id,
                        item.medicine_version,
                    ]
                )
        else:
            # BU items preserve their explicit order, including unmatched labels for setup correction.
            for item in (
                self.db.bu_items.find(self.service.bulist.query(principal)).sort("number", 1).limit(1001)
            ):
                if len(rows) == 1000:
                    raise HTTPException(422, "Export supports at most 1000 worksheet items")
                public = self.service.bulist.public(item)
                rows.append(
                    [
                        len(rows) + 1,
                        public["item_name"],
                        "",
                        "",
                        "",
                        "",
                        "",
                        "",
                        "",
                        "",
                        public["medicine_id"] if public["matched"] else "",
                        public["medicine"]["version"] if public["matched"] else "",
                    ]
                )
        return xlsx(HEADERS, rows)

    def resolve(self, principal, row):
        if row.get("medicine_id"):
            master = self.service.medicines.get(principal, row["medicine_id"])
            if row.get("name") and medicine_key(row["name"]) != master["name_key"]:
                raise ValueError("Medicine name changed. Refresh the worksheet before importing")
            if row.get("medicine_version") and int(row["medicine_version"]) != master["version"]:
                raise ValueError("Medicine changed. Refresh the worksheet before importing")
        else:
            master = self.db.medicines.find_one(
                {
                    **self.service.inventory.query(principal),
                    "name_key": medicine_key(row.get("name", "")),
                    "archived_at": None,
                }
            )
            if not master:
                raise ValueError("Medicine not found in this organisation's active catalogue")
        return master

    def parse_row(self, principal, row):
        master = self.resolve(principal, row)
        expiry = row.get("expiry_date", "")
        if expiry:
            # Accept ISO dates and the ISO datetime returned by the legacy XLS date reader.
            expiry = date.fromisoformat(expiry.split("T")[0]).isoformat()
        draft = {
            "medicine_id": str(master["_id"]),
            "medicine_version": master["version"],
            "brand": row.get("brand", ""),
            "units": row.get("units", ""),
            "gst_rate": row.get("gst_rate", ""),
            "unit_cost": row.get("unit_cost", ""),
            "expiry_date": expiry,
        }
        if not draft["units"]:
            return draft
        units, gst = number(draft["units"]), number(draft["gst_rate"])
        if units <= 0 or units != units.to_integral_value():
            raise ValueError("Units must be a positive whole number")
        supplied = {
            key: number(row[key]) for key in ["unit_cost", "inclusive", "exclusive", "amount"] if row.get(key)
        }
        if not supplied:
            raise ValueError("Enter a unit cost, rate or amount")
        if "unit_cost" in supplied:
            unit = supplied["unit_cost"]
        elif "inclusive" in supplied:
            unit = supplied["inclusive"]
        elif "exclusive" in supplied:
            unit = money(supplied["exclusive"] * (1 + gst / 100), 4)
        else:
            unit = money(supplied["amount"] / units, 4)
        expected = {
            "unit_cost": unit,
            "inclusive": unit,
            "exclusive": money(unit / (1 + gst / 100), 4),
            "amount": money(unit * units),
        }
        if any(
            money(value, 2 if key == "amount" else 4) != money(expected[key], 2 if key == "amount" else 4)
            for key, value in supplied.items()
        ):
            raise ValueError("Inconsistent rates or amount. Correct the worksheet prices before importing")
        data = ReceiptItem(
            **{
                **draft,
                "units": int(units),
                "gst_rate": gst,
                "unit_cost": money(unit, 4),
                "expiry_date": expiry or None,
            }
        )
        return data.model_dump(mode="json")

    def preview(self, principal, payload):
        table = workbook_table(payload)

        def normal(value):
            return re.sub(r"[^a-z0-9]", "", value.casefold())

        lookup = {normal(label): key for label, key in zip(HEADERS, KEYS)}
        mapped = [lookup.get(normal(value)) for value in table[0]]
        if "name" not in mapped or "units" not in mapped:
            raise HTTPException(422, "Use the procurement template with Item Name and Units columns")
        if len([key for key in mapped if key]) != len({key for key in mapped if key}):
            raise HTTPException(422, "Remove duplicate worksheet columns")
        items = []
        for line, cells in enumerate(table[1:], 2):
            if not any(cells):
                continue
            row = {key: value.strip() for key, value in zip(mapped, cells) if key}
            try:
                data = self.parse_row(principal, row)
                items.append({"row": line, "name": row.get("name", ""), "data": data, "error": None})
            except ValidationError as error:
                issue = error.errors(include_input=False)[0]
                message = f"{'.'.join(str(part) for part in issue['loc'])}: {issue['msg']}"
                items.append({"row": line, "name": row.get("name", ""), "data": None, "error": message})
            except (ValueError, HTTPException, InvalidOperation) as error:
                items.append(
                    {
                        "row": line,
                        "name": row.get("name", ""),
                        "data": None,
                        "error": error.detail if isinstance(error, HTTPException) else str(error),
                    }
                )
        if not items:
            raise HTTPException(422, "Workbook has no worksheet items")
        return {
            "items": items,
            "valid": sum(item["error"] is None for item in items),
            "invalid": sum(item["error"] is not None for item in items),
        }
