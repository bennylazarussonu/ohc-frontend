"""Validated medicine-master input. Catalogue definitions never carry stock quantities."""

import re
import unicodedata
from typing import Literal

from pydantic import Field, field_validator

from .schemas import Input

Frequency = Literal["OD", "BID", "TID", "stat", "As directed"]
DoseUnit = Literal["tablet", "capsule", "unit", "mL", "mg", "g", "drop", "puff", "sachet", "application"]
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


def medicine_key(value: str) -> str:
    """Stable, case-insensitive tenant key without changing the clinician-facing name."""

    return " ".join(unicodedata.normalize("NFKC", value).casefold().split())


def clean_text(value: str, field: str) -> str:
    value = unicodedata.normalize("NFKC", value).strip()
    if value.lower() in {"undefined", "null"}:
        raise ValueError(f"{field.replace('_', ' ').capitalize()} must be a real value or left blank")
    return value


class MedicineFields(Input):
    drug_name_and_dose: str = Field(min_length=1, max_length=300)
    dose_unit: DoseUnit | Literal[""] = ""
    category: str = Field(default="", max_length=200)
    sub_category: str = Field(default="", max_length=200)
    brands: list[str] = Field(default_factory=list, max_length=50)
    route_of_administration: Route | Literal[""] = ""
    frequency: Frequency | Literal[""] = ""
    frequency_description: str = Field(default="", max_length=300)

    @field_validator("drug_name_and_dose", "category", "sub_category", "frequency_description")
    @classmethod
    def text(cls, value, info):
        value = clean_text(value, info.field_name)
        if info.field_name == "drug_name_and_dose" and not value:
            raise ValueError("Enter drug name and dose")
        return value

    @field_validator("brands")
    @classmethod
    def cleaned_brands(cls, values):
        result, seen = [], set()
        for value in values:
            value = clean_text(value, "brand")
            if not value:
                continue
            if len(value) > 200:
                raise ValueError("A brand cannot exceed 200 characters")
            key = medicine_key(value)
            if key not in seen:
                seen.add(key)
                result.append(value)
        return result


class MedicineCreate(MedicineFields):
    pass


class MedicineUpdate(MedicineFields):
    version: int = Field(ge=1)


class MedicinePage(Input):
    search: str = Field(default="", max_length=250)
    page: int = Field(default=1, ge=1, le=100000)
    page_size: int = Field(default=10, ge=1, le=100)


class VersionedMutation(Input):
    version: int = Field(ge=1)


def import_key(value: str) -> str:
    """Column-name matching accepts the legacy worksheet headings without trusting them as fields."""

    return re.sub(r"[^a-z0-9]", "", unicodedata.normalize("NFKC", value).casefold())
