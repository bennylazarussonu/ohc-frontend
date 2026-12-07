"""One calendar-month rule for renewal, read-time validity and scheduled expiry."""

import calendar
from datetime import date, timedelta

from .worker_schemas import clinical_today

VALIDITY_MONTHS = 3
RENEWAL_WINDOW_DAYS = 5


def add_months(day: date, months=VALIDITY_MONTHS):
    year, month = divmod(day.year * 12 + day.month - 1 + months, 12)
    return date(year, month + 1, min(day.day, calendar.monthrange(year, month + 1)[1]))


def valid_until(worker):
    if worker.get("id_valid_until"):
        return date.fromisoformat(worker["id_valid_until"])
    if worker.get("last_id_renewal_date"):
        return add_months(date.fromisoformat(worker["last_id_renewal_date"]))
    return None


def eligibility(worker, today=None):
    today = today or clinical_today()
    expiry = valid_until(worker)
    eligible_on = expiry - timedelta(days=RENEWAL_WINDOW_DAYS) if expiry else None
    allowed = not expiry or today >= eligible_on
    return {
        "allowed": allowed,
        "valid_until": expiry.isoformat() if expiry else None,
        "eligible_on": eligible_on.isoformat() if eligible_on else None,
        "days_remaining": (expiry - today).days if expiry else None,
        "reason": None
        if allowed
        else f"ID renewal is allowed from {eligible_on.isoformat()}, within five days before expiry ({expiry.isoformat()}).",
    }
