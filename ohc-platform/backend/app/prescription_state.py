"""Stable clinical line identities and supplied balances, without read-time database writes."""

import hashlib
import json
from decimal import Decimal

from bson import ObjectId

from .medicine_schemas import medicine_key


def identity(row):
    return (row.get("medicine_id"), medicine_key(row["medicine_name"]), row.get("route_of_administration"))


def rows(record):
    result = []
    for index, row in enumerate(record.get("prescriptions", [])):
        legacy_key = json.dumps([str(record["_id"]), index, row], sort_keys=True)
        result.append({**row, "id": row.get("id") or hashlib.sha256(legacy_key.encode()).hexdigest()[:24]})
    return result


def assign_ids(current, previous=(), fulfilments=None):
    candidates = [*previous, *[entry["prescription"] for entry in (fulfilments or {}).values()]]
    reserved = {
        row.get("id")
        for row in current
        if any(old.get("id") == row.get("id") and identity(old) == identity(row) for old in candidates)
    }
    used = set()
    for row in current:
        matches = [
            old
            for old in candidates
            if old.get("id") not in used
            and identity(old) == identity(row)
            and (old.get("id") not in reserved or old.get("id") == row.get("id"))
        ]
        matched = next((old for old in matches if old.get("id") == row.get("id")), next(iter(matches), None))
        row["id"] = matched["id"] if matched else str(ObjectId())
        used.add(row["id"])
    return current


def calculated_quantity(row):
    if row.get('dose') is None or row.get('dose_unit') not in ['tablet', 'capsule', 'unit']:
        return None
    frequency = {'OD': 1, 'BID': 2, 'TID': 3, 'stat': 1}.get(row.get('frequency'))
    days = 1 if row.get('frequency') == 'stat' else row.get('days')
    if not frequency or not days:
        return None
    count = Decimal(str(row['dose'])) * frequency * days
    return int(count) if count == count.to_integral_value() and 0 < count <= 1000000000 else None


def target(row, entry):
    if row.get('quantity') is not None:
        return row['quantity']
    if row.get('dose') is not None:
        return calculated_quantity(row) or entry.get('manual_target_units')
    frequency = {"OD": 1, "BID": 2, "TID": 3}.get(row.get("frequency"))
    if frequency and row.get("days"):
        return frequency * row["days"]
    return entry.get("manual_target_units")


def progress(record):
    states = []
    for row in rows(record):
        entry = record.get("fulfilments", {}).get(row["id"], {})
        supplied, total = entry.get("supplied_units", 0), target(row, entry)
        states.append(
            {
                **row,
                "target_units": total,
                "supplied_units": supplied,
                "outstanding_units": None if total is None else max(0, total - supplied),
                "excess_supplied_units": 0 if total is None else max(0, supplied - total),
                "manual_target": target(row, {}) is None,
            }
        )
    if record["status"] != "Finished" or record.get("data_context") == "classroom":
        status = "NOT_READY"
    elif not states:
        status = "NONE"
    elif all(row["outstanding_units"] == 0 for row in states):
        status = "COMPLETE"
    elif any(row["supplied_units"] for row in states):
        status = "PARTIAL"
    else:
        status = "PENDING"
    return {"status": status, "rows": states}
