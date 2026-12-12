"""Exercise Administrator partial dispensing on an isolated disposable replica set."""
import os
import unittest
from uuid import uuid4

import test_admin_opd_integration as fixtures
from bson import Decimal128, ObjectId
from fastapi import HTTPException

from app.documents import StockBatchDocument, persisted, request_context
from app.medicine_schemas import MedicineCreate
from app.opd_schemas import OPDCreate
from app.prescription_fill_schemas import PrescriptionFill


@unittest.skipUnless(os.environ.get('ADMIN_OPD_TEST_MONGO'), 'Needs disposable test MongoDB')
class AdministratorPartialDispensingTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        fixtures.AdministratorOPDTests.setUpClass()

    @classmethod
    def tearDownClass(cls):
        fixtures.AdministratorOPDTests.tearDownClass()

    def setUp(self):
        self.f = fixtures.AdministratorOPDTests()
        self.f.setUp()
        self.svc, self.db, self.admin = self.f.svc, self.f.db, self.f.admin
        medicine = self.svc.medicines.create(self.admin, MedicineCreate(drug_name_and_dose='TAB.DUMMY PARTIAL', dose_unit='tablet', brands=['Brand']), 'dummy-master')
        self.batch = persisted(StockBatchDocument, organisation_id=self.f.org, number=1, procurement_id=ObjectId(),
            medicine_id=ObjectId(medicine['id']), item_name=medicine['drug_name_and_dose'], brand='Brand',
            units=20, received_units=20, per_unit_cost=Decimal128('1.00'), procurement_date='2026-12-01',
            expiry_date='2028-12-31', vendor='DUMMY ONLY', created_at=self.f.now, updated_at=self.f.now)
        self.db.stock_batches.insert_one(self.batch)
        self.record = self.svc.opd.create(self.admin, OPDCreate(request_key=uuid4(), worker_id=str(self.f.worker['_id']),
            worker_version=self.db.workers.find_one({'_id': self.f.worker['_id']})['version'],
            presenting_complaint='DUMMY TEST ONLY', weight=65, status='Finished', treating_doctor_id=self.f.doctor_id,
            prescriptions=[{'medicine_id': medicine['id'], 'medicine_name': medicine['drug_name_and_dose'], 'brand': 'Brand',
                'dose': 5, 'dose_unit': 'tablet', 'frequency': 'OD', 'days': 5, 'route_of_administration': 'Oral', 'quantity': 25}]), 'dummy-opd')
        request_context.get().update(path='/api/v1/organisation/dispensing/prescriptions/{target}/fill', method='POST')

    def tearDown(self):
        self.f.tearDown()

    def request(self, units):
        preview = self.svc.prescription_fills.preview(self.admin, self.record['id'])
        row = preview['rows'][0]
        return PrescriptionFill(request_key=uuid4(), opd_version=preview['version'], worker_version=preview['worker_version'],
            items=[{'prescription_id': row['id'], 'units': units, 'batches': row['stock_options'][0]['batches']}])

    def test_admin_partial_supply_leaves_balance_pending_and_retry_does_not_duplicate(self):
        data = self.request(10)
        receipt = self.svc.prescription_fills.fill(self.admin, self.record['id'], data, 'dummy-fill')
        self.assertEqual(sum(row['units'] for row in receipt['items']), 10)
        preview = self.svc.prescription_fills.preview(self.admin, self.record['id'])
        self.assertEqual(preview['status'], 'PARTIAL')
        self.assertEqual(preview['rows'][0]['outstanding_units'], 15)
        self.assertEqual(self.db.stock_batches.find_one({'_id': self.batch['_id']})['units'], 10)
        same = self.svc.prescription_fills.fill(self.admin, self.record['id'], data, 'dummy-retry')
        self.assertEqual(same['id'], receipt['id'])
        self.assertEqual(self.db.dispenses.count_documents({}), 1)
        self.assertEqual(self.db.stock_batches.find_one({'_id': self.batch['_id']})['units'], 10)

    def test_more_than_usable_stock_is_rejected_without_writing(self):
        with self.assertRaises(HTTPException) as error:
            self.svc.prescription_fills.fill(self.admin, self.record['id'], self.request(21), 'dummy-over-stock')
        self.assertEqual(error.exception.status_code, 409)
        self.assertEqual(self.db.stock_batches.find_one({'_id': self.batch['_id']})['units'], 20)
        self.assertEqual(self.db.dispenses.count_documents({}), 0)

    def test_more_than_remaining_prescription_is_rejected_even_if_stock_increases(self):
        self.svc.prescription_fills.fill(self.admin, self.record['id'], self.request(10), 'dummy-first-fill')
        self.db.stock_batches.update_one({'_id': self.batch['_id']}, {'$set': {'units': 30}, '$inc': {'version': 1}})
        with self.assertRaises(HTTPException) as error:
            self.svc.prescription_fills.fill(self.admin, self.record['id'], self.request(16), 'dummy-over-balance')
        self.assertEqual(error.exception.status_code, 409)
        self.assertEqual(self.db.stock_batches.find_one({'_id': self.batch['_id']})['units'], 30)
        self.assertEqual(self.db.dispenses.count_documents({}), 1)
