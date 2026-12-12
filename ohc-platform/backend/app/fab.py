"""Tenant-owned first-aid boxes, with real provenance and transactional stock history."""

import hashlib
import re
from datetime import datetime, timezone

from bson import ObjectId
from bson.decimal128 import Decimal128
from fastapi import HTTPException
from pymongo.read_concern import ReadConcern

from .documents import persisted
from .fab_documents import (
    FABEventDocument,
    OperationDocument,
    TemplateDocument,
    VisitDocument,
    ZoneBatchDocument,
    ZoneDocument,
)
from .inventory import money
from .inventory import public_batch as public_central_batch
from .medicine_schemas import medicine_key
from .worker_schemas import clinical_today


def actor(principal):
    return {
        "id": str(principal["user"]["_id"]),
        "name": principal["user"]["name"],
        "username": principal["user"]["username"],
        "role": principal["membership"]["role"],
    }


def public_zone(zone):
    return {
        "id": str(zone["_id"]),
        "custodian": zone.get("custodian"),
        "active": not bool(zone.get("archived_at")),
        "archived_at": zone["archived_at"].isoformat(timespec="milliseconds") if zone.get("archived_at") else None,
        "archive_reason": zone.get("archive_reason", ""),
        "box_code": f"FAB-{zone['number']:05d}",
        "destination_type": zone.get("destination_type", "first_aid_box"),
        **{key: zone.get(key, "") for key in ["holder_name", "holder_phone", "asset_reference"]},
        **{key: zone[key] for key in ["number", "version", "zone_name", "location"]},
    }


def public_visit(visit):
    return {
        "id": str(visit["_id"]),
        "number": visit["number"],
        "status": visit["status"],
        "zone": visit["zone"],
        "started_by": visit["started_by"],
        "closed_by": visit["closed_by"],
        "started_at": visit["created_at"].isoformat(timespec="milliseconds"),
        "closed_at": visit["closed_at"].isoformat(timespec="milliseconds") if visit["closed_at"] else None,
    }


def expired(batch):
    return batch["is_expired"] or bool(
        batch["expiry_date"] and batch["expiry_date"] < clinical_today().isoformat()
    )


def public_batch(batch):
    return {
        "id": str(batch["_id"]),
        "source_id": str(batch["source_id"]) if batch["source_id"] else None,
        **{
            key: batch[key]
            for key in [
                "number",
                "version",
                "source_type",
                "item_name",
                "brand",
                "quantity",
                "received_quantity",
                "expiry_date",
            ]
        },
        "per_unit_cost": str(batch["per_unit_cost"].to_decimal()),
        "is_expired": expired(batch),
        "available_quantity": 0 if expired(batch) else batch["quantity"],
        "returnable_quantity": 0
        if expired(batch)
        else min(batch["quantity"], batch.get("returnable_quantity", 0)),
    }


def fefo(batch):
    return (
        not batch["expiry_date"],
        batch["expiry_date"] or "",
        batch.get("procurement_date") or batch["created_at"].isoformat(),
        batch["number"],
    )


class FAB:
    def __init__(self, service):
        self.service, self.db = service, service.db

    @staticmethod
    def query(principal):
        return {"organisation_id": principal["membership"]["organisation_id"]}

    def zone(self, principal, target, session=None, include_deleted=False):
        if not ObjectId.is_valid(target):
            raise HTTPException(404, "FAB/Zone not found")
        found = self.db.fab_zones.find_one(
            {
                **self.query(principal),
                "_id": ObjectId(target),
                **({} if include_deleted else {"deleted_at": None}),
            },
            session=session,
        )
        if not found or (principal["membership"].get("access_profile") == "fab_custodian" and found.get("custodian_id") != principal["user"]["_id"]):
            raise HTTPException(404, "FAB/Zone not found")
        return found

    @staticmethod
    def require_active(zone):
        if zone.get('archived_at'):
            raise HTTPException(409, 'This box is archived. Restore it before making changes.')

    def zones(self, principal, page, page_size, search=""):
        query = {**self.query(principal), "deleted_at": None, "archived_at": None}
        if principal["membership"].get("access_profile") == "fab_custodian":
            query["custodian_id"] = principal["user"]["_id"]
        if search.strip():
            term = search.strip()
            query['$or'] = [{field: {'$regex': re.escape(term), '$options': 'i'}} for field in
                            ['zone_name', 'location', 'holder_name', 'holder_phone', 'asset_reference', 'custodian.name']]
            number = term.upper().removeprefix('FAB-')
            if number.isdigit():
                query['$or'].append({'number': int(number)})
        rows = (
            self.db.fab_zones.find(query)
            .sort([("zone_name", 1), ("_id", 1)])
            .skip((page - 1) * page_size)
            .limit(page_size)
        )
        return {
            "assigned_only": principal["membership"].get("access_profile") == "fab_custodian",
            "can_assign": principal["membership"]["role"] == "ADMIN",
            "items": [public_zone(row) for row in rows],
            "total": self.db.fab_zones.count_documents(query),
            "page": page,
            "page_size": page_size,
        }

    def perform(self, principal, target, kind, data, action, request_id, *, subject=None, allow_deleted=False):
        if principal["membership"].get("access_profile") == "fab_custodian" and kind not in {"replenishment_requested", "replenishment_received", "replenishment_exception_requested"}:
            raise HTTPException(403, "Custodians can request supplies and confirm receipt; OHC staff manage stock.")
        fingerprint = hashlib.sha256(
            (str(target) + ":" + kind + ":" + str(subject) + ":" + data.model_dump_json()).encode()
        ).hexdigest()

        def transact(session):
            org = self.service.organisation_lock(principal, session, ["ADMIN", "DOCTOR", "EMPLOYEE"])
            previous = self.db.fab_operations.find_one(
                {"organisation_id": org, "request_key": str(data.request_key)}, session=session
            )
            if previous:
                if (
                    previous["payload_fingerprint"] != fingerprint
                    or previous["created_by"] != principal["user"]["_id"]
                ):
                    raise HTTPException(
                        409,
                        "This FAB request already saved different details. Recover it unchanged or review its saved history.",
                    )
                return previous["result"]
            zone = self.zone(principal, target, session, include_deleted=allow_deleted) if target else None
            if zone and kind != "box_restored":
                self.require_active(zone)
            if zone and zone["version"] != data.zone_version:
                raise HTTPException(409, "FAB inventory or visit changed. Reload this zone before saving.")
            now = datetime.now(timezone.utc)
            context = {
                "session": session,
                "org": org,
                "zone": zone,
                "operation_id": ObjectId(),
                "handler": actor(principal),
                "created_at": now,
                "updated_at": now,
                "created_by": principal["user"]["_id"],
                "updated_by": principal["user"]["_id"],
            }
            result = action(context)
            saved_kind = 'excess_requested' if kind == 'batch_adjusted' and result.get('excess_request') else kind
            if zone:
                changed = self.db.fab_zones.update_one(
                    {"_id": zone["_id"], "organisation_id": org, "version": data.zone_version},
                    {
                        "$inc": {"version": 1},
                        "$set": {"updated_at": now, "updated_by": principal["user"]["_id"]},
                    },
                    session=session,
                )
                if changed.modified_count != 1:
                    raise HTTPException(409, "FAB changed. Reload before saving.")
                result["zone_version"] = data.zone_version + 1
            self.db.fab_operations.insert_one(
                persisted(
                    OperationDocument,
                    id=context["operation_id"],
                    organisation_id=org,
                    zone_id=zone["_id"] if zone else ObjectId(result["zone"]["id"]),
                    kind=saved_kind,
                    subject_id=ObjectId(subject) if subject and ObjectId.is_valid(subject) else None,
                    request_key=str(data.request_key),
                    payload_fingerprint=fingerprint,
                    handler=context["handler"],
                    result=result,
                    **self.meta(context),
                ),
                session=session,
            )
            self.service.audit(
                session,
                "fab." + saved_kind,
                principal["user"]["_id"],
                org,
                zone["_id"] if zone else ObjectId(result["zone"]["id"]),
                request_id,
                metadata={
                    "operation_id": str(context["operation_id"]),
                    "zone_version": result.get("zone_version", 1),
                    "lines": len(result.get("results", [])),
                    "subject_id": subject,
                },
            )
            return result

        return self.service.transact(
            transact,
            duplicate_detail="That FAB template or open visit already exists. Reload before trying again.",
        )

    @staticmethod
    def meta(context):
        return {key: context[key] for key in ["created_at", "updated_at", "created_by", "updated_by"]}

    def create_zone(self, principal, data, request_id):
        def action(c):
            c["request_id"] = request_id
            record = persisted(
                ZoneDocument,
                organisation_id=c["org"],
                number=self.service.inventory.number("fab_zone", c["org"], c["created_by"], c["session"]),
                zone_name=data.zone_name,
                name_key=medicine_key(data.zone_name),
                location=data.location,
                holder_name=data.holder_name.strip(),
                holder_phone=data.holder_phone.strip(),
                asset_reference=data.asset_reference.strip(),
                **self.meta(c),
            )
            self.db.fab_zones.insert_one(record, session=c["session"])
            return {"zone": public_zone(record), "zone_version": 1}

        return self.perform(principal, None, "zone_created", data, action, request_id)

    def event(self, principal, batch, kind, previous, final, c, reason, visit=None):
        effective_date = c.get("effective_date") or clinical_today().isoformat()
        if c.get("event_count", 0) >= 10000:
            raise HTTPException(
                422, "This operation needs more than 10000 batch events. Save fewer medicines together."
            )
        c["event_count"] = c.get("event_count", 0) + 1
        zone = c["zone"]
        self.db.fab_events.insert_one(
            persisted(
                FABEventDocument,
                organisation_id=c["org"],
                zone_id=zone["_id"],
                template_id=batch["template_id"],
                medicine_id=batch["medicine_id"],
                operation_id=c["operation_id"],
                visit_id=visit["_id"] if visit else None,
                batch_id=batch["_id"],
                source_id=batch["source_id"],
                kind=kind,
                effective_date=effective_date,
                previous_quantity=previous,
                quantity=final - previous,
                final_quantity=final,
                stock=public_batch(batch),
                zone={"id": str(zone["_id"]), "name": zone["zone_name"], "location": zone["location"]},
                handler=c["handler"],
                reason=reason,
                **self.meta(c),
            ),
            session=c["session"],
        )
        self.service.inventory.move(
            principal,
            batch,
            kind,
            final - previous,
            effective_date,
            c["operation_id"],
            c["session"],
            location_kind="zone",
            zone_id=zone["_id"],
        )

    def new_batch(self, principal, template, quantity, brand, expiry_date, cost, source, c, visit=None):
        record = persisted(
            ZoneBatchDocument,
            organisation_id=c["org"],
            zone_id=c["zone"]["_id"],
            template_id=template["_id"],
            medicine_id=template["medicine_id"],
            number=self.service.inventory.number("fab_batch", c["org"], c["created_by"], c["session"]),
            source_type="CENTRAL_STOCK" if source else "OPENING",
            source_id=source["_id"] if source else None,
            item_name=template["medicine_name"],
            brand=brand,
            quantity=quantity,
            received_quantity=quantity,
            returnable_quantity=quantity if source else 0,
            expiry_date=expiry_date,
            per_unit_cost=cost,
            **self.meta(c),
        )
        self.db.fab_batches.insert_one(record, session=c["session"])
        self.event(
            principal,
            record,
            "FAB_ALLOCATION" if source else "FAB_OPENING",
            0,
            quantity,
            c,
            "Central replenishment" if source else "Existing opening stock",
            visit,
        )
        return record

    def template(self, principal, target, data, request_id):
        def action(c):
            c["request_id"] = request_id
            master = self.service.medicines.get(principal, data.medicine_id, c["session"])
            if master["version"] != data.medicine_version:
                raise HTTPException(
                    409, "Medicine details changed. Select the current catalogue entry again."
                )
            if (
                self.db.fab_templates.count_documents(
                    {**self.query(principal), "zone_id": c["zone"]["_id"], "archived_at": None},
                    session=c["session"],
                )
                >= 1000
            ):
                raise HTTPException(422, "A FAB supports up to 1000 template lines")
            if data.opening_quantity and data.expiry_date and data.expiry_date < clinical_today():
                raise HTTPException(
                    422, "Opening stock has already expired. Record usable opening stock only."
                )
            record = persisted(
                TemplateDocument,
                organisation_id=c["org"],
                zone_id=c["zone"]["_id"],
                medicine_id=master["_id"],
                medicine_name=master["drug_name_and_dose"],
                identity_key=medicine_key(master["drug_name_and_dose"]),
                required_quantity=data.required_quantity,
                **self.meta(c),
            )
            self.db.fab_templates.insert_one(record, session=c["session"])
            if data.opening_quantity:
                self.new_batch(
                    principal,
                    record,
                    data.opening_quantity,
                    data.brand.strip(),
                    data.expiry_date.isoformat() if data.expiry_date else None,
                    Decimal128(money(data.per_unit_cost, 4)),
                    None,
                    c,
                )
            return {
                "template": {
                    "id": str(record["_id"]),
                    "medicine_name": record["medicine_name"],
                    "required_quantity": record["required_quantity"],
                }
            }

        return self.perform(principal, target, "template_created", data, action, request_id)

    def visit(self, principal, target, data, request_id, close=False):
        def action(c):
            c["request_id"] = request_id
            query = {**self.query(principal), "zone_id": c["zone"]["_id"], "status": "OPEN"}
            visit = self.db.fab_visits.find_one(query, session=c["session"])
            if close:
                if not visit or str(visit["_id"]) != data.visit_id:
                    raise HTTPException(409, "This visit is no longer open. Reload the zone.")
                visit.update(
                    status="CLOSED",
                    closed_by=c["handler"],
                    closed_at=c["created_at"],
                    updated_at=c["created_at"],
                    updated_by=c["created_by"],
                )
                self.db.fab_visits.replace_one({"_id": visit["_id"]}, visit, session=c["session"])
            else:
                if visit:
                    raise HTTPException(409, "This FAB already has an open visit. Reload the zone.")
                visit = persisted(
                    VisitDocument,
                    organisation_id=c["org"],
                    zone_id=c["zone"]["_id"],
                    number=self.service.inventory.number(
                        "fab_visit", c["org"], c["created_by"], c["session"]
                    ),
                    zone={
                        "id": str(c["zone"]["_id"]),
                        "name": c["zone"]["zone_name"],
                        "location": c["zone"]["location"],
                    },
                    started_by=c["handler"],
                    **self.meta(c),
                )
                self.db.fab_visits.insert_one(visit, session=c["session"])
            return {"visit": public_visit(visit)}

        return self.perform(
            principal, target, "visit_closed" if close else "visit_opened", data, action, request_id
        )

    def inventory(self, principal, target):
        def action(session):
            zone = self.zone(principal, target, session)
            scope = {**self.query(principal), "zone_id": zone["_id"]}
            templates = list(
                self.db.fab_templates.find({**scope, "archived_at": None}, session=session)
                .sort([("medicine_name", 1), ("_id", 1)])
                .limit(1001)
            )
            batches = list(self.db.fab_batches.find(scope, session=session).limit(10001))
            if len(templates) > 1000 or len(batches) > 10000:
                raise HTTPException(422, "This FAB exceeds the inventory preview limit and needs review")
            grouped = {}
            for batch in sorted(batches, key=fefo):
                grouped.setdefault(batch["template_id"], []).append(batch)
            central = list(
                self.db.stock_batches.find(
                    {
                        **self.query(principal),
                        "medicine_id": {"$in": [row["medicine_id"] for row in templates]},
                        "units": {"$gt": 0},
                        "is_expired": False,
                        "$or": [
                            {"expiry_date": None},
                            {"expiry_date": {"$gte": clinical_today().isoformat()}},
                        ],
                    },
                    session=session,
                ).limit(10001)
            )
            if len(central) > 10000:
                raise HTTPException(422, "More than 10000 matching central batches need review")
            if principal["membership"].get("access_profile") == "fab_custodian":
                central = []
            available_central = {}
            for row in central:
                key = (row["medicine_id"], medicine_key(row["item_name"]))
                available_central[key] = available_central.get(key, 0) + row["units"]
            inventory = []
            for template in templates:
                rows = grouped.get(template["_id"], [])
                current = sum(row["quantity"] for row in rows)
                available = sum(row["quantity"] for row in rows if not expired(row))
                required = template["required_quantity"]
                inventory.append(
                    {
                        "template_id": str(template["_id"]),
                        "medicine_id": str(template["medicine_id"]),
                        "medicine_name": template["medicine_name"],
                        "required_quantity": required,
                        "current_quantity": current,
                        "available_quantity": available,
                        "expired_quantity": current - available,
                        "remaining_quantity": required - available,
                        "status": "EMPTY"
                        if available == 0
                        else "SHORT"
                        if available < required
                        else "OVERSTOCK"
                        if available > required
                        else "FULL",
                        "batches": [public_batch(row) for row in rows],
                        "central_available": available_central.get(
                            (template["medicine_id"], template["identity_key"]), 0
                        ),
                    }
                )
            visit = self.db.fab_visits.find_one({**scope, "status": "OPEN"}, session=session)
            return {
                "zone": public_zone(zone),
                "visit": public_visit(visit) if visit else None,
                "inventory": inventory,
            }

        return self.service.transact(action, read_concern=ReadConcern("snapshot"))

    def require_visit(self, principal, data, c):
        visit = self.db.fab_visits.find_one(
            {
                **self.query(principal),
                "zone_id": c["zone"]["_id"],
                "_id": ObjectId(data.visit_id),
                "status": "OPEN",
            },
            session=c["session"],
        )
        if not visit:
            raise HTTPException(409, "Open a current FAB visit before changing inventory")
        return visit

    def change_batch(self, principal, batch, quantity, kind, c, reason, visit=None):
        previous = batch["quantity"]
        returnable = (
            min(batch["returnable_quantity"], quantity)
            if quantity < previous
            else batch["returnable_quantity"]
        )
        changed = self.db.fab_batches.update_one(
            {**self.query(principal), "_id": batch["_id"], "version": batch["version"]},
            {
                "$set": {
                    "quantity": quantity,
                    "returnable_quantity": returnable,
                    "updated_at": c["updated_at"],
                    "updated_by": c["updated_by"],
                },
                "$inc": {"version": 1},
            },
            session=c["session"],
        )
        if changed.modified_count != 1:
            raise HTTPException(409, "A FAB batch changed. Reload the zone before saving.")
        batch.update(quantity=quantity, returnable_quantity=returnable, version=batch["version"] + 1)
        self.event(principal, batch, kind, previous, quantity, c, reason, visit)

    def allocate(self, principal, template, quantity, c, visit, choice=None):
        today = clinical_today().isoformat()
        query = {
            **self.query(principal),
            "medicine_id": template["medicine_id"],
            "units": {"$gt": 0},
            "is_expired": False,
            "$or": [{"expiry_date": None}, {"expiry_date": {"$gte": today}}],
        }
        if choice:
            query["_id"] = ObjectId(choice.batch_id)
        batches = list(self.db.stock_batches.find(query, session=c["session"]).limit(1001))
        if len(batches) > 1000:
            raise HTTPException(422, "More than 1000 central batches need review before allocation")
        batches = sorted(
            [row for row in batches if medicine_key(row["item_name"]) == template["identity_key"]], key=fefo
        )
        if choice and (not batches or batches[0]["version"] != choice.batch_version):
            raise HTTPException(
                409, "The selected central batch is unavailable or changed. Select its current version."
            )
        if sum(batch["units"] for batch in batches) < quantity:
            raise HTTPException(
                409,
                f"Insufficient eligible central stock for {template['medicine_name']}. No inventory changes were saved.",
            )
        remaining = quantity
        for batch in batches:
            if not remaining:
                break
            take = min(batch["units"], remaining)
            changed = self.db.stock_batches.update_one(
                {
                    **self.query(principal),
                    "_id": batch["_id"],
                    "version": batch["version"],
                    "units": {"$gte": take},
                },
                {
                    "$inc": {"units": -take, "version": 1},
                    "$set": {"updated_at": c["updated_at"], "updated_by": c["updated_by"]},
                },
                session=c["session"],
            )
            if changed.modified_count != 1:
                raise HTTPException(409, "Central stock changed. Reload before allocating.")
            self.service.inventory.move(
                principal, batch, "FAB_ALLOCATION", -take, c.get("effective_date") or today, c["operation_id"], c["session"]
            )
            self.new_batch(
                principal,
                template,
                take,
                batch["brand"],
                batch["expiry_date"],
                batch["per_unit_cost"],
                batch,
                c,
                visit,
            )
            remaining -= take

    def save_inventory(self, principal, target, data, request_id, reconcile=False, stock_count=False):
        def action(c):
            visit = self.require_visit(principal, data, c)
            results = []
            for item in data.items:
                template = self.db.fab_templates.find_one(
                    {
                        **self.query(principal),
                        "zone_id": c["zone"]["_id"],
                        "_id": ObjectId(item.template_id),
                        "archived_at": None,
                    },
                    session=c["session"],
                )
                if not template:
                    raise HTTPException(404, "FAB template medicine not found")
                batches = list(
                    self.db.fab_batches.find(
                        {
                            **self.query(principal),
                            "zone_id": c["zone"]["_id"],
                            "template_id": template["_id"],
                            "quantity": {"$gt": 0},
                        },
                        session=c["session"],
                    ).limit(1001)
                )
                if len(batches) > 1000:
                    raise HTTPException(422, "More than 1000 FAB batches need review before saving")
                current = sum(batch["quantity"] for batch in batches)
                if (reconcile or stock_count) and item.physical_quantity is None:
                    raise HTTPException(422, "Enter a physical count for every reconciliation line")
                physical = item.physical_quantity if item.physical_quantity is not None else current
                if stock_count and item.allocation_quantity:
                    raise HTTPException(422, "Stock counts cannot include central allocations")
                if physical > current:
                    if reconcile:
                        results.append(
                            {
                                "template_id": item.template_id,
                                "system_quantity": current,
                                "counted_quantity": physical,
                                "status": "SKIPPED_PHYSICAL_GREATER_THAN_SYSTEM",
                            }
                        )
                        continue
                    raise HTTPException(
                        422,
                        "Physical stock cannot exceed current stock. Use Adjust Batch on the identified FAB batch for a known overage.",
                    )
                consumed = current - physical
                if consumed and any(expired(batch) for batch in batches):
                    raise HTTPException(
                        409, "Expired FAB batches need recorded cleanup before a physical count can be saved"
                    )
                remaining = consumed
                for batch in sorted(batches, key=fefo):
                    if not remaining:
                        break
                    take = min(batch["quantity"], remaining)
                    self.change_batch(
                        principal, batch, batch["quantity"] - take, "FAB_CONSUMPTION", c, data.reason, visit
                    )
                    remaining -= take
                if item.allocation_quantity:
                    self.allocate(principal, template, item.allocation_quantity, c, visit)
                results.append(
                    {
                        "template_id": item.template_id,
                        "previous_quantity": current,
                        "counted_quantity": physical,
                        "consumed_quantity": consumed,
                        "allocated_quantity": item.allocation_quantity,
                        "final_quantity": physical + item.allocation_quantity,
                        "status": "SUCCESS",
                    }
                )
            if (
                not reconcile
                and not stock_count
                and not any(
                    row.get("consumed_quantity", 0) or row.get("allocated_quantity", 0) for row in results
                )
            ):
                raise HTTPException(422, "No inventory changes to save")
            return {
                "results": results,
                "skipped_medicines": sum(row["status"].startswith("SKIPPED") for row in results),
            }

        return self.perform(
            principal,
            target,
            "reconciled" if reconcile else "counted" if stock_count else "save_inventory",
            data,
            action,
            request_id,
        )

    def get_template(self, principal, target, c):
        if not ObjectId.is_valid(target):
            raise HTTPException(404, "FAB template medicine not found")
        record = self.db.fab_templates.find_one(
            {
                **self.query(principal),
                "zone_id": c["zone"]["_id"],
                "_id": ObjectId(target),
                "archived_at": None,
            },
            session=c["session"],
        )
        if not record:
            raise HTTPException(404, "FAB template medicine not found")
        return record

    def central_stock(self, principal, target, template_id, page, page_size, search):
        zone = self.zone(principal, target)
        template = self.get_template(principal, template_id, {"zone": zone, "session": None})
        query = {
            **self.query(principal),
            "medicine_id": template["medicine_id"],
            "units": {"$gt": 0},
            "is_expired": False,
            "$or": [{"expiry_date": None}, {"expiry_date": {"$gte": clinical_today().isoformat()}}],
        }
        rows = list(self.db.stock_batches.find(query).limit(1001))
        if len(rows) > 1000:
            raise HTTPException(422, "More than1000 central batches need review")
        needle = search.strip().casefold()
        rows = sorted(
            [
                row
                for row in rows
                if medicine_key(row["item_name"]) == template["identity_key"]
                and (
                    not needle
                    or any(needle in row[field].casefold() for field in ["item_name", "brand", "vendor"])
                )
            ],
            key=fefo,
        )
        return {
            "items": [public_central_batch(row) for row in rows[(page - 1) * page_size : page * page_size]],
            "total": len(rows),
            "page": page,
            "page_size": page_size,
        }

    def edit_template(self, principal, target, template_id, data, request_id):
        def action(c):
            template = self.get_template(principal, template_id, c)
            self.db.fab_templates.update_one(
                {"_id": template["_id"], **self.query(principal)},
                {
                    "$set": {
                        "required_quantity": data.required_quantity,
                        "updated_at": c["updated_at"],
                        "updated_by": c["updated_by"],
                    }
                },
                session=c["session"],
            )
            return {"template_id": template_id, "required_quantity": data.required_quantity}

        return self.perform(
            principal, target, "template_updated", data, action, request_id, subject=template_id
        )

    def direct_allocate(self, principal, target, data, request_id):
        def action(c):
            visit = self.require_visit(principal, data, c)
            template = self.get_template(principal, data.template_id, c)
            self.allocate(principal, template, data.quantity, c, visit, choice=data)
            return {"allocated_quantity": data.quantity, "template_id": data.template_id}

        return self.perform(principal, target, "allocated", data, action, request_id)

    def consume(self, principal, target, data, request_id):
        def action(c):
            visit = self.require_visit(principal, data, c)
            template = self.get_template(principal, data.template_id, c)
            batches = list(
                self.db.fab_batches.find(
                    {
                        **self.query(principal),
                        "zone_id": c["zone"]["_id"],
                        "template_id": template["_id"],
                        "quantity": {"$gt": 0},
                    },
                    session=c["session"],
                ).limit(1001)
            )
            if len(batches) > 1000:
                raise HTTPException(422, "More than 1000 FAB batches need review")
            if sum(row["quantity"] for row in batches if not expired(row)) < data.quantity:
                raise HTTPException(409, "Insufficient usable FAB stock for this consumption")
            remaining = data.quantity
            for batch in sorted([row for row in batches if not expired(row)], key=fefo):
                if not remaining:
                    break
                take = min(remaining, batch["quantity"])
                self.change_batch(
                    principal, batch, batch["quantity"] - take, "FAB_CONSUMPTION", c, data.reason, visit
                )
                remaining -= take
            return {"consumed_quantity": data.quantity, "template_id": data.template_id}

        return self.perform(principal, target, "consumed", data, action, request_id)

    def adjust_batch(self, principal, target, batch_id, data, request_id):
        def action(c):
            visit = self.require_visit(principal, data, c)
            if not ObjectId.is_valid(batch_id):
                raise HTTPException(404, "FAB inventory batch not found")
            batch = self.db.fab_batches.find_one(
                {**self.query(principal), "zone_id": c["zone"]["_id"], "_id": ObjectId(batch_id)},
                session=c["session"],
            )
            if not batch:
                raise HTTPException(404, "FAB inventory batch not found")
            if batch["version"] != data.batch_version:
                raise HTTPException(409, "This FAB batch changed. Reload before correcting its count.")
            if batch["quantity"] == data.new_quantity:
                raise HTTPException(422, "New quantity is the same as the current quantity")
            previous = batch["quantity"]
            if data.new_quantity > previous:
                from .fab_excess import FABExcessStock
                return FABExcessStock(self.service).request(principal, batch, data, c, visit)
            self.change_batch(principal, batch, data.new_quantity, "FAB_ADJUSTMENT", c, data.reason, visit)
            return {
                "batch_id": batch_id,
                "previous_quantity": previous,
                "new_quantity": data.new_quantity,
                "difference": data.new_quantity - previous,
            }

        return self.perform(principal, target, "batch_adjusted", data, action, request_id, subject=batch_id)

    def delete_zone(self, principal, target, data, request_id):
        def action(c):
            scope = {**self.query(principal), "zone_id": c["zone"]["_id"]}
            if self.db.fab_replenishments.find_one(
                {**scope, "status": {"$in": ["Requested", "Approved", "Issued", "Partially received"]}},
                session=c["session"],
            ):
                raise HTTPException(409, "Complete or reject this box's replenishment request before deleting it.")
            open_visit = self.db.fab_visits.find_one({**scope, "status": "OPEN"}, session=c["session"])
            if open_visit:
                self.db.fab_visits.update_one(
                    {"_id": open_visit["_id"], **scope, "status": "OPEN"},
                    {
                        "$set": {
                            "status": "CLOSED",
                            "closed_at": c["created_at"],
                            "closed_by": c["handler"],
                            "updated_at": c["updated_at"],
                            "updated_by": c["updated_by"],
                        }
                    },
                    session=c["session"],
                )
            batches = list(
                self.db.fab_batches.find({**scope, "quantity": {"$gt": 0}}, session=c["session"]).limit(1001)
            )
            if len(batches) > 1000:
                raise HTTPException(
                    422, "This zone has more than 1000 live batches and needs review before deletion"
                )
            returned, removed = 0, 0
            for batch in batches:
                quantity = batch["quantity"]
                eligible = (
                    min(quantity, batch["returnable_quantity"])
                    if data.return_to_stock and batch["source_type"] == "CENTRAL_STOCK" and not expired(batch)
                    else 0
                )
                if eligible:
                    source = self.service.dispensing.batch(principal, str(batch["source_id"]), c["session"])
                    if source["is_expired"] or (
                        source["expiry_date"] and source["expiry_date"] < clinical_today().isoformat()
                    ):
                        eligible = 0
                    elif source["medicine_id"] != batch["medicine_id"] or medicine_key(
                        source["item_name"]
                    ) != medicine_key(batch["item_name"]):
                        raise HTTPException(
                            409, "Original central batch identity needs review before returning this stock"
                        )
                    else:
                        changed = self.db.stock_batches.update_one(
                            {**self.query(principal), "_id": source["_id"], "version": source["version"]},
                            {
                                "$inc": {"units": eligible, "version": 1},
                                "$set": {"updated_at": c["updated_at"], "updated_by": c["updated_by"]},
                            },
                            session=c["session"],
                        )
                        if changed.modified_count != 1:
                            raise HTTPException(
                                409, "Central stock changed before the return. Reload the zone."
                            )
                        self.service.inventory.move(
                            principal,
                            source,
                            "FAB_RETURN",
                            eligible,
                            clinical_today().isoformat(),
                            c["operation_id"],
                            c["session"],
                        )
                        self.change_batch(
                            principal,
                            batch,
                            quantity - eligible,
                            "FAB_RETURN",
                            c,
                            "Zone deletion return to original central stock",
                        )
                        returned += eligible
                if batch["quantity"]:
                    removed += batch["quantity"]
                    self.change_batch(
                        principal,
                        batch,
                        0,
                        "FAB_ZONE_REMOVAL",
                        c,
                        "Zone deletion; opening, unreturned or expired stock removed",
                    )
            self.db.fab_zones.update_one(
                {"_id": c["zone"]["_id"], "organisation_id": c["org"]},
                {"$set": {"deleted_at": c["created_at"], "deleted_by": c["created_by"]}},
                session=c["session"],
            )
            return {"deleted": True, "returned_units": returned, "removed_units": removed}

        return self.perform(principal, target, "zone_deleted", data, action, request_id)
