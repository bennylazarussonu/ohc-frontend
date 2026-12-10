"""FCACC records findings and competency details without inventing fitness outcomes."""

import re
from datetime import date
from typing import Literal
from uuid import UUID

from pydantic import Field, field_validator, model_validator

from .preemployment_schemas import Vision
from .schemas import Input
from .worker_schemas import WorkerCreate, clinical_today


class FCACCFindings(Input):
    general_examination: str = Field(min_length=1, max_length=3000)
    pulse: float = Field(gt=0, le=400, allow_inf_nan=False)
    systolic: float = Field(gt=0, le=400, allow_inf_nan=False)
    diastolic: float = Field(gt=0, le=300, allow_inf_nan=False)
    spo2: float = Field(gt=0, le=100, allow_inf_nan=False)
    height: float = Field(gt=0, le=300, allow_inf_nan=False)
    weight: float = Field(gt=0, le=500, allow_inf_nan=False)
    vertigo_test_passed: Literal["Passed", "Failed", "Not Done"]
    vision: Vision | None = None

    @model_validator(mode="after")
    def observations(self):
        if not self.general_examination.strip():
            raise ValueError("Enter general examination findings")
        if self.systolic <= self.diastolic:
            raise ValueError("Systolic pressure must exceed diastolic pressure")
        return self


class FCACCFields(Input):
    competency_assessment_by: str = Field(min_length=1, max_length=200)
    date_of_issuance: date
    clearance_statement: str = Field(default="", max_length=5000)
    findings: FCACCFindings

    @field_validator("competency_assessment_by")
    @classmethod
    def assessor(cls, value):
        if not value.strip():
            raise ValueError("Enter who performed the competency assessment")
        return value.strip()

    @field_validator("date_of_issuance", mode="before")
    @classmethod
    def date_only(cls, value):
        if not isinstance(value, str) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", value):
            raise ValueError("Enter the issuance date in YYYY-MM-DD format")
        return value

    @model_validator(mode="after")
    def issuance(self):
        if self.date_of_issuance > clinical_today():
            raise ValueError("Certificate issuance date cannot be in the future")
        return self


class FCACCCreate(FCACCFields):
    request_key: UUID
    worker_id: str | None = Field(default=None, min_length=24, max_length=24)
    worker_version: int | None = Field(default=None, ge=1)
    new_worker: WorkerCreate | None = None
    confirmation_date: date | None = None
    wording_version: int | None = Field(default=None, ge=0, exclude_if=lambda value: value is None)
    reviewed: bool = False

    @model_validator(mode="after")
    def identity(self):
        if bool(self.worker_id) == bool(self.new_worker):
            raise ValueError("Select an existing worker or enter a new worker, not both")
        if bool(self.worker_id) != (self.worker_version is not None):
            raise ValueError("Existing worker selection requires its current version")
        return self


class FCACCUpdate(FCACCFields):
    version: int = Field(ge=1)
