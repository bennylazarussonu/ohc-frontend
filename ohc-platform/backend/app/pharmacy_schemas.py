from datetime import date, datetime
from decimal import ROUND_HALF_UP, Decimal
from math import ceil
from typing import Literal
from uuid import UUID

from bson import ObjectId
from bson.decimal128 import Decimal128
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from .documents import Entity
from .schemas import Input


class PartnershipInput(Input):
    buyer_id: str = Field(pattern=r"^[a-f0-9]{24}$")
    supplier_id: str = Field(pattern=r"^[a-f0-9]{24}$")
    active: bool = True


class IndentItem(Input):
    medicine_id: str | None = Field(default=None, pattern=r"^[a-f0-9]{24}$")
    supply_id: str | None = Field(default=None, pattern=r"^[a-f0-9]{24}$")
    kind: Literal["medicine", "consumable", "device"] = "medicine"
    quantity: int = Field(strict=True, ge=1, le=1000000)
    unit: str = Field(min_length=1, max_length=30)
    brand: str = Field(default="", max_length=200)

    @field_validator("unit", "brand")
    @classmethod
    def trim(cls, value):
        return value.strip()

    @model_validator(mode="after")
    def catalogue_identity(self):
        if self.kind == "medicine":
            if not self.medicine_id or self.supply_id:
                raise ValueError("Choose a medicine from the medicine catalogue")
        elif not self.supply_id or self.medicine_id:
            raise ValueError("Choose a device or consumable from the supply catalogue")
        return self


class IndentInput(Input):
    request_key: UUID
    supplier_ids: list[str] = Field(default_factory=list, max_length=10)
    items: list[IndentItem] = Field(min_length=1, max_length=100)
    notes: str = Field(default="", max_length=1000)
    send: bool = True

    @field_validator("supplier_ids")
    @classmethod
    def canonical_suppliers(cls, values):
        import re

        if any(not re.fullmatch(r"[a-fA-F0-9]{24}", value) for value in values):
            raise ValueError("Choose approved pharmacy identifiers")
        return [value.lower() for value in values]

    @model_validator(mode="after")
    def unique(self):
        if self.send and not self.supplier_ids:
            raise ValueError("Choose at least one approved pharmacy before sending")
        if len(set(self.supplier_ids)) != len(self.supplier_ids):
            raise ValueError("Select each pharmacy once")
        keys = [
            (item.kind, item.medicine_id or item.supply_id, item.brand.casefold(), item.unit.casefold())
            for item in self.items
        ]
        if len(set(keys)) != len(keys):
            raise ValueError("Combine duplicate medicine lines before sending")
        if any(not item.unit for item in self.items):
            raise ValueError("Enter the quantity unit for every medicine")
        return self


class VersionInput(Input):
    version: int = Field(strict=True, ge=1)


class DraftInput(IndentInput):
    version: int = Field(strict=True, ge=1)


class QuoteLine(Input):
    item_id: str = Field(pattern=r"^[a-f0-9]{24}$")
    brand: str = Field(default="", max_length=200)
    pack_size: int = Field(default=1, strict=True, ge=1, le=100000)
    package_quantity: int | None = Field(default=None, strict=True, ge=0, le=1000000)
    pack_type: str = Field(default="pack", min_length=1, max_length=40)
    measure_value: Decimal | None = Field(default=None, gt=0, le=1000000, max_digits=12, decimal_places=3)
    measure_unit: str = Field(default="", max_length=20)
    not_applicable: bool = False
    quantity: int = Field(strict=True, ge=0, le=1000000)
    unit_price: Decimal = Field(ge=0, le=1000000000, max_digits=14, decimal_places=4)
    discount_percent: Decimal = Field(default=Decimal("0"), ge=0, le=100, max_digits=5, decimal_places=2)
    discount_value: Decimal | None = Field(default=None, ge=0, le=1000000000, max_digits=14, decimal_places=2)
    tax_percent: Decimal = Field(default=Decimal("0"), ge=0, le=100, max_digits=5, decimal_places=2)

    @model_validator(mode="after")
    def unavailable_line_has_no_price(self):
        package_quantity_supplied = self.package_quantity is not None
        if not package_quantity_supplied:
            self.package_quantity = ceil(self.quantity / self.pack_size) if self.quantity else 0
        self.pack_type = self.pack_type.strip()
        self.measure_unit = self.measure_unit.strip().lower()
        if self.not_applicable:
            self.quantity = 0
            self.package_quantity = 0
            self.unit_price = Decimal("0")
            self.discount_percent = Decimal("0")
            self.discount_value = Decimal("0")
            self.tax_percent = Decimal("0")
        else:
            if package_quantity_supplied and self.package_quantity * self.pack_size != self.quantity:
                raise ValueError("Package quantity multiplied by package contents must equal the quoted quantity")
            base = self.unit_price * self.quantity
            expected = (base * self.discount_percent / Decimal("100")).quantize(Decimal(".01"), rounding=ROUND_HALF_UP)
            if self.discount_value is None:
                self.discount_value = expected
            elif abs(self.discount_value - expected) > Decimal(".01"):
                raise ValueError("Discount amount must match the discount percentage for this line")
        return self

    @field_validator("brand", "pack_type", "measure_unit", mode="before")
    @classmethod
    def trim_brand(cls, value):
        return value.strip() if isinstance(value, str) else value


class QuoteInput(Input):
    version: int = Field(strict=True, ge=0)
    request_revision: int = Field(default=1, strict=True, ge=1)
    valid_until: date
    delivery_days: int = Field(strict=True, ge=0, le=365)
    delivery_charge: Decimal = Field(
        default=Decimal("0"), ge=0, le=1000000000, max_digits=12, decimal_places=2
    )
    minimum_goods_value: Decimal = Field(
        default=Decimal("0"), ge=0, le=1000000000, max_digits=12, decimal_places=2
    )
    cover_letter: str = Field(default="", max_length=2000)
    lines: list[QuoteLine] = Field(min_length=1, max_length=100)

    @field_validator("cover_letter")
    @classmethod
    def trim_cover_letter(cls, value):
        return value.strip()

    @model_validator(mode="after")
    def unique(self):
        if len({line.item_id for line in self.lines}) != len(self.lines):
            raise ValueError("Quote each requested medicine once")
        return self


class Allocation(Input):
    item_id: str = Field(pattern=r"^[a-f0-9]{24}$")
    supplier_id: str = Field(pattern=r"^[a-f0-9]{24}$")
    quote_version: int = Field(strict=True, ge=1)
    quantity: int = Field(strict=True, ge=1, le=1000000)


class AllocationInput(VersionInput):
    allocations: list[Allocation] = Field(min_length=1, max_length=1000)

    @model_validator(mode="after")
    def unique(self):
        keys = [(row.item_id, row.supplier_id) for row in self.allocations]
        if len(set(keys)) != len(keys):
            raise ValueError("Combine quantities allocated to the same pharmacy and medicine")
        return self


class RecommendationInput(AllocationInput):
    request_key: UUID
    reason: str = Field(default="", max_length=2000)


class IOCDecisionInput(VersionInput):
    decision: Literal["approve", "return"]
    reason: str = Field(default="", max_length=2000)

    @model_validator(mode="after")
    def return_reason(self):
        self.reason = self.reason.strip()
        if self.decision == "return" and not self.reason:
            raise ValueError("Explain what the Doctor should change before resubmitting")
        return self


class IOCDocument(Entity):
    indent_id: ObjectId
    buyer_id: ObjectId
    code: str
    request_key: str
    request_revision: int
    basis_version: int
    allocation_fingerprint: str
    allocations: list[Allocation]
    reason: str
    comparison: list[dict]
    comparison_totals: list[dict] = Field(default_factory=list)
    preview: dict
    status: Literal["pending", "approved", "returned"] = "pending"
    version: int = 1
    decided_at: datetime | None = None
    decided_by: ObjectId | None = None
    decision_reason: str = ""


class PartnershipDocument(Entity):
    buyer_id: ObjectId
    supplier_id: ObjectId
    active: bool
    version: int = Field(ge=1)


class StoredIndentLine(IndentItem):
    id: str = Field(pattern=r"^[a-f0-9]{24}$")
    name: str = Field(min_length=1, max_length=300)


class SupplierSnapshot(Input):
    id: str = Field(pattern=r"^[a-f0-9]{24}$")
    name: str = Field(min_length=1, max_length=120)


class IndentDocument(Entity):
    buyer_id: ObjectId
    buyer_name: str
    code: str
    suppliers: list[SupplierSnapshot]
    items: list[StoredIndentLine]
    notes: str
    status: Literal["draft", "sent", "ordered", "cancelled"]
    request_key: str
    fingerprint: str
    version: int = Field(ge=1)
    quoted_supplier_ids: list[str] = Field(default_factory=list)
    allocation_fingerprint: str | None = None
    request_revision: int = Field(default=1, ge=1)
    sent_at: datetime | None = None
    sent_by: ObjectId | None = None


class IndentRevisionDocument(IndentDocument):
    indent_id: ObjectId


class StoredQuoteLine(BaseModel):
    model_config = ConfigDict(arbitrary_types_allowed=True, extra="forbid")
    item_id: str
    brand: str = ""
    pack_size: int = Field(default=1, ge=1)
    package_quantity: int = Field(default=1, ge=0)
    pack_type: str = "pack"
    measure_value: Decimal128 | None = None
    measure_unit: str = ""
    not_applicable: bool = False
    quantity: int = Field(ge=0)
    unit_price: Decimal128
    discount_percent: Decimal128 = Field(default_factory=lambda: Decimal128("0"))
    discount_value: Decimal128 = Field(default_factory=lambda: Decimal128("0"))
    tax_percent: Decimal128


class QuoteDocument(Entity):
    document_wording: dict[str, str] = Field(default_factory=dict)
    wording_version: int = Field(default=0, ge=0)
    indent_id: ObjectId
    buyer_id: ObjectId
    supplier_id: ObjectId
    supplier_name: str
    lines: list[StoredQuoteLine]
    valid_until: str
    delivery_days: int = Field(ge=0, le=365)
    delivery_charge: Decimal128
    minimum_goods_value: Decimal128
    cover_letter: str = ""
    request_revision: int = Field(default=1, ge=1)
    version: int = Field(ge=1)


class QuoteRevisionDocument(QuoteDocument):
    quote_id: ObjectId


class StoredOrderLine(StoredIndentLine):
    model_config = ConfigDict(arbitrary_types_allowed=True, extra="forbid")
    unit_price: Decimal128
    pack_size: int = Field(default=1, ge=1)
    package_quantity: int = Field(default=1, ge=0)
    pack_type: str = "pack"
    measure_value: Decimal128 | None = None
    measure_unit: str = ""
    discount_percent: Decimal128 = Field(default_factory=lambda: Decimal128("0"))
    discount_value: Decimal128 = Field(default_factory=lambda: Decimal128("0"))
    tax_percent: Decimal128
    net: Decimal128
    tax: Decimal128


class OrderDocument(Entity):
    document_wording: dict[str, str] = Field(default_factory=dict)
    wording_version: int = Field(default=0, ge=0)
    indent_id: ObjectId
    buyer_id: ObjectId
    supplier_id: ObjectId
    buyer_name: str
    supplier_name: str
    code: str
    quote_version: int = Field(ge=1)
    lines: list[StoredOrderLine]
    net: Decimal128
    tax: Decimal128
    delivery_charge: Decimal128
    total: Decimal128
    delivery_days: int = Field(ge=0, le=365)
    version: int = Field(ge=1)


class SupplierReceiptLine(Input):
    """Traceability captured by OHC when verified goods enter its dispensary."""

    item_id: str = Field(pattern=r"^[a-f0-9]{24}$")
    review_line_id: str | None = Field(default=None, pattern=r"^[a-f0-9]{24}$")
    quantity: int = Field(strict=True, ge=1, le=1_000_000)
    manufacturer_batch: str = Field(default="", max_length=80)
    expiry_date: date | None = None
    mrp: Decimal | None = Field(default=None, gt=0, le=Decimal("1000000000"), max_digits=12, decimal_places=2)
    pack_size: int = Field(default=1, strict=True, ge=1, le=100000)

    @field_validator("manufacturer_batch", mode="before")
    @classmethod
    def trim_batch(cls, value):
        return value.strip() if isinstance(value, str) else value


class SupplierReceiptInput(Input):
    request_key: UUID
    version: int | None = Field(default=None, ge=1)
    items: list[SupplierReceiptLine] = Field(min_length=1, max_length=100)

    @model_validator(mode="after")
    def no_duplicate_items(self):
        keys = [(line.item_id, line.manufacturer_batch.casefold(), line.expiry_date) for line in self.items]
        if len(set(keys)) != len(keys):
            raise ValueError("Combine duplicate item and batch rows before receiving")
        return self
