"""Atomic supply issues and checked returns against existing received batches."""

from datetime import datetime, timezone
from decimal import Decimal

from bson import ObjectId
from bson.decimal128 import Decimal128
from fastapi import HTTPException

from .documents import persisted
from .inventory import money
from .pharmacy import fingerprint
from .pharmacy_stock import public
from .supply_schemas import SupplyIssueDocument, SupplyMovementDocument, SupplyReturnDocument
from .worker_schemas import clinical_today


class SupplyTracking:
    def __init__(self, service):
        self.s, self.db = service, service.db

    @staticmethod
    def query(principal):
        return {"organisation_id": principal["membership"]["organisation_id"]}

    @staticmethod
    def meta(principal):
        now = datetime.now(timezone.utc)
        actor = principal["user"]["_id"]
        return {"created_at": now, "updated_at": now, "created_by": actor, "updated_by": actor}

    @staticmethod
    def handler(principal):
        user = principal["user"]
        return {
            "id": str(user["_id"]),
            "name": user["name"],
            "username": user["username"],
            "role": principal["membership"]["role"],
        }

    def master(self, principal, target, session=None):
        if not ObjectId.is_valid(target):
            raise HTTPException(404, "Supply item not found")
        row = self.db.pharmacy_supplies.find_one(
            {**self.query(principal), "_id": ObjectId(target), "kind": {"$in": ["consumable", "device"]}},
            session=session,
        )
        if not row:
            raise HTTPException(404, "Supply item not found")
        return row

    def record(self, principal, target, session=None):
        if not ObjectId.is_valid(target):
            raise HTTPException(404, "Supply issue not found")
        row = self.db.supply_issues.find_one(
            {**self.query(principal), "_id": ObjectId(target)}, session=session
        )
        if not row:
            raise HTTPException(404, "Supply issue not found")
        return row

    @staticmethod
    def usable(batch):
        return bool(
            batch and (not batch.get("expiry_date") or batch["expiry_date"] >= clinical_today().isoformat())
        )

    @staticmethod
    def stock_value(batch, units):
        return money(batch["unit_cost"].to_decimal() * units)

    def returned(self, principal, issue_id, session=None):
        rows = self.db.supply_returns.aggregate(
            [
                {"$match": {**self.query(principal), "issue_id": issue_id}},
                {"$unwind": "$items"},
                {"$group": {"_id": "$items.allocation_index", "units": {"$sum": "$items.units"}}},
            ],
            session=session,
        )
        return {row["_id"]: row["units"] for row in rows}

    def issue_public(self, principal, record, session=None):
        result = public(record)
        totals = self.returned(principal, record["_id"], session)
        result["code"] = f"ISS-{record['number']:05d}"
        result["returned_units"] = sum(totals.values())
        result["net_units"] = record["units"] - result["returned_units"]
        result["items"] = [
            {**line, "returned_units": totals.get(i, 0), "net_units": line["units"] - totals.get(i, 0)}
            for i, line in enumerate(result["items"])
        ]
        return result

    def prepare(self, principal, data, session=None):
        master = self.master(principal, data.supply_id, session)
        org = self.db.organisations.find_one({"_id": master["organisation_id"]}, {"name": 1}, session=session)
        destination = data.destination or org["name"]
        query = {**self.query(principal), "supply_id": master["_id"]}
        query.update(remaining={"$gt": 0})
        query["$or"] = [{"expiry_date": None}, {"expiry_date": {"$gte": clinical_today().isoformat()}}]
        batches = self.db.pharmacy_supply_stock.aggregate([
            {"$match": query},
            {"$addFields": {"_expiry_order": {"$ifNull": ["$expiry_date", "9999-12-31"]}}},
            {"$sort": {"_expiry_order": 1, "created_at": 1, "_id": 1}},
            {"$limit": 1001},
        ], session=session)
        left = data.units
        lines = []
        for batch in batches:
            if not left:
                break
            if batch["unit"] != master["unit"] or batch["kind"] != master["kind"]:
                raise HTTPException(
                    409,
                    "The received unit differs from the catalogue. Review the existing stock details before issuing.",
                )
            if len(lines) >= 1000:
                raise HTTPException(422, "Issue this quantity in smaller portions; it spans more than 1,000 batches.")
            take = min(left, batch["remaining"])
            amount = self.stock_value(batch, batch["remaining"]) - self.stock_value(
                batch, batch["remaining"] - take
            )
            lines.append(
                {
                    "batch_id": batch["_id"],
                    "batch_version": batch["version"],
                    "item_name": batch["name"],
                    "brand": batch["brand"],
                    "manufacturer_batch": batch["manufacturer_batch"],
                    "expiry_date": batch.get("expiry_date"),
                    "units": take,
                    "unit_cost": batch["unit_cost"],
                    "amount": Decimal128(amount),
                    "remaining_before": batch["remaining"],
                }
            )
            left -= take
        if left:
            raise HTTPException(
                409, "Not enough usable stock. Expired batches are excluded; reload the current balance."
            )
        prepared = {
            "supply_id": master["_id"],
            "kind": master["kind"],
            "item_name": master["name"],
            "unit": master["unit"],
            "units": data.units,
            "destination": destination,
            "items": lines,
            "total_cost": Decimal128(sum((x["amount"].to_decimal() for x in lines), Decimal(0))),
        }
        return prepared

    def preview(self, principal, data):
        row = self.prepare(principal, data)
        return {**public(row), "preview_token": fingerprint(public(row))}

    def existing(self, collection, principal, data, digest, session):
        record = collection.find_one(
            {**self.query(principal), "request_key": str(data.request_key)}, session=session
        )
        if record and (record["fingerprint"] != digest or record["created_by"] != principal["user"]["_id"]):
            raise HTTPException(
                409,
                "This request already saved different details. Review the recorded movement before entering another.",
            )
        return record

    def change_batch(self, principal, batch, units, session):
        after = batch["remaining"] + units
        if after < 0 or after > batch["quantity"]:
            raise HTTPException(409, "The batch balance changed. Reload the current stock details.")
        timestamp = datetime.now(timezone.utc)
        changed = self.db.pharmacy_supply_stock.update_one(
            {
                **self.query(principal),
                "_id": batch["_id"],
                "version": batch["version"],
                "remaining": batch["remaining"],
            },
            {
                "$inc": {"remaining": units, "version": 1},
                "$set": {"updated_at": timestamp, "updated_by": principal["user"]["_id"]},
            },
            session=session,
        )
        if changed.modified_count != 1:
            raise HTTPException(409, "Stock changed. Reload the current balance before saving.")
        return after

    def move(self, principal, issue, batch, reference, kind, units, amount, after, session):
        self.db.supply_movements.insert_one(
            persisted(
                SupplyMovementDocument,
                **self.meta(principal),
                **self.query(principal),
                supply_id=issue["supply_id"],
                batch_id=batch["_id"],
                issue_id=issue["_id"],
                reference_id=reference,
                kind=kind,
                quantity=units,
                amount=Decimal128(amount),
                balance_after=after,
                effective_date=clinical_today().isoformat(),
            ),
            session=session,
        )

    def issue(self, principal, data, request_id):
        digest = fingerprint(data.model_dump(mode="json", exclude={"request_key", "preview_token"}))

        def action(session):
            org = self.s.organisation_lock(principal, session, ["ADMIN", "DOCTOR", "EMPLOYEE"])
            previous = self.existing(self.db.supply_issues, principal, data, digest, session)
            if previous:
                return self.issue_public(principal, previous, session)
            prepared = self.prepare(principal, data, session)
            if data.preview_token != fingerprint(public(prepared)):
                raise HTTPException(
                    409, "Stock details changed. Review the current allocation before saving."
                )
            record = persisted(
                SupplyIssueDocument,
                **self.meta(principal),
                organisation_id=org,
                number=self.s.inventory.number("supply_issue", org, principal["user"]["_id"], session),
                request_key=str(data.request_key),
                fingerprint=digest,
                issue_date=clinical_today().isoformat(),
                handler=self.handler(principal),
                **prepared,
            )
            self.db.supply_issues.insert_one(record, session=session)
            for line in prepared["items"]:
                batch = self.db.pharmacy_supply_stock.find_one(
                    {**self.query(principal), "_id": line["batch_id"]}, session=session
                )
                if not batch or batch["version"] != line["batch_version"] or not self.usable(batch):
                    raise HTTPException(409, "The received batch changed. Review the stock allocation again.")
                after = self.change_batch(principal, batch, -line["units"], session)
                self.move(
                    principal,
                    record,
                    batch,
                    record["_id"],
                    "SUPPLY_ISSUE",
                    -line["units"],
                    -line["amount"].to_decimal(),
                    after,
                    session,
                )
            self.s.audit(
                session,
                "supply.issued",
                principal["user"]["_id"],
                org,
                record["_id"],
                request_id,
                metadata={
                    "number": record["number"],
                    "kind": record["kind"],
                    "units": record["units"],
                    "supply_id": str(record["supply_id"]),
                    "batch_count": len(record["items"]),
                },
            )
            return self.issue_public(principal, record, session)

        return self.s.transact(
            action, duplicate_detail="This supply issue was already saved. Open its recorded history."
        )

    def return_preview(self, principal, target):
        record = self.record(principal, target)
        totals = self.returned(principal, record["_id"])
        rows = []
        for index, line in enumerate(record["items"]):
            batch = self.db.pharmacy_supply_stock.find_one({**self.query(principal), "_id": line["batch_id"]})
            eligible = bool(self.usable(batch) and batch["unit"] == record["unit"] and batch["brand"] == line["brand"])
            returned = totals.get(index, 0)
            rows.append(
                {
                    "allocation_index": index,
                    "item_name": line["item_name"],
                    "brand": line["brand"],
                    "batch_number": line["manufacturer_batch"] or "Original batch",
                    "manufacturer_batch": line["manufacturer_batch"],
                    "expiry_date": line["expiry_date"],
                    "dispensed_units": line["units"],
                    "returned_units": returned,
                    "net_units": line["units"] - returned,
                    "returnable_units": line["units"] - returned if eligible else 0,
                    "eligible": eligible,
                    "batch_version": batch["version"] if batch else None,
                }
            )
        returns = list(
            self.db.supply_returns.find({**self.query(principal), "issue_id": record["_id"]})
            .sort([("created_at", -1), ("_id", -1)])
            .limit(50)
        )
        return {
            "number": record["number"],
            "item_name": record["item_name"],
            "destination": record["destination"],
            "unit": record["unit"],
            "rows": rows,
            "returns": [public(r) for r in returns],
            "return_count": self.db.supply_returns.count_documents(
                {**self.query(principal), "issue_id": record["_id"]}
            ),
        }

    def accept_return(self, principal, target, data, request_id):
        digest = fingerprint(
            {"issue_id": target, "data": data.model_dump(mode="json", exclude={"request_key"})}
        )

        def action(session):
            org = self.s.organisation_lock(principal, session, ["ADMIN", "DOCTOR", "EMPLOYEE"])
            previous = self.existing(self.db.supply_returns, principal, data, digest, session)
            if previous:
                return public(previous)
            issue = self.record(principal, target, session)
            totals = self.returned(principal, issue["_id"], session)
            lines = []
            changes = []
            for incoming in data.items:
                index = incoming.allocation_index
                if index >= len(issue["items"]):
                    raise HTTPException(409, "Select an original issued batch")
                original = issue["items"][index]
                if incoming.units > original["units"] - totals.get(index, 0):
                    raise HTTPException(
                        409, "Return quantity exceeds the issued quantity still eligible to return"
                    )
                batch = self.db.pharmacy_supply_stock.find_one(
                    {**self.query(principal), "_id": original["batch_id"], "supply_id": issue["supply_id"]},
                    session=session,
                )
                if not self.usable(batch):
                    raise HTTPException(
                        409, "The original batch is expired or unavailable. Do not return it to usable stock."
                    )
                if batch["version"] != incoming.batch_version:
                    raise HTTPException(
                        409, "The original batch changed. Reload return details; your quantities are kept."
                    )
                if batch["unit"] != issue["unit"] or batch["brand"] != original["brand"]:
                    raise HTTPException(
                        409, "The original batch details changed. Review its stock history before returning."
                    )
                amount = self.stock_value(batch, batch["remaining"] + incoming.units) - self.stock_value(
                    batch, batch["remaining"]
                )
                lines.append(
                    {
                        "allocation_index": index,
                        "batch_id": batch["_id"],
                        "units": incoming.units,
                        "amount": Decimal128(amount),
                    }
                )
                changes.append((batch, incoming.units, amount))
            record = persisted(
                SupplyReturnDocument,
                **self.meta(principal),
                organisation_id=org,
                issue_id=issue["_id"],
                supply_id=issue["supply_id"],
                number=self.s.inventory.number("supply_return", org, principal["user"]["_id"], session),
                request_key=str(data.request_key),
                fingerprint=digest,
                reason=data.reason,
                handler=self.handler(principal),
                items=lines,
                total_cost=Decimal128(sum((line["amount"].to_decimal() for line in lines), Decimal(0))),
                return_date=clinical_today().isoformat(),
            )
            self.db.supply_returns.insert_one(record, session=session)
            for batch, units, amount in changes:
                after = self.change_batch(principal, batch, units, session)
                self.move(
                    principal, issue, batch, record["_id"], "SUPPLY_RETURN", units, amount, after, session
                )
            self.s.audit(
                session,
                "supply.returned",
                principal["user"]["_id"],
                org,
                record["_id"],
                request_id,
                metadata={
                    "number": record["number"],
                    "issue_id": str(issue["_id"]),
                    "units": sum(line["units"] for line in lines),
                    "supply_id": str(issue["supply_id"]),
                },
            )
            return public(record)

        return self.s.transact(
            action, duplicate_detail="This supply return was already saved. Review its return history."
        )

    def history(self, principal, supply_id, page=1):
        query = {**self.query(principal), "supply_id": ObjectId(supply_id)}
        records = (
            self.db.supply_issues.find(query)
            .sort([("created_at", -1), ("_id", -1)])
            .skip((page - 1) * 20)
            .limit(20)
        )
        return {
            "items": [self.issue_public(principal, r) for r in records],
            "total": self.db.supply_issues.count_documents(query),
        }
