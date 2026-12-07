from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

Queue = Literal["review", "deliveries", "attention", "doctor_review", "ioc_pending", "partial_deliveries"]


class TaskTarget(BaseModel):
    model_config = ConfigDict(extra="forbid")
    section: Literal["indents", "orders", "dispense", "stock", "first-aid-boxes"]
    tab: Literal["comparison", "approval", "orders"] | None = None
    task: Literal["compare", "ioc", "invoice"] | None = None
    tool: Literal["prescriptions", "expiry"] | None = None
    indent_id: str | None = Field(default=None, pattern=r"^[a-f0-9]{24}$")
    order_id: str | None = Field(default=None, pattern=r"^[a-f0-9]{24}$")
    record_id: str | None = Field(default=None, pattern=r"^[a-f0-9]{24}$")
    zone_id: str | None = Field(default=None, pattern=r"^[a-f0-9]{24}$")


class TodayTask(BaseModel):
    amount: str | None = None
    recommended_by: str | None = None
    key: str
    kind: str
    reference: str
    title: str
    detail: str
    owner: str
    status: str
    action: str
    target: TaskTarget
    occurred_at: datetime | None
    tone: Literal["neutral", "warning"]


class TaskGroup(BaseModel):
    availability: Literal["available", "not_enabled", "not_permitted", "unavailable"]
    total: int | None
    total_amount: str | None = None
    items: list[TodayTask]
    message: str | None = None


class TodaySummary(BaseModel):
    business_date: date
    as_of: datetime
    organisation: dict[str, str]
    groups: dict[str, TaskGroup]
    totals: dict[str, int | None]


class TodayTasks(TaskGroup):
    business_date: date
    as_of: datetime
    organisation: dict[str, str]
    queue: Queue
    page: int
    page_size: int
