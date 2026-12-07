from datetime import date
from typing import Literal

from pydantic import Field, model_validator

from .schemas import Input
from .worker_schemas import clinical_today


class BalanceQuery(Input):
    mode: Literal["date", "range"] = "date"
    date_from: date
    date_to: date
    search: str = Field(default="", max_length=250)
    page: int = Field(default=1, strict=True, ge=1, le=100000)
    page_size: int = Field(default=50, strict=True, ge=1, le=100)

    @model_validator(mode="after")
    def dates(self):
        if self.date_from > self.date_to:
            raise ValueError("From date cannot be after to date")
        if self.mode == "date" and self.date_from != self.date_to:
            raise ValueError("Date mode requires the same from and to date")
        if (self.date_to - self.date_from).days > 90:
            raise ValueError("Maximum range is a 90-day span")
        if self.date_to > clinical_today():
            raise ValueError("Closing stock cannot be reported for a future date")
        return self
