"""Read-only stock decisions from catalogue, batches and their existing movement ledger."""

import re
from datetime import datetime, timedelta, timezone
from decimal import Decimal

from bson import ObjectId
from fastapi import HTTPException

from .worker_schemas import clinical_today


class StockWorkspace:
    def __init__(self, service):
        self.s, self.db = service, service.db

    def source(self, principal, kind):
        org = principal["membership"]["organisation_id"]
        medicine = kind == "medicine"
        return (
            org,
            self.db.medicines if medicine else self.db.pharmacy_supplies,
            "stock_batches" if medicine else "pharmacy_supply_stock",
            "medicine_id" if medicine else "supply_id",
            "units" if medicine else "remaining",
        )

    def listing(self, principal, kind, search, status, page, page_size):
        org, masters, stocks, link, quantity = self.source(principal, kind)
        today = clinical_today().isoformat()
        soon = (clinical_today() + timedelta(days=90)).isoformat()
        valid = {
            "$and": [
                {"$gt": ["$" + quantity, 0]},
                {"$ne": [{"$ifNull": ["$is_expired", False]}, True]},
                {
                    "$or": [
                        {"$eq": [{"$ifNull": ["$expiry_date", None]}, None]},
                        {"$gte": ["$expiry_date", today]},
                    ]
                },
            ]
        }
        expiring = {
            "$and": [
                valid,
                {"$ne": [{"$ifNull": ["$expiry_date", None]}, None]},
                {"$lte": ["$expiry_date", soon]},
            ]
        }
        base = {"organisation_id": org, **({} if kind == "medicine" else {"kind": kind})}
        pipeline = [
            {"$match": base},
            {
                "$lookup": {
                    "from": stocks,
                    "let": {"master": "$_id"},
                    "pipeline": [
                        {"$match": {"organisation_id": org, "$expr": {"$eq": ["$" + link, "$$master"]}}},
                        {
                            "$group": {
                                "_id": None,
                                "balance": {"$sum": "$" + quantity},
                                "recorded_batches": {"$sum": 1},
                                "available": {"$sum": {"$cond": [valid, "$" + quantity, 0]}},
                                "batches": {"$sum": {"$cond": [valid, 1, 0]}},
                                "expiring": {"$sum": {"$cond": [expiring, "$" + quantity, 0]}},
                                "next_expiry": {
                                    "$min": {
                                        "$cond": [
                                            {
                                                "$and": [
                                                    valid,
                                                    {"$ne": [{"$ifNull": ["$expiry_date", None]}, None]},
                                                ]
                                            },
                                            "$expiry_date",
                                            "9999-12-31",
                                        ]
                                    }
                                },
                                "brands": {"$addToSet": "$brand"},
                                "suppliers": {
                                    "$addToSet": "$" + ("vendor" if kind == "medicine" else "supplier_name")
                                },
                            }
                        },
                    ],
                    "as": "stock",
                }
            },
            {
                "$set": {
                    "stock": {
                        "$ifNull": [
                            {"$arrayElemAt": ["$stock", 0]},
                            {
                                "available": 0,
                                "batches": 0,
                                "expiring": 0,
                                "next_expiry": "9999-12-31",
                                "brands": [],
                                "suppliers": [],
                            },
                        ]
                    }
                }
            },
            {"$set": {"name": "$drug_name_and_dose" if kind == "medicine" else "$name"}},
        ]
        if kind == "medicine":
            pipeline.append(
                {"$match": {"$or": [{"archived_at": None}, {"stock.recorded_batches": {"$gt": 0}}]}}
            )
        filters = []
        if search.strip():
            pattern = {"$regex": re.escape(search.strip()), "$options": "i"}
            filters.append(
                {
                    "$match": {
                        "$or": [
                            {key: pattern} for key in ["name", "brands", "stock.brands", "stock.suppliers"]
                        ]
                    }
                }
            )
        if status != "all":
            filters.append(
                {
                    "$match": {
                        "stock." + ("expiring" if status == "expiring" else "available"): {"$eq": 0}
                        if status == "out"
                        else {"$gt": 0}
                    }
                }
            )
        pipeline.append(
            {
                "$facet": {
                    "summary": [
                        {
                            "$group": {
                                "_id": None,
                                "all": {"$sum": 1},
                                "available": {"$sum": {"$cond": [{"$gt": ["$stock.available", 0]}, 1, 0]}},
                                "expiring": {"$sum": {"$cond": [{"$gt": ["$stock.expiring", 0]}, 1, 0]}},
                                "out": {"$sum": {"$cond": [{"$eq": ["$stock.available", 0]}, 1, 0]}},
                            }
                        }
                    ],
                    "count": filters + [{"$count": "total"}],
                    "items": filters
                    + [
                        {"$sort": {"name": 1, "_id": 1}},
                        {"$skip": (page - 1) * page_size},
                        {"$limit": page_size},
                        {"$project": {"name": 1, "unit": 1, "brands": 1, "stock": 1, "archived_at": 1}},
                    ],
                }
            }
        )
        result = next(masters.aggregate(pipeline))
        rows = []
        for row in result["items"]:
            defaults = (
                self.db.pharmacy_medicine_defaults.find_one(
                    {"organisation_id": org, "medicine_id": row["_id"]}
                )
                if kind == "medicine"
                else None
            )
            stock = row["stock"]
            rows.append(
                {
                    "id": str(row["_id"]),
                    "name": row["name"],
                    "archived": row.get("archived_at") is not None,
                    "unit": (defaults or {}).get("unit") or row.get("unit") or "units",
                    **{key: value for key, value in stock.items() if key != "_id"},
                    "next_expiry": None if stock["next_expiry"] == "9999-12-31" else stock["next_expiry"],
                    "brands": sorted(filter(None, stock["brands"] or row.get("brands", []))),
                }
            )
        return {
            "items": rows,
            "total": result["count"][0]["total"] if result["count"] else 0,
            "summary": (
                {key: value for key, value in result["summary"][0].items() if key != "_id"}
                if result["summary"]
                else {key: 0 for key in ["all", "available", "expiring", "out"]}
            ),
            "as_of": datetime.now(timezone.utc).isoformat(),
            "kind": kind,
        }

    def detail(self, principal, kind, target, page, movement_page, issue_page=1):
        org, masters, stocks, link, quantity = self.source(principal, kind)
        if not ObjectId.is_valid(target):
            raise HTTPException(404, "Stock item not found")
        master = masters.find_one(
            {
                "_id": ObjectId(target),
                "organisation_id": org,
                **({} if kind == "medicine" else {"kind": kind}),
            }
        )
        if not master:
            raise HTTPException(404, "Stock item not found")
        query = {"organisation_id": org, link: master["_id"]}
        batches = []
        today = clinical_today().isoformat()
        for row in (
            self.db[stocks]
            .find(query)
            .sort([("expiry_date", 1), ("created_at", 1), ("_id", 1)])
            .skip((page - 1) * 20)
            .limit(20)
        ):
            expired = bool(row.get("is_expired") or row.get("expiry_date") and row["expiry_date"] < today)
            receipt = (
                self.db.procurements.find_one({"_id": row.get("procurement_id"), "organisation_id": org})
                if kind == "medicine"
                else None
            )
            invoice_id = (receipt or {}).get("source_invoice_id") or row.get("invoice_id")
            invoice = (
                self.db.pharmacy_supplier_invoices.find_one(
                    {"_id": invoice_id, "buyer_id": org}, {"invoice_number": 1}
                )
                if invoice_id
                else None
            )
            batches.append(
                {
                    "id": str(row["_id"]),
                    "batch": row.get("manufacturer_batch") or ("Batch " + str(row.get("number", ""))),
                    "brand": row.get("brand", ""),
                    "available": 0 if expired else row[quantity],
                    "balance": row[quantity],
                    "received": row.get("received_units", row.get("quantity", 0)),
                    "expired": expired,
                    "expiry_date": row.get("expiry_date"),
                    "supplier": row.get("vendor", row.get("supplier_name", "")),
                    "unit_cost": str(
                        (row.get("per_unit_cost") or row["unit_cost"]).to_decimal().quantize(Decimal(".0001"))
                    ),
                    "invoice": invoice["invoice_number"] if invoice else None,
                    "received_at": row["created_at"].isoformat(),
                }
            )
        movement_query = {"organisation_id": org, "medicine_id": master["_id"], "location_kind": "central"}
        movements = []
        if kind == "medicine":
            for row in (
                self.db.stock_movements.find(movement_query)
                .sort([("created_at", -1), ("_id", -1)])
                .skip((movement_page - 1) * 20)
                .limit(20)
            ):
                batch = self.db.stock_batches.find_one({"_id": row["batch_id"], "organisation_id": org}) or {}
                user = self.db.users.find_one({"_id": row["created_by"]}, {"name": 1}) or {}
                movements.append(
                    {
                        "id": str(row["_id"]),
                        "kind": row["kind"],
                        "quantity": row["quantity"],
                        "date": row["effective_date"],
                        "at": row["created_at"].isoformat(),
                        "batch": batch.get("manufacturer_batch") or "Batch " + str(batch.get("number", "")),
                        "recorded_by": user.get("name", "Former staff")
                        if row.get("created_by")
                        else "System",
                    }
                )
        issue_history = {"items": [], "total": 0}
        if kind != "medicine":
            from .supply_tracking import SupplyTracking

            issue_history = SupplyTracking(self.s).history(principal, target, issue_page)
            ledger_query = {"organisation_id": org, "supply_id": master["_id"]}
            pipeline = [
                {"$match": query},
                {
                    "$project": {
                        "_id": 1,
                        "batch_id": "$_id",
                        "kind": {"$literal": "RECEIPT"},
                        "quantity": "$quantity",
                        "created_at": 1,
                        "created_by": 1,
                        "effective_date": {
                            "$dateToString": {
                                "format": "%Y-%m-%d",
                                "date": "$created_at",
                                "timezone": "Asia/Kolkata",
                            }
                        },
                    }
                },
                {"$unionWith": {"coll": "supply_movements", "pipeline": [{"$match": ledger_query}]}},
                {"$sort": {"created_at": -1, "_id": -1}},
                {"$skip": (movement_page - 1) * 20},
                {"$limit": 20},
            ]
            for row in self.db.pharmacy_supply_stock.aggregate(pipeline):
                batch = (
                    self.db.pharmacy_supply_stock.find_one(
                        {"_id": row["batch_id"], "organisation_id": org}, {"manufacturer_batch": 1}
                    )
                    or {}
                )
                user = self.db.users.find_one({"_id": row.get("created_by")}, {"name": 1}) or {}
                movements.append(
                    {
                        "id": str(row["_id"]),
                        "kind": row["kind"],
                        "quantity": row["quantity"],
                        "date": row["effective_date"],
                        "at": row["created_at"].isoformat(),
                        "batch": batch.get("manufacturer_batch") or "Recorded batch",
                        "recorded_by": user.get("name", "Former staff")
                        if row.get("created_by")
                        else "System",
                    }
                )
        available_query = {
            **query,
            quantity: {"$gt": 0},
            "is_expired": {"$ne": True},
            "$or": [{"expiry_date": None}, {"expiry_date": {"$gte": today}}],
        }
        balance = next(
            self.db[stocks].aggregate(
                [
                    {"$match": available_query},
                    {"$group": {"_id": None, "available": {"$sum": "$" + quantity}}},
                ]
            ),
            {"available": 0},
        )
        defaults = (
            self.db.pharmacy_medicine_defaults.find_one(
                {"organisation_id": org, "medicine_id": master["_id"]}
            )
            if kind == "medicine"
            else None
        )
        return {
            "name": master.get("drug_name_and_dose", master.get("name")),
            "available_units": balance["available"],
            "unit": (defaults or {}).get("unit") or master.get("unit") or "units",
            "as_of": datetime.now(timezone.utc).isoformat(),
            "batches": batches,
            "issues": issue_history["items"],
            "issue_total": issue_history["total"],
            "batch_total": self.db[stocks].count_documents(query),
            "movements": movements,
            "movement_total": self.db.stock_movements.count_documents(movement_query)
            if kind == "medicine"
            else self.db[stocks].count_documents(query)
            + self.db.supply_movements.count_documents({"organisation_id": org, "supply_id": master["_id"]}),
            "kind": kind,
        }
