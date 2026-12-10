"""Purchasing defaults and batch identity are separate from clinical medicine definitions."""

from datetime import date
from decimal import Decimal
from typing import Literal
from uuid import UUID

from bson import ObjectId
from bson.decimal128 import Decimal128
from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, field_validator, model_validator

from .documents import Entity
from .schemas import Input


class BusinessProfile(Input):
    version: int = Field(default=0, strict=True, ge=0)
    legal_name: str = Field(min_length=2, max_length=160)
    address: str = Field(min_length=5, max_length=500)
    state_code: str = Field(pattern=r"^(0[1-9]|[12][0-9]|3[0-8])$")
    gstin: str = Field(default="", max_length=15)
    drug_licence: str = Field(default="", max_length=120)
    signatory: str = Field(default="", max_length=120)
    einvoice: Literal["unknown", "not_required", "required"] = "unknown"

    @field_validator("legal_name", "address", "drug_licence", "signatory", mode="before")
    @classmethod
    def trim(cls, value):
        return value.strip() if isinstance(value, str) else value

    @model_validator(mode="after")
    def gst(self):
        import re

        self.gstin = self.gstin.strip().upper()
        if self.gstin:
            if not re.fullmatch(r"[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]", self.gstin):
                raise ValueError("Enter a valid GSTIN")
            alphabet = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ"
            total = 0
            for index, character in enumerate(self.gstin[:14]):
                value = alphabet.index(character) * (1 if index % 2 == 0 else 2)
                total += value // 36 + value % 36
            if self.gstin[-1] != alphabet[(36 - total % 36) % 36]:
                raise ValueError("GSTIN checksum does not match")
            if not self.gstin.startswith(self.state_code):
                raise ValueError("GSTIN and state must match")
        return self


class MedicineDefaults(Input):
    version: int = Field(default=0, strict=True, ge=0)
    unit: str = Field(min_length=1, max_length=30, pattern=r".*\S.*")
    usual_quantity: int = Field(default=1, strict=True, ge=1, le=1000000)
    pack_size: int = Field(default=1, strict=True, ge=1, le=100000)


class ProductInput(Input):
    kind: Literal["medicine", "consumable", "device"] = "medicine"
    expiry_tracking: Literal["required", "not_applicable"] = "required"
    name: str = Field(min_length=2, max_length=300, pattern=r".*\S.*")
    brand: str = Field(default="", max_length=200)
    unit: str = Field(min_length=1, max_length=30, pattern=r".*\S.*")
    manufacturer: str = Field(min_length=2, max_length=200, pattern=r".*\S.*")
    hsn: str = Field(pattern=r"^[0-9]{4,8}$")
    uqc: str = Field(pattern=r"^[A-Z]{3}$")

    @field_validator("name", "brand", "unit", "manufacturer", mode="before")
    @classmethod
    def trim(cls, value):
        return value.strip() if isinstance(value, str) else value

    @model_validator(mode="after")
    def medicine_expiry(self):
        if self.kind == "medicine" and self.expiry_tracking != "required":
            raise ValueError("Medicine stock must track expiry")
        return self


class VendorInput(Input):
    name: str = Field(min_length=2, max_length=160)
    contact_name: str = Field(default="", max_length=120)
    phone: str = Field(default="", max_length=30, pattern=r"^[0-9+()\-\s]*$")
    email: str = Field(default="", max_length=160)
    address: str = Field(default="", max_length=500)
    gstin: str = Field(default="", max_length=15)
    drug_licence: str = Field(default="", max_length=120)
    notes: str = Field(default="", max_length=1000)
    active: bool = True

    @field_validator(
        "name", "contact_name", "phone", "email", "address", "drug_licence", "notes", mode="before"
    )
    @classmethod
    def trim(cls, value):
        return value.strip() if isinstance(value, str) else value

    @model_validator(mode="after")
    def validate_contact(self):
        import re

        if self.email and not re.fullmatch(r"[^\s@]+@[^\s@]+\.[^\s@]+", self.email):
            raise ValueError("Enter a valid contact email")
        self.gstin = self.gstin.strip().upper()
        if self.gstin:
            BusinessProfile(
                legal_name=self.name,
                address=self.address or "Not supplied",
                state_code=self.gstin[:2],
                gstin=self.gstin,
            )
        return self


class VendorUpdate(VendorInput):
    version: int = Field(strict=True, ge=1)


class VendorDocument(Entity, VendorInput):
    organisation_id: ObjectId
    name_key: str
    number: str
    version: int = Field(ge=1)


class SupplyInput(Input):
    name: str = Field(min_length=2, max_length=300, pattern=r".*\S.*")
    kind: Literal["consumable", "device"]
    brand: str = Field(default="", max_length=200)
    unit: str = Field(min_length=1, max_length=30, pattern=r".*\S.*")
    usual_quantity: int = Field(default=1, strict=True, ge=1, le=1000000)

    @field_validator("name", "brand", "unit", mode="before")
    @classmethod
    def trim(cls, value):
        return value.strip() if isinstance(value, str) else value


class SupplyDocument(Entity, SupplyInput):
    organisation_id: ObjectId
    identity: str
    number: str
    version: int = Field(ge=1)


class PurchaseLine(Input):
    product_id: str = Field(pattern=r"^[a-f0-9]{24}$")
    manufacturer_batch: str = Field(default="", max_length=80)
    expiry_date: date | None = None
    quantity: int = Field(strict=True, ge=1, le=1000000)
    pack_size: int = Field(strict=True, ge=1, le=100000)
    mrp: Decimal | None = Field(default=None, gt=0, le=1000000000, max_digits=12, decimal_places=2)
    unit_cost: Decimal = Field(ge=0, le=1000000000, max_digits=14, decimal_places=4)


class BatchInput(PurchaseLine):
    request_key: UUID
    vendor_id: str | None = Field(default=None, pattern=r"^[a-f0-9]{24}$")
    vendor: str = Field(default="", max_length=160)
    vendor_invoice: str = Field(min_length=1, max_length=80, pattern=r".*\S.*")
    vendor_invoice_date: date | None = None


class PurchaseInput(Input):
    request_key: UUID
    vendor_id: str = Field(pattern=r"^[a-f0-9]{24}$")
    invoice_number: str = Field(min_length=1, max_length=80, pattern=r".*\S.*")
    invoice_date: date
    items: list[PurchaseLine] = Field(min_length=1, max_length=100)
    preview_token: str | None = Field(default=None, pattern=r"^[a-f0-9]{64}$")

    @model_validator(mode="after")
    def invoice_lines(self):
        from .worker_schemas import clinical_today

        if self.invoice_date > clinical_today():
            raise ValueError("Invoice date cannot be in the future")
        keys = [
            (line.product_id, line.manufacturer_batch.strip().casefold(), line.expiry_date)
            for line in self.items
        ]
        if len(keys) != len(set(keys)):
            raise ValueError("Combine duplicate item and batch rows before receiving")
        self.invoice_number = self.invoice_number.strip()
        return self


class StoredPurchaseLine(BaseModel):
    model_config = ConfigDict(arbitrary_types_allowed=True, extra="forbid")
    product_id: ObjectId
    product: dict
    manufacturer_batch: str
    expiry_date: str | None
    quantity: int = Field(ge=1)
    pack_size: int = Field(ge=1)
    mrp: Decimal128 | None
    unit_cost: Decimal128
    line_total: Decimal128
    batch_id: ObjectId


class PurchaseDocument(Entity):
    organisation_id: ObjectId
    request_key: str
    fingerprint: str
    number: str
    vendor_id: ObjectId
    vendor_snapshot: dict
    invoice_number: str
    invoice_key: str
    invoice_date: str
    financial_year: int
    received_on: str
    items: list[StoredPurchaseLine] = Field(min_length=1)
    total: Decimal128
    currency: Literal["INR"] = "INR"
    status: Literal["received"] = "received"
    version: int = Field(ge=1)


class InvoiceInput(Input):
    request_key: UUID
    order_id: str = Field(pattern=r"^[a-f0-9]{24}$")
    freight_tax_percent: Decimal = Field(default=Decimal("0"), ge=0, le=100, decimal_places=2)
    preview_token: str | None = Field(default=None, pattern=r"^[a-f0-9]{64}$")


class ProfileDocument(Entity, BusinessProfile):
    organisation_id: ObjectId


class DefaultsDocument(Entity, MedicineDefaults):
    organisation_id: ObjectId
    medicine_id: ObjectId


class ProductDocument(Entity, ProductInput):
    organisation_id: ObjectId
    identity: str
    version: int = Field(ge=1)


class BatchDocument(Entity):
    organisation_id: ObjectId
    request_key: str
    fingerprint: str
    product_id: ObjectId
    product: dict
    manufacturer_batch: str
    expiry_date: str | None
    quantity: int = Field(ge=1)
    remaining: int = Field(ge=0)
    pack_size: int = Field(ge=1)
    mrp: Decimal128 | None
    unit_cost: Decimal128
    vendor: str
    vendor_id: ObjectId | None = None
    vendor_snapshot: dict | None = None
    vendor_invoice: str
    vendor_invoice_date: str | None = None
    purchase_id: ObjectId | None = None
    version: int = Field(ge=1)


class SupplyStockDocument(Entity):
    organisation_id: ObjectId
    supply_id: ObjectId
    invoice_id: ObjectId
    source_batch_id: ObjectId
    delivery_receipt_id: ObjectId | None = None
    kind: Literal["consumable", "device"]
    name: str
    brand: str
    unit: str
    quantity: int = Field(ge=1)
    remaining: int = Field(ge=0)
    manufacturer_batch: str
    expiry_date: str | None
    mrp: Decimal128 | None
    pack_size: int = Field(ge=1)
    unit_cost: Decimal128
    supplier_name: str
    version: int = Field(ge=1)


class DeliveryReceiptDocument(Entity):
    document_wording: dict[str, str] = Field(default_factory=dict)
    wording_version: int = Field(default=0, ge=0)
    organisation_id: ObjectId
    invoice_id: ObjectId
    number: str
    invoice_number: str
    supplier_name: str
    total: Decimal128
    request_key: str | None = None
    payload_fingerprint: str | None = None
    goods_total: Decimal128 | None = None
    delivery_charge: Decimal128 | None = None
    items: list[dict] = Field(min_length=1)
    version: int = Field(ge=1)


class InvoiceDocument(Entity):
    order_id: ObjectId
    buyer_id: ObjectId
    supplier_id: ObjectId
    order_code: str
    seller: dict
    buyer: dict
    place_of_supply: str
    reverse_charge: Literal[False] = False
    lines: list[dict] = Field(min_length=1)
    net: Decimal128
    tax: Decimal128
    round_off: Decimal128
    delivery_charge: Decimal128
    total: Decimal128
    freight: dict
    issues: list[str] = Field(max_length=0)
    number: str = Field(max_length=16)
    invoice_date: str
    status: Literal["issued"]
    received_at: AwareDatetime | None = None
    received_by: ObjectId | None = None
    request_key: str
    version: int = Field(ge=1)


class SupplierInvoiceDocument(Entity):
    """A supplier-provided invoice file, retained separately from future e-invoices."""

    order_id: ObjectId
    buyer_id: ObjectId
    supplier_id: ObjectId
    order_code: str
    invoice_number: str = Field(min_length=1, max_length=80)
    invoice_date: str
    total: Decimal128
    gst_total: Decimal128 | None = None
    filename: str = Field(min_length=1, max_length=180)
    content_type: Literal["application/pdf", "image/jpeg", "image/png"]
    content_sha256: str = Field(pattern=r"^[a-f0-9]{64}$")
    content: bytes
    status: Literal["uploaded", "verified", "rejected", "partially_received", "received"] = "uploaded"
    received_quantities: dict[str, int] = Field(default_factory=dict)
    receipt_review: dict | None = None
    revision: int = Field(ge=1)
    active: bool = True
    verified_at: AwareDatetime | None = None
    verified_by: ObjectId | None = None
    rejection_reason: str | None = Field(default=None, max_length=500)
    received_at: AwareDatetime | None = None
    received_by: ObjectId | None = None
    version: int = Field(ge=1)
