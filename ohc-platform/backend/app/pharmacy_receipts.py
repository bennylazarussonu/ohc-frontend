"""Transactional, replay-safe partial deliveries against a verified supplier invoice."""

from .wording_templates import snapshot_wording
from datetime import datetime, timezone
from decimal import Decimal

from bson import ObjectId
from bson.decimal128 import Decimal128
from fastapi import HTTPException

from .documents import ProcurementDocument, StockBatchDocument, persisted
from .pharmacy import fingerprint, money
from .pharmacy_stock import public
from .pharmacy_stock_schemas import DeliveryReceiptDocument, SupplyStockDocument
from .worker_schemas import clinical_today


def receipt_progress(invoice, order):
    quantities = invoice.get("received_quantities") or {}
    historical_complete = invoice["status"] == "received" and not quantities
    lines = []
    for line in order["lines"]:
        received = line["quantity"] if historical_complete else quantities.get(line["id"], 0)
        lines.append({"item_id": line["id"], "name": line["name"], "unit": line["unit"],
                      "ordered_quantity": line["quantity"], "received_quantity": received,
                      "pending_quantity": max(0, line["quantity"] - received)})
    pending = sum(line["pending_quantity"] > 0 for line in lines)
    return {"lines": lines, "complete": pending == 0, "pending_item_count": pending}


class GoodsReceipts:
    def __init__(self, documents):
        self.d = documents
        self.p, self.db, self.service = documents.p, documents.db, documents.service

    def public_receipt(self, row, session=None):
        result = public(row)
        result["received_by"] = self.p.person(row.get("created_by"), row["organisation_id"], session)
        return result

    def receive(self, principal, target, data, request_id):
        canonical = data.model_dump(mode="json", exclude={"request_key", "version"})
        for item in canonical["items"]:
            if item.get("review_line_id") is None:
                item.pop("review_line_id", None)
        digest = fingerprint(canonical)
        key = str(data.request_key)

        def action(session):
            org = self.p.guard(principal, "internal", session=session, write=True)
            if not ObjectId.is_valid(target):
                raise HTTPException(404, "Supplier invoice not found")
            invoice = self.db.pharmacy_supplier_invoices.find_one(
                {"_id": ObjectId(target), "buyer_id": org["_id"], "active": True}, session=session)
            if not invoice:
                raise HTTPException(404, "Supplier invoice not found")
            previous = self.db.pharmacy_delivery_receipts.find_one(
                {"invoice_id": invoice["_id"], "request_key": key}, session=session)
            if previous:
                if previous["payload_fingerprint"] != digest:
                    raise HTTPException(409, "This receipt request was already saved with different delivered quantities or details")
                return {"invoice": self.d.metadata(invoice, session), "receipt": self.public_receipt(previous, session)}
            if invoice["status"] == "received":
                historical = self.db.pharmacy_delivery_receipts.find_one(
                    {"invoice_id": invoice["_id"], "request_key": None}, session=session)
                if historical:
                    return {"invoice": self.d.metadata(invoice, session), "receipt": self.public_receipt(historical, session)}
                raise HTTPException(409, "This order has been fully received. No pending quantity remains.")
            if invoice["status"] not in {"verified", "partially_received"} or not invoice.get("verified_at") or not invoice.get("verified_by"):
                raise HTTPException(409, "Verify the uploaded supplier invoice before receiving goods")
            order = self.d.matching_order(invoice, session)
            if data.version is not None and data.version != invoice["version"]:
                raise HTTPException(409, "Another receipt changed the pending quantities. Reload the order before receiving goods.")
            # All receipts serialize on the same invoice, including requests from
            # old clients which do not supply an expected version.
            locked = self.db.pharmacy_supplier_invoices.update_one(
                {"_id": invoice["_id"], "version": invoice["version"]}, {"$inc": {"version": 1}}, session=session)
            if not locked.modified_count:
                raise HTTPException(409, "Pending quantities changed. Reload the order before receiving goods.")
            invoice["version"] += 1
            progress = receipt_progress(invoice, order)
            counts = {line["item_id"]: line["received_quantity"] for line in progress["lines"]}
            ordered = {line["id"]: line for line in order["lines"]}
            if not {line.item_id for line in data.items}.issubset(ordered):
                raise HTTPException(422, "Receive only items from this confirmed order")
            reviewed = {line["id"]: line for line in (invoice.get("receipt_review") or {}).get("lines", [])}
            review_counts = {}
            for receipt in self.db.pharmacy_delivery_receipts.find({"invoice_id": invoice["_id"]}, session=session):
                for item in receipt["items"]:
                    if item.get("review_line_id"):
                        review_key = item["review_line_id"]
                        review_counts[review_key] = review_counts.get(review_key, 0) + item["quantity"]
            today, actor = clinical_today(), principal["user"]["_id"]
            delivered = []
            for actual in data.items:
                item_id = actual.item_id
                line = ordered[item_id]
                source = None
                before = counts[item_id]
                pending = line["quantity"] - before
                if actual.quantity > pending:
                    raise HTTPException(409, f"{line['name']}: only {pending} {line['unit']} remain pending")
                if actual.review_line_id:
                    source = reviewed.get(actual.review_line_id)
                    if not source or source["item_id"] != item_id:
                        raise HTTPException(409, "Reviewed batch details changed. Reload the invoice before receiving.")
                    if review_counts.get(actual.review_line_id, 0) + actual.quantity > source["quantity"]:
                        raise HTTPException(409, f"{line['name']}: this exceeds the remaining reviewed batch quantity.")
                    review_counts[actual.review_line_id] = review_counts.get(actual.review_line_id, 0) + actual.quantity
                if line.get("kind", "medicine") == "medicine" and (not actual.manufacturer_batch or not actual.expiry_date):
                    raise HTTPException(422, f"Enter the batch number and expiry for {line['name']}")
                if actual.expiry_date and actual.expiry_date < today:
                    raise HTTPException(422, f"{line['name']} is expired and cannot enter dispensary stock")
                counts[item_id] += actual.quantity
                full_value = line["net"].to_decimal() + line["tax"].to_decimal()
                allocated = money(full_value * counts[item_id] / line["quantity"]) - money(full_value * before / line["quantity"])
                delivered.append({"receipt_line_id": ObjectId(), "item_id": item_id, "name": line["name"],
                    **({"review_line_id": actual.review_line_id} if actual.review_line_id else {}),
                    "kind": line.get("kind", "medicine"), "brand": line.get("brand") or (source or {}).get("brand", ""), "unit": line["unit"],
                    "quantity": actual.quantity, "manufacturer_batch": actual.manufacturer_batch,
                    "expiry_date": actual.expiry_date.isoformat() if actual.expiry_date else None,
                    "mrp": Decimal128(actual.mrp) if actual.mrp is not None else None, "pack_size": actual.pack_size,
                    "value": Decimal128(allocated)})
            complete = all(counts[line["id"]] == line["quantity"] for line in order["lines"])
            goods = sum((line["value"].to_decimal() for line in delivered), Decimal(0))
            freight = order["delivery_charge"].to_decimal() if complete else Decimal(0)
            delivery = persisted(DeliveryReceiptDocument, **snapshot_wording(self.p.service, principal, 'receipt', session), **self.p.stamp(principal,
                organisation_id=org["_id"], invoice_id=invoice["_id"], number=self.p.number(org["_id"], "GRN", session),
                invoice_number=invoice["invoice_number"], supplier_name=order["supplier_name"],
                total=Decimal128(goods + freight), goods_total=Decimal128(goods), delivery_charge=Decimal128(freight),
                request_key=key, payload_fingerprint=digest, items=delivered))
            self.db.pharmacy_delivery_receipts.insert_one(delivery, session=session)
            self.stock(principal, org, invoice, order, delivery, ordered, today, request_id, session)
            now = datetime.now(timezone.utc)
            update = {"status": "received" if complete else "partially_received", "received_quantities": counts,
                      "received_at": now if complete else None, "received_by": actor if complete else None,
                      "updated_at": now, "updated_by": actor}
            self.db.pharmacy_supplier_invoices.update_one({"_id": invoice["_id"]}, {"$set": update}, session=session)
            invoice.update(update)
            self.service.audit(session, "pharmacy.supplier_invoice_received" if complete else "pharmacy.supplier_invoice_partially_received",
                actor, org["_id"], invoice["_id"], request_id,
                metadata={"order_id": str(order["_id"]), "order_code": order["code"], "invoice_number": invoice["invoice_number"],
                          "grn": delivery["number"], "item_count": len(delivered), "receipt_total": str(goods + freight),
                          "received_quantities": {key: sum(line["quantity"] for line in delivered if line["item_id"] == key)
                                                  for key in {line["item_id"] for line in delivered}},
                          "pending_quantities": {line["id"]: line["quantity"] - counts[line["id"]] for line in order["lines"]}})
            return {"invoice": self.d.metadata(invoice, session), "receipt": self.public_receipt(delivery, session)}

        return self.service.transact(action, duplicate_detail="This delivery was already recorded. Reload its receipt.")

    def stock(self, principal, org, invoice, order, delivery, ordered, today, request_id, session):
        medicine_items = [item for item in delivery["items"] if item["kind"] == "medicine"]
        procurement = None
        if medicine_items:
            items = []
            for item in medicine_items:
                line = ordered[item["item_id"]]
                approved_gross = (line["net"].to_decimal() + line["tax"].to_decimal()) / line["quantity"]
                gross = item["value"].to_decimal() / item["quantity"]
                items.append({"medicine_id": str(line["medicine_id"]), "medicine_name": line["name"], "brand": item["brand"],
                    "units": item["quantity"], "gst_rate": str(line["tax_percent"].to_decimal()),
                    "per_unit_cost": str(gross), "rate_including_gst": str(approved_gross),
                    "rate_excluding_gst": str(line["net"].to_decimal() / line["quantity"]),
                    "item_total_cost": str(item["value"].to_decimal()), "expiry_date": item["expiry_date"]})
            meta = self.p.stamp(principal)
            meta.pop("version")
            procurement = persisted(ProcurementDocument, **meta, organisation_id=org["_id"],
                number=self.service.inventory.number("procurement", org["_id"], principal["user"]["_id"], session),
                source_invoice_id=invoice["_id"], delivery_receipt_id=delivery["_id"],
                request_key=f"supplier-invoice-receipt:{invoice['_id']}:{delivery['_id']}",
                payload_fingerprint=delivery["payload_fingerprint"], procured_from=order["supplier_name"],
                procurement_date=today.isoformat(), total_cost=Decimal128(sum((item["value"].to_decimal() for item in medicine_items), Decimal(0))), items=items)
            self.db.procurements.insert_one(procurement, session=session)
        for item in delivery["items"]:
            line = ordered[item["item_id"]]
            # Allocate the rounded receipt value to its actual stock units.
            # Otherwise split batches with fractional GST can gain a paise.
            gross = item["value"].to_decimal() / item["quantity"]
            if item["kind"] == "medicine":
                medicine = self.service.medicines.get(principal, str(line["medicine_id"]), session=session)
                defaults = self.db.pharmacy_medicine_defaults.find_one({"organisation_id": org["_id"], "medicine_id": medicine["_id"]}, session=session)
                if not defaults or defaults["unit"] != line["unit"]:
                    raise HTTPException(422, f"Confirm the purchasing unit for {line['name']} in Medicine master before receiving stock")
                self.service.medicines.register_received_brand(principal, str(medicine["_id"]), item["brand"], request_id, session, source_id=invoice["_id"])
                batch = persisted(StockBatchDocument, **self.p.stamp(principal,
                    organisation_id=org["_id"], number=self.service.inventory.number("stock_batch", org["_id"], principal["user"]["_id"], session),
                    procurement_id=procurement["_id"], medicine_id=medicine["_id"], item_name=line["name"], brand=item["brand"],
                    units=item["quantity"], received_units=item["quantity"], per_unit_cost=Decimal128(gross), procurement_date=today.isoformat(),
                    expiry_date=item["expiry_date"], vendor=order["supplier_name"], manufacturer_batch=item["manufacturer_batch"],
                    mrp=item["mrp"], pack_size=item["pack_size"]))
                self.db.stock_batches.insert_one(batch, session=session)
                self.service.inventory.move(principal, batch, "RECEIPT", item["quantity"], today.isoformat(), procurement["_id"], session, amount=item["value"].to_decimal())
            else:
                supply = self.db.pharmacy_supplies.find_one({"_id": ObjectId(line["supply_id"]), "organisation_id": org["_id"], "kind": item["kind"]}, session=session)
                if not supply or supply["unit"] != line["unit"]:
                    raise HTTPException(422, f"Supply catalogue unit no longer matches {line['name']}")
                stock = persisted(SupplyStockDocument, **self.p.stamp(principal,
                    organisation_id=org["_id"], supply_id=supply["_id"], invoice_id=invoice["_id"],
                    source_batch_id=item["receipt_line_id"], delivery_receipt_id=delivery["_id"],
                    kind=item["kind"], name=line["name"], brand=item["brand"], unit=line["unit"], quantity=item["quantity"], remaining=item["quantity"],
                    manufacturer_batch=item["manufacturer_batch"], expiry_date=item["expiry_date"],
                    mrp=item["mrp"], pack_size=item["pack_size"],
                    unit_cost=Decimal128(gross), supplier_name=order["supplier_name"]))
                self.db.pharmacy_supply_stock.insert_one(stock, session=session)
