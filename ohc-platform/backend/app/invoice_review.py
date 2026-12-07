"""Explicitly reviewed document values; approved prices and receipts remain separate."""

from datetime import date
from decimal import ROUND_HALF_UP, Decimal
from typing import Literal

from bson import ObjectId
from fastapi import HTTPException
from pydantic import Field, field_validator

from .schemas import Input


class InvoiceReviewLine(Input):
    item_id: str = Field(pattern=r"^[a-f0-9]{24}$")
    quantity: int = Field(strict=True, ge=1, le=1_000_000)
    quantity_basis: Literal["unit", "pack"] = "unit"
    unit_price: Decimal = Field(ge=0, le=Decimal("1000000000"), decimal_places=4)
    price_basis: Literal["unit", "pack"] = "unit"
    discount_percent: Decimal = Field(ge=0, le=100, decimal_places=2)
    tax_percent: Decimal = Field(ge=0, le=100, decimal_places=2)
    brand: str = Field(default="", max_length=200)
    manufacturer_batch: str = Field(default="", max_length=80)
    expiry_date: date | None = None
    mrp: Decimal | None = Field(default=None, gt=0, le=Decimal("1000000000"), decimal_places=2)
    pack_size: int = Field(default=1, strict=True, ge=1, le=100000)

    @field_validator("manufacturer_batch")
    @classmethod
    def trim_batch(cls, value):
        return value.strip()


class InvoiceReviewInput(Input):
    version: int = Field(strict=True, ge=1)
    content_sha256: str = Field(pattern=r"^[a-f0-9]{64}$")
    source: Literal["pdf_text", "image_ocr", "pdf_ocr", "manual"]
    invoice_number: str = Field(min_length=1, max_length=80)
    invoice_date: date
    total: Decimal = Field(gt=0, max_digits=12, decimal_places=2)
    gst_total: Decimal | None = Field(default=None, ge=0, max_digits=12, decimal_places=2)
    order_reference: str = Field(default="", max_length=80)
    delivery_charge: Decimal | None = Field(default=None, ge=0, max_digits=12, decimal_places=2)
    lines: list[InvoiceReviewLine] = Field(min_length=1, max_length=100)


class InvoiceVerificationInput(Input):
    review: InvoiceReviewInput | None = None


def prepare_review(data, invoice, order, actor, now):
    """Validate only against the frozen approved PO, never current catalogue prices."""
    if data.version != invoice["version"] or data.content_sha256 != invoice["content_sha256"]:
        raise HTTPException(409, "The invoice changed. Reload the original document before reviewing it.")
    if data.invoice_number.strip().upper() != invoice["invoice_number"].strip().upper():
        raise HTTPException(422, "The invoice number read from the document differs from the uploaded invoice details.")
    if data.invoice_date.isoformat() != invoice["invoice_date"]:
        raise HTTPException(422, "The invoice date differs from the uploaded invoice details. Check or return it for correction.")
    if data.total != invoice["total"].to_decimal() or data.total != order["total"].to_decimal():
        raise HTTPException(422, "The document total must match both the uploaded invoice and the approved purchase order.")
    expected_gst = invoice.get("gst_total")
    if expected_gst is None and not order["delivery_charge"].to_decimal():
        expected_gst = order["tax"]
    if data.gst_total is not None and (data.gst_total > data.total or
                                     expected_gst is not None and data.gst_total != expected_gst.to_decimal()):
        raise HTTPException(422, "The document GST total differs from the recorded invoice or goods tax. Check the original invoice.")
    if data.delivery_charge is not None and data.delivery_charge != order["delivery_charge"].to_decimal():
        raise HTTPException(422, "The document delivery charge differs from the approved purchase order.")
    if data.order_reference.strip() and data.order_reference.strip().casefold() != order["code"].casefold():
        raise HTTPException(422, "The purchase order reference on the document differs from this order.")
    ordered = {line["id"]: line for line in order["lines"]}
    quantities = {key: 0 for key in ordered}
    batches, rows = set(), []
    for line in data.lines:
        approved = ordered.get(line.item_id)
        if not approved:
            raise HTTPException(422, "Match every invoice row to an item in this approved order.")
        if approved.get("brand", "").strip() and line.brand.strip().casefold() != approved["brand"].strip().casefold():
            raise HTTPException(422, f"{approved['name']}: invoice brand differs from the approved order.")
        quantity = line.quantity * (line.pack_size if line.quantity_basis == "pack" else 1)
        rate = line.unit_price / (line.pack_size if line.price_basis == "pack" else 1)
        if rate.quantize(Decimal(".0001"), rounding=ROUND_HALF_UP) != approved["unit_price"].to_decimal():
            raise HTTPException(422, f"{approved['name']}: invoice rate differs from the approved order.")
        if line.discount_percent != approved["discount_percent"].to_decimal():
            raise HTTPException(422, f"{approved['name']}: invoice discount differs from the approved order.")
        if line.tax_percent != approved["tax_percent"].to_decimal():
            raise HTTPException(422, f"{approved['name']}: invoice GST rate differs from the approved order.")
        key = (line.item_id, line.manufacturer_batch.casefold(), line.expiry_date)
        if key in batches:
            raise HTTPException(422, "Combine duplicate item and batch rows before confirming the invoice.")
        batches.add(key)
        quantities[line.item_id] += quantity
        rows.append({"id": str(ObjectId()), "item_id": line.item_id, "quantity": quantity,
                     "manufacturer_batch": line.manufacturer_batch,
                     "expiry_date": line.expiry_date.isoformat() if line.expiry_date else None,
                     "mrp": str(line.mrp) if line.mrp is not None else None, "pack_size": line.pack_size,
                     "unit_price": str(rate.quantize(Decimal('.0001'), rounding=ROUND_HALF_UP)),
                     "discount_percent": str(line.discount_percent), "tax_percent": str(line.tax_percent),
                     "brand": line.brand.strip()})
    if any(quantities[key] != line["quantity"] for key, line in ordered.items()):
        raise HTTPException(422, "Invoice quantities must cover the complete approved order. Physical deliveries can be received in parts.")
    return {"source": data.source, "content_sha256": data.content_sha256, "invoice_revision": invoice["revision"],
            "reviewed_by": actor, "reviewed_at": now, "document_gst_total": str(data.gst_total) if data.gst_total is not None else None,
            "lines": rows}
