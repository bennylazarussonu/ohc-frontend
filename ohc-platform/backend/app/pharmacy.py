"""Explicit cross-organisation purchasing, isolated from clinical and stock writes."""

from .wording_templates import snapshot_wording
import hashlib
import json
import re
from datetime import datetime, timezone
from decimal import ROUND_HALF_UP, Decimal

from bson import ObjectId
from bson.decimal128 import Decimal128
from fastapi import HTTPException
from pymongo import ReturnDocument

from .documents import persisted
from .pharmacy_schemas import (
    IndentDocument,
    IndentRevisionDocument,
    OrderDocument,
    PartnershipDocument,
    QuoteDocument,
    QuoteRevisionDocument,
)
from .worker_schemas import clinical_today


def money(value):
    return Decimal(str(value)).quantize(Decimal(".01"), rounding=ROUND_HALF_UP)


def fingerprint(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, default=str).encode()).hexdigest()


def identifier(value):
    if not ObjectId.is_valid(value):
        raise HTTPException(404, "Record not found")
    return ObjectId(value)


class Pharmacy:
    def __init__(self, service):
        self.service, self.db = service, service.db
        from .pharmacy_stock import PharmacyStock

        self.stock = PharmacyStock(self)
        from .pharmacy_vendors import PharmacyVendors

        self.vendors = PharmacyVendors(self)
        from .pharmacy_purchases import PharmacyPurchases

        self.purchases = PharmacyPurchases(self)
        from .pharmacy_documents import PharmacyDocuments

        self.documents = PharmacyDocuments(self)
        from .pharmacy_approvals import PharmacyApprovals

        self.approvals = PharmacyApprovals(self)

    def guard(self, principal, mode=None, session=None, write=False, request_write=False):
        from .access_control import effective_permissions, is_configured, required_permission
        from .documents import request_context
        if principal["audience"] != "organisation":
            raise HTTPException(403, "Organisation access required")
        org_id = principal["membership"]["organisation_id"]
        if write:
            roles = ["ADMIN", "EMPLOYEE", "DOCTOR"] if request_write and mode == "internal" else ["ADMIN", "EMPLOYEE"]
            self.service.organisation_lock(principal, session, roles)
        organisation = self.db.organisations.find_one({"_id": org_id, "active": True}, session=session)
        member = self.db.memberships.find_one(
            {"organisation_id": org_id, "user_id": principal["user"]["_id"], "active": True}, session=session
        )
        if not organisation or "pharmacy" not in organisation["modules"]:
            raise HTTPException(403, "Pharmacy is not enabled", headers={"X-OHC-Module-Disabled": "pharmacy"})
        actual = organisation.get("pharmacy_mode")
        if actual not in ("internal", "commercial") or (mode and mode != actual):
            raise HTTPException(403, "Ask Superadmin to configure the correct pharmacy operating mode")
        if actual == "internal" and "ohc" not in organisation["modules"]:
            raise HTTPException(403, "Internal Pharmacy requires OHC access")
        context = request_context.get()
        configured_allowed = bool(member and is_configured(member) and required_permission(context.get('path', ''), context.get('method', 'POST')) in effective_permissions(member, organisation))
        if not member or not (configured_allowed or
            member["role"] == "ADMIN" or (member["role"] == "EMPLOYEE" and member.get("procurement_enabled"))
            or (not write and actual == "internal" and member["role"] == "EMPLOYEE" and member.get("procurement_approver"))
            or ((not write or request_write and mode == "internal") and actual == "internal" and member["role"] == "DOCTOR")
        ):
            raise HTTPException(
                403, "Procurement is managed by designated staff. Ask your administrator for access."
            )
        return organisation

    def stamp(self, principal, **fields):
        now = datetime.now(timezone.utc)
        return {
            "_id": ObjectId(),
            "schema_version": 1,
            "created_at": now,
            "updated_at": now,
            "created_by": principal["user"]["_id"],
            "updated_by": principal["user"]["_id"],
            "version": 1,
            **fields,
        }

    def person(self, user_id, organisation_id=None, session=None):
        """A safe person label for shared procurement documents.

        The immutable audit event retains the complete identity snapshot. The
        document view needs only enough context for a colleague to understand
        who completed the workflow step.
        """
        if not user_id:
            return None
        user = self.db.users.find_one({"_id": user_id}, {"name": 1, "username": 1}, session=session)
        if not user:
            return {"id": str(user_id), "name": "Former user"}
        membership = (
            self.db.memberships.find_one(
                {"user_id": user_id, "organisation_id": organisation_id}, {"role": 1}, session=session
            )
            if organisation_id
            else None
        )
        return {
            "id": str(user_id),
            "name": user.get("name") or user.get("username") or "User",
            "role": membership.get("role") if membership else None,
        }

    def number(self, org, kind, session):
        counter = self.db.counters.find_one_and_update(
            {"_id": f"pharmacy:{org}:{kind}"},
            {"$inc": {"value": 1}},
            upsert=True,
            return_document=ReturnDocument.AFTER,
            session=session,
        )
        return f"{kind}-{counter['value']:05d}"

    def active_partnership(self, buyer, supplier, session=None, lock=False):
        # Lock all participant organisations in stable order to serialize entitlement changes.
        rows = {}
        for target in sorted([buyer, supplier], key=str):
            rows[target] = (
                self.db.organisations.find_one_and_update(
                    {"_id": target, "active": True},
                    {"$inc": {"lock_version": 1}},
                    return_document=ReturnDocument.AFTER,
                    session=session,
                )
                if lock
                else self.db.organisations.find_one({"_id": target, "active": True}, session=session)
            )
        b, s = rows.get(buyer), rows.get(supplier)
        if (
            not b
            or not s
            or b.get("pharmacy_mode") != "internal"
            or s.get("pharmacy_mode") != "commercial"
            or "pharmacy" not in b["modules"]
            or "ohc" not in b["modules"]
            or "pharmacy" not in s["modules"]
        ):
            raise HTTPException(
                409, "The OHC or supplying pharmacy is inactive or no longer configured for this relationship"
            )
        if not self.db.pharmacy_partnerships.find_one(
            {"buyer_id": buyer, "supplier_id": supplier, "active": True}, session=session
        ):
            raise HTTPException(409, "This pharmacy is not an approved active partner")
        return b, s

    def save_partner(self, principal, data, request_id):
        buyer, supplier = identifier(data.buyer_id), identifier(data.supplier_id)
        if buyer == supplier:
            raise HTTPException(422, "Select a separate supplying organisation")

        def action(session):
            for target in sorted([buyer, supplier], key=str):
                self.service.platform_organisation_lock(principal, target, session)
            b = self.db.organisations.find_one({"_id": buyer}, session=session)
            s = self.db.organisations.find_one({"_id": supplier}, session=session)
            if data.active and (
                not b["active"]
                or not s["active"]
                or b.get("pharmacy_mode") != "internal"
                or s.get("pharmacy_mode") != "commercial"
                or not {"ohc", "pharmacy"} <= set(b["modules"])
                or "pharmacy" not in s["modules"]
            ):
                raise HTTPException(
                    422, "Connect an active Internal Pharmacy OHC to an active Commercial Pharmacy"
                )
            previous = self.db.pharmacy_partnerships.find_one(
                {"buyer_id": buyer, "supplier_id": supplier}, session=session
            )
            if data.active and (not previous or not previous["active"]):
                for key, target in (("buyer_id", buyer), ("supplier_id", supplier)):
                    if (
                        self.db.pharmacy_partnerships.count_documents(
                            {key: target, "active": True}, session=session
                        )
                        >= 100
                    ):
                        raise HTTPException(
                            422,
                            "An organisation can have up to 100 active pharmacy connections in this release",
                        )
            if previous:
                self.db.pharmacy_partnerships.update_one(
                    {"_id": previous["_id"]},
                    {
                        "$set": {
                            "active": data.active,
                            "updated_at": datetime.now(timezone.utc),
                            "updated_by": principal["user"]["_id"],
                        },
                        "$inc": {"version": 1},
                    },
                    session=session,
                )
            else:
                self.db.pharmacy_partnerships.insert_one(
                    persisted(
                        PartnershipDocument,
                        **self.stamp(principal, buyer_id=buyer, supplier_id=supplier, active=data.active),
                    ),
                    session=session,
                )
            self.service.audit(
                session,
                "pharmacy.partner_updated",
                principal["user"]["_id"],
                buyer,
                request_id=request_id,
                scope="platform",
                metadata={"supplier_id": str(supplier), "active": data.active},
            )
            return {"buyer_id": str(buyer), "supplier_id": str(supplier), "active": data.active}

        return self.service.transact(action)

    def partners(self, principal):
        org = self.guard(principal)
        internal = org["pharmacy_mode"] == "internal"
        key, other = ("buyer_id", "supplier_id") if internal else ("supplier_id", "buyer_id")
        relations = list(self.db.pharmacy_partnerships.find({key: org["_id"], "active": True}).limit(100))
        targets = {row[other] for row in relations}
        mode = "commercial" if internal else "internal"
        rows = self.db.organisations.find(
            {"_id": {"$in": list(targets)}, "active": True, "modules": "pharmacy", "pharmacy_mode": mode}
        ).sort("name", 1)
        return {
            "items": [
                {"id": str(row["_id"]), "name": row["name"]}
                for row in rows
                if mode != "internal" or "ohc" in row["modules"]
            ]
        }

    def platform_partners(self, principal, org_id):
        target = self.service.platform_organisation_lock(principal, org_id)
        rows = list(
            self.db.pharmacy_partnerships.find({"$or": [{"buyer_id": target}, {"supplier_id": target}]})
            .sort([("active", -1), ("updated_at", -1)])
            .limit(100)
        )
        ids = {row[key] for row in rows for key in ("buyer_id", "supplier_id")}
        names = {row["_id"]: row["name"] for row in self.db.organisations.find({"_id": {"$in": list(ids)}})}
        return {
            "items": [
                {
                    "buyer_id": str(row["buyer_id"]),
                    "supplier_id": str(row["supplier_id"]),
                    "buyer_name": names.get(row["buyer_id"], "Unavailable"),
                    "supplier_name": names.get(row["supplier_id"], "Unavailable"),
                    "active": row["active"],
                }
                for row in rows
            ]
        }

    def catalogue(self, principal, search, kind="all"):
        org = self.guard(principal, "internal")
        literal = {"$regex": re.escape(search.strip()), "$options": "i"}
        query = {"organisation_id": org["_id"], "archived_at": None}
        if search.strip():
            query["drug_name_and_dose"] = literal
        rows = (
            list(self.db.medicines.find(query).sort("drug_name_and_dose", 1).limit(20))
            if kind in ("all", "medicine")
            else []
        )
        defaults = {
            row["medicine_id"]: row
            for row in self.db.pharmacy_medicine_defaults.find(
                {"organisation_id": org["_id"], "medicine_id": {"$in": [row["_id"] for row in rows]}}
            )
        }
        items = [
            {
                "id": str(row["_id"]),
                "name": row["drug_name_and_dose"],
                "brands": row.get("brands", []),
                "kind": "medicine",
                "defaults": self.stock_defaults(defaults.get(row["_id"])),
            }
            for row in rows
        ]
        if kind != "medicine":
            query = {"organisation_id": org["_id"]}
            if kind != "all":
                query["kind"] = kind
            if search.strip():
                query["name"] = literal
            items.extend(
                {
                    "id": str(row["_id"]),
                    "name": row["name"],
                    "kind": row["kind"],
                    "brands": [row["brand"]] if row["brand"] else [],
                    "defaults": {
                        "version": row["version"],
                        "unit": row["unit"],
                        "usual_quantity": row["usual_quantity"],
                        "pack_size": 1,
                    },
                }
                for row in self.db.pharmacy_supplies.find(query).sort("name", 1).limit(20)
            )
        return {"items": sorted(items, key=lambda row: (row["name"].casefold(), row["id"]))[:20]}

    @staticmethod
    def stock_defaults(row):
        return {key: row[key] for key in ("version", "unit", "usual_quantity", "pack_size")} if row else None

    def request_content(self, principal, data, org, session, existing_items=None):
        suppliers = []
        for value in sorted(data.supplier_ids):
            supplier_id = identifier(value)
            _, supplier = self.active_partnership(org["_id"], supplier_id, session, True)
            suppliers.append({"id": str(supplier_id), "name": supplier["name"]})
        existing = {
            (item["kind"], str(item.get("medicine_id") or item.get("supply_id")), item["brand"].casefold(), item["unit"].casefold()): item["id"]
            for item in (existing_items or [])
        }
        items = []
        for row in data.items:
            if row.kind == "medicine":
                master = self.service.medicines.get(principal, row.medicine_id, session=session)
                name, brands = master["drug_name_and_dose"], master["brands"]
            else:
                master = self.db.pharmacy_supplies.find_one(
                    {"_id": identifier(row.supply_id), "organisation_id": org["_id"], "kind": row.kind},
                    session=session,
                )
                if not master:
                    raise HTTPException(404, "Supply catalogue item not found")
                name, brands = master["name"], [master["brand"]] if master["brand"] else []
                if row.unit != master["unit"]:
                    raise HTTPException(422, "Use the supply catalogue quantity unit")
            if row.brand and row.brand.casefold() not in {brand.casefold() for brand in brands}:
                raise HTTPException(422, "Choose an approved catalogue brand")
            values = row.model_dump()
            key = (values["kind"], str(values.get("medicine_id") or values.get("supply_id")), values["brand"].casefold(), values["unit"].casefold())
            items.append({"id": existing.get(key, str(ObjectId())), **values, "name": name})
        return suppliers, items

    def create(self, principal, data, request_id):
        digest = fingerprint(data.model_dump(mode="json", exclude={"request_key"}))

        def action(session):
            org = self.guard(principal, "internal", session, True, request_write=True)
            old = self.db.pharmacy_indents.find_one(
                {"buyer_id": org["_id"], "request_key": str(data.request_key)}, session=session
            )
            if old:
                if old["fingerprint"] != digest:
                    raise HTTPException(409, "This request was already used with different items")
                return self.detail(principal, str(old["_id"]), session)
            suppliers, items = self.request_content(principal, data, org, session)
            record = self.stamp(
                principal,
                buyer_id=org["_id"],
                buyer_name=org["name"],
                code=self.number(org["_id"], "IND", session),
                suppliers=suppliers,
                items=items,
                notes=data.notes.strip(),
                status="sent" if data.send else "draft",
                request_key=str(data.request_key),
                fingerprint=digest,
            )
            if data.send:
                record.update(sent_at=record["created_at"], sent_by=principal["user"]["_id"])
            record = persisted(IndentDocument, **record)
            self.db.pharmacy_indents.insert_one(record, session=session)
            if data.send:
                self.snapshot_indent(record, session)
            self.audit(
                principal,
                record,
                "pharmacy.indent_sent" if data.send else "pharmacy.indent_created",
                request_id,
                session,
                {"item_count": len(items), "supplier_count": len(suppliers)},
            )
            return self.detail(principal, str(record["_id"]), session)

        return self.service.transact(action)

    def edit(self, principal, target, data, request_id):
        def action(session):
            org = self.guard(principal, "internal", session, True, request_write=True)
            row, _ = self.get(principal, target, session)
            if row["status"] not in {"draft", "sent"} or row["version"] != data.version:
                raise HTTPException(
                    409, "Only the current draft or unconfirmed indent can be revised. Reload before continuing."
                )
            suppliers, items = self.request_content(principal, data, org, session, row["items"])
            revised = row["status"] == "sent"
            if revised:
                self.snapshot_indent(row, session)
            sent_at = datetime.now(timezone.utc) if data.send or revised else row.get("sent_at")
            updated = persisted(
                IndentDocument,
                **{
                    **row,
                    "suppliers": suppliers,
                    "items": items,
                    "notes": data.notes.strip(),
                    "status": "sent" if (data.send or revised) else "draft",
                    "quoted_supplier_ids": [] if revised else row.get("quoted_supplier_ids", []),
                    "request_revision": row.get("request_revision", 1) + (1 if revised else 0),
                    "version": row["version"] + 1,
                    "updated_at": datetime.now(timezone.utc),
                    "updated_by": principal["user"]["_id"],
                    "sent_at": sent_at,
                    "sent_by": principal["user"]["_id"] if data.send or revised else row.get("sent_by"),
                },
            )
            self.db.pharmacy_indents.replace_one({"_id": row["_id"]}, updated, session=session)
            if updated["status"] == "sent":
                self.snapshot_indent(updated, session)
            self.audit(
                principal,
                updated,
                "pharmacy.indent_revised" if revised else "pharmacy.indent_sent" if data.send else "pharmacy.draft_updated",
                request_id,
                session,
                {"request_revision": updated.get("request_revision", 1)} if revised else None,
            )
            return self.detail(principal, target, session)

        return self.service.transact(action)

    def snapshot_indent(self, row, session):
        """Keep a frozen sent request; draft edits never become supplier history."""
        self.db.pharmacy_indent_revisions.update_one(
            {"indent_id": row["_id"], "request_revision": row.get("request_revision", 1)},
            {"$setOnInsert": persisted(IndentRevisionDocument, **{**row, "_id": ObjectId(), "indent_id": row["_id"]})},
            upsert=True,
            session=session,
        )

    def audit(self, principal, indent, action, request_id, session, metadata=None):
        context = {
            "indent_id": str(indent["_id"]),
            "indent_code": indent["code"],
            "request_revision": indent.get("request_revision", 1),
        }
        context.update(metadata or {})
        self.service.audit(
            session,
            action,
            principal["user"]["_id"],
            principal["membership"]["organisation_id"],
            indent["_id"],
            request_id,
            metadata=context,
        )

    def get(self, principal, target, session=None):
        org = self.guard(principal, session=session)
        internal = org["pharmacy_mode"] == "internal"
        query = (
            {"_id": identifier(target), "buyer_id": org["_id"]}
            if internal
            else {"_id": identifier(target), "suppliers.id": str(org["_id"]), "status": {"$ne": "draft"}}
        )
        row = self.db.pharmacy_indents.find_one(query, session=session)
        if not row:
            raise HTTPException(404, "Indent not found")
        return row, org

    def detail(self, principal, target, session=None):
        row, org = self.get(principal, target, session)
        internal = org["pharmacy_mode"] == "internal"
        buyer = self.db.organisations.find_one(
            {"_id": row["buyer_id"]},
            {"site_name": 1, "location_name": 1, "site": 1},
            session=session,
        ) or {}
        extra = {} if internal else {"supplier_id": org["_id"]}
        quotes = list(self.db.pharmacy_quotes.find({"indent_id": row["_id"], **extra}, session=session))
        orders = list(self.db.pharmacy_orders.find({"indent_id": row["_id"], **extra}, session=session))
        invoices = {
            invoice["order_id"]: invoice
            for invoice in self.db.pharmacy_invoices.find(
                {"order_id": {"$in": [order["_id"] for order in orders]}}, session=session
            )
        }
        supplier_invoices = {
            invoice["order_id"]: invoice
            for invoice in self.db.pharmacy_supplier_invoices.find(
                {"order_id": {"$in": [order["_id"] for order in orders]}, "active": True}, session=session
            )
        }
        active_links = list(
            self.db.pharmacy_partnerships.find(
                {"buyer_id": row["buyer_id"], "active": True}, {"supplier_id": 1}, session=session
            )
        )
        eligible_ids = {
            str(supplier["_id"])
            for supplier in self.db.organisations.find(
                {
                    "_id": {"$in": [link["supplier_id"] for link in active_links]},
                    "active": True,
                    "pharmacy_mode": "commercial",
                    "modules": "pharmacy",
                },
                {"_id": 1},
                session=session,
            )
        }
        request_revision = row.get("request_revision", 1)
        current_quotes = [quote for quote in quotes if quote.get("request_revision", 1) == request_revision]
        public_quotes = [
            {
                **self.public_quote(quote, session),
                "eligible": str(quote["supplier_id"]) in eligible_ids
                and quote["valid_until"] >= clinical_today().isoformat(),
                "expired": quote["valid_until"] < clinical_today().isoformat(),
            }
            for quote in current_quotes
        ]
        result = {
            "id": str(row["_id"]),
            "code": row["code"],
            "buyer_name": row["buyer_name"],
            "buyer_site": buyer.get("site_name") or buyer.get("location_name") or buyer.get("site") or "",
            "status": row["status"],
            "version": row["version"],
            "request_revision": request_revision,
            "notes": row["notes"],
            "created_at": row["created_at"].isoformat(),
            "sent_at": row["sent_at"].isoformat() if row.get("sent_at") else None,
            "sent_by": self.person(row.get("sent_by"), row["buyer_id"], session),
            "created_by": self.person(row.get("created_by"), row["buyer_id"], session),
            "updated_at": row["updated_at"].isoformat(),
            "updated_by": self.person(row.get("updated_by"), row["buyer_id"], session),
            "suppliers": [
                supplier for supplier in row["suppliers"] if internal or supplier["id"] == str(org["_id"])
            ],
            "items": [
                {
                    key: value
                    for key, value in item.items()
                    if internal or key not in ("medicine_id", "supply_id")
                }
                for item in row["items"]
            ],
            "quotes": public_quotes,
            "history": self.indent_history(row, internal, org, session),
            "orders": [
                {
                    **self.public_order(order, session),
                    "invoice": self.stock.invoice_public(invoices[order["_id"]])
                    if order["_id"] in invoices
                    else None,
                    "supplier_invoice": self.documents.metadata(supplier_invoices.get(order["_id"]), session),
                }
                for order in orders
            ],
            "activity": self.workflow_activity(
                row,
                orders,
                list(
                    self.db.pharmacy_supplier_invoices.find(
                        {"order_id": {"$in": [order["_id"] for order in orders]}}, {"_id": 1}, session=session
                    )
                )
                if orders
                else [],
                session,
                internal=internal,
                supplier_id=org["_id"],
            ),
        }
        if not internal and row["status"] == "sent":
            from .quotation_prefills import previous_offers
            result["previous_offers"] = [] if current_quotes else previous_offers(self.db, row, org["_id"], session)
        if internal and row["status"] == "sent":
            result["suggested_allocations"] = self.suggest(
                row, [quote for quote in current_quotes if str(quote["supplier_id"]) in eligible_ids]
            )
        if internal:
            from .pharmacy_approvals import comparative, comparison_totals

            result["comparison"] = comparative(result["items"], public_quotes)
            result["comparison_totals"] = comparison_totals(result["comparison"])
            result.update(self.approvals.context(principal, row, session))
        return result

    def indent_history(self, row, internal, org, session):
        query = {"indent_id": row["_id"], "request_revision": {"$lt": row.get("request_revision", 1)}}
        if not internal:
            query["suppliers.id"] = str(org["_id"])
        history = []
        for snapshot in self.db.pharmacy_indent_revisions.find(query, session=session).sort("request_revision", -1):
            quote_query = {"indent_id": row["_id"], "request_revision": snapshot["request_revision"]}
            if not internal:
                quote_query["supplier_id"] = org["_id"]
            latest = {}
            for quote in self.db.pharmacy_quote_revisions.find(quote_query, session=session).sort("version", -1):
                latest.setdefault(str(quote["supplier_id"]), self.public_quote(quote, session))
            history.append({
                "request_revision": snapshot["request_revision"],
                "sent_at": (snapshot.get("sent_at") or snapshot["updated_at"]).isoformat(),
                "sent_by": self.person(snapshot.get("sent_by") or snapshot.get("updated_by"), row["buyer_id"], session),
                "items": [{k: v for k, v in item.items() if k not in ("medicine_id", "supply_id")} for item in snapshot["items"]],
                "notes": snapshot["notes"],
                "quotes": list(latest.values()),
            })
        return history

    @staticmethod
    def json_values(value):
        if isinstance(value, Decimal128):
            return str(value.to_decimal())
        if isinstance(value, Decimal):
            return str(value)
        if isinstance(value, dict):
            return {key: Pharmacy.json_values(item) for key, item in value.items()}
        if isinstance(value, list):
            return [Pharmacy.json_values(item) for item in value]
        return value

    def public_quote(self, row, session=None):
        keys = (
            "supplier_name",
            "version",
            "lines",
            "valid_until",
            "delivery_days",
            "delivery_charge",
            "minimum_goods_value",
            "cover_letter",
            "request_revision",
        )
        result = Pharmacy.json_values(
            {
                key: row.get(key, "" if key == "cover_letter" else 1 if key == "request_revision" else row[key])
                for key in keys
            }
        )
        result.update(
            supplier_id=str(row["supplier_id"]),
            id=str(row["_id"]),
            quoted_at=row["updated_at"].isoformat(),
            created_at=row["created_at"].isoformat(),
            created_by=self.person(row.get("created_by"), row["supplier_id"], session),
            updated_by=self.person(row.get("updated_by"), row["supplier_id"], session),
        )
        net = sum(
            (
                money(
                    Decimal(str(line["unit_price"]))
                    * line["quantity"]
                    * (1 - Decimal(str(line.get("discount_percent", 0))) / 100)
                )
                for line in row["lines"]
            ),
            Decimal("0"),
        )
        tax = sum(
            (
                money(
                    money(
                        Decimal(str(line["unit_price"]))
                        * line["quantity"]
                        * (1 - Decimal(str(line.get("discount_percent", 0))) / 100)
                    )
                    * Decimal(str(line["tax_percent"]))
                    / 100
                )
                for line in row["lines"]
            ),
            Decimal("0"),
        )
        result["total"] = str(money(net + tax + money(row["delivery_charge"])))
        result['document_wording'] = row.get('document_wording', {})
        result['wording_version'] = row.get('wording_version', 0)
        return result

    def public_order(self, row, session=None):
        keys = (
            "code",
            "supplier_name",
            "buyer_name",
            "net",
            "tax",
            "delivery_charge",
            "total",
            "delivery_days",
        )
        result = Pharmacy.json_values({key: row[key] for key in keys})
        result.update(
            id=str(row["_id"]),
            supplier_id=str(row["supplier_id"]),
            confirmed_at=row["created_at"].isoformat(),
            confirmed_by=self.person(row.get("created_by"), row["buyer_id"], session),
            lines=Pharmacy.json_values(
                [
                    {key: value for key, value in line.items() if key not in ("medicine_id", "supply_id")}
                    for line in row["lines"]
                ]
            ),
        )
        result['document_wording'] = row.get('document_wording', {})
        result['wording_version'] = row.get('wording_version', 0)
        return result

    def workflow_activity(self, indent, orders, invoices, session=None, internal=True, supplier_id=None):
        """Return a compact, privacy-safe timeline for participants in one indent.

        Full request metadata (IP, browser, device and request ID) stays in the
        organisation audit record; it is intentionally not exposed to another
        organisation in a commercial transaction.
        """
        target_ids = [indent["_id"], *(order["_id"] for order in orders), *(invoice["_id"] for invoice in invoices)]
        actions = {
            "pharmacy.indent_created",
            "pharmacy.draft_updated",
            "pharmacy.indent_sent",
            "pharmacy.indent_revised",
            "pharmacy.indent_withdrawn",
            "pharmacy.quotation_submitted",
            "pharmacy.orders_confirmed",
            "pharmacy.supplier_invoice_uploaded",
            "pharmacy.supplier_invoice_verified",
            "pharmacy.supplier_invoice_rejected",
            "pharmacy.supplier_invoice_received",
            "pharmacy.supplier_invoice_partially_received",
        }
        if internal:
            actions.update({"pharmacy.ioc_recommended", "pharmacy.ioc_approved", "pharmacy.ioc_returned"})
        rows = self.db.audit.find(
            {"target_id": {"$in": target_ids}, "action": {"$in": list(actions)}},
            {"action": 1, "timestamp": 1, "actor_name": 1, "actor_role": 1, "organisation_name": 1, "organisation_id": 1, "metadata": 1},
            session=session,
        ).sort([("timestamp", 1), ("_id", 1)])
        visible_metadata = {
            "indent_code", "request_revision", "quote_version", "quote_total", "order_count", "order_codes",
            "invoice_number", "invoice_date", "invoice_total", "gst_total", "invoice_revision", "grn", "item_count",
            "ioc_code", "ioc_total", "decision_reason",
        }
        return [
            {
                "action": event["action"],
                "at": event["timestamp"].isoformat(),
                "actor": {"name": event.get("actor_name") or "System", "role": event.get("actor_role")},
                "organisation_name": event.get("organisation_name"),
                "metadata": {key: value for key, value in event.get("metadata", {}).items() if key in visible_metadata}
                if internal or event["action"] != "pharmacy.orders_confirmed" else {
                    "order_count": len(orders), "order_codes": [order["code"] for order in orders],
                    "quote_total": str(money(sum((Decimal(str(order["total"])) for order in orders), Decimal("0")))),
                },
            }
            for event in rows
            if internal or event["action"] != "pharmacy.quotation_submitted" or event.get("organisation_id") == supplier_id
        ]

    def workspace_summary(self, row, supplier_id, quotes, orders, invoices):
        """Read-only list summary restricted to the signed-in supplier."""
        quote = next((q for q in quotes if q["indent_id"] == row["_id"] and q["supplier_id"] == supplier_id
                      and q.get("request_revision", 1) == row.get("request_revision", 1)), None)
        quotation = None
        if quote:
            public = self.public_quote(quote)
            quotation = {key: public[key] for key in ("version", "total", "valid_until", "quoted_at", "delivery_days")}
            quotation["expired"] = quotation["valid_until"] < clinical_today().isoformat()
        order = next((o for o in orders if o["indent_id"] == row["_id"] and o["supplier_id"] == supplier_id), None)
        result = None
        if order:
            invoice = invoices.get(order["_id"])
            result = {"id": str(order["_id"]), "code": order["code"], "total": str(order["total"].to_decimal()), "invoice": None}
            if invoice:
                result["invoice"] = {"status": invoice["status"]}
        approval_status = None
        if row["status"] == "sent":
            ioc = self.approvals.latest(row["_id"])
            if ioc and ioc["status"] == "approved" and not self.approvals.stale(ioc, row):
                selected = any(str(a["supplier_id"]) == str(supplier_id) and a["quantity"] > 0 for a in ioc["allocations"])
                approval_status = "approved" if selected else "awaiting_order_confirmation"
        return {"quotation": quotation, "order": result, "approval_status": approval_status}

    def listing(self, principal, page, search, attention=False, status="all", buyer_id=None, created_from=None, created_to=None, desk="all"):
        org = self.guard(principal)
        internal = org["pharmacy_mode"] == "internal"
        query = (
            {"buyer_id": org["_id"]}
            if internal
            else {"suppliers.id": str(org["_id"]), "status": {"$ne": "draft"}}
        )
        if attention and not internal:
            query.update(status="sent", quoted_supplier_ids={"$ne": str(org["_id"])})
        elif attention and internal:
            query.update(status="sent", **{"quoted_supplier_ids.0": {"$exists": True}})
        elif desk in {"orders", "invoices"}:
            query["status"] = "ordered"
        elif desk == "indents":
            if not internal:
                query["status"] = "sent"
                query["quoted_supplier_ids"] = {"$ne": str(org["_id"])}
            elif status != "all":
                query["status"] = status
        elif desk == "quotations":
            # Keep each supplier's submitted quotation accessible after award.
            query["status"] = "sent" if internal else {"$in": ["sent", "ordered"]}
            if internal:
                query["quoted_supplier_ids.0"] = {"$exists": True}
            else:
                query["quoted_supplier_ids"] = str(org["_id"])
        elif status != "all":
            query["status"] = status
        if buyer_id:
            if internal and identifier(buyer_id) != org["_id"]:
                raise HTTPException(404, "OHC not found")
            query["buyer_id"] = identifier(buyer_id)
        if created_from or created_to:
            range_query = {}
            if created_from:
                range_query["$gte"] = datetime.combine(created_from, datetime.min.time(), tzinfo=timezone.utc)
            if created_to:
                range_query["$lte"] = datetime.combine(created_to, datetime.max.time(), tzinfo=timezone.utc)
            if created_from and created_to and created_to < created_from:
                raise HTTPException(422, "The end date must be on or after the start date")
            query["created_at"] = range_query
        if search:
            query["$or"] = [
                {field: {"$regex": re.escape(search), "$options": "i"}} for field in ("code", "buyer_name")
            ]
        if not internal and desk in {"orders", "invoices"}:
            # Filter ownership before pagination so unselected suppliers never
            # get an invoice task or an inflated order count.
            result = list(self.db.pharmacy_indents.aggregate([
                {"$match": query},
                {"$lookup": {"from": "pharmacy_orders", "let": {"indent": "$_id"},
                    "pipeline": [{"$match": {"$expr": {"$and": [
                        {"$eq": ["$indent_id", "$$indent"]}, {"$eq": ["$supplier_id", org["_id"]]}
                    ]}}}, {"$project": {"_id": 1}}, {"$limit": 1}], "as": "own_order"}},
                {"$match": {"own_order.0": {"$exists": True}}},
                {"$unset": "own_order"},
                {"$facet": {"items": [{"$sort": {"created_at": -1, "_id": -1}},
                    {"$skip": (page - 1) * 20}, {"$limit": 20}], "count": [{"$count": "total"}]}},
            ]))[0]
            rows = result["items"]
            total = result["count"][0]["total"] if result["count"] else 0
        else:
            rows = list(
                self.db.pharmacy_indents.find(query)
                .sort([("created_at", -1), ("_id", -1)])
                .skip((page - 1) * 20)
                .limit(20)
            )
            total = self.db.pharmacy_indents.count_documents(query)
        quote_query = {"indent_id": {"$in": [row["_id"] for row in rows]}}
        if not internal:
            quote_query["supplier_id"] = org["_id"]
        quotes = list(self.db.pharmacy_quotes.find(quote_query)) if rows else []
        # A supplier's older quote remains in the audit history, but it must not
        # appear as a response to a later revision of the same indent.
        current_revisions = {row["_id"]: row.get("request_revision", 1) for row in rows}
        current_quotes = [
            quote
            for quote in quotes
            if quote.get("request_revision", 1) == current_revisions.get(quote["indent_id"])
        ]
        orders = list(
            self.db.pharmacy_orders.find(
                {"indent_id": {"$in": [row["_id"] for row in rows]}, **({"buyer_id": org["_id"]} if internal else {"supplier_id": org["_id"]})}
            )
        ) if rows else []
        supplier_invoices = {
            invoice["order_id"]: invoice
            for invoice in self.db.pharmacy_supplier_invoices.find(
                {"order_id": {"$in": [order["_id"] for order in orders]}, "active": True}
            )
        } if orders else {}
        buyer_ids = {row["buyer_id"] for row in rows}
        buyers = {
            record["_id"]: record
            for record in self.db.organisations.find(
                {"_id": {"$in": list(buyer_ids)}},
                {"name": 1, "site_name": 1, "location_name": 1, "site": 1},
            )
        } if buyer_ids else {}
        connected_buyer_ids = (
            {org["_id"]}
            if internal
            else {
                relation["buyer_id"]
                for relation in self.db.pharmacy_partnerships.find(
                    {"supplier_id": org["_id"], "active": True}, {"buyer_id": 1}
                )
            }
        )
        option_buyers = {
            record["_id"]: record
            for record in self.db.organisations.find(
                {"_id": {"$in": list(connected_buyer_ids)}},
                {"name": 1, "site_name": 1, "location_name": 1, "site": 1},
            )
        } if connected_buyer_ids else {}
        buyer_options = sorted(
            (
                {
                    "id": str(record["_id"]),
                    "name": record.get("name", "Organisation"),
                    "site": record.get("site_name") or record.get("location_name") or record.get("site") or "",
                }
                for record in option_buyers.values()
            ),
            key=lambda record: record["name"].casefold(),
        )
        return {
            "mode": org["pharmacy_mode"],
            "ioc_pending_total": self.approvals.pending_count(org["_id"]) if internal else 0,
            "attention_total": self.db.pharmacy_indents.count_documents(
                {
                    **query,
                    "status": "sent",
                    **(
                        {"quoted_supplier_ids.0": {"$exists": True}}
                        if internal
                        else {"quoted_supplier_ids": {"$ne": str(org["_id"])}}
                    ),
                }
            ),
            "items": [
                {
                    "id": str(row["_id"]),
                    "code": row["code"],
                    "buyer_name": row["buyer_name"],
                    "buyer_id": str(row["buyer_id"]),
                    "buyer_site": (buyers.get(row["buyer_id"], {}).get("site_name") or buyers.get(row["buyer_id"], {}).get("location_name") or buyers.get(row["buyer_id"], {}).get("site") or ""),
                    "status": row["status"],
                    **({"ioc_status": self.approvals.stage(row)} if internal else {}),
                    "created_at": row["created_at"].isoformat(),
                    "item_count": len(row["items"]),
                    "supplier_count": len(row["suppliers"]) if internal else 1,
                    "request_revision": row.get("request_revision", 1),
                    "sent_at": row["sent_at"].isoformat() if row.get("sent_at") else None,
                    "quote_count": sum(quote["indent_id"] == row["_id"] for quote in current_quotes),
                    **({"workspace": self.workspace_summary(row, org["_id"], current_quotes, orders, supplier_invoices)} if not internal else {}),
                    "quote_version": next((quote["version"] for quote in current_quotes if quote["indent_id"] == row["_id"]), None),
                    "order_count": sum(order["indent_id"] == row["_id"] for order in orders),
                    **({"award_status": "pending" if row["status"] != "ordered" else
                        "awarded" if any(order["indent_id"] == row["_id"] for order in orders) else "not_awarded"}
                       if not internal else {}),
                    "invoice_status": next(
                        (supplier_invoices[order["_id"]]["status"] for order in orders if order["indent_id"] == row["_id"] and order["_id"] in supplier_invoices),
                        None,
                    ),
                }
                for row in rows
            ],
            "buyer_options": buyer_options,
            "total": total,
            "page": page,
            "page_size": 20,
        }

    def send(self, principal, target, version, request_id):
        def action(session):
            self.guard(principal, "internal", session, True, request_write=True)
            row, _ = self.get(principal, target, session)
            if row["status"] != "draft" or row["version"] != version:
                raise HTTPException(409, "This indent changed. Reload it before sending.")
            if not row["suppliers"]:
                raise HTTPException(422, "Edit the draft and choose an approved pharmacy before sending")
            for supplier in row["suppliers"]:
                self.active_partnership(row["buyer_id"], identifier(supplier["id"]), session, True)
            self.db.pharmacy_indents.update_one(
                {"_id": row["_id"]},
                {
                    "$set": {"status": "sent", "updated_at": datetime.now(timezone.utc), "updated_by": principal["user"]["_id"], "sent_at": datetime.now(timezone.utc), "sent_by": principal["user"]["_id"]},
                    "$inc": {"version": 1},
                },
                session=session,
            )
            sent = self.db.pharmacy_indents.find_one({"_id": row["_id"]}, session=session)
            self.snapshot_indent(sent, session)
            self.audit(principal, row, "pharmacy.indent_sent", request_id, session)
            return self.detail(principal, target, session)

        return self.service.transact(action)

    def quote(self, principal, target, data, request_id):
        def action(session):
            org = self.guard(principal, "commercial", session, True)
            row, _ = self.get(principal, target, session)
            self.active_partnership(row["buyer_id"], org["_id"], session, True)
            if data.request_revision != row.get("request_revision", 1):
                raise HTTPException(409, "The OHC revised this indent. Close this form and refresh to quote the latest quantities.")
            # Writes to the shared indent serialize quotation revisions with order confirmation.
            self.db.pharmacy_indents.update_one(
                {"_id": row["_id"]},
                {"$inc": {"version": 1}, "$addToSet": {"quoted_supplier_ids": str(org["_id"])}},
                session=session,
            )
            if row["status"] != "sent":
                raise HTTPException(409, "Orders have already been confirmed for this indent")
            if data.valid_until < clinical_today():
                raise HTTPException(422, "Choose a current quotation validity date")
            previous = self.db.pharmacy_quotes.find_one({"indent_id": row["_id"], "supplier_id": org["_id"]}, session=session)
            current_request_revision = row.get("request_revision", 1)
            previous_is_current = previous and previous.get("request_revision", 1) == current_request_revision
            if (previous["version"] if previous_is_current else 0) != data.version:
                raise HTTPException(409, "This quotation changed. Reload before saving.")
            requests = {item["id"]: item for item in row["items"]}
            if set(requests) != {line.item_id for line in data.lines}:
                raise HTTPException(422, "Quote every requested medicine; use zero for unavailable items")
            lines = []
            for line in data.lines:
                if line.quantity > requests[line.item_id]["quantity"]:
                    raise HTTPException(422, "Quoted quantity cannot exceed the requested quantity")
                lines.append(
                    {
                        "item_id": line.item_id,
                        "brand": line.brand,
                        "pack_size": line.pack_size,
                        "package_quantity": line.package_quantity,
                        "pack_type": line.pack_type,
                        "measure_value": Decimal128(line.measure_value) if line.measure_value is not None else None,
                        "measure_unit": line.measure_unit,
                        "not_applicable": line.not_applicable,
                        "quantity": line.quantity,
                        "unit_price": Decimal128(line.unit_price),
                        "discount_percent": Decimal128(line.discount_percent),
                        "discount_value": Decimal128(line.discount_value),
                        "tax_percent": Decimal128(line.tax_percent),
                    }
                )
            document = self.stamp(
                principal,
                indent_id=row["_id"],
                buyer_id=row["buyer_id"],
                supplier_id=org["_id"],
                supplier_name=org["name"],
                lines=lines,
                valid_until=data.valid_until.isoformat(),
                delivery_days=data.delivery_days,
                delivery_charge=Decimal128(data.delivery_charge),
                minimum_goods_value=Decimal128(data.minimum_goods_value),
                cover_letter=data.cover_letter,
                request_revision=current_request_revision,
            )
            document.update(snapshot_wording(self.service, principal, 'quotation', session) if not previous else {key: previous[key] for key in ('document_wording', 'wording_version') if key in previous})
            if previous:
                document.update(
                    _id=previous["_id"],
                    created_at=previous["created_at"],
                    created_by=previous["created_by"],
                    version=previous["version"] + 1,
                )
                document = persisted(QuoteDocument, **document)
                self.db.pharmacy_quotes.replace_one({"_id": previous["_id"]}, document, session=session)
            else:
                document = persisted(QuoteDocument, **document)
                self.db.pharmacy_quotes.insert_one(document, session=session)
            self.db.pharmacy_quote_revisions.insert_one(
                persisted(
                    QuoteRevisionDocument, **{**document, "_id": ObjectId(), "quote_id": document["_id"]}
                ),
                session=session,
            )
            self.audit(
                principal,
                row,
                "pharmacy.quotation_submitted",
                request_id,
                session,
                {
                    "quote_version": document["version"],
                    "quote_total": self.public_quote(document, session)["total"],
                    "item_count": len(lines),
                    "unavailable_item_count": sum(line["not_applicable"] for line in lines),
                },
            )
            return self.detail(principal, target, session)

        return self.service.transact(action)

    def withdraw(self, principal, target, version, request_id):
        def action(session):
            self.guard(principal, "internal", session, True, request_write=True)
            row, _ = self.get(principal, target, session)
            if row["status"] == "cancelled":
                return self.detail(principal, target, session)
            if row["status"] not in ("draft", "sent") or row["version"] != version:
                raise HTTPException(409, "Only a current unconfirmed indent can be withdrawn")
            self.db.pharmacy_indents.update_one(
                {"_id": row["_id"]},
                {
                    "$set": {
                        "status": "cancelled",
                        "updated_at": datetime.now(timezone.utc),
                        "updated_by": principal["user"]["_id"],
                    },
                    "$inc": {"version": 1},
                },
                session=session,
            )
            self.audit(principal, row, "pharmacy.indent_withdrawn", request_id, session)
            return self.detail(principal, target, session)

        return self.service.transact(action)

    def suggest(self, indent, quotes):
        result = []
        for item in indent["items"]:
            remaining = item["quantity"]
            choices = [
                (quote, line)
                for quote in quotes
                if quote["valid_until"] >= clinical_today().isoformat()
                for line in quote["lines"]
                if line["item_id"] == item["id"] and line["quantity"] > 0
            ]
            choices.sort(
                key=lambda pair: (
                    Decimal(str(pair[1]["unit_price"]))
                    * (1 - Decimal(str(pair[1].get("discount_percent", 0))) / 100)
                    * (1 + Decimal(str(pair[1]["tax_percent"])) / 100),
                    pair[0]["delivery_days"],
                    pair[0]["supplier_name"],
                )
            )
            for quote, line in choices:
                quantity = min(remaining, line["quantity"])
                if quantity:
                    result.append(
                        {
                            "item_id": item["id"],
                            "supplier_id": str(quote["supplier_id"]),
                            "quote_version": quote["version"],
                            "quantity": quantity,
                        }
                    )
                    remaining -= quantity
        return result

    def preview(self, principal, target, data, session=None, locks=False):
        self.guard(principal, "internal", session)
        indent, _ = self.get(principal, target, session)
        if indent["status"] != "sent" or indent["version"] != data.version:
            raise HTTPException(
                409, "This indent or its quotations changed. Reload and review the latest offers."
            )
        quotes = {
            str(row["supplier_id"]): row
            for row in self.db.pharmacy_quotes.find({"indent_id": indent["_id"]}, session=session)
        }
        items = {row["id"]: row for row in indent["items"]}
        totals = {key: 0 for key in items}
        orders, issues = {}, []
        for allocation in data.allocations:
            if allocation.item_id not in items or allocation.supplier_id not in quotes:
                raise HTTPException(422, "Choose a quotation belonging to this indent")
            quote = quotes[allocation.supplier_id]
            self.active_partnership(indent["buyer_id"], quote["supplier_id"], session, locks)
            if (
                quote["version"] != allocation.quote_version
                or quote.get("request_revision", 1) != indent.get("request_revision", 1)
                or quote["valid_until"] < clinical_today().isoformat()
            ):
                raise HTTPException(409, "A selected quotation changed or expired. Reload before confirming.")
            line = next(line for line in quote["lines"] if line["item_id"] == allocation.item_id)
            if allocation.quantity > line["quantity"]:
                raise HTTPException(422, "Allocated quantity exceeds the pharmacy offer")
            totals[allocation.item_id] += allocation.quantity
            if totals[allocation.item_id] > items[allocation.item_id]["quantity"]:
                raise HTTPException(422, "Allocated quantity exceeds the requested quantity")
            order = orders.setdefault(
                allocation.supplier_id,
                {
                    "supplier_id": allocation.supplier_id,
                    "supplier_name": quote["supplier_name"],
                    "buyer_name": indent["buyer_name"],
                    "quote_version": quote["version"],
                    "lines": [],
                    "net": Decimal("0"),
                    "tax": Decimal("0"),
                    "delivery_charge": money(quote["delivery_charge"]),
                    "delivery_days": quote["delivery_days"],
                },
            )
            net = money(
                Decimal(str(line["unit_price"]))
                * allocation.quantity
                * (1 - Decimal(str(line.get("discount_percent", 0))) / 100)
            )
            tax = money(net * Decimal(str(line["tax_percent"])) / 100)
            order["net"] += net
            order["tax"] += tax
            order["lines"].append(
                {
                    **items[allocation.item_id],
                    "brand": line.get("brand") or items[allocation.item_id].get("brand", ""),
                    "pack_size": line.get("pack_size", 1),
                    "package_quantity": line.get("package_quantity", 1),
                    "pack_type": line.get("pack_type", "pack"),
                    "measure_value": line.get("measure_value"),
                    "measure_unit": line.get("measure_unit", ""),
                    "quantity": allocation.quantity,
                    "unit_price": line["unit_price"],
                    "discount_percent": line.get("discount_percent", Decimal128("0")),
                    "discount_value": money(
                        Decimal(str(line.get("discount_value", 0))) * allocation.quantity / max(1, line["quantity"])
                    ),
                    "tax_percent": line["tax_percent"],
                    "net": str(net),
                    "tax": str(tax),
                }
            )
        remaining = [
            {"item_id": key, "quantity": item["quantity"] - totals[key]}
            for key, item in items.items()
            if totals[key] != item["quantity"]
        ]
        if remaining:
            issues.append("Allocate all requested quantities before confirming orders")
        for key, order in orders.items():
            if order["net"] < Decimal(str(quotes[key]["minimum_goods_value"])):
                issues.append(
                    f"{order['supplier_name']}: allocated goods are below the quoted minimum order value"
                )
            order["total"] = order["net"] + order["tax"] + order["delivery_charge"]
        total = sum((order["total"] for order in orders.values()), Decimal("0"))
        return {
            "orders": [
                {
                    **self.json_values(order),
                    **{key: str(money(order[key])) for key in ("net", "tax", "delivery_charge", "total")},
                }
                for order in orders.values()
            ],
            "remaining": remaining,
            "issues": issues,
            "total": str(money(total)),
        }

    def confirm(self, principal, target, data, request_id):
        canonical = sorted(
            [row.model_dump() for row in data.allocations],
            key=lambda row: (row["item_id"], row["supplier_id"]),
        )
        digest = fingerprint(canonical)

        def action(session):
            org = self.guard(principal, "internal", session, True)
            row, _ = self.get(principal, target, session)
            if row["status"] == "ordered":
                if row.get("allocation_fingerprint") != digest:
                    raise HTTPException(409, "Orders are already confirmed with a different allocation")
                return self.detail(principal, target, session)
            preview = self.preview(principal, target, data, session, True)
            if preview["issues"]:
                raise HTTPException(422, ". ".join(preview["issues"]))
            approval = self.approvals.require_approved(row, digest, session)
            order_codes = []
            for order in preview["orders"]:
                document = self.stamp(
                    principal,
                    **{
                        **order,
                        "indent_id": row["_id"],
                        "buyer_id": org["_id"],
                        "supplier_id": identifier(order["supplier_id"]),
                        "code": self.number(org["_id"], "PO", session),
                    },
                )
                for key in ("net", "tax", "delivery_charge", "total"):
                    document[key] = Decimal128(document[key])
                for line in document["lines"]:
                    for key in ("unit_price", "discount_percent", "discount_value", "tax_percent", "net", "tax"):
                        if not isinstance(line[key], Decimal128):
                            line[key] = Decimal128(str(line[key]))
                document.update(snapshot_wording(self.service, principal, 'order', session))
                self.db.pharmacy_orders.insert_one(persisted(OrderDocument, **document), session=session)
                order_codes.append(document["code"])
            self.db.pharmacy_indents.update_one(
                {"_id": row["_id"]},
                {
                    "$set": {
                        "status": "ordered",
                        "allocation_fingerprint": digest,
                        "updated_at": datetime.now(timezone.utc),
                        "updated_by": principal["user"]["_id"],
                    },
                    "$inc": {"version": 1},
                },
                session=session,
            )
            self.audit(
                principal,
                row,
                "pharmacy.orders_confirmed",
                request_id,
                session,
                {"order_count": len(preview["orders"]), "order_codes": order_codes, "quote_total": preview["total"], "ioc_code": approval["code"]},
            )
            return self.detail(principal, target, session)

        return self.service.transact(action)
