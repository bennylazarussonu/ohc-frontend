"""Read-only, order-centred receiving queue. Existing receipt gates own every write."""

import re

from fastapi import HTTPException

from .access_control import effective_permissions, is_configured
from .pharmacy import identifier
from .pharmacy_receipts import receipt_progress

STAGES = {
    "waiting": ("Waiting for invoice", "Pharmacy to upload the original invoice"),
    "correction": ("Invoice correction needed", "Pharmacy to upload a corrected invoice"),
    "verification": ("Invoice to check", "Authorised OHC staff to verify the invoice"),
    "ready": ("Ready to receive", "Receiving staff to check delivered items"),
    "partial": ("Part received", "Receiving staff to record the remaining delivery"),
    "completed": ("Delivery complete", "All ordered items received"),
    "attention": ("Needs review", "Review the order and invoice before receiving"),
}


class DeliveryDesk:
    def __init__(self, pharmacy):
        self.p, self.db = pharmacy, pharmacy.db

    def access(self, principal, org, session):
        member = self.db.memberships.find_one({"organisation_id": org["_id"],
            "user_id": principal["user"]["_id"], "active": True}, session=session)
        rights = effective_permissions(member, org) if member and is_configured(member) else None
        legacy = bool(member and (member["role"] == "ADMIN" or
            member["role"] == "EMPLOYEE" and member.get("procurement_enabled")))
        return {"verify_invoice": "invoices:verify" in rights if rights is not None else legacy,
                "receive": "stock:receive" in rights if rights is not None else legacy}

    @staticmethod
    def pipeline(buyer_id, target=None):
        # Never pull document binaries into the queue; choose only the active revision.
        invoice_fields = {field: 1 for field in ["status", "invoice_number", "invoice_date", "total",
            "verified_at", "verified_by", "received_at", "received_quantities"]}
        received = {"$ifNull": [{"$arrayElemAt": [{"$map": {"input": {"$filter": {
            "input": {"$objectToArray": {"$ifNull": ["$invoice.received_quantities", {}]}},
            "as": "entry", "cond": {"$eq": ["$$entry.k", "$$line.id"]}}},
            "as": "entry", "in": "$$entry.v"}}, 0]}, 0]}
        match = {"buyer_id": buyer_id}
        if target:
            match["_id"] = identifier(target)
        return [
            {"$match": match},
            {"$lookup": {"from": "pharmacy_supplier_invoices", "let": {"order": "$_id"},
                "pipeline": [{"$match": {"$expr": {"$and": [{"$eq": ["$order_id", "$$order"]},
                    {"$eq": ["$buyer_id", buyer_id]}, {"$eq": ["$active", True]}]}}},
                    {"$sort": {"revision": -1, "_id": -1}}, {"$limit": 1}, {"$project": invoice_fields}], "as": "invoice"}},
            {"$set": {"invoice": {"$arrayElemAt": ["$invoice", 0]}}},
            {"$lookup": {"from": "pharmacy_indents", "let": {"indent": "$indent_id"},
                "pipeline": [{"$match": {"$expr": {"$and": [{"$eq": ["$_id", "$$indent"]},
                    {"$eq": ["$buyer_id", buyer_id]}]}}}, {"$project": {"code": 1, "status": 1}}], "as": "indent"}},
            {"$set": {"indent": {"$arrayElemAt": ["$indent", 0]}, "progress": {"$map": {
                "input": "$lines", "as": "line", "in": {"ordered": "$$line.quantity", "received": {"$cond": [
                    {"$and": [{"$eq": ["$invoice.status", "received"]}, {"$eq": [{"$size": {
                        "$objectToArray": {"$ifNull": ["$invoice.received_quantities", {}]}}}, 0]}]},
                    "$$line.quantity", received]}}}}}},
            {"$set": {"pending_count": {"$size": {"$filter": {"input": "$progress", "as": "line",
                "cond": {"$lt": ["$$line.received", "$$line.ordered"]}}}},
                "has_received": {"$anyElementTrue": [{"$map": {"input": "$progress", "as": "line",
                    "in": {"$gt": ["$$line.received", 0]}}}]}}},
            {"$set": {"stage": {"$switch": {"branches": [
                {"case": {"$and": [{"$eq": ["$invoice.status", "received"]},
                    {"$eq": ["$pending_count", 0]}]}, "then": "completed"},
                {"case": {"$ne": ["$indent.status", "ordered"]}, "then": "attention"},
                {"case": {"$eq": [{"$ifNull": ["$invoice._id", None]}, None]}, "then": "waiting"},
                {"case": {"$eq": ["$invoice.status", "rejected"]}, "then": "correction"},
                {"case": {"$eq": ["$invoice.status", "uploaded"]}, "then": "verification"},
                {"case": {"$and": [{"$in": ["$invoice.status", ["verified", "partially_received"]]},
                    {"$ne": [{"$ifNull": ["$invoice.verified_at", None]}, None]},
                    {"$ne": [{"$ifNull": ["$invoice.verified_by", None]}, None]},
                    {"$eq": ["$invoice.total", "$total"]}, {"$gt": ["$pending_count", 0]}]},
                    "then": {"$cond": ["$has_received", "partial", "ready"]}},
            ], "default": "attention"}}}},
        ]

    def public(self, row, access, session):
        invoice = row.get("invoice")
        stage = row["stage"]
        label, waiting_on = STAGES[stage]
        action = "receive" if stage in ("ready", "partial") and access["receive"] else (
            "verify" if stage == "verification" and access["verify_invoice"] else "view")
        return {"order": self.p.public_order(row, session), "indent_id": str(row["indent_id"]),
            "indent_code": row.get("indent", {}).get("code", ""), "stage": stage, "label": label,
            "waiting_on": waiting_on, "action": action, "pending_item_count": row["pending_count"],
            "progress": receipt_progress(invoice or {"status": "missing"}, row),
            "invoice_number": invoice.get("invoice_number") if invoice else None,
            "invoice_id": str(invoice["_id"]) if invoice else None}

    def listing(self, principal, page, stage, search):
        def read(session):
            org = self.p.guard(principal, "internal", session=session)
            access = self.access(principal, org, session)
            pipeline = self.pipeline(org["_id"])
            if search.strip():
                pattern = re.escape(search.strip())
                pipeline.append({"$match": {"$or": [{field: {"$regex": pattern, "$options": "i"}}
                    for field in ["code", "supplier_name", "indent.code", "invoice.invoice_number", "lines.name", "lines.brand"]]}})
            criteria = {} if stage == "all" else {"stage": {"$ne": "completed"}} if stage == "open" else {"stage": stage}
            pipeline.append({"$facet": {
                "counts": [{"$group": {"_id": "$stage", "count": {"$sum": 1}}}],
                "total": [{"$match": criteria}, {"$count": "total"}],
                "items": [{"$match": criteria}, {"$sort": {"created_at": 1, "_id": 1}},
                    {"$skip": (page - 1) * 20}, {"$limit": 20}],
            }})
            result = list(self.db.pharmacy_orders.aggregate(pipeline, session=session))[0]
            counts = {row["_id"]: row["count"] for row in result["counts"]}
            return {"items": [self.public(row, access, session) for row in result["items"]],
                "counts": counts, "access": access, "page": page, "page_size": 20,
                "total": result["total"][0]["total"] if result["total"] else 0}
        return self.p.service.transact(read)

    def detail(self, principal, target):
        def read(session):
            org = self.p.guard(principal, "internal", session=session)
            rows = list(self.db.pharmacy_orders.aggregate(self.pipeline(org["_id"], target), session=session))
            if not rows:
                raise HTTPException(404, "Order not found")
            row = rows[0]
            access = self.access(principal, org, session)
            invoice = self.p.documents.active_for_order(row["_id"], session)
            problem = None
            if row["stage"] in ("ready", "partial", "verification"):
                try:
                    self.p.documents.matching_order(invoice, session)
                except HTTPException as error:
                    row["stage"], problem = "attention", error.detail
            result = self.public(row, access, session)
            result["order"]["supplier_invoice"] = self.p.documents.metadata(invoice, session)
            result.update(access=access, problem=problem)
            return result
        return self.p.service.transact(read)
