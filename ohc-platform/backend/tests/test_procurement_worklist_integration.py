"""Use a disposable MongoDB to exercise the procurement aggregation and pagination."""
import os
import unittest
from datetime import datetime, timezone
from types import SimpleNamespace
from uuid import uuid4

from bson import ObjectId
from bson.decimal128 import Decimal128
from fastapi import HTTPException
from pymongo import MongoClient

from app.pharmacy_worklist import ProcurementWorklist


@unittest.skipUnless(os.environ.get("PROCUREMENT_TEST_MONGO"), "Requires disposable MongoDB")
class ProcurementWorklistTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.client = MongoClient(os.environ["PROCUREMENT_TEST_MONGO"], serverSelectionTimeoutMS=5000)
        cls.db = cls.client[f"procurement_worklist_qa_{uuid4().hex}"]
        cls.buyer, cls.other, cls.supplier, cls.actor = (ObjectId() for _ in range(4))
        cls.db.memberships.insert_many([
            {"organisation_id": org, "user_id": cls.actor, "role": "ADMIN", "active": True}
            for org in (cls.buyer, cls.supplier)
        ])
        cls.principal = {"user": {"_id": cls.actor}}
        cls.internal = cls.worklist(cls.buyer, "internal")
        cls.commercial = cls.worklist(cls.supplier, "commercial")
        for index in range(21):
            cls.indent(f"IND-DRAFT-{index}", "draft")
        pending = cls.indent("IND-PENDING")
        approved = cls.indent("IND-APPROVED")
        for indent, status in ((pending, "pending"), (approved, "approved")):
            cls.db.pharmacy_iocs.insert_one({
                "indent_id": indent, "status": status, "request_revision": 1, "basis_version": 1,
                "preview": {"total": Decimal128("100.00")},
            })
        cls.order("READY", "verified", {})
        cls.order("PART", "partially_received", {"line": 1})
        completed = cls.order("COMPLETE", "received", {"line": 2})
        cls.order("INVOICE")
        cls.order("OTHER", "received", {"line": 2}, buyer=cls.other)
        cls.db.pharmacy_delivery_receipts.insert_many([
            {"organisation_id": org, "invoice_id": completed, "number": number,
             "created_at": datetime(2026, 12, day, tzinfo=timezone.utc)}
            for org, number, day in ((cls.buyer, "GRN-00001", 8), (cls.buyer, "GRN-00002", 9),
                                     (cls.other, "GRN-FOREIGN", 10))
        ])

    @classmethod
    def tearDownClass(cls):
        cls.client.drop_database(cls.db.name)
        cls.client.close()

    @classmethod
    def worklist(cls, organisation_id, pharmacy_mode):
        return ProcurementWorklist(SimpleNamespace(
            db=cls.db, guard=lambda principal: {"_id": organisation_id, "pharmacy_mode": pharmacy_mode},
        ))

    @classmethod
    def indent(cls, code, status="sent", buyer=None):
        return cls.db.pharmacy_indents.insert_one({
            "code": code, "buyer_id": buyer or cls.buyer, "buyer_name": "Test OHC", "status": status,
            "version": 1, "request_revision": 1, "created_at": datetime(2026, 12, 8, tzinfo=timezone.utc),
            "items": [{}], "suppliers": [{"id": str(cls.supplier), "name": "Metro Pharmacy"}],
        }).inserted_id

    @classmethod
    def order(cls, code, invoice_status=None, received=None, buyer=None):
        buyer = buyer or cls.buyer
        indent = cls.indent(f"IND-{code}", "ordered", buyer)
        order = cls.db.pharmacy_orders.insert_one({
            "code": f"PO-{code}", "indent_id": indent, "buyer_id": buyer, "supplier_id": cls.supplier,
            "supplier_name": "Metro Pharmacy", "total": Decimal128("100.00"),
            "lines": [{"id": "line", "quantity": 2, "name": "Demo item", "unit": "each"}],
        }).inserted_id
        if invoice_status:
            return cls.db.pharmacy_supplier_invoices.insert_one({
                "order_id": order, "buyer_id": buyer, "supplier_id": cls.supplier, "active": True,
                "status": invoice_status, "total": Decimal128("100.00"), "invoice_number": f"INV-{code}",
                "received_quantities": received, "revision": 1,
            }).inserted_id

    def list(self, view="all", **kwargs):
        return self.internal.listing(self.principal, view=view, **kwargs)

    def test_grouped_views_filter_before_pagination(self):
        first = self.list("indents")
        second = self.list("indents", page=2)
        self.assertEqual((first["total"], len(first["items"]), len(second["items"])), (23, 20, 3))
        self.assertTrue(all(not row["order_id"] for row in first["items"] + second["items"]))
        self.assertTrue({row["id"] for row in first["items"]}.isdisjoint(row["id"] for row in second["items"]))
        approvals = self.list("approval_worklist")
        self.assertEqual({row["stage"] for row in approvals["items"]}, {"approval", "po_pending"})
        self.assertEqual(approvals["counts"]["approvals"], 1)
        self.assertEqual(self.list("orders")["total"], 4)
        self.assertEqual({row["stage"] for row in self.list("receipt_worklist")["items"]}, {"receipt", "partial", "completed"})
        self.assertEqual(self.list("receipts")["total"], 2)

    def test_receipt_search_and_latest_receipt_are_scoped(self):
        result = self.list("receipt_worklist", search="grn-00001")
        self.assertEqual(result["total"], 1)
        self.assertEqual(result["items"][0]["receipt_number"], "GRN-00002")
        self.assertEqual(self.list(search="GRN-FOREIGN")["total"], 0)
        self.assertEqual(self.list("indents", search="Metro")["total"], 23)

    def test_commercial_views_keep_existing_contract(self):
        receipts = self.commercial.listing(self.principal, view="receipts")
        self.assertEqual({row["stage"] for row in receipts["items"]}, {"receipt", "partial"})
        self.assertTrue(all("receipt_number" not in row for row in receipts["items"]))
        with self.assertRaises(HTTPException) as error:
            self.commercial.listing(self.principal, view="receipt_worklist")
        self.assertEqual(error.exception.status_code, 422)
