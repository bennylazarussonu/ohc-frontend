"""Receipt inputs use decimal money; grouped inventory rows never serve as batch IDs."""

from datetime import date
from decimal import Decimal
from typing import Literal
from uuid import UUID

from pydantic import Field, field_validator, model_validator

from .schemas import Input
from .worker_schemas import clinical_today


class ReceiptItem(Input):
    medicine_id: str = Field(min_length=24, max_length=24)
    medicine_version: int = Field(ge=1)
    brand: str = Field(default="", max_length=200)
    units: int = Field(ge=1, le=1_000_000_000)
    gst_rate: Decimal = Field(ge=0, le=100, max_digits=5, decimal_places=2)
    unit_cost: Decimal = Field(ge=0, le=Decimal("1000000000"), max_digits=14, decimal_places=4)
    expiry_date: date | None = None

    @field_validator("brand")
    @classmethod
    def trim(cls, value):
        return value.strip()


class ReceiptCreate(Input):
    request_key: UUID
    procured_from: str = Field(min_length=1, max_length=200)
    procurement_date: date
    items: list[ReceiptItem] = Field(min_length=1, max_length=1000)
    receipt_type: Literal["opening_stock"] | None = None
    opening_reason: str = Field(default="", max_length=1000)

    @field_validator("procured_from")
    @classmethod
    def supplier(cls, value):
        if not value.strip():
            raise ValueError("Enter supplier")
        return value.strip()

    @model_validator(mode="after")
    def dates(self):
        if self.procurement_date > clinical_today():
            raise ValueError("Procurement date cannot be in the future")
        if any(row.expiry_date and row.expiry_date < self.procurement_date for row in self.items):
            raise ValueError("Expiry cannot be before the procurement date")
        return self


class WorksheetItem(Input):
    medicine_id: str = Field(min_length=24, max_length=24)
    medicine_version: int = Field(ge=1)
    brand: str = Field(default="", max_length=200)
    units: str = Field(default="", max_length=30)
    gst_rate: str = Field(default="", max_length=30)
    unit_cost: str = Field(default="", max_length=30)
    expiry_date: str = Field(default="", max_length=30)


class WorksheetExport(Input):
    items: list[WorksheetItem] = Field(min_length=1, max_length=1000)
