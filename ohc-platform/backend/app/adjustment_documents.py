from typing import Literal

from bson import ObjectId
from bson.decimal128 import Decimal128
from pydantic import BaseModel, ConfigDict, Field

from .documents import Entity


class AdjustmentLine(BaseModel):
    model_config = ConfigDict(arbitrary_types_allowed=True, extra="forbid")
    batch_id: ObjectId
    medicine_id: ObjectId
    batch_version: int = Field(ge=1)
    classification: Literal["Consumed", "Lost"]
    previous_units: int = Field(ge=0)
    remaining_units: int = Field(ge=0)
    reduction: int = Field(ge=0)
    stock: dict
    per_unit_cost: Decimal128


class StockAdjustmentDocument(Entity):
    organisation_id: ObjectId
    number: int = Field(ge=1)
    request_key: str
    payload_fingerprint: str
    from_date: str
    to_date: str
    policy: Literal["PERIOD_END"] = "PERIOD_END"
    handler: dict
    dispense_id: ObjectId | None = None
    items: list[AdjustmentLine] = Field(min_length=1, max_length=1000)
