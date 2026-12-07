"""Private purchasing vendors, distinct from approved OHC sales partners."""

import re
from decimal import Decimal

from bson.decimal128 import Decimal128
from fastapi import HTTPException

from .documents import persisted
from .pharmacy import identifier
from .pharmacy_stock_schemas import VendorDocument


class PharmacyVendors:
    def __init__(self, pharmacy):
        self.p, self.db, self.service = pharmacy, pharmacy.db, pharmacy.service

    def listing(self, principal, page, search, active):
        from .pharmacy_stock import public

        org = self.p.guard(principal, "commercial")
        query = {"organisation_id": org["_id"]}
        if active != "all":
            query["active"] = active == "active"
        if search.strip():
            literal = {"$regex": re.escape(search.strip()), "$options": "i"}
            query["$or"] = [{key: literal} for key in ("name", "number", "contact_name", "gstin", "phone")]
        rows = list(
            self.db.pharmacy_vendors.find(query)
            .sort([("name_key", 1), ("_id", 1)])
            .skip((page - 1) * 20)
            .limit(20)
        )
        totals = {
            row["_id"]: row
            for row in self.db.pharmacy_batches.aggregate(
                [
                    {
                        "$match": {
                            "organisation_id": org["_id"],
                            "vendor_id": {"$in": [row["_id"] for row in rows]},
                            "purchase_id": None,
                        }
                    },
                    {
                        "$group": {
                            "_id": "$vendor_id",
                            "receipt_count": {"$sum": 1},
                            "purchase_value": {"$sum": {"$multiply": ["$quantity", "$unit_cost"]}},
                        }
                    },
                ]
            )
        }
        for purchase in self.db.pharmacy_purchases.aggregate(
            [
                {
                    "$match": {
                        "organisation_id": org["_id"],
                        "vendor_id": {"$in": [row["_id"] for row in rows]},
                    }
                },
                {
                    "$group": {
                        "_id": "$vendor_id",
                        "receipt_count": {"$sum": 1},
                        "purchase_value": {"$sum": "$total"},
                    }
                },
            ]
        ):
            old = totals.get(purchase["_id"], {})
            totals[purchase["_id"]] = {
                "receipt_count": old.get("receipt_count", 0) + purchase["receipt_count"],
                "purchase_value": Decimal128(
                    Decimal(str(old.get("purchase_value", 0))) + Decimal(str(purchase["purchase_value"]))
                ),
            }
        return {
            "items": [
                {
                    **public(row),
                    "receipt_count": totals.get(row["_id"], {}).get("receipt_count", 0),
                    "purchase_value": str(totals.get(row["_id"], {}).get("purchase_value", 0)),
                }
                for row in rows
            ],
            "page": page,
            "page_size": 20,
            "total": self.db.pharmacy_vendors.count_documents(query),
        }

    def save(self, principal, data, request_id, target=None):
        from .pharmacy_stock import public

        def action(session):
            org = self.p.guard(principal, "commercial", session, True)
            previous = None
            if target:
                previous = self.db.pharmacy_vendors.find_one(
                    {"_id": identifier(target), "organisation_id": org["_id"]}, session=session
                )
                if not previous:
                    raise HTTPException(404, "Vendor not found")
                if previous["version"] != data.version:
                    raise HTTPException(409, "Vendor changed. Reload before saving.")
            fields = data.model_dump(exclude={"version"})
            name_key = " ".join(data.name.casefold().split())
            if self.db.pharmacy_vendors.find_one(
                {
                    "organisation_id": org["_id"],
                    "name_key": name_key,
                    **({"_id": {"$ne": previous["_id"]}} if previous else {}),
                },
                session=session,
            ):
                raise HTTPException(409, "A vendor with this name already exists. Use or edit that vendor.")
            row = self.p.stamp(
                principal,
                organisation_id=org["_id"],
                name_key=name_key,
                number=previous["number"] if previous else self.p.number(org["_id"], "VEN", session),
                **fields,
            )
            if previous:
                row.update(
                    _id=previous["_id"],
                    created_at=previous["created_at"],
                    created_by=previous["created_by"],
                    version=previous["version"] + 1,
                )
            row = persisted(VendorDocument, **row)
            self.db.pharmacy_vendors.replace_one({"_id": row["_id"]}, row, upsert=True, session=session)
            self.service.audit(
                session,
                "pharmacy.vendor_updated" if previous else "pharmacy.vendor_created",
                principal["user"]["_id"],
                org["_id"],
                row["_id"],
                request_id,
                metadata={"active": row["active"], "version": row["version"]},
            )
            return public(row)

        return self.service.transact(action)
