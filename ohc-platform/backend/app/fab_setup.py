"""Reviewed tenant-specific FAB setup with no implicit writes and atomic application."""

import hashlib
import json
import re
from datetime import datetime, timezone

from bson import ObjectId
from bson.decimal128 import Decimal128
from fastapi import HTTPException
from pymongo.read_concern import ReadConcern

from .documents import persisted
from .expiry_records import save_removal
from .fab import FAB, actor
from .fab_documents import OperationDocument, TemplateDocument
from .fab_setup_documents import FABSetupDocument
from .fab_workbook import parse_fab_workbook
from .medicine_schemas import MedicineCreate, medicine_key
from .worker_schemas import clinical_today


def digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


def public(record):
    return {
        "id": str(record["_id"]),
        "number": record["number"],
        "source_sha256": record["source_sha256"],
        "preview_digest": record["preview_digest"],
        "mode": record["mode"],
        "counts": record["counts"],
        "handler": record["handler"],
        "organisation": record["organisation"],
        "zones": record["zones"],
        "as_of": record["as_of"],
        "recorded_at": record["created_at"].isoformat(timespec="milliseconds"),
        "rows": [
            {key: str(value) if isinstance(value, ObjectId) else value for key, value in row.items()}
            for row in record["rows"]
        ],
    }


class FABSetup:
    def __init__(self, service):
        self.service, self.db = service, service.db

    @staticmethod
    def role(principal):
        if principal["user"]["must_change_password"] or principal["membership"]["role"] not in [
            "ADMIN",
            "DOCTOR",
        ]:
            raise HTTPException(403, "FAB setup requires a ready Admin or Doctor account")

    def options(self, payload, sheets, zone_map, create_missing, mode):
        if mode not in ["inventory", "medicines"] or not isinstance(create_missing, bool):
            raise HTTPException(422, "Choose inventory or medicines setup")
        parsed = parse_fab_workbook(payload, sheets, catalogue_only=mode == "medicines")
        if (
            not isinstance(zone_map, dict)
            or len(zone_map) > 32
            or any(
                key not in sheets or not isinstance(value, str) or not re.fullmatch(r"[a-f0-9]{24}", value)
                for key, value in zone_map.items()
            )
        ):
            raise HTTPException(422, "Zone mapping must map selected sheet names to real zone IDs")
        if mode == "medicines" and zone_map:
            raise HTTPException(422, "Medicine-only setup does not use a zone mapping")
        create_missing = create_missing or mode == "medicines"
        key = digest(
            {
                "source_sha256": parsed["source_sha256"],
                "sheets": sheets,
                "zone_map": zone_map,
                "create_missing": create_missing,
                "mode": mode,
            }
        )
        return parsed, key, create_missing

    def prepare(self, principal, parsed, key, zone_map, create_missing, mode, session):
        org = principal["membership"]["organisation_id"]
        errors = list(parsed["errors"])
        keys = list({row["name_key"] for row in parsed["rows"]})
        masters = {}
        for row in self.db.medicines.find(
            {"organisation_id": org, "archived_at": None, "name_key": {"$in": keys}}, session=session
        ):
            if row["name_key"] in masters:
                errors.append(
                    {
                        "sheet": None,
                        "row": None,
                        "message": "Ambiguous current catalogue name: " + row["drug_name_and_dose"],
                    }
                )
            masters[row["name_key"]] = row
        missing = {}
        rows = []
        for row in parsed["rows"]:
            master = masters.get(row["name_key"])
            if not master:
                previous = missing.get(row["name_key"])
                if (
                    previous
                    and previous["category"]
                    and row["category"]
                    and medicine_key(previous["category"]) != medicine_key(row["category"])
                ):
                    errors.append(
                        {
                            "sheet": row["sheet"],
                            "row": row["row"],
                            "message": "Conflicting categories for missing medicine " + row["item_name"],
                        }
                    )
                if not previous or not previous["category"]:
                    missing[row["name_key"]] = {
                        "name_key": row["name_key"],
                        "drug_name_and_dose": row["item_name"],
                        "category": row["category"],
                    }
                if not create_missing:
                    errors.append(
                        {
                            "sheet": row["sheet"],
                            "row": row["row"],
                            "message": "Medicine not found: " + row["item_name"],
                        }
                    )
            rows.append(
                {
                    **row,
                    "medicine_id": str(master["_id"]) if master else None,
                    "medicine_version": master["version"] if master else None,
                    "item_name": master["drug_name_and_dose"] if master else row["item_name"],
                }
            )
        zones = {}
        if mode == "inventory":
            for sheet in parsed["selected_sheets"]:
                query = {"organisation_id": org, "deleted_at": None}
                query.update(
                    {"_id": ObjectId(zone_map[sheet])}
                    if sheet in zone_map
                    else {"name_key": medicine_key(sheet)}
                )
                matches = list(self.db.fab_zones.find(query, session=session).limit(2))
                if len(matches) != 1:
                    errors.append(
                        {
                            "sheet": sheet,
                            "row": None,
                            "message": "Zone missing or ambiguous. Create/select its real zone and provide an explicit mapping if needed.",
                        }
                    )
                    continue
                zone = matches[0]
                if any(value["id"] == str(zone["_id"]) for value in zones.values()):
                    errors.append(
                        {
                            "sheet": sheet,
                            "row": None,
                            "message": "Two selected sheets resolve to the same zone",
                        }
                    )
                occupied = any(
                    self.db[name].find_one(
                        {
                            "organisation_id": org,
                            "zone_id": zone["_id"],
                            **({"status": "OPEN"} if name == "fab_visits" else {}),
                        },
                        {"_id": 1},
                        session=session,
                    )
                    for name in ["fab_templates", "fab_batches", "fab_visits"]
                )
                if occupied:
                    errors.append(
                        {
                            "sheet": sheet,
                            "row": None,
                            "message": "Zone already has templates/batches or an open visit. Setup never overwrites existing inventory.",
                        }
                    )
                zones[sheet] = {
                    "id": str(zone["_id"]),
                    "version": zone["version"],
                    "name": zone["zone_name"],
                    "location": zone["location"],
                }
        groups = {}
        if mode == "inventory":
            for row in rows:
                group_key = (row["sheet"], row["name_key"])
                group = groups.setdefault(
                    group_key,
                    {
                        "sheet": row["sheet"],
                        "name_key": row["name_key"],
                        "item_name": row["item_name"],
                        "quantity": 0,
                        "source_rows": 0,
                    },
                )
                group["quantity"] += row["quantity"]
                group["source_rows"] += 1
                if group["quantity"] > 1_000_000_000:
                    errors.append(
                        {
                            "sheet": row["sheet"],
                            "row": row["row"],
                            "message": "Consolidated required quantity exceeds1000000000",
                        }
                    )
            for group in groups.values():
                group["required_quantity"] = max(1, group["quantity"])
        organisation = self.db.organisations.find_one({"_id": org}, session=session)
        plan = {
            "source_key": key,
            "source_sha256": parsed["source_sha256"],
            "mode": mode,
            "organisation": {"id": str(org), "name": organisation["name"], "slug": organisation["slug"]},
            "as_of": clinical_today().isoformat(),
            "selected_sheets": parsed["selected_sheets"],
            "available_sheets": parsed["sheets"],
            "zones": zones,
            "rows": rows,
            "errors": errors,
            "missing_medicines": list(missing.values()),
            "templates": list(groups.values()),
            "create_missing": create_missing,
            "values_notice": parsed.get("values_notice"),
            "skipped": parsed.get("skipped", []),
            "defaults_notice": "Opening brand and cost are not supplied (blank/0). A zero total uses required quantity1 and creates no zero-quantity batch.",
            "counts": {
                "source_rows": len(rows),
                "missing_medicines": len(missing),
                "templates": len(groups),
                "opening_batches": sum(row.get("quantity", 0) > 0 for row in rows),
                "zero_quantity_rows": sum(row.get("quantity") == 0 for row in rows),
            },
        }
        plan["preview_digest"] = digest(plan)
        return plan, masters

    def preview(self, principal, payload, sheets, *, zone_map=None, create_missing=False, mode="inventory"):
        self.role(principal)
        zone_map = {} if zone_map is None else zone_map
        parsed, key, create_missing = self.options(payload, sheets, zone_map, create_missing, mode)

        def action(session):
            existing = self.db.fab_imports.find_one(
                {"organisation_id": principal["membership"]["organisation_id"], "source_key": key},
                session=session,
            )
            if existing:
                return {"already_applied": True, "receipt": public(existing)}
            plan, _ = self.prepare(principal, parsed, key, zone_map, create_missing, mode, session)
            return {"already_applied": False, **plan}

        return self.service.transact(action, read_concern=ReadConcern("snapshot"))

    def apply(
        self,
        principal,
        payload,
        sheets,
        expected_digest,
        *,
        zone_map=None,
        create_missing=False,
        mode="inventory",
    ):
        self.role(principal)
        if not isinstance(expected_digest, str) or not re.fullmatch(r"[a-f0-9]{64}", expected_digest):
            raise HTTPException(422, "Apply requires the exact reviewed preview digest")
        zone_map = {} if zone_map is None else zone_map
        parsed, key, create_missing = self.options(payload, sheets, zone_map, create_missing, mode)

        def action(session):
            org = self.service.organisation_lock(principal, session, ["ADMIN", "DOCTOR"])
            existing = self.db.fab_imports.find_one(
                {"organisation_id": org, "source_key": key}, session=session
            )
            if existing:
                if (
                    existing["preview_digest"] != expected_digest
                    or existing["created_by"] != principal["user"]["_id"]
                ):
                    raise HTTPException(
                        409, "This workbook setup is already applied. Review its saved receipt."
                    )
                return public(existing)
            plan, masters = self.prepare(principal, parsed, key, zone_map, create_missing, mode, session)
            if not plan["rows"] or plan["errors"]:
                raise HTTPException(
                    422, {"message": "Correct setup preview errors before applying", "errors": plan["errors"]}
                )
            if plan["preview_digest"] != expected_digest:
                raise HTTPException(
                    409,
                    "The workbook, selected inventory, catalogue or business date changed. Review a fresh preview.",
                )
            stamp, user = datetime.now(timezone.utc), principal["user"]["_id"]
            meta = {"created_at": stamp, "updated_at": stamp, "created_by": user, "updated_by": user}
            import_id = ObjectId()
            for missing in plan["missing_medicines"]:
                masters[missing["name_key"]] = self.service.medicines.create_in_session(
                    principal,
                    MedicineCreate(
                        drug_name_and_dose=missing["drug_name_and_dose"], category=missing["category"]
                    ),
                    session,
                    "fab-setup",
                )
            contexts, templates = {}, {}
            for sheet, shown in plan["zones"].items():
                zone = self.db.fab_zones.find_one(
                    {"_id": ObjectId(shown["id"]), "organisation_id": org}, session=session
                )
                contexts[sheet] = {
                    "session": session,
                    "org": org,
                    "zone": zone,
                    "operation_id": ObjectId(),
                    "handler": actor(principal),
                    "effective_date": plan["as_of"],
                    **meta,
                }
            for group in plan["templates"]:
                context, master = contexts[group["sheet"]], masters[group["name_key"]]
                template = persisted(
                    TemplateDocument,
                    organisation_id=org,
                    zone_id=context["zone"]["_id"],
                    medicine_id=master["_id"],
                    medicine_name=master["drug_name_and_dose"],
                    identity_key=master["name_key"],
                    required_quantity=group["required_quantity"],
                    **meta,
                )
                self.db.fab_templates.insert_one(template, session=session)
                templates[(group["sheet"], group["name_key"])] = template
            saved_rows, expired_units = [], 0
            fab = FAB(self.service)
            for row in plan["rows"]:
                master = masters[row["name_key"]]
                saved = {
                    key: row[key]
                    for key in ["sheet", "row", "source_item", "category", "source_unit", "source_remarks"]
                }
                saved.update(
                    medicine_id=master["_id"],
                    medicine_version=master["version"],
                    medicine_name=master["drug_name_and_dose"],
                    medicine_category=master["category"],
                )
                if mode == "inventory":
                    context, template = contexts[row["sheet"]], templates[(row["sheet"], row["name_key"])]
                    batch = None
                    if row["quantity"]:
                        batch = fab.new_batch(
                            principal,
                            template,
                            row["quantity"],
                            "",
                            row["expiry_date"],
                            Decimal128("0"),
                            None,
                            context,
                        )
                        if row["expiry_date"] and row["expiry_date"] < plan["as_of"]:
                            save_removal(
                                self.service,
                                batch,
                                row["quantity"],
                                "zone",
                                plan["as_of"],
                                "SETUP_PAST_EXPIRY",
                                actor(principal),
                                context["operation_id"],
                                session,
                                zone=context["zone"],
                                actor=user,
                                request_id="fab-setup",
                            )
                            fab.change_batch(
                                principal, batch, 0, "EXPIRY", context, "Opening batch imported after expiry"
                            )
                            self.db.fab_batches.update_one(
                                {"_id": batch["_id"], "organisation_id": org},
                                {"$set": {"is_expired": True}},
                                session=session,
                            )
                            expired_units += row["quantity"]
                    saved.update(
                        zone_id=context["zone"]["_id"],
                        template_id=template["_id"],
                        batch_id=batch["_id"] if batch else None,
                        quantity=row["quantity"],
                        expiry_date=row["expiry_date"],
                    )
                saved_rows.append(saved)
            saved_zones = []
            for sheet, context in contexts.items():
                zone = context["zone"]
                changed = self.db.fab_zones.update_one(
                    {"_id": zone["_id"], "organisation_id": org, "version": zone["version"]},
                    {"$inc": {"version": 1}, "$set": {"updated_at": stamp, "updated_by": user}},
                    session=session,
                )
                if changed.modified_count != 1:
                    raise HTTPException(409, "Zone changed during setup; review a fresh preview")
                self.db.fab_operations.insert_one(
                    persisted(
                        OperationDocument,
                        _id=context["operation_id"],
                        organisation_id=org,
                        zone_id=zone["_id"],
                        kind="setup_imported",
                        subject_id=import_id,
                        request_key=f"setup:{import_id}:{zone['_id']}",
                        payload_fingerprint=expected_digest,
                        handler=actor(principal),
                        result={"import_id": str(import_id), "zone_version": zone["version"] + 1},
                        **meta,
                    ),
                    session=session,
                )
                saved_zones.append(
                    {
                        "sheet": sheet,
                        "id": str(zone["_id"]),
                        "name": zone["zone_name"],
                        "version": zone["version"] + 1,
                    }
                )
            counts = {
                **plan["counts"],
                "created_medicines": len(plan["missing_medicines"]),
                "expired_units": expired_units,
            }
            record = persisted(
                FABSetupDocument,
                _id=import_id,
                organisation_id=org,
                number=self.service.inventory.number("fab_import", org, user, session),
                source_key=key,
                source_sha256=parsed["source_sha256"],
                preview_digest=expected_digest,
                mode=mode,
                selected_sheets=list(sheets),
                zone_map=zone_map,
                create_missing=create_missing,
                as_of=plan["as_of"],
                handler=actor(principal),
                organisation=plan["organisation"],
                counts=counts,
                zones=saved_zones,
                rows=saved_rows,
                **meta,
            )
            self.db.fab_imports.insert_one(record, session=session)
            self.service.audit(
                session,
                "fab.setup_imported",
                user,
                org,
                import_id,
                "fab-setup",
                metadata={
                    "number": record["number"],
                    "source_sha256": parsed["source_sha256"],
                    "mode": mode,
                    **counts,
                },
            )
            return public(record)

        return self.service.transact(
            action,
            duplicate_detail="This FAB setup or catalogue entry was already created. Review the saved receipt or a fresh preview.",
        )


def run_setup(service, username, password, payload, sheets, *, apply=False, expected_digest=None, **options):
    token, _ = service.login("organisation", username, password, "fab-setup")
    principal = service.principal("organisation", token)
    result = {}
    try:
        setup = FABSetup(service)
        if apply:
            result.update(
                applied=True, receipt=setup.apply(principal, payload, sheets, expected_digest, **options)
            )
        else:
            result.update(applied=False, preview=setup.preview(principal, payload, sheets, **options))
        return result
    finally:
        try:
            service.logout(principal, "fab-setup")
        except HTTPException:
            result["signout_warning"] = (
                "Temporary setup-session sign-out failed; the import status is unchanged."
            )
