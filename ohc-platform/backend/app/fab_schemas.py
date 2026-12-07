from datetime import date
from decimal import Decimal
from typing import Annotated, Literal
from uuid import UUID

from pydantic import Field, StringConstraints, field_validator, model_validator

from .schemas import Input

Reason = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=1000)]


class Operation(Input):
    request_key: UUID


class ZoneCreate(Operation):
    zone_name: str = Field(min_length=1, max_length=200)
    location: str = Field(default="", max_length=300)
    holder_name: str = Field(default="", max_length=200)
    holder_phone: str = Field(default="", max_length=30, pattern=r"^[0-9+() .-]*$")
    asset_reference: str = Field(default="", max_length=100)

    @field_validator("zone_name", "location")
    @classmethod
    def trim(cls, value, info):
        value = value.strip()
        if info.field_name == "zone_name" and not value:
            raise ValueError("Enter a zone name")
        return value


class ZoneOperation(Operation):
    zone_version: int = Field(strict=True, ge=1)


class ZoneDetails(ZoneCreate, ZoneOperation):
    pass


class TemplateCreate(ZoneOperation):
    medicine_id: str = Field(pattern=r"^[a-f0-9]{24}$")
    medicine_version: int = Field(strict=True, ge=1)
    required_quantity: int = Field(strict=True, ge=1, le=1_000_000_000)
    opening_quantity: int = Field(default=0, strict=True, ge=0, le=1_000_000_000)
    brand: str = Field(default="", max_length=200)
    expiry_date: date | None = None
    per_unit_cost: Decimal = Field(
        default=Decimal("0"), ge=0, le=Decimal("1000000000"), max_digits=14, decimal_places=4
    )


class VisitOperation(ZoneOperation):
    visit_id: str = Field(pattern=r"^[a-f0-9]{24}$")


class InventoryLine(Input):
    template_id: str = Field(pattern=r"^[a-f0-9]{24}$")
    physical_quantity: int | None = Field(default=None, strict=True, ge=0, le=1_000_000_000)
    allocation_quantity: int = Field(default=0, strict=True, ge=0, le=1_000_000_000)


class InventoryChange(VisitOperation):
    items: list[InventoryLine] = Field(min_length=1, max_length=1000)
    reason: Reason = "Inventory consumption"

    @model_validator(mode="after")
    def unique(self):
        if len({row.template_id for row in self.items}) != len(self.items):
            raise ValueError("Enter each template medicine once")
        return self


class ZoneDelete(ZoneOperation):
    return_to_stock: bool = Field(strict=True)


class TemplateUpdate(ZoneOperation):
    required_quantity: int = Field(strict=True, ge=1, le=1_000_000_000)


class DirectAllocation(VisitOperation):
    template_id: str = Field(pattern=r"^[a-f0-9]{24}$")
    batch_id: str = Field(pattern=r"^[a-f0-9]{24}$")
    batch_version: int = Field(strict=True, ge=1)
    quantity: int = Field(strict=True, ge=1, le=1_000_000_000)


class Consumption(VisitOperation):
    template_id: str = Field(pattern=r"^[a-f0-9]{24}$")
    quantity: int = Field(strict=True, ge=1, le=1_000_000_000)
    reason: Reason


class BatchAdjustment(VisitOperation):
    batch_version: int = Field(strict=True, ge=1)
    new_quantity: int = Field(strict=True, ge=0, le=1_000_000_000)
    reason: Reason


class FABHistory(Input):
    kind: Literal["all", "allocations", "consumption", "adjustments", "visits"] = "all"
    visit_id: str | None = Field(default=None, pattern=r"^[a-f0-9]{24}$")
    date_from: date | None = None
    date_to: date | None = None
    page: int = Field(default=1, strict=True, ge=1, le=100000)
    page_size: int = Field(default=20, strict=True, ge=1, le=100)

    @model_validator(mode="after")
    def dates(self):
        if self.date_from and self.date_to and self.date_from > self.date_to:
            raise ValueError("From date cannot be after to date")
        return self
