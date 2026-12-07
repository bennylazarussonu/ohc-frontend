"""Daily physical observations never adjust stock or resolve discrepancies implicitly."""

import hashlib
from datetime import datetime, timezone

from fastapi import HTTPException
from pymongo.read_concern import ReadConcern

from .documents import StockVerificationDocument, persisted
from .worker_schemas import clinical_today


def public(record):
    return {
        "id": str(record["_id"]),
        "number": record["number"],
        "batch_id": str(record["batch_id"]),
        "medicine_id": str(record["medicine_id"]),
        **{
            key: record[key]
            for key in [
                "verification_date",
                "batch_version",
                "expected_units",
                "physical_units",
                "difference",
                "status",
                "stock",
                "handler",
            ]
        },
        "verified_on": record["created_at"].isoformat(timespec="milliseconds"),
    }


class Verifications:
    def __init__(self, service):
        self.service, self.db = service, service.db

    def eligibility(self, principal, day):
        return {
            **self.service.dispensing.query(principal),
            "dispensing_date": day,
            "kind": {"$in": ["REGULAR", "OPD_PRESCRIPTION"]},
        }

    def list(self, principal, status, page, page_size):
        day = clinical_today().isoformat()
        org = principal["membership"]["organisation_id"]
        pipeline = [
            {"$match": self.eligibility(principal, day)},
            {"$unwind": "$items"},
            {
                "$group": {
                    "_id": "$items.batch_id",
                    "dispensed_units": {"$sum": "$items.units"},
                    "dispense_count": {"$sum": 1},
                    "last_dispensed_on": {"$max": "$created_at"},
                }
            },
            {
                "$lookup": {
                    "from": "stock_batches",
                    "let": {"batch": "$_id"},
                    "pipeline": [
                        {"$match": {"organisation_id": org, "$expr": {"$eq": ["$_id", "$$batch"]}}},
                    ],
                    "as": "batch",
                }
            },
            {
                "$lookup": {
                    "from": "stock_verifications",
                    "let": {"batch": "$_id"},
                    "pipeline": [
                        {
                            "$match": {
                                "organisation_id": org,
                                "verification_date": day,
                                "$expr": {"$eq": ["$batch_id", "$$batch"]},
                            }
                        },
                    ],
                    "as": "observations",
                }
            },
            {"$set": {"verification": {"$arrayElemAt": ["$observations", 0]}}},
            {"$set": {"status": {"$ifNull": ["$verification.status", "UNVERIFIED"]}}},
            {
                "$facet": {
                    "invalid": [{"$match": {"batch.0": {"$exists": False}}}, {"$limit": 1}],
                    "counts": [{"$group": {"_id": "$status", "total": {"$sum": 1}}}],
                    "items": [
                        {"$match": {"status": status}},
                        {"$unwind": "$batch"},
                        {"$sort": {"batch.item_name": 1, "batch.expiry_date": 1, "_id": 1}},
                        {"$skip": (page - 1) * page_size},
                        {"$limit": page_size},
                    ],
                }
            },
        ]

        def action(session):
            result = next(self.db.dispenses.aggregate(pipeline, session=session))
            if result["invalid"]:
                raise HTTPException(
                    409,
                    "A dispensing entry has a missing or mismatched batch. Ask an administrator to review stock history.",
                )
            counts = {value: 0 for value in ["UNVERIFIED", "VERIFIED", "DISPUTE"]}
            counts.update({entry["_id"]: entry["total"] for entry in result["counts"]})
            items = []
            for row in result["items"]:
                batch, observation = row["batch"], row.get("verification")
                items.append(
                    {
                        "id": str(batch["_id"]),
                        "number": batch["number"],
                        "batch_version": batch["version"],
                        "item_name": batch["item_name"],
                        "brand": batch["brand"],
                        "expiry_date": batch["expiry_date"],
                        "current_units": batch["units"],
                        "dispensed_units": row["dispensed_units"],
                        "dispense_count": row["dispense_count"],
                        "last_dispensed_on": row["last_dispensed_on"].isoformat(),
                        "status": row["status"],
                        "verification": public(observation) if observation else None,
                        "changed_since_verification": bool(
                            observation and observation["batch_version"] != batch["version"]
                        ),
                    }
                )
            return {
                "verification_date": day,
                "items": items,
                "counts": counts,
                "total": counts[status],
                "page": page,
                "page_size": page_size,
            }

        return self.service.transact(action, read_concern=ReadConcern("snapshot"))

    def create(self, principal, target, data, request_id):
        fingerprint = hashlib.sha256((target + ":" + data.model_dump_json()).encode()).hexdigest()

        def action(session):
            org = self.service.organisation_lock(principal, session, ["ADMIN", "DOCTOR", "EMPLOYEE"])
            previous = self.db.stock_verifications.find_one(
                {"organisation_id": org, "request_key": str(data.request_key)}, session=session
            )
            if previous:
                if (
                    previous["payload_fingerprint"] != fingerprint
                    or previous["created_by"] != principal["user"]["_id"]
                ):
                    raise HTTPException(
                        409, "This verification request already saved different count details"
                    )
                return public(previous)
            day = clinical_today().isoformat()
            if data.verification_date.isoformat() != day:
                raise HTTPException(
                    409, "The verification day changed. Reload today's stock before counting."
                )
            batch = self.service.dispensing.batch(principal, target, session)
            if self.db.stock_verifications.find_one(
                {"organisation_id": org, "batch_id": batch["_id"], "verification_date": day}, session=session
            ):
                raise HTTPException(409, "This stock batch has already been verified today")
            if batch["version"] != data.batch_version:
                raise HTTPException(
                    409,
                    "Stock changed after this list was loaded. Reload and count its current remaining units.",
                )
            if not self.db.dispenses.find_one(
                {**self.eligibility(principal, day), "items.batch_id": batch["_id"]},
                {"_id": 1},
                session=session,
            ):
                raise HTTPException(409, "This stock batch was not dispensed today")
            timestamp, actor = datetime.now(timezone.utc), principal["user"]["_id"]
            difference = data.physical_units - batch["units"]
            record = persisted(
                StockVerificationDocument,
                organisation_id=org,
                number=self.service.inventory.number("stock_verification", org, actor, session),
                batch_id=batch["_id"],
                medicine_id=batch["medicine_id"],
                request_key=str(data.request_key),
                payload_fingerprint=fingerprint,
                verification_date=day,
                batch_version=batch["version"],
                expected_units=batch["units"],
                physical_units=data.physical_units,
                difference=difference,
                status="VERIFIED" if difference == 0 else "DISPUTE",
                stock={key: batch[key] for key in ["number", "item_name", "brand", "expiry_date"]},
                handler={
                    "id": str(actor),
                    "name": principal["user"]["name"],
                    "username": principal["user"]["username"],
                    "role": principal["membership"]["role"],
                },
                created_at=timestamp,
                updated_at=timestamp,
                created_by=actor,
                updated_by=actor,
            )
            self.db.stock_verifications.insert_one(record, session=session)
            self.service.audit(
                session,
                "stock_verification.created",
                actor,
                org,
                record["_id"],
                request_id,
                metadata={
                    key: record[key]
                    for key in [
                        "number",
                        "verification_date",
                        "batch_version",
                        "expected_units",
                        "physical_units",
                        "difference",
                        "status",
                    ]
                },
            )
            return public(record)

        return self.service.transact(
            action,
            duplicate_detail="This stock batch already has a daily verification. Retry the unchanged request or reload its saved observation.",
        )
