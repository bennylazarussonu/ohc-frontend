"""Editable company box targets. Applying a list never receives or moves stock."""

import re
from typing import Literal

from fastapi import HTTPException
from pydantic import Field, model_validator

from .documents import persisted
from .fab import FAB, public_zone
from .fab_documents import TemplateDocument, ZoneDocument
from .fab_opening import FABOpening, OpeningDetails, validate_counts
from .fab_schemas import ZoneCreate
from .fab_standard_contents import COMPANY_ID, CONTENTS
from .medicine_schemas import medicine_key
from .schemas import Input


class BoxTarget(OpeningDetails):
    medicine_id: str = Field(pattern=r"^[a-f0-9]{24}$")
    medicine_version: int = Field(strict=True, ge=1)
    required_quantity: int = Field(strict=True, ge=1, le=1_000_000_000)


class BoxFromTemplate(ZoneCreate):
    items: list[BoxTarget] = Field(min_length=1, max_length=1000)
    opening_confirmed: bool = Field(default=False, strict=True)
    destination_type: Literal["first_aid_box", "ambulance", "other"] = "first_aid_box"

    @model_validator(mode="after")
    def unique(self):
        if len({row.medicine_id for row in self.items}) != len(self.items):
            raise ValueError("Include each item only once")
        if any(row.opening_quantity for row in self.items) or self.opening_confirmed:
            validate_counts(self.items, self.opening_confirmed)
        return self


class TargetsOnlyLine(Input):
    medicine_id: str
    medicine_version: int
    required_quantity: int


class TargetsOnlyBox(ZoneCreate):
    """Keep pre-opening-stock idempotency fingerprints for targets-only requests."""

    items: list[TargetsOnlyLine]


def normalise(name):
    return re.sub(r"[^a-z0-9]+", " ", name.casefold()).strip()


# A reviewable starter, not a statutory kit or a medication protocol. Only exact
# catalogue identities are used; unmatched supplies are reported, never invented.
STARTER = [
    ("Sterile gauze pads, 10 × 10 cm", ["STERILE GAUZE PAD LARGE_(10CM X 10CM)"], 4),
    ("Sterile gauze pads, 7.5 × 7.5 cm", ["STERILE_GAUZE_PAD_MEDIUM_(7.5CM X 7.5CM)"], 4),
    ("Gauze bandage rolls, 5 cm", ["GAUZE_BANDAGE_ROLL_MEDIUM_5CM"], 2),
    ("Gauze bandage rolls, 10 cm", ["GAUZE_BANDAGE_ROLL_LARGE_10CM"], 2),
    ("Triangular bandages", ["TRIANGULAR BANDAGE"], 2),
    ("Disposable gloves, pairs", ["DISPOSABLE_GLOVES_1PAIR_FR_FIRST-AID"], 4),
    ("Scissors", ["SCISSORS"], 1),
    ("Tweezers", ["TWEEZERS"], 1),
    ("Safety pins", ["SAFETY_PIN"], 6),
    ("Adhesive tape, rolls", ["ADHESIVE_TAPE_ROLL", "ADHESIVE TAPE"], 1),
]


class FABBoxTemplates:
    def __init__(self, service):
        self.service, self.db, self.fab = service, service.db, FAB(service)

    @staticmethod
    def check(principal):
        if principal["membership"].get("access_profile") == "fab_custodian":
            raise HTTPException(403, "OHC staff configure box contents.")

    def suggestion(self, principal, source_zone_id=None):
        self.check(principal)
        query = self.fab.query(principal)
        if not source_zone_id and str(principal["membership"]["organisation_id"]) == COMPANY_ID:
            return self.company_standard(principal)
        if source_zone_id:
            source = self.fab.zone(principal, source_zone_id)
        else:
            configured = self.db.fab_templates.distinct("zone_id", {**query, "archived_at": None})
            source = self.db.fab_zones.find_one(
                {**query, "deleted_at": None, "_id": {"$in": configured}},
                sort=[("updated_at", -1), ("_id", 1)],
            )
        items, omitted = [], []
        if source:
            for row in self.db.fab_templates.find(
                {**query, "zone_id": source["_id"], "archived_at": None}
            ).sort("medicine_name", 1):
                master = self.db.medicines.find_one(
                    {**self.service.medicines.query(principal), "_id": row["medicine_id"]}
                )
                if master:
                    items.append(self.line(master, row["required_quantity"]))
                else:
                    omitted.append(row["medicine_name"])
        if items:
            return {
                "source": source["zone_name"],
                "kind": "company_box",
                "items": items,
                "unmatched": omitted,
            }
        masters = {}
        for master in self.db.medicines.find(self.service.medicines.query(principal)).sort("_id", 1):
            masters.setdefault(normalise(master["drug_name_and_dose"]), master)
        unmatched = []
        for label, aliases, quantity in STARTER:
            master = next((masters[normalise(name)] for name in aliases if normalise(name) in masters), None)
            if master:
                items.append(self.line(master, quantity))
            else:
                unmatched.append(label)
        return {
            "source": "Suggested first-aid supplies",
            "kind": "starter",
            "items": items,
            "unmatched": unmatched,
        }

    def company_standard(self, principal):
        """Resolve live catalogue identities; never write a target or stock record."""
        masters = {}
        for master in self.db.medicines.find(self.service.medicines.query(principal)):
            masters.setdefault(normalise(master["drug_name_and_dose"]), []).append(master)
        targets = {}
        for name, _category, quantity in CONTENTS:
            key = normalise(name)
            if key not in targets:
                targets[key] = {"name": name, "quantity": 0}
            targets[key]["quantity"] += quantity
        items, unmatched = [], []
        for key, target in targets.items():
            matches = masters.get(key, [])
            if len(matches) != 1:
                unmatched.append(target["name"])
                continue
            master = matches[0]
            items.append({**self.line(master, target["quantity"]), "category": master.get("category", ""), "unit": "NO."})
        return {
            "source": "Company standard contents",
            "kind": "company_standard",
            "standard_rows": len(CONTENTS),
            "items": items,
            "unmatched": unmatched,
        }

    @staticmethod
    def line(master, quantity):
        return {
            "medicine_id": str(master["_id"]),
            "medicine_version": master["version"],
            "medicine_name": master["drug_name_and_dose"],
            "required_quantity": quantity,
        }

    def create(self, principal, data, request_id):
        self.check(principal)

        def action(c):
            masters = []
            for line in data.items:
                master = self.service.medicines.get(principal, line.medicine_id, c["session"])
                if master["version"] != line.medicine_version:
                    raise HTTPException(
                        409, "An item changed in the catalogue. Reload the template and review it again."
                    )
                masters.append((line, master))
            record = persisted(
                ZoneDocument,
                organisation_id=c["org"],
                number=self.service.inventory.number("fab_zone", c["org"], c["created_by"], c["session"]),
                zone_name=data.zone_name,
                name_key=medicine_key(data.zone_name),
                location=data.location,
                holder_name=data.holder_name.strip(),
                holder_phone=data.holder_phone.strip(),
                asset_reference=data.asset_reference.strip(),
                destination_type=data.destination_type,
                **self.fab.meta(c),
            )
            self.db.fab_zones.insert_one(record, session=c["session"])
            templates = [
                persisted(
                    TemplateDocument,
                    organisation_id=c["org"],
                    zone_id=record["_id"],
                    medicine_id=master["_id"],
                    medicine_name=master["drug_name_and_dose"],
                    identity_key=medicine_key(master["drug_name_and_dose"]),
                    required_quantity=line.required_quantity,
                    **self.fab.meta(c),
                )
                for line, master in masters
            ]
            self.db.fab_templates.insert_many(templates, session=c["session"])
            if any(line.opening_quantity for line in data.items):
                c["zone"] = record
                c["request_id"] = request_id
                opening = FABOpening(self.service)
                for (line, _master), template in zip(masters, templates, strict=True):
                    opening.batch(principal, template, line, c)
            return {
                "zone": public_zone(record),
                "zone_version": 1,
                "results": [
                    {"template_id": str(row["_id"]), "required_quantity": row["required_quantity"]}
                    for row in templates
                ],
            }

        operation_data = data
        if not data.opening_confirmed and not any(line.opening_quantity for line in data.items):
            operation_data = TargetsOnlyBox(
                request_key=data.request_key,
                zone_name=data.zone_name,
                location=data.location,
                holder_name=data.holder_name,
                holder_phone=data.holder_phone,
                asset_reference=data.asset_reference,
                items=[
                    TargetsOnlyLine(
                        medicine_id=line.medicine_id,
                        medicine_version=line.medicine_version,
                        required_quantity=line.required_quantity,
                    )
                    for line in data.items
                ],
            )
        return self.fab.perform(principal, None, "zone_created", operation_data, action, request_id)
