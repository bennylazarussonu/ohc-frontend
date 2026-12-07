"""One Doctor recommendation and one Project Manager decision, scoped to an indent."""

from datetime import datetime, timezone
from decimal import Decimal

from fastapi import HTTPException

from .documents import persisted
from .pharmacy import fingerprint, money
from .pharmacy_schemas import IOCDocument


def allocation_digest(allocations):
    return fingerprint(sorted(allocations, key=lambda row: (row["item_id"], row["supplier_id"])))


def comparative(items, quotes):
    """Rank equal base units, never package prices or unequal offered totals."""
    result = []
    for item in items:
        offers = []
        for quote in quotes:
            line = next((line for line in quote["lines"] if line["item_id"] == item["id"]), None)
            if not line:
                continue
            eligible = quote.get("eligible", True) and line["quantity"] > 0 and not line.get("not_applicable")
            rate = Decimal(str(line["unit_price"])) * (1 - Decimal(str(line.get("discount_percent", 0))) / 100)
            inclusive = rate * (1 + Decimal(str(line["tax_percent"])) / 100)
            net = money(rate * item["quantity"])
            offers.append({
                "supplier_id": quote["supplier_id"], "supplier_name": quote["supplier_name"],
                "quote_version": quote["version"], "brand": line.get("brand", ""),
                "pack_size": line.get("pack_size", 1), "pack_type": line.get("pack_type", "pack"),
                "measure_value": line.get("measure_value"), "measure_unit": line.get("measure_unit", ""),
                "quantity": line["quantity"], "unit_price": str(line["unit_price"]),
                "discount_percent": str(line.get("discount_percent", 0)), "tax_percent": str(line["tax_percent"]),
                "comparable_rate": str(inclusive.normalize()),
                "value_for_requirement": str(net + money(net * Decimal(str(line["tax_percent"])) / 100))
                if line["quantity"] >= item["quantity"] else None,
                "eligible": bool(eligible), "rank": None,
                "availability": "Expired" if quote.get("expired") else "Connection unavailable" if quote.get("eligible") is False
                else "Not offered" if not eligible else "Partial" if line["quantity"] < item["quantity"] else "Full quantity",
                "delivery_charge": quote["delivery_charge"], "delivery_days": quote["delivery_days"],
                "minimum_goods_value": quote["minimum_goods_value"], "valid_until": quote["valid_until"],
            })
        rates = sorted({Decimal(offer["comparable_rate"]) for offer in offers if offer["eligible"]})
        for offer in offers:
            if offer["eligible"]:
                offer["rank"] = rates.index(Decimal(offer["comparable_rate"])) + 1
        offers.sort(key=lambda offer: (offer["rank"] or 10000, offer["delivery_days"], offer["supplier_name"], offer["supplier_id"]))
        result.append({"item_id": item["id"], "name": item["name"], "brand": item.get("brand", ""),
                       "quantity": item["quantity"], "unit": item["unit"], "offers": offers})
    return result


def comparison_totals(rows):
    """Whole-indent ranking; partial baskets never compete with complete offers."""
    suppliers = {offer["supplier_id"]: offer for row in rows for offer in row["offers"]}
    totals = []
    for supplier_id, terms in suppliers.items():
        net, tax, full_lines = Decimal("0"), Decimal("0"), 0
        available = True
        for row in rows:
            offer = next((offer for offer in row["offers"] if offer["supplier_id"] == supplier_id), None)
            if not offer:
                available = False
                continue
            quantity = min(row["quantity"], offer["quantity"])
            value = money(Decimal(offer["unit_price"]) * quantity * (1 - Decimal(offer["discount_percent"]) / 100))
            net += value
            tax += money(value * Decimal(offer["tax_percent"]) / 100)
            full_lines += offer["quantity"] >= row["quantity"] and offer["eligible"]
            available = available and offer["eligible"]
        complete = full_lines == len(rows) and bool(rows)
        minimum_met = net >= Decimal(str(terms["minimum_goods_value"]))
        eligible = complete and available and minimum_met
        status = "Complete" if eligible else "Minimum order not met" if complete and not minimum_met else (
            "Expired" if terms["availability"] == "Expired" else "Connection unavailable"
            if terms["availability"] == "Connection unavailable" else f"Partial ({full_lines}/{len(rows)} items complete)"
        )
        delivery = money(terms["delivery_charge"])
        totals.append({
            "supplier_id": supplier_id, "supplier_name": terms["supplier_name"],
            "net": str(money(net)), "tax": str(money(tax)), "goods_total": str(money(net + tax)),
            "delivery_charge": str(delivery), "quoted_total": str(money(net + tax + delivery)),
            "total": str(money(net + tax + delivery)) if eligible else None,
            "eligible": bool(eligible), "complete": bool(complete), "status": status, "rank": None,
            "delivery_days": terms["delivery_days"], "minimum_goods_value": terms["minimum_goods_value"],
            "valid_until": terms["valid_until"],
        })
    values = sorted({Decimal(row["total"]) for row in totals if row["eligible"]})
    for row in totals:
        if row["eligible"]:
            row["rank"] = values.index(Decimal(row["total"])) + 1
    return sorted(totals, key=lambda row: (row["supplier_name"].casefold(), row["supplier_id"]))


class PharmacyApprovals:
    def __init__(self, pharmacy):
        self.p, self.db = pharmacy, pharmacy.db

    def latest(self, indent_id, session=None):
        return self.db.pharmacy_iocs.find_one({"indent_id": indent_id}, sort=[("created_at", -1), ("_id", -1)], session=session)

    def statement(self, principal, target, version, ioc_id=None):
        def action(session):
            self.p.guard(principal, "internal", session)
            detail = self.p.detail(principal, target, session)
            if ioc_id:
                from .pharmacy import identifier
                record = self.db.pharmacy_iocs.find_one({"_id": identifier(ioc_id), "indent_id": identifier(target)}, session=session)
                if not record:
                    raise HTTPException(404, "IOC not found for this indent")
                row, _ = self.p.get(principal, target, session)
                ioc = self.public(record, row, session)
                detail.update(comparison=ioc["comparison"], comparison_totals=ioc["comparison_totals"], request_revision=ioc["request_revision"], ioc=ioc)
            else:
                if detail["version"] != version:
                    raise HTTPException(409, "This comparison changed. Refresh before exporting.")
                detail["ioc"] = None  # Current export must not mix an earlier approval into live offers.
            return detail
        return self.p.service.transact(action)

    def stage(self, indent):
        record = self.latest(indent["_id"])
        if not record or indent["status"] != "sent":
            return None
        if self.stale(record, indent):
            return "Fresh Doctor recommendation needed"
        return {"pending": "Awaiting approval", "approved": "IOC approved — confirm orders", "returned": "Returned to Doctor"}[record["status"]]

    def pending_count(self, buyer_id):
        pipeline = [
            {"$match": {"buyer_id": buyer_id}},
            {"$sort": {"created_at": -1, "_id": -1}},
            {"$group": {"_id": "$indent_id", "record": {"$first": "$$ROOT"}}},
            {"$match": {"record.status": "pending"}},
            {"$lookup": {"from": "pharmacy_indents", "localField": "_id", "foreignField": "_id", "as": "indent"}},
            {"$unwind": "$indent"},
            {"$match": {"indent.status": "sent", "$expr": {"$eq": ["$record.basis_version", "$indent.version"]}}},
            {"$count": "total"},
        ]
        return next(self.db.pharmacy_iocs.aggregate(pipeline), {}).get("total", 0)

    @staticmethod
    def stale(record, indent):
        return indent["status"] == "cancelled" or record["request_revision"] != indent.get("request_revision", 1) or (
            indent["status"] != "ordered" and record["basis_version"] != indent["version"]
        )

    def public(self, record, indent, session):
        return {key: record[key] for key in ("code", "request_revision", "allocations", "reason", "comparison", "preview", "status", "version", "decision_reason")} | {
            "id": str(record["_id"]), "stale": self.stale(record, indent),
            "comparison_totals": record.get("comparison_totals") or comparison_totals(record["comparison"]),
            "recommended_at": record["created_at"].isoformat(),
            "recommended_by": self.p.person(record["created_by"], record["buyer_id"], session),
            "decided_at": record["decided_at"].isoformat() if record.get("decided_at") else None,
            "decided_by": self.p.person(record.get("decided_by"), record["buyer_id"], session),
        }

    def context(self, principal, indent, session=None):
        from .access_control import effective_permissions, is_configured
        member = self.db.memberships.find_one({"organisation_id": indent["buyer_id"], "user_id": principal["user"]["_id"], "active": True}, session=session)
        org = self.db.organisations.find_one({'_id': indent['buyer_id']}, session=session)
        rights = effective_permissions(member, org) if member and is_configured(member) else None
        records = list(self.db.pharmacy_iocs.find({"indent_id": indent["_id"]}, session=session).sort([("created_at", -1), ("_id", -1)]).limit(50))
        return {
            "ioc": self.public(records[0], indent, session) if records else None,
            "ioc_history": [self.public(record, indent, session) for record in records[1:]],
            "approval_access": {
                "request": 'procurement:request' in rights if rights is not None else bool(member and (member["role"] in ("ADMIN", "DOCTOR") or member["role"] == "EMPLOYEE" and member.get("procurement_enabled"))),
                "recommend": bool(member and member["role"] == "DOCTOR" and (rights is None or 'procurement:recommend' in rights)),
                "approve": bool(member and ("procurement:approve" in rights if rights is not None else member["role"] == "DOCTOR" or member["role"] in ("ADMIN", "EMPLOYEE") and member.get("procurement_approver"))),
                "manage": bool(rights & {'orders:confirm', 'invoices:verify', 'stock:receive'}) if rights is not None else bool(member and (member["role"] == "ADMIN" or member["role"] == "EMPLOYEE" and member.get("procurement_enabled"))),
                'confirm': 'orders:confirm' in rights if rights is not None else bool(member and (member['role'] == 'ADMIN' or member.get('procurement_enabled'))),
                'verify_invoice': 'invoices:verify' in rights if rights is not None else bool(member and (member['role'] == 'ADMIN' or member.get('procurement_enabled'))),
                'receive': 'stock:receive' in rights if rights is not None else bool(member and (member['role'] == 'ADMIN' or member.get('procurement_enabled'))),
            },
            "project_manager_configured": self.db.memberships.count_documents({"organisation_id": indent["buyer_id"], "active": True, "role": {"$in": ["ADMIN", "EMPLOYEE"]}, "procurement_approver": True}, session=session) > 0,
        }

    def reviewer(self, principal, session, doctor=False):
        org = self.p.guard(principal, "internal", session)
        self.p.service.organisation_lock(principal, session, ["DOCTOR"] if doctor else ["ADMIN", "DOCTOR", "EMPLOYEE"])
        member = self.db.memberships.find_one({"organisation_id": org["_id"], "user_id": principal["user"]["_id"], "active": True}, session=session)
        if not member or doctor and member["role"] != "DOCTOR":
            raise HTTPException(403, "A Doctor must recommend this purchase" if doctor else "Only an authorised Doctor or Project Manager can decide this IOC")
        from .access_control import effective_permissions
        permission = "procurement:recommend" if doctor else "procurement:approve"
        if permission not in effective_permissions(member, org):
            raise HTTPException(403, "This account is not authorised for this purchase decision")
        return org

    def recommend(self, principal, target, data, request_id):
        def action(session):
            org = self.reviewer(principal, session, doctor=True)
            indent, _ = self.p.get(principal, target, session)
            allocations = [row.model_dump() for row in data.allocations]
            digest = allocation_digest(allocations)
            previous = self.db.pharmacy_iocs.find_one({"buyer_id": org["_id"], "request_key": str(data.request_key)}, session=session)
            if previous:
                if previous["indent_id"] != indent["_id"] or previous["created_by"] != principal["user"]["_id"] or previous["allocation_fingerprint"] != digest or previous["reason"] != data.reason.strip():
                    raise HTTPException(409, "This submission identifier was already used for another recommendation")
                return self.p.detail(principal, target, session)
            preview = self.p.preview(principal, target, data, session, True)
            if preview["issues"]:
                raise HTTPException(422, ". ".join(preview["issues"]))
            detail = self.p.detail(principal, target, session)
            comparison = comparative(indent["items"], detail["quotes"])
            exceptions = []
            for row in allocations:
                item = next(item for item in comparison if item["item_id"] == row["item_id"])
                offer = next(offer for offer in item["offers"] if offer["supplier_id"] == row["supplier_id"])
                if offer["rank"] != 1 or (item["brand"] and item["brand"].casefold() != offer["brand"].casefold()):
                    exceptions.append(item["name"])
            if exceptions and not data.reason.strip():
                raise HTTPException(422, "Add a reason for choosing a higher-priced offer or a different requested brand")
            record = persisted(IOCDocument, **self.p.stamp(principal,
                indent_id=indent["_id"], buyer_id=org["_id"], code=self.p.number(org["_id"], "IOC", session),
                request_key=str(data.request_key), request_revision=indent.get("request_revision", 1),
                basis_version=indent["version"] + 1, allocation_fingerprint=digest, allocations=allocations,
                reason=data.reason.strip(), comparison=comparison, comparison_totals=comparison_totals(comparison), preview=preview,
            ))
            self.db.pharmacy_iocs.insert_one(record, session=session)
            self.db.pharmacy_indents.update_one({"_id": indent["_id"]}, {"$inc": {"version": 1}, "$set": {"updated_at": record["created_at"], "updated_by": principal["user"]["_id"]}}, session=session)
            self.p.audit(principal, indent, "pharmacy.ioc_recommended", request_id, session, {"ioc_code": record["code"], "ioc_total": preview["total"], "exception_items": exceptions})
            return self.p.detail(principal, target, session)
        return self.p.service.transact(action)

    def decide(self, principal, target, ioc_id, data, request_id):
        def action(session):
            self.reviewer(principal, session)
            indent, _ = self.p.get(principal, target, session)
            record = self.latest(indent["_id"], session)
            if not record or str(record["_id"]) != ioc_id:
                raise HTTPException(409, "Open the latest IOC before deciding")
            desired = "approved" if data.decision == "approve" else "returned"
            if record["status"] == desired and record["version"] == data.version + 1 and record.get("decided_by") == principal["user"]["_id"] and record.get("decision_reason") == data.reason:
                return self.p.detail(principal, target, session)
            if record["status"] != "pending" or record["version"] != data.version or self.stale(record, indent) or indent["status"] != "sent":
                raise HTTPException(409, "The indent, quotations or IOC changed. Ask the Doctor for a fresh recommendation.")
            # Recheck expiry, connections and minimums; the approved allocation must still be orderable.
            if data.decision == "approve":
                from .pharmacy_schemas import AllocationInput
                preview = self.p.preview(principal, target, AllocationInput(version=indent["version"], allocations=record["allocations"]), session, True)
                if preview["issues"]:
                    raise HTTPException(422, ". ".join(preview["issues"]))
            at = datetime.now(timezone.utc)
            self.db.pharmacy_iocs.update_one({"_id": record["_id"]}, {"$inc": {"version": 1}, "$set": {
                "status": desired, "decided_at": at, "decided_by": principal["user"]["_id"], "decision_reason": data.reason,
                "updated_at": at, "updated_by": principal["user"]["_id"], "basis_version": indent["version"] + 1,
            }}, session=session)
            self.db.pharmacy_indents.update_one({"_id": indent["_id"]}, {"$inc": {"version": 1}, "$set": {"updated_at": at, "updated_by": principal["user"]["_id"]}}, session=session)
            self.p.audit(principal, indent, "pharmacy.ioc_" + desired, request_id, session, {"ioc_code": record["code"], "ioc_total": record["preview"]["total"], "decision_reason": data.reason})
            return self.p.detail(principal, target, session)
        return self.p.service.transact(action)

    def require_approved(self, indent, digest, session):
        record = self.latest(indent["_id"], session)
        if not record or record["status"] != "approved" or self.stale(record, indent) or record["allocation_fingerprint"] != digest:
            raise HTTPException(409, "Doctor recommendation and IOC approval are required for this exact allocation before confirming orders")
        return record
