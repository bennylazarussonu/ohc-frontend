"""Atomic batch deductions with immutable recipient, medicine and handler history."""

import hashlib
import re
from datetime import datetime, timezone
from decimal import Decimal

from bson import ObjectId
from bson.decimal128 import Decimal128
from fastapi import HTTPException

from .dispense_returns import PrescriptionReturns
from .documents import DispenseDocument, persisted
from .inventory import money, public_batch
from .worker_schemas import clinical_today


def public(record):
    return {
        "id": str(record["_id"]),
        "number": record["number"],
        "kind": record["kind"],
        "opd_id": str(record["opd_id"]) if record["opd_id"] else None,
        "worker": {**record["worker"], "id": str(record["worker_id"])} if record["worker_id"] else None,
        "adjustment_id": str(record["adjustment_id"]) if record.get("adjustment_id") else None,
        "adjustment_period": record.get("adjustment_period"),
        "handler": record["handler"],
        "dispensing_date": record["dispensing_date"],
        "created_at": record["created_at"].isoformat(timespec="milliseconds"),
        "currency": record["currency"],
        "total_cost": str(record["total_cost"].to_decimal()),
        "items": [
            {
                **row,
                "batch_id": str(row["batch_id"]),
                "medicine_id": str(row["medicine_id"]),
                "per_unit_cost": str(row["per_unit_cost"].to_decimal()),
                "amount": str(row["amount"].to_decimal()),
            }
            for row in record["items"]
        ],
    }


class Dispensing:
    def __init__(self, service):
        self.service, self.db = service, service.db

    @staticmethod
    def query(principal):
        return {"organisation_id": principal["membership"]["organisation_id"]}

    def batch(self, principal, target, session=None):
        if not ObjectId.is_valid(target):
            raise HTTPException(404, "Stock batch not found")
        row = self.db.stock_batches.find_one(
            {**self.query(principal), "_id": ObjectId(target)}, session=session
        )
        if not row:
            raise HTTPException(404, "Stock batch not found")
        return row

    def stock(self, principal, page, page_size, search):
        query = {
            **self.query(principal),
            "units": {"$gt": 0},
            "is_expired": False,
            "$and": [
                {"$or": [{"expiry_date": None}, {"expiry_date": {"$gte": clinical_today().isoformat()}}]}
            ],
        }
        if search.strip():
            match = {"$regex": re.escape(search.strip()), "$options": "i"}
            query["$or"] = [{key: match} for key in ["item_name", "brand", "vendor"]]
        rows = (
            self.db.stock_batches.find(query)
            .sort([("item_name", 1), ("expiry_date", 1), ("procurement_date", 1), ("_id", 1)])
            .skip((page - 1) * page_size)
            .limit(page_size)
        )
        return {
            "items": [public_batch(row) for row in rows],
            "total": self.db.stock_batches.count_documents(query),
            "page": page,
            "page_size": page_size,
        }

    def commit(
        self,
        principal,
        worker,
        allocations,
        request_key,
        fingerprint,
        request_id,
        session,
        *,
        kind="REGULAR",
        opd_id=None,
    ):
        """Persist one supply event, combining deductions when clinical lines share a batch."""
        org, actor = principal["membership"]["organisation_id"], principal["user"]["_id"]
        timestamp, today = datetime.now(timezone.utc), clinical_today().isoformat()
        totals, batches, rows = {}, {}, []
        total_cost = Decimal(0)
        for allocation in allocations:
            batch, units = allocation["batch"], allocation["units"]
            if batch["organisation_id"] != org:
                raise HTTPException(404, "Stock batch not found")
            if batch["is_expired"] or (batch["expiry_date"] and batch["expiry_date"] < today):
                raise HTTPException(409, f"Batch {batch['number']} has expired and cannot be dispensed.")
            key = batch["_id"]
            totals[key] = totals.get(key, 0) + units
            batches[key] = batch
            if totals[key] > batch["units"]:
                raise HTTPException(
                    409,
                    f"Insufficient stock in batch {batch['number']}. Refresh stock and compare the requested quantity.",
                )
            amount = money(batch["per_unit_cost"].to_decimal() * units)
            total_cost += amount
            rows.append(
                {
                    "batch_id": key,
                    "batch_number": batch["number"],
                    "medicine_id": batch["medicine_id"],
                    **{
                        key: batch[key]
                        for key in ["item_name", "brand", "vendor", "expiry_date", "per_unit_cost"]
                    },
                    "units": units,
                    "amount": Decimal128(amount),
                    **{
                        key: allocation[key]
                        for key in ["prescription_id", "prescription", "target_units"]
                        if key in allocation
                    },
                }
            )
        for key, units in totals.items():
            batch = batches[key]
            changed = self.db.stock_batches.update_one(
                {"organisation_id": org, "_id": key, "version": batch["version"], "units": {"$gte": units}},
                {
                    "$inc": {"units": -units, "version": 1},
                    "$set": {"updated_at": timestamp, "updated_by": actor},
                },
                session=session,
            )
            if changed.modified_count != 1:
                raise HTTPException(409, "Stock changed. Refresh its available quantity before dispensing.")
        record = persisted(
            DispenseDocument,
            organisation_id=org,
            number=self.service.inventory.number("dispense", org, actor, session),
            request_key=str(request_key),
            payload_fingerprint=fingerprint,
            kind=kind,
            opd_id=opd_id,
            worker_id=worker["_id"],
            worker={key: worker[key] for key in ["number", "name", "employee_id"]},
            handler={
                "id": str(actor),
                "name": principal["user"]["name"],
                "username": principal["user"]["username"],
                "role": principal["membership"]["role"],
            },
            dispensing_date=today,
            total_cost=Decimal128(money(total_cost)),
            items=rows,
            created_at=timestamp,
            updated_at=timestamp,
            created_by=actor,
            updated_by=actor,
        )
        self.db.dispenses.insert_one(record, session=session)
        for key, units in totals.items():
            self.service.inventory.move(
                principal, batches[key], "DISPENSE", -units, today, record["_id"], session
            )
        self.service.audit(
            session,
            "dispense.created",
            actor,
            org,
            record["_id"],
            request_id,
            metadata={
                "number": record["number"],
                "kind": kind,
                "batches": len(totals),
                "units": sum(totals.values()),
            },
        )
        return public(record)

    def create(self, principal, data, request_id):
        fingerprint = hashlib.sha256(data.model_dump_json().encode()).hexdigest()

        def action(session):
            self.service.organisation_lock(principal, session, ["ADMIN", "DOCTOR", "EMPLOYEE"])
            existing = self.db.dispenses.find_one(
                {**self.query(principal), "request_key": str(data.request_key)}, session=session
            )
            if existing:
                if (
                    existing["payload_fingerprint"] != fingerprint
                    or existing["created_by"] != principal["user"]["_id"]
                    or existing["kind"] != "REGULAR"
                ):
                    raise HTTPException(
                        409,
                        "This request already saved different dispensing details. Review the saved entry before dispensing again.",
                    )
                return public(existing)
            worker = self.service.workers.get(principal, data.worker_id, session)
            if worker["version"] != data.worker_version:
                raise HTTPException(
                    409, "Worker details changed. Reload the selected worker before dispensing."
                )
            allocations = []
            for item in data.items:
                batch = self.batch(principal, item.batch_id, session)
                if batch["version"] != item.batch_version:
                    raise HTTPException(
                        409,
                        f"Batch {batch['number']} changed. Refresh its available quantity before dispensing.",
                    )
                allocations.append({"batch": batch, "units": item.units})
            return self.commit(
                principal, worker, allocations, data.request_key, fingerprint, request_id, session
            )

        return self.service.transact(
            action,
            duplicate_detail="This dispensing request was already saved. Retry the unchanged request to open it.",
        )

    def get(self, principal, target):
        if not ObjectId.is_valid(target):
            raise HTTPException(404, "Dispensing entry not found")
        record = self.db.dispenses.find_one({**self.query(principal), "_id": ObjectId(target)})
        if not record:
            raise HTTPException(404, "Dispensing entry not found")
        return public(record)

    def history(self, principal, data):
        query = self.query(principal)
        if data.date_from or data.date_to:
            query["dispensing_date"] = {}
            if data.date_from:
                query["dispensing_date"]["$gte"] = data.date_from.isoformat()
            if data.date_to:
                query["dispensing_date"]["$lte"] = data.date_to.isoformat()
        if data.search.strip():
            match = {"$regex": re.escape(data.search.strip()), "$options": "i"}
            query["$or"] = [
                {key: match}
                for key in [
                    "worker.name",
                    "worker.employee_id",
                    "items.item_name",
                    "items.brand",
                    "handler.name",
                    "handler.username",
                ]
            ]
        rows = (
            self.db.dispenses.find(query)
            .sort([("created_at", -1), ("_id", -1)])
            .skip((data.page - 1) * data.page_size)
            .limit(data.page_size)
        )
        return {
            "items": PrescriptionReturns(self.service).decorate(principal, [public(row) for row in rows]),
            "total": self.db.dispenses.count_documents(query),
            "page": data.page,
            "page_size": data.page_size,
        }
