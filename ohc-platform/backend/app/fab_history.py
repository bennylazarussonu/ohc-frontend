"""Read-only FAB inventory/event/visit exports use immutable batch and handler snapshots."""

from datetime import datetime, time, timedelta, timezone

from bson import ObjectId
from fastapi import HTTPException
from pymongo.read_concern import ReadConcern

from .exports import xlsx
from .fab import FAB, public_visit


def public_event(record):
    return {
        "id": str(record["_id"]),
        "batch_id": str(record["batch_id"]),
        "visit_id": str(record["visit_id"]) if record["visit_id"] else None,
        **{
            key: record[key]
            for key in [
                "kind",
                "effective_date",
                "previous_quantity",
                "final_quantity",
                "stock",
                "zone",
                "handler",
                "reason",
            ]
        },
        "quantity": abs(record["quantity"]),
        "signed_quantity": record["quantity"],
        "recorded_at": record["created_at"].isoformat(timespec="milliseconds"),
    }


class FABHistory:
    def __init__(self, service):
        self.service, self.db, self.fab = service, service.db, FAB(service)

    def history(self, principal, target, data, export=False):
        def action(session):
            zone = self.fab.zone(principal, target, session, include_deleted=True)
            query = {**self.fab.query(principal), "zone_id": zone["_id"]}
            if data.visit_id:
                visit = self.db.fab_visits.find_one(
                    {**query, "_id": ObjectId(data.visit_id)}, session=session
                )
                if not visit:
                    raise HTTPException(404, "FAB visit not found in this zone")
                query["_id" if data.kind == "visits" else "visit_id"] = visit["_id"]
            if data.kind != "visits":
                kinds = {
                    "allocations": ["FAB_ALLOCATION"],
                    "consumption": ["FAB_CONSUMPTION"],
                    "adjustments": ["FAB_ADJUSTMENT", "FAB_ZONE_REMOVAL", "EXPIRY"],
                }
                if data.kind in kinds:
                    query["kind"] = {"$in": kinds[data.kind]}
                if data.date_from or data.date_to:
                    query["effective_date"] = {}
                    if data.date_from:
                        query["effective_date"]["$gte"] = data.date_from.isoformat()
                    if data.date_to:
                        query["effective_date"]["$lte"] = data.date_to.isoformat()
                collection, project = self.db.fab_events, public_event
            else:
                if data.date_from or data.date_to:
                    query["created_at"] = {}
                    local = timezone(timedelta(hours=5, minutes=30))
                    if data.date_from:
                        if data.date_from.year < 1900:
                            raise HTTPException(422, "Visit history dates must be1900 or later")
                        query["created_at"]["$gte"] = datetime.combine(data.date_from, time.min, tzinfo=local)
                    if data.date_to:
                        if data.date_to.year < 1900:
                            raise HTTPException(422, "Visit history dates must be1900 or later")
                        query["created_at"]["$lte"] = datetime.combine(data.date_to, time.max, tzinfo=local)
                collection, project = self.db.fab_visits, public_visit
            cursor = collection.find(query, session=session).sort([("created_at", -1), ("_id", -1)])
            if export:
                records = list(cursor.limit(10001))
                if len(records) > 10000:
                    raise HTTPException(422, "Export supports up to10000 records. Narrow the history dates.")
                if data.kind == "visits":
                    visit_ids = [record["_id"] for record in records]
                    events = list(
                        self.db.fab_events.find(
                            {
                                **self.fab.query(principal),
                                "zone_id": zone["_id"],
                                "visit_id": {"$in": visit_ids},
                            },
                            session=session,
                        )
                        .sort([("created_at", 1), ("_id", 1)])
                        .limit(10001)
                    )
                    if len(events) + len(records) > 10000:
                        raise HTTPException(
                            422,
                            "Export supports up to10000 visits and activity rows. Narrow the history dates.",
                        )
                    by_visit = {}
                    for event in events:
                        by_visit.setdefault(event["visit_id"], []).append(public_event(event))
                    return [
                        {**project(record), "activity": by_visit.get(record["_id"], [])} for record in records
                    ]
                return [project(record) for record in records]
            records = cursor.skip((data.page - 1) * data.page_size).limit(data.page_size)
            return {
                "items": [project(record) for record in records],
                "total": collection.count_documents(query, session=session),
                "page": data.page,
                "page_size": data.page_size,
                "kind": data.kind,
                "zone_name": zone["zone_name"],
                "zone_deleted": zone["deleted_at"] is not None,
            }

        result = self.service.transact(action, read_concern=ReadConcern("snapshot"))
        if not export:
            return result
        if data.kind == "visits":
            return xlsx(
                [
                    "Visit",
                    "Zone",
                    "Status",
                    "Started",
                    "Started By",
                    "Closed",
                    "Closed By",
                    "Kind",
                    "Medicine",
                    "Brand",
                    "Quantity",
                    "Signed Change",
                    "Reason",
                ],
                [
                    [
                        row["number"],
                        row["zone"]["name"],
                        row["status"],
                        row["started_at"],
                        row["started_by"]["name"],
                        row["closed_at"],
                        (row["closed_by"] or {}).get("name", ""),
                        event["kind"] if event else "VISIT",
                        event["stock"]["item_name"] if event else "",
                        event["stock"]["brand"] if event else "",
                        event["quantity"] if event else "",
                        event["signed_quantity"] if event else "",
                        event["reason"] if event else "",
                    ]
                    for row in result
                    for event in [None, *row["activity"]]
                ],
            )
        return xlsx(
            [
                "Date",
                "Kind",
                "Medicine",
                "Source",
                "Brand",
                "Quantity",
                "Signed Change",
                "Previous",
                "Final",
                "Expiry",
                "Cost per Unit",
                "Handler",
                "Reason",
                "Zone",
                "Visit ID",
            ],
            [
                [
                    row["effective_date"],
                    row["kind"],
                    row["stock"]["item_name"],
                    row["stock"]["source_type"],
                    row["stock"]["brand"],
                    row["quantity"],
                    row["signed_quantity"],
                    row["previous_quantity"],
                    row["final_quantity"],
                    row["stock"]["expiry_date"],
                    row["stock"]["per_unit_cost"],
                    row["handler"]["name"],
                    row["reason"],
                    row["zone"]["name"],
                    row["visit_id"] or "",
                ]
                for row in result
            ],
        )

    def inventory_export(self, principal, target):
        data = self.fab.inventory(principal, target)
        rows = []
        for medicine in data["inventory"]:
            for batch in medicine["batches"]:
                rows.append(
                    [
                        data["zone"]["zone_name"],
                        batch["number"],
                        batch["item_name"],
                        batch["source_type"],
                        batch["brand"],
                        batch["expiry_date"],
                        batch["quantity"],
                        batch["available_quantity"],
                        batch["per_unit_cost"],
                        "Expired" if batch["is_expired"] else "Current",
                    ]
                )
        return xlsx(
            [
                "Zone",
                "Batch",
                "Medicine",
                "Source",
                "Brand",
                "Expiry",
                "Quantity",
                "Usable Quantity",
                "Cost per Unit",
                "Status",
            ],
            rows,
        )
