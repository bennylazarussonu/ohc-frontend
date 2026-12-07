"""Organisation-owned clinical register. Patient demographics never create login accounts."""

import re
from datetime import datetime, timedelta, timezone

from bson import ObjectId
from fastapi import HTTPException
from pydantic import ValidationError
from pymongo import ReturnDocument

from .documents import WorkerDocument, persisted
from .id_validity import RENEWAL_WINDOW_DAYS, VALIDITY_MONTHS, eligibility, valid_until
from .worker_identity import enforce, identity
from .worker_schemas import WorkerCreate, clinical_today

SEARCH_FIELDS = ["name", "employee_id", "fathers_name", "aadhar_no", "phone_no"]
DEMOGRAPHICS = set(WorkerCreate.model_fields) - {"creation_source", "identity_review", "shared_phone_reason"}


def verify_blood_consistency(worker, blood):
    if worker.get("blood") and blood and worker["blood"] != blood:
        raise HTTPException(
            409,
            "Blood group differs from the worker’s recorded group. An Admin must verify and correct the worker record before recording this result.",
        )


def public(worker, today=None):
    today = today or clinical_today()
    expiry_day = valid_until(worker)
    expiry = expiry_day.isoformat() if expiry_day else None
    return {
        "id": str(worker["_id"]),
        "number": worker["number"],
        "version": worker["version"],
        **{key: worker.get(key, []) if key == 'identification_body_marks' else worker[key] for key in DEMOGRAPHICS},
        "creation_source": worker["creation_source"],
        "last_id_renewal_date": worker.get("last_id_renewal_date"),
        "id_valid_until": expiry,
        "id_status": ("Active" if expiry >= today.isoformat() else "Expired")
        if expiry
        else "Not recorded",
        "created_at": worker["created_at"].isoformat(),
        "updated_at": worker["updated_at"].isoformat(),
        "duplicate_aadhaar": worker.get("duplicate_aadhaar", False),
        "identity_review": worker.get("identity_review"),
        "renewal_eligibility": eligibility(worker, today),
    }


class Workers:
    def __init__(self, service):
        self.service, self.db = service, service.db

    @staticmethod
    def query(principal):
        return {"organisation_id": principal["membership"]["organisation_id"], "deleted_at": None}

    def duplicates(self, rows, session=None):
        if not rows:
            return rows
        aadhaars = list({row["aadhar_no"] for row in rows if row["aadhar_no"]})
        counts = (
            {
                row["_id"]: row["count"]
                for row in self.db.workers.aggregate(
                    [
                        {
                            "$match": {
                                "organisation_id": rows[0]["organisation_id"],
                                "deleted_at": None,
                                "aadhar_no": {"$in": aadhaars},
                            }
                        },
                        {"$group": {"_id": "$aadhar_no", "count": {"$sum": 1}}},
                    ],
                    session=session,
                )
            }
            if aadhaars
            else {}
        )
        return [
            {**row, "duplicate_aadhaar": bool(row["aadhar_no"] and counts.get(row["aadhar_no"], 0) > 1)}
            for row in rows
        ]

    def get(self, principal, target, session=None):
        if not ObjectId.is_valid(target):
            raise HTTPException(404, "Worker not found")
        worker = self.db.workers.find_one({**self.query(principal), "_id": ObjectId(target)}, session=session)
        if not worker:
            raise HTTPException(404, "Worker not found")
        return self.duplicates([worker], session)[0]

    def list_pipeline(self, principal, search="", contractor="", validity="all", today=None):
        query = self.query(principal)
        today = today or clinical_today()
        if validity not in {"all", "active", "expired", "eligible", "unrecorded"}:
            raise HTTPException(422, "Choose a supported ID validity filter")
        if contractor.strip():
            query["contractor_name"] = {"$regex": re.escape(contractor.strip()), "$options": "i"}
        validity_stages = []
        if validity != "all":
            # Mongo dateAdd uses the same calendar-month clipping as id_validity.add_months.
            def date_field(name):
                return {"$dateFromString": {"dateString": "$" + name, "onError": None, "onNull": None}}

            expiry = {"$ifNull": [date_field("id_valid_until"), {
                "$dateAdd": {"startDate": date_field("last_id_renewal_date"), "unit": "month", "amount": VALIDITY_MONTHS}
            }]}
            day = datetime.combine(today, datetime.min.time(), timezone.utc)
            conditions = {
                "active": {"_worker_expiry": {"$gte": day}},
                "expired": {"_worker_expiry": {"$lt": day}},
                "eligible": {"$or": [{"_worker_expiry": None}, {"_worker_expiry": {"$lte": day + timedelta(days=RENEWAL_WINDOW_DAYS)}}]},
                "unrecorded": {"_worker_expiry": None},
            }
            validity_stages = [{"$set": {"_worker_expiry": expiry}}, {"$match": conditions[validity]}]
        search = search.strip()
        rank = []
        if "," in search:
            parts = search.split(",")
            if len(parts) > 5:
                raise HTTPException(422, "Use at most five comma-separated search fields")
            for key, value in zip(SEARCH_FIELDS, parts):
                if value.strip():
                    query[key] = {"$regex": re.escape(value.strip()), "$options": "i"}
        elif search:
            escaped = re.escape(search)
            query["$or"] = [{key: {"$regex": escaped, "$options": "i"}} for key in SEARCH_FIELDS]
            rank = [
                {
                    "$set": {
                        "search_rank": {
                            "$switch": {
                                "branches": [
                                    {
                                        "case": {
                                            "$regexMatch": {
                                                "input": {"$ifNull": ["$" + key, ""]},
                                                "regex": escaped,
                                                "options": "i",
                                            }
                                        },
                                        "then": index,
                                    }
                                    for index, key in enumerate(SEARCH_FIELDS)
                                ],
                                "default": 5,
                            }
                        }
                    }
                }
            ]
        return [{"$match": query}, *validity_stages, *rank, {"$sort": {"search_rank": 1, "name": 1, "_id": 1}}]

    def list(self, principal, page, page_size, search="", contractor="", validity="all"):
        today = clinical_today()
        result = list(
            self.db.workers.aggregate(
                [
                    *self.list_pipeline(principal, search, contractor, validity, today),
                    {
                        "$facet": {
                            "items": [{"$skip": (page - 1) * page_size}, {"$limit": page_size}],
                            "count": [{"$count": "total"}],
                        }
                    },
                ]
            )
        )[0]
        return {
            "items": [public(row, today) for row in self.duplicates(result["items"])],
            "total": result["count"][0]["total"] if result["count"] else 0,
            "page": page,
            "page_size": page_size,
        }

    def create_in_session(self, principal, data, session, request_id):
        """Clinical workflow services reuse creation and its audit inside their existing transaction."""
        from .access_control import require_action
        require_action(principal, 'workers:create')
        org_id = self.service.organisation_lock(principal, session, ["ADMIN", "DOCTOR", "EMPLOYEE"])
        proof = enforce(self.service, principal, data.model_dump(mode='json'), data.identity_review, session=session)
        actor = principal["user"]["_id"]
        timestamp = datetime.now(timezone.utc)
        meta = {"created_at": timestamp, "updated_at": timestamp, "created_by": actor, "updated_by": actor}
        counter = self.db.counters.find_one_and_update(
            {"_id": f"worker:{org_id}"},
            {
                "$inc": {"value": 1},
                "$setOnInsert": {"schema_version": 1, "created_at": timestamp, "created_by": actor},
                "$set": {"updated_at": timestamp, "updated_by": actor},
            },
            upsert=True,
            return_document=ReturnDocument.AFTER,
            session=session,
        )
        worker = self.document(org_id, data, counter['value'], meta, proof=proof)
        self.db.workers.insert_one(worker, session=session)
        self.service.audit(
            session,
            "worker.created",
            actor,
            org_id,
            worker["_id"],
            request_id,
            metadata={"number": worker["number"], "version": 1, "creation_source": data.creation_source},
        )
        return worker

    @staticmethod
    def document(org_id, data, number, meta, *, imported=False, proof=None):
        values = data.model_dump(mode='json')
        values.pop('shared_phone_reason', None)
        values['identity_review'] = proof
        if imported:
            values['creation_source'] = 'bulk_import'
        return persisted(WorkerDocument, organisation_id=org_id, number=number, **values, **meta)

    def create_import_in_session(self, principal, rows, session):
        """Caller holds the fresh administrator/org lock; reserve numbers and insert atomically."""
        org_id, actor = principal['membership']['organisation_id'], principal['user']['_id']
        timestamp = datetime.now(timezone.utc)
        meta = {'created_at': timestamp, 'updated_at': timestamp, 'created_by': actor, 'updated_by': actor}
        counter = self.db.counters.find_one_and_update(
            {'_id': f'worker:{org_id}'},
            {'$inc': {'value': len(rows)}, '$setOnInsert': {'schema_version': 1, 'created_at': timestamp, 'created_by': actor}, '$set': {'updated_at': timestamp, 'updated_by': actor}},
            upsert=True, return_document=ReturnDocument.AFTER, session=session,
        )
        first = counter['value'] - len(rows) + 1
        records = [self.document(org_id, data, first + index, meta, imported=True) for index, data in enumerate(rows)]
        for data, record in zip(rows, records):
            record['identity_review'] = enforce(self.service, principal, data.model_dump(mode='json'),
                session=session, exclude=str(record['_id']), extra=records, trusted_import=True, reason=data.shared_phone_reason)
        self.db.workers.insert_many(records, session=session)
        return records

    def create(self, principal, data, request_id):
        def action(session):
            worker = self.create_in_session(principal, data, session, request_id)
            return public(self.duplicates([worker], session)[0])

        return self.service.transact(action)

    def update(self, principal, target, data, request_id):
        changes = data.model_dump(mode="json", exclude_unset=True)
        version = changes.pop("version")
        review = changes.pop('identity_review', None)
        changes.pop('shared_phone_reason', None)
        if not changes:
            raise HTTPException(422, "Provide a demographic change")

        def action(session):
            org_id = self.service.organisation_lock(principal, session, ["ADMIN", "DOCTOR"])
            worker = self.get(principal, target, session)
            worker.pop("duplicate_aadhaar", None)
            if worker["version"] != version:
                raise HTTPException(
                    409,
                    "This worker was changed by someone else. Reopen the record and compare your changes.",
                )
            proof = enforce(self.service, principal, {**worker, **changes}, review, session=session, existing=worker)
            identity_changed = identity(worker) != identity({**worker, **changes})
            if 'identification_marks' in changes and 'identification_body_marks' not in changes:
                # Older clients may edit plain text. Keep only annotations still attached
                # to the identical text at the identical index; never move a point silently.
                changes['identification_body_marks'] = [m for m in worker.get('identification_body_marks', [])
                    if m['text_index'] < len(changes['identification_marks'])
                    and changes['identification_marks'][m['text_index']] == m['description']]
            try:
                WorkerCreate(**{**{key: worker.get(key, []) if key == 'identification_body_marks' else worker[key] for key in DEMOGRAPHICS}, **changes})
            except ValidationError:
                raise HTTPException(422, "Check the worker dates and demographic fields") from None
            changed_fields = sorted(key for key in changes if changes[key] != worker.get(key, [] if key == 'identification_body_marks' else None))
            worker.update(
                changes,
                **({'identity_review': proof} if identity_changed else {}),
                version=version + 1,
                updated_at=datetime.now(timezone.utc),
                updated_by=principal["user"]["_id"],
            )
            self.db.workers.replace_one({"_id": worker["_id"]}, worker, session=session)
            self.service.audit(
                session,
                "worker.updated",
                principal["user"]["_id"],
                org_id,
                worker["_id"],
                request_id,
                metadata={"changed_fields": changed_fields, "version": worker["version"]},
            )
            return public(self.duplicates([worker], session)[0])

        return self.service.transact(action)

    def delete(self, principal, target, version, request_id):
        def action(session):
            org_id = self.service.admin_lock(principal, session)
            worker = self.get(principal, target, session)
            if worker["version"] != version:
                raise HTTPException(
                    409, "This worker was changed by someone else. Reopen the record before deleting."
                )
            timestamp = datetime.now(timezone.utc)
            self.db.workers.update_one(
                {"_id": worker["_id"]},
                {
                    "$set": {
                        "deleted_at": timestamp,
                        "deleted_by": principal["user"]["_id"],
                        "updated_at": timestamp,
                        "updated_by": principal["user"]["_id"],
                        "version": version + 1,
                    }
                },
                session=session,
            )
            self.service.audit(
                session,
                "worker.deleted",
                principal["user"]["_id"],
                org_id,
                worker["_id"],
                request_id,
                metadata={"version": version + 1, "retained_for_history": True},
            )

        self.service.transact(action)
