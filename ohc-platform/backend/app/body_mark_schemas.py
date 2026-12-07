"""Optional surface annotations supplement, and never replace, legacy mark text."""

import math
from typing import Annotated, Literal

from pydantic import Field, model_validator

from .schemas import Input


class IdentificationBodyMark(Input):
    id: str = Field(pattern=r"^[a-f0-9-]{36}$")
    text_index: int = Field(ge=0, le=9)
    description: str = Field(min_length=1, max_length=200)
    model: Literal["makehuman-hm08-v1"] = "makehuman-hm08-v1"
    body_type: Literal["male", "female"]
    region: str = Field(pattern=r"^(front|back)-(head|chest|abdomen|(left|right)-(upper-arm|forearm|hand|thigh|shin|foot))$")
    mark_type: Literal["mole", "scar", "birthmark", "tattoo", "other"]
    triangle: list[Annotated[int, Field(ge=0, lt=53514)]] = Field(min_length=3, max_length=3)
    barycentric: list[Annotated[float, Field(ge=0, le=1, allow_inf_nan=False)]] = Field(min_length=3, max_length=3)

    @model_validator(mode="after")
    def surface(self):
        if len(set(self.triangle)) != 3 or not math.isclose(sum(self.barycentric), 1, abs_tol=.002):
            raise ValueError("Choose a point on the body surface")
        if not self.description.strip():
            raise ValueError("Enter the identification mark description")
        return self


def validate_body_marks(texts, marks):
    seen_ids, seen_indices = set(), set()
    for mark in marks:
        if mark.id in seen_ids or mark.text_index in seen_indices:
            raise ValueError("Each identification mark must have a separate body point")
        if mark.text_index >= len(texts) or texts[mark.text_index].strip() != mark.description.strip():
            raise ValueError("Body points must match their identification mark descriptions")
        seen_ids.add(mark.id)
        seen_indices.add(mark.text_index)
