"""Confirmed, one-time counts of supplies already physically in a first-aid box."""

from datetime import date
from decimal import Decimal

from bson.decimal128 import Decimal128
from fastapi import HTTPException
from pydantic import Field, model_validator

from .fab import FAB
from .fab_schemas import ZoneOperation
from .schemas import Input
from .worker_schemas import clinical_today


class OpeningDetails(Input):
    opening_quantity: int = Field(default=0, strict=True, ge=0, le=1_000_000_000)
    brand: str = Field(default="", max_length=200)
    expiry_date: date | None = None


class OpeningLine(OpeningDetails):
    template_id: str = Field(pattern=r"^[a-f0-9]{24}$")


class OpeningStock(ZoneOperation):
    confirmed: bool = Field(strict=True)
    items: list[OpeningLine] = Field(min_length=1, max_length=1000)

    @model_validator(mode="after")
    def review(self):
        validate_counts(self.items, self.confirmed)
        if len({row.template_id for row in self.items}) != len(self.items):
            raise ValueError("Include each box item only once")
        return self


def validate_counts(items, confirmed):
    if not confirmed:
        raise ValueError("Confirm the physical opening counts before saving")
    if not any(row.opening_quantity for row in items):
        raise ValueError("Enter at least one existing quantity, or keep the box empty")


class FABOpening:
    def __init__(self, service):
        self.service, self.db, self.fab = service, service.db, FAB(service)

    def availability(self, principal, target, session=None):
        zone = self.fab.zone(principal, target, session)
        scope = {**self.fab.query(principal), "zone_id": zone["_id"]}
        if principal["membership"].get("access_profile") == "fab_custodian":
            return {"eligible": False, "reason": "OHC staff record opening stock."}
        if self.db.fab_batches.find_one(scope, session=session) or self.db.fab_operations.find_one(
            {**scope, "kind": "opening_stock_recorded"}, session=session
        ):
            return {"eligible": False, "reason": "This box already has stock history."}
        if self.db.fab_replenishments.find_one(
            {**scope, "status": {"$nin": ["Cancelled", "Rejected"]}}, session=session
        ):
            return {"eligible": False, "reason": "Use the existing supply request for this box."}
        if self.db.fab_visits.find_one({**scope, "status": "OPEN"}, session=session):
            return {
                "eligible": False,
                "reason": "Finish the active stock check before recording opening stock.",
            }
        if not self.db.fab_templates.find_one({**scope, "archived_at": None}, session=session):
            return {"eligible": False, "reason": "Add the required box items first."}
        return {"eligible": True, "reason": ""}

    def batch(self, principal, template, line, context):
        if not line.opening_quantity:
            return
        if line.expiry_date and line.expiry_date < clinical_today():
            raise HTTPException(
                422, "Opening stock must be usable. Remove expired supplies from the starting counts."
            )
        self.fab.new_batch(
            principal,
            template,
            line.opening_quantity,
            line.brand.strip(),
            line.expiry_date.isoformat() if line.expiry_date else None,
            Decimal128(Decimal("0")),
            None,
            context,
        )

    def record(self, principal, target, data, request_id):
        def action(c):
            available = self.availability(principal, target, c["session"])
            if not available["eligible"]:
                raise HTTPException(409, available["reason"])
            c["request_id"] = request_id
            templates = {
                str(row["_id"]): row
                for row in self.db.fab_templates.find(
                    {**self.fab.query(principal), "zone_id": c["zone"]["_id"], "archived_at": None},
                    session=c["session"],
                )
            }
            if {row.template_id for row in data.items} != set(templates):
                raise HTTPException(409, "The box item list changed. Reload and review every starting count.")
            for line in data.items:
                self.batch(principal, templates[line.template_id], line, c)
            return {
                "results": [
                    {"template_id": line.template_id, "opening_quantity": line.opening_quantity}
                    for line in data.items
                ]
            }

        return self.fab.perform(principal, target, "opening_stock_recorded", data, action, request_id)
