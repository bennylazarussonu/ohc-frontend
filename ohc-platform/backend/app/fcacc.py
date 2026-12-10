"""Transactional FCACC preview, confirmation, correction and historical reports."""

from .wording_templates import checked_snapshot
import hashlib
import re
from datetime import date, datetime, timezone

from bson import ObjectId
from fastapi import HTTPException
from pymongo import ReturnDocument

from .classroom_renewals import fcacc_prefill, setup_for
from .documents import FCACCDocument, persisted
from .exports import xlsx
from .worker_identity import enforce
from .worker_schemas import WorkerCreate, clinical_today
from .workers import public as worker_public


def public(record):
    return {
        **{
            key: value
            for key, value in record.items()
            if key
            not in {
                "_id",
                "organisation_id",
                "created_by",
                "updated_by",
                "schema_version",
                "request_key",
                "payload_fingerprint",
                "worker_id",
            }
        },
        "id": str(record["_id"]),
        "worker_id": str(record["worker_id"]),
        "created_at": record["created_at"].isoformat(),
        "updated_at": record["updated_at"].isoformat(),
    }


class FCACC:
    def __init__(self, service):
        self.service, self.db = service, service.db

    @staticmethod
    def query(principal):
        return {"organisation_id": principal["membership"]["organisation_id"]}

    def get(self, principal, target, session=None):
        if not ObjectId.is_valid(target):
            raise HTTPException(404, "FCACC record not found")
        record = self.db.fcacc.find_one({**self.query(principal), "_id": ObjectId(target)}, session=session)
        if not record:
            raise HTTPException(404, "FCACC record not found")
        return record

    def classroom_prefill(self, principal, worker_id):
        worker = self.service.workers.get(principal, worker_id)
        return fcacc_prefill(self.db, worker["organisation_id"], worker)

    @staticmethod
    def chronology(worker, data):
        if worker.get("dob") and data.date_of_issuance.isoformat() < worker["dob"]:
            raise HTTPException(422, "Certificate issuance date cannot precede the worker's date of birth")

    def prepare(self, principal, data, session=None):
        if data.worker_id:
            worker = self.service.workers.get(principal, data.worker_id, session)
            if worker["version"] != data.worker_version:
                raise HTTPException(
                    409,
                    "This worker changed. Reload the worker details and review the examination before confirming.",
                )
            snapshot = worker_public(worker)
            if setup_for(self.db, worker["organisation_id"], worker["_id"], session=session) and not data.reviewed:
                raise HTTPException(422, "Review the prefilled findings before confirming this assessment")
        else:
            worker = None
            enforce(self.service, principal, data.new_worker.model_dump(mode='json'), data.new_worker.identity_review, session=session)
            snapshot = data.new_worker.model_dump(mode="json", exclude={"creation_source"})
            snapshot["weight"] = data.findings.weight
            snapshot["duplicate_aadhaar"] = bool(
                data.new_worker.aadhar_no
                and self.db.workers.count_documents(
                    {**self.service.workers.query(principal), "aadhar_no": data.new_worker.aadhar_no},
                    session=session,
                )
            )
        self.chronology(snapshot, data)
        classroom = bool(worker and setup_for(self.db, worker["organisation_id"], worker["_id"], session=session))
        return worker, {
            "number": None,
            **checked_snapshot(self.service, principal, 'fcacc', data.wording_version, session),
            "worker": snapshot,
            "date_of_medical_examination": clinical_today().isoformat(),
            "date_of_issuance": data.date_of_issuance.isoformat(),
            "competency_assessment_by": data.competency_assessment_by,
            "clearance_statement": data.clearance_statement,
            "findings": data.findings.model_dump(mode="json"),
            "handler": {
                "id": str(principal["user"]["_id"]),
                "name": principal["user"]["name"],
                "username": principal["user"]["username"],
                "role": principal["membership"]["role"],
            },
            "data_context": "classroom" if classroom else "clinical",
        }

    def preview(self, principal, data):
        existing = self.db.fcacc.find_one({**self.query(principal), "request_key": str(data.request_key)})
        if existing:
            original = data.model_copy(
                update={"confirmation_date": date.fromisoformat(existing["date_of_medical_examination"])}
            )
            if (
                existing["created_by"] != principal["user"]["_id"]
                or existing["payload_fingerprint"]
                != hashlib.sha256(original.model_dump_json(exclude={"wording_version"}).encode()).hexdigest()
            ):
                raise HTTPException(
                    409,
                    "This assessment was already saved with different details. Open its saved FCACC record to review or correct it before starting another assessment.",
                )
            return {"report": public(existing), "payload": None, "already_saved": True}
        _, report = self.prepare(principal, data)
        return {
            "report": report,
            "payload": {
                **data.model_dump(mode="json"),
                "confirmation_date": report["date_of_medical_examination"],
                "wording_version": report["wording_version"],
            },
        }

    def create(self, principal, data, request_id):
        from .access_control import require_action
        if data.new_worker:
            require_action(principal, 'workers:create')
        fingerprint = hashlib.sha256(data.model_dump_json(exclude={"wording_version"}).encode()).hexdigest()

        def action(session):
            org = self.service.organisation_lock(principal, session, ["ADMIN", "DOCTOR", "EMPLOYEE"])
            actor = principal["user"]["_id"]
            existing = self.db.fcacc.find_one(
                {"organisation_id": org, "request_key": str(data.request_key)}, session=session
            )
            if existing:
                if existing["created_by"] != actor or existing["payload_fingerprint"] != fingerprint:
                    raise HTTPException(
                        409,
                        "This assessment was already saved with different details. Open its saved FCACC record to review or correct it before starting another assessment.",
                    )
                return public(existing)
            if data.confirmation_date != clinical_today():
                raise HTTPException(409, "Preview the FCACC again to confirm the current examination date.")
            if data.wording_version is None:
                raise HTTPException(409, 'Preview the report again to review the current organisation wording.')
            worker, report = self.prepare(principal, data, session)
            if not worker:
                worker = self.service.workers.create_in_session(
                    principal,
                    WorkerCreate(
                        **{
                            **data.new_worker.model_dump(mode="json"),
                            "creation_source": "fcacc",
                            "weight": data.findings.weight,
                        }
                    ),
                    session,
                    request_id,
                )
                report["worker"] = worker_public(self.service.workers.duplicates([worker], session)[0])
            timestamp = datetime.now(timezone.utc)
            counter = self.db.counters.find_one_and_update(
                {"_id": f"fcacc:{org}"},
                {"$inc": {"value": 1}},
                upsert=True,
                return_document=ReturnDocument.AFTER,
                session=session,
            )
            record = persisted(
                FCACCDocument,
                organisation_id=org,
                worker_id=worker["_id"],
                request_key=str(data.request_key),
                payload_fingerprint=fingerprint,
                **{**report, "number": counter["value"]},
                created_at=timestamp,
                updated_at=timestamp,
                created_by=actor,
                updated_by=actor,
            )
            self.db.fcacc.insert_one(record, session=session)
            self.service.audit(
                session,
                "fcacc.created",
                actor,
                org,
                record["_id"],
                request_id,
                metadata={"number": record["number"], "version": 1},
            )
            return public(record)

        return self.service.transact(action)

    def update(self, principal, target, data, request_id):
        def action(session):
            org = self.service.organisation_lock(principal, session, ["ADMIN", "DOCTOR", "EMPLOYEE"])
            record = self.get(principal, target, session)
            if record["version"] != data.version:
                raise HTTPException(409, "This FCACC record changed. Reopen it and compare your corrections.")
            self.chronology(record["worker"], data)
            record.update(
                **data.model_dump(mode="json", exclude={"version"}),
                version=record["version"] + 1,
                updated_at=datetime.now(timezone.utc),
                updated_by=principal["user"]["_id"],
            )
            self.db.fcacc.replace_one({"_id": record["_id"]}, record, session=session)
            self.service.audit(
                session,
                "fcacc.updated",
                principal["user"]["_id"],
                org,
                record["_id"],
                request_id,
                metadata={
                    "version": record["version"],
                    "changed_fields": [
                        "competency_assessment_by",
                        "date_of_issuance",
                        "clearance_statement",
                        "findings",
                    ],
                },
            )
            return public(record)

        return self.service.transact(action)

    def filters(self, principal, data):
        query = self.query(principal)
        if data.search.strip():
            text = re.escape(data.search.strip())
            query["$or"] = [
                {key: {"$regex": text, "$options": "i"}}
                for key in [
                    "worker.name",
                    "worker.employee_id",
                    "worker.fathers_name",
                    "worker.contractor_name",
                    "competency_assessment_by",
                ]
            ]
        days = {}
        if data.date_from:
            days["$gte"] = data.date_from.isoformat()
        if data.date_to:
            days["$lte"] = data.date_to.isoformat()
        if days:
            query["date_of_medical_examination"] = days
        return query

    def list(self, principal, data):
        result = list(
            self.db.fcacc.aggregate(
                [
                    {"$match": self.filters(principal, data)},
                    {"$sort": {"created_at": -1, "_id": -1}},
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

    def export(self, principal, data):
        records = list(
            self.db.fcacc.find(self.filters(principal, data))
            .sort([("created_at", -1), ("_id", -1)])
            .limit(10001)
        )
        if len(records) > 10000:
            raise HTTPException(422, "Narrow the filters to export at most 10,000 FCACC records")
        headers = [
            "FCACC ID",
            "Worker",
            "Employee ID",
            "Agency",
            "Designation",
            "Examination date",
            "Certificate issuance date",
            "Assessment by",
            "General examination",
            "Pulse",
            "Systolic BP",
            "Diastolic BP",
            "SpO2",
            "Height (cm)",
            "Weight (kg)",
            "Vertigo",
            "Vision",
            "Clearance statement",
            "Recorded by",
        ]
        return xlsx(
            headers,
            [
                [
                    r["number"],
                    *[r["worker"].get(k) for k in ["name", "employee_id", "contractor_name", "designation"]],
                    r["date_of_medical_examination"],
                    r["date_of_issuance"],
                    r["competency_assessment_by"],
                    *[
                        r["findings"][k]
                        for k in [
                            "general_examination",
                            "pulse",
                            "systolic",
                            "diastolic",
                            "spo2",
                            "height",
                            "weight",
                            "vertigo_test_passed",
                        ]
                    ],
                    "Recorded" if r["findings"]["vision"] else "Not Done",
                    r["clearance_statement"],
                    r["handler"]["name"],
                ]
                for r in records
            ],
        )
