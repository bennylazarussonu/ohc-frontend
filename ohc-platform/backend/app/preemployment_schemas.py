"""Explicitly entered examination findings; no generated normal clinical results."""

from datetime import date
from typing import Literal

from pydantic import Field, model_validator

from .schemas import Input
from .worker_schemas import BloodGroup, WorkerFields, clinical_today


class CandidateCreate(WorkerFields):
    name: str = Field(min_length=1, max_length=120)
    age: int | None = Field(default=None, ge=18, le=60)
    designation: str = Field(min_length=1, max_length=120)
    identification_marks: list[str] = Field(min_length=1, max_length=10)

    @model_validator(mode="after")
    def required_identity(self):
        if not self.designation.strip() or any(
            not x.strip() or len(x) > 200 for x in self.identification_marks
        ):
            raise ValueError("Designation and identification marks are required")
        if not self.dob and self.age is None:
            raise ValueError("Enter date of birth or age")
        if self.dob:
            today = clinical_today()
            calculated = (
                today.year - self.dob.year - ((today.month, today.day) < (self.dob.month, self.dob.day))
            )
            if not 18 <= calculated <= 60:
                raise ValueError("Age must be between 18 and 60 years")
            if self.age is not None and self.age != calculated:
                raise ValueError("Age does not match date of birth")
        if self.blood is not None or self.weight is not None:
            raise ValueError("Record measurements and blood group in their examination stations")
        return self


class WorkerExaminationCreate(Input):
    worker_id: str = Field(min_length=24, max_length=24)
    worker_version: int = Field(ge=1)
    candidate: CandidateCreate


class Vitals(Input):
    temperature: float = Field(gt=0, le=150, allow_inf_nan=False)
    height: float = Field(gt=0, le=300, allow_inf_nan=False)
    weight: float = Field(gt=0, le=500, allow_inf_nan=False)
    pulse: float = Field(gt=0, le=400, allow_inf_nan=False)
    systolic: float = Field(gt=0, le=400, allow_inf_nan=False)
    diastolic: float = Field(gt=0, le=300, allow_inf_nan=False)
    respiratory_rate: float = Field(gt=0, le=150, allow_inf_nan=False)
    spo2: float = Field(gt=0, le=100, allow_inf_nan=False)
    chest_inspiration: float | None = Field(default=None, gt=0, le=250, allow_inf_nan=False)
    chest_expiration: float | None = Field(default=None, gt=0, le=250, allow_inf_nan=False)

    @model_validator(mode="after")
    def paired(self):
        if self.systolic <= self.diastolic:
            raise ValueError("Systolic pressure must exceed diastolic pressure")
        if (self.chest_inspiration is None) != (self.chest_expiration is None):
            raise ValueError("Enter both chest measurements or leave both blank")
        if self.chest_inspiration is not None and self.chest_inspiration < self.chest_expiration:
            raise ValueError("Chest inspiration cannot be less than expiration")
        return self


class Vision(Input):
    far_left_wo: str = Field(min_length=1, max_length=30)
    far_right_wo: str = Field(min_length=1, max_length=30)
    near_left_wo: str = Field(min_length=1, max_length=30)
    near_right_wo: str = Field(min_length=1, max_length=30)
    far_left_w: str = Field(default="", max_length=30)
    far_right_w: str = Field(default="", max_length=30)
    near_left_w: str = Field(default="", max_length=30)
    near_right_w: str = Field(default="", max_length=30)
    color_perception: str = Field(min_length=1, max_length=200)
    without_glasses_diagnosis: str = Field(default="", max_length=1000)
    with_glasses_diagnosis: str = Field(default="", max_length=1000)

    @model_validator(mode="after")
    def entered(self):
        for key in ["far_left_wo", "far_right_wo", "near_left_wo", "near_right_wo", "color_perception"]:
            if not getattr(self, key).strip():
                raise ValueError("Enter uncorrected vision for both eyes and colour perception")
        corrected = [self.far_left_w, self.far_right_w, self.near_left_w, self.near_right_w]
        if any(x.strip() for x in corrected) and not all(x.strip() for x in corrected):
            raise ValueError("Enter all four corrected acuities or leave all blank")
        return self


class VitalsSave(Vitals):
    version: int = Field(ge=1)
    reviewed: bool = False


class VisionSave(Vision):
    version: int = Field(ge=1)
    reviewed: bool = False


class ExaminationSave(Input):
    version: int = Field(ge=1)
    vitals: Vitals
    vision: Vision
    reviewed: bool = False


class ExaminationSearch(Input):
    tab: Literal["exam", "ready", "fit", "unfit", "cancelled", "all", "blood_pending", "blood_completed"] = (
        "exam"
    )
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


class ExaminationAction(Input):
    version: int = Field(ge=1)
    action: Literal["return", "cancel", "restore"]


class MedicalFindings(Input):
    presentation: str = Field(min_length=1, max_length=5000)
    general_examination: str = Field(min_length=1, max_length=5000)
    physical_examination: str = Field(min_length=1, max_length=5000)
    central_nervous_system: str = Field(min_length=1, max_length=3000)
    cardiovascular_system: str = Field(min_length=1, max_length=3000)
    respiratory_system: str = Field(min_length=1, max_length=3000)
    gastrointestinal_system: str = Field(min_length=1, max_length=3000)
    genitourinary_system: str = Field(min_length=1, max_length=3000)
    musculoskeletal_system: str = Field(min_length=1, max_length=3000)
    observations: str = Field(default="", max_length=5000)
    clinical_impression: str = Field(min_length=1, max_length=5000)
    final_recommendation: str = Field(min_length=1, max_length=5000)
    physical_fitness: str = Field(min_length=1, max_length=3000)
    reason_for_certificate_refusal: str = Field(default="", max_length=3000)

    @model_validator(mode="after")
    def no_blank_findings(self):
        for key, field in type(self).model_fields.items():
            if field.is_required() and not getattr(self, key).strip():
                raise ValueError("Record each required medical finding")
        return self


class MedicalReview(Input):
    version: int = Field(ge=1)
    candidate: CandidateCreate
    findings: MedicalFindings
    examiner_id: str = Field(min_length=24, max_length=24)
    fitness: Literal["Fit", "Unfit"]

    @model_validator(mode="after")
    def refusal_reason(self):
        if self.fitness == "Unfit" and not self.findings.reason_for_certificate_refusal.strip():
            raise ValueError("Record a reason for refusing fitness certification")
        if self.fitness == "Unfit" and '[enter examined finding]' in self.findings.reason_for_certificate_refusal.casefold():
            raise ValueError('Enter the actual clinical reason before declaring Unfit')
        return self


class BloodSave(Input):
    version: int = Field(ge=1)
    blood: BloodGroup
