"""Versioned persistence contracts. ObjectIds remain BSON values until the HTTP boundary."""

from contextvars import ContextVar
from typing import Literal

from bson import ObjectId
from bson.decimal128 import Decimal128
from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, model_validator

from .request_metadata import AgentInfo, ClientEnvironment
from .schemas import Module, NotificationCategory, NotificationPriority, Role
from .worker_schemas import BloodGroup

request_context: ContextVar[dict] = ContextVar("ohc_request_context", default={})


class Document(BaseModel):
    model_config = ConfigDict(arbitrary_types_allowed=True, populate_by_name=True, extra="forbid")
    id: ObjectId = Field(default_factory=ObjectId, alias="_id")
    schema_version: Literal[1] = 1


class Entity(Document):
    created_at: AwareDatetime
    updated_at: AwareDatetime
    created_by: ObjectId | None = None
    updated_by: ObjectId | None = None


class UserDocument(Entity):
    username: str
    name: str
    password_hash: str
    kind: Literal["platform", "organisation"]
    active: bool = True
    must_change_password: bool = False
    auth_version: int = 0
    last_login_at: AwareDatetime | None = None


class OrganisationDocument(Entity):
    branding_version: int = Field(default=0, ge=0)
    name: str
    slug: str
    modules: list[Module]
    pharmacy_mode: Literal["internal", "commercial"] | None = None
    active: bool = True
    lock_version: int = 0


class MembershipDocument(Entity):
    user_id: ObjectId
    organisation_id: ObjectId
    role: Role
    procurement_enabled: bool = False
    procurement_approver: bool = False
    active: bool = True
    access_profile: str | None = None
    access_overrides: dict[str, bool] = Field(default_factory=dict)
    access_version: int = Field(default=1, ge=1)
    access_legacy: dict | None = None


class NotificationDocument(Entity):
    organisation_id: ObjectId
    title: str
    message: str
    category: NotificationCategory = "general"
    priority: NotificationPriority = "normal"
    publisher_name: str | None = Field(default=None, min_length=1, max_length=120)
    status: Literal["active", "inactive"] = "active"
    published_at: AwareDatetime
    expires_at: AwareDatetime
    unpublished_at: AwareDatetime | None = None


class DoctorDocument(Entity):
    organisation_id: ObjectId
    user_id: ObjectId
    version: int = Field(default=1, ge=1)
    number: int = Field(ge=1)
    name: str
    qualification: str
    designation: str
    regn_no: str
    registration_key: str


class WorkerDocument(Entity):
    identity_review: dict | None = None
    organisation_id: ObjectId
    number: int = Field(ge=1)
    version: int = Field(default=1, ge=1)
    name: str
    employee_id: str = ""
    fathers_name: str = ""
    aadhar_no: str = ""
    dob: str | None = None
    gender: Literal["MALE", "FEMALE", "OTHER"] | None = None
    phone_no: str = ""
    designation: str = ""
    contractor_name: str = ""
    date_of_joining: str | None = None
    residence: str = ""
    identification_marks: list[str] = Field(default_factory=list)
    identification_body_marks: list[dict] = Field(default_factory=list)
    weight: float | None = None
    blood: BloodGroup | None = None
    last_id_renewal_date: str | None = None
    id_valid_until: str | None = None
    preemployment_id: ObjectId | None = None
    last_id_renewal_id: ObjectId | None = None
    id_status: Literal["Active", "Expired", "Not recorded"] = "Not recorded"
    creation_source: Literal["direct", "opd", "id_renewal", "fcacc", "preemployment", "bulk_import"] = "direct"
    deleted_at: AwareDatetime | None = None
    deleted_by: ObjectId | None = None


class PreEmploymentDocument(Entity):
    document_wording: dict[str, str] = Field(default_factory=dict)
    wording_version: int = Field(default=0, ge=0)
    organisation_id: ObjectId
    number: int = Field(ge=1)
    version: int = Field(default=1, ge=1)
    candidate: dict
    date_of_examination: str
    status: Literal["On-Going", "Declared Fit", "Declared Unfit", "Cancelled"] = "On-Going"
    vitals_status: Literal["Done", "Not Done"] = "Not Done"
    vision_status: Literal["Done", "Not Done"] = "Not Done"
    blood_status: Literal["Done", "Not Done"] = "Not Done"
    vitals: dict | None = None
    vision: dict | None = None
    findings: dict | None = None
    examiner: dict | None = None
    fitness: Literal["Fit", "Unfit"] | None = None
    finalized_at: str | None = None
    worker_id: str | None = None
    source_worker_id: str | None = None
    blood: dict | None = None
    data_context: Literal["clinical", "classroom"] = "clinical"


class RenewalDocument(Entity):
    document_wording: dict[str, str] = Field(default_factory=dict)
    wording_version: int = Field(default=0, ge=0)
    organisation_id: ObjectId
    number: int = Field(ge=1)
    version: int = Field(default=1, ge=1)
    worker_id: ObjectId
    worker: dict
    request_key: str
    payload_fingerprint: str
    date_of_renewal: str
    valid_until: str
    previous_renewal_date: str | None = None
    previous_renewal_source: Literal["system", "user_recorded", "not_recorded"]
    previous_id_valid_until: str | None = None
    examiner: dict | None = None
    certification: dict | None = None
    findings: dict
    handler: dict
    data_context: Literal["clinical", "classroom"] = "clinical"


class FCACCDocument(Entity):
    document_wording: dict[str, str] = Field(default_factory=dict)
    wording_version: int = Field(default=0, ge=0)
    organisation_id: ObjectId
    number: int = Field(ge=1)
    version: int = Field(default=1, ge=1)
    worker_id: ObjectId
    worker: dict
    request_key: str
    payload_fingerprint: str
    date_of_medical_examination: str
    date_of_issuance: str
    competency_assessment_by: str
    clearance_statement: str = ""
    findings: dict
    handler: dict
    data_context: Literal["clinical", "classroom"] = "clinical"


class MalariaDocument(Entity):
    document_wording: dict[str, str] = Field(default_factory=dict)
    wording_version: int = Field(default=0, ge=0)
    organisation_id: ObjectId
    number: int = Field(ge=1)
    worker_id: ObjectId
    worker: dict
    request_key: str
    payload_fingerprint: str
    date_of_test: str
    tested_by: Literal["BMC", "Diagnostic Lab"]
    preemployment_date: str | None = None
    handler: dict


class OPDDocument(Entity):
    document_wording: dict[str, str] = Field(default_factory=dict)
    wording_version: int = Field(default=0, ge=0)
    organisation_id: ObjectId
    number: int = Field(ge=1)
    version: int = Field(default=1, ge=1)
    worker_id: ObjectId
    worker: dict
    treating_doctor_id: ObjectId | None = None
    treating_doctor: dict
    request_key: str
    payload_fingerprint: str
    encounter_date: str
    status: Literal["For Consultation", "Finished"]
    clinical: dict
    prescriptions: list[dict] = Field(default_factory=list)
    fulfilments: dict = Field(default_factory=dict)
    dispensing_status: Literal["PENDING", "PARTIAL", "COMPLETE", "NONE", "NOT_READY"] = "PENDING"
    handler: dict
    data_context: Literal["clinical", "classroom"] = "clinical"


class DispenseLine(BaseModel):
    model_config = ConfigDict(arbitrary_types_allowed=True, extra="forbid")
    batch_id: ObjectId
    batch_number: int = Field(ge=1)
    medicine_id: ObjectId
    item_name: str
    brand: str
    vendor: str
    expiry_date: str | None
    units: int = Field(ge=1)
    per_unit_cost: Decimal128
    amount: Decimal128
    prescription_id: str | None = None
    prescription: dict | None = None
    target_units: int | None = None


class AdjustmentPeriod(BaseModel):
    model_config = ConfigDict(extra="forbid")
    from_date: str = Field(pattern=r"^\d{4}-\d{2}-\d{2}$")
    to_date: str = Field(pattern=r"^\d{4}-\d{2}-\d{2}$")
    policy: Literal["PERIOD_END"]


class DispenseDocument(Entity):
    organisation_id: ObjectId
    number: int = Field(ge=1)
    request_key: str
    payload_fingerprint: str
    kind: Literal["REGULAR", "OPD_PRESCRIPTION", "ADJUSTMENT"] = "REGULAR"
    worker_id: ObjectId | None = None
    worker: dict | None = None
    opd_id: ObjectId | None = None
    adjustment_id: ObjectId | None = None
    adjustment_period: AdjustmentPeriod | None = None
    handler: dict
    dispensing_date: str
    currency: Literal["INR"] = "INR"
    total_cost: Decimal128
    items: list[DispenseLine] = Field(min_length=1)

    @model_validator(mode="after")
    def recipient_kind(self):
        if self.kind == "ADJUSTMENT":
            if self.worker_id or self.worker is not None or self.opd_id:
                raise ValueError("A stock adjustment cannot have a patient or OPD recipient")
            if not self.adjustment_id or not self.adjustment_period:
                raise ValueError("A stock adjustment requires its recorded adjustment and period")
        elif self.worker_id is None or not self.worker:
            raise ValueError("Patient dispensing requires a real worker recipient")
        elif self.adjustment_id or self.adjustment_period:
            raise ValueError("Patient dispensing cannot be a stock adjustment")
        return self


class DispenseReturnDocument(Entity):
    organisation_id: ObjectId
    dispense_id: ObjectId
    opd_id: ObjectId
    number: int = Field(ge=1)
    request_key: str
    payload_fingerprint: str
    reason: str
    stock_checked: Literal[True]
    handler: dict
    return_date: str
    currency: Literal["INR"] = "INR"
    total_cost: Decimal128
    items: list[dict] = Field(min_length=1)


class ProcurementDocument(Entity):
    organisation_id: ObjectId
    source_invoice_id: ObjectId | None = None
    delivery_receipt_id: ObjectId | None = None
    number: int = Field(ge=1)
    request_key: str
    payload_fingerprint: str
    procured_from: str
    procurement_date: str
    currency: Literal["INR"] = "INR"
    total_cost: Decimal128
    items: list[dict]
    receipt_type: Literal["opening_stock"] | None = None
    opening_reason: str = ""


class StockBatchDocument(Entity):
    organisation_id: ObjectId
    number: int = Field(ge=1)
    version: int = Field(default=1, ge=1)
    procurement_id: ObjectId
    medicine_id: ObjectId
    item_name: str
    brand: str
    units: int = Field(ge=0)
    received_units: int = Field(ge=1)
    per_unit_cost: Decimal128
    procurement_date: str
    expiry_date: str | None
    vendor: str
    is_expired: bool = False
    manufacturer_batch: str | None = None
    mrp: Decimal128 | None = None
    pack_size: int | None = Field(default=None, ge=1)


class StockMovementDocument(Entity):
    organisation_id: ObjectId
    batch_id: ObjectId
    medicine_id: ObjectId
    reference_id: ObjectId
    kind: str
    quantity: int
    per_unit_cost: Decimal128
    amount: Decimal128
    effective_date: str
    location_kind: Literal["central", "zone"] = "central"
    zone_id: ObjectId | None = None


class BUItemDocument(Entity):
    organisation_id: ObjectId
    number: int = Field(ge=1)
    version: int = Field(default=1, ge=1)
    item_name: str
    item_key: str
    medicine_id: ObjectId | None = None
    category: str = ""
    sub_category: str = ""
    brands: list[str] = Field(default_factory=list)


class MedicineDocument(Entity):
    """A tenant-owned catalogue definition; stock is intentionally kept in future batch records."""

    organisation_id: ObjectId
    number: int = Field(ge=1)
    version: int = Field(default=1, ge=1)
    name_key: str
    drug_name_and_dose: str
    dose_unit: str = ""
    category: str = ""
    sub_category: str = ""
    brands: list[str] = Field(default_factory=list)
    route_of_administration: str = ""
    frequency: str = ""
    frequency_description: str = ""
    archived_at: AwareDatetime | None = None
    archived_by: ObjectId | None = None


class SessionDocument(Document):
    token_hash: str
    user_id: ObjectId
    organisation_id: ObjectId | None
    audience: Literal["platform", "organisation"]
    created_at: AwareDatetime
    expires_at: AwareDatetime


class PrescriptionTargetDocument(Entity):
    organisation_id: ObjectId
    opd_id: ObjectId
    prescription_id: str
    request_key: str
    payload_fingerprint: str
    target_units: int = Field(ge=1)
    result: dict


class StockVerificationDocument(Entity):
    organisation_id: ObjectId
    number: int = Field(ge=1)
    batch_id: ObjectId
    medicine_id: ObjectId
    request_key: str
    payload_fingerprint: str
    verification_date: str
    batch_version: int = Field(ge=1)
    expected_units: int = Field(ge=0)
    physical_units: int = Field(ge=0)
    difference: int
    status: Literal["VERIFIED", "DISPUTE"]
    stock: dict
    handler: dict


class RequestMetadata(BaseModel):
    model_config = ConfigDict(extra="forbid")
    method: str | None = None
    path: str | None = None
    client_ip: str | None = None
    user_agent: str | None = None
    http_version: str | None = None
    scheme: str | None = None
    origin: str | None = None
    referrer_origin: str | None = None
    accept_language: str | None = None
    session_id: str | None = None
    browser: AgentInfo | None = None
    operating_system: AgentInfo | None = None
    device: dict | None = None
    device_type: Literal["desktop", "mobile", "tablet", "bot", "unknown"] | None = None
    client: ClientEnvironment | None = None


class AuditDocument(Document):
    timestamp: AwareDatetime
    action: str
    outcome: Literal["success", "failure"]
    actor_id: ObjectId | None
    actor_role: str | None
    actor_name: str | None = None
    actor_username: str | None = None
    organisation_name: str | None = None
    organisation_id: ObjectId | None
    target_id: ObjectId | None
    target_type: Literal[
        "pharmacy",
        "organisation",
        "user",
        "session",
        "platform",
        "notification",
        "doctor",
        "worker",
        "preemployment",
        "renewal",
        "fcacc",
        "malaria",
        "opd",
        "medicine",
        "bu_item",
        "procurement",
        "dispense",
        "stock_verification",
        "stock_adjustment",
        "medicine_expiry",
        "fab",
    ]
    request_id: str
    scope: Literal["platform", "organisation"]
    source_app: Literal["platform", "organisation", "cli"]
    module: str = "administration"
    request: RequestMetadata
    metadata: dict


class RequestEventDocument(Document):
    timestamp: AwareDatetime
    request_id: str
    source_app: Literal["platform", "organisation"]
    organisation_id: ObjectId | None
    actor_id: ObjectId | None
    actor_role: str | None
    method: str
    route: str
    status_code: int = Field(ge=100, le=599)
    duration_ms: float = Field(ge=0)
    client_ip: str | None
    user_agent: str | None
    request: RequestMetadata | None = None


def persisted(model, **values):
    return model(**values).model_dump(by_alias=True)
