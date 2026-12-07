"""Clinical date-only summaries and minimal record drill-down in scoped snapshots."""

from datetime import datetime, timedelta, timezone

from pymongo.read_concern import ReadConcern

from .access_control import allows, is_configured, require_action
from .worker_schemas import clinical_today

SOURCES = {
    "preemployment": ("preemployment", "date_of_examination", "candidate"),
    "idrenewal": ("renewals", "date_of_renewal", "worker"),
    "opd": ("opd", "encounter_date", "worker"),
}


class Dashboard:
    def __init__(self, service):
        self.service, self.db = service, service.db

    def report(self, principal, query):
        org = principal["membership"]["organisation_id"]
        start, end = query.date_from.isoformat(), query.date_to.isoformat()
        today = clinical_today()
        days = [
            (query.date_from + timedelta(days=i)).isoformat()
            for i in range((query.date_to - query.date_from).days + 1)
        ]

        def action(session):
            summary = {
                "preemployment": {"total": 0, "ongoing": 0, "ready": 0, "fit": 0, "unfit": 0, "cancelled": 0},
                "renewals": 0,
                "opd": {"total": 0, "finished": 0, "for_consultation": 0},
            }
            trends = {}
            for kind, (collection, field, _) in SOURCES.items():
                permission = 'renewals:read' if kind == 'idrenewal' else kind + ':read'
                if is_configured(principal['membership']) and not allows(principal, permission):
                    trends[kind] = [{'date': day, 'count': 0} for day in days]
                    continue
                rows = self.db[collection].aggregate(
                    [
                        {"$match": {"organisation_id": org, field: {"$gte": start, "$lte": end}}},
                        {
                            "$group": {
                                "_id": {
                                    "day": "$" + field,
                                    "status": "$status",
                                    "ready": {
                                        "$and": [
                                            {"$eq": ["$vitals_status", "Done"]},
                                            {"$eq": ["$vision_status", "Done"]},
                                        ]
                                    },
                                },
                                "count": {"$sum": 1},
                            }
                        },
                    ],
                    session=session,
                )
                totals = {day: 0 for day in days}
                for row in rows:
                    state, count = row["_id"], row["count"]
                    totals[state["day"]] += count
                    if kind == "idrenewal":
                        summary["renewals"] += count
                        continue
                    target = summary[kind]
                    target["total"] += count
                    if kind == "preemployment":
                        label = {
                            "On-Going": "ongoing",
                            "Declared Fit": "fit",
                            "Declared Unfit": "unfit",
                            "Cancelled": "cancelled",
                        }.get(state.get("status"))
                        if label:
                            target[label] += count
                        if label == "ongoing" and state["ready"]:
                            target["ready"] += count
                    else:
                        label = {"Finished": "finished", "For Consultation": "for_consultation"}.get(
                            state.get("status")
                        )
                        if label:
                            target[label] += count
                trends[kind] = [{"date": day, "count": count} for day, count in totals.items()]
            # Calendar dates are represented at UTC midnight solely for Mongo date arithmetic.
            # The comparison day itself is the organisation's clinical business date.
            parsed_renewal = {
                "$dateFromString": {
                    "dateString": "$last_id_renewal_date",
                    "format": "%Y-%m-%d",
                    "onError": None,
                    "onNull": None,
                }
            }
            validity = {
                "$ifNull": [
                    {
                        "$dateFromString": {
                            "dateString": "$id_valid_until",
                            "format": "%Y-%m-%d",
                            "onError": None,
                            "onNull": None,
                        }
                    },
                    {"$dateAdd": {"startDate": parsed_renewal, "unit": "month", "amount": 3}},
                ]
            }
            workers = {"active": 0, "expired": 0, "not_recorded": 0, "as_of": today.isoformat()}
            for row in self.db.workers.aggregate(
                [
                    {"$match": {"organisation_id": org, "deleted_at": None}},
                    {"$project": {"validity": validity}},
                    {
                        "$group": {
                            "_id": {
                                "$cond": [
                                    {"$eq": ["$validity", None]},
                                    "not_recorded",
                                    {
                                        "$cond": [
                                            {
                                                "$gte": [
                                                    "$validity",
                                                    datetime.combine(
                                                        today, datetime.min.time(), timezone.utc
                                                    ),
                                                ]
                                            },
                                            "active",
                                            "expired",
                                        ]
                                    },
                                ]
                            },
                            "count": {"$sum": 1},
                        }
                    },
                ],
                session=session,
            ):
                workers[row["_id"]] = row["count"]
            if is_configured(principal['membership']) and not allows(principal, 'workers:read'):
                workers = {**dict.fromkeys(workers, 0), 'as_of': today.isoformat()}
            return {"date_from": start, "date_to": end, "workers": workers, "trends": trends, **summary}

        return self.service.transact(action, read_concern=ReadConcern("snapshot"))

    def records(self, principal, query):
        require_action(principal, 'renewals:read' if query.kind == 'idrenewal' else 'opd:reports' if query.kind == 'opd' else query.kind + ':read')
        collection, field, person = SOURCES[query.kind]
        match = {"organisation_id": principal["membership"]["organisation_id"], field: query.date.isoformat()}

        def action(session):
            source = self.db[collection]
            total = source.count_documents(match, session=session)
            rows = (
                source.find(
                    match,
                    {"number": 1, field: 1, "status": 1, person + ".name": 1, person + ".employee_id": 1},
                    session=session,
                )
                .sort([("number", -1), ("_id", -1)])
                .skip((query.page - 1) * query.page_size)
                .limit(query.page_size)
            )
            return {
                "total": total,
                "page": query.page,
                "page_size": query.page_size,
                "changed_since_chart": query.expected_count is not None and total != query.expected_count,
                "items": [
                    {
                        "id": str(row["_id"]),
                        "number": row["number"],
                        "name": row.get(person, {}).get("name", ""),
                        "employee_id": row.get(person, {}).get("employee_id", ""),
                        "date": row[field],
                        "status": row.get("status", "Done"),
                    }
                    for row in rows
                ],
            }

        return self.service.transact(action, read_concern=ReadConcern("snapshot"))
