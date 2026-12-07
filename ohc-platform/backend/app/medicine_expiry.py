"""Date-based warnings and idempotent, transactional central/FAB expiry cleanup."""

import hashlib
import logging
from datetime import datetime, timedelta, timezone

from bson import ObjectId
from fastapi import HTTPException
from pymongo.read_concern import ReadConcern

from .documents import persisted
from .expiry_records import public_removal, save_removal
from .fab import FAB
from .fab_documents import OperationDocument
from .worker_schemas import clinical_today

SYSTEM_HANDLER = {"id": None, "name": "Scheduled expiry", "username": None, "role": "SYSTEM"}


class MedicineExpiry:
    def __init__(self, service):
        self.service, self.db = service, service.db

    def warnings(self, principal, source, page, page_size):
        org = principal["membership"]["organisation_id"]
        today = clinical_today()
        end = (today + timedelta(days=30)).isoformat()
        field = "units" if source == "central" else "quantity"
        collection = self.db.stock_batches if source == "central" else self.db.fab_batches
        base = {"organisation_id": org, field: {"$gt": 0}}
        query = {**base, "is_expired": False, "expiry_date": {"$gte": today.isoformat(), "$lte": end}}

        def action(session):
            rows = (
                collection.find(query, session=session)
                .sort([("expiry_date", 1), ("number", 1)])
                .skip((page - 1) * page_size)
                .limit(page_size)
            )
            items = []
            for row in rows:
                zone = None
                if source == "zone":
                    found = self.db.fab_zones.find_one(
                        {"_id": row["zone_id"], "organisation_id": org, "deleted_at": None}, session=session
                    )
                    if not found:
                        raise HTTPException(
                            409,
                            "A FAB expiry batch has a missing or deleted zone. Review inventory integrity.",
                        )
                    zone = {
                        "id": str(found["_id"]),
                        "name": found["zone_name"],
                        "location": found["location"],
                    }
                items.append(
                    {
                        "id": str(row["_id"]),
                        "number": row["number"],
                        "medicine_id": str(row["medicine_id"]),
                        "item_name": row["item_name"],
                        "brand": row["brand"],
                        "expiry_date": row["expiry_date"],
                        "quantity": row[field],
                        "zone": zone,
                    }
                )
            return {
                "items": items,
                "source": source,
                "total": collection.count_documents(query, session=session),
                "page": page,
                "page_size": page_size,
                "date_from": today.isoformat(),
                "date_to": end,
                "unknown_expiry": collection.count_documents({**base, "expiry_date": None}, session=session),
                "overdue_total": collection.count_documents(
                    {**base, "expiry_date": {"$type": "string", "$lt": today.isoformat()}}, session=session
                ),
            }

        return self.service.transact(action, read_concern=ReadConcern("snapshot"))

    def history(self, principal, source, page, page_size):
        query = {"organisation_id": principal["membership"]["organisation_id"]}
        if source != "all":
            query["source"] = source

        def action(session):
            rows = (
                self.db.expiry_removals.find(query, session=session)
                .sort([("created_at", -1), ("_id", -1)])
                .skip((page - 1) * page_size)
                .limit(page_size)
            )
            return {
                "items": [public_removal(row) for row in rows],
                "total": self.db.expiry_removals.count_documents(query, session=session),
                "page": page,
                "page_size": page_size,
            }

        return self.service.transact(action, read_concern=ReadConcern("snapshot"))

    def remove_batch(self, source, candidate):
        collection = self.db.stock_batches if source == "central" else self.db.fab_batches
        field = "units" if source == "central" else "quantity"

        def action(session):
            org = candidate["organisation_id"]
            if not self.db.organisations.find_one_and_update(
                {"_id": org}, {"$inc": {"lock_version": 1}}, session=session
            ):
                raise HTTPException(409, "Expiry batch organisation is missing")
            today = clinical_today().isoformat()
            batch = collection.find_one(
                {
                    "_id": candidate["_id"],
                    "organisation_id": org,
                    field: {"$gt": 0},
                    "expiry_date": {"$type": "string", "$lt": today},
                },
                session=session,
            )
            if not batch:
                return 0
            quantity = batch[field]
            zone = None
            if source == "zone":
                zone = self.db.fab_zones.find_one(
                    {"_id": batch["zone_id"], "organisation_id": org, "deleted_at": None}, session=session
                )
                if not zone:
                    raise HTTPException(409, "Expiry batch zone is missing or deleted")
            removal_id, reference_id = ObjectId(), ObjectId()
            # Central moves refer to the removal. Zone moves refer to a real saved FAB operation.
            if source == "central":
                reference_id = removal_id
            record = save_removal(
                self.service,
                batch,
                quantity,
                source,
                today,
                "SCHEDULED_EXPIRY",
                SYSTEM_HANDLER,
                reference_id,
                session,
                zone=zone,
                removal_id=removal_id,
            )
            stamp = datetime.now(timezone.utc)
            values = {field: 0, "is_expired": True, "updated_at": stamp, "updated_by": None}
            if source == "zone":
                values["returnable_quantity"] = 0
            changed = collection.update_one(
                {"_id": batch["_id"], "organisation_id": org, "version": batch["version"], field: quantity},
                {"$set": values, "$inc": {"version": 1}},
                session=session,
            )
            if changed.modified_count != 1:
                raise HTTPException(409, "Expiry stock changed; retry cleanup")
            principal = {"membership": {"organisation_id": org}, "user": {"_id": None}}
            if source == "central":
                self.service.inventory.move(
                    principal, batch, "EXPIRY", -quantity, today, reference_id, session
                )
            else:
                version = zone["version"]
                changed_zone = self.db.fab_zones.update_one(
                    {"_id": zone["_id"], "organisation_id": org, "version": version},
                    {"$inc": {"version": 1}, "$set": {"updated_at": stamp, "updated_by": None}},
                    session=session,
                )
                if changed_zone.modified_count != 1:
                    raise HTTPException(409, "Expiry zone changed; retry cleanup")
                context = {
                    "session": session,
                    "org": org,
                    "zone": zone,
                    "operation_id": reference_id,
                    "handler": SYSTEM_HANDLER,
                    "created_at": stamp,
                    "updated_at": stamp,
                    "created_by": None,
                    "updated_by": None,
                    "effective_date": today,
                }
                updated = {**batch, **values, "version": batch["version"] + 1}
                FAB(self.service).event(
                    principal, updated, "EXPIRY", quantity, 0, context, "Scheduled expiry cleanup"
                )
                key = f"expiry:{batch['_id']}:{batch['version']}"
                self.db.fab_operations.insert_one(
                    persisted(
                        OperationDocument,
                        _id=reference_id,
                        organisation_id=org,
                        zone_id=zone["_id"],
                        kind="expired",
                        subject_id=batch["_id"],
                        request_key=key,
                        payload_fingerprint=hashlib.sha256(key.encode()).hexdigest(),
                        handler=SYSTEM_HANDLER,
                        result={
                            "removal_id": str(record["_id"]),
                            "removed_units": quantity,
                            "zone_version": version + 1,
                        },
                        created_at=stamp,
                        updated_at=stamp,
                        created_by=None,
                        updated_by=None,
                    ),
                    session=session,
                )
            return quantity

        return self.service.transact(action)


def expire_medicine_stock(service):
    expiry = MedicineExpiry(service)
    result = {"removed_batches": 0, "removed_units": 0, "failed_batches": 0}
    for source, collection, field in [
        ("central", service.db.stock_batches, "units"),
        ("zone", service.db.fab_batches, "quantity"),
    ]:
        candidates = collection.find(
            {field: {"$gt": 0}, "expiry_date": {"$type": "string", "$lt": clinical_today().isoformat()}},
            {"_id": 1, "organisation_id": 1},
        )
        for candidate in candidates:
            try:
                quantity = expiry.remove_batch(source, candidate)
                if quantity:
                    result["removed_batches"] += 1
                    result["removed_units"] += quantity
            except Exception:
                result["failed_batches"] += 1
                logging.getLogger("ohc.maintenance").exception(
                    "Medicine expiry batch failed: source=%s batch=%s", source, candidate["_id"]
                )
    return result
