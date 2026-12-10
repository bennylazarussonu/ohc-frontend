"""Preview-confirm renewal workflow with atomic worker synchronization and safe retries."""

from .wording_templates import checked_snapshot
import hashlib
import re
from datetime import date, datetime, timezone

from bson import ObjectId
from fastapi import HTTPException
from pymongo import ReturnDocument

from .classroom_renewals import prefill as classroom_prefill
from .classroom_renewals import setup_for as classroom_setup
from .documents import RenewalDocument, persisted
from .exports import xlsx
from .id_validity import add_months, eligibility
from .renewal_certification import certification_prefill, reviewed_snapshot
from .worker_schemas import clinical_today
from .workers import public as worker_public
from .workers import verify_blood_consistency


def renewal_flags(findings):
    """Observed legacy operational limits, not generated medical diagnoses."""
    flags = []
    if findings["pulse"] > 104:
        flags.append("Pulse exceeds the renewal limit (104 beats/min)")
    if findings["systolic"] > 140 or findings["diastolic"] > 90:
        flags.append("Blood pressure exceeds the renewal limit (140/90 mmHg)")
    if findings["spo2"] < 95:
        flags.append("SpO2 is below the renewal limit (95%)")
    return flags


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
        "review_flags": renewal_flags(record["findings"]),
    }


def payload_fingerprint(data):
    # Excluding the new, unused flag preserves fingerprints of all legacy requests.
    return hashlib.sha256(data.model_dump_json(exclude={"wording_version"} | ({"classroom"} if not data.classroom else set())).encode()).hexdigest()


class Renewals:
    def __init__(self, service):
        self.service, self.db = service, service.db

    @staticmethod
    def query(principal):
        return {"organisation_id": principal["membership"]["organisation_id"]}

    def get(self, principal, target, session=None):
        if not ObjectId.is_valid(target):
            raise HTTPException(404, "Renewal not found")
        record = self.db.renewals.find_one(
            {**self.query(principal), "_id": ObjectId(target)}, session=session
        )
        if not record:
            raise HTTPException(404, "Renewal not found")
        return record

    def latest(self, principal, worker_id):
        worker = self.service.workers.get(principal, worker_id)
        latest = self.db.renewals.find_one(
            {**self.query(principal), "worker_id": worker["_id"]}, sort=[("created_at", -1), ("_id", -1)]
        )
        return {
            "worker": worker_public(worker),
            "latest": public(latest) if latest else None,
            "eligibility": eligibility(worker),
            "classroom_prefill": classroom_prefill(self.db, principal["membership"]["organisation_id"], worker),
            "today": clinical_today().isoformat(),
            "certification_prefill": certification_prefill(self.service, principal, worker),
        }

    def history(self, principal, worker_id, page, page_size):
        worker = self.service.workers.get(principal, worker_id)
        query = {**self.query(principal), "worker_id": worker["_id"]}
        rows = list(self.db.renewals.find(query).sort([("created_at", -1), ("_id", -1)])
                    .skip((page - 1) * page_size).limit(page_size))
        return {"items": [public(row) for row in rows], "total": self.db.renewals.count_documents(query)}

    def details(self, principal, target):
        record = self.get(principal, target)
        worker = self.db.workers.find_one(
            {"_id": record["worker_id"], **self.query(principal), "deleted_at": None}
        )
        sync = bool(worker and worker.get("last_id_renewal_id") == record["_id"])
        return {
            **public(record),
            "worker_sync_required": sync,
            "worker_current_version": worker["version"] if sync else None,
        }

    def prepare(self, principal, data, session=None):
        today = clinical_today()
        certification = reviewed_snapshot(self.service, principal, data, session)
        flags = renewal_flags(data.findings.model_dump())
        if flags:
            raise HTTPException(
                422,
                "; ".join(flags)
                + ". Check the entered measurements and follow the clinical review process before renewing.",
            )
        worker = self.service.workers.get(principal, data.worker_id, session)
        if worker["version"] != data.worker_version:
            raise HTTPException(
                409, "This worker changed. Select the worker again and review the current details."
            )
        classroom = bool(classroom_setup(self.db, principal["membership"]["organisation_id"], worker["_id"], session))
        if data.classroom != classroom:
            raise HTTPException(409, "The sample-data setup changed. Reopen this worker and review the examination again.")
        eligible = eligibility(worker, today)
        verify_blood_consistency(
            worker, data.findings.blood.model_dump() if data.findings.blood else None
        )
        if not eligible["allowed"]:
            raise HTTPException(409, eligible["reason"])
        prior = worker.get("last_id_renewal_date")
        if prior and data.previous_renewal_date and prior != data.previous_renewal_date.isoformat():
            raise HTTPException(
                409, "Previous renewal date is already recorded. Reload the worker history."
            )
        previous = prior or (
            data.previous_renewal_date.isoformat() if data.previous_renewal_date else None
        )
        source = "system" if prior else "user_recorded" if previous else "not_recorded"
        snapshot = worker_public(worker)
        return worker, {
            "number": None,
            **checked_snapshot(self.service, principal, 'renewal', data.wording_version, session),
            "worker": snapshot,
            "date_of_renewal": today.isoformat(),
            "valid_until": add_months(today).isoformat(),
            "previous_renewal_date": previous,
            "previous_renewal_source": source,
            "previous_id_valid_until": snapshot.get('id_valid_until'),
            **certification,
            "findings": data.findings.model_dump(mode="json"),
            "data_context": "classroom" if classroom else "clinical",
            "handler": {
                "id": str(principal["user"]["_id"]),
                "name": principal["user"]["name"],
                "username": principal["user"]["username"],
                "role": principal["membership"]["role"],
            },
        }

    def preview(self, principal, data):
        existing = self.db.renewals.find_one({**self.query(principal), "request_key": str(data.request_key)})
        if existing:
            original = data.model_copy(
                update={"confirmation_date": date.fromisoformat(existing["date_of_renewal"])}
            )
            if (
                existing["created_by"] != principal["user"]["_id"]
                or existing["payload_fingerprint"]
                != payload_fingerprint(original)
            ):
                raise HTTPException(
                    409,
                    "This assessment was already saved with different details. Open its saved renewal record to review or correct it before starting another assessment.",
                )
            return {"report": public(existing), "payload": None, "already_saved": True}
        _, report = self.prepare(principal, data)
        return {
            "report": report,
            "payload": {**data.model_dump(mode="json"), "confirmation_date": report["date_of_renewal"], "wording_version": report["wording_version"]},
        }

    def create(self, principal, data, request_id):
        fingerprint = payload_fingerprint(data)

        def action(session):
            org = self.service.organisation_lock(principal, session, ["ADMIN", "DOCTOR", "EMPLOYEE"])
            actor = principal["user"]["_id"]
            existing = self.db.renewals.find_one(
                {"organisation_id": org, "request_key": str(data.request_key)}, session=session
            )
            if existing:
                if existing["created_by"] != actor or existing["payload_fingerprint"] != fingerprint:
                    raise HTTPException(
                        409,
                        "This assessment was already saved with different details. Open its saved renewal record to review or correct it before starting another assessment.",
                    )
                return public(existing)
            if data.confirmation_date != clinical_today():
                raise HTTPException(409, "Preview the renewal again to confirm the current renewal date.")
            if data.wording_version is None:
                raise HTTPException(409, 'Preview the report again to review the current organisation wording.')
            worker, report = self.prepare(principal, data, session)
            timestamp = datetime.now(timezone.utc)
            if report.get('certification'):
                report['certification']['certified_at'] = timestamp.isoformat()
            counter = self.db.counters.find_one_and_update(
                {"_id": f"renewal:{org}"},
                {"$inc": {"value": 1}},
                upsert=True,
                return_document=ReturnDocument.AFTER,
                session=session,
            )
            record = persisted(
                RenewalDocument,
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
            changes = {
                "last_id_renewal_date": report["date_of_renewal"],
                "id_valid_until": report["valid_until"],
                "id_status": "Active",
                "last_id_renewal_id": record["_id"],
                "weight": data.findings.weight,
            }
            if data.findings.blood:
                changes["blood"] = data.findings.blood.model_dump()
            if not data.classroom:
                self.update_worker(principal, worker, changes, session, request_id, "id_renewed", timestamp)
            record["worker"] = {
                **worker_public(
                    worker if data.classroom else {**worker, **changes, "version": worker["version"] + 1, "updated_at": timestamp}
                ),
                "duplicate_aadhaar": self.service.workers.duplicates([worker], session)[0][
                    "duplicate_aadhaar"
                ],
            }
            self.db.renewals.insert_one(record, session=session)
            self.service.audit(
                session,
                "renewal.created",
                actor,
                org,
                record["_id"],
                request_id,
                metadata={"number": record["number"], "version": 1},
            )
            return public(record)

        return self.service.transact(action)

    def update_worker(self, principal, worker, changes, session, request_id, action, timestamp):
        actor = principal["user"]["_id"]
        self.db.workers.update_one(
            {"_id": worker["_id"]},
            {"$set": {**changes, "updated_at": timestamp, "updated_by": actor}, "$inc": {"version": 1}},
            session=session,
        )
        self.service.audit(
            session,
            "worker." + action,
            actor,
            worker["organisation_id"],
            worker["_id"],
            request_id,
            metadata={"version": worker["version"] + 1, "changed_fields": sorted(changes)},
        )

    def update(self, principal, target, data, request_id):
        def action(session):
            org = self.service.organisation_lock(principal, session, ["ADMIN", "DOCTOR", "EMPLOYEE"])
            record = self.get(principal, target, session)
            if record["version"] != data.version:
                raise HTTPException(409, "This renewal changed. Reopen it and compare your corrections.")
            if record.get('certification'):
                raise HTTPException(409, 'This renewal has a saved Doctor certification. Its reviewed findings cannot be edited here. Record a new assessment for corrections.')
            worker = self.db.workers.find_one(
                {"_id": record["worker_id"], "organisation_id": org}, session=session
            )
            timestamp = datetime.now(timezone.utc)
            record.update(
                findings=data.findings.model_dump(mode="json"),
                version=record["version"] + 1,
                updated_at=timestamp,
                updated_by=principal["user"]["_id"],
            )
            # Correcting a historic report must not overwrite later patient measurements or renew validity.
            if record.get("data_context") != "classroom" and worker and not worker.get("deleted_at") and worker.get("last_id_renewal_id") == record["_id"]:
                if worker["version"] != data.worker_version:
                    raise HTTPException(
                        409, "The linked worker changed. Reopen this renewal before applying corrections."
                    )
                changes = {"weight": data.findings.weight}
                verify_blood_consistency(
                    worker, data.findings.blood.model_dump() if data.findings.blood else None
                )
                if data.findings.blood:
                    changes["blood"] = data.findings.blood.model_dump()
                self.update_worker(
                    principal, worker, changes, session, request_id, "renewal_corrected", timestamp
                )
            self.db.renewals.replace_one({"_id": record["_id"]}, record, session=session)
            self.service.audit(
                session,
                "renewal.updated",
                principal["user"]["_id"],
                org,
                record["_id"],
                request_id,
                metadata={"version": record["version"], "changed_fields": ["findings"]},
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
                    "worker.aadhar_no",
                    "handler.name",
                ]
            ]
        days = {}
        if data.date_from:
            days["$gte"] = data.date_from.isoformat()
        if data.date_to:
            days["$lte"] = data.date_to.isoformat()
        if days:
            query["date_of_renewal"] = days
        return query

    def list(self, principal, data):
        result = list(
            self.db.renewals.aggregate(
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
            self.db.renewals.find(self.filters(principal, data))
            .sort([("created_at", -1), ("_id", -1)])
            .limit(10001)
        )
        if len(records) > 10000:
            raise HTTPException(422, "Narrow the filters to export at most 10,000 renewals")
        headers = [
            "Renewal ID",
            "Worker name",
            "Father's name",
            "Employee ID",
            "Renewal date",
            "Previous renewal date",
            "Valid through",
            "General condition",
            "Pulse",
            "Systolic BP",
            "Diastolic BP",
            "SpO2",
            "Height (cm)",
            "Weight (kg)",
            "Blood group",
            "Rh",
            "Vertigo",
            "Vision",
            "Remarks",
            "Handler",
            "Review flags",
            "Record type",
        ]
        return xlsx(
            headers,
            [
                [
                    r["number"],
                    *[r["worker"].get(k) for k in ["name", "fathers_name", "employee_id"]],
                    r["date_of_renewal"],
                    r["previous_renewal_date"],
                    r["valid_until"],
                    *[
                        r["findings"][k]
                        for k in [
                            "general_condition",
                            "pulse",
                            "systolic",
                            "diastolic",
                            "spo2",
                            "height",
                            "weight",
                        ]
                    ],
                    (r["findings"]["blood"] or {}).get("group"),
                    (r["findings"]["blood"] or {}).get("rh_factor"),
                    r["findings"]["vertigo_test_passed"],
                    "Recorded" if r["findings"]["vision"] else "Not Done",
                    r["findings"]["remarks"],
                    r["handler"]["name"],
                    "; ".join(renewal_flags(r["findings"])),
                    "Generated sample" if r.get("data_context") == "classroom" else "Clinical",
                ]
                for r in records
            ],
        )
