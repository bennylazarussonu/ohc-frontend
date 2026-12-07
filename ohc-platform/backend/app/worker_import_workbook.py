"""Strict, create-only onboarding template adapter. Never imports clinical/certification fields."""

import hashlib
import json
from collections import Counter, defaultdict
from datetime import datetime

from fastapi import HTTPException
from pydantic import ValidationError

from .exports import xlsx
from .workbooks import workbook_details, workbook_table
from .worker_identity import identity, phone_key, text_key
from .worker_schemas import WorkerCreate

TEMPLATE_VERSION = 2
MAX_ROWS = 1000
FIELDS = [
    ("name", "Name (required)"),
    ("employee_id", "Employee ID"),
    ("fathers_name", "Father's name"),
    ("dob", "Date of birth"),
    ("gender", "Gender"),
    ("phone_no", "Phone"),
    ("contractor_name", "Agency"),
    ("designation", "Designation"),
    ("date_of_joining", "Joining date"),
    ("aadhar_no", "Aadhaar"),
    ("residence", "Residence"),
    ("identification_marks", "Identification marks"),
    ("shared_phone_reason", "Shared phone reason"),
]
HEADERS = [label for _, label in FIELDS]
# Previously downloaded onboarding templates remain valid.
LEGACY_HEADERS = ["Contractor" if field == "contractor_name" else label for field, label in FIELDS]
LABELS = dict(FIELDS)


def digest(value):
    return hashlib.sha256(
        json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=True).encode()
    ).hexdigest()


def template():
    return xlsx(HEADERS, [], sheet_name="Workers", text_columns=set(range(len(FIELDS))))


def identity_keys(values):
    keys = []
    if values.get("employee_id"):
        keys.append(("employee_id", values["employee_id"].strip().casefold()))
    if values.get("aadhar_no"):
        keys.append(("aadhar_no", values["aadhar_no"]))
    name = text_key(values.get("name"))
    if name and values.get("dob"):
        keys.append(("name_dob", (name, values["dob"])))
    phone = phone_key(values.get("phone_no"))
    if name and phone:
        keys.append(("name_phone", (name, phone)))
    return keys


def parse(payload):
    details = workbook_details(payload)
    if details["sheets"] != ["Workers"]:
        raise HTTPException(
            422,
            "Use the upload template with one Workers worksheet. Register downloads are reference files, not upload templates.",
        )
    table = workbook_table(
        payload, max_rows=MAX_ROWS, max_columns=len(FIELDS), sheet_name="Workers", with_cell_types=True
    )
    if table[0][0] != 1 or table[0][1] not in (HEADERS, LEGACY_HEADERS, HEADERS[:-1], LEGACY_HEADERS[:-1]) or any(kind != "text" for kind in table[0][2]):
        raise HTTPException(
            422, "Keep the upload template headings unchanged. Download the current Workers template."
        )
    result, signatures = [], []
    for source_row, cells, types in table[1:]:
        if not any(str(value).strip() for value in cells) and not any(
            kind in {"formula", "error"} for kind in types
        ):
            continue
        cells = [*cells, *[""] * (len(FIELDS) - len(cells))]
        types = [*types, *["text"] * (len(FIELDS) - len(types))]
        values, errors = {}, []
        for (field, label), value, kind in zip(FIELDS, cells, types):
            value = str(value).strip()
            if kind in {"formula", "error", "boolean"} and value or kind == "formula":
                errors.append(
                    {
                        "field": label,
                        "message": "Enter a plain value; formulas, error cells and booleans are not supported.",
                    }
                )
            if field in {"employee_id", "aadhar_no", "phone_no"} and value and kind != "text":
                errors.append(
                    {
                        "field": label,
                        "message": "Enter this identifier as text so leading zeros are preserved. Re-enter it from the original source.",
                    }
                )
            if field in {"dob", "date_of_joining"}:
                if value and kind == "date":
                    try:
                        parsed = datetime.fromisoformat(value)
                        if parsed.time().isoformat() != "00:00:00" or parsed.tzinfo is not None:
                            raise ValueError("Not a date-only value")
                        value = parsed.date().isoformat()
                    except ValueError:
                        errors.append(
                            {"field": label, "message": "Use a date without a time, or YYYY-MM-DD text."}
                        )
                values[field] = value or None
            elif field == "gender":
                values[field] = value.upper() or None
            elif field == "identification_marks":
                values[field] = [part.strip() for part in value.split(";") if part.strip()]
            else:
                values[field] = value
        validated = None
        try:
            validated = WorkerCreate(**values).model_dump(mode="json")
        except ValidationError as failure:
            errors.extend(
                {
                    "field": LABELS.get(str(item["loc"][0]), "Worker"),
                    "message": item["msg"].removeprefix("Value error, "),
                }
                for item in failure.errors(include_input=False, include_url=False)
            )
        errors = list({(item["field"], item["message"]): item for item in errors}.values())
        signatures.append(digest(validated if validated is not None and not errors else values))
        display = validated or values
        result.append(
            {
                "row": source_row,
                "values": validated if not errors else None,
                "errors": errors,
                "name": str(display.get("name", ""))[:120],
                "employee_id": str(display.get("employee_id", ""))[:64],
                "contractor": str(display.get("contractor_name", ""))[:160],
            }
        )
    if not result:
        raise HTTPException(422, "Add at least one worker below the template headings.")
    return result, digest({"template": TEMPLATE_VERSION, "rows": sorted(signatures)})


def evaluate(parsed, candidates):
    key_to_workers = defaultdict(list)
    for worker in candidates:
        for key in identity_keys(worker):
            key_to_workers[key].append(worker)
    occurrences = defaultdict(list)
    signatures = Counter()
    for row in parsed:
        if row["values"] is None:
            continue
        for key in identity_keys(row["values"]):
            occurrences[key].append(row["row"])
        signatures[digest(row["values"])] += 1
    rows = []
    for row in parsed:
        matches, repeated, issues = {}, set(), list(row["errors"])
        if row["values"] is not None:
            for key in identity_keys(row["values"]):
                for worker in key_to_workers.get(key, []):
                    matches[str(worker["_id"])] = worker
                if len(occurrences[key]) > 1:
                    repeated.update(number for number in occurrences[key] if number != row["row"])
            if matches:
                issues.append(
                    {
                        "field": "Identity",
                        "message": "Possible existing worker match. This row is excluded; no existing record will be changed.",
                    }
                )
            if repeated or signatures[digest(row["values"])] > 1:
                issues.append(
                    {
                        "field": "Workbook",
                        "message": "Repeated identity or identical row in this workbook. All affected rows are excluded.",
                    }
                )
        status = "error" if row["errors"] else "duplicate" if issues else "ready"
        shared = []
        phone = phone_key((row['values'] or {}).get('phone_no'))
        if phone:
            shared = [worker for worker in candidates if phone_key(worker.get('phone_no')) == phone]
            shared_rows = [other['row'] for other in parsed if other['row'] != row['row'] and other['values']
                           and phone_key(other['values'].get('phone_no')) == phone]
            if status == 'ready' and (shared or shared_rows) and len(row['values'].get('shared_phone_reason', '').strip()) < 3:
                issues.append({'field': 'Shared phone reason', 'message': 'This phone is shared. Enter a reason in the Shared phone reason column and upload again.'})
                status = 'error'
        else:
            shared_rows = []
        ordered = sorted(matches.values(), key=lambda worker: str(worker["_id"]))
        rows.append(
            {
                "row": row["row"],
                "name": row["name"],
                "employee_id": row["employee_id"],
                "contractor": row["contractor"],
                "status": status,
                "issues": issues,
                "matches": [
                    {
                        "id": str(worker["_id"]),
                        "number": worker["number"],
                        "name": worker["name"],
                        "employee_id": worker.get("employee_id", ""),
                    }
                    for worker in ordered[:5]
                ],
                "match_count": len(ordered),
                "shared_phone_matches": [{'id': str(worker['_id']), 'name': worker['name'], 'number': worker['number']} for worker in shared[:5]],
                "shared_phone_rows": shared_rows,
                "match_signature": digest([(str(worker["_id"]), identity(worker)) for worker in sorted({str(worker['_id']): worker for worker in [*ordered, *shared]}.values(), key=lambda worker: str(worker['_id']))]),
            }
        )
    counts = {
        "total": len(rows),
        **{
            status: sum(row["status"] == status for row in rows) for status in ["ready", "duplicate", "error"]
        },
    }
    return rows, counts
