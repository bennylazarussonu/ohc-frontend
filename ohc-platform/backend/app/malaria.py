"""Recorded screening dates/providers; never infer a laboratory result from an examination."""

from .wording_templates import snapshot_wording
import hashlib
import re
from datetime import datetime, timezone

from bson import ObjectId
from fastapi import HTTPException
from pymongo import ReturnDocument

from .documents import MalariaDocument, persisted
from .workers import public as worker_public


def public(record):
    return {
        "id": str(record["_id"]),
        "number": record["number"],
        "worker_id": str(record["worker_id"]),
        "worker": record["worker"],
        "date_of_test": record["date_of_test"],
        "tested_by": record["tested_by"],
        "handler": record["handler"],
        "created_at": record["created_at"].isoformat(),
        "updated_at": record["updated_at"].isoformat(),
    }


class Malaria:
    def __init__(self, service):
        self.service, self.db = service, service.db

    @staticmethod
    def query(principal):
        return {"organisation_id": principal["membership"]["organisation_id"]}

    def create(self, principal, data, request_id):
        fingerprint = hashlib.sha256(data.model_dump_json().encode()).hexdigest()

        def action(session):
            org = self.service.organisation_lock(principal, session, ["ADMIN", "DOCTOR", "EMPLOYEE"])
            actor = principal["user"]["_id"]
            existing = self.db.malaria.find_one(
                {"organisation_id": org, "request_key": str(data.request_key)}, session=session
            )
            if existing:
                if existing["created_by"] != actor or existing["payload_fingerprint"] != fingerprint:
                    raise HTTPException(
                        409,
                        "This screening was already saved with different details. Review Tests Done before recording another test.",
                    )
                return public(existing)
            worker = self.service.workers.get(principal, data.worker_id, session)
            if worker["version"] != data.worker_version:
                raise HTTPException(
                    409,
                    "This worker changed. Reload worker details before saving; entered test details are retained.",
                )
            if worker.get("dob") and data.date_of_test.isoformat() < worker["dob"]:
                raise HTTPException(422, "Test date cannot precede the worker's date of birth")
            examination = (
                self.db.preemployment.find_one(
                    {"_id": worker["preemployment_id"], "organisation_id": org}, session=session
                )
                if worker.get("preemployment_id")
                else None
            )
            counter = self.db.counters.find_one_and_update(
                {"_id": f"malaria:{org}"},
                {"$inc": {"value": 1}},
                upsert=True,
                return_document=ReturnDocument.AFTER,
                session=session,
            )
            timestamp = datetime.now(timezone.utc)
            record = persisted(
                MalariaDocument,
                **snapshot_wording(self.service, principal, 'malaria', session),
                organisation_id=org,
                number=counter["value"],
                worker_id=worker["_id"],
                worker=worker_public(worker),
                request_key=str(data.request_key),
                payload_fingerprint=fingerprint,
                date_of_test=data.date_of_test.isoformat(),
                tested_by=data.tested_by,
                preemployment_date=examination["date_of_examination"] if examination else None,
                handler={
                    "id": str(actor),
                    "name": principal["user"]["name"],
                    "role": principal["membership"]["role"],
                },
                created_at=timestamp,
                updated_at=timestamp,
                created_by=actor,
                updated_by=actor,
            )
            self.db.malaria.insert_one(record, session=session)
            self.service.audit(
                session,
                "malaria.created",
                actor,
                org,
                record["_id"],
                request_id,
                metadata={"number": record["number"]},
            )
            return public(record)

        return self.service.transact(action)

    def card(self, principal, target):
        if not ObjectId.is_valid(target):
            raise HTTPException(404, "Screening not found")
        record = self.db.malaria.find_one({**self.query(principal), "_id": ObjectId(target)})
        if not record:
            raise HTTPException(404, "Screening not found")
        tests = list(
            self.db.malaria.find({**self.query(principal), "worker_id": record["worker_id"]})
            .sort([("date_of_test", 1), ("number", 1)])
            .limit(10001)
        )
        if len(tests) > 10000:
            raise HTTPException(
                422,
                "This worker has more than10,000 screenings; contact the administrator for a complete archive",
            )
        return {
            "record": public(record),
            "tests": [public(r) for r in tests],
            "preemployment_date": record.get("preemployment_date"),
        }

    def list(self, principal, data):
        query = self.query(principal)
        if data.search.strip():
            pattern = re.escape(data.search.strip())
            query["$or"] = [
                {field: {"$regex": pattern, "$options": "i"}}
                for field in [
                    "worker.name",
                    "worker.employee_id",
                    "worker.fathers_name",
                    "worker.aadhar_no",
                    "worker.phone_no",
                    "worker.contractor_name",
                    "tested_by",
                    "handler.name",
                ]
            ]
            if data.search.strip().isdecimal() and int(data.search.strip()) <= 9223372036854775807:
                query["$or"].append({"number": int(data.search.strip())})
        if data.date_from or data.date_to:
            query["date_of_test"] = {}
            if data.date_from:
                query["date_of_test"]["$gte"] = data.date_from.isoformat()
            if data.date_to:
                query["date_of_test"]["$lte"] = data.date_to.isoformat()
        result = list(
            self.db.malaria.aggregate(
                [
                    {"$match": query},
                    {"$sort": {"date_of_test": -1, "number": -1}},
                    {
                        "$facet": {
                            "items": [
                                {"$skip": (data.page - 1) * data.page_size},
                                {"$limit": data.page_size},
                            ],
                            "count": [{"$count": "total"}],
                        }
                    },
                ]
            )
        )[0]
        return {
            "items": [public(r) for r in result["items"]],
            "total": result["count"][0]["total"] if result["count"] else 0,
            "page": data.page,
            "page_size": data.page_size,
        }
