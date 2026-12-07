import calendar
from datetime import date
from typing import Literal

from pydantic import Field, model_validator

from .schemas import Input


class DashboardQuery(Input):
    mode: Literal["date", "month", "year"] = "date"
    date_from: date | None = None
    date_to: date | None = None
    year: int | None = Field(default=None, strict=True, ge=1900, le=2100)
    month: int | None = Field(default=None, strict=True, ge=1, le=12)

    @model_validator(mode="after")
    def period(self):
        if self.mode == "date":
            if not self.date_from or not self.date_to or self.year is not None or self.month is not None:
                raise ValueError("Date mode requires only from and to dates")
        else:
            if self.date_from or self.date_to or self.year is None:
                raise ValueError("Calendar mode requires a year and no date range")
            if self.mode == "month":
                if self.month is None:
                    raise ValueError("Choose a month")
                self.date_from = date(self.year, self.month, 1)
                self.date_to = date(self.year, self.month, calendar.monthrange(self.year, self.month)[1])
            else:
                if self.month is not None:
                    raise ValueError("Year mode does not accept a month")
                self.date_from, self.date_to = date(self.year, 1, 1), date(self.year, 12, 31)
        if self.date_from > self.date_to or (self.date_to - self.date_from).days >= 366:
            raise ValueError("Choose an ordered period of at most 366 days")
        return self


class DashboardRecords(Input):
    kind: Literal["preemployment", "idrenewal", "opd"]
    date: date
    page: int = Field(default=1, strict=True, ge=1, le=100000)
    page_size: int = Field(default=20, strict=True, ge=1, le=100)
    expected_count: int | None = Field(default=None, strict=True, ge=0)
