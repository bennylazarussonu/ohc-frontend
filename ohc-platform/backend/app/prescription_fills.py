"""Supplies against clinical orders preserve identities and outstanding quantities."""

import hashlib
import json
import re
from datetime import datetime, timezone

from bson import ObjectId
from fastapi import HTTPException

from .dispensing import public as dispense_public
from .documents import PrescriptionTargetDocument, persisted
from .medicine_schemas import medicine_key
from .prescription_state import progress
from .prescription_state import rows as prescription_rows
from .prescription_state import target as target_units
from .worker_schemas import clinical_today


class PrescriptionFills:
    def __init__(self, service):
        self.service, self.db = service, service.db

    def get(self, principal, target, session=None):
        # Dispensing staff can supply any Finished order in their organisation;
        # this does not widen access to the separate clinical editing endpoint.
        if not ObjectId.is_valid(target):
            raise HTTPException(404, "Prescription not found")
        record = self.db.opd.find_one(
            {**self.service.dispensing.query(principal), "_id": ObjectId(target)}, session=session
        )
        if not record:
            raise HTTPException(404, "Prescription not found")
        if record.get('data_context') == 'classroom':
            raise HTTPException(409, 'Generated sample prescriptions are not available for stock dispensing.')
        if record["status"] != "Finished":
            raise HTTPException(409, "Finish the clinical consultation before dispensing this prescription")
        return record

    @staticmethod
    def batch_key(batch):
        return (
            batch["medicine_id"],
            medicine_key(batch["item_name"]),
            batch["brand"],
        )

    @staticmethod
    def expiry_order(batch):
        return (batch["expiry_date"] or "9999-12-31", batch["procurement_date"], batch["number"])

    def options(self, principal, row):
        if not row.get("medicine_id"):
            return []
        query = {
            **self.service.dispensing.query(principal),
            "medicine_id": ObjectId(row["medicine_id"]),
            "units": {"$gt": 0},
            "is_expired": False,
            "$or": [{"expiry_date": None}, {"expiry_date": {"$gte": clinical_today().isoformat()}}],
        }
        groups = {}
        batches = list(
            self.db.stock_batches.find(query).sort([("procurement_date", 1), ("number", 1)]).limit(1001)
        )
        if len(batches) > 1000:
            raise HTTPException(
                422, "More than1000 available batches need review before previewing this medicine"
            )
        for batch in sorted(batches, key=self.expiry_order):
            if medicine_key(batch["item_name"]) != medicine_key(row["medicine_name"]):
                continue
            if row.get("brand") and batch["brand"] != row["brand"]:
                continue
            key = self.batch_key(batch)
            if key not in groups:
                groups[key] = {
                    "id": hashlib.sha256(json.dumps([str(value) for value in key]).encode()).hexdigest(),
                    "brand": batch["brand"],
                    "per_unit_cost": str(batch["per_unit_cost"].to_decimal()),
                    "expiry_date": batch["expiry_date"],
                    "available_units": 0,
                    "batches": [],
                    "batch_details": [],
                }
            if groups[key]["per_unit_cost"] != str(batch["per_unit_cost"].to_decimal()):
                groups[key]["per_unit_cost"] = None
            groups[key]["available_units"] += batch["units"]
            groups[key]["batches"].append({"batch_id": str(batch["_id"]), "batch_version": batch["version"]})
            groups[key]["batch_details"].append({
                "batch_id": str(batch["_id"]), "number": batch["number"],
                "manufacturer_batch": batch.get("manufacturer_batch", ""), "available_units": batch["units"],
                "expiry_date": batch["expiry_date"], "per_unit_cost": str(batch["per_unit_cost"].to_decimal()),
            })
        return sorted(
            groups.values(),
            key=lambda value: (
                value["expiry_date"] or "9999-12-31",
                value["brand"],
                value["id"],
            ),
        )

    def preview(self, principal, target):
        record = self.get(principal, target)
        state = progress(record)
        for row in state["rows"]:
            row["stock_options"] = self.options(principal, row)
            row["issue"] = (
                "CATALOGUE_LINK_REQUIRED"
                if not row.get("medicine_id")
                else "OUT_OF_STOCK"
                if not row["stock_options"]
                else None
            )
        current_worker = self.db.workers.find_one(
            {**self.service.workers.query(principal), "_id": record["worker_id"]},
            {"number": 1, "name": 1, "employee_id": 1, "version": 1},
        )
        worker = (
            {
                "id": str(current_worker["_id"]),
                **{key: current_worker[key] for key in ["number", "name", "employee_id"]},
            }
            if current_worker
            else {key: record["worker"][key] for key in ["id", "number", "name", "employee_id"]}
        )
        return {
            "id": str(record["_id"]),
            "number": record["number"],
            "version": record["version"],
            "worker": worker,
            "worker_available": bool(current_worker),
            "worker_version": current_worker["version"] if current_worker else None,
            "complaint": record["clinical"]["presenting_complaint"],
            "encounter_date": record["encounter_date"],
            **state,
        }

    def search(self, principal, data):
        query = {
            **self.service.dispensing.query(principal),
            "status": "Finished",
            "prescriptions.0": {"$exists": True},
            "data_context": {"$ne": "classroom"},
            "dispensing_status": {"$in": ["PENDING", "PARTIAL", None]},
        }
        if data.complaint.strip():
            query["clinical.presenting_complaint"] = {
                "$regex": re.escape(data.complaint.strip()),
                "$options": "i",
            }
        if data.date_from or data.date_to:
            query["encounter_date"] = {}
            if data.date_from:
                query["encounter_date"]["$gte"] = data.date_from.isoformat()
            if data.date_to:
                query["encounter_date"]["$lte"] = data.date_to.isoformat()
        pipeline = [
            {"$match": query},
            {
                "$lookup": {
                    "from": "workers",
                    "let": {"recipient": "$worker_id"},
                    "pipeline": [
                        {
                            "$match": {
                                **self.service.workers.query(principal),
                                "$expr": {"$eq": ["$_id", "$$recipient"]},
                            }
                        },
                        {
                            "$project": {
                                "_id": 0,
                                "id": {"$toString": "$_id"},
                                "number": 1,
                                "name": 1,
                                "employee_id": 1,
                            }
                        },
                    ],
                    "as": "current_worker",
                }
            },
            {"$set": {"worker": {"$ifNull": [{"$arrayElemAt": ["$current_worker", 0]}, "$worker"]}}},
        ]
        if data.search.strip():
            match = {"$regex": re.escape(data.search.strip()), "$options": "i"}
            pipeline.append({"$match": {"$or": [{"worker.name": match}, {"worker.employee_id": match}]}})
        pipeline.append(
            {
                "$facet": {
                    "items": [
                        {"$sort": {"created_at": -1, "_id": -1}},
                        {"$skip": (data.page - 1) * data.page_size},
                        {"$limit": data.page_size},
                    ],
                    "count": [{"$count": "total"}],
                }
            }
        )
        results = next(self.db.opd.aggregate(pipeline))
        found = results["items"]
        return {
            "items": [
                {
                    "id": str(record["_id"]),
                    "number": record["number"],
                    "version": record["version"],
                    "worker": {key: record["worker"][key] for key in ["id", "number", "name", "employee_id"]},
                    "complaint": record["clinical"]["presenting_complaint"],
                    "encounter_date": record["encounter_date"],
                    "status": progress(record)["status"],
                }
                for record in found
            ],
            "total": results["count"][0]["total"] if results["count"] else 0,
            "page": data.page,
            "page_size": data.page_size,
        }

    def set_target(self, principal, target, data, request_id):
        fingerprint = hashlib.sha256((target + ":" + data.model_dump_json()).encode()).hexdigest()

        def action(session):
            org = self.service.organisation_lock(principal, session, ["ADMIN", "DOCTOR", "EMPLOYEE"])
            previous = self.db.prescription_targets.find_one(
                {"organisation_id": org, "request_key": str(data.request_key)}, session=session
            )
            if previous:
                if (
                    previous["payload_fingerprint"] != fingerprint
                    or previous["created_by"] != principal["user"]["_id"]
                ):
                    raise HTTPException(409, "This request already saved a different intended total")
                return previous["result"]
            record = self.get(principal, target, session)
            if record["version"] != data.opd_version:
                raise HTTPException(
                    409, "This prescription changed. Reload its progress before setting a total."
                )
            worker = self.service.workers.get(principal, str(record["worker_id"]), session)
            if worker["version"] != data.worker_version:
                raise HTTPException(409, "The Worker record changed. Reload and check the recipient.")
            record["prescriptions"] = prescription_rows(record)
            row = next((row for row in record["prescriptions"] if row["id"] == data.prescription_id), None)
            if not row:
                raise HTTPException(409, "Select a current prescription line")
            entries = {key: dict(value) for key, value in record.get("fulfilments", {}).items()}
            entry = entries.get(row["id"], {"supplied_units": 0, "prescription": row})
            if target_units(row, entry) is not None:
                raise HTTPException(
                    409, "The intended total is already established. Reload the prescription."
                )
            entry.update(manual_target_units=data.target_units, prescription=row)
            entries[row["id"]] = entry
            record["fulfilments"] = entries
            timestamp = datetime.now(timezone.utc)
            result = {"id": target, "version": data.opd_version + 1, "status": progress(record)["status"]}
            changed = self.db.opd.update_one(
                {"_id": record["_id"], "organisation_id": org, "version": data.opd_version},
                {
                    "$set": {
                        "prescriptions": record["prescriptions"],
                        "fulfilments": entries,
                        "dispensing_status": result["status"],
                        "updated_at": timestamp,
                        "updated_by": principal["user"]["_id"],
                    },
                    "$inc": {"version": 1},
                },
                session=session,
            )
            if changed.modified_count != 1:
                raise HTTPException(409, "Prescription progress changed. Reload before setting a total.")
            self.db.prescription_targets.insert_one(
                persisted(
                    PrescriptionTargetDocument,
                    organisation_id=org,
                    opd_id=record["_id"],
                    prescription_id=row["id"],
                    request_key=str(data.request_key),
                    payload_fingerprint=fingerprint,
                    target_units=data.target_units,
                    result=result,
                    created_at=timestamp,
                    updated_at=timestamp,
                    created_by=principal["user"]["_id"],
                    updated_by=principal["user"]["_id"],
                ),
                session=session,
            )
            self.service.audit(
                session,
                "opd.prescription_target_set",
                principal["user"]["_id"],
                org,
                record["_id"],
                request_id,
                metadata={
                    "prescription_id": row["id"],
                    "target_units": data.target_units,
                    "version": result["version"],
                    "dispensing_status": result["status"],
                },
            )
            return result

        return self.service.transact(action)

    def fill(self, principal, target, data, request_id):
        fingerprint = hashlib.sha256((target + ":" + data.model_dump_json()).encode()).hexdigest()

        def action(session):
            self.service.organisation_lock(principal, session, ["ADMIN", "DOCTOR", "EMPLOYEE"])
            existing = self.db.dispenses.find_one(
                {**self.service.dispensing.query(principal), "request_key": str(data.request_key)},
                session=session,
            )
            if existing:
                if (
                    existing["payload_fingerprint"] != fingerprint
                    or existing["created_by"] != principal["user"]["_id"]
                    or existing["kind"] != "OPD_PRESCRIPTION"
                ):
                    raise HTTPException(
                        409,
                        "This request already saved different dispensing details. Review its saved history.",
                    )
                return dispense_public(existing)
            record = self.get(principal, target, session)
            if record["version"] != data.opd_version:
                raise HTTPException(409, "This prescription changed. Reload its progress before dispensing.")
            worker = self.service.workers.get(principal, str(record["worker_id"]), session)
            if worker["version"] != data.worker_version:
                raise HTTPException(
                    409, "The Worker record changed. Reload and check the recipient before dispensing."
                )
            record["prescriptions"] = prescription_rows(record)
            lines = {row["id"]: row for row in record["prescriptions"]}
            entries = {key: dict(value) for key, value in record.get("fulfilments", {}).items()}
            cached, allocated, allocations = {}, {}, []
            for item in data.items:
                row = lines.get(item.prescription_id)
                if not row or not row.get("medicine_id"):
                    raise HTTPException(409, "Select a current catalogue-linked prescription line")
                entry = dict(entries.get(row["id"], {"supplied_units": 0, "prescription": row}))
                total = target_units(row, entry)
                manual = target_units(row, {}) is None
                if manual and total is None:
                    if item.target_units is None:
                        raise HTTPException(
                            422, "Enter the total intended quantity before the first fill of this line"
                        )
                    total = entry["manual_target_units"] = item.target_units
                elif item.target_units is not None and item.target_units != total:
                    raise HTTPException(
                        409,
                        "The intended total is already established. Reload the prescription before changing quantities.",
                    )
                if item.units > max(0, total - entry["supplied_units"]):
                    raise HTTPException(409, "Requested units exceed the prescription's outstanding quantity")
                choices = []
                for choice in item.batches:
                    batch = cached.get(choice.batch_id)
                    if batch is None:
                        batch = self.service.dispensing.batch(principal, choice.batch_id, session)
                        cached[choice.batch_id] = batch
                    if batch["version"] != choice.batch_version:
                        raise HTTPException(
                            409, "A selected batch changed. Reload available stock before dispensing."
                        )
                    if (
                        batch["units"] <= 0
                        or batch["is_expired"]
                        or (batch["expiry_date"] and batch["expiry_date"] < clinical_today().isoformat())
                    ):
                        raise HTTPException(
                            409,
                            "A selected batch is empty or expired. Reload available stock before dispensing.",
                        )
                    if str(batch["medicine_id"]) != row["medicine_id"] or medicine_key(
                        batch["item_name"]
                    ) != medicine_key(row["medicine_name"]):
                        raise HTTPException(
                            409, "Selected stock does not match the ordered medicine and dose"
                        )
                    if row.get("brand") and batch["brand"] != row["brand"]:
                        raise HTTPException(409, "Selected stock does not match the prescribed brand")
                    choices.append(batch)
                if len({self.batch_key(batch) for batch in choices}) != 1:
                    raise HTTPException(409, "Select one compatible stock option for each prescription line")
                remaining = item.units
                for batch in sorted(choices, key=self.expiry_order):
                    available = batch["units"] - allocated.get(batch["_id"], 0)
                    take = min(remaining, available)
                    if take > 0:
                        allocations.append(
                            {
                                "batch": batch,
                                "units": take,
                                "prescription_id": row["id"],
                                "prescription": row,
                                "target_units": total,
                            }
                        )
                        allocated[batch["_id"]] = allocated.get(batch["_id"], 0) + take
                        remaining -= take
                if remaining:
                    raise HTTPException(
                        409, "Selected batches have insufficient combined stock. Reload available quantities."
                    )
                entry.update(supplied_units=entry["supplied_units"] + item.units, prescription=row)
                entries[row["id"]] = entry
            saved = self.service.dispensing.commit(
                principal,
                worker,
                allocations,
                data.request_key,
                fingerprint,
                request_id,
                session,
                kind="OPD_PRESCRIPTION",
                opd_id=record["_id"],
            )
            record["fulfilments"] = entries
            status = progress(record)["status"]
            changed = self.db.opd.update_one(
                {
                    "_id": record["_id"],
                    **self.service.dispensing.query(principal),
                    "version": data.opd_version,
                },
                {
                    "$set": {
                        "prescriptions": record["prescriptions"],
                        "fulfilments": entries,
                        "dispensing_status": status,
                        "updated_at": datetime.now(timezone.utc),
                        "updated_by": principal["user"]["_id"],
                    },
                    "$inc": {"version": 1},
                },
                session=session,
            )
            if changed.modified_count != 1:
                raise HTTPException(409, "Prescription progress changed. Reload before dispensing.")
            self.service.audit(
                session,
                "opd.prescription_dispensed",
                principal["user"]["_id"],
                record["organisation_id"],
                record["_id"],
                request_id,
                metadata={
                    "version": data.opd_version + 1,
                    "lines": len(data.items),
                    "dispensing_status": status,
                    "dispense_id": saved["id"],
                },
            )
            return saved

        return self.service.transact(
            action,
            duplicate_detail="This dispensing request already exists. Retry it unchanged to reopen its result.",
        )
