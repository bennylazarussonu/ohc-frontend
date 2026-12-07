"""Current clinical work and today's activity, scoped to one OHC snapshot."""

from datetime import datetime, timedelta, timezone

from pymongo.read_concern import ReadConcern

from .access_control import allows, is_configured
from .worker_schemas import clinical_today


def validity_expression():
    def parsed(field):
        return {
            "$dateFromString": {
                "dateString": "$" + field,
                "format": "%Y-%m-%d",
                "onError": None,
                "onNull": None,
            }
        }

    return {
        "$ifNull": [
            parsed("id_valid_until"),
            {"$dateAdd": {"startDate": parsed("last_id_renewal_date"), "unit": "month", "amount": 3}},
        ]
    }


class DashboardOverview:
    def __init__(self, service):
        self.service, self.db = service, service.db

    def read(self, principal):
        org = principal["membership"]["organisation_id"]
        can_review = principal["membership"]["role"] in {"ADMIN", "DOCTOR"}
        day = clinical_today()
        today = day.isoformat()
        midnight = datetime.combine(day, datetime.min.time(), timezone.utc)
        due_until = midnight + timedelta(days=5)
        as_of = datetime.now(timezone.utc).isoformat()

        def action(session):
            scope = {"organisation_id": org}
            waiting = {**scope, "status": "For Consultation"}
            ready = {**scope, "status": "On-Going", "vitals_status": "Done", "vision_status": "Done"}
            station_pending = {
                **scope,
                "status": "On-Going",
                "$or": [{"vitals_status": {"$ne": "Done"}}, {"vision_status": {"$ne": "Done"}}],
            }

            def count(collection, query):
                return self.db[collection].count_documents(query, session=session)

            def rows(collection, query, person, field, reverse=False):
                projection = {
                    "number": 1,
                    field: 1,
                    "status": 1,
                    "created_at": 1,
                    person + ".name": 1,
                    person + ".employee_id": 1,
                }
                if collection == "opd":
                    projection["treating_doctor.name"] = 1
                records = (
                    self.db[collection]
                    .find(query, projection, session=session)
                    .sort([(field, -1 if reverse else 1), ("created_at", -1 if reverse else 1), ("_id", 1)])
                    .limit(5)
                )
                return [
                    {
                        "id": str(r["_id"]),
                        "number": r["number"],
                        "name": r.get(person, {}).get("name", ""),
                        "employee_id": r.get(person, {}).get("employee_id", ""),
                        "date": r.get(field),
                        "status": r.get("status"),
                        "doctor": r.get("treating_doctor", {}).get("name", ""),
                        "created_at": r["created_at"].isoformat() if r.get("created_at") else None,
                    }
                    for r in records
                ]

            workers = list(
                self.db.workers.aggregate(
                    [
                        {"$match": {**scope, "deleted_at": None}},
                        {"$project": {"name": 1, "employee_id": 1, "expiry": validity_expression()}},
                        {
                            "$facet": {
                                "counts": [
                                    {
                                        "$group": {
                                            "_id": None,
                                            "total": {"$sum": 1},
                                            "expired": {
                                                "$sum": {
                                                    "$cond": [
                                                        {
                                                            "$and": [
                                                                {"$ne": ["$expiry", None]},
                                                                {"$lt": ["$expiry", midnight]},
                                                            ]
                                                        },
                                                        1,
                                                        0,
                                                    ]
                                                }
                                            },
                                            "due_soon": {
                                                "$sum": {
                                                    "$cond": [
                                                        {
                                                            "$and": [
                                                                {"$gte": ["$expiry", midnight]},
                                                                {"$lte": ["$expiry", due_until]},
                                                            ]
                                                        },
                                                        1,
                                                        0,
                                                    ]
                                                }
                                            },
                                            "not_recorded": {
                                                "$sum": {"$cond": [{"$eq": ["$expiry", None]}, 1, 0]}
                                            },
                                        }
                                    }
                                ],
                                "items": [
                                    {"$match": {"expiry": {"$ne": None, "$lte": due_until}}},
                                    {"$sort": {"expiry": 1, "_id": 1}},
                                    {"$limit": 5},
                                ],
                            }
                        },
                    ],
                    session=session,
                )
            )[0]
            validity = (
                workers["counts"][0]
                if workers["counts"]
                else {"total": 0, "expired": 0, "due_soon": 0, "not_recorded": 0}
            )
            validity.pop("_id", None)
            validity["active"] = validity["total"] - validity["expired"] - validity["not_recorded"]
            renewal_rows = [
                {
                    "id": str(r["_id"]),
                    "name": r.get("name", ""),
                    "employee_id": r.get("employee_id", ""),
                    "valid_until": r["expiry"].date().isoformat(),
                    "status": "Expired" if r["expiry"] < midnight else "Due soon",
                }
                for r in workers["items"]
            ]
            result = {
                "business_date": today,
                "as_of": as_of,
                "scope": "ohc",
                "can_review": can_review,
                "today": {
                    "opd_completed": count("opd", {**scope, "encounter_date": today, "status": "Finished"}),
                    "opd_registered": count("opd", {**scope, "encounter_date": today}),
                    "examinations": count("preemployment", {**scope, "date_of_examination": today}),
                    "renewals": count("renewals", {**scope, "date_of_renewal": today}),
                },
                "workers": validity,
                "queues": {
                    "consultations": {
                        "total": count("opd", waiting),
                        "items": rows("opd", waiting, "worker", "encounter_date") if can_review else [],
                    },
                    "fitness": {
                        "total": count("preemployment", ready),
                        "items": rows("preemployment", ready, "candidate", "date_of_examination"),
                        "stations_pending": count("preemployment", station_pending),
                    },
                    "renewals": {"total": validity["expired"] + validity["due_soon"], "items": renewal_rows},
                },
                "recent": rows("opd", {**scope, "status": "Finished"}, "worker", "encounter_date", True)
                if can_review
                else [],
            }
            if is_configured(principal['membership']):
                for permission, queue, metrics in [
                    ('opd:read', 'consultations', ['opd_completed', 'opd_registered']),
                    ('preemployment:read', 'fitness', ['examinations']),
                    ('renewals:read', 'renewals', ['renewals']),
                ]:
                    if not allows(principal, permission):
                        result['queues'][queue] = {'total': 0, 'items': [], **({'stations_pending': 0} if queue == 'fitness' else {})}
                        for metric in metrics:
                            result['today'][metric] = 0
                if not allows(principal, 'workers:read'):
                    result['workers'] = dict.fromkeys(result['workers'], 0)
                    result['queues']['renewals'] = {'total': 0, 'items': []}
                if not allows(principal, 'opd:read'):
                    result['recent'] = []
                result['can_review'] = allows(principal, 'opd:consult')
            return result

        return self.service.transact(action, read_concern=ReadConcern("snapshot"))
