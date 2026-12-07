from typing import Literal

from bson import ObjectId
from pydantic import BaseModel, ConfigDict, Field

from .documents import Entity


class SetupRow(BaseModel):
    model_config = ConfigDict(arbitrary_types_allowed=True, extra="forbid")
    sheet: str
    row: int = Field(ge=1)
    source_item: str
    category: str
    source_unit: str = Field(default="", max_length=200)
    source_remarks: str = Field(default="", max_length=1000)
    medicine_id: ObjectId
    medicine_version: int = Field(ge=1)
    medicine_name: str
    medicine_category: str
    zone_id: ObjectId | None = None
    template_id: ObjectId | None = None
    batch_id: ObjectId | None = None
    quantity: int | None = Field(default=None, ge=0)
    expiry_date: str | None = None
    cost_status: Literal["NOT_SUPPLIED"] = "NOT_SUPPLIED"


class FABSetupDocument(Entity):
    organisation_id: ObjectId
    number: int = Field(ge=1)
    source_key: str
    source_sha256: str
    preview_digest: str
    mode: Literal["inventory", "medicines"]
    selected_sheets: list[str]
    zone_map: dict
    create_missing: bool
    as_of: str
    handler: dict
    organisation: dict
    counts: dict
    zones: list[dict]
    rows: list[SetupRow] = Field(min_length=1, max_length=1000)
