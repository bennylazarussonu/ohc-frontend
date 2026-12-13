"""Tenant-owned, versioned pre-employment workflow with transactional audit."""

from .wording_templates import snapshot_wording
import re
from datetime import datetime, timezone
from math import sqrt

from bson import ObjectId
from fastapi import HTTPException
from pymongo import ReturnDocument

from .classroom_renewals import preemployment_prefill, setup_for
from .documents import PreEmploymentDocument, persisted
from .exports import xlsx
from .id_validity import add_months
from .preemployment_schemas import Vision, Vitals
from .worker_identity import enforce
from .worker_schemas import WorkerCreate, clinical_today
from .workers import verify_blood_consistency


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
            }
        },
        "id": str(record["_id"]),
        "created_at": record["created_at"].isoformat(),
        "updated_at": record["updated_at"].isoformat(),
    }


class PreEmployment:
    def __init__(self, service):
        self.service, self.db = service, service.db

    @staticmethod
    def query(principal):
        return {"organisation_id": principal["membership"]["organisation_id"]}

    def get(self, principal, target, session=None):
        if not ObjectId.is_valid(target):
            raise HTTPException(404, "Examination not found")
        record = self.db.preemployment.find_one(
            {**self.query(principal), "_id": ObjectId(target)},
            session=session,
        )
        if not record:
            raise HTTPException(404, "Examination not found")
        return record

    def classroom_prefill(self, principal, target):
        record = self.get(principal, target)
        if record["status"] != "On-Going":
            return None
        # The configured draft belongs to the worker, not to this examination.
        # Existing candidate records do not yet have a worker link, so they do
        # not receive a generated draft.
        worker_id = record.get("source_worker_id")
        if not worker_id or not ObjectId.is_valid(str(worker_id)):
            return None
        return preemployment_prefill(self.db, record["organisation_id"], {"_id": ObjectId(str(worker_id))})

    def filters(self, principal, data):
        query = self.query(principal)
        if data.tab in {"exam", "ready"}:
            query["status"] = "On-Going"
            if data.tab == "ready":
                query.update({"vitals_status": "Done", "vision_status": "Done"})
            else:
                query["$or"] = [{"vitals_status": "Not Done"}, {"vision_status": "Not Done"}]
        elif data.tab != "all":
            query["status"] = {
                "fit": "Declared Fit",
                "unfit": "Declared Unfit",
                "cancelled": "Cancelled",
            }.get(data.tab, "Declared Fit")
        if data.tab.startswith("blood_"):
            query["blood_status"] = "Done" if data.tab == "blood_completed" else "Not Done"
        if data.search.strip():
            search = re.escape(data.search.strip())
            query["$and"] = [
                {
                    "$or": [
                        {"candidate." + key: {"$regex": search, "$options": "i"}}
                        for key in ["name", "employee_id", "aadhar_no", "fathers_name"]
                    ]
                    + (
                        [{"number": int(data.search)}]
                        if data.search.isdecimal() and int(data.search) <= 9223372036854775807
                        else []
                    )
                }
            ]
        dates = {}
        if data.date_from:
            dates["$gte"] = data.date_from.isoformat()
        if data.date_to:
            dates["$lte"] = data.date_to.isoformat()
        if dates:
            query["date_of_examination"] = dates
        return query

    def export(self, principal, data):
        rows = list(
            self.db.preemployment.find(self.filters(principal, data))
            .sort([("created_at", -1), ("_id", -1)])
            .limit(10001)
        )
        if len(rows) > 10000:
            raise HTTPException(422, "Narrow the dates or search to export at most 10,000 examinations")
        headers = [
            "ID",
            "Name",
            "Employee ID",
            "Father's Name",
            "Aadhaar",
            "DOB",
            "Age at registration",
            "Gender",
            "Phone",
            "Designation",
            "Agency",
            "Joining date",
            "Residence",
            "Identification marks",
            "Examination date",
            "Status",
            "Vitals",
            "Vision",
            "Blood status",
            "Blood group",
            "Rh",
            "Examiner",
            "Registration No",
            "Clinical impression",
            "Recommendation",
        ]
        return xlsx(
            headers,
            [
                [
                    r["number"],
                    *[
                        r["candidate"].get(k)
                        for k in [
                            "name",
                            "employee_id",
                            "fathers_name",
                            "aadhar_no",
                            "dob",
                            "age",
                            "gender",
                            "phone_no",
                            "designation",
                            "contractor_name",
                            "date_of_joining",
                            "residence",
                        ]
                    ],
                    "; ".join(r["candidate"]["identification_marks"]),
                    r["date_of_examination"],
                    r["status"],
                    r["vitals_status"],
                    r["vision_status"],
                    r["blood_status"],
                    (r.get("blood") or {}).get("group"),
                    (r.get("blood") or {}).get("rh_factor"),
                    (r.get("examiner") or {}).get("name"),
                    (r.get("examiner") or {}).get("regn_no"),
                    (r.get("findings") or {}).get("clinical_impression"),
                    (r.get("findings") or {}).get("final_recommendation"),
                ]
                for r in rows
            ],
        )

    def list(self, principal, data):
        query = self.filters(principal, data)
        result = list(
            self.db.preemployment.aggregate(
                [
                    {"$match": query},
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
            "items": [public(x) for x in result["items"]],
            "total": result["count"][0]["total"] if result["count"] else 0,
            "page": data.page,
            "page_size": data.page_size,
        }

    def create(self, principal, data, request_id):
        def action(session):
            org = self.service.organisation_lock(principal, session, ["ADMIN", "DOCTOR", "EMPLOYEE"])
            worker_id = getattr(data, "worker_id", None)
            candidate = getattr(data, "candidate", data)
            worker = None
            if worker_id:
                worker = self.service.workers.get(principal, worker_id, session)
                if worker["version"] != data.worker_version:
                    raise HTTPException(409, "Worker details changed. Select the worker again before starting.")
                ongoing = self.db.preemployment.find_one({"organisation_id": org, "source_worker_id": worker_id, "status": "On-Going"}, session=session)
                if ongoing:
                    return public(ongoing)
                if worker.get("preemployment_id") or worker.get("last_id_renewal_date"):
                    raise HTTPException(409, "This worker already has a completed examination. Use ID Renewal for the next examination.")
            enforce(self.service, principal, candidate.model_dump(mode='json'), candidate.identity_review,
                    session=session, existing=worker)
            timestamp = datetime.now(timezone.utc)
            actor = principal["user"]["_id"]
            counter = self.db.counters.find_one_and_update(
                {"_id": f"preemployment:{org}"},
                {"$inc": {"value": 1}},
                upsert=True,
                return_document=ReturnDocument.AFTER,
                session=session,
            )
            record = persisted(
                PreEmploymentDocument,
                **snapshot_wording(self.service, principal, 'preemployment', session),
                organisation_id=org,
                number=counter["value"],
                candidate=candidate.model_dump(mode="json"),
                source_worker_id=worker_id,
                date_of_examination=clinical_today().isoformat(),
                created_at=timestamp,
                updated_at=timestamp,
                created_by=actor,
                updated_by=actor,
            )
            self.db.preemployment.insert_one(record, session=session)
            self.service.audit(
                session,
                "preemployment.created",
                actor,
                org,
                record["_id"],
                request_id,
                metadata={"number": record["number"], "version": 1},
            )
            return public(record)

        return self.service.transact(action)

    def finalize(self, principal, target, data, request_id):
        def action(session):
            org = self.service.organisation_lock(principal, session, ["ADMIN", "DOCTOR"])
            record = self.get(principal, target, session)
            self.check_version(record, data.version)
            if (
                record["status"] != "On-Going"
                or record["vitals_status"] != "Done"
                or record["vision_status"] != "Done"
            ):
                raise HTTPException(409, "Complete both examination stations before medical review")
            if not ObjectId.is_valid(data.examiner_id):
                raise HTTPException(422, "Select an available medical examiner")
            doctor = self.db.doctors.find_one(
                {"_id": ObjectId(data.examiner_id), "organisation_id": org}, session=session
            )
            if (
                not doctor
                or not self.db.users.find_one(
                    {"_id": doctor["user_id"], "active": True, "kind": "organisation"}, session=session
                )
                or not self.db.memberships.find_one(
                    {"user_id": doctor["user_id"], "organisation_id": org, "role": "DOCTOR", "active": True},
                    session=session,
                )
            ):
                raise HTTPException(422, "Select an available medical examiner")
            if principal["membership"]["role"] == "DOCTOR" and doctor["user_id"] != principal["user"]["_id"]:
                raise HTTPException(403, "Doctors must certify using their own examiner identity")
            timestamp = datetime.now(timezone.utc)
            candidate = data.candidate.model_dump(mode="json")
            if 'identification_body_marks' not in data.candidate.model_fields_set:
                candidate['identification_body_marks'] = [mark for mark in record['candidate'].get('identification_body_marks', [])
                    if mark['text_index'] < len(candidate['identification_marks'])
                    and candidate['identification_marks'][mark['text_index']] == mark['description']]
            record.update(
                candidate=candidate,
                findings=data.findings.model_dump(),
                examiner={
                    "id": str(doctor["_id"]),
                    **{key: doctor[key] for key in ["name", "qualification", "designation", "regn_no"]},
                },
                fitness=data.fitness,
                status="Declared " + data.fitness,
                finalized_at=timestamp.isoformat(),
            )
            if data.fitness == "Fit":
                demographics = {key: value for key, value in record["candidate"].items() if key not in {"age", "shared_phone_reason"}}
                worker = self.db.workers.find_one(
                    {"organisation_id": org, **({"_id": ObjectId(record["source_worker_id"])} if record.get("source_worker_id") else {"preemployment_id": record["_id"]})},
                    session=session,
                )
                existing = worker is not None
                if worker and worker.get("deleted_at"):
                    raise HTTPException(
                        409, "Linked worker was removed. Ask an administrator to review before certification."
                    )
                if record.get("source_worker_id") and not worker:
                    raise HTTPException(409, "The registered worker is no longer available. Ask an administrator to review the record.")
                if not worker:
                    worker = self.service.workers.create_in_session(
                        principal,
                        WorkerCreate(
                            **{
                                **demographics,
                                "weight": record["vitals"]["weight"],
                                "creation_source": "preemployment",
                            }
                        ),
                        session,
                        request_id,
                    )
                else:
                    enforce(self.service, principal, candidate, data.candidate.identity_review,
                            session=session, existing=worker)
                renewal = clinical_today()
                expiry = add_months(renewal)
                self.db.workers.update_one(
                    {"_id": worker["_id"]},
                    {
                        "$set": {
                            "last_id_renewal_date": renewal.isoformat(),
                            "id_valid_until": expiry.isoformat(),
                            "id_status": "Active",
                            "preemployment_id": record["_id"],
                            "updated_at": timestamp,
                            "updated_by": principal["user"]["_id"],
                        },
                        **({"$inc": {"version": 1}} if existing else {}),
                    },
                    session=session,
                )
                record["worker_id"] = str(worker["_id"])
                self.service.audit(
                    session,
                    "worker.preemployment_fit",
                    principal["user"]["_id"],
                    org,
                    worker["_id"],
                    request_id,
                    metadata={
                        "version": worker["version"] + int(existing),
                        "changed_fields": ["last_id_renewal_date", "id_valid_until", "preemployment_id"],
                    },
                )
            return self.save(principal, record, session, request_id, "finalized")

        return self.service.transact(action)

    def blood(self, principal, target, data, request_id):
        def action(session):
            self.service.organisation_lock(principal, session, ["ADMIN", "DOCTOR", "EMPLOYEE"])
            record = self.get(principal, target, session)
            self.check_version(record, data.version)
            if record["status"] != "Declared Fit" or record["blood_status"] != "Not Done":
                raise HTTPException(409, "Blood group can be completed once for a declared Fit examination")
            worker = self.db.workers.find_one(
                {"_id": ObjectId(record["worker_id"]), **self.service.workers.query(principal)},
                session=session,
            )
            if not worker:
                raise HTTPException(
                    409, "Linked worker is no longer active. Ask an administrator to review the record."
                )
            blood = data.blood.model_dump()
            verify_blood_consistency(worker, blood)
            actor = principal["user"]["_id"]
            self.db.workers.update_one(
                {"_id": worker["_id"]},
                {
                    "$set": {"blood": blood, "updated_at": datetime.now(timezone.utc), "updated_by": actor},
                    "$inc": {"version": 1},
                },
                session=session,
            )
            self.service.audit(
                session,
                "worker.blood_completed",
                actor,
                worker["organisation_id"],
                worker["_id"],
                request_id,
                metadata={"version": worker["version"] + 1, "changed_fields": ["blood"]},
            )
            record.update(blood=blood, blood_status="Done")
            return self.save(principal, record, session, request_id, "blood_completed")

        return self.service.transact(action)

    @staticmethod
    def check_version(record, version):
        if record["version"] != version:
            raise HTTPException(409, "This examination changed. Reopen it and compare your changes.")

    def save(self, principal, record, session, request_id, operation):
        record.update(
            version=record["version"] + 1,
            updated_at=datetime.now(timezone.utc),
            updated_by=principal["user"]["_id"],
        )
        self.db.preemployment.replace_one({"_id": record["_id"]}, record, session=session)
        self.service.audit(
            session,
            "preemployment." + operation,
            principal["user"]["_id"],
            record["organisation_id"],
            record["_id"],
            request_id,
            metadata={"version": record["version"], "status": record["status"]},
        )
        return public(record)

    def change(self, principal, target, data, kind, request_id):
        def action(session):
            org = self.service.organisation_lock(principal, session, ["ADMIN", "DOCTOR", "EMPLOYEE"])
            record = self.get(principal, target, session)
            if record["version"] != data.version:
                raise HTTPException(409, "This examination changed. Reopen it and compare your changes.")
            if kind in {"vitals", "vision", "examination"}:
                if record["status"] != "On-Going":
                    raise HTTPException(409, "Only ongoing examinations can be changed at stations")
                worker_id = record.get("source_worker_id")
                sample_context = bool(
                    worker_id
                    and ObjectId.is_valid(str(worker_id))
                    and setup_for(self.db, record["organisation_id"], ObjectId(str(worker_id)))
                )
                if (sample_context or kind == "examination") and not data.reviewed:
                    raise HTTPException(422, "Review the prefilled findings before saving this station")
                # Both sections are validated before entering the transaction. One versioned
                # replacement commits both, so a failed save cannot leave half an examination.
                sections = {"vitals": data.vitals.model_dump(), "vision": data.vision.model_dump()} if kind == "examination" else {kind: data.model_dump(exclude={"version", "reviewed"})}
                for station, values in sections.items():
                    if station == "vitals":
                        values = Vitals(**values).model_dump()
                        values.update(
                            bmi=round(values["weight"] / (values["height"] / 100) ** 2, 2),
                            body_surface_area=round(sqrt(values["height"] * values["weight"] / 3600), 2),
                            chest_expansion=round(values["chest_inspiration"] - values["chest_expiration"], 2)
                            if values["chest_inspiration"] is not None else None,
                        )
                    else:
                        values = Vision(**values).model_dump()
                    record.update({station: values, station + "_status": "Done"})
                if sample_context:
                    record["data_context"] = "classroom"
            else:
                operation = data.action
                status = record["status"]
                if operation == "cancel" and status == "On-Going":
                    record["status"] = "Cancelled"
                elif operation == "restore" and status == "Cancelled":
                    record["status"] = "On-Going"
                elif (
                    operation == "return"
                    and status == "On-Going"
                    and record["vitals_status"] == record["vision_status"] == "Done"
                ):
                    record.update(vitals_status="Not Done", vision_status="Not Done")
                else:
                    raise HTTPException(
                        409, "This action is not available for the current examination status"
                    )
            record.update(
                version=record["version"] + 1,
                updated_at=datetime.now(timezone.utc),
                updated_by=principal["user"]["_id"],
            )
            self.db.preemployment.replace_one({"_id": record["_id"]}, record, session=session)
            self.service.audit(
                session,
                "preemployment." + (data.action if kind == "action" else kind + "_saved"),
                principal["user"]["_id"],
                org,
                record["_id"],
                request_id,
                metadata={"version": record["version"], "status": record["status"]},
            )
            return public(record)

        return self.service.transact(action)
