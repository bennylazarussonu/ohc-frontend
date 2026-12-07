from uuid import UUID

from pydantic import Field, field_validator, model_validator

from .schemas import Input


class ReturnItem(Input):
    allocation_index: int = Field(strict=True, ge=0, le=999)
    batch_version: int = Field(strict=True, ge=1)
    units: int = Field(strict=True, ge=1, le=1_000_000_000)


class PrescriptionReturn(Input):
    request_key: UUID
    reason: str = Field(min_length=1, max_length=500)
    stock_checked: bool = Field(strict=True)
    items: list[ReturnItem] = Field(min_length=1, max_length=1000)

    @field_validator("reason")
    @classmethod
    def reason_required(cls, value):
        if not value.strip():
            raise ValueError("Enter a reason for the return")
        return value.strip()

    @model_validator(mode="after")
    def checked_and_unique(self):
        if not self.stock_checked:
            raise ValueError("Confirm the returned medicines are suitable for usable stock")
        if len({item.allocation_index for item in self.items}) != len(self.items):
            raise ValueError("Enter each dispensing allocation only once")
        return self
