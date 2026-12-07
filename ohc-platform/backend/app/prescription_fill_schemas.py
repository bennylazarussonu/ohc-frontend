from uuid import UUID

from pydantic import Field, model_validator

from .dispensing_schemas import DispenseSearch
from .schemas import Input


class BatchChoice(Input):
    batch_id: str = Field(pattern=r"^[a-f0-9]{24}$")
    batch_version: int = Field(strict=True, ge=1)


class PrescriptionFillItem(Input):
    prescription_id: str = Field(pattern=r"^[a-f0-9]{24}$")
    units: int = Field(strict=True, ge=1, le=1_000_000_000)
    target_units: int | None = Field(default=None, strict=True, ge=1, le=1_000_000_000)
    batches: list[BatchChoice] = Field(min_length=1, max_length=1000)

    @model_validator(mode="after")
    def unique(self):
        if len({batch.batch_id for batch in self.batches}) != len(self.batches):
            raise ValueError("Choose each batch only once per prescription line")
        return self


class PrescriptionFill(Input):
    request_key: UUID
    opd_version: int = Field(strict=True, ge=1)
    worker_version: int = Field(strict=True, ge=1)
    items: list[PrescriptionFillItem] = Field(min_length=1, max_length=100)

    @model_validator(mode="after")
    def unique(self):
        if len({item.prescription_id for item in self.items}) != len(self.items):
            raise ValueError("Enter each prescription line only once")
        if sum(len(item.batches) for item in self.items) > 1000:
            raise ValueError("A fill supports at most1000 batch references")
        return self


class PrescriptionSearch(DispenseSearch):
    complaint: str = Field(default="", max_length=250)


class PrescriptionTarget(Input):
    request_key: UUID
    opd_version: int = Field(strict=True, ge=1)
    worker_version: int = Field(strict=True, ge=1)
    prescription_id: str = Field(pattern=r"^[a-f0-9]{24}$")
    target_units: int = Field(strict=True, ge=1, le=1_000_000_000)
