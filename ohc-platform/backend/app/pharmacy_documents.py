"""Supplier-uploaded invoice documents for the lean linked-pharmacy workspace."""

import hashlib
from datetime import datetime, timezone
from decimal import Decimal

from bson import ObjectId
from bson.decimal128 import Decimal128
from fastapi import HTTPException

from .documents import persisted
from .invoice_review import prepare_review
from .pharmacy_receipts import GoodsReceipts, receipt_progress
from .pharmacy_stock_schemas import SupplierInvoiceDocument
from .worker_schemas import clinical_today

ALLOWED_TYPES = {"application/pdf", "image/jpeg", "image/png"}
MAX_INVOICE_BYTES = 10 * 1024 * 1024


def identifier(value):
    if not ObjectId.is_valid(value):
        raise HTTPException(404, "Record not found")
    return ObjectId(value)


class PharmacyDocuments:
    def __init__(self, pharmacy):
        self.p = pharmacy
        self.db = pharmacy.db
        self.service = pharmacy.service
        self.receipts = GoodsReceipts(self)

    def metadata(self, row, session=None):
        if not row:
            return None
        order = self.db.pharmacy_orders.find_one({"_id": row["order_id"]}, session=session)
        deliveries = list(self.db.pharmacy_delivery_receipts.find({"invoice_id": row["_id"]}, session=session).sort([("created_at", 1), ("_id", 1)]))
        return {
            "version": row["version"],
            "receipt_summary": receipt_progress(row, order) if order else None,
            "receipts": [self.receipts.public_receipt(delivery, session) for delivery in deliveries],
            "id": str(row["_id"]),
            "invoice_number": row["invoice_number"],
            "invoice_date": row["invoice_date"],
            "total": str(row["total"].to_decimal()),
            "gst_total": str(row["gst_total"].to_decimal()) if row.get("gst_total") is not None else None,
            "filename": row["filename"],
            "content_type": row["content_type"],
            "content_sha256": row["content_sha256"],
            "status": row["status"],
            "revision": row["revision"],
            "uploaded_at": row["created_at"].isoformat(),
            "uploaded_by": self.p.person(row.get("created_by"), row["supplier_id"], session),
            "verified_at": row["verified_at"].isoformat() if row.get("verified_at") else None,
            "verified_by": self.p.person(row.get("verified_by"), row["buyer_id"], session),
            "rejection_reason": row.get("rejection_reason"),
            "received_at": row["received_at"].isoformat() if row.get("received_at") else None,
            "received_by": self.p.person(row.get("received_by"), row["buyer_id"], session),
            "receipt_review": ({**row["receipt_review"],
                                "reviewed_by": self.p.person(row["receipt_review"]["reviewed_by"], row["buyer_id"], session),
                                "reviewed_at": row["receipt_review"]["reviewed_at"].isoformat()}
                               if row.get("receipt_review") else None),
        }

    def _order(self, principal, target, mode, session=None):
        org = self.p.guard(principal, mode, session=session)
        field = "supplier_id" if mode == "commercial" else "buyer_id"
        order = self.db.pharmacy_orders.find_one({"_id": identifier(target), field: org["_id"]}, session=session)
        if not order:
            raise HTTPException(404, "Order not found")
        return org, order

    def active_for_order(self, order_id, session=None):
        return self.db.pharmacy_supplier_invoices.find_one(
            {"order_id": order_id, "active": True}, session=session
        )

    @staticmethod
    def order_basis(order):
        """Compare frozen approved terms, without re-pricing from current quotations."""
        def number(value):
            return value.to_decimal() if isinstance(value, Decimal128) else Decimal(str(value))

        return (
            order["quote_version"],
            tuple(number(order[key]) for key in ("net", "tax", "delivery_charge", "total")),
            sorted((
                line["id"], line.get("kind", "medicine"), str(line.get("medicine_id") or line.get("supply_id")),
                line["quantity"], line["unit"], line.get("brand", ""), line.get("pack_size", 1),
                tuple(number(line.get(key, 0)) for key in ("unit_price", "discount_percent", "tax_percent", "net", "tax")),
            ) for line in order["lines"]),
        )

    def matching_order(self, invoice, session):
        """Do not verify or receive values outside the approved purchase order."""
        order = self.db.pharmacy_orders.find_one(
            {"_id": invoice["order_id"], "buyer_id": invoice["buyer_id"]}, session=session
        )
        if not order:
            raise HTTPException(404, "Confirmed order not found")
        if order["supplier_id"] != invoice["supplier_id"]:
            raise HTTPException(409, "The supplier invoice does not belong to this purchase order.")
        indent = self.db.pharmacy_indents.find_one(
            {"_id": order["indent_id"], "buyer_id": order["buyer_id"]}, session=session
        )
        if not indent or indent["status"] != "ordered":
            raise HTTPException(409, "Confirm the approved purchase order in Orders & receipts before verifying the invoice or receiving goods.")
        approval = self.p.approvals.require_approved(indent, indent.get("allocation_fingerprint"), session)
        if not approval.get("decided_by") or not approval.get("decided_at") or approval["created_by"] == approval["decided_by"]:
            raise HTTPException(409, "A separate Project Manager must approve the Doctor's recommendation before goods can be received.")
        offers = [row for row in approval["preview"]["orders"] if row["supplier_id"] == str(order["supplier_id"])]
        if len(offers) != 1 or self.order_basis(order) != self.order_basis(offers[0]):
            raise HTTPException(409, "The purchase order differs from the approved IOC. Review the approval before receiving goods.")
        earlier = self.db.pharmacy_invoices.find_one(
            {"order_id": order["_id"], "buyer_id": order["buyer_id"]}, session=session
        )
        if earlier and (earlier.get("received_at") or self.db.pharmacy_delivery_receipts.find_one({"invoice_id": earlier["_id"]}, session=session)):
            raise HTTPException(409, "This purchase order was already received against an earlier invoice. Review its existing receipt instead of adding stock again.")
        actual, approved = invoice["total"].to_decimal(), order["total"].to_decimal()
        if actual != approved:
            raise HTTPException(
                409,
                f"Invoice total {actual:.2f} does not match approved purchase order "
                f"{order['code']} total {approved:.2f}. Ask the pharmacy to upload a corrected invoice.",
            )
        return order

    def upload(self, principal, target, content, content_type, filename, invoice_number, invoice_date, total, gst_total, request_id):
        if content_type not in ALLOWED_TYPES:
            raise HTTPException(415, "Upload a PDF, JPEG or PNG invoice document")
        if not content or len(content) > MAX_INVOICE_BYTES:
            raise HTTPException(413, "Invoice documents must be between 1 byte and 10 MB")
        invoice_number = invoice_number.strip()
        filename = filename.strip()
        if not invoice_number or not filename:
            raise HTTPException(422, "Invoice number and file name are required")
        if invoice_date.isoformat() > clinical_today().isoformat():
            raise HTTPException(422, "Invoice date cannot be in the future")

        def action(session):
            org, order = self._order(principal, target, "commercial", session)
            current = self.active_for_order(order["_id"], session)
            if current and current["status"] in {"verified", "partially_received", "received"}:
                raise HTTPException(409, "This invoice was verified by OHC and cannot be replaced")
            duplicate = self.db.pharmacy_supplier_invoices.find_one(
                {
                    "supplier_id": org["_id"],
                    "invoice_number": invoice_number.upper(),
                    "active": True,
                    "order_id": {"$ne": order["_id"]},
                },
                session=session,
            )
            if duplicate:
                raise HTTPException(409, "This supplier invoice number is already linked to another order")
            revision = (current["revision"] + 1) if current else 1
            now = datetime.now(timezone.utc)
            if current:
                self.db.pharmacy_supplier_invoices.update_one(
                    {"_id": current["_id"]},
                    {"$set": {"active": False, "updated_at": now}, "$inc": {"version": 1}},
                    session=session,
                )
            row = persisted(
                SupplierInvoiceDocument,
                **self.p.stamp(
                    principal,
                    order_id=order["_id"],
                    buyer_id=order["buyer_id"],
                    supplier_id=org["_id"],
                    order_code=order["code"],
                    invoice_number=invoice_number.upper(),
                    invoice_date=invoice_date.isoformat(),
                    total=Decimal128(Decimal(str(total))),
                    gst_total=Decimal128(Decimal(str(gst_total))) if gst_total is not None else None,
                    filename=filename[:180],
                    content_type=content_type,
                    content_sha256=hashlib.sha256(content).hexdigest(),
                    content=content,
                    revision=revision,
                ),
            )
            self.db.pharmacy_supplier_invoices.insert_one(row, session=session)
            self.service.audit(
                session, "pharmacy.supplier_invoice_uploaded", principal["user"]["_id"], org["_id"], row["_id"], request_id,
                metadata={
                    "order_id": str(order["_id"]),
                    "order_code": order["code"],
                    "invoice_number": row["invoice_number"],
                    "invoice_date": row["invoice_date"],
                    "invoice_total": str(total),
                    "gst_total": str(gst_total) if gst_total is not None else None,
                    "invoice_revision": revision,
                    "filename": row["filename"],
                    "content_type": content_type,
                    "content_bytes": len(content),
                    "sha256": row["content_sha256"],
                },
            )
            return self.metadata(row)

        return self.service.transact(action)

    def decision(self, principal, target, accept, reason, request_id, review=None):
        def action(session):
            org = self.p.guard(principal, "internal", session=session, write=True)
            row = self.db.pharmacy_supplier_invoices.find_one(
                {"_id": identifier(target), "buyer_id": org["_id"], "active": True}, session=session
            )
            if not row:
                raise HTTPException(404, "Supplier invoice not found")
            if row["status"] == "partially_received":
                if not accept:
                    raise HTTPException(409, "Goods have already been received. This invoice cannot be rejected or replaced.")
                return self.metadata(row, session)
            if row["status"] == "received":
                return self.metadata(row, session)
            if accept:
                order = self.matching_order(row, session)
            if accept and row["status"] == "verified" and review is None:
                return self.metadata(row)
            if accept and row["status"] == "rejected":
                raise HTTPException(409, "Ask the pharmacy to upload a corrected invoice before verification.")
            if not accept and not reason.strip():
                raise HTTPException(422, "Give the pharmacy a short reason for rejection")
            now = datetime.now(timezone.utc)
            update = {
                "status": "verified" if accept else "rejected",
                "verified_at": now if accept else None,
                "verified_by": principal["user"]["_id"] if accept else None,
                "rejection_reason": None if accept else reason.strip(),
                "updated_at": now,
                "updated_by": principal["user"]["_id"],
            }
            if accept and review is not None:
                if self.db.pharmacy_delivery_receipts.find_one({"invoice_id": row["_id"]}, session=session):
                    raise HTTPException(409, "Goods have already been received. Reviewed invoice details cannot be replaced.")
                update["receipt_review"] = prepare_review(review, row, order, principal["user"]["_id"], now)
            self.db.pharmacy_supplier_invoices.update_one({"_id": row["_id"]}, {"$set": update, "$inc": {"version": 1}}, session=session)
            row.update(update)
            row["version"] += 1
            self.service.audit(
                session,
                "pharmacy.supplier_invoice_verified" if accept else "pharmacy.supplier_invoice_rejected",
                principal["user"]["_id"],
                org["_id"],
                row["_id"],
                request_id,
                metadata={
                    "order_id": str(row["order_id"]),
                    "order_code": row["order_code"],
                    "invoice_number": row["invoice_number"],
                    "invoice_revision": row["revision"],
                    "reason": update["rejection_reason"],
                    "receipt_details_reviewed": bool(update.get("receipt_review")),
                },
            )
            return self.metadata(row)

        return self.service.transact(action)

    def file(self, principal, target):
        org = self.p.guard(principal)
        row = self.db.pharmacy_supplier_invoices.find_one({"_id": identifier(target), "active": True})
        if not row or org["_id"] not in {row["buyer_id"], row["supplier_id"]}:
            raise HTTPException(404, "Supplier invoice not found")
        return row

    def receive(self, principal, target, data, request_id):
        return self.receipts.receive(principal, target, data, request_id)
