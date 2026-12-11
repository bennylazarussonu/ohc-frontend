"""Verify location reports with a disposable MongoDB replica set."""
import os
import unittest
from datetime import datetime, timezone
from types import SimpleNamespace
from uuid import uuid4

from bson import ObjectId
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient
from pymongo import MongoClient
from unittest.mock import patch

from app.dispensing_routes import mount_dispensing
from app.stock_reports import StockReportQuery, StockReports


@unittest.skipUnless(os.environ.get("STOCK_REPORT_TEST_MONGO"), "Requires disposable MongoDB")
class StockReportsTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.client = MongoClient(os.environ["STOCK_REPORT_TEST_MONGO"], serverSelectionTimeoutMS=5000)
        cls.db = cls.client[f"stock_reports_qa_{uuid4().hex}"]
        cls.org, cls.other, cls.box, cls.foreign, cls.ambulance, cls.drug, cls.supply, cls.batch = (
            ObjectId() for _ in range(8)
        )
        cls.principal = {"organisation": {"modules": ["ohc"]}, "membership": {
            "organisation_id": cls.org, "role": "ADMIN",
        }}
        cls.service = SimpleNamespace(db=cls.db)
        cls.reports = StockReports(cls.service)
        cls.db.fab_zones.insert_many([
            {"_id": cls.box, "organisation_id": cls.org, "zone_name": "Z1"},
            {"_id": cls.foreign, "organisation_id": cls.other, "zone_name": "Other organisation"},
            {"_id": cls.ambulance, "organisation_id": cls.org, "zone_name": "Ambulance", "destination_type": "ambulance"},
        ])
        cls.db.medicines.insert_one({"_id": cls.drug, "organisation_id": cls.org, "drug_name_and_dose": "QA medicine"})
        cls.db.pharmacy_supplies.insert_one({"_id": cls.supply, "organisation_id": cls.org, "name": "QA supply"})
        cls.db.pharmacy_supply_stock.insert_one({
            "_id": cls.batch, "organisation_id": cls.org, "supply_id": cls.supply, "quantity": 12, "remaining": 10,
            "unit": "pieces", "created_at": datetime(2026, 11, 1, tzinfo=timezone.utc),
        })
        cls.db.supply_movements.insert_many([
            {"organisation_id": cls.org, "supply_id": cls.supply, "batch_id": cls.batch, "kind": kind, "quantity": qty,
             "effective_date": "2026-11-02"} for kind, qty in (("SUPPLY_ISSUE", -3), ("SUPPLY_RETURN", 1))
        ])
        cls.db.stock_movements.insert_many([
            {"organisation_id": org, "medicine_id": cls.drug, "batch_id": ObjectId(), "location_kind": location,
             "zone_id": zone, "kind": kind, "quantity": qty, "effective_date": f"2026-10-{day:02}" if day == 31 else f"2026-11-{day:02}"}
            for org, location, zone, kind, qty, day in (
                (cls.org, "central", None, "RECEIPT", 80, 31),
                (cls.org, "central", None, "RECEIPT", 100, 1),
                (cls.org, "central", None, "FAB_ALLOCATION", -20, 2),
                (cls.org, "zone", cls.box, "FAB_ALLOCATION", 20, 2),
                (cls.org, "central", None, "DISPENSE", -30, 2),
                (cls.org, "central", None, "PRESCRIPTION_RETURN", 5, 3),
                (cls.org, "central", None, "CONSUMED_ADJUSTMENT", -2, 2),
                (cls.org, "central", None, "EXPIRY", -4, 2),
                (cls.org, "zone", cls.box, "FAB_CONSUMPTION", -8, 3),
                (cls.org, "zone", cls.ambulance, "FAB_OPENING", 4, 1),
                (cls.other, "zone", cls.foreign, "FAB_CONSUMPTION", -9, 3),
                (cls.other, "central", None, "RECEIPT", 500, 3),
            )
        ])

    @classmethod
    def tearDownClass(cls):
        cls.client.drop_database(cls.db.name)
        cls.client.close()

    def run_report(self, **filters):
        query = StockReportQuery(**({"date_from": "2026-11-01", "date_to": "2026-11-03"} | filters))
        return self.reports.report(self.principal, query)

    def test_inclusive_balances_supply_and_location_isolation(self):
        rows = self.run_report(location="all")["items"]
        values = {row["location_id"]: row for row in rows if row["item_name"] == "QA medicine"}
        self.assertEqual(set(values), {"central", str(self.box), str(self.ambulance)})
        central = values["central"]
        fields = ("opening_units", "stock_in_units", "stock_out_units", "adjustment_units", "closing_units")
        self.assertEqual([central[key] for key in fields], [80, 105, 52, -4, 129])
        self.assertEqual(values[str(self.box)]["closing_units"], 12)
        self.assertEqual(values[str(self.ambulance)]["closing_units"], 4)
        supply = next(row for row in rows if row["item_name"] == "QA supply")
        self.assertEqual([supply[key] for key in fields], [0, 13, 3, 0, 10])
        self.assertEqual(supply["unit"], "pieces")
        with self.assertRaises(HTTPException) as result:
            self.run_report(location=str(self.foreign))
        self.assertEqual(result.exception.status_code, 404)

    def test_usage_excludes_transfers_opening_supply_issues_and_expiry(self):
        rows = self.run_report(location="all", report="usage")["items"]
        values = {row["location_id"]: (row["net_dispensed_units"], row["site_used_units"]) for row in rows}
        self.assertEqual(values, {"central": (25, 2), str(self.box): (0, 8)})
        central_return = self.run_report(date_from="2026-11-03", report="usage")["items"][0]
        self.assertEqual(central_return["net_dispensed_units"], -5)
        carried = self.run_report(location=str(self.box), date_from="2026-11-04", date_to="2026-11-05")["items"][0]
        self.assertEqual((carried["opening_units"], carried["closing_units"]), (12, 12))

    def test_read_only_http_validation_and_pagination(self):
        app = FastAPI()
        with patch("app.dispensing_routes.clinical_dependencies", return_value=(
            lambda: self.service, lambda: self.principal, lambda: None,
        )):
            mount_dispensing(app, None)
        prefix = "/api/v1/organisation/dispensing/balance-sheet"
        def contents():
            return {name: list(self.db[name].find().sort("_id", 1)) for name in self.db.list_collection_names()}
        before = contents()
        with TestClient(app) as client:
            locations = client.get(prefix + "/locations")
            self.assertEqual(locations.status_code, 200)
            self.assertEqual({row["id"] for row in locations.json()["items"]}, {"central", str(self.box), str(self.ambulance)})
            url = prefix + "/location-report?date_from=2026-11-01&date_to=2026-11-03&location=all&page_size=1"
            pages = [client.get(url + f"&page={number}") for number in range(1, 5)]
            self.assertTrue(all(result.status_code == 200 and result.json()["total"] == 4 for result in pages))
            self.assertEqual(len({result.json()["items"][0]["id"] for result in pages}), 4)
            self.assertEqual(client.get(prefix + "/location-report?date_from=2026-11-03&date_to=2026-11-01").status_code, 422)
        self.assertEqual(contents(), before)
