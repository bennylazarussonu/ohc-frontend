"""Idempotent scheduled jobs. Read-time validity remains authoritative during downtime."""

import asyncio
import logging
from datetime import datetime, timedelta, timezone

from starlette.concurrency import run_in_threadpool

from .id_validity import valid_until
from .worker_schemas import clinical_today


def expire_worker_ids(service):
    today = clinical_today()
    candidates = service.db.workers.find(
        {
            "deleted_at": None,
            "id_status": {"$ne": "Expired"},
            "$or": [
                {"id_valid_until": {"$type": "string", "$lt": today.isoformat()}},
                {
                    "id_valid_until": None,
                    "last_id_renewal_date": {"$type": "string", "$lt": today.isoformat()},
                },
            ],
        },
        {"_id": 1, "organisation_id": 1},
    )
    count = 0
    for candidate in candidates:

        def action(session):
            org = candidate["organisation_id"]
            if not service.db.organisations.find_one_and_update(
                {"_id": org}, {"$inc": {"lock_version": 1}}, session=session
            ):
                return 0
            worker = service.db.workers.find_one(
                {"_id": candidate["_id"], "organisation_id": org, "deleted_at": None}, session=session
            )
            expiry = valid_until(worker) if worker else None
            if not expiry or expiry >= clinical_today() or worker.get("id_status") == "Expired":
                return 0
            service.db.workers.update_one(
                {"_id": worker["_id"]},
                {
                    "$set": {
                        "id_status": "Expired",
                        "id_valid_until": expiry.isoformat(),
                        "updated_at": datetime.now(timezone.utc),
                        "updated_by": None,
                    },
                    "$inc": {"version": 1},
                },
                session=session,
            )
            service.audit(
                session,
                "worker.id_expired",
                organisation_id=org,
                target_id=worker["_id"],
                request_id="maintenance:worker-expiry",
                metadata={"version": worker["version"] + 1, "reason": "validity_elapsed"},
            )
            return 1

        count += service.transact(action)
    return count


def seconds_until_expiry_job(hour=2, minute=0):
    now = datetime.now(timezone(timedelta(hours=5, minutes=30)))
    next_run = now.replace(hour=hour, minute=minute, second=0, microsecond=0)
    if next_run <= now:
        next_run += timedelta(days=1)
    return (next_run - now).total_seconds()


async def worker_expiry_loop(service, stop):
    while not stop.is_set():
        try:
            await run_in_threadpool(expire_worker_ids, service)
        except Exception:
            logging.getLogger("ohc.maintenance").exception(
                "Worker expiry job failed; read-time validity remains active"
            )
        try:
            await asyncio.wait_for(stop.wait(), timeout=seconds_until_expiry_job())
        except TimeoutError:
            pass


async def medicine_expiry_loop(service, stop):
    from .medicine_expiry import expire_medicine_stock

    while not stop.is_set():
        retry = False
        try:
            result = await run_in_threadpool(expire_medicine_stock, service)
            retry = bool(result["failed_batches"])
        except Exception:
            retry = True
            logging.getLogger("ohc.maintenance").exception(
                "Medicine expiry job failed; expired stock remains unavailable"
            )
        delay = (
            60
            if retry
            else seconds_until_expiry_job(
                service.settings.medicine_expiry_hour, service.settings.medicine_expiry_minute
            )
        )
        try:
            await asyncio.wait_for(stop.wait(), timeout=delay)
        except TimeoutError:
            pass
