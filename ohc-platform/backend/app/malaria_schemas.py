import re
from datetime import date
from typing import Literal
from uuid import UUID

from pydantic import Field, field_validator, model_validator

from .schemas import Input
from .worker_schemas import clinical_today


class MalariaCreate(Input):
    request_key: UUID
    worker_id: str = Field(min_length=24, max_length=24)
    worker_version: int = Field(ge=1)
    date_of_test: date
    tested_by: Literal["BMC", "Diagnostic Lab"]

    @field_validator("date_of_test", mode="before")
    @classmethod
    def date_only(cls, value):
        if not isinstance(value, str) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", value):
            raise ValueError("Enter the test date in YYYY-MM-DD format")
        return value

    @model_validator(mode="after")
    def chronology(self):
        if self.date_of_test > clinical_today():
            raise ValueError("Test date cannot be in the future")
        return self
