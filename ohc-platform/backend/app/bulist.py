"""BU worksheet definitions: preserve unmatched items without inventing catalogue links."""

import re
from datetime import datetime, timezone

from bson import ObjectId
from fastapi import HTTPException
from pydantic import Field, ValidationError, model_validator
from pymongo import ReturnDocument

from .documents import BUItemDocument, persisted
from .medicine_schemas import MedicineCreate, medicine_key
from .medicines import imported_rows
from .medicines import public as medicine_public
from .schemas import Input


class BUAdd(Input):
    medicine_id: str | None = Field(default=None, min_length=24, max_length=24)
    new_medicine: MedicineCreate | None = None

    @model_validator(mode="after")
    def selected(self):
        if bool(self.medicine_id) == bool(self.new_medicine):
            raise ValueError("Select an existing medicine or enter a new medicine")
        return self


class BULink(BUAdd):
    version: int = Field(ge=1)


class BUList:
    def __init__(self, service):
        self.service, self.db = service, service.db

    @staticmethod
    def query(principal):
        return {"organisation_id": principal["membership"]["organisation_id"]}

    @staticmethod
    def setup_role(principal):
        if principal["membership"]["role"] not in ["ADMIN", "DOCTOR"]:
            raise HTTPException(403, "BU list setup is available to Admin and Doctor")

    def public(self, item, session=None):
        if "current_master" in item:
            master = next(iter(item["current_master"]), None)
        elif item.get("medicine_id"):
            master = self.db.medicines.find_one(
                {"_id": item["medicine_id"], "organisation_id": item["organisation_id"], "archived_at": None},
                session=session,
            )
        else:
            master = None
        return {
            "id": str(item["_id"]),
            "number": item["number"],
            "version": item["version"],
            "item_name": master["drug_name_and_dose"] if master else item["item_name"],
            "original_item_name": item["item_name"],
            "medicine_id": str(item["medicine_id"]) if item.get("medicine_id") else None,
            "matched": bool(master),
            "medicine": medicine_public(master) if master else None,
            **{key: master[key] if master else item[key] for key in ["category", "sub_category", "brands"]},
        }

    def list(self, principal, page=1, page_size=20, search=""):
        query = self.query(principal)
        pipeline = [
            {"$match": query},
            {
                "$lookup": {
                    "from": "medicines",
                    "localField": "medicine_id",
                    "foreignField": "_id",
                    "pipeline": [{"$match": {**query, "archived_at": None}}],
                    "as": "current_master",
                }
            },
            {
                "$set": {
                    "display_name": {
                        "$ifNull": [{"$arrayElemAt": ["$current_master.drug_name_and_dose", 0]}, "$item_name"]
                    }
                }
            },
        ]
        if search.strip():
            match = {"$regex": re.escape(search.strip()), "$options": "i"}
            pipeline.append({"$match": {"$or": [{"display_name": match}, {"item_name": match}]}})
        pipeline.extend(
            [
                {"$sort": {"display_name": 1, "_id": 1}},
                {
                    "$facet": {
                        "items": [{"$skip": (page - 1) * page_size}, {"$limit": page_size}],
                        "count": [{"$count": "total"}],
                    }
                },
            ]
        )
        result = list(self.db.bu_items.aggregate(pipeline))[0]
        return {
            "items": [self.public(row) for row in result["items"]],
            "total": result["count"][0]["total"] if result["count"] else 0,
            "page": page,
            "page_size": page_size,
        }

    def prepare(self, principal, payload, session=None):
        source, keys = imported_rows(payload), set()
        rows = []
        for line, row in source:
            try:
                data = MedicineCreate(**row)
            except ValidationError:
                raise HTTPException(422, f"Check the medicine fields on workbook row {line}") from None
            key = medicine_key(data.drug_name_and_dose)
            if key in keys:
                raise HTTPException(422, f"Duplicate BU item on workbook row {line}")
            keys.add(key)
            master = self.db.medicines.find_one(
                {**self.query(principal), "name_key": key, "archived_at": None}, session=session
            )
            rows.append(
                {
                    "line": line,
                    "item_name": data.drug_name_and_dose,
                    "item_key": key,
                    "medicine_id": master["_id"] if master else None,
                    **{
                        field: (master[field] if master else getattr(data, field))
                        for field in ["category", "sub_category", "brands"]
                    },
                }
            )
        existing = self.db.bu_items.find_one(
            {
                **self.query(principal),
                "$or": [
                    {"item_key": {"$in": list(keys)}},
                    {"medicine_id": {"$in": [row["medicine_id"] for row in rows if row["medicine_id"]]}},
                ],
            },
            session=session,
        )
        return rows, bool(existing)

    @staticmethod
    def summary(rows):
        unmatched = [row["item_name"] for row in rows if not row["medicine_id"]]
        return {
            "total": len(rows),
            "matched": len(rows) - len(unmatched),
            "unmatched": len(unmatched),
            "unmatched_items": unmatched,
        }

    def preview(self, principal, payload):
        self.setup_role(principal)
        rows, duplicate = self.prepare(principal, payload)
        return {
            **self.summary(rows),
            "can_import": not duplicate,
            "errors": ["The BU list already contains one or more worksheet items"] if duplicate else [],
            "rows": [
                {
                    **{key: value for key, value in row.items() if key not in ["item_key", "medicine_id"]},
                    "medicine_id": str(row["medicine_id"]) if row["medicine_id"] else None,
                    "matched": bool(row["medicine_id"]),
                }
                for row in rows
            ],
        }

    def insert(self, principal, row, session):
        timestamp, actor = datetime.now(timezone.utc), principal["user"]["_id"]
        org = principal["membership"]["organisation_id"]
        counter = self.db.counters.find_one_and_update(
            {"_id": f"bu_item:{org}"},
            {
                "$inc": {"value": 1},
                "$setOnInsert": {"schema_version": 1, "created_at": timestamp, "created_by": actor},
                "$set": {"updated_at": timestamp, "updated_by": actor},
            },
            upsert=True,
            return_document=ReturnDocument.AFTER,
            session=session,
        )
        item = persisted(
            BUItemDocument,
            organisation_id=org,
            number=counter["value"],
            **{key: value for key, value in row.items() if key != "line"},
            created_at=timestamp,
            updated_at=timestamp,
            created_by=actor,
            updated_by=actor,
        )
        self.db.bu_items.insert_one(item, session=session)
        return item

    def import_rows(self, principal, payload, request_id):
        def action(session):
            org = self.service.organisation_lock(principal, session, ["ADMIN", "DOCTOR"])
            rows, duplicate = self.prepare(principal, payload, session)
            if duplicate:
                raise HTTPException(409, "BU list already contains one or more worksheet items")
            items = [self.insert(principal, row, session) for row in rows]
            self.service.audit(
                session,
                "bu.imported",
                principal["user"]["_id"],
                org,
                None,
                request_id,
                metadata={
                    key: value for key, value in self.summary(rows).items() if key != "unmatched_items"
                },
            )
            return {**self.summary(rows), "items": [self.public(item, session) for item in items]}

        return self.service.transact(
            action, duplicate_detail="BU list already contains one or more worksheet items"
        )

    def master(self, principal, data, session, request_id):
        if data.medicine_id:
            return self.service.medicines.get(principal, data.medicine_id, session)
        existing = self.db.medicines.find_one(
            {
                **self.query(principal),
                "name_key": medicine_key(data.new_medicine.drug_name_and_dose),
                "archived_at": None,
            },
            session=session,
        )
        return existing or self.service.medicines.create_in_session(
            principal, data.new_medicine, session, request_id
        )

    def add(self, principal, data, request_id, target=None):
        def action(session):
            org = self.service.admin_lock(principal, session)
            previous = None
            if target:
                if not ObjectId.is_valid(target):
                    raise HTTPException(404, "BU item not found")
                previous = self.db.bu_items.find_one(
                    {**self.query(principal), "_id": ObjectId(target)}, session=session
                )
                if not previous:
                    raise HTTPException(404, "BU item not found")
                if previous["version"] != data.version:
                    raise HTTPException(409, "BU item changed. Reload the worksheet before linking.")
            master = self.master(principal, data, session, request_id)
            if previous:
                self.db.bu_items.update_one(
                    {"_id": previous["_id"]},
                    {
                        "$set": {
                            "medicine_id": master["_id"],
                            "version": previous["version"] + 1,
                            "updated_at": datetime.now(timezone.utc),
                            "updated_by": principal["user"]["_id"],
                        }
                    },
                    session=session,
                )
                item = self.db.bu_items.find_one({"_id": previous["_id"]}, session=session)
            else:
                item = self.insert(
                    principal,
                    {
                        "item_name": master["drug_name_and_dose"],
                        "item_key": master["name_key"],
                        "medicine_id": master["_id"],
                        **{key: master[key] for key in ["category", "sub_category", "brands"]},
                    },
                    session,
                )
            self.service.audit(
                session,
                "bu.linked" if previous else "bu.created",
                principal["user"]["_id"],
                org,
                item["_id"],
                request_id,
                metadata={
                    "number": item["number"],
                    "version": item["version"],
                    "medicine_id": str(master["_id"]),
                },
            )
            return self.public(item, session)

        return self.service.transact(
            action, duplicate_detail="Medicine or item already exists in this BU list"
        )
