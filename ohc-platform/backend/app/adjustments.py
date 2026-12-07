"""Period-end reconciliation records known totals without invented patient activity."""

import hashlib
import re
from datetime import datetime, timezone
from decimal import Decimal

from bson import ObjectId
from bson.decimal128 import Decimal128
from fastapi import HTTPException
from pymongo.read_concern import ReadConcern

from .adjustment_documents import StockAdjustmentDocument
from .documents import DispenseDocument, persisted
from .inventory import money, public_batch
from .worker_schemas import clinical_today


def public(record):
    return {
        "id": str(record["_id"]),
        "number": record["number"],
        "from_date": record["from_date"],
        "to_date": record["to_date"],
        "policy": record["policy"],
        "handler": record["handler"],
        "dispense_id": str(record["dispense_id"]) if record["dispense_id"] else None,
        "recorded_at": record["created_at"].isoformat(timespec="milliseconds"),
        "items": [
            {
                **row,
                "batch_id": str(row["batch_id"]),
                "medicine_id": str(row["medicine_id"]),
                "per_unit_cost": str(row["per_unit_cost"].to_decimal()),
            }
            for row in record["items"]
        ],
    }


class Adjustments:
    def __init__(self, service):
        self.service, self.db = service, service.db

    def stock(self, principal, page, page_size, search):
        query = self.service.inventory.query(principal)
        if search.strip():
            match = {"$regex": re.escape(search.strip()), "$options": "i"}
            query["$or"] = [{key: match} for key in ["item_name", "brand", "vendor"]]

        def action(session):
            rows = (
                self.db.stock_batches.find(query, session=session)
                .sort([("item_name", 1), ("expiry_date", 1), ("_id", 1)])
                .skip((page - 1) * page_size)
                .limit(page_size)
            )
            return {
                "items": [public_batch(row) for row in rows],
                "total": self.db.stock_batches.count_documents(query, session=session),
                "page": page,
                "page_size": page_size,
            }

        return self.service.transact(action, read_concern=ReadConcern("snapshot"))

    def historical_capacity(self, batch, end, session):
        """Use end-of-day totals, then every later day, including transfers/returns."""
        rows = list(
            self.db.stock_movements.aggregate(
                [
                    {
                        "$match": {
                            "organisation_id": batch["organisation_id"],
                            "batch_id": batch["_id"],
                            "location_kind": "central",
                        }
                    },
                    {"$group": {"_id": "$effective_date", "quantity": {"$sum": "$quantity"}}},
                    {"$sort": {"_id": 1}},
                    {"$limit": 10001},
                ],
                session=session,
            )
        )
        if len(rows) > 10000:
            raise HTTPException(
                422, "This batch exceeds the reconciliation ledger limit. Ask an administrator to review it."
            )
        balance, minimum = 0, None
        for row in rows:
            day = row["_id"]
            if day > end and minimum is None:
                minimum = balance
            balance += row["quantity"]
            if balance < 0:
                raise HTTPException(
                    409, "This batch has an inconsistent historical ledger. Review it before reconciliation."
                )
            if day >= end:
                minimum = balance if minimum is None else min(minimum, balance)
        if balance != batch["units"]:
            raise HTTPException(
                409, "This batch balance differs from its ledger. Review it before reconciliation."
            )
        return balance if minimum is None else minimum

    def get(self, principal, target):
        if not ObjectId.is_valid(target):
            raise HTTPException(404, "Stock adjustment not found")
        row = self.db.stock_adjustments.find_one(
            {**self.service.inventory.query(principal), "_id": ObjectId(target)}
        )
        if not row:
            raise HTTPException(404, "Stock adjustment not found")
        return public(row)

    def create(self, principal, data, request_id, *, session=None):
        fingerprint = hashlib.sha256(data.model_dump_json().encode()).hexdigest()

        def action(session):
            org = self.service.organisation_lock(principal, session, ["ADMIN", "DOCTOR", "EMPLOYEE"])
            previous = self.db.stock_adjustments.find_one(
                {"organisation_id": org, "request_key": str(data.request_key)}, session=session
            )
            if previous:
                if (
                    previous["payload_fingerprint"] != fingerprint
                    or previous["created_by"] != principal["user"]["_id"]
                ):
                    raise HTTPException(
                        409,
                        "This request already saved different reconciliation details. Review the saved adjustment.",
                    )
                return public(previous)
            # Replay remains valid on later dates; only new writes validate today's boundary.
            if data.to_date > clinical_today():
                raise HTTPException(422, "The reconciliation period cannot end in the future")
            timestamp, actor = datetime.now(timezone.utc), principal["user"]["_id"]
            start, end = data.from_date.isoformat(), data.to_date.isoformat()
            handler = {
                "id": str(actor),
                "name": principal["user"]["name"],
                "username": principal["user"]["username"],
                "role": principal["membership"]["role"],
            }
            adjustment_id, dispense_id = ObjectId(), ObjectId()
            rows, consumed, total = [], [], Decimal(0)
            for line in data.items:
                batch = self.service.dispensing.batch(principal, line.batch_id, session)
                if batch["version"] != line.batch_version:
                    raise HTTPException(
                        409, f"Batch {batch['number']} changed. Reload stock and recount before reconciling."
                    )
                if end < batch["procurement_date"]:
                    raise HTTPException(422, f"The period ends before batch {batch['number']} was received.")
                reduction = batch["units"] - line.remaining_units
                if reduction < 0:
                    raise HTTPException(
                        422, f"Physical balance cannot exceed current balance for batch {batch['number']}."
                    )
                if (
                    reduction
                    and line.classification == "Consumed"
                    and (batch["is_expired"] or (batch["expiry_date"] and end > batch["expiry_date"]))
                ):
                    raise HTTPException(
                        422,
                        f"Consumed adjustment cannot be recorded after expiry for batch {batch['number']}. Use recorded expiry cleanup or classify an actual loss.",
                    )
                if reduction > self.historical_capacity(batch, end, session):
                    raise HTTPException(
                        409,
                        f"Batch {batch['number']} did not hold enough stock on or after the period end. Review the dates and transfers before reconciling.",
                    )
                rows.append(
                    {
                        "batch_id": batch["_id"],
                        "medicine_id": batch["medicine_id"],
                        "batch_version": batch["version"],
                        "classification": line.classification,
                        "previous_units": batch["units"],
                        "remaining_units": line.remaining_units,
                        "reduction": reduction,
                        "per_unit_cost": batch["per_unit_cost"],
                        "stock": {
                            key: batch[key]
                            for key in [
                                "number",
                                "item_name",
                                "brand",
                                "vendor",
                                "expiry_date",
                                "procurement_date",
                            ]
                        },
                    }
                )
                changed = self.db.stock_batches.update_one(
                    {
                        "_id": batch["_id"],
                        "organisation_id": org,
                        "version": line.batch_version,
                        "units": batch["units"],
                    },
                    {
                        "$set": {"units": line.remaining_units, "updated_at": timestamp, "updated_by": actor},
                        "$inc": {"version": 1},
                    },
                    session=session,
                )
                if changed.modified_count != 1:
                    raise HTTPException(409, "Stock changed. Reload and recount before reconciling.")
                if reduction:
                    is_consumed = line.classification == "Consumed"
                    self.service.inventory.move(
                        principal,
                        batch,
                        "CONSUMED_ADJUSTMENT" if is_consumed else "LOSS",
                        -reduction,
                        end,
                        dispense_id if is_consumed else adjustment_id,
                        session,
                    )
                    if is_consumed:
                        amount = money(batch["per_unit_cost"].to_decimal() * reduction)
                        total += amount
                        consumed.append(
                            {
                                "batch_id": batch["_id"],
                                "batch_number": batch["number"],
                                "medicine_id": batch["medicine_id"],
                                **{
                                    key: batch[key]
                                    for key in [
                                        "item_name",
                                        "brand",
                                        "vendor",
                                        "expiry_date",
                                        "per_unit_cost",
                                    ]
                                },
                                "units": reduction,
                                "amount": Decimal128(amount),
                            }
                        )
            if consumed:
                self.db.dispenses.insert_one(
                    persisted(
                        DispenseDocument,
                        _id=dispense_id,
                        organisation_id=org,
                        number=self.service.inventory.number("dispense", org, actor, session),
                        request_key=str(data.request_key),
                        payload_fingerprint=fingerprint,
                        kind="ADJUSTMENT",
                        adjustment_id=adjustment_id,
                        adjustment_period={"from_date": start, "to_date": end, "policy": "PERIOD_END"},
                        handler=handler,
                        dispensing_date=end,
                        total_cost=Decimal128(money(total)),
                        items=consumed,
                        created_at=timestamp,
                        updated_at=timestamp,
                        created_by=actor,
                        updated_by=actor,
                    ),
                    session=session,
                )
            record = persisted(
                StockAdjustmentDocument,
                _id=adjustment_id,
                organisation_id=org,
                number=self.service.inventory.number("stock_adjustment", org, actor, session),
                request_key=str(data.request_key),
                payload_fingerprint=fingerprint,
                from_date=start,
                to_date=end,
                handler=handler,
                dispense_id=dispense_id if consumed else None,
                items=rows,
                created_at=timestamp,
                updated_at=timestamp,
                created_by=actor,
                updated_by=actor,
            )
            self.db.stock_adjustments.insert_one(record, session=session)
            self.service.audit(
                session,
                "stock_adjustment.created",
                actor,
                org,
                adjustment_id,
                request_id,
                metadata={
                    "number": record["number"],
                    "from_date": start,
                    "to_date": end,
                    "policy": "PERIOD_END",
                    "counted_batches": len(rows),
                    "consumed_units": sum(row["units"] for row in consumed),
                    "lost_units": sum(row["reduction"] for row in rows if row["classification"] == "Lost"),
                },
            )
            return public(record)

        if session is not None:
            return action(session)
        return self.service.transact(
            action,
            duplicate_detail="This reconciliation request was already recorded. Retry the unchanged request to recover it.",
        )
