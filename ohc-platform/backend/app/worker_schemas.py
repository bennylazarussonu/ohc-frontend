"""Clinical demographics are deliberately separate from identity/login schemas."""

import re
from datetime import date, datetime, timedelta, timezone
from typing import Annotated, Literal

from pydantic import BaseModel, Field, field_validator, model_validator

from .body_mark_schemas import IdentificationBodyMark, validate_body_marks
from .schemas import Input


def clinical_today():
    return datetime.now(timezone(timedelta(hours=5, minutes=30))).date()


class BloodGroup(Input):
    group: Literal["A", "B", "AB", "O"]
    rh_factor: Literal["POSITIVE", "NEGATIVE"]


class WorkerIdentityReview(Input):
    match_key: str = Field(pattern=r'^[a-f0-9]{64}$')
    reviewed: bool = Field(default=False, strict=True)
    shared_phone_reason: str = Field(default='', max_length=500)


class WorkerFields(Input):
    identity_review: WorkerIdentityReview | None = Field(default=None, exclude_if=lambda value: value is None)
    shared_phone_reason: str = Field(default='', max_length=500, exclude_if=lambda value: not value)
    name: str | None = Field(default=None, min_length=1, max_length=120)
    employee_id: str = Field(default="", max_length=64)
    fathers_name: str = Field(default="", max_length=120)
    aadhar_no: str = Field(default="", max_length=20)
    dob: date | None = None
    gender: Literal["MALE", "FEMALE", "OTHER"] | None = None
    phone_no: str = Field(default="", max_length=32)
    designation: str = Field(default="", max_length=120)
    contractor_name: str = Field(default="", max_length=160)
    date_of_joining: date | None = None
    residence: str = Field(default="", max_length=500)
    identification_marks: list[Annotated[str, Field(min_length=1, max_length=200)]] = Field(
        default_factory=list, max_length=10
    )
    identification_body_marks: list[IdentificationBodyMark] = Field(default_factory=list, max_length=10)
    weight: float | None = Field(default=None, gt=0, le=500, allow_inf_nan=False)
    blood: BloodGroup | None = None

    @field_validator(
        "name", "employee_id", "fathers_name", "phone_no", "designation", "contractor_name", "residence"
    )
    @classmethod
    def text(cls, value, info):
        if value is None:
            raise ValueError("Name cannot be empty")
        value = value.strip()
        if info.field_name == "name" and not value:
            raise ValueError("Name cannot be blank")
        if value.lower() in {"undefined", "null"}:
            raise ValueError("Provide a value or leave the field blank")
        if info.field_name in {"name", "fathers_name", "designation", "contractor_name"}:
            value = value.upper()
        if info.field_name == "phone_no" and value:
            if not re.fullmatch(r"\+?[0-9 ()-]+", value) or not 7 <= len(re.sub(r"\D", "", value)) <= 15:
                raise ValueError("Use a phone number with 7–15 digits")
        return value

    @field_validator("aadhar_no")
    @classmethod
    def aadhaar(cls, value):
        value = value.strip().replace(" ", "").replace("-", "")
        if value and not re.fullmatch(r"[0-9]{12}", value):
            raise ValueError("Aadhaar must contain 12 digits, or be left blank")
        return value

    @field_validator("dob", "date_of_joining", mode="before")
    @classmethod
    def date_only(cls, value):
        if value is not None and (
            not isinstance(value, str) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", value)
        ):
            raise ValueError("Use a date in YYYY-MM-DD format")
        return value

    @field_validator("identification_marks")
    @classmethod
    def marks(cls, value):
        if any(not mark.strip() for mark in value):
            raise ValueError("Identification marks cannot be blank")
        return [mark.strip() for mark in value]

    @model_validator(mode="after")
    def chronology(self):
        if self.identification_body_marks and ('version' not in type(self).model_fields or 'identification_marks' in self.model_fields_set):
            validate_body_marks(self.identification_marks, self.identification_body_marks)
        if self.dob and self.dob > clinical_today():
            raise ValueError("Date of birth cannot be in the future")
        if self.dob and self.date_of_joining and self.date_of_joining < self.dob:
            raise ValueError("Joining date cannot be before date of birth")
        return self


class WorkerCreate(WorkerFields):
    name: str = Field(min_length=1, max_length=120)
    creation_source: Literal["direct", "opd", "id_renewal", "fcacc", "preemployment"] = "direct"


class WorkerUpdate(WorkerFields):
    version: int = Field(ge=1)


WorkerValidityFilter = Literal["all", "active", "expired", "eligible", "unrecorded"]


class WorkerFilters(Input):
    search: str = Field(default="", max_length=250)
    contractor: str = Field(default="", max_length=160)
    validity: WorkerValidityFilter = "all"


class WorkerSearch(WorkerFilters):
    page: int = Field(default=1, ge=1, le=100000)
    page_size: int = Field(default=10, ge=1, le=100)


class WorkerEligibility(BaseModel):
    allowed: bool
    valid_until: str | None = None
    eligible_on: str | None = None
    days_remaining: int | None = None
    reason: str | None = None


class PublicWorker(BaseModel):
    identity_review: dict | None = None
    id: str
    number: int
    version: int
    name: str
    employee_id: str
    fathers_name: str
    aadhar_no: str
    dob: str | None
    gender: str | None
    phone_no: str
    designation: str
    contractor_name: str
    date_of_joining: str | None
    residence: str
    identification_marks: list[str]
    identification_body_marks: list[IdentificationBodyMark] = Field(default_factory=list)
    weight: float | None
    blood: BloodGroup | None
    last_id_renewal_date: str | None
    id_valid_until: str | None
    id_status: str
    creation_source: str
    created_at: str
    updated_at: str
    duplicate_aadhaar: bool = False
    renewal_eligibility: WorkerEligibility | None = None


class WorkerPage(BaseModel):
    items: list[PublicWorker]
    total: int
    page: int
    page_size: int
