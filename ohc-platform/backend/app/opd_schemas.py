"""Bounded OPD encounters; every save carries its prescription rows together."""

from datetime import date
from typing import Literal
from uuid import UUID

from pydantic import Field, field_validator, model_validator

from .schemas import Input
from .worker_schemas import WorkerCreate

Frequency = Literal["OD", "BID", "TID", "stat", "As directed", "PRN"]
Route = Literal[
    "Oral",
    "External Usage",
    "Gargle",
    "Inhalation",
    "Injection",
    "Injection/Infusion",
    "Instillation",
    "Local",
    "Mouthwall",
    "Nasal",
    "Per Rectal",
    "Per Vaginum",
    "Rectal/Vaginal",
    "Topical",
    "Transdermal",
]
Status = Literal["For Consultation", "Finished"]


class PrescriptionRow(Input):
    id: str | None = Field(default=None, pattern=r"^[a-f0-9]{24}$")
    medicine_id: str | None = Field(default=None, min_length=24, max_length=24)
    medicine_name: str = Field(min_length=1, max_length=300)
    brand: str = Field(default="", max_length=200)
    route_of_administration: Route | None = None
    frequency: Frequency | None = None
    days: int | None = Field(default=None, ge=1, le=365)
    dose: float | None = Field(default=None, gt=0, le=100000, allow_inf_nan=False)
    dose_unit: Literal['tablet', 'capsule', 'unit', 'mL', 'mg', 'g', 'drop', 'puff', 'sachet', 'application'] | None = None
    quantity: int | None = Field(default=None, ge=1, le=1000000000)
    instructions: str = Field(default='', max_length=1000)
    saved_directions_version: int | None = Field(default=None, ge=1)
    directions_reviewed: bool = False

    @model_validator(mode='after')
    def directions(self):
        from .prescription_state import calculated_quantity
        if (self.dose is None) != (self.dose_unit is None):
            raise ValueError('Enter both the dose and its unit')
        calculated = calculated_quantity(self.model_dump())
        if calculated is not None and self.quantity is not None and calculated != self.quantity:
            raise ValueError('Supply quantity must match the entered dose, frequency and duration')
        if self.saved_directions_version is not None and not self.directions_reviewed:
            raise ValueError('Review saved directions before applying them')
        return self

    @field_validator("medicine_name")
    @classmethod
    def validate_medicine_name(cls, value):
        value = value.strip()
        if not value:
            raise ValueError("Enter medicine name and dose")
        return value

    @field_validator("brand", "instructions")
    @classmethod
    def trim_brand(cls, value):
        return value.strip()


class HeightReference(Input):
    source: Literal['opd', 'renewal', 'fcacc', 'preemployment']
    id: str = Field(pattern=r'^[a-f0-9]{24}$')
    examination_date: date


class ClinicalFields(Input):
    presenting_complaint: str = Field(min_length=1, max_length=3000)
    exam_findings_and_clinical_notes: str = Field(default="", max_length=10000)
    weight: float = Field(gt=0, le=500, allow_inf_nan=False)
    temperature: float | None = Field(default=None, gt=0, le=60, allow_inf_nan=False)
    heart_rate: int | None = Field(default=None, gt=0, le=400)
    blood_pressure: str = Field(default="", max_length=80)
    spo2: float | None = Field(default=None, gt=0, le=100, allow_inf_nan=False)
    diagnosis: str = Field(default="", max_length=3000)
    investigations_recommended: str = Field(default="", max_length=5000)
    further_advice: str = Field(default="", max_length=5000)
    referral_advice: str = Field(default="", max_length=5000)
    height: float | None = Field(default=None, gt=0, le=300, allow_inf_nan=False)
    height_reference: HeightReference | None = None
    vitals_entry_mode: Literal['manual', 'reviewed_preset'] = 'manual'
    classroom: bool = Field(default=False, exclude_if=lambda value: not value)
    classroom_reviewed: bool = Field(default=False, exclude_if=lambda value: not value)
    clinical_reviewed: bool = Field(default=False, exclude_if=lambda value: not value)

    @model_validator(mode='after')
    def height_details(self):
        if self.classroom and not self.classroom_reviewed:
            raise ValueError('Review the readings before confirming this visit')
        if self.height_reference and self.height is None:
            raise ValueError('A saved height reference requires its height measurement')
        return self

    @field_validator(
        "presenting_complaint",
        "exam_findings_and_clinical_notes",
        "blood_pressure",
        "diagnosis",
        "investigations_recommended",
        "further_advice",
        "referral_advice",
    )
    @classmethod
    def trim(cls, value, info):
        value = value.strip()
        if not value and info.field_name == "presenting_complaint":
            raise ValueError("Enter presenting complaint")
        return value


class OPDCreate(ClinicalFields):
    request_key: UUID
    worker_id: str | None = Field(default=None, min_length=24, max_length=24)
    worker_version: int | None = Field(default=None, ge=1)
    new_worker: WorkerCreate | None = None
    treating_doctor_id: str | None = Field(default=None, min_length=24, max_length=24)
    status: Status
    prescriptions: list[PrescriptionRow] = Field(default_factory=list, max_length=100)

    @model_validator(mode="after")
    def identity(self):
        if bool(self.worker_id) == bool(self.new_worker):
            raise ValueError("Select an existing worker or enter a new worker, not both")
        if bool(self.worker_id) != (self.worker_version is not None):
            raise ValueError("Existing worker selection requires its current version")
        return self


class OPDUpdate(ClinicalFields):
    version: int = Field(ge=1)
    treating_doctor_id: str | None = Field(default=None, pattern=r'^[a-f0-9]{24}$', exclude_if=lambda value: value is None)
    status: Literal["Finished"]
    prescriptions: list[PrescriptionRow] = Field(default_factory=list, max_length=100)


class OPDSearch(Input):
    status: Literal["all", "Finished", "For Consultation"] = "Finished"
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


class OPDSuggestion(Input):
    field: Literal["complaint", "diagnosis"]
    query: str = Field(min_length=2, max_length=250)

    @field_validator("query")
    @classmethod
    def nonblank(cls, value):
        value = value.strip()
        if not value:
            raise ValueError("Enter at least two search characters")
        return value
