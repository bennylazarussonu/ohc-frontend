"""Direct dispensing references actual worker and batch versions, never aggregate stock IDs."""

from datetime import date
from uuid import UUID

from pydantic import Field, field_validator, model_validator

from .schemas import Input


class DispenseItem(Input):
    batch_id: str = Field(pattern=r"^[a-fA-F0-9]{24}$")
    batch_version: int = Field(ge=1, strict=True)
    units: int = Field(ge=1, le=1_000_000_000, strict=True)

    @field_validator("batch_id")
    @classmethod
    def canonical_id(cls, value):
        return value.lower()


class DirectDispense(Input):
    request_key: UUID
    worker_id: str = Field(pattern=r"^[a-fA-F0-9]{24}$")
    worker_version: int = Field(ge=1, strict=True)
    items: list[DispenseItem] = Field(min_length=1, max_length=1000)

    @field_validator("worker_id")
    @classmethod
    def canonical_id(cls, value):
        return value.lower()

    @model_validator(mode="after")
    def unique_batches(self):
        if len({row.batch_id for row in self.items}) != len(self.items):
            raise ValueError("Enter each stock batch only once")
        return self


class DispenseSearch(Input):
    search: str = Field(default="", max_length=250)
    date_from: date | None = None
    date_to: date | None = None
    page: int = Field(default=1, ge=1, le=100000)
    page_size: int = Field(default=10, ge=1, le=100)

    @model_validator(mode="after")
    def dates(self):
        if self.date_from and self.date_to and self.date_from > self.date_to:
            raise ValueError("Start date must be before end date")
        return self
