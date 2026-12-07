"""Accepted unused returns restore original batches without reopening prescriptions."""

import hashlib
from datetime import datetime, timezone
from decimal import Decimal

from bson import ObjectId
from bson.decimal128 import Decimal128
from fastapi import HTTPException

from .documents import DispenseReturnDocument, persisted
from .inventory import money
from .worker_schemas import clinical_today


def public(record):
    return {"id": str(record["_id"]), "number": record["number"], "dispense_id": str(record["dispense_id"]),
            "opd_id": str(record["opd_id"]), "created_at": record["created_at"].isoformat(timespec="milliseconds"),
            "return_date": record["return_date"], "reason": record["reason"], "handler": record["handler"],
            "total_cost": str(record["total_cost"].to_decimal()), "currency": record["currency"],
            "items": [{**item, "batch_id": str(item["batch_id"]), "medicine_id": str(item["medicine_id"]),
                       "per_unit_cost": str(item["per_unit_cost"].to_decimal()), "amount": str(item["amount"].to_decimal())}
                      for item in record["items"]]}


class PrescriptionReturns:
    def __init__(self, service):
        self.service, self.db = service, service.db

    def record(self, principal, target, session=None):
        if not ObjectId.is_valid(target):
            raise HTTPException(404, "Prescription dispensing entry not found")
        row = self.db.dispenses.find_one({**self.service.dispensing.query(principal), "_id": ObjectId(target)}, session=session)
        if not row or row["kind"] != "OPD_PRESCRIPTION":
            raise HTTPException(404, "Prescription dispensing entry not found")
        return row

    def totals(self, principal, ids, session=None):
        query = {**self.service.dispensing.query(principal), "dispense_id": {"$in": ids}}
        rows = self.db.dispense_returns.aggregate([
            {"$match": query}, {"$unwind": "$items"},
            {"$group": {"_id": {"dispense": "$dispense_id", "allocation": "$items.allocation_index"}, "units": {"$sum": "$items.units"}}},
        ], session=session)
        return {(str(row["_id"]["dispense"]), row["_id"]["allocation"]): row["units"] for row in rows}

    def decorate(self, principal, records):
        totals = self.totals(principal, [ObjectId(row["id"]) for row in records if row["kind"] == "OPD_PRESCRIPTION"])
        for record in records:
            if record["kind"] != "OPD_PRESCRIPTION":
                continue
            record["items"] = [{**item, "returned_units": totals.get((record["id"], index), 0),
                                "net_units": item["units"] - totals.get((record["id"], index), 0)}
                               for index, item in enumerate(record["items"])]
        return records

    def preview(self, principal, target):
        record = self.record(principal, target)
        totals = self.totals(principal, [record["_id"]])
        rows = []
        for index, item in enumerate(record["items"]):
            batch = self.db.stock_batches.find_one({**self.service.dispensing.query(principal), "_id": item["batch_id"]})
            returned = totals.get((str(record["_id"]), index), 0)
            eligible = bool(batch and not batch["is_expired"] and (not batch["expiry_date"] or batch["expiry_date"] >= clinical_today().isoformat()))
            rows.append({"allocation_index": index, "medicine_name": item["item_name"], "brand": item["brand"],
                         "batch_number": item["batch_number"], "manufacturer_batch": batch.get("manufacturer_batch") if batch else None,
                         "expiry_date": item["expiry_date"], "dispensed_units": item["units"], "returned_units": returned,
                         "net_units": item["units"] - returned, "returnable_units": item["units"] - returned if eligible else 0,
                         "eligible": eligible, "batch_version": batch["version"] if batch else None})
        query = {**self.service.dispensing.query(principal), "dispense_id": record["_id"]}
        history = list(self.db.dispense_returns.find(query).sort([("created_at", -1), ("_id", -1)]).limit(50))
        return {"dispense_id": str(record["_id"]), "number": record["number"], "worker": record["worker"],
                "opd_id": str(record["opd_id"]), "rows": rows, "returns": [public(row) for row in history],
                "return_count": self.db.dispense_returns.count_documents(query)}

    def create(self, principal, target, data, request_id):
        digest = hashlib.sha256((target + ":" + data.model_dump_json()).encode()).hexdigest()

        def action(session):
            org = self.service.organisation_lock(principal, session, ["ADMIN", "DOCTOR", "EMPLOYEE"])
            actor = principal["user"]["_id"]
            existing = self.db.dispense_returns.find_one({"organisation_id": org, "request_key": str(data.request_key)}, session=session)
            if existing:
                if existing["payload_fingerprint"] != digest or existing["created_by"] != actor:
                    raise HTTPException(409, "This request already saved different return details. Review the return history.")
                return public(existing)
            record = self.record(principal, target, session)
            totals = self.totals(principal, [record["_id"]], session)
            batches, quantities, lines = {}, {}, []
            for incoming in data.items:
                index = incoming.allocation_index
                if index >= len(record["items"]):
                    raise HTTPException(409, "Select an original dispensing allocation")
                item = record["items"][index]
                returned = totals.get((str(record["_id"]), index), 0)
                if incoming.units > item["units"] - returned:
                    raise HTTPException(409, "Return quantity exceeds the dispensed quantity remaining to be returned")
                batch = batches.get(item["batch_id"])
                if batch is None:
                    batch = self.service.dispensing.batch(principal, str(item["batch_id"]), session)
                    batches[batch["_id"]] = batch
                if batch["version"] != incoming.batch_version:
                    raise HTTPException(409, "The original batch changed. Reload return details before saving.")
                if batch["is_expired"] or (batch["expiry_date"] and batch["expiry_date"] < clinical_today().isoformat()):
                    raise HTTPException(409, "Expired medicines cannot be returned to usable stock")
                if any(batch[key] != item[key] for key in ["medicine_id", "item_name", "brand", "expiry_date", "per_unit_cost"]):
                    raise HTTPException(409, "The original batch no longer matches this dispensing entry")
                cost = item["per_unit_cost"].to_decimal()
                amount = money((returned + incoming.units) * cost) - money(returned * cost)
                lines.append({"allocation_index": index, "batch_id": batch["_id"], "batch_number": item["batch_number"],
                              "medicine_id": item["medicine_id"], "item_name": item["item_name"], "brand": item["brand"],
                              "expiry_date": item["expiry_date"], "prescription_id": item.get("prescription_id"),
                              "units": incoming.units, "per_unit_cost": item["per_unit_cost"], "amount": Decimal128(amount)})
                quantities[batch["_id"]] = quantities.get(batch["_id"], 0) + incoming.units
            now, today = datetime.now(timezone.utc), clinical_today().isoformat()
            for batch_id, units in quantities.items():
                batch = batches[batch_id]
                result = self.db.stock_batches.update_one({"organisation_id": org, "_id": batch_id, "version": batch["version"]},
                    {"$inc": {"units": units, "version": 1}, "$set": {"updated_at": now, "updated_by": actor}}, session=session)
                if result.modified_count != 1:
                    raise HTTPException(409, "The original batch changed. Reload return details before saving.")
            saved = persisted(DispenseReturnDocument, organisation_id=org, dispense_id=record["_id"], opd_id=record["opd_id"],
                number=self.service.inventory.number("dispense_return", org, actor, session), request_key=str(data.request_key),
                payload_fingerprint=digest, reason=data.reason, stock_checked=True,
                handler={"id": str(actor), "name": principal["user"]["name"], "username": principal["user"]["username"], "role": principal["membership"]["role"]},
                return_date=today, total_cost=Decimal128(sum((line["amount"].to_decimal() for line in lines), Decimal(0))),
                items=lines, created_at=now, updated_at=now, created_by=actor, updated_by=actor)
            self.db.dispense_returns.insert_one(saved, session=session)
            for batch_id, units in quantities.items():
                self.service.inventory.move(principal, batches[batch_id], "PRESCRIPTION_RETURN", units, today, saved["_id"], session)
            self.service.audit(session, "dispense.returned", actor, org, saved["_id"], request_id,
                metadata={"number": saved["number"], "dispense_id": str(record["_id"]), "opd_id": str(record["opd_id"]),
                          "units": sum(quantities.values()), "allocations": len(lines)})
            return public(saved)

        return self.service.transact(action, duplicate_detail="This return request already exists. Retry it unchanged.")
