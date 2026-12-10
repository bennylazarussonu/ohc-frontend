"""Bounded renewal inputs; dates, identity and handler attribution are server-owned."""

from datetime import date
from typing import Literal
from uuid import UUID

from pydantic import Field, model_validator

from .preemployment_schemas import Vision
from .schemas import Input
from .worker_schemas import BloodGroup, clinical_today


class RenewalFindings(Input):
    general_condition: str = Field(min_length=1, max_length=3000)
    blood: BloodGroup | None = None
    pulse: float = Field(gt=0, le=400, allow_inf_nan=False)
    systolic: float = Field(gt=0, le=400, allow_inf_nan=False)
    diastolic: float = Field(gt=0, le=300, allow_inf_nan=False)
    spo2: float = Field(gt=0, le=100, allow_inf_nan=False)
    height: float = Field(gt=0, le=300, allow_inf_nan=False)
    weight: float = Field(gt=0, le=500, allow_inf_nan=False)
    remarks: str = Field(default="", max_length=5000)
    vertigo_test_passed: Literal["Passed", "Failed", "Not Done"]
    vision: Vision | None = None

    @model_validator(mode="after")
    def observations(self):
        if not self.general_condition.strip():
            raise ValueError("Enter general condition")
        if self.systolic <= self.diastolic:
            raise ValueError("Systolic pressure must exceed diastolic pressure")
        return self


class RenewalCertification(Input):
    doctor_profile_key: str = Field(pattern=r'^[a-f0-9]{64}$')
    statement: str = Field(min_length=1, max_length=1500)
    reviewed: bool = Field(strict=True)

    @model_validator(mode='after')
    def approved(self):
        if not self.reviewed or not self.statement.strip():
            raise ValueError('The examining Doctor must review and approve the certification wording.')
        return self


class RenewalCreate(Input):
    request_key: UUID
    worker_id: str = Field(min_length=24, max_length=24)
    worker_version: int = Field(ge=1)
    # Keep null in the canonical payload so existing-worker retry fingerprints remain stable.
    new_worker: None = None
    previous_renewal_date: date | None = None
    confirmation_date: date | None = None
    wording_version: int | None = Field(default=None, ge=0, exclude_if=lambda value: value is None)
    findings: RenewalFindings
    classroom: bool = Field(default=False, exclude_if=lambda value: not value)
    assessment: Literal['Fit', 'Unfit'] | None = Field(default=None, exclude_if=lambda value: value is None)
    certification: RenewalCertification | None = Field(default=None, exclude_if=lambda value: value is None)

    @model_validator(mode="before")
    @classmethod
    def existing_worker_only(cls, value):
        if isinstance(value, dict) and value.get("new_worker") is not None:
            raise ValueError("Select an existing worker for ID Renewal. New candidates start in Pre-employment.")
        return value

    @model_validator(mode="after")
    def identity(self):
        if self.assessment == 'Unfit':
            raise ValueError('Renewal is deferred for an Unfit assessment. Existing ID validity must remain unchanged.')
        if self.previous_renewal_date and self.previous_renewal_date > clinical_today():
            raise ValueError("Previous renewal date cannot be in the future")
        return self


class RenewalUpdate(Input):
    version: int = Field(ge=1)
    worker_version: int | None = Field(default=None, ge=1)
    findings: RenewalFindings


class RenewalSearch(Input):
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
