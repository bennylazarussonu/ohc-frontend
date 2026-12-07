"""Administrator-only worker onboarding with immutable previews and atomic create-only confirmation."""

import hashlib
import re
from datetime import datetime, timedelta, timezone

from bson import ObjectId
from fastapi import HTTPException
from pymongo import ReturnDocument

from .documents import persisted
from .exports import xlsx
from .worker_identity import phone_key, phone_pattern
from .worker_import_documents import (
    WorkerImportConfirmationDocument,
    WorkerImportPreviewDocument,
    WorkerImportReceiptDocument,
)
from .worker_import_workbook import TEMPLATE_VERSION, digest, evaluate, identity_keys, parse
from .worker_schemas import WorkerCreate

PREVIEW_LIFETIME = timedelta(minutes=30)


def now():
    return datetime.now(timezone.utc)


def actor(principal):
    user = principal["user"]
    return {"id": str(user["_id"]), "name": user["name"], "username": user["username"], "role": "ADMIN"}


def public_receipt(record):
    return {
        "status": "completed",
        "id": str(record["_id"]),
        "reference": f"WIMP-{record['number']:05}",
        "imported_count": record["imported_count"],
        "excluded_count": record["excluded_count"],
        "workers": record["workers"],
        "handler": record["handler"],
        "recorded_at": record["created_at"].isoformat(timespec="milliseconds"),
    }


class WorkerImports:
    def __init__(self, service):
        self.service, self.db = service, service.db

    @staticmethod
    def role(principal):
        if principal["membership"]["role"] != "ADMIN" or principal["user"]["must_change_password"]:
            raise HTTPException(403, "Administrator access is required to upload workers")

    @staticmethod
    def scope(principal):
        return {
            "organisation_id": principal["membership"]["organisation_id"],
            "owner_id": principal["user"]["_id"],
        }

    def _candidates(self, principal, parsed, session):
        keys = [key for row in parsed if row["values"] is not None for key in identity_keys(row["values"])]
        employee_ids = list({value for kind, value in keys if kind == "employee_id"})
        aadhaars = list({value for kind, value in keys if kind == "aadhar_no"})
        names = list({value[0] for kind, value in keys if kind in {"name_dob", "name_phone"}})
        conditions = []
        phones = {phone_key(row['values'].get('phone_no')) for row in parsed if row['values']}
        dates = {row['values']['dob'] for row in parsed if row['values'] and row['values'].get('dob')}
        if phones - {''}:
            conditions.append({'phone_no': {'$in': [phone_pattern(phone) for phone in phones if phone]}})
        if dates:
            conditions.append({'dob': {'$in': list(dates)}})
        if employee_ids:
            conditions.append(
                {
                    "$expr": {
                        "$in": [
                            {"$toLower": {"$trim": {"input": {"$ifNull": ["$employee_id", ""]}}}},
                            employee_ids,
                        ]
                    }
                }
            )
        if aadhaars:
            conditions.append({"aadhar_no": {"$in": aadhaars}})
        if names:
            conditions.append(
                {"name": {"$in": [re.compile("^" + re.escape(name) + "$", re.I) for name in names]}}
            )
        if not conditions:
            return []
        rows = list(
            self.db.workers.find(
                {**self.service.workers.query(principal), "$or": conditions},
                {
                    "number": 1,
                    "version": 1,
                    "name": 1,
                    "employee_id": 1,
                    "aadhar_no": 1,
                    "dob": 1,
                    "phone_no": 1,
                },
                session=session,
            ).limit(20001)
        )
        if len(rows) > 20000:
            raise HTTPException(
                422, "Too many possible worker matches. Use a smaller workbook and try again."
            )
        return rows

    @staticmethod
    def _digest(fingerprint, rows):
        return digest({"fingerprint": fingerprint, "rows": rows, "template": TEMPLATE_VERSION})

    @staticmethod
    def _public_preview(record):
        values = {row["row"]: row["values"] for row in record["parsed_rows"]}
        return {
            "status": "preview",
            "id": str(record["_id"]),
            "preview_digest": record["preview_digest"],
            "counts": record["counts"],
            "can_confirm": record["counts"]["ready"] > 0 and record["counts"]["error"] == 0,
            "created_at": record["created_at"].isoformat(timespec="milliseconds"),
            "expires_at": record["expires_at"].isoformat(timespec="milliseconds"),
            "handler": record["handler"],
            "rows": [
                {
                    **{key: value for key, value in row.items() if key != "match_signature"},
                    "values": values[row["row"]],
                }
                for row in record["rows"]
            ],
        }

    def _get(self, principal, target, session=None):
        if not ObjectId.is_valid(target):
            raise HTTPException(404, "Upload review not found")
        record = self.db.worker_import_previews.find_one(
            {**self.scope(principal), "_id": ObjectId(target)}, session=session
        )
        if not record:
            raise HTTPException(404, "Upload review not found or expired. Upload the workbook again.")
        if record["expires_at"] <= now():
            raise HTTPException(410, "This upload review expired. Upload the workbook again.")
        return record

    def preview(self, principal, payload, request_id):
        self.role(principal)
        parsed, fingerprint = parse(payload)
        source_sha = hashlib.sha256(payload).hexdigest()
        stamp, target = now(), ObjectId()

        def action(session):
            self.service.organisation_lock(principal, session, ["ADMIN"])
            existing = self.db.worker_import_receipts.find_one(
                {
                    "organisation_id": principal["membership"]["organisation_id"],
                    "content_fingerprint": fingerprint,
                },
                session=session,
            )
            if existing:
                return {"status": "completed", "already_imported": True, "receipt": public_receipt(existing)}
            rows, counts = evaluate(parsed, self._candidates(principal, parsed, session))
            record = persisted(
                WorkerImportPreviewDocument,
                _id=target,
                **self.scope(principal),
                created_at=stamp,
                updated_at=stamp,
                created_by=principal["user"]["_id"],
                updated_by=principal["user"]["_id"],
                source_sha256=source_sha,
                content_fingerprint=fingerprint,
                template_version=TEMPLATE_VERSION,
                preview_digest=self._digest(fingerprint, rows),
                parsed_rows=parsed,
                rows=rows,
                counts=counts,
                expires_at=stamp + PREVIEW_LIFETIME,
                handler=actor(principal),
            )
            self.db.worker_import_previews.insert_one(record, session=session)
            self.service.audit(
                session,
                "worker.import_previewed",
                principal["user"]["_id"],
                principal["membership"]["organisation_id"],
                target,
                request_id,
                metadata={"counts": counts, "template_version": TEMPLATE_VERSION},
            )
            return self._public_preview(record)

        return self.service.transact(action)

    def details(self, principal, target):
        self.role(principal)
        if ObjectId.is_valid(target):
            confirmed = self.db.worker_import_confirmations.find_one(
                {**self.scope(principal), "preview_id": ObjectId(target)}
            )
            if confirmed:
                receipt = self.db.worker_import_receipts.find_one(
                    {
                        "_id": confirmed["receipt_id"],
                        "organisation_id": principal["membership"]["organisation_id"],
                    }
                )
                return {"status": "completed", "already_imported": True, "receipt": public_receipt(receipt)}
            receipt = self.db.worker_import_receipts.find_one(
                {**self.scope(principal), "preview_id": ObjectId(target)}
            )
            if receipt:
                return {"status": "completed", "already_imported": True, "receipt": public_receipt(receipt)}
        return self._public_preview(self._get(principal, target))

    def report(self, principal, target, request_id):
        self.role(principal)
        record = self._get(principal, target)
        rows = [
            [row["row"], row["name"], row["employee_id"], row["status"], issue["field"], issue["message"]]
            for row in record["rows"]
            for issue in row["issues"]
        ]
        if not rows:
            raise HTTPException(409, "This workbook has no errors or excluded rows.")
        payload = xlsx(
            ["Source row", "Name", "Employee ID", "Result", "Field", "Reason"],
            rows,
            sheet_name="Upload review",
            metadata=[
                ("Review", str(record["_id"])),
                ("Total workers", record["counts"]["total"]),
                ("Errors", record["counts"]["error"]),
                ("Excluded duplicates", record["counts"]["duplicate"]),
            ],
        )
        self.service.transact(
            lambda session: self.service.audit(
                session,
                "worker.import_report_downloaded",
                principal["user"]["_id"],
                principal["membership"]["organisation_id"],
                record["_id"],
                request_id,
                metadata={"counts": record["counts"]},
            )
        )
        return payload

    def confirm(self, principal, target, data, request_id):
        self.role(principal)
        key = str(data.request_key)
        if not ObjectId.is_valid(target):
            raise HTTPException(404, "Upload review not found")
        target_id = ObjectId(target)

        def action(session):
            org_id = self.service.organisation_lock(principal, session, ["ADMIN"])
            scope = self.scope(principal)
            previous = self.db.worker_import_confirmations.find_one(
                {**scope, "request_key": key}, session=session
            )
            if previous:
                if previous["preview_id"] != target_id or previous["preview_digest"] != data.preview_digest:
                    raise HTTPException(409, "This confirmation key belongs to another upload review.")
                receipt = self.db.worker_import_receipts.find_one(
                    {"_id": previous["receipt_id"], "organisation_id": org_id}, session=session
                )
                return public_receipt(receipt)
            # A completed replay remains readable after temporary staging has expired.
            existing = self.db.worker_import_receipts.find_one(
                {**scope, "preview_id": target_id}, session=session
            )
            if existing:
                if existing["preview_digest"] != data.preview_digest:
                    raise HTTPException(409, "Upload review changed. Check the workbook again.")
                return self._record_confirmation(
                    principal, key, target_id, data.preview_digest, existing, session
                )
            preview = self._get(principal, target, session)
            if preview["preview_digest"] != data.preview_digest:
                raise HTTPException(409, "Upload review changed. Check the workbook again.")
            if preview["counts"]["error"] or not preview["counts"]["ready"]:
                raise HTTPException(
                    422, "Correct the errors and include at least one new worker before confirming."
                )
            existing = self.db.worker_import_receipts.find_one(
                {"organisation_id": org_id, "content_fingerprint": preview["content_fingerprint"]},
                session=session,
            )
            if existing:
                return self._record_confirmation(
                    principal, key, target_id, data.preview_digest, existing, session
                )
            rows, counts = evaluate(
                preview["parsed_rows"], self._candidates(principal, preview["parsed_rows"], session)
            )
            if self._digest(preview["content_fingerprint"], rows) != preview["preview_digest"]:
                raise HTTPException(
                    409, "The worker register changed. Check the workbook again before importing."
                )
            prepared = {row["row"]: row["values"] for row in preview["parsed_rows"]}
            ready = [row for row in rows if row["status"] == "ready"]
            workers = self.service.workers.create_import_in_session(
                principal, [WorkerCreate(**prepared[row["row"]]) for row in ready], session
            )
            stamp, owner = now(), principal["user"]["_id"]
            counter = self.db.counters.find_one_and_update(
                {"_id": f"worker-import:{org_id}"},
                {
                    "$inc": {"value": 1},
                    "$setOnInsert": {"schema_version": 1, "created_at": stamp, "created_by": owner},
                    "$set": {"updated_at": stamp, "updated_by": owner},
                },
                upsert=True,
                return_document=ReturnDocument.AFTER,
                session=session,
            )
            receipt = persisted(
                WorkerImportReceiptDocument,
                **scope,
                preview_id=target_id,
                preview_digest=preview["preview_digest"],
                source_sha256=preview["source_sha256"],
                content_fingerprint=preview["content_fingerprint"],
                template_version=TEMPLATE_VERSION,
                number=counter["value"],
                request_key=key,
                imported_count=len(workers),
                excluded_count=counts["duplicate"],
                handler=actor(principal),
                workers=[
                    {
                        "row": source["row"],
                        "id": str(worker["_id"]),
                        "number": worker["number"],
                        "name": worker["name"],
                        "employee_id": worker["employee_id"],
                    }
                    for source, worker in zip(ready, workers)
                ],
                created_at=stamp,
                updated_at=stamp,
                created_by=owner,
                updated_by=owner,
            )
            self.db.worker_import_receipts.insert_one(receipt, session=session)
            self._record_confirmation(principal, key, target_id, data.preview_digest, receipt, session)
            self.service.audit(
                session,
                "worker.imported",
                owner,
                org_id,
                receipt["_id"],
                request_id,
                metadata={
                    "imported_count": len(workers),
                    "excluded_count": counts["duplicate"],
                    "template_version": TEMPLATE_VERSION,
                    "reference": f"WIMP-{counter['value']:05}",
                },
            )
            return public_receipt(receipt)

        return self.service.transact(
            action, duplicate_detail="This workbook was already confirmed. Check the upload result again."
        )

    def _record_confirmation(self, principal, key, target, preview_digest, receipt, session):
        self.db.worker_import_confirmations.insert_one(
            persisted(
                WorkerImportConfirmationDocument,
                **{
                    **self.scope(principal),
                    "request_key": key,
                    "preview_id": target,
                    "preview_digest": preview_digest,
                    "receipt_id": receipt["_id"],
                    "created_at": now(),
                    "created_by": principal["user"]["_id"],
                },
            ),
            session=session,
        )
        return public_receipt(receipt)
