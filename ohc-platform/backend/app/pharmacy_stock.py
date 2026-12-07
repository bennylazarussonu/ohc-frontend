"""Tenant-owned commercial stock; confirmed-order invoices and explicit OHC receipts."""

from datetime import datetime, timedelta, timezone
from decimal import Decimal

from bson import ObjectId
from bson.decimal128 import Decimal128
from fastapi import HTTPException

from .documents import persisted
from .pharmacy import fingerprint, identifier, money
from .pharmacy_stock_schemas import (
    DefaultsDocument,
    InvoiceDocument,
    ProductDocument,
    ProfileDocument,
    SupplyDocument,
)
from .worker_schemas import clinical_today


def public(value):
    if isinstance(value, ObjectId):
        return str(value)
    if isinstance(value, Decimal128):
        return str(value.to_decimal())
    if isinstance(value, datetime):
        return value.isoformat()
    if isinstance(value, list):
        return [public(item) for item in value]
    if isinstance(value, dict):
        return {("id" if key == "_id" else key): public(item) for key, item in value.items()}
    return value


class PharmacyStock:
    def __init__(self, pharmacy):
        self.p = pharmacy
        self.db = pharmacy.db
        self.service = pharmacy.service

    def overview(self, principal):
        org = self.p.guard(principal, "commercial")
        today = clinical_today()
        stock = {"organisation_id": org["_id"], "remaining": {"$gt": 0}}
        uninvoiced = list(
            self.db.pharmacy_orders.aggregate(
                [
                    {"$match": {"supplier_id": org["_id"]}},
                    {
                        "$lookup": {
                            "from": "pharmacy_invoices",
                            "localField": "_id",
                            "foreignField": "order_id",
                            "as": "invoice",
                        }
                    },
                    {"$match": {"invoice": {"$size": 0}}},
                    {"$count": "total"},
                ]
            )
        )
        return {
            "requests_needing_quote": self.db.pharmacy_indents.count_documents(
                {
                    "suppliers.id": str(org["_id"]),
                    "status": "sent",
                    "quoted_supplier_ids": {"$ne": str(org["_id"])},
                }
            ),
            "orders_needing_invoice": uninvoiced[0]["total"] if uninvoiced else 0,
            "awaiting_ohc_receipt": self.db.pharmacy_invoices.count_documents(
                {"supplier_id": org["_id"], "received_at": None}
            ),
            "expiring_batches": self.db.pharmacy_batches.count_documents(
                {
                    **stock,
                    "expiry_date": {
                        "$gte": today.isoformat(),
                        "$lte": (today + timedelta(days=30)).isoformat(),
                    },
                }
            ),
            "expired_batches": self.db.pharmacy_batches.count_documents(
                {**stock, "expiry_date": {"$ne": None, "$lt": today.isoformat()}}
            ),
            "catalogue_items": self.db.pharmacy_products.count_documents({"organisation_id": org["_id"]}),
            "active_vendors": self.db.pharmacy_vendors.count_documents(
                {"organisation_id": org["_id"], "active": True}
            ),
        }

    def audit(self, session, principal, action, org, target, request_id):
        self.service.audit(
            session,
            "pharmacy." + action,
            principal["user"]["_id"],
            org,
            target_id=target,
            request_id=request_id,
        )

    def profile(self, principal):
        org = self.p.guard(principal)
        return public(self.db.pharmacy_profiles.find_one({"organisation_id": org["_id"]}))

    def save_profile(self, principal, data, request_id):
        def action(session):
            org = self.p.guard(principal, session=session, write=True)
            if principal["membership"]["role"] != "ADMIN":
                raise HTTPException(403, "Only an Administrator can change business details")
            if org["pharmacy_mode"] == "commercial" and not data.gstin:
                raise HTTPException(422, "A commercial pharmacy requires its GSTIN")
            query = {"organisation_id": org["_id"]}
            previous = self.db.pharmacy_profiles.find_one(query, session=session)
            if data.version != (previous["version"] if previous else 0):
                raise HTTPException(409, "Business details changed. Reload before saving.")
            row = self.p.stamp(principal, organisation_id=org["_id"], **data.model_dump())
            row["version"] = data.version + 1
            if previous:
                row.update(
                    _id=previous["_id"], created_at=previous["created_at"], created_by=previous["created_by"]
                )
            row = persisted(ProfileDocument, **row)
            self.db.pharmacy_profiles.replace_one(query, row, upsert=True, session=session)
            self.audit(session, principal, "profile_updated", org["_id"], row["_id"], request_id)
            return public(row)

        return self.service.transact(action)

    def save_defaults(self, principal, medicine_id, data, request_id):
        def action(session):
            org = self.p.guard(principal, "internal", session, True)
            medicine = self.service.medicines.get(principal, medicine_id, session=session)
            query = {"organisation_id": org["_id"], "medicine_id": medicine["_id"]}
            previous = self.db.pharmacy_medicine_defaults.find_one(query, session=session)
            if data.version != (previous["version"] if previous else 0):
                raise HTTPException(409, "Purchasing defaults changed. Reload before saving.")
            if (
                previous
                and previous["unit"] != data.unit.strip()
                and self.db.stock_batches.find_one(
                    {"organisation_id": org["_id"], "medicine_id": medicine["_id"]}, session=session
                )
            ):
                raise HTTPException(409, "The stock unit cannot change after stock has been recorded")
            row = self.p.stamp(principal, **query, **data.model_dump())
            row["unit"] = row["unit"].strip()
            row["version"] += 1
            if previous:
                row.update(
                    _id=previous["_id"], created_at=previous["created_at"], created_by=previous["created_by"]
                )
            row = persisted(DefaultsDocument, **row)
            self.db.pharmacy_medicine_defaults.replace_one(query, row, upsert=True, session=session)
            self.audit(
                session, principal, "medicine_defaults_updated", org["_id"], medicine["_id"], request_id
            )
            return public(row)

        return self.service.transact(action)

    def create_supply(self, principal, data, request_id):
        def action(session):
            org = self.p.guard(principal, "internal", session, True)
            values = data.model_dump()
            identity = fingerprint({key: values[key].casefold() for key in ("name", "kind", "brand", "unit")})
            query = {"organisation_id": org["_id"], "identity": identity}
            previous = self.db.pharmacy_supplies.find_one(query, session=session)
            if previous:
                return public(previous)
            row = persisted(
                SupplyDocument,
                **self.p.stamp(
                    principal, **query, number=self.p.number(org["_id"], "SUP", session), **values
                ),
            )
            self.db.pharmacy_supplies.insert_one(row, session=session)
            self.audit(session, principal, "supply_created", org["_id"], row["_id"], request_id)
            return public(row)

        return self.service.transact(action)

    def products(self, principal, search, kind="all"):
        org = self.p.guard(principal, "commercial")
        import re

        query = {"organisation_id": org["_id"]}
        if kind == "medicine":
            query["kind"] = {"$in": ["medicine", None]}
        elif kind != "all":
            query["kind"] = kind
        if search:
            query["name"] = {"$regex": re.escape(search), "$options": "i"}
        return {
            "items": [public(row) for row in self.db.pharmacy_products.find(query).sort("name", 1).limit(100)]
        }

    def create_product(self, principal, data, request_id):
        def action(session):
            org = self.p.guard(principal, "commercial", session, True)
            values = data.model_dump()
            identity = fingerprint(
                {
                    key: values[key].casefold()
                    for key in (
                        ("name", "brand", "unit", "manufacturer")
                        if data.kind == "medicine"
                        else ("kind", "name", "brand", "unit", "manufacturer")
                    )
                }
            )
            query = {"organisation_id": org["_id"], "identity": identity}
            previous = self.db.pharmacy_products.find_one(query, session=session)
            if previous:
                if any(
                    previous.get(key, "required" if key == "expiry_tracking" else None) != values[key]
                    for key in ("hsn", "uqc", "expiry_tracking")
                ):
                    raise HTTPException(
                        409, "This product already exists with different tax codes or expiry tracking"
                    )
                return public(previous)
            row = self.p.stamp(principal, **query, **values)
            row = persisted(ProductDocument, **row)
            self.db.pharmacy_products.insert_one(row, session=session)
            self.audit(session, principal, "product_created", org["_id"], row["_id"], request_id)
            return public(row)

        return self.service.transact(action)

    def batches(
        self, principal, page, search="", kind="all", vendor_id=None, expiry="all", legacy_only=False
    ):
        org = self.p.guard(principal, "commercial")
        query = {"organisation_id": org["_id"]}
        if legacy_only:
            query["purchase_id"] = None
        if expiry == "expiring":
            query.update(
                remaining={"$gt": 0},
                expiry_date={
                    "$gte": clinical_today().isoformat(),
                    "$lte": (clinical_today() + timedelta(days=30)).isoformat(),
                },
            )
        elif expiry == "expired":
            query.update(remaining={"$gt": 0}, expiry_date={"$ne": None, "$lt": clinical_today().isoformat()})
        import re

        if search.strip():
            term = {"$regex": re.escape(search.strip()), "$options": "i"}
            query["$or"] = [
                {key: term} for key in ("product.name", "manufacturer_batch", "vendor", "vendor_invoice")
            ]
        if kind == "medicine":
            query["product.kind"] = {"$in": ["medicine", None]}
        elif kind != "all":
            query["product.kind"] = kind
        if vendor_id:
            query["vendor_id"] = identifier(vendor_id)
        rows = (
            self.db.pharmacy_batches.find(query)
            .sort([("expiry_date", 1), ("_id", 1)])
            .skip((page - 1) * 20)
            .limit(20)
        )
        return {
            "items": [
                {
                    **public(row),
                    "expired": bool(row["expiry_date"] and row["expiry_date"] < clinical_today().isoformat()),
                }
                for row in rows
            ],
            "total": self.db.pharmacy_batches.count_documents(query),
            "page": page,
            "page_size": 20,
        }

    def receive_batch(self, principal, data, request_id):
        return self.p.purchases.legacy_receive(principal, data, request_id)

    def orders(self, principal, page, status="all"):
        org = self.p.guard(principal)
        internal = org["pharmacy_mode"] == "internal"
        query = {"buyer_id" if internal else "supplier_id": org["_id"]}
        total = self.db.pharmacy_orders.count_documents(query)
        if status != "all":
            result = list(
                self.db.pharmacy_orders.aggregate(
                    [
                        {"$match": query},
                        {
                            "$lookup": {
                                "from": "pharmacy_invoices",
                                "localField": "_id",
                                "foreignField": "order_id",
                                "as": "invoices",
                            }
                        },
                        {
                            "$match": {"invoices": {"$size": 0}}
                            if status == "needs_invoice"
                            else {"invoices.0": {"$exists": True}, "invoices.received_at": None}
                        },
                        {
                            "$facet": {
                                "items": [
                                    {"$sort": {"created_at": -1, "_id": -1}},
                                    {"$skip": (page - 1) * 20},
                                    {"$limit": 20},
                                ],
                                "count": [{"$count": "total"}],
                            }
                        },
                    ]
                )
            )[0]
            rows = result["items"]
            total = result["count"][0]["total"] if result["count"] else 0
        else:
            rows = list(
                self.db.pharmacy_orders.find(query).sort("created_at", -1).skip((page - 1) * 20).limit(20)
            )
        invoices = {
            row["order_id"]: row
            for row in self.db.pharmacy_invoices.find({"order_id": {"$in": [row["_id"] for row in rows]}})
        }
        return {
            "items": [
                {
                    **self.p.public_order(row),
                    "invoice": self.invoice_public(invoices[row["_id"]]) if row["_id"] in invoices else None,
                }
                for row in rows
            ],
            "total": total,
            "page": page,
            "page_size": 20,
        }

    def prepare(self, principal, data, session=None):
        org = self.p.guard(principal, "commercial", session)
        order = self.db.pharmacy_orders.find_one(
            {"_id": identifier(data.order_id), "supplier_id": org["_id"]}, session=session
        )
        if not order:
            raise HTTPException(404, "Confirmed order not found")
        profiles = {
            row["organisation_id"]: row
            for row in self.db.pharmacy_profiles.find(
                {"organisation_id": {"$in": [org["_id"], order["buyer_id"]]}}, session=session
            )
        }
        seller, buyer = profiles.get(org["_id"]), profiles.get(order["buyer_id"])
        if not seller or not buyer:
            raise HTTPException(422, "Both organisations must complete their billing details first")
        if not seller["gstin"] or not seller["drug_licence"] or not seller["signatory"]:
            raise HTTPException(422, "Complete the pharmacy GSTIN, drug licence and authorised signatory")
        issues = []
        if seller["einvoice"] != "not_required":
            issues.append(
                "E-invoice requirement is required or unconfirmed. IRN integration is deferred; this invoice cannot be issued."
            )
        intra = seller["state_code"] == buyer["state_code"]
        lines, used = [], {}
        today = clinical_today().isoformat()
        for item in order["lines"]:
            remaining = item["quantity"]
            products = list(
                self.db.pharmacy_products.find(
                    {
                        "organisation_id": org["_id"],
                        "name": item["name"],
                        "brand": item["brand"],
                        "unit": item["unit"],
                        "kind": {"$in": ["medicine", None]}
                        if item.get("kind", "medicine") == "medicine"
                        else item["kind"],
                    },
                    session=session,
                )
            )
            batches = self.db.pharmacy_batches.aggregate(
                [
                    {
                        "$match": {
                            "organisation_id": org["_id"],
                            "product_id": {"$in": [product["_id"] for product in products]},
                            "remaining": {"$gt": 0},
                            "$or": [
                                {"expiry_date": {"$gte": today}},
                                {"expiry_date": None, "product.expiry_tracking": "not_applicable"},
                            ],
                        }
                    },
                    {"$addFields": {"expiry_sort": {"$ifNull": ["$expiry_date", "9999-12-31"]}}},
                    {"$sort": {"expiry_sort": 1, "created_at": 1, "_id": 1}},
                ],
                session=session,
            )
            allocated_net = allocated_tax = allocated_cgst = Decimal(0)
            for batch in batches:
                available = batch["remaining"] - used.get(batch["_id"], 0)
                quantity = min(remaining, available)
                if quantity <= 0:
                    continue
                gross_unit = item["unit_price"].to_decimal() * (1 + item["tax_percent"].to_decimal() / 100)
                if batch["mrp"] is not None and gross_unit * batch["pack_size"] > batch["mrp"].to_decimal():
                    continue
                last = quantity == remaining
                net = (
                    item["net"].to_decimal() - allocated_net
                    if last
                    else money(item["unit_price"].to_decimal() * quantity)
                )
                tax = (
                    item["tax"].to_decimal() - allocated_tax
                    if last
                    else money(net * item["tax_percent"].to_decimal() / 100)
                )
                cgst = (
                    money(item["net"].to_decimal() * item["tax_percent"].to_decimal() / 200) - allocated_cgst
                    if intra and last
                    else money(net * item["tax_percent"].to_decimal() / 200)
                    if intra
                    else Decimal(0)
                )
                if intra:
                    tax = cgst * 2
                if (
                    batch["mrp"] is not None
                    and net + tax > batch["mrp"].to_decimal() * quantity / batch["pack_size"]
                ):
                    continue
                lines.append(
                    {
                        "item_id": item["id"],
                        "medicine_id": item.get("medicine_id"),
                        "supply_id": item.get("supply_id"),
                        "kind": item.get("kind", "medicine"),
                        "batch_id": batch["_id"],
                        "product": batch["product"],
                        "name": item["name"],
                        "brand": item["brand"],
                        "unit": item["unit"],
                        "quantity": quantity,
                        "manufacturer_batch": batch["manufacturer_batch"],
                        "expiry_date": batch["expiry_date"],
                        "pack_size": batch["pack_size"],
                        "mrp": batch["mrp"],
                        "unit_price": item["unit_price"],
                        "tax_percent": item["tax_percent"],
                        "net": Decimal128(net),
                        "tax": Decimal128(tax),
                        "cgst": Decimal128(cgst),
                        "sgst": Decimal128(tax - cgst if intra else Decimal(0)),
                        "igst": Decimal128(Decimal(0) if intra else tax),
                    }
                )
                used[batch["_id"]] = used.get(batch["_id"], 0) + quantity
                allocated_net += net
                allocated_tax += tax
                allocated_cgst += cgst
                remaining -= quantity
                if remaining == 0:
                    break
            if remaining:
                issues.append(
                    f"{item['name']}: {remaining} {item['unit']} still need usable stock at the agreed price within MRP."
                )
        freight_gross = order["delivery_charge"].to_decimal()
        freight_net = money(freight_gross / (1 + data.freight_tax_percent / 100))
        freight_tax = freight_gross - freight_net
        freight_cgst = money(freight_net * data.freight_tax_percent / 200) if intra else Decimal(0)
        if intra:
            freight_tax = freight_cgst * 2
        goods_tax = sum((line["tax"].to_decimal() for line in lines), Decimal(0))
        round_off = money(order["tax"].to_decimal() - goods_tax + freight_gross - freight_net - freight_tax)
        return {
            "order_id": order["_id"],
            "buyer_id": order["buyer_id"],
            "supplier_id": org["_id"],
            "order_code": order["code"],
            "seller": seller,
            "buyer": buyer,
            "place_of_supply": buyer["state_code"],
            "reverse_charge": False,
            "lines": lines,
            "net": order["net"],
            "tax": Decimal128(goods_tax),
            "round_off": Decimal128(round_off),
            "delivery_charge": order["delivery_charge"],
            "total": order["total"],
            "freight": {
                "net": Decimal128(freight_net),
                "tax_percent": Decimal128(data.freight_tax_percent),
                "tax": Decimal128(freight_tax),
                "cgst": Decimal128(freight_cgst),
                "sgst": Decimal128(freight_tax - freight_cgst if intra else Decimal(0)),
                "igst": Decimal128(Decimal(0) if intra else freight_tax),
            },
            "issues": issues,
        }

    def preview_invoice(self, principal, data):
        prepared = self.prepare(principal, data)
        result = public(prepared)
        result["preview_token"] = fingerprint(public(prepared))
        # Buyer medicine identifiers and private batch purchase costs never leave the buyer boundary.
        for line in result["lines"]:
            line.pop("medicine_id", None)
            line.pop("supply_id", None)
        return result

    def issue(self, principal, data, request_id):
        def action(session):
            org = self.p.guard(principal, "commercial", session, True)
            query = {"supplier_id": org["_id"], "order_id": identifier(data.order_id)}
            previous = self.db.pharmacy_invoices.find_one(query, session=session)
            if previous:
                if previous["freight"]["tax_percent"].to_decimal() != data.freight_tax_percent:
                    raise HTTPException(409, "This order already has an invoice with different freight tax")
                return self.invoice_public(previous)
            prepared = self.prepare(principal, data, session)
            if data.preview_token != fingerprint(public(prepared)):
                raise HTTPException(409, "Stock or billing details changed. Review a fresh invoice preview.")
            if prepared["issues"]:
                raise HTTPException(422, " ".join(prepared["issues"]))
            today = clinical_today()
            fy = today.year if today.month >= 4 else today.year - 1
            serial = self.p.number(org["_id"], f"I{fy % 100:02d}", session)
            if len(serial) > 16:
                raise HTTPException(409, "Invoice numbering series is exhausted")
            row = self.p.stamp(
                principal,
                **prepared,
                number=serial,
                invoice_date=today.isoformat(),
                status="issued",
                received_at=None,
                request_key=str(data.request_key),
            )
            row = persisted(InvoiceDocument, **row)
            self.db.pharmacy_invoices.insert_one(row, session=session)
            for line in row["lines"]:
                changed = self.db.pharmacy_batches.update_one(
                    {
                        "_id": line["batch_id"],
                        "organisation_id": org["_id"],
                        "remaining": {"$gte": line["quantity"]},
                    },
                    {
                        "$inc": {"remaining": -line["quantity"], "version": 1},
                        "$set": {"updated_at": row["created_at"], "updated_by": principal["user"]["_id"]},
                    },
                    session=session,
                )
                if changed.modified_count != 1:
                    raise HTTPException(409, "Stock changed. Prepare the invoice again.")
                self.db.pharmacy_stock_events.insert_one(
                    self.p.stamp(
                        principal,
                        organisation_id=org["_id"],
                        batch_id=line["batch_id"],
                        reference_id=row["_id"],
                        kind="invoice",
                        quantity=-line["quantity"],
                    ),
                    session=session,
                )
            self.audit(session, principal, "invoice_issued", org["_id"], row["_id"], request_id)
            return self.invoice_public(row)

        return self.service.transact(action)

    @staticmethod
    def invoice_public(row):
        result = public(row)
        for line in result["lines"]:
            line.pop("medicine_id", None)
            line.pop("supply_id", None)
        return result

    def receive_invoice(self, principal, target, request_id):
        def action(session):
            org = self.p.guard(principal, "internal", session, True)
            row = self.db.pharmacy_invoices.find_one(
                {"_id": identifier(target), "buyer_id": org["_id"]}, session=session
            )
            if not row:
                raise HTTPException(404, "Invoice not found")
            if row.get("received_at"):
                return self.invoice_public(row)
            raise HTTPException(
                409,
                "Receive goods through Orders & receipts against an approved purchase order and a verified original supplier invoice. Earlier generated invoices cannot add stock.",
            )

        return self.service.transact(action)

    def supply_stock(self, principal, page):
        org = self.p.guard(principal, "internal")
        query = {"organisation_id": org["_id"]}
        rows = (
            self.db.pharmacy_supply_stock.find(query)
            .sort([("name", 1), ("expiry_date", 1), ("_id", 1)])
            .skip((page - 1) * 20)
            .limit(20)
        )
        return {
            "items": [
                {
                    **public(row),
                    "expired": bool(row["expiry_date"] and row["expiry_date"] < clinical_today().isoformat()),
                }
                for row in rows
            ],
            "total": self.db.pharmacy_supply_stock.count_documents(query),
            "page": page,
            "page_size": 20,
        }
