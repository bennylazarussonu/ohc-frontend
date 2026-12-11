"""Read-only procurement worklist, scoped before joins, filters and pagination."""
import re
from datetime import datetime, time, timezone

from fastapi import HTTPException

from .access_control import effective_permissions, is_configured
from .pharmacy import identifier


LABELS = {
    "draft": "Draft indent", "withdrawn": "Withdrawn", "awaiting_quotes": "Awaiting quotations",
    "quotation_needed": "Quotation needed", "comparison": "Quotations ready to compare",
    "approval": "Awaiting approval", "po_pending": "Approved · awaiting PO confirmation",
    "decision": "Awaiting OHC decision", "order_confirmation": "Awaiting OHC order confirmation",
    "not_awarded": "Not awarded", "invoice_needed": "Invoice needed", "correction": "Invoice correction needed",
    "verification": "Invoice awaiting verification", "receipt": "Ready for receipt", "partial": "Partly received · balance pending",
    "completed": "Received by OHC", "attention": "Invoice total needs review", "ordered": "Order confirmed",
}
VIEWS = {
    "all": {}, "drafts": {"stage": "draft"}, "awaiting_quotes": {"stage": "awaiting_quotes"},
    "indents": {"order._id": {"$exists": False}},
    "quotation_needed": {"stage": "quotation_needed"}, "comparison": {"stage": "comparison"},
    "approvals": {"stage": "approval"}, "po_pending": {"stage": "po_pending"},
    "approval_worklist": {"stage": {"$in": ["approval", "po_pending"]}},
    "quotations": {"quote_count": {"$gt": 0}}, "orders": {"order._id": {"$exists": True}},
    "invoices": {"stage": {"$in": ["invoice_needed", "correction", "verification", "attention"]}},
    "receipts": {"stage": {"$in": ["receipt", "partial"]}}, "partial": {"stage": "partial"},
    "receipt_worklist": {"stage": {"$in": ["receipt", "partial", "completed"]}},
    "completed": {"stage": "completed"}, "not_awarded": {"stage": "not_awarded"},
    "pending_decision": {"stage": {"$in": ["decision", "order_confirmation"]}},
}
INTERNAL_VIEWS = (
    "all", "indents", "approval_worklist", "orders", "receipt_worklist", "drafts", "awaiting_quotes",
    "comparison", "approvals", "po_pending", "invoices", "receipts", "partial", "completed",
)
COMMERCIAL_VIEWS = (
    "all", "quotation_needed", "quotations", "po_pending", "pending_decision", "orders",
    "invoices", "receipts", "partial", "completed", "not_awarded",
)


def receipt_lookup(organisation_id, alias, pattern=None):
    match = {"organisation_id": organisation_id}
    pipeline = [{"$match": match}]
    if pattern is not None:
        match["number"] = {"$regex": pattern, "$options": "i"}
    else:
        pipeline.append({"$sort": {"created_at": -1, "_id": -1}})
    pipeline.extend([{"$limit": 1}, {"$project": {"_id": 0, "number": 1}}])
    return {"$lookup": {
        "from": "pharmacy_delivery_receipts", "localField": "order.invoice._id", "foreignField": "invoice_id",
        "pipeline": pipeline, "as": alias,
    }}


def worklist_filter(view, internal):
    if view == "receipts" and not internal:
        return {"stage": {"$in": ["verification", "receipt", "partial"]}}
    return VIEWS[view]


class ProcurementWorklist:
    def __init__(self, pharmacy):
        self.p, self.db = pharmacy, pharmacy.db

    def access(self, principal, org):
        member = self.db.memberships.find_one({"organisation_id": org["_id"], "user_id": principal["user"]["_id"], "active": True})
        rights = effective_permissions(member, org) if member and is_configured(member) else None
        legacy_manage = member["role"] == "ADMIN" or member["role"] == "EMPLOYEE" and member.get("procurement_enabled", False)
        def allowed(permission, fallback):
            return permission in rights if rights is not None else bool(fallback)
        return {
            "request": allowed("procurement:request", legacy_manage or member["role"] == "DOCTOR"),
            "recommend": member["role"] == "DOCTOR" and allowed("procurement:recommend", True),
            "approve": allowed("procurement:approve", member["role"] == "DOCTOR" or member.get("procurement_approver", False)),
            "confirm": allowed("orders:confirm", legacy_manage),
            "verify": allowed("invoices:verify", legacy_manage), "receive": allowed("stock:receive", legacy_manage),
            "quote": allowed("quotations:write", legacy_manage), "upload": allowed("invoices:upload", legacy_manage),
        }

    def pipeline(self, org, internal, search, buyer_id, created_from, created_to):
        own = org["_id"]
        query = {"buyer_id": own} if internal else {"suppliers.id": str(own), "status": {"$ne": "draft"}}
        if buyer_id:
            if internal and identifier(buyer_id) != own:
                raise HTTPException(404, "OHC not found")
            query["buyer_id"] = identifier(buyer_id)
        if created_from and created_to and created_from > created_to:
            raise HTTPException(422, "The From date must be on or before the To date")
        if created_from or created_to:
            query["created_at"] = {}
            if created_from:
                query["created_at"]["$gte"] = datetime.combine(created_from, time.min, tzinfo=timezone.utc)
            if created_to:
                query["created_at"]["$lte"] = datetime.combine(created_to, time.max, tzinfo=timezone.utc)
        quote_match = {"$expr": {"$and": [{"$eq": ["$indent_id", "$$indent"]}, {"$eq": [{"$ifNull": ["$request_revision", 1]}, "$$revision"]}]}}
        order_match = {"$expr": {"$eq": ["$indent_id", "$$indent"]}, "buyer_id" if internal else "supplier_id": own}
        if not internal:
            quote_match["supplier_id"] = own
        pipeline = [
            {"$match": query},
            {"$project": {"code": 1, "buyer_id": 1, "buyer_name": 1, "status": 1, "version": 1, "request_revision": {"$ifNull": ["$request_revision", 1]}, "created_at": 1, "item_count": {"$size": "$items"}, "supplier_count": {"$size": "$suppliers"},
                          **({"supplier_names": "$suppliers.name"} if internal else {})}},
            {"$lookup": {"from": "pharmacy_quotes", "let": {"indent": "$_id", "revision": "$request_revision"}, "pipeline": [
                {"$match": quote_match}, {"$sort": {"version": -1}},
                {"$project": {"supplier_id": 1, "total": 1, "version": 1, "quoted_at": 1, "valid_until": 1}}], "as": "quotes"}},
            {"$lookup": {"from": "pharmacy_iocs", "let": {"indent": "$_id"}, "pipeline": [
                {"$match": {"$expr": {"$eq": ["$indent_id", "$$indent"]}}}, {"$sort": {"created_at": -1, "_id": -1}}, {"$limit": 1},
                {"$project": {"status": 1, "request_revision": 1, "basis_version": 1, "allocations.supplier_id": 1, "allocations.quantity": 1, "preview.total": 1}}], "as": "iocs"}},
            {"$lookup": {"from": "pharmacy_orders", "let": {"indent": "$_id"}, "pipeline": [
                {"$match": order_match},
                {"$project": {"code": 1, "supplier_id": 1, "supplier_name": 1, "total": 1, "created_at": 1, "lines.id": 1, "lines.quantity": 1, "lines.name": 1, "lines.unit": 1}},
                {"$lookup": {"from": "pharmacy_supplier_invoices", "let": {"order": "$_id"}, "pipeline": [
                    {"$match": {"active": True, "buyer_id" if internal else "supplier_id": own, "$expr": {"$eq": ["$order_id", "$$order"]}}},
                    {"$sort": {"revision": -1}}, {"$limit": 1},
                    {"$project": {"status": 1, "invoice_number": 1, "total": 1, "received_quantities": 1}}], "as": "invoices"}},
                {"$set": {"invoice": {"$arrayElemAt": ["$invoices", 0]}}}, {"$unset": "invoices"}], "as": "orders"}},
            {"$set": {"ioc": {"$arrayElemAt": ["$iocs", 0]}, "quote": {"$arrayElemAt": ["$quotes", 0]}, "quote_count": {"$size": "$quotes"}}},
            {"$unwind": {"path": "$orders", "preserveNullAndEmptyArrays": True}},
            {"$set": {"order": "$orders", "approval_current": {"$and": [{"$eq": ["$ioc.request_revision", "$request_revision"]}, {"$eq": ["$ioc.basis_version", "$version"]}]}}},
            {"$set": {"approved": {"$and": ["$approval_current", {"$eq": ["$ioc.status", "approved"]}]}, "selected": {"$gt": [{"$size": {"$filter": {"input": {"$ifNull": ["$ioc.allocations", []]}, "as": "a", "cond": {"$and": [{"$eq": ["$$a.supplier_id", str(own)]}, {"$gt": ["$$a.quantity", 0]}]}}}}, 0]}}},
        ]
        invoice_stages = {"missing": "invoice_needed", "rejected": "correction", "uploaded": "verification", "verified": "receipt", "partially_received": "partial", "received": "completed"}
        order_stage = {"$switch": {"branches": [
            {"case": {"$and": [{"$in": ["$order.invoice.status", ["uploaded", "verified"]]}, {"$ne": ["$order.invoice.total", "$order.total"]}]}, "then": "attention"},
            *[{"case": {"$eq": [{"$ifNull": ["$order.invoice.status", "missing"]}, key]}, "then": value} for key, value in invoice_stages.items()]], "default": "ordered"}}
        pipeline += [
            {"$set": {"stage": {"$switch": {"branches": [
                {"case": {"$eq": ["$status", "draft"]}, "then": "draft"},
                {"case": {"$eq": ["$status", "cancelled"]}, "then": "withdrawn"},
                {"case": {"$ne": [{"$ifNull": ["$order._id", None]}, None]}, "then": order_stage},
                {"case": {"$eq": ["$status", "ordered"]}, "then": "ordered" if internal else "not_awarded"},
                {"case": {"$and": ["$approved", True if internal else "$selected"]}, "then": "po_pending"},
                *([] if internal else [{"case": "$approved", "then": "order_confirmation"}]),
                *([{"case": {"$and": ["$approval_current", {"$eq": ["$ioc.status", "pending"]}]}, "then": "approval"}] if internal else []),
                {"case": {"$gt": ["$quote_count", 0]}, "then": "comparison" if internal else "decision"},
            ], "default": "awaiting_quotes" if internal else "quotation_needed"}},
                "amount": {"$convert": {"input": {"$ifNull": ["$order.total", "$ioc.preview.total" if internal else "$quote.total"]}, "to": "decimal", "onError": None, "onNull": None}}}},
            {"$unset": ["orders", "quotes", "iocs"]},
        ]
        if search:
            pattern = re.escape(search.strip())
            searchable = ["code", "buyer_name", "order.code", "order.supplier_name", "order.invoice.invoice_number"]
            if internal:
                pipeline.append(receipt_lookup(own, "matching_receipts", pattern))
                searchable.extend(["supplier_names", "matching_receipts.number"])
            pipeline.append({"$match": {"$or": [{key: {"$regex": pattern, "$options": "i"}} for key in searchable]}})
        return pipeline

    @staticmethod
    def action(stage, internal, rights):
        if not internal:
            if stage == "quotation_needed" and rights["quote"]:
                return {"label": "Create quotation", "tab": "quotation", "task": "quote"}
            if stage in {"invoice_needed", "correction"} and rights["upload"]:
                return {"label": "Replace invoice" if stage == "correction" else "Upload invoice", "tab": "orders", "task": "invoice"}
            if stage in {"draft", "awaiting_quotes", "quotation_needed", "decision", "po_pending", "order_confirmation", "not_awarded"}:
                return {"label": "View quotation" if stage != "quotation_needed" else "View indent", "tab": "quotation" if stage != "quotation_needed" else "indent"}
            return {"label": "View order & invoice", "tab": "orders"}
        if stage == "comparison" and rights["recommend"]:
            return {"label": "Review quotations", "tab": "comparison", "task": "compare"}
        if stage == "approval":
            return {"label": "Review & approve" if rights["approve"] else "View approval", "tab": "approval", "task": "ioc"}
        if stage == "po_pending":
            return {"label": "Confirm approved orders" if rights["confirm"] else "View approval", "tab": "approval"}
        if stage in {"verification", "attention"} and rights["verify"]:
            return {"label": "Check invoice", "tab": "orders", "task": "invoice"}
        if stage in {"receipt", "partial"} and rights["receive"]:
            return {"label": "Receive remaining items" if stage == "partial" else "Receive delivery", "tab": "orders", "task": "receipt"}
        return {"label": "Continue draft" if stage == "draft" and rights["request"] else "View order" if stage in {"invoice_needed", "correction", "verification", "receipt", "partial", "completed", "attention", "ordered"} else "Open indent", "tab": "orders" if stage in {"invoice_needed", "correction", "verification", "receipt", "partial", "completed", "attention", "ordered"} else "indent"}

    def listing(self, principal, page=1, view="all", search="", buyer_id=None, created_from=None, created_to=None):
        org = self.p.guard(principal)
        internal = org["pharmacy_mode"] == "internal"
        allowed = INTERNAL_VIEWS if internal else COMMERCIAL_VIEWS
        if view not in allowed:
            raise HTTPException(422, "Choose an available procurement view")
        pipeline = self.pipeline(org, internal, search, buyer_id, created_from, created_to)
        filter_stage = worklist_filter(view, internal)
        item_stages = [{"$match": filter_stage}, {"$sort": {"created_at": -1, "_id": -1, "order._id": -1}},
                       {"$skip": (page-1)*20}, {"$limit": 20}]
        if internal:
            item_stages.append(receipt_lookup(org["_id"], "latest_receipts"))
        pipeline.append({"$facet": {
            "items": item_stages,
            "total": [{"$match": filter_stage}, {"$count": "count"}],
            **{"count_"+key: [{"$match": worklist_filter(key, internal)}, {"$group": {"_id": None, "count": {"$sum": 1}, "amount": {"$sum": {"$ifNull": ["$amount", 0]}}}}] for key in allowed},
        }})
        result = next(self.db.pharmacy_indents.aggregate(pipeline, maxTimeMS=15000), {})
        rights = self.access(principal, org)
        def amount(value):
            return str(value.to_decimal()) if hasattr(value, "to_decimal") else str(value) if value is not None else None
        items = []
        for row in result.get("items", []):
            order = row.get("order") or {}
            invoice = order.get("invoice") or {}
            quote = row.get("quote") or {}
            supplier_names = row.get("supplier_names") or []
            supplier_name = order.get("supplier_name") or (supplier_names[0] if row["supplier_count"] == 1 and supplier_names else None)
            latest_receipts = row.get("latest_receipts") or []
            pending_items = None
            if order:
                from .pharmacy_receipts import receipt_progress
                pending_items = receipt_progress(invoice or None, order)["pending_item_count"] if invoice else len(order.get("lines", []))
            items.append({"id": str(row["_id"])+":"+str(order.get("_id", "indent")), "indent_id": str(row["_id"]), "code": row["code"], "request_revision": row["request_revision"], "buyer_name": row["buyer_name"],
                "supplier_name": supplier_name, "supplier_count": row["supplier_count"] if internal else None,
                "order_id": str(order["_id"]) if order else None, "order_code": order.get("code"), "invoice_number": invoice.get("invoice_number"), "has_invoice": bool(invoice),
                "item_count": len(order["lines"]) if order else row["item_count"], "pending_item_count": pending_items,
                "amount": amount(row.get("amount")), "quotation_total": amount(quote.get("total")) if not internal else None,
                "created_at": row["created_at"].isoformat(), "stage": row["stage"], "label": LABELS[row["stage"]],
                "has_quote": row["quote_count"] > 0, "has_approval": bool(row.get("ioc")) if internal else False,
                "action": self.action(row["stage"], internal, rights),
                **({"receipt_number": latest_receipts[0].get("number") if latest_receipts else None} if internal else {})})
        counts = {key: result.get("count_"+key, [{}])[0].get("count", 0) if result.get("count_"+key) else 0 for key in allowed}
        amounts = {key: amount(result["count_"+key][0].get("amount")) if result.get("count_"+key) else "0" for key in allowed}
        return {"items": items, "total": result.get("total", [{}])[0].get("count", 0) if result.get("total") else 0, "counts": counts, "amounts": amounts, "mode": "internal" if internal else "commercial", "access": rights}
