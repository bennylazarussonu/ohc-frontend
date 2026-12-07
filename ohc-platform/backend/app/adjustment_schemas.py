"""Physical stock counts reference real batches and preserve the declared period."""

from datetime import date
from typing import Literal
from uuid import UUID

from pydantic import Field, model_validator

from .schemas import Input


class AdjustmentLine(Input):
    batch_id: str = Field(pattern=r"^[a-f0-9]{24}$")
    batch_version: int = Field(strict=True, ge=1)
    remaining_units: int = Field(strict=True, ge=0, le=1_000_000_000)
    classification: Literal["Consumed", "Lost"] = "Consumed"


class StockAdjustmentCreate(Input):
    request_key: UUID
    from_date: date
    to_date: date
    items: list[AdjustmentLine] = Field(min_length=1, max_length=1000)

    @model_validator(mode="after")
    def validate_period_and_batches(self):
        if self.from_date > self.to_date:
            raise ValueError("From date cannot be after to date")
        if len({row.batch_id for row in self.items}) != len(self.items):
            raise ValueError("Enter each stock batch only once")
        return self
