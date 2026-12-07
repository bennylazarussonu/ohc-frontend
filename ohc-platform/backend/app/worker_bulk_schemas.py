from typing import Annotated, Literal

from pydantic import Field, field_validator, model_validator

from .schemas import Input
from .worker_schemas import WorkerFilters


class WorkerExport(Input):
    scope: Literal["selected", "filtered", "all"]
    columns: Literal["register", "detailed"] = "register"
    worker_ids: list[Annotated[str, Field(pattern=r"^[a-fA-F0-9]{24}$")]] = Field(
        default_factory=list, max_length=10000
    )
    filters: WorkerFilters | None = None

    @field_validator("worker_ids")
    @classmethod
    def distinct_ids(cls, values):
        values = [value.lower() for value in values]
        if len(set(values)) != len(values):
            raise ValueError("Select each worker only once")
        return values

    @model_validator(mode="after")
    def unambiguous_scope(self):
        if self.scope == "selected" and (not self.worker_ids or self.filters is not None):
            raise ValueError("Selected download requires worker IDs and no filters")
        if self.scope != "selected" and self.worker_ids:
            raise ValueError("Worker IDs apply only to a selected download")
        if self.scope == "all" and self.filters is not None:
            raise ValueError("Complete register does not use filters")
        return self
