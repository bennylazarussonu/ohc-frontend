"""Shared immutable removal records for receiving and scheduled stock expiry."""

from datetime import datetime, timezone
from typing import Literal

from bson import ObjectId
from bson.decimal128 import Decimal128
from pydantic import Field

from .documents import Entity, persisted


class ExpiryRemovalDocument(Entity):
    organisation_id: ObjectId
    number: int = Field(ge=1)
    source: Literal["central", "zone"]
    batch_id: ObjectId
    batch_version: int = Field(ge=1)
    medicine_id: ObjectId
    zone_id: ObjectId | None = None
    reference_id: ObjectId
    quantity: int = Field(ge=1)
    expiry_date: str
    effective_date: str
    reason: Literal["SCHEDULED_EXPIRY", "RECEIPT_PAST_EXPIRY", "SETUP_PAST_EXPIRY"]
    stock: dict
    zone: dict | None = None
    per_unit_cost: Decimal128
    amount: Decimal128
    handler: dict
    currency: Literal["INR"] = "INR"


def save_removal(
    service,
    batch,
    quantity,
    source,
    effective_date,
    reason,
    handler,
    reference_id,
    session,
    *,
    zone=None,
    actor=None,
    request_id="maintenance:medicine-expiry",
    removal_id=None,
):
    stamp = datetime.now(timezone.utc)
    org = batch["organisation_id"]
    record = persisted(
        ExpiryRemovalDocument,
        _id=removal_id or ObjectId(),
        organisation_id=org,
        number=service.inventory.number("expiry_removal", org, actor, session),
        source=source,
        batch_id=batch["_id"],
        batch_version=batch["version"],
        medicine_id=batch["medicine_id"],
        zone_id=zone["_id"] if zone else None,
        reference_id=reference_id,
        quantity=quantity,
        expiry_date=batch["expiry_date"],
        effective_date=effective_date,
        reason=reason,
        stock={key: batch[key] for key in ["number", "item_name", "brand", "expiry_date"]},
        zone={"id": str(zone["_id"]), "name": zone["zone_name"], "location": zone["location"]}
        if zone
        else None,
        per_unit_cost=batch["per_unit_cost"],
        amount=Decimal128(quantity * batch["per_unit_cost"].to_decimal()),
        handler=handler,
        created_at=stamp,
        updated_at=stamp,
        created_by=actor,
        updated_by=actor,
    )
    service.db.expiry_removals.insert_one(record, session=session)
    service.audit(
        session,
        "medicine_expiry.removed",
        actor,
        org,
        record["_id"],
        request_id,
        metadata={
            key: record[key]
            for key in [
                "number",
                "source",
                "quantity",
                "expiry_date",
                "effective_date",
                "reason",
                "batch_version",
                "currency",
            ]
        },
    )
    return record


def public_removal(row):
    return {
        "id": str(row["_id"]),
        "batch_id": str(row["batch_id"]),
        **{
            key: row[key]
            for key in [
                "number",
                "source",
                "quantity",
                "expiry_date",
                "effective_date",
                "reason",
                "stock",
                "zone",
                "handler",
                "batch_version",
            ]
        },
        "per_unit_cost": str(row["per_unit_cost"].to_decimal()),
        "amount": str(row["amount"].to_decimal()),
        "currency": row.get("currency", "INR"),
        "recorded_at": row["created_at"].isoformat(timespec="milliseconds"),
    }
