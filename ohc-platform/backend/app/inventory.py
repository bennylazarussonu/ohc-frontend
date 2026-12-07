"""Atomic receipt, raw batches and signed movements underpin all subsequent stock operations."""

import hashlib
import json
import re
from datetime import date, datetime, timedelta, timezone
from decimal import ROUND_HALF_UP, Decimal

from bson import ObjectId
from bson.decimal128 import Decimal128
from fastapi import HTTPException
from pymongo import ReturnDocument

from .documents import ProcurementDocument, StockBatchDocument, StockMovementDocument, persisted
from .expiry_records import save_removal
from .medicine_schemas import medicine_key
from .worker_schemas import clinical_today


def money(value, places=2):
    return Decimal(value).quantize(Decimal(1).scaleb(-places), rounding=ROUND_HALF_UP)


def public_receipt(record):
    return {
        "id": str(record["_id"]),
        "number": record["number"],
        "procured_from": record["procured_from"],
        "procurement_date": record["procurement_date"],
        "currency": record["currency"],
        "total_cost": str(record["total_cost"].to_decimal()),
        "items": record["items"],
        "receipt_type": record.get("receipt_type"),
        "opening_reason": record.get("opening_reason", ""),
        "created_at": record["created_at"].isoformat(timespec="milliseconds"),
    }


def public_batch(batch):
    expired = batch["is_expired"] or bool(
        batch["expiry_date"] and batch["expiry_date"] < clinical_today().isoformat()
    )
    return {
        "id": str(batch["_id"]),
        "number": batch["number"],
        "version": batch["version"],
        "medicine_id": str(batch["medicine_id"]),
        "procurement_id": str(batch["procurement_id"]),
        **{
            key: batch[key]
            for key in [
                "item_name",
                "brand",
                "units",
                "received_units",
                "expiry_date",
                "procurement_date",
                "vendor",
            ]
        },
        "per_unit_cost": str(batch["per_unit_cost"].to_decimal()),
        "is_expired": expired,
        "available_units": 0 if expired else batch["units"],
    }


class Inventory:
    def __init__(self, service):
        self.service, self.db = service, service.db

    @staticmethod
    def query(principal):
        return {"organisation_id": principal["membership"]["organisation_id"]}

    def number(self, name, org, actor, session):
        timestamp = datetime.now(timezone.utc)
        return self.db.counters.find_one_and_update(
            {"_id": f"{name}:{org}"},
            {
                "$inc": {"value": 1},
                "$setOnInsert": {"schema_version": 1, "created_at": timestamp, "created_by": actor},
                "$set": {"updated_at": timestamp, "updated_by": actor},
            },
            upsert=True,
            return_document=ReturnDocument.AFTER,
            session=session,
        )["value"]

    def existing(self, principal, data, session=None):
        # Older receipts did not contain purpose fields. Preserve their exact retry identity.
        legacy = data.receipt_type is None and not data.opening_reason
        fingerprint = hashlib.sha256(data.model_dump_json(
            exclude={"receipt_type", "opening_reason"} if legacy else None
        ).encode()).hexdigest()
        record = self.db.procurements.find_one(
            {**self.query(principal), "request_key": str(data.request_key)}, session=session
        )
        if record and (
            record["payload_fingerprint"] != fingerprint or record["created_by"] != principal["user"]["_id"]
        ):
            raise HTTPException(
                409,
                "This request already saved a different procurement. Review the saved receipt before entering another.",
            )
        return record, fingerprint

    @staticmethod
    def require_opening_stock(principal, data):
        if principal["membership"]["role"] != "ADMIN":
            raise HTTPException(403, "Only an Administrator can record opening stock. Receive purchases through Orders & receipts after approval and invoice verification.")
        if data.receipt_type != "opening_stock":
            raise HTTPException(409, "Receive purchases through Orders & receipts after IOC approval and invoice verification. This worksheet is for opening stock only.")
        if not data.opening_reason.strip():
            raise HTTPException(422, "Enter the reason and reference for this opening-stock balance.")

    def prepare(self, principal, data, session=None):
        rows, masters = [], {}
        total = Decimal(0)
        for item in data.items:
            master = masters.get(item.medicine_id)
            if master is None:
                master = self.service.medicines.get(principal, item.medicine_id, session)
                masters[item.medicine_id] = master
            if master["version"] != item.medicine_version:
                raise HTTPException(
                    409,
                    f"Medicine {master['number']} changed. Reload its catalogue details before receiving.",
                )
            brands = {medicine_key(brand): brand for brand in master["brands"]}
            brand = brands.get(medicine_key(item.brand), item.brand)
            unit = money(item.unit_cost, 4)
            amount = money(item.units * unit)
            exclusive = money(unit / (1 + item.gst_rate / 100), 4)
            total += amount
            rows.append(
                {
                    "medicine_id": item.medicine_id,
                    "medicine_version": item.medicine_version,
                    "medicine_name": master["drug_name_and_dose"],
                    "brand": brand,
                    "units": item.units,
                    "gst_rate": str(item.gst_rate),
                    "per_unit_cost": str(unit),
                    "rate_including_gst": str(unit),
                    "rate_excluding_gst": str(exclusive),
                    "item_total_cost": str(amount),
                    "expiry_date": item.expiry_date.isoformat() if item.expiry_date else None,
                }
            )
        return rows, masters, money(total)

    def preview(self, principal, data):
        existing, _ = self.existing(principal, data)
        if existing:
            return {"saved": True, "record": public_receipt(existing), **public_receipt(existing)}
        self.require_opening_stock(principal, data)
        rows, _, total = self.prepare(principal, data)
        return {"saved": False, "items": rows, "total_cost": str(total), "currency": "INR"}

    def move(
        self,
        principal,
        batch,
        kind,
        quantity,
        effective_date,
        reference_id,
        session,
        *,
        location_kind="central",
        zone_id=None,
        amount=None,
    ):
        timestamp, actor = datetime.now(timezone.utc), principal["user"]["_id"]
        self.db.stock_movements.insert_one(
            persisted(
                StockMovementDocument,
                organisation_id=batch["organisation_id"],
                batch_id=batch["_id"],
                medicine_id=batch["medicine_id"],
                reference_id=reference_id,
                kind=kind,
                quantity=quantity,
                per_unit_cost=batch["per_unit_cost"],
                amount=Decimal128(amount if amount is not None else quantity * batch["per_unit_cost"].to_decimal()),
                effective_date=effective_date,
                location_kind=location_kind,
                zone_id=zone_id,
                created_at=timestamp,
                updated_at=timestamp,
                created_by=actor,
                updated_by=actor,
            ),
            session=session,
        )

    def receive(self, principal, data, request_id):
        def action(session):
            org = self.service.organisation_lock(principal, session, ["ADMIN", "DOCTOR", "EMPLOYEE"])
            existing, fingerprint = self.existing(principal, data, session)
            if existing:
                return public_receipt(existing)
            self.require_opening_stock(principal, data)
            self.service.admin_lock(principal, session)
            rows, masters, total = self.prepare(principal, data, session)
            timestamp, actor = datetime.now(timezone.utc), principal["user"]["_id"]
            meta = {
                "created_at": timestamp,
                "updated_at": timestamp,
                "created_by": actor,
                "updated_by": actor,
            }
            record = persisted(
                ProcurementDocument,
                organisation_id=org,
                number=self.number("procurement", org, actor, session),
                request_key=str(data.request_key),
                payload_fingerprint=fingerprint,
                procured_from=data.procured_from,
                procurement_date=data.procurement_date.isoformat(),
                total_cost=Decimal128(total),
                items=rows,
                receipt_type=data.receipt_type,
                opening_reason=data.opening_reason.strip(),
                **meta,
            )
            self.db.procurements.insert_one(record, session=session)
            for row in rows:
                expired = bool(row["expiry_date"] and row["expiry_date"] < clinical_today().isoformat())
                batch = persisted(
                    StockBatchDocument,
                    organisation_id=org,
                    number=self.number("stock_batch", org, actor, session),
                    procurement_id=record["_id"],
                    medicine_id=ObjectId(row["medicine_id"]),
                    item_name=row["medicine_name"],
                    brand=row["brand"],
                    units=0 if expired else row["units"],
                    received_units=row["units"],
                    per_unit_cost=Decimal128(Decimal(row["per_unit_cost"])),
                    procurement_date=record["procurement_date"],
                    expiry_date=row["expiry_date"],
                    vendor=record["procured_from"],
                    is_expired=expired,
                    **meta,
                )
                self.db.stock_batches.insert_one(batch, session=session)
                self.move(
                    principal,
                    batch,
                    "RECEIPT",
                    row["units"],
                    record["procurement_date"],
                    record["_id"],
                    session,
                )
                if expired:
                    self.move(
                        principal,
                        batch,
                        "EXPIRY",
                        -row["units"],
                        (date.fromisoformat(row["expiry_date"]) + timedelta(days=1)).isoformat(),
                        record["_id"],
                        session,
                    )
                    save_removal(
                        self.service,
                        batch,
                        row["units"],
                        "central",
                        (date.fromisoformat(row["expiry_date"]) + timedelta(days=1)).isoformat(),
                        "RECEIPT_PAST_EXPIRY",
                        {
                            "id": str(actor),
                            "name": principal["user"]["name"],
                            "username": principal["user"]["username"],
                            "role": principal["membership"]["role"],
                        },
                        record["_id"],
                        session,
                        actor=actor,
                        request_id=request_id,
                    )
                master = masters[row["medicine_id"]]
                if row["brand"] and medicine_key(row["brand"]) not in {
                    medicine_key(brand) for brand in master["brands"]
                }:
                    master["brands"].append(row["brand"])
            for master in masters.values():
                original = self.db.medicines.find_one(
                    {"_id": master["_id"], "organisation_id": org}, session=session
                )
                if original["brands"] != master["brands"]:
                    self.db.medicines.update_one(
                        {"_id": master["_id"]},
                        {
                            "$set": {
                                "brands": master["brands"],
                                "updated_at": timestamp,
                                "updated_by": actor,
                            },
                            "$inc": {"version": 1},
                        },
                        session=session,
                    )
                    self.service.audit(
                        session,
                        "medicine.brands_received",
                        actor,
                        org,
                        master["_id"],
                        request_id,
                        metadata={"version": original["version"] + 1, "procurement_id": str(record["_id"])},
                    )
            self.service.audit(
                session,
                "procurement.created",
                actor,
                org,
                record["_id"],
                request_id,
                metadata={
                    "number": record["number"],
                    "batches": len(rows),
                    "units": sum(row["units"] for row in rows),
                    "receipt_type": data.receipt_type,
                    "opening_reason": data.opening_reason.strip(),
                },
            )
            return public_receipt(record)

        return self.service.transact(
            action, duplicate_detail="This receipt request was already saved; reopen its result."
        )

    def get(self, principal, target):
        if not ObjectId.is_valid(target):
            raise HTTPException(404, "Procurement not found")
        record = self.db.procurements.find_one({**self.query(principal), "_id": ObjectId(target)})
        if not record:
            raise HTTPException(404, "Procurement not found")
        return public_receipt(record)

    def stock(self, principal, page, page_size, search="", raw=False):
        query = self.query(principal)
        if raw and search.strip():
            regex = {"$regex": re.escape(search.strip()), "$options": "i"}
            query["$or"] = [{key: regex} for key in ["item_name", "brand", "vendor"]]
        if raw:
            rows = (
                self.db.stock_batches.find(query)
                .sort([("item_name", 1), ("expiry_date", 1), ("_id", 1)])
                .skip((page - 1) * page_size)
                .limit(page_size)
            )
            return {
                "items": [public_batch(row) for row in rows],
                "total": self.db.stock_batches.count_documents(query),
                "page": page,
                "page_size": page_size,
            }
        query.update(units={"$gt": 0}, is_expired=False)
        query["$and"] = [
            {"$or": [{"expiry_date": None}, {"expiry_date": {"$gte": clinical_today().isoformat()}}]}
        ]
        pipeline = [
            {"$match": query},
            {
                "$group": {
                    "_id": {
                        key: "$" + key
                        for key in ["medicine_id", "item_name", "brand", "per_unit_cost", "expiry_date"]
                    },
                    "units": {"$sum": "$units"},
                    "vendors": {"$addToSet": "$vendor"},
                    "batch_ids": {"$addToSet": "$_id"},
                }
            },
        ]
        if search.strip():
            regex = {"$regex": re.escape(search.strip()), "$options": "i"}
            pipeline.append(
                {"$match": {"$or": [{key: regex} for key in ["_id.item_name", "_id.brand", "vendors"]]}}
            )
        pipeline.extend(
            [
                {
                    "$sort": {
                        "_id.item_name": 1,
                        "_id.brand": 1,
                        "_id.expiry_date": 1,
                        "_id.per_unit_cost": 1,
                        "_id.medicine_id": 1,
                    }
                },
                {
                    "$facet": {
                        "items": [{"$skip": (page - 1) * page_size}, {"$limit": page_size}],
                        "count": [{"$count": "total"}],
                    }
                },
            ]
        )
        result = list(self.db.stock_batches.aggregate(pipeline))[0]
        items = []
        for row in result["items"]:
            key = {
                **row["_id"],
                "medicine_id": str(row["_id"]["medicine_id"]),
                "per_unit_cost": str(row["_id"]["per_unit_cost"].to_decimal()),
            }
            items.append(
                {
                    **key,
                    "group_id": "group_"
                    + hashlib.sha256(json.dumps(key, sort_keys=True).encode()).hexdigest(),
                    "units": row["units"],
                    "vendors": sorted(row["vendors"]),
                    "batch_ids": sorted(str(value) for value in row["batch_ids"]),
                }
            )
        return {
            "items": items,
            "total": result["count"][0]["total"] if result["count"] else 0,
            "page": page,
            "page_size": page_size,
        }
