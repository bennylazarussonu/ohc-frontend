"""Inputs and immutable records for OHC supplies, separate from clinical prescriptions."""

from typing import Literal
from uuid import UUID

from bson import ObjectId
from bson.decimal128 import Decimal128
from pydantic import Field, field_validator, model_validator

from .dispense_return_schemas import ReturnItem
from .documents import Entity
from .schemas import Input


class SupplyIssue(Input):
    request_key: UUID
    supply_id: str = Field(pattern=r"^[a-f0-9]{24}$")
    units: int = Field(strict=True, ge=1, le=1000000)
    destination: str = Field(default="", max_length=200)
    preview_token: str | None = Field(default=None, pattern=r"^[a-f0-9]{64}$")

    @field_validator("destination")
    @classmethod
    def trim(cls, value):
        return value.strip()


class SupplyReturn(Input):
    request_key: UUID
    reason: str = Field(min_length=1, max_length=500)
    stock_checked: bool = Field(strict=True)
    items: list[ReturnItem] = Field(min_length=1, max_length=1000)

    @field_validator("reason")
    @classmethod
    def required_reason(cls, value):
        if not value.strip():
            raise ValueError("Enter the reason for this return")
        return value.strip()

    @model_validator(mode="after")
    def checked(self):
        if not self.stock_checked:
            raise ValueError("Check the returned items and confirm they are suitable for usable stock")
        if len({x.allocation_index for x in self.items}) != len(self.items):
            raise ValueError("Enter each original batch once")
        return self


class SupplyIssueDocument(Entity):
    organisation_id: ObjectId
    supply_id: ObjectId
    kind: Literal["consumable", "device"]
    number: int = Field(ge=1)
    request_key: str
    fingerprint: str
    item_name: str
    unit: str
    units: int = Field(ge=1)
    destination: str
    handler: dict
    items: list[dict]
    total_cost: Decimal128
    issue_date: str


class SupplyReturnDocument(Entity):
    organisation_id: ObjectId
    issue_id: ObjectId
    supply_id: ObjectId
    number: int = Field(ge=1)
    request_key: str
    fingerprint: str
    reason: str
    handler: dict
    items: list[dict]
    total_cost: Decimal128
    return_date: str
    stock_checked: Literal[True] = True


class SupplyMovementDocument(Entity):
    organisation_id: ObjectId
    supply_id: ObjectId
    batch_id: ObjectId
    issue_id: ObjectId
    reference_id: ObjectId
    kind: Literal["SUPPLY_ISSUE", "SUPPLY_RETURN"]
    quantity: int
    amount: Decimal128
    balance_after: int = Field(ge=0)
    effective_date: str
