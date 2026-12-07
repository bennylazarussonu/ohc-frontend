"""Central stock balances from immutable signed movements, never mutable stock quantities."""

import hashlib
import re
from datetime import datetime, timedelta, timezone

from fastapi import HTTPException
from pymongo.read_concern import ReadConcern

from .exports import xlsx


class Balances:
    def __init__(self, service):
        self.service, self.db = service, service.db

    def pipelines(self, principal, data):
        start, end = data.date_from.isoformat(), data.date_to.isoformat()
        dates = [
            (data.date_from + timedelta(days=offset)).isoformat()
            for offset in range((data.date_to - data.date_from).days + 1)
        ]
        during = {"$gte": ["$effective_date", start]}
        receive = {"$eq": ["$kind", "RECEIPT"]}
        dispense = {"$in": ["$kind", ["DISPENSE", "CONSUMED_ADJUSTMENT"]]}
        negative = {"$multiply": [-1, "$quantity"]}
        sums = {
            "opening_units": {"$sum": {"$cond": [{"$lt": ["$effective_date", start]}, "$quantity", 0]}},
            "procured_units": {"$sum": {"$cond": [{"$and": [during, receive]}, "$quantity", 0]}},
            "dispensed_units": {"$sum": {"$cond": [{"$and": [during, dispense]}, negative, 0]}},
            "consumed_adjustment_units": {
                "$sum": {
                    "$cond": [{"$and": [during, {"$eq": ["$kind", "CONSUMED_ADJUSTMENT"]}]}, negative, 0]
                }
            },
            "other_units": {
                "$sum": {
                    "$cond": [
                        {
                            "$and": [
                                during,
                                {
                                    "$not": [
                                        {"$in": ["$kind", ["RECEIPT", "DISPENSE", "CONSUMED_ADJUSTMENT"]]}
                                    ]
                                },
                            ]
                        },
                        "$quantity",
                        0,
                    ]
                }
            },
            "closing_units": {"$sum": "$quantity"},
        }
        for index, day in enumerate(dates):
            sums[f"day{index}"] = {
                "$sum": {"$cond": [{"$and": [dispense, {"$eq": ["$effective_date", day]}]}, negative, 0]}
            }
        org = principal["membership"]["organisation_id"]
        base = [
            {"$match": {"organisation_id": org, "location_kind": "central", "effective_date": {"$lte": end}}},
            {"$group": {"_id": {"batch_id": "$batch_id", "medicine_id": "$medicine_id"}, **sums}},
            {
                "$lookup": {
                    "from": "stock_batches",
                    "let": {"batch": "$_id.batch_id", "medicine": "$_id.medicine_id"},
                    "pipeline": [
                        {
                            "$match": {
                                "organisation_id": org,
                                "$expr": {
                                    "$and": [
                                        {"$eq": ["$_id", "$$batch"]},
                                        {"$eq": ["$medicine_id", "$$medicine"]},
                                    ]
                                },
                            }
                        },
                        {"$project": {"item_name": 1}},
                    ],
                    "as": "batch",
                }
            },
        ]
        rows = [*base, {"$unwind": "$batch"}]
        if data.search.strip():
            rows.append(
                {"$match": {"batch.item_name": {"$regex": re.escape(data.search.strip()), "$options": "i"}}}
            )
        rows.extend(
            [
                {
                    "$group": {
                        "_id": {"medicine_id": "$_id.medicine_id", "name": "$batch.item_name"},
                        **{key: {"$sum": f"${key}"} for key in sums},
                    }
                },
                {"$sort": {"_id.name": 1, "_id.medicine_id": 1}},
            ]
        )
        return dates, base, rows, list(sums)

    @staticmethod
    def public(row, dates):
        medicine_id, name = str(row["_id"]["medicine_id"]), row["_id"]["name"]
        return {
            "id": medicine_id + ":" + hashlib.sha256(name.encode()).hexdigest()[:16],
            "medicine_id": medicine_id,
            "medicine_name": name,
            **{
                key: row[key]
                for key in [
                    "opening_units",
                    "procured_units",
                    "dispensed_units",
                    "consumed_adjustment_units",
                    "other_units",
                    "closing_units",
                ]
            },
            "daily": {day: row[f"day{index}"] for index, day in enumerate(dates)},
        }

    def report(self, principal, data, *, export=False):
        dates, base, pipeline, fields = self.pipelines(principal, data)

        def action(session):
            # Refuse to drop a missing/cross-tenant historical batch from the balance.
            invalid = next(
                self.db.stock_movements.aggregate(
                    [*base, {"$match": {"batch.0": {"$exists": False}}}, {"$limit": 1}], session=session
                ),
                None,
            )
            if invalid:
                raise HTTPException(
                    409,
                    "A stock movement has a missing or mismatched batch. Ask an administrator to review ledger integrity.",
                )
            if export:
                found = list(
                    self.db.stock_movements.aggregate([*pipeline, {"$limit": 10001}], session=session)
                )
                if len(found) > 10000:
                    raise HTTPException(
                        422, "Excel supports up to 10000 matching rows. Narrow the medicine search."
                    )
                return [self.public(row, dates) for row in found]
            totals = {key: {"$sum": f"${key}"} for key in fields if not key.startswith("day")}
            result = next(
                self.db.stock_movements.aggregate(
                    [
                        *pipeline,
                        {
                            "$facet": {
                                "items": [
                                    {"$skip": (data.page - 1) * data.page_size},
                                    {"$limit": data.page_size},
                                ],
                                "totals": [
                                    {
                                        "$group": {
                                            "_id": None,
                                            "medicines": {"$sum": 1},
                                            "has_other_movements": {
                                                "$max": {"$cond": [{"$ne": ["$other_units", 0]}, 1, 0]}
                                            },
                                            **totals,
                                        }
                                    }
                                ],
                            }
                        },
                    ],
                    session=session,
                )
            )
            total = (
                result["totals"][0] if result["totals"] else {"medicines": 0, **{key: 0 for key in totals}}
            )
            return {
                "mode": data.mode,
                "date_from": data.date_from.isoformat(),
                "date_to": data.date_to.isoformat(),
                "search": data.search.strip(),
                "dates": dates,
                "generated_at": datetime.now(timezone.utc).isoformat(),
                "items": [self.public(row, dates) for row in result["items"]],
                "totals": {
                    key: value for key, value in total.items() if key not in ["_id", "has_other_movements"]
                },
                "has_other_movements": bool(total.get("has_other_movements")),
                "total": total["medicines"],
                "page": data.page,
                "page_size": data.page_size,
            }

        result = self.service.transact(action, read_concern=ReadConcern("snapshot"))
        if not export:
            return result
        other = any(row["other_units"] for row in result)
        adjusted = any(row["consumed_adjustment_units"] for row in result)
        headers = ["Item Name", "Opening Balance", "Procured Units"]
        if data.mode == "range":
            headers += dates
        headers += (
            ["Dispensed Units"]
            + (["Consumed Adjustments (included in Dispensed)"] if adjusted else [])
            + (["Other Movements"] if other else [])
            + ["Closing Balance"]
        )
        rows = []
        for row in result:
            values = [row["medicine_name"], row["opening_units"], row["procured_units"]]
            if data.mode == "range":
                values += [row["daily"][day] for day in dates]
            values += (
                [row["dispensed_units"]]
                + ([row["consumed_adjustment_units"]] if adjusted else [])
                + ([row["other_units"]] if other else [])
                + [row["closing_units"]]
            )
            rows.append(values)
        return xlsx(headers, rows)
