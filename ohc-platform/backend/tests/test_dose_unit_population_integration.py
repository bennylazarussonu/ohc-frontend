"""Authorised unit backfill and OPD regression on an isolated replica set."""
import importlib.util
import os
from pathlib import Path
import unittest
from uuid import uuid4

import test_admin_opd_integration as fixtures
from fastapi import HTTPException
from app.medicine_schemas import MedicineCreate
from app.opd_schemas import OPDCreate

script = Path(__file__).with_name('populate_explicit_dose_units.py')
if not script.exists():
    script = Path(__file__).parents[1] / 'scripts' / 'populate_explicit_dose_units.py'
spec = importlib.util.spec_from_file_location('unit_population', script)
population = importlib.util.module_from_spec(spec)
spec.loader.exec_module(population)


@unittest.skipUnless(os.environ.get('ADMIN_OPD_TEST_MONGO'), 'Needs disposable MongoDB')
class DoseUnitPopulationTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        fixtures.AdministratorOPDTests.setUpClass()

    @classmethod
    def tearDownClass(cls):
        fixtures.AdministratorOPDTests.tearDownClass()

    def setUp(self):
        self.f = fixtures.AdministratorOPDTests()
        self.f.setUp()
        self.svc, self.db, self.org = self.f.svc, self.f.db, self.f.org
        for name in ['TAB.DUMMY_500MG', 'CAP.ACITRETIN_25MG', 'AEROS/BLIS/PWD_DUMMY', 'CRM.DUMMY_30GM']:
            m = self.svc.medicines.create(self.f.admin, MedicineCreate(drug_name_and_dose=name, route_of_administration='Oral'), 'dummy')
            self.db.medicines.update_one({'number': m['number']}, {'$unset': {'dose_unit': ''}})

    def tearDown(self):
        self.f.tearDown()

    def plan(self):
        return population.make_plan(list(self.db.medicines.find({})), self.org)

    def test_population_is_scoped_idempotent_and_preserves_other_fields(self):
        records = list(self.db.medicines.find({}))
        foreign = dict(records[0], _id=__import__('bson').ObjectId(), organisation_id=self.f.other)
        self.db.medicines.insert_one(foreign)
        configured = records[0]
        self.db.medicines.update_one({'_id': configured['_id']}, {'$set': {'dose_unit': 'mg'}})
        before = list(self.db.medicines.find({}))
        self.assertEqual(population.apply_plan(self.svc, self.plan(), self.org, 'dummy-populate'), 1)
        for old in before:
            new = self.db.medicines.find_one({'_id': old['_id']})
            if new.get('dose_unit') != old.get('dose_unit'):
                self.assertEqual(new['dose_unit'], 'capsule')
                self.assertEqual(new['version'], old['version'] + 1)
                for key in set(old) | set(new):
                    if key not in {'dose_unit', 'version', 'updated_at', 'updated_by'}:
                        self.assertEqual(new.get(key), old.get(key))
            else:
                self.assertEqual(new, old)
        self.assertEqual(self.plan(), [])
        self.assertEqual(self.db.audit.count_documents({'action': 'medicine.dose_unit_populated'}), 1)

    def test_stale_plan_rolls_back_every_write(self):
        plan = self.plan()
        self.db.medicines.update_one({'_id': plan[-1]['id']}, {'$inc': {'version': 1}})
        before = list(self.db.medicines.find({}))
        with self.assertRaises(ValueError):
            population.apply_plan(self.svc, plan, self.org, 'dummy-stale')
        self.assertEqual(list(self.db.medicines.find({})), before)
        self.assertEqual(self.db.audit.count_documents({'action': 'medicine.dose_unit_populated'}), 0)

    def test_blank_master_reproduces_error_then_admin_and_doctor_can_save(self):
        m = self.db.medicines.find_one({'drug_name_and_dose': 'CAP.ACITRETIN_25MG'})
        def data():
            return OPDCreate(request_key=uuid4(), worker_id=str(self.f.worker['_id']),
                worker_version=self.db.workers.find_one({'_id': self.f.worker['_id']})['version'],
                presenting_complaint='DUMMY ONLY', weight=65, status='Finished', treating_doctor_id=self.f.doctor_id,
                prescriptions=[{'medicine_id': str(m['_id']), 'medicine_name': m['drug_name_and_dose'],
                    'dose': 2, 'dose_unit': 'capsule', 'frequency': 'OD', 'days': 3,
                    'route_of_administration': 'Oral', 'quantity': 6}])
        with self.assertRaises(HTTPException) as error:
            self.svc.opd.create(self.f.admin, data(), 'dummy-blocked')
        self.assertIn('dose unit in the medicine catalogue', error.exception.detail)
        self.assertEqual(self.db.opd.count_documents({}), 0)
        population.apply_plan(self.svc, self.plan(), self.org, 'dummy-backfill')
        for actor in [self.f.admin, self.f.doctor]:
            result = self.svc.opd.create(actor, data(), 'dummy-save')
            self.assertEqual(result['prescriptions'][0]['dose_unit'], 'capsule')
            self.assertEqual(result['prescriptions'][0]['quantity'], 6)
