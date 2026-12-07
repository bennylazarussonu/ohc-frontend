"""Bounded, tenant-scoped worker downloads. No imports or worker mutations."""

from datetime import datetime, timedelta, timezone

from bson import ObjectId
from fastapi import HTTPException
from pymongo.read_concern import ReadConcern

from . import workers
from .exports import xlsx
from .security import PERMISSIONS

MAX_EXPORT_WORKERS = 10000
REGISTER_FIELDS = [
    ("number", "Worker ID"),
    ("name", "Name"),
    ("employee_id", "Employee ID"),
    ("contractor_name", "Agency"),
    ("designation", "Designation"),
    ("gender", "Gender"),
    ("dob", "Date of birth"),
    ("phone_no", "Phone"),
    ("date_of_joining", "Date of joining"),
    ("last_id_renewal_date", "Last renewal (read only)"),
    ("id_valid_until", "Valid through (read only)"),
    ("id_status", "ID status (read only)"),
    ("renewal_available", "Renewal available (read only)"),
]
IDENTITY_FIELDS = [
    ("fathers_name", "Father's name"),
    ("aadhar_no", "Aadhaar"),
    ("residence", "Residence"),
    ("identification_marks", "Identification marks"),
]


class WorkerDownloads:
    def __init__(self, service):
        self.service, self.db = service, service.db

    def export(self, principal, data, request_id):
        today = workers.clinical_today()
        generated = datetime.now(timezone(timedelta(hours=5, minutes=30))).isoformat(timespec="seconds")

        def action(session):
            # Recheck current access in the same snapshot as the records and export audit.
            user = self.db.users.find_one(
                {
                    "_id": principal["user"]["_id"],
                    "kind": "organisation",
                    "active": True,
                    "must_change_password": False,
                },
                session=session,
            )
            membership = self.db.memberships.find_one(
                {"_id": principal["membership"]["_id"], "user_id": principal["user"]["_id"], "active": True},
                session=session,
            )
            auth = self.db.sessions.find_one(
                {
                    "_id": principal["session_id"],
                    "audience": "organisation",
                    "user_id": principal["user"]["_id"],
                    "expires_at": {"$gt": datetime.now(timezone.utc)},
                },
                session=session,
            )
            if not user or not membership or not auth:
                raise HTTPException(401, "Please sign in again")
            if "workers:read" not in PERMISSIONS.get(membership["role"], []):
                raise HTTPException(403, "Worker read access required")
            organisation = self.db.organisations.find_one(
                {"_id": membership["organisation_id"], "active": True}, session=session
            )
            if not organisation or "ohc" not in organisation["modules"]:
                raise HTTPException(403, "OHC access required")
            if data.columns == "detailed" and "workers:manage" not in PERMISSIONS[membership["role"]]:
                raise HTTPException(403, "Administrator access is required for detailed identity downloads")
            current = {**principal, "membership": membership}
            filters = data.filters.model_dump() if data.scope == "filtered" and data.filters else {}
            pipeline = self.service.workers.list_pipeline(current, today=today, **filters)
            if data.scope == "selected":
                pipeline.insert(
                    1, {"$match": {"_id": {"$in": [ObjectId(value) for value in data.worker_ids]}}}
                )
            records = list(
                self.db.workers.aggregate([*pipeline, {"$limit": MAX_EXPORT_WORKERS + 1}], session=session)
            )
            if len(records) > MAX_EXPORT_WORKERS:
                raise HTTPException(
                    422,
                    f"Download at most {MAX_EXPORT_WORKERS:,} workers. Narrow the filters or select fewer workers.",
                )
            if data.scope == "selected" and len(records) != len(data.worker_ids):
                raise HTTPException(
                    404,
                    "One or more selected workers are unavailable. Refresh the register and select them again.",
                )
            if not records:
                raise HTTPException(409, "No workers match this download. Try clearing the filters.")
            fields = REGISTER_FIELDS + (IDENTITY_FIELDS if data.columns == "detailed" else [])
            rows = []
            for record in records:
                row = workers.public(record, today)
                row["renewal_available"] = "Yes" if row["renewal_eligibility"]["allowed"] else "No"
                rows.append(
                    [
                        "; ".join(row[key]) if key == "identification_marks" else row.get(key) or ""
                        for key, _ in fields
                    ]
                )
            metadata = [
                ("Organisation", organisation["name"]),
                (
                    "Scope",
                    {
                        "selected": "Selected workers",
                        "filtered": "All matching workers",
                        "all": "Complete register",
                    }[data.scope],
                ),
                ("Workers", len(rows)),
                ("Columns", "Detailed identity" if data.columns == "detailed" else "Register"),
                ("Generated at (IST)", generated),
                ("As of", today.isoformat()),
                ("Generated by", user["username"]),
                (
                    "Reference only",
                    "ID validity is read only. This is a reference download, not an upload template.",
                ),
            ]
            payload = xlsx([label for _, label in fields], rows, sheet_name="Workers", metadata=metadata)
            self.service.audit(
                session,
                "worker.exported",
                user["_id"],
                organisation["_id"],
                request_id=request_id,
                metadata={
                    "scope": data.scope,
                    "columns": data.columns,
                    "count": len(rows),
                    "format": "xlsx",
                    "as_of": today.isoformat(),
                    "filters_applied": {
                        key: bool(value) and value != "all" for key, value in filters.items()
                    },
                },
            )
            return payload

        return self.service.transact(action, read_concern=ReadConcern("snapshot"))
