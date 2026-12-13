"""Transactional OPD and prescription history, replacing the legacy split writes."""

import hashlib
import re
from datetime import datetime, timezone

from bson import ObjectId
from fastapi import HTTPException
from pymongo import ReturnDocument

from .access_control import allows, is_configured, require_action
from .classroom_renewals import setup_for as classroom_setup
from .documents import OPDDocument, persisted
from .exports import xlsx
from .opd_schemas import PrescriptionRow
from .prescription_state import assign_ids, progress
from .prescription_state import rows as prescription_rows
from .wording_templates import snapshot_wording
from .worker_schemas import WorkerCreate, clinical_today
from .workers import public as worker_public

NEW_DIRECTION_FIELDS = {'dose', 'dose_unit', 'quantity', 'instructions', 'saved_directions_version', 'directions_reviewed'}
NEW_CLINICAL_FIELDS = {'height', 'height_reference', 'vitals_entry_mode'}


def row_payload(row):
    return row.model_dump(mode='json', exclude=NEW_DIRECTION_FIELDS - row.model_fields_set)


def payload_fingerprint(data):
    # Old, still-open browsers must retain their exact pre-release retry identity.
    exclude = {'prescriptions': {i: NEW_DIRECTION_FIELDS - row.model_fields_set for i, row in enumerate(data.prescriptions)}}
    exclude.update({key: True for key in NEW_CLINICAL_FIELDS - data.model_fields_set})
    if 'treating_doctor_id' not in data.model_fields_set:
        exclude['treating_doctor_id'] = True
    return hashlib.sha256(data.model_dump_json(exclude=exclude).encode()).hexdigest()


def reviewed_context(principal, data, sample):
    """An explicit clinician verification can release this encounter from sample mode."""
    if data.clinical_reviewed:
        require_action(principal, 'opd:complete')
        if principal['membership']['role'] not in ('ADMIN', 'DOCTOR') or data.status != 'Finished':
            raise HTTPException(403, 'A Doctor or Administrator must complete the clinical review.')
        if data.classroom:
            raise HTTPException(422, 'Clinical verification cannot also mark this visit as a sample.')
        return 'clinical'
    if data.classroom != sample:
        raise HTTPException(409, 'Reopen this record and review its readings before saving.')
    return 'classroom' if sample else 'clinical'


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
                "treating_doctor_id",
                "fulfilments",
            }
        },
        "id": str(record["_id"]),
        "worker_id": str(record["worker_id"]),
        "treating_doctor_id": str(record["treating_doctor_id"]) if record.get('treating_doctor_id') else None,
        "created_at": record["created_at"].isoformat(),
        "updated_at": record["updated_at"].isoformat(),
        "prescriptions": prescription_rows(record),
        "dispensing": progress(record),
    }


class OPD:
    def __init__(self, service):
        self.service, self.db = service, service.db

    @staticmethod
    def query(principal):
        return {"organisation_id": principal["membership"]["organisation_id"]}

    def get(self, principal, target, session=None):
        if not ObjectId.is_valid(target):
            raise HTTPException(404, "OPD record not found")
        record = self.db.opd.find_one({**self.query(principal), "_id": ObjectId(target)}, session=session)
        if not record:
            raise HTTPException(404, "OPD record not found")
        if principal["membership"]["role"] == "EMPLOYEE" and record["created_by"] != principal["user"]["_id"] and not (is_configured(principal['membership']) and allows(principal, 'opd:reports')):
            raise HTTPException(404, "OPD record not found")
        record["prescriptions"] = prescription_rows(record)
        return record

    def doctor(self, principal, target, session=None):
        role = principal["membership"]["role"]
        if role != 'DOCTOR' and target is None:
            if role != 'ADMIN':
                return None
            try:
                return self.service.doctors.get(principal, own=True, session=session)
            except HTTPException as error:
                if error.status_code == 404:
                    return None
                raise
        doctor = self.service.doctors.get(
            principal, own=role == "DOCTOR", target=None if role == "DOCTOR" else target, session=session
        )
        if role == "DOCTOR" and target is not None and doctor["id"] != target:
            raise HTTPException(
                403, "Doctors can record encounters only under their own linked doctor profile"
            )
        if not doctor["available"]:
            raise HTTPException(409, "Select an available treating doctor")
        return doctor

    @staticmethod
    def clinical(data, previous=None):
        result = data.model_dump(
            mode="json",
            include={
                "presenting_complaint",
                "exam_findings_and_clinical_notes",
                "weight",
                "temperature",
                "heart_rate",
                "blood_pressure",
                "spo2",
                "diagnosis",
                "investigations_recommended",
                "further_advice",
                "referral_advice",
                *NEW_CLINICAL_FIELDS,
            },
        )
        previous = previous or {}
        if 'height' not in data.model_fields_set:
            for key in ['height', 'height_reference']:
                result[key] = previous.get(key)
        if 'vitals_entry_mode' not in data.model_fields_set:
            result['vitals_entry_mode'] = previous.get('vitals_entry_mode', 'manual')
        result['bmi'] = round(result['weight'] / (result['height'] / 100) ** 2, 2) if result.get('height') else None
        return result

    def rows(self, principal, data, session, previous=(), fulfilments=None):
        """Freeze catalogue selections into the encounter without making history depend on the master."""

        rows = [row_payload(row) for row in data.prescriptions]
        for row in rows:
            prior = next((old for old in previous if old.get('id') == row.get('id') and old.get('medicine_id') == row.get('medicine_id')
                          and old.get('medicine_name') == row.get('medicine_name')), None)
            if prior and not (NEW_DIRECTION_FIELDS & row.keys()):
                if prior.get('dose') is not None and (prior.get('frequency'), prior.get('days')) != (row.get('frequency'), row.get('days')):
                    raise HTTPException(409, 'This prescription has dose details from the updated editor. Refresh before changing its directions.')
                row.update({key: prior[key] for key in NEW_DIRECTION_FIELDS if key in prior})
            if not row["medicine_id"]:
                continue
            # Corrections preserve a previously selected medicine's identity and brand.
            # Changing the selection/name/brand explicitly validates a fresh master choice.
            saved = next(
                (
                    old
                    for old in previous
                    if old.get("medicine_id") == row["medicine_id"]
                    and old["medicine_name"] == row["medicine_name"]
                    and old["brand"].casefold() == row["brand"].casefold()
                ),
                None,
            )
            if saved:
                # The clinician's validated dose unit belongs to this visit. A catalogue
                # default must neither block a correction nor rewrite its directions.
                row["medicine_name"], row["brand"] = saved["medicine_name"], saved["brand"]
                continue
            medicine = self.service.medicines.get(principal, row["medicine_id"], session=session)
            row["medicine_name"] = medicine["drug_name_and_dose"]
            # PrescriptionRow validates the supplied dose/unit pair. The master is
            # an optional editor default, not a prerequisite for prescribing.
            brands = {brand.casefold(): brand for brand in medicine["brands"]}
            if row["brand"] and row["brand"].casefold() not in brands:
                raise HTTPException(422, "Select one of the catalogue brands for the selected medicine")
            if row["brand"]:
                row["brand"] = brands[row["brand"].casefold()]
        return assign_ids(rows, previous, fulfilments)

    def create(self, principal, data, request_id):
        if data.prescriptions:
            require_action(principal, 'opd:prescribe')
        if data.status == 'Finished':
            require_action(principal, 'opd:complete')
        if data.new_worker:
            require_action(principal, 'workers:create')
        fingerprint = payload_fingerprint(data)

        def action(session):
            org = self.service.organisation_lock(principal, session, ["ADMIN", "DOCTOR", "EMPLOYEE"])
            actor, role = principal["user"]["_id"], principal["membership"]["role"]
            existing = self.db.opd.find_one(
                {"organisation_id": org, "request_key": str(data.request_key)}, session=session
            )
            if existing:
                if existing["created_by"] != actor or existing["payload_fingerprint"] != fingerprint:
                    raise HTTPException(
                        409,
                        "This OPD was already saved with different details. Open its report to review or correct it.",
                    )
                return public(existing)
            if role != "EMPLOYEE" and data.status != "Finished" and data.treating_doctor_id and not is_configured(principal['membership']):
                raise HTTPException(422, "Admin and Doctor entries are saved as Finished")
            if data.worker_id:
                worker = self.service.workers.get(principal, data.worker_id, session)
                if worker["version"] != data.worker_version:
                    raise HTTPException(
                        409, "This worker changed. Reload worker details before saving the OPD."
                    )
            else:
                worker = self.service.workers.create_in_session(
                    principal,
                    WorkerCreate(**{**data.new_worker.model_dump(mode="json"), "creation_source": "opd"}),
                    session,
                    request_id,
                )
            sample = bool(classroom_setup(self.db, org, worker['_id'], session))
            context = reviewed_context(principal, data, sample)
            doctor = self.doctor(principal, data.treating_doctor_id, session)
            if doctor is None and data.status == 'Finished':
                raise HTTPException(422, 'Select an available treating doctor to finish this consultation.')
            from .opd_height import validate_height
            validate_height(self.service, principal, worker, data, clinical_today().isoformat(), session=session)
            timestamp = datetime.now(timezone.utc)
            counter = self.db.counters.find_one_and_update(
                {"_id": f"opd:{org}"},
                {"$inc": {"value": 1}},
                upsert=True,
                return_document=ReturnDocument.AFTER,
                session=session,
            )
            record = persisted(
                OPDDocument,
                **snapshot_wording(self.service, principal, 'opd', session),
                organisation_id=org,
                number=counter["value"],
                worker_id=worker["_id"],
                worker=worker_public(self.service.workers.duplicates([worker], session)[0]),
                treating_doctor_id=ObjectId(doctor["id"]) if doctor else None,
                treating_doctor=doctor or {},
                request_key=str(data.request_key),
                payload_fingerprint=fingerprint,
                status=data.status,
                encounter_date=clinical_today().isoformat(),
                clinical=self.clinical(data),
                data_context=context,
                prescriptions=self.rows(principal, data, session),
                handler={
                    "id": str(actor),
                    "name": principal["user"]["name"],
                    "username": principal["user"]["username"],
                    "role": role,
                },
                created_at=timestamp,
                updated_at=timestamp,
                created_by=actor,
                updated_by=actor,
            )
            record["dispensing_status"] = progress(record)["status"]
            self.db.opd.insert_one(record, session=session)
            self.service.audit(
                session,
                "opd.created",
                actor,
                org,
                record["_id"],
                request_id,
                metadata={
                    "number": record["number"],
                    "status": record["status"],
                    "prescriptions": len(record["prescriptions"]),
                    "clinical_reviewed": data.clinical_reviewed,
                    "data_context": context,
                },
            )
            return public(record)

        return self.service.transact(action)

    def update(self, principal, target, data, request_id):
        require_action(principal, 'opd:complete')
        # Removing an old prescription is also a prescription change.
        if is_configured(principal['membership']) and not allows(principal, 'opd:prescribe'):
            original = self.get(principal, target)
            previous = [PrescriptionRow.model_validate(row).model_dump(mode='json') for row in prescription_rows(original)]
            if [row.model_dump(mode='json') for row in data.prescriptions] != previous:
                raise HTTPException(403, 'Prescription changes require prescribing access.')
        def action(session):
            org = self.service.organisation_lock(principal, session, ["ADMIN", "DOCTOR"])
            record = self.get(principal, target, session)
            require_action(principal, 'opd:consult' if record['status'] == 'For Consultation' else 'opd:update')
            previous_context = record.get('data_context', 'clinical')
            context = reviewed_context(principal, data, previous_context == 'classroom')
            if record["version"] != data.version:
                raise HTTPException(409, "This OPD changed. Reopen it and compare your corrections.")
            if record['status'] == 'For Consultation':
                selected = data.treating_doctor_id or (str(record['treating_doctor_id']) if record.get('treating_doctor_id') else None)
                doctor = self.doctor(principal, data.treating_doctor_id if principal['membership']['role'] == 'DOCTOR' else selected, session)
                if doctor is None:
                    raise HTTPException(422, 'Select an available treating doctor to finish this consultation.')
                record.update(treating_doctor_id=ObjectId(doctor['id']), treating_doctor=doctor)
            elif data.treating_doctor_id and data.treating_doctor_id != str(record.get('treating_doctor_id')):
                raise HTTPException(422, 'The treating doctor is retained with this completed consultation.')
            from .opd_height import validate_height
            worker = self.service.workers.get(principal, str(record['worker_id']), session)
            validate_height(self.service, principal, worker, data, record['encounter_date'], previous=record['clinical'], session=session)
            record.update(
                clinical=self.clinical(data, previous=record['clinical']),
                data_context=context,
                prescriptions=self.rows(
                    principal,
                    data,
                    session,
                    previous=record["prescriptions"],
                    fulfilments=record.get("fulfilments"),
                ),
                status="Finished",
                version=record["version"] + 1,
                updated_at=datetime.now(timezone.utc),
                updated_by=principal["user"]["_id"],
            )
            for row in record["prescriptions"]:
                entry = record.get("fulfilments", {}).get(row["id"])
                if entry:
                    previous = entry["prescription"]
                    if any(previous.get(key) != row.get(key) for key in ['frequency', 'days', 'dose', 'dose_unit', 'quantity']):
                        entry.pop("manual_target_units", None)
                    entry["prescription"] = row
            record["dispensing_status"] = progress(record)["status"]
            self.db.opd.replace_one({"_id": record["_id"]}, record, session=session)
            self.service.audit(
                session,
                "opd.updated",
                principal["user"]["_id"],
                org,
                record["_id"],
                request_id,
                metadata={
                    "number": record["number"],
                    "version": record["version"],
                    "status": "Finished",
                    "prescriptions": len(record["prescriptions"]),
                    "clinical_reviewed": data.clinical_reviewed,
                    "previous_data_context": previous_context,
                    "data_context": context,
                },
            )
            return public(record)

        return self.service.transact(action)

    def filters(self, principal, data, status=None):
        query = {**self.query(principal), **({"status": status} if status else {})}
        search = data.search.strip()
        if search:
            pattern = re.escape(search)
            query["$or"] = [
                {key: {"$regex": pattern, "$options": "i"}}
                for key in [
                    "worker.name",
                    "worker.employee_id",
                    "worker.fathers_name",
                    "worker.aadhar_no",
                    "worker.phone_no",
                    "worker.designation",
                    "clinical.presenting_complaint",
                    "handler.name",
                    "handler.username",
                ]
            ]
            if search.isdecimal() and int(search) <= 9223372036854775807:
                query["$or"].append({"number": int(search)})
        if data.date_from or data.date_to:
            query["encounter_date"] = {}
            if data.date_from:
                query["encounter_date"]["$gte"] = data.date_from.isoformat()
            if data.date_to:
                query["encounter_date"]["$lte"] = data.date_to.isoformat()
        return query

    def list(self, principal, data, status="Finished"):
        result = list(
            self.db.opd.aggregate(
                [
                    {"$match": self.filters(principal, data, status)},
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
            "items": [public(row) for row in result["items"]],
            "total": result["count"][0]["total"] if result["count"] else 0,
            "page": data.page,
            "page_size": data.page_size,
        }

    def suggestions(self, principal, data):
        field = "clinical.presenting_complaint" if data.field == "complaint" else "clinical.diagnosis"
        pattern = re.escape(data.query)
        rows = list(
            self.db.opd.aggregate(
                [
                    {
                        "$match": {
                            **self.query(principal),
                            "status": "Finished",
                            "data_context": {"$ne": "classroom"},
                            field: {"$regex": pattern, "$options": "i"},
                        }
                    },
                    {"$group": {"_id": f"${field}", "latest": {"$max": "$created_at"}}},
                    {"$sort": {"latest": -1, "_id": 1}},
                    {"$limit": 10},
                ]
            )
        )
        return [row["_id"] for row in rows if row["_id"].strip()]

    def template(self, principal, field, value):
        key = "clinical.presenting_complaint" if field == "complaint" else "clinical.diagnosis"
        record = self.db.opd.find_one(
            {**self.query(principal), "status": "Finished", "data_context": {"$ne": "classroom"}, key: value},
            sort=[("created_at", -1), ("_id", -1)],
        )
        return [] if not record else record["prescriptions"]

    def history(self, principal, worker_id, data):
        if not ObjectId.is_valid(worker_id):
            raise HTTPException(404, "Worker not found")
        # Apply worker scope in Mongo rather than filter an already-paged history result.
        query = self.filters(principal, data, None) | {"worker_id": ObjectId(worker_id)}
        rows = list(
            self.db.opd.find(query)
            .sort([("created_at", -1), ("_id", -1)])
            .skip((data.page - 1) * data.page_size)
            .limit(data.page_size)
        )
        return {
            "items": [public(row) for row in rows],
            "total": self.db.opd.count_documents(query),
            "page": data.page,
            "page_size": data.page_size,
        }

    def export(self, principal, data):
        records = list(
            self.db.opd.find(self.filters(principal, data, None if data.status == "all" else data.status))
            .sort([("created_at", -1), ("_id", -1)])
            .limit(10001)
        )
        if len(records) > 10000:
            raise HTTPException(422, "Narrow the filters to export at most 10,000 OPD records")
        return xlsx(
            [
                "OPD ID",
                "Worker",
                "Employee ID",
                "Date",
                "Complaint",
                "Diagnosis",
                "Treating doctor",
                "Handled by",
                "Prescription rows",
                "Record type",
            ],
            [
                [
                    r["number"],
                    r["worker"].get("name"),
                    r["worker"].get("employee_id"),
                    r["created_at"].date().isoformat(),
                    r["clinical"]["presenting_complaint"],
                    r["clinical"]["diagnosis"],
                    r.get('treating_doctor', {}).get('name', 'Awaiting Doctor'),
                    r["handler"]["name"],
                    len(r["prescriptions"]),
                    "Generated sample" if r.get("data_context") == "classroom" else "Clinical",
                ]
                for r in records
            ],
        )
