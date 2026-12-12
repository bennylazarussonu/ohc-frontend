"""Transactional medicine catalogue with safe XLSX preview/import support."""

import re
from datetime import datetime, timezone

from bson import ObjectId
from fastapi import HTTPException
from pydantic import ValidationError
from pymongo import ReturnDocument

from .documents import MedicineDocument, persisted
from .medicine_schemas import MedicineCreate, medicine_key
from .workbooks import workbook_table

MAX_IMPORT_ROWS = 1000


def public(record):
    return {
        "id": str(record["_id"]),
        "number": record["number"],
        "version": record["version"],
        "drug_name_and_dose": record["drug_name_and_dose"],
        "dose_unit": record.get("dose_unit", ""),
        "category": record["category"],
        "sub_category": record["sub_category"],
        "brands": record["brands"],
        "route_of_administration": record["route_of_administration"],
        "frequency": record["frequency"],
        "frequency_description": record["frequency_description"],
        "archived": record.get("archived_at") is not None,
        "created_at": record["created_at"].isoformat(),
        "updated_at": record["updated_at"].isoformat(),
    }


def heading(value: str) -> str | None:
    key = re.sub(r"[^a-z0-9]", "", value.casefold())
    direct = {
        "drugnameanddose": "drug_name_and_dose",
        "medicine": "drug_name_and_dose",
        "medicinename": "drug_name_and_dose",
        "itemname": "drug_name_and_dose",
        "doseunit": "dose_unit",
        "prescriptionunit": "dose_unit",
        "category": "category",
        "subcategory": "sub_category",
        "routeofadministration": "route_of_administration",
        "route": "route_of_administration",
        "frequency": "frequency",
        "frequencydescription": "frequency_description",
        "brands": "brands",
    }
    if key in direct:
        return direct[key]
    if re.fullmatch(r"brand\d+", key):
        return "brand"
    return None


def imported_rows(payload: bytes):
    table = workbook_table(payload, max_rows=MAX_IMPORT_ROWS)
    mapped = [heading(value) for value in table[0]]
    if "drug_name_and_dose" not in mapped:
        raise HTTPException(422, "First row must include a Drug Name and Dose column")
    records = []
    for line, values in enumerate(table[1:], 2):
        if not any(value.strip() for value in values):
            continue
        row, brands = {}, []
        for key, value in zip(mapped, values):
            if not key:
                continue
            if key == "brand":
                brands.append(value)
            elif key == "brands":
                brands.extend(value.split(","))
            elif key not in row or value.strip():
                row[key] = value
        row["brands"] = brands
        records.append((line, row))
    if not records:
        raise HTTPException(422, "Workbook has no medicine rows below its headings")
    return records


class Medicines:
    def __init__(self, service):
        self.service, self.db = service, service.db

    @staticmethod
    def query(principal, include_archived=False):
        query = {"organisation_id": principal["membership"]["organisation_id"]}
        if not include_archived:
            query["archived_at"] = None
        return query

    def get(self, principal, target, session=None, include_archived=False):
        if not ObjectId.is_valid(target):
            raise HTTPException(404, "Medicine not found")
        record = self.db.medicines.find_one(
            {**self.query(principal, include_archived), "_id": ObjectId(target)}, session=session
        )
        if not record:
            raise HTTPException(404, "Medicine not found")
        return record

    def register_received_brand(self, principal, target, brand, request_id, session, *, source_id, source_kind="supplier_invoice"):
        """Append an actually received brand inside the authorised receipt transaction."""
        record = self.get(principal, target, session=session)
        try:
            brands = MedicineCreate.cleaned_brands([brand or ""])
        except (TypeError, ValueError) as error:
            raise HTTPException(422, f"Invalid received medicine brand: {error}") from None
        if not brands or any(medicine_key(value) == medicine_key(brands[0]) for value in record["brands"]):
            return record
        if len(record["brands"]) >= 50:
            raise HTTPException(422, "This medicine already has 50 catalogue brands. Review its brands before receiving another brand.")
        updated = self.db.medicines.find_one_and_update(
            {**self.query(principal), "_id": record["_id"], "version": record["version"]},
            {"$push": {"brands": brands[0]}, "$inc": {"version": 1},
             "$set": {"updated_at": datetime.now(timezone.utc), "updated_by": principal["user"]["_id"]}},
            return_document=ReturnDocument.AFTER,
            session=session,
        )
        if not updated:
            raise HTTPException(409, "This medicine changed. Reload its catalogue before receiving stock.")
        self.service.audit(
            session, "medicine.received_brand_registered", principal["user"]["_id"],
            record["organisation_id"], record["_id"], request_id,
            metadata={"number": record["number"], "brand": brands[0], "version": updated["version"],
                      "previous_brands": record["brands"], "source_kind": source_kind, "source_id": str(source_id)},
        )
        return updated

    def list(self, principal, page, page_size, search="", include_archived=False):
        from .access_control import allows, is_configured
        if include_archived and principal["membership"]["role"] != "ADMIN" and not (is_configured(principal['membership']) and allows(principal, 'catalogue:manage')):
            raise HTTPException(403, "Archived medicines are available to Administrators")
        query = self.query(principal, include_archived)
        if search.strip():
            pattern = re.escape(search.strip())
            query["$or"] = [
                {field: {"$regex": pattern, "$options": "i"}}
                for field in ["drug_name_and_dose", "category", "sub_category", "brands"]
            ]
        result = list(
            self.db.medicines.aggregate(
                [
                    {"$match": query},
                    {"$sort": {"archived_at": 1, "drug_name_and_dose": 1, "_id": 1}},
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
            "items": [public(record) for record in result["items"]],
            "total": result["count"][0]["total"] if result["count"] else 0,
            "page": page,
            "page_size": page_size,
        }

    def field_options(self, principal):
        """Distinct saved values for medicine entry selectors, scoped to this organisation."""
        query = self.query(principal)
        return {
            "categories": sorted({value for value in self.db.medicines.distinct("category", query) if isinstance(value, str) and value.strip()}),
            "sub_categories": sorted({value for value in self.db.medicines.distinct("sub_category", query) if isinstance(value, str) and value.strip()}),
        }

    def suggestions(self, principal, query, limit):
        query = query.strip()
        if not query:
            return []
        pattern = re.escape(query)
        return [
            public(record)
            for record in self.db.medicines.find(
                {
                    **self.query(principal),
                    "$or": [
                        {"drug_name_and_dose": {"$regex": pattern, "$options": "i"}},
                        {"brands": {"$regex": pattern, "$options": "i"}},
                    ],
                }
            )
            .sort([("drug_name_and_dose", 1), ("_id", 1)])
            .limit(limit)
        ]

    def create_in_session(self, principal, data, session, request_id):
        from .access_control import require_action
        require_action(principal, 'catalogue:create')
        org = self.service.organisation_lock(principal, session, ["ADMIN", "DOCTOR", "EMPLOYEE"])
        actor, timestamp = principal["user"]["_id"], datetime.now(timezone.utc)
        counter = self.db.counters.find_one_and_update(
            {"_id": f"medicine:{org}"},
            {
                "$inc": {"value": 1},
                "$setOnInsert": {"schema_version": 1, "created_at": timestamp, "created_by": actor},
                "$set": {"updated_at": timestamp, "updated_by": actor},
            },
            upsert=True,
            return_document=ReturnDocument.AFTER,
            session=session,
        )
        fields = data.model_dump(mode="json")
        record = persisted(
            MedicineDocument,
            organisation_id=org,
            number=counter["value"],
            name_key=medicine_key(fields["drug_name_and_dose"]),
            **fields,
            created_at=timestamp,
            updated_at=timestamp,
            created_by=actor,
            updated_by=actor,
        )
        self.db.medicines.insert_one(record, session=session)
        self.service.audit(
            session,
            "medicine.created",
            actor,
            org,
            record["_id"],
            request_id,
            metadata={"number": record["number"], "version": 1},
        )
        return record

    def create(self, principal, data, request_id):
        return self.service.transact(
            lambda session: public(self.create_in_session(principal, data, session, request_id)),
            duplicate_detail="A medicine with this name and dose already exists in this organisation",
        )

    def update(self, principal, target, data, request_id):
        def action(session):
            org = self.service.admin_lock(principal, session)
            record = self.get(principal, target, session)
            if record["version"] != data.version:
                raise HTTPException(409, "This medicine changed. Reopen it and compare your changes.")
            fields = data.model_dump(mode="json", exclude={"version"})
            changed = sorted(key for key, value in fields.items() if value != record[key])
            if not changed:
                raise HTTPException(422, "Provide a catalogue change")
            record.update(
                fields,
                name_key=medicine_key(fields["drug_name_and_dose"]),
                version=record["version"] + 1,
                updated_at=datetime.now(timezone.utc),
                updated_by=principal["user"]["_id"],
            )
            self.db.medicines.replace_one({"_id": record["_id"]}, record, session=session)
            self.service.audit(
                session,
                "medicine.updated",
                principal["user"]["_id"],
                org,
                record["_id"],
                request_id,
                metadata={
                    "number": record["number"],
                    "version": record["version"],
                    "changed_fields": changed,
                },
            )
            return public(record)

        return self.service.transact(
            action, duplicate_detail="A medicine with this name and dose already exists in this organisation"
        )

    def archive(self, principal, target, version, request_id):
        def action(session):
            org = self.service.admin_lock(principal, session)
            record = self.get(principal, target, session)
            if record["version"] != version:
                raise HTTPException(409, "This medicine changed. Reopen it before archiving.")
            timestamp = datetime.now(timezone.utc)
            record.update(
                archived_at=timestamp,
                archived_by=principal["user"]["_id"],
                version=version + 1,
                updated_at=timestamp,
                updated_by=principal["user"]["_id"],
            )
            self.db.medicines.replace_one({"_id": record["_id"]}, record, session=session)
            self.service.audit(
                session,
                "medicine.archived",
                principal["user"]["_id"],
                org,
                record["_id"],
                request_id,
                metadata={
                    "number": record["number"],
                    "version": record["version"],
                    "retained_for_history": True,
                },
            )
            return public(record)

        return self.service.transact(action)

    def restore(self, principal, target, version, request_id):
        def action(session):
            org = self.service.admin_lock(principal, session)
            record = self.get(principal, target, session, include_archived=True)
            if record["archived_at"] is None:
                raise HTTPException(409, "Medicine is already active")
            if record["version"] != version:
                raise HTTPException(409, "This medicine changed. Reopen it before restoring.")
            timestamp = datetime.now(timezone.utc)
            record.update(
                archived_at=None,
                archived_by=None,
                version=version + 1,
                updated_at=timestamp,
                updated_by=principal["user"]["_id"],
            )
            self.db.medicines.replace_one({"_id": record["_id"]}, record, session=session)
            self.service.audit(
                session,
                "medicine.restored",
                principal["user"]["_id"],
                org,
                record["_id"],
                request_id,
                metadata={"number": record["number"], "version": record["version"]},
            )
            return public(record)

        return self.service.transact(action)

    def imported(self, principal, payload):
        accepted, errors, keys = [], [], set()
        source = imported_rows(payload)
        for line, row in source:
            try:
                data = MedicineCreate(**row)
                key = medicine_key(data.drug_name_and_dose)
                if key in keys:
                    raise ValueError("Duplicate medicine name and dose in this workbook")
                keys.add(key)
                accepted.append((line, data))
            except ValidationError as error:
                message = "; ".join(
                    f"{' '.join(str(part) for part in item['loc']).replace('_', ' ')}: {item['msg']}"
                    for item in error.errors()
                )
                errors.append({"row": line, "message": message})
            except ValueError as error:
                errors.append({"row": line, "message": str(error)})
        existing = {
            record["name_key"]
            for record in self.db.medicines.find(
                {
                    "organisation_id": principal["membership"]["organisation_id"],
                    "name_key": {"$in": list(keys)},
                },
                {"name_key": 1},
            )
        }
        parsed = []
        for line, data in accepted:
            if medicine_key(data.drug_name_and_dose) in existing:
                errors.append({"row": line, "message": "Medicine already exists in this organisation"})
            else:
                parsed.append(data)
        return parsed, errors, len(source)

    def preview_import(self, principal, payload):
        parsed, errors, total = self.imported(principal, payload)
        return {
            "total_rows": total,
            "valid_rows": len(parsed),
            "errors": errors[:50],
            "rows": [data.model_dump(mode="json") for data in parsed[:10]],
        }

    def import_rows(self, principal, payload, request_id):
        parsed, errors, _ = self.imported(principal, payload)
        if errors:
            raise HTTPException(
                422, {"message": "Correct workbook errors before importing", "errors": errors[:50]}
            )

        def action(session):
            org = self.service.organisation_lock(principal, session, ["ADMIN", "DOCTOR", "EMPLOYEE"])
            actor, timestamp = principal["user"]["_id"], datetime.now(timezone.utc)
            counter = self.db.counters.find_one_and_update(
                {"_id": f"medicine:{org}"},
                {
                    "$inc": {"value": len(parsed)},
                    "$setOnInsert": {"schema_version": 1, "created_at": timestamp, "created_by": actor},
                    "$set": {"updated_at": timestamp, "updated_by": actor},
                },
                upsert=True,
                return_document=ReturnDocument.AFTER,
                session=session,
            )
            first = counter["value"] - len(parsed) + 1
            records = [
                persisted(
                    MedicineDocument,
                    organisation_id=org,
                    number=first + index,
                    name_key=medicine_key(data.drug_name_and_dose),
                    **data.model_dump(mode="json"),
                    created_at=timestamp,
                    updated_at=timestamp,
                    created_by=actor,
                    updated_by=actor,
                )
                for index, data in enumerate(parsed)
            ]
            self.db.medicines.insert_many(records, ordered=True, session=session)
            self.service.audit(
                session,
                "medicine.imported",
                actor,
                org,
                request_id=request_id,
                metadata={"count": len(records), "first_number": first, "last_number": counter["value"]},
            )
            return {"count": len(records), "items": [public(record) for record in records]}

        return self.service.transact(
            action, duplicate_detail="A medicine in this workbook already exists in this organisation"
        )
