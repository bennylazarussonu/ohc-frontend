"""Date-range balances and recorded usage by stock location."""
from datetime import date
from typing import Literal

from bson import ObjectId
from fastapi import HTTPException
from pydantic import Field, model_validator
from pymongo.errors import PyMongoError
from pymongo.read_concern import ReadConcern

from .access_control import require_action
from .schemas import Input
from .worker_schemas import clinical_today


CENTRAL = {"id": "central", "name": "OHC Dispensary"}
STOCK_IN = ["RECEIPT", "FAB_OPENING", "FAB_ALLOCATION", "FAB_RETURN", "PRESCRIPTION_RETURN", "SUPPLY_RETURN"]
STOCK_OUT = ["DISPENSE", "FAB_ALLOCATION", "FAB_RETURN", "FAB_CONSUMPTION", "CONSUMED_ADJUSTMENT", "SUPPLY_ISSUE"]
DISPENSING = ["DISPENSE", "PRESCRIPTION_RETURN"]
SITE_USE = ["FAB_CONSUMPTION", "CONSUMED_ADJUSTMENT"]


class StockReportQuery(Input):
    date_from: date
    date_to: date
    location: str = Field(default="central", pattern=r"^(central|all|[0-9a-f]{24})$")
    report: Literal["balance", "usage"] = "balance"
    page: int = Field(default=1, ge=1, le=100000)
    page_size: int = Field(default=25, ge=1, le=100)

    @model_validator(mode="after")
    def dates(self):
        if self.date_from > self.date_to:
            raise ValueError("The start date must be on or before the end date")
        if self.date_to > clinical_today():
            raise ValueError("Choose an end date on or before today")
        return self


def match_lookup(collection, local, field, org, alias, projection):
    return {"$lookup": {
        "from": collection, "localField": local, "foreignField": field,
        "pipeline": [{"$match": {"organisation_id": org}}, {"$project": projection}],
        "as": alias,
    }}


class StockReports:
    def __init__(self, service):
        self.db = service.db

    def locations(self, principal):
        require_action(principal, "reports:read")
        org = principal["membership"]["organisation_id"]
        rows = self.db.fab_zones.find(
            {"organisation_id": org},
            {"zone_name": 1, "destination_type": 1, "deleted_at": 1, "archived_at": 1},
        ).sort([("zone_name", 1), ("_id", 1)])
        return [CENTRAL, *({
            "id": str(row["_id"]),
            "name": (f"First Aid Box · {row['zone_name']}"
                     if row.get("destination_type", "first_aid_box") == "first_aid_box" else row["zone_name"]),
            "inactive": bool(row.get("deleted_at") or row.get("archived_at")),
        } for row in rows)]

    def pipeline(self, org, query, locations):
        start, end = query.date_from.isoformat(), query.date_to.isoformat()
        central = {"location_kind": "central"}
        if query.location == "central":
            location_filter = central
        elif query.location == "all":
            location_filter = {"$or": [central, {"location_kind": "zone", "zone_id": {
                "$in": [ObjectId(row["id"]) for row in locations if row["id"] != "central"],
            }}]}
        else:
            location_filter = {"location_kind": "zone", "zone_id": ObjectId(query.location)}
        scope = {"organisation_id": org, "effective_date": {"$lte": end}, **location_filter}
        if query.report == "usage":
            scope["effective_date"]["$gte"] = start
            scope["kind"] = {"$in": DISPENSING + SITE_USE}
        pipeline = [
            {"$match": scope},
            {"$project": {"batch_id": 1, "effective_date": 1, "kind": 1, "quantity": 1, "stock_id": "$medicine_id",
                          "zone": {"$cond": [{"$eq": ["$location_kind", "zone"]}, "$zone_id", None]},
                          "supply": {"$literal": False}, "unit": {"$literal": None}}},
        ]
        if query.report == "balance" and query.location in ("central", "all"):
            # Supply receipts keep their original quantity even after an issue. The
            # balance is reconstructed from that quantity and signed issue/return events.
            pipeline.extend([
                {"$unionWith": {"coll": "pharmacy_supply_stock", "pipeline": [
                    {"$match": {"organisation_id": org}},
                    {"$project": {"batch_id": "$_id", "stock_id": "$supply_id", "quantity": 1, "unit": 1,
                                  "kind": {"$literal": "RECEIPT"}, "zone": {"$literal": None},
                                  "supply": {"$literal": True}, "effective_date": {"$dateToString": {
                                      "format": "%Y-%m-%d", "date": "$created_at", "timezone": "Asia/Kolkata",
                                  }}}},
                    {"$match": {"effective_date": {"$type": "string", "$lte": end}}},
                ]}},
                {"$unionWith": {"coll": "supply_movements", "pipeline": [
                    {"$match": {"organisation_id": org, "effective_date": {"$lte": end}}},
                    match_lookup("pharmacy_supply_stock", "batch_id", "_id", org, "batch", {"unit": 1}),
                    {"$project": {"batch_id": 1, "effective_date": 1, "kind": 1, "quantity": 1, "stock_id": "$supply_id",
                                  "zone": {"$literal": None}, "supply": {"$literal": True},
                                  "unit": {"$ifNull": [{"$arrayElemAt": ["$batch.unit", 0]}, None]}}},
                ]}},
            ])
        during = {"$gte": ["$effective_date", start]}
        inward = {"$and": [{"$gt": ["$quantity", 0]}, {"$in": ["$kind", STOCK_IN]}]}
        outward = {"$and": [{"$lt": ["$quantity", 0]}, {"$in": ["$kind", STOCK_OUT]}]}
        negated = {"$multiply": ["$quantity", -1]}

        def period_sum(kind, value):
            return {"$sum": {"$cond": [{"$and": [during, kind]}, value, 0]}}

        pipeline.extend([
            {"$group": {
                "_id": {"zone": "$zone", "id": "$stock_id", "supply": "$supply", "unit": "$unit"},
                "batch_id": {"$first": "$batch_id"},
                "opening_units": {"$sum": {"$cond": [during, 0, "$quantity"]}},
                "stock_in_units": period_sum(inward, "$quantity"),
                "stock_out_units": period_sum(outward, negated),
                "adjustment_units": period_sum({"$not": [{"$or": [inward, outward]}]}, "$quantity"),
                "closing_units": {"$sum": "$quantity"},
                "net_dispensed_units": period_sum({"$in": ["$kind", DISPENSING]}, negated),
                "site_used_units": period_sum({"$in": ["$kind", SITE_USE]}, negated),
                "events_in_period": {"$sum": {"$cond": [during, 1, 0]}},
            }},
            {"$match": {"$or": [{"opening_units": {"$ne": 0}}, {"events_in_period": {"$gt": 0}}]}},
            match_lookup("medicines", "_id.id", "_id", org, "medicine", {"drug_name_and_dose": 1}),
            match_lookup("pharmacy_supplies", "_id.id", "_id", org, "supply", {"name": 1}),
            match_lookup("stock_batches", "batch_id", "_id", org, "central_batch", {"item_name": 1}),
            match_lookup("fab_batches", "batch_id", "_id", org, "zone_batch", {"item_name": 1}),
            match_lookup("pharmacy_supply_stock", "batch_id", "_id", org, "supply_batch", {"name": 1}),
            {"$set": {"name": {"$cond": ["$_id.supply",
                {"$ifNull": [{"$arrayElemAt": ["$supply.name", 0]}, {"$arrayElemAt": ["$supply_batch.name", 0]}, None]},
                {"$ifNull": [{"$arrayElemAt": ["$medicine.drug_name_and_dose", 0]},
                             {"$arrayElemAt": ["$central_batch.item_name", 0]}, {"$arrayElemAt": ["$zone_batch.item_name", 0]}, None]},
            ]}}},
            {"$sort": {"_id.zone": 1, "name": 1, "_id.id": 1, "_id.supply": 1, "_id.unit": 1}},
            {"$facet": {
                "items": [{"$skip": (query.page - 1) * query.page_size}, {"$limit": query.page_size}],
                "total": [{"$count": "count"}],
            }},
        ])
        return pipeline

    def report(self, principal, query):
        locations = self.locations(principal)
        if query.location != "all" and query.location not in {row["id"] for row in locations}:
            raise HTTPException(404, "Stock location not found")
        org = principal["membership"]["organisation_id"]
        try:
            # Snapshot reads keep the supply receipts and movements consistent
            # without a write transaction. MongoDB disallows $unionWith in transactions.
            movements = self.db.stock_movements.with_options(read_concern=ReadConcern("snapshot"))
            result = next(movements.aggregate(self.pipeline(org, query, locations), maxTimeMS=20000))
        except PyMongoError:
            raise HTTPException(503, "The stock report is unavailable. Try again.") from None
        fields = ("opening_units", "stock_in_units", "stock_out_units", "adjustment_units", "closing_units",
                  "net_dispensed_units", "site_used_units")
        rows = []
        for item in result["items"]:
            key = item["_id"]
            location = str(key["zone"]) if key["zone"] else "central"
            stock_id = str(key["id"])
            unit = key.get("unit")
            rows.append({
                "id": f"{location}:{'supply' if key['supply'] else 'medicine'}:{stock_id}:{unit or ''}",
                "location_id": location, "item_name": item["name"] or f"Item {stock_id[-8:]}",
                "unit": unit, **{field: item[field] for field in fields},
            })
        return {"items": rows, "total": result["total"][0]["count"] if result["total"] else 0}
