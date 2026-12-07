"""Read-only, tenant-scoped Dispensary tasks from one consistent Mongo snapshot."""

from collections import defaultdict
from datetime import datetime, timedelta, timezone
from decimal import Decimal

from fastapi import HTTPException
from pymongo.read_concern import ReadConcern

from .access_control import effective_permissions, is_configured
from .pharmacy_approvals import PharmacyApprovals
from .pharmacy_receipts import receipt_progress
from .prescription_state import progress
from .worker_schemas import clinical_today


def timestamp(value):
    return value.isoformat() if value else None


def task(
    kind,
    reference,
    title,
    detail,
    owner,
    status,
    action,
    target,
    occurred_at=None,
    tone="neutral",
    key=None,
    priority=1,
    amount=None,
    recommended_by=None,
):
    return {
        "amount": amount,
        "recommended_by": recommended_by,
        "key": key or f"{kind}:{reference}",
        "kind": kind,
        "reference": reference,
        "title": title,
        "detail": detail,
        "owner": owner,
        "status": status,
        "action": action,
        "target": target,
        "occurred_at": timestamp(occurred_at),
        "tone": tone,
        "_priority": priority,
    }


def group(items, limit=None):
    items.sort(key=lambda row: (row["_priority"], row["occurred_at"] or "", row["key"]))
    return {
        "availability": "available",
        "total": len(items),
        "total_amount": money_total(items),
        "items": [
            {k: v for k, v in row.items() if k != "_priority"}
            for row in (items if limit is None else items[:limit])
        ],
        "message": None,
    }


def money_total(items):
    amounts = [Decimal(str(row["amount"])) for row in items if row.get("amount") is not None]
    return format(sum(amounts, Decimal("0")), ".2f") if amounts else "0.00"


class DispensaryToday:
    def __init__(self, service):
        self.service, self.db = service, service.db

    def snapshot(self, principal):
        if principal.get("audience") != "organisation":
            raise HTTPException(403, "Organisation access required")
        org_id = principal["membership"]["organisation_id"]
        day, as_of = clinical_today(), datetime.now(timezone.utc)

        def read(session):
            org = self.db.organisations.find_one({"_id": org_id, "active": True}, session=session)
            member = self.db.memberships.find_one(
                {"organisation_id": org_id, "user_id": principal["user"]["_id"], "active": True},
                session=session,
            )
            if not org or "ohc" not in org.get("modules", []):
                raise HTTPException(403, "OHC is not enabled", headers={"X-OHC-Module-Disabled": "ohc"})
            if not member:
                raise HTTPException(403, "Active OHC membership required")
            result = {
                "business_date": day.isoformat(),
                "as_of": as_of.isoformat(),
                "organisation": {
                    "name": org["name"],
                    "site": next(
                        (
                            org[key]
                            for key in ("site_name", "location_name", "site")
                            if isinstance(org.get(key), str) and org[key]
                        ),
                        "",
                    ),
                },
                "groups": {},
                "totals": {},
            }
            available = "pharmacy" in org["modules"] and org.get("pharmacy_mode") == "internal"
            permitted = (
                member["role"] in ("ADMIN", "DOCTOR")
                or member["role"] == "EMPLOYEE"
                and (member.get("procurement_enabled") or member.get("procurement_approver"))
            )
            rights = effective_permissions(member, org) if is_configured(member) else None
            if rights is not None:
                permitted = 'procurement:read' in rights
            if not available or not permitted:
                unavailable = {
                    "availability": "not_enabled" if not available else "not_permitted",
                    "total": None,
                    "items": [],
                    "message": "Procurement is not enabled for this OHC."
                    if not available
                    else "Procurement is handled by designated staff.",
                }
                result["groups"].update(review=unavailable.copy(), deliveries=unavailable.copy())
                result["totals"].update(doctor_review=None, ioc_pending=None, partial_deliveries=None)
            else:
                review, deliveries = self.procurement(org_id, member, day, session)
                result["groups"].update(review=group(review), deliveries=group(deliveries))
                result["totals"].update(
                    doctor_review=sum(x["kind"] == "doctor_review" for x in review),
                    ioc_pending=sum(x["kind"] == "ioc_pending" for x in review),
                    partial_deliveries=sum(x["kind"] == "partial_delivery" for x in deliveries),
                )
            attention = self.attention(org_id, day, session)
            if rights is not None:
                targets = {'dispense': 'dispense:read', 'stock': 'stock:read', 'first-aid-boxes': 'fab:read'}
                attention = [row for row in attention if targets.get(row['target']['section']) in rights]
            result["groups"]["attention"] = group(attention)
            return result

        try:
            return self.service.transact(read, read_concern=ReadConcern("snapshot"))
        except HTTPException as error:
            if error.status_code == 503:
                raise HTTPException(503, "Today could not load. Please try again.") from None
            raise

    def summary(self, principal, limit=5):
        result = self.snapshot(principal)
        for value in result["groups"].values():
            value["items"] = value["items"][:limit]
        return result

    def tasks(self, principal, queue, page=1, page_size=20):
        result = self.snapshot(principal)
        name = {"doctor_review": "review", "ioc_pending": "review", "partial_deliveries": "deliveries"}.get(
            queue, queue
        )
        selected = result["groups"][name].copy()
        if queue not in ("review", "deliveries", "attention") and selected["availability"] == "available":
            kind = "partial_delivery" if queue == "partial_deliveries" else queue
            selected["items"] = [row for row in selected["items"] if row["kind"] == kind]
            selected["total"] = len(selected["items"])
        selected["total_amount"] = money_total(selected["items"])
        selected["items"] = selected["items"][(page - 1) * page_size : page * page_size]
        return (
            {key: result[key] for key in ("business_date", "as_of", "organisation")}
            | selected
            | {"queue": queue, "page": page, "page_size": page_size}
        )

    def procurement(self, org, member, day, session):
        def read(collection, query, projection=None):
            return list(self.db[collection].find(query, projection, session=session))

        indents = read(
            "pharmacy_indents",
            {"buyer_id": org, "status": {"$in": ["sent", "ordered"]}},
            {
                key: 1
                for key in (
                    "buyer_id",
                    "code",
                    "status",
                    "version",
                    "request_revision",
                    "suppliers",
                    "items",
                    "created_at",
                    "updated_at",
                )
            },
        )
        by_id = {row["_id"]: row for row in indents}
        quotes = defaultdict(list)
        links = {
            row["supplier_id"] for row in read("pharmacy_partnerships", {"buyer_id": org, "active": True})
        }
        active_suppliers = {
            row["_id"]
            for row in read(
                "organisations",
                {
                    "_id": {"$in": list(links)},
                    "active": True,
                    "modules": "pharmacy",
                    "pharmacy_mode": "commercial",
                },
                {"_id": 1},
            )
        }
        for quote in read(
            "pharmacy_quotes",
            {"buyer_id": org, "indent_id": {"$in": list(by_id)}},
            {"indent_id": 1, "supplier_id": 1, "version": 1, "lines": 1, "request_revision": 1, "valid_until": 1, "updated_at": 1},
        ):
            indent = by_id[quote["indent_id"]]
            contacted = {row["id"] for row in indent.get("suppliers", [])}
            if (
                quote.get("request_revision", 1) == indent.get("request_revision", 1)
                and quote["valid_until"] >= day.isoformat()
                and quote["supplier_id"] in active_suppliers
                and str(quote["supplier_id"]) in contacted
            ):
                quotes[indent["_id"]].append(quote)
        latest = {}
        for row in self.db.pharmacy_iocs.find(
            {"buyer_id": org, "indent_id": {"$in": list(by_id)}},
            {
                key: 1
                for key in (
                    "indent_id",
                    "status",
                    "request_revision",
                    "basis_version",
                    "allocations",
                    "created_at",
                    "updated_at",
                    "decision_reason",
                    "preview",
                    "created_by",
                )
            },
            session=session,
        ).sort([("created_at", -1), ("_id", -1)]):
            latest.setdefault(row["indent_id"], row)
        review, deliveries = [], []
        can_manage = (
            member["role"] == "ADMIN" or member["role"] == "EMPLOYEE" and member.get("procurement_enabled")
        )
        can_approve = "procurement:approve" in effective_permissions(member, self.db.organisations.find_one({"_id": org}, session=session))
        for row in indents:
            if row["status"] != "sent":
                continue
            ioc = latest.get(row["_id"])
            stale = bool(ioc and PharmacyApprovals.stale(ioc, row))
            if ioc and not stale and ioc.get("status") == "pending":
                current_quotes = {(str(quote["supplier_id"]), quote["version"]): quote for quote in quotes[row["_id"]]}
                requested = {line["id"]: line["quantity"] for line in row.get("items", [])}
                supplied = defaultdict(int)
                valid = True
                for allocation in ioc.get("allocations", []):
                    quote = current_quotes.get((allocation.get("supplier_id"), allocation.get("quote_version")))
                    offered = next((line for line in quote.get("lines", []) if line.get("item_id") == allocation.get("item_id")), None) if quote else None
                    if not offered or allocation.get("quantity", 0) > offered.get("quantity", 0):
                        valid = False
                        break
                    supplied[allocation["item_id"]] += allocation["quantity"]
                if any(supplied.get(item_id, 0) != quantity for item_id, quantity in requested.items()):
                    valid = False
                stale = not valid
            target = {"section": "indents", "indent_id": str(row["_id"]), "tab": "approval", "task": "ioc"}
            common = {
                "reference": row["code"],
                "key": str(row["_id"]),
                "occurred_at": (ioc or row).get("updated_at") or row["created_at"],
            }
            if ioc and not stale and ioc["status"] in ("pending", "approved"):
                pending = ioc["status"] == "pending"
                review.append(
                    task(
                        "ioc_pending" if pending else "order_ready",
                        amount=ioc.get("preview", {}).get("total"),
                        recommended_by=(self.service.pharmacy.person(ioc.get("created_by"), org, session) or {}).get("name"),
                        title="IOC awaiting a decision" if pending else "Approved allocation ready to order",
                        detail=f"Revision {row.get('request_revision', 1)} · {ioc.get('decision_reason') or 'Recommendation saved'}",
                        owner="Doctor or Project Manager" if pending else "Procurement staff",
                        status="Awaiting approval" if pending else "IOC approved",
                        action="Review IOC"
                        if pending and can_approve
                        else "Review approved IOC"
                        if not pending and can_manage
                        else "View IOC",
                        target=target,
                        **common,
                    )
                )
            elif quotes[row["_id"]] or (ioc and not stale and ioc["status"] == "returned"):
                returned = bool(ioc and not stale and ioc["status"] == "returned")
                detail = (
                    ioc.get("decision_reason", "")
                    if returned
                    else f"{len(quotes[row['_id']])} current quotation(s) · revision {row.get('request_revision', 1)}"
                )
                review.append(
                    task(
                        "doctor_review",
                        title="Review returned recommendation" if returned else "Compare supplier quotations",
                        detail=detail,
                        owner="Doctor",
                        status="Returned to Doctor"
                        if returned
                        else "Recommendation needed again"
                        if stale
                        else "Quotations ready",
                        action="Review comparison" if member["role"] == "DOCTOR" else "View comparison",
                        target=target
                        if returned and not quotes[row["_id"]]
                        else {**target, "tab": "comparison", "task": "compare"},
                        tone="warning" if returned or stale else "neutral",
                        priority=0 if returned else 1,
                        **common,
                    )
                )
        orders = read(
            "pharmacy_orders",
            {"buyer_id": org, "indent_id": {"$in": list(by_id)}},
            {
                key: 1
                for key in (
                    "indent_id",
                    "code",
                    "supplier_name",
                    "created_at",
                    "updated_at",
                    "lines.id",
                    "lines.name",
                    "lines.quantity",
                    "lines.unit",
                )
            },
        )
        invoices = {
            row["order_id"]: row
            for row in read(
                "pharmacy_supplier_invoices",
                {"buyer_id": org, "order_id": {"$in": [row["_id"] for row in orders]}, "active": True},
                {"order_id": 1, "status": 1, "received_quantities": 1, "updated_at": 1, "created_at": 1},
            )
        }
        for order in orders:
            invoice = invoices.get(order["_id"])
            status = invoice["status"] if invoice else "missing"
            if status == "received" or invoice and receipt_progress(invoice, order)["complete"]:
                continue
            partial = status == "partially_received"
            kind = (
                "partial_delivery"
                if partial
                else "invoice_verification"
                if status == "uploaded"
                else "goods_receipt"
                if status == "verified"
                else "supplier_invoice"
            )
            status_text = {
                "uploaded": "Verify invoice",
                "verified": "Ready to receive",
                "partially_received": "Balance delivery pending",
                "rejected": "Replacement invoice needed",
            }.get(status, "Invoice awaited")
            pending = (
                receipt_progress(invoice, order)["pending_item_count"] if invoice else len(order["lines"])
            )
            deliveries.append(
                task(
                    kind,
                    order["code"],
                    order["supplier_name"],
                    f"{by_id[order['indent_id']]['code']} · {pending} item(s) pending",
                    "OHC stores" if status in ("uploaded", "verified", "partially_received") else "Pharmacy",
                    status_text,
                    (
                        "Verify invoice"
                        if status == "uploaded"
                        else "Receive balance"
                        if partial
                        else "Receive items"
                        if status == "verified"
                        else "View order"
                    )
                    if can_manage
                    else "View order",
                    {
                        "section": "orders",
                        "indent_id": str(order["indent_id"]),
                        "order_id": str(order["_id"]),
                        "tab": "orders",
                        **({"task": "invoice"} if invoice else {}),
                    },
                    (invoice or order).get("updated_at") or (invoice or order)["created_at"],
                    tone="warning" if partial or status == "rejected" else "neutral",
                    key=str(order["_id"]),
                )
            )
        return review, deliveries

    def attention(self, org, day, session):
        result = []
        scope = {"organisation_id": org}
        for record in self.db.opd.find(
            {
                **scope,
                "status": "Finished",
                "prescriptions.0": {"$exists": True},
                "dispensing_status": {"$in": ["PENDING", "PARTIAL", None]},
            },
            {"status": 1, "prescriptions": 1, "fulfilments": 1, "number": 1, "created_at": 1},
            session=session,
        ):
            state = progress(record)
            if state["status"] in ("PENDING", "PARTIAL"):
                pending = [
                    row
                    for row in state["rows"]
                    if row["outstanding_units"] is None or row["outstanding_units"] > 0
                ]
                unknown = any(row["target_units"] is None for row in pending)
                result.append(
                    task(
                        "prescription",
                        f"OPD {record['number']}",
                        "Prescription needs supply",
                        f"{len(pending)} medicine line(s) outstanding"
                        + (" · confirm intended quantity" if unknown else ""),
                        "Dispensary staff",
                        "Partial supply" if state["status"] == "PARTIAL" else "Awaiting supply",
                        "Open prescription",
                        {"section": "dispense", "tool": "prescriptions", "record_id": str(record["_id"])},
                        record.get("created_at"),
                        key=str(record["_id"]),
                    )
                )
        zones = {
            row["_id"]: row for row in self.db.fab_zones.find({**scope, "deleted_at": None}, session=session)
        }
        usable = {
            "is_expired": False,
            "expiry_date": {"$gte": day.isoformat(), "$lte": (day + timedelta(days=30)).isoformat()},
        }
        for collection, quantity, source in [
            ("stock_batches", "units", "central"),
            ("fab_batches", "quantity", "zone"),
        ]:
            for row in self.db[collection].find({**scope, **usable, quantity: {"$gt": 0}}, session=session):
                if source == "zone" and row["zone_id"] not in zones:
                    continue
                target = (
                    {"section": "stock", "tool": "expiry"}
                    if source == "central"
                    else {"section": "first-aid-boxes", "zone_id": str(row["zone_id"])}
                )
                result.append(
                    task(
                        "near_expiry",
                        f"Batch {row['number']}",
                        row["item_name"],
                        f"{row[quantity]} remaining · expires {row['expiry_date']}"
                        + (f" · {zones[row['zone_id']]['zone_name']}" if source == "zone" else ""),
                        "Dispensary staff",
                        "Expires within 30 days",
                        "Review batch" if source == "central" else "Open box",
                        target,
                        row.get("created_at"),
                        tone="warning",
                        key=f"{source}:{row['_id']}",
                    )
                )
        balances = defaultdict(int)
        for row in self.db.fab_batches.find(
            {
                **scope,
                "zone_id": {"$in": list(zones)},
                "quantity": {"$gt": 0},
                "is_expired": False,
                "$or": [{"expiry_date": None}, {"expiry_date": {"$gte": day.isoformat()}}],
            },
            session=session,
        ):
            balances[row["template_id"]] += row["quantity"]
        for row in self.db.fab_templates.find(
            {**scope, "zone_id": {"$in": list(zones)}, "archived_at": None}, session=session
        ):
            missing = row["required_quantity"] - balances[row["_id"]]
            if missing > 0:
                zone = zones[row["zone_id"]]
                result.append(
                    task(
                        "fab_shortage",
                        zone["zone_name"],
                        row["medicine_name"],
                        f"{missing} short · {balances[row['_id']]} usable of {row['required_quantity']} required",
                        "First Aid Box staff",
                        "Replenishment needed",
                        "Open box",
                        {"section": "first-aid-boxes", "zone_id": str(row["zone_id"])},
                        row.get("updated_at") or row.get("created_at"),
                        tone="warning",
                        key=str(row["_id"]),
                    )
                )
        return result
