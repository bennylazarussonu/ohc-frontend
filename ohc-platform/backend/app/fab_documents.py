from typing import Literal

from bson import ObjectId
from bson.decimal128 import Decimal128
from pydantic import AwareDatetime, Field

from .documents import Entity


class ZoneDocument(Entity):
    organisation_id: ObjectId
    number: int = Field(ge=1)
    version: int = Field(default=1, ge=1)
    zone_name: str
    name_key: str
    location: str = ""
    holder_name: str = ""
    holder_phone: str = ""
    asset_reference: str = ""
    # Missing on legacy records: read as the historical first aid box type.
    destination_type: Literal["first_aid_box", "ambulance", "other"] = "first_aid_box"
    custodian_id: ObjectId | None = None
    custodian: dict | None = None
    archived_at: AwareDatetime | None = None
    archived_by: ObjectId | None = None
    archive_reason: str = ""
    deleted_at: AwareDatetime | None = None
    deleted_by: ObjectId | None = None


class TemplateDocument(Entity):
    organisation_id: ObjectId
    zone_id: ObjectId
    medicine_id: ObjectId
    medicine_name: str
    identity_key: str
    required_quantity: int = Field(ge=1)
    archived_at: AwareDatetime | None = None


class ZoneBatchDocument(Entity):
    organisation_id: ObjectId
    zone_id: ObjectId
    template_id: ObjectId
    medicine_id: ObjectId
    number: int = Field(ge=1)
    version: int = Field(default=1, ge=1)
    source_type: Literal["OPENING", "CENTRAL_STOCK"]
    source_id: ObjectId | None = None
    item_name: str
    brand: str
    quantity: int = Field(ge=0)
    received_quantity: int = Field(ge=1)
    returnable_quantity: int = Field(default=0, ge=0)
    expiry_date: str | None = None
    per_unit_cost: Decimal128
    is_expired: bool = False


class VisitDocument(Entity):
    organisation_id: ObjectId
    zone_id: ObjectId
    number: int = Field(ge=1)
    status: Literal["OPEN", "CLOSED"] = "OPEN"
    zone: dict
    started_by: dict
    closed_by: dict | None = None
    closed_at: AwareDatetime | None = None


class OperationDocument(Entity):
    organisation_id: ObjectId
    zone_id: ObjectId | None = None
    kind: str
    subject_id: ObjectId | None = None
    request_key: str
    payload_fingerprint: str
    handler: dict
    result: dict


class FABEventDocument(Entity):
    organisation_id: ObjectId
    zone_id: ObjectId
    template_id: ObjectId
    medicine_id: ObjectId
    operation_id: ObjectId
    visit_id: ObjectId | None = None
    batch_id: ObjectId
    source_id: ObjectId | None = None
    kind: str
    effective_date: str
    previous_quantity: int = Field(ge=0)
    quantity: int
    final_quantity: int = Field(ge=0)
    stock: dict
    zone: dict
    handler: dict
    reason: str
