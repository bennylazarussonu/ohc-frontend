from datetime import date
from uuid import UUID

from pydantic import Field

from .schemas import Input


class StockVerificationCreate(Input):
    request_key: UUID
    verification_date: date
    batch_version: int = Field(strict=True, ge=1)
    physical_units: int = Field(strict=True, ge=0, le=1_000_000_000)
