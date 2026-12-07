"""One vendor invoice, one atomic stock receipt, immutable invoice and batch snapshots."""

import re
import unicodedata
from datetime import date
from decimal import Decimal
from uuid import NAMESPACE_URL, uuid5

from bson import ObjectId
from bson.decimal128 import Decimal128
from fastapi import HTTPException

from .documents import persisted
from .pharmacy import fingerprint, identifier, money
from .pharmacy_stock import public
from .pharmacy_stock_schemas import BatchDocument, PurchaseDocument, PurchaseInput
from .worker_schemas import clinical_today


def invoice_key(value):
    return " ".join(unicodedata.normalize("NFKC", value).split()).upper()


class PharmacyPurchases:
    def __init__(self, pharmacy):
        self.p, self.db, self.service = pharmacy, pharmacy.db, pharmacy.service

    def duplicate(self, org, data, session=None):
        year = data.invoice_date.year - (data.invoice_date.month < 4)
        previous = self.db.pharmacy_purchases.find_one(
            {
                "organisation_id": org,
                "vendor_id": identifier(data.vendor_id),
                "invoice_key": invoice_key(data.invoice_number),
                "financial_year": year,
            },
            session=session,
        )
        if previous:
            raise HTTPException(
                409,
                f"This vendor invoice was already received as {previous['number']}. Open the purchase instead of entering it again.",
            )
        # Earlier single-batch receipts have no trustworthy invoice date. Do not
        # silently accept their invoice again or invent a financial year for them.
        for row in self.db.pharmacy_batches.find(
            {"organisation_id": org, "vendor_id": identifier(data.vendor_id), "purchase_id": None},
            {"vendor_invoice": 1},
            session=session,
        ):
            if invoice_key(row["vendor_invoice"]) == invoice_key(data.invoice_number):
                raise HTTPException(
                    409,
                    "This invoice already appears in earlier stock receipts. Review those receipts before entering it again.",
                )

    def prepare(self, principal, data, session=None):
        org = self.p.guard(principal, "commercial", session)
        self.duplicate(org["_id"], data, session)
        vendor = self.db.pharmacy_vendors.find_one(
            {"_id": identifier(data.vendor_id), "organisation_id": org["_id"], "active": True},
            session=session,
        )
        if not vendor:
            raise HTTPException(422, "Choose an active vendor belonging to your pharmacy")
        lines = []
        for index, item in enumerate(data.items, 1):
            product = self.db.pharmacy_products.find_one(
                {"_id": identifier(item.product_id), "organisation_id": org["_id"]}, session=session
            )
            if not product:
                raise HTTPException(404, f"Item {index}: catalogue item not found")
            label = f"Item {index} ({product['name']})"
            if product.get("expiry_tracking", "required") == "required" and (
                not item.expiry_date or not item.manufacturer_batch.strip()
            ):
                raise HTTPException(422, label + ": enter the manufacturer batch/lot and expiry date")
            if product.get("kind", "medicine") == "medicine" and (
                item.mrp is None or not item.manufacturer_batch.strip()
            ):
                raise HTTPException(422, label + ": medicine stock requires its batch and printed pack MRP")
            if item.expiry_date and item.expiry_date < clinical_today():
                raise HTTPException(422, label + ": expired stock cannot be received as usable stock")
            if item.mrp is not None and item.unit_cost * item.pack_size > item.mrp:
                raise HTTPException(422, label + ": tax-inclusive unit cost exceeds the pack MRP")
            lines.append(
                {
                    "product_id": product["_id"],
                    "product": public(product),
                    "manufacturer_batch": item.manufacturer_batch.strip(),
                    "expiry_date": item.expiry_date.isoformat() if item.expiry_date else None,
                    "quantity": item.quantity,
                    "pack_size": item.pack_size,
                    "mrp": Decimal128(item.mrp) if item.mrp is not None else None,
                    "unit_cost": Decimal128(item.unit_cost),
                    "line_total": Decimal128(money(item.quantity * item.unit_cost)),
                }
            )
        return {
            "vendor_id": vendor["_id"],
            "vendor_snapshot": public(vendor),
            "invoice_number": data.invoice_number,
            "invoice_key": invoice_key(data.invoice_number),
            "invoice_date": data.invoice_date.isoformat(),
            "financial_year": data.invoice_date.year - (data.invoice_date.month < 4),
            "items": lines,
            "total": Decimal128(sum((line["line_total"].to_decimal() for line in lines), Decimal(0))),
            "currency": "INR",
        }

    def preview(self, principal, data):
        prepared = self.prepare(principal, data)
        return {**public(prepared), "preview_token": fingerprint(public(prepared))}

    def receive(self, principal, data, request_id):
        digest = fingerprint(data.model_dump(mode="json", exclude={"preview_token"}))

        def action(session):
            org = self.p.guard(principal, "commercial", session, True)
            existing = self.db.pharmacy_purchases.find_one(
                {"organisation_id": org["_id"], "request_key": str(data.request_key)}, session=session
            )
            if existing:
                if existing["fingerprint"] != digest:
                    raise HTTPException(409, "This receipt was already saved with different details")
                return public(existing)
            prepared = self.prepare(principal, data, session)
            if data.preview_token != fingerprint(public(prepared)):
                raise HTTPException(
                    409, "The vendor or item details changed. Review the purchase again before receiving."
                )
            record = self.p.stamp(
                principal,
                organisation_id=org["_id"],
                request_key=str(data.request_key),
                fingerprint=digest,
                number=self.p.number(org["_id"], "PUR", session),
                received_on=clinical_today().isoformat(),
                **prepared,
            )
            for index, line in enumerate(record["items"]):
                line["batch_id"] = ObjectId()
                batch = self.p.stamp(
                    principal,
                    _id=line["batch_id"],
                    organisation_id=org["_id"],
                    request_key=str(uuid5(NAMESPACE_URL, str(data.request_key) + ":" + str(index))),
                    fingerprint=digest,
                    purchase_id=record["_id"],
                    product_id=line["product_id"],
                    product=line["product"],
                    manufacturer_batch=line["manufacturer_batch"],
                    expiry_date=line["expiry_date"],
                    quantity=line["quantity"],
                    remaining=line["quantity"],
                    pack_size=line["pack_size"],
                    mrp=line["mrp"],
                    unit_cost=line["unit_cost"],
                    vendor=record["vendor_snapshot"]["name"],
                    vendor_id=record["vendor_id"],
                    vendor_snapshot=record["vendor_snapshot"],
                    vendor_invoice=record["invoice_number"],
                    vendor_invoice_date=record["invoice_date"],
                )
                self.db.pharmacy_batches.insert_one(persisted(BatchDocument, **batch), session=session)
                self.db.pharmacy_stock_events.insert_one(
                    self.p.stamp(
                        principal,
                        organisation_id=org["_id"],
                        batch_id=line["batch_id"],
                        reference_id=record["_id"],
                        kind="receipt",
                        quantity=line["quantity"],
                    ),
                    session=session,
                )
            record = persisted(PurchaseDocument, **record)
            self.db.pharmacy_purchases.insert_one(record, session=session)
            self.service.audit(
                session,
                "pharmacy.purchase_received",
                principal["user"]["_id"],
                org["_id"],
                record["_id"],
                request_id,
                metadata={
                    "number": record["number"],
                    "line_count": len(record["items"]),
                    "vendor_id": str(record["vendor_id"]),
                    "total": str(record["total"]),
                    "currency": "INR",
                },
            )
            return public(record)

        return self.service.transact(
            action,
            duplicate_detail="This vendor invoice or receipt has already been received. Reload Purchases to open the saved record.",
        )

    def legacy_receive(self, principal, data, request_id):
        org = self.p.guard(principal, "commercial")
        previous = self.db.pharmacy_batches.find_one(
            {"organisation_id": org["_id"], "request_key": str(data.request_key)}
        )
        if previous and previous.get("purchase_id") is None:
            values = data.model_dump(
                mode="json", exclude={"vendor_invoice_date"} if data.vendor_invoice_date is None else set()
            )
            if previous["fingerprint"] != fingerprint(values):
                raise HTTPException(409, "This receipt was already saved with different details")
            return public(previous)
        if not data.vendor_id:
            raise HTTPException(422, "Select a saved vendor before receiving stock")
        if not self.db.pharmacy_products.find_one(
            {"_id": identifier(data.product_id), "organisation_id": org["_id"]}
        ):
            raise HTTPException(404, "Product not found")
        existing = self.db.pharmacy_purchases.find_one(
            {"organisation_id": org["_id"], "request_key": str(data.request_key)}
        )
        invoice_date = data.vendor_invoice_date or (
            date.fromisoformat(existing["invoice_date"]) if existing else clinical_today()
        )
        if invoice_date > clinical_today():
            raise HTTPException(422, "Invoice date cannot be in the future")
        payload = PurchaseInput(
            request_key=data.request_key,
            vendor_id=data.vendor_id,
            invoice_number=data.vendor_invoice,
            invoice_date=invoice_date,
            items=[
                data.model_dump(
                    exclude={"request_key", "vendor_id", "vendor", "vendor_invoice", "vendor_invoice_date"}
                )
            ],
        )
        # Compatibility with existing single-item clients, using the same invoice
        # identity and transaction as the new multi-item route; no bypass remains.
        existing = self.db.pharmacy_purchases.find_one(
            {"organisation_id": org["_id"], "request_key": str(data.request_key)}
        )
        if not existing:
            payload.preview_token = self.preview(principal, payload)["preview_token"]
        saved = self.receive(principal, payload, request_id)
        batch = self.db.pharmacy_batches.find_one(
            {"_id": identifier(saved["items"][0]["batch_id"]), "organisation_id": org["_id"]}
        )
        return public(batch)

    def listing(self, principal, page, search, vendor_id=None):
        org = self.p.guard(principal, "commercial")
        query = {"organisation_id": org["_id"]}
        if vendor_id:
            query["vendor_id"] = identifier(vendor_id)
        if search.strip():
            literal = {"$regex": re.escape(search.strip()), "$options": "i"}
            query["$or"] = [
                {field: literal}
                for field in ("number", "invoice_number", "vendor_snapshot.name", "items.product.name")
            ]
        rows = (
            self.db.pharmacy_purchases.find(query)
            .sort([("created_at", -1), ("_id", -1)])
            .skip((page - 1) * 20)
            .limit(20)
        )
        return {
            "items": [public(row) for row in rows],
            "total": self.db.pharmacy_purchases.count_documents(query),
            "page": page,
            "page_size": 20,
        }

    def detail(self, principal, target):
        org = self.p.guard(principal, "commercial")
        record = self.db.pharmacy_purchases.find_one(
            {"_id": identifier(target), "organisation_id": org["_id"]}
        )
        if not record:
            raise HTTPException(404, "Purchase not found")
        return public(record)
