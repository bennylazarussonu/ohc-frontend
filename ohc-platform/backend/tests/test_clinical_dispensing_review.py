"""Clinical review of sample OPDs on a disposable replica set only."""
import os
import unittest
from uuid import uuid4

from bson import ObjectId
from fastapi import HTTPException
from app.opd_schemas import OPDCreate, OPDUpdate
import test_partial_dispense_integration as fixtures


@unittest.skipUnless(os.environ.get('ADMIN_OPD_TEST_MONGO'), 'Needs disposable test MongoDB')
class ClinicalDispensingReviewTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        fixtures.AdministratorPartialDispensingTests.setUpClass()

    @classmethod
    def tearDownClass(cls):
        fixtures.AdministratorPartialDispensingTests.tearDownClass()

    def setUp(self):
        self.f = fixtures.AdministratorPartialDispensingTests()
        self.f.setUp()
        self.db, self.svc, self.admin = self.f.db, self.f.svc, self.f.admin
        self.record = self.f.record
        self.db.opd.update_one({'_id': ObjectId(self.record['id'])}, {'$set': {'data_context': 'classroom'}})

    def tearDown(self):
        self.f.tearDown()

    def update(self, **changes):
        clinical = {key: value for key, value in self.record['clinical'].items() if key != 'bmi'}
        return OPDUpdate(**{**clinical, 'version': self.record['version'], 'status': 'Finished',
                           'prescriptions': self.record['prescriptions'], **changes})

    def test_sample_stays_blocked_until_explicit_clinical_review(self):
        before = self.db.opd.find_one({'_id': ObjectId(self.record['id'])})
        with self.assertRaises(HTTPException):
            self.svc.prescription_fills.preview(self.admin, self.record['id'])
        with self.assertRaises(HTTPException):
            self.svc.opd.update(self.admin, self.record['id'], self.update(), 'dummy-unreviewed')
        self.assertEqual(self.db.opd.find_one({'_id': before['_id']}), before)
        self.assertEqual(self.db.stock_batches.find_one({'_id': self.f.batch['_id']})['units'], 20)

    def test_admin_review_changes_only_selected_encounter_and_then_partial_fill_works(self):
        other = {**self.db.opd.find_one({'_id': ObjectId(self.record['id'])}), '_id': ObjectId(), 'request_key': str(uuid4()), 'number': 2}
        self.db.opd.insert_one(other)
        users, workers = list(self.db.users.find({})), list(self.db.workers.find({}))
        saved = self.svc.opd.update(self.admin, self.record['id'], self.update(clinical_reviewed=True), 'dummy-reviewed')
        self.assertEqual(saved['data_context'], 'clinical')
        self.assertEqual(self.db.opd.find_one({'_id': other['_id']}), other)
        self.assertEqual(list(self.db.users.find({})), users)
        self.assertEqual(list(self.db.workers.find({})), workers)
        self.assertEqual(self.db.stock_batches.find_one({'_id': self.f.batch['_id']})['units'], 20)
        self.f.record = saved
        data = self.f.request(4)
        receipt = self.svc.prescription_fills.fill(self.admin, saved['id'], data, 'dummy-fill')
        self.assertEqual(sum(row['units'] for row in receipt['items']), 4)
        self.assertEqual(self.db.stock_batches.find_one({'_id': self.f.batch['_id']})['units'], 16)
        audit = self.db.audit.find_one({'action': 'opd.updated', 'target_id': ObjectId(saved['id'])})
        self.assertTrue(audit['metadata']['clinical_reviewed'])
        self.assertEqual(audit['metadata']['previous_data_context'], 'classroom')

    def test_doctor_review_is_scoped_and_employee_or_foreign_tenant_cannot_release_sample(self):
        for actor in (self.f.f.employee, self.f.f.other_doctor):
            with self.assertRaises(HTTPException):
                self.svc.opd.update(actor, self.record['id'], self.update(clinical_reviewed=True), 'dummy-denied')
        self.assertEqual(self.db.opd.find_one({'_id': ObjectId(self.record['id'])})['data_context'], 'classroom')
        saved = self.svc.opd.update(self.f.f.doctor, self.record['id'], self.update(clinical_reviewed=True), 'dummy-doctor')
        self.assertEqual(saved['data_context'], 'clinical')

    def test_reviewed_new_visit_can_be_clinical_despite_old_worker_sample_configuration(self):
        worker = self.f.f.worker
        self.db.classroom_setups.insert_one({'organisation_id': worker['organisation_id'], 'enabled': True, 'all_workers': True})
        data = OPDCreate(request_key=uuid4(), worker_id=str(worker['_id']), worker_version=worker['version'],
                         presenting_complaint='DUMMY verified patient', weight=65, status='Finished',
                         treating_doctor_id=self.f.f.doctor_id, clinical_reviewed=True)
        first = self.svc.opd.create(self.admin, data, 'dummy-reviewed-create')
        retry = self.svc.opd.create(self.admin, data, 'dummy-reviewed-retry')
        self.assertEqual(first['id'], retry['id'])
        self.assertEqual(first['data_context'], 'clinical')
        self.assertEqual(self.db.stock_batches.find_one({'_id': self.f.batch['_id']})['units'], 20)
