"""Prescription-owned units and administrator self profiles on disposable MongoDB."""
import os
import unittest
from uuid import uuid4

import test_admin_opd_integration as fixtures
from bson import ObjectId
from fastapi import HTTPException
from pydantic import ValidationError
from app.medicine_schemas import MedicineCreate
from app.opd_schemas import OPDCreate, OPDUpdate
from app.schemas import DoctorSelfSave


@unittest.skipUnless(os.environ.get('ADMIN_OPD_TEST_MONGO'), 'Needs disposable replica set')
class CompactOPDTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        fixtures.AdministratorOPDTests.setUpClass()

    @classmethod
    def tearDownClass(cls):
        fixtures.AdministratorOPDTests.tearDownClass()

    def setUp(self):
        self.f = fixtures.AdministratorOPDTests(); self.f.setUp()
        self.svc, self.db, self.admin = self.f.svc, self.f.db, self.f.admin
        self.db.counters.insert_one({'_id': f'doctor:{self.f.org}', 'value': 1})

    def tearDown(self):
        self.f.tearDown()

    def profile(self, version=0, **changes):
        return DoctorSelfSave(version=version, **{
            'name': 'Dr DUMMY ADMIN', 'qualification': 'MBBS', 'designation': 'Medical Officer',
            'regn_no': 'DUMMY-SELF', **changes})

    def encounter(self, medicine=None, unit='capsule', doctor_id=True):
        prescriptions = [] if medicine is None else [{
            'medicine_id': medicine['id'], 'medicine_name': medicine['drug_name_and_dose'],
            'dose': 2, 'dose_unit': unit, 'frequency': 'OD', 'days': 3,
            'route_of_administration': 'Oral', 'quantity': 6}]
        return OPDCreate(request_key=uuid4(), worker_id=str(self.f.worker['_id']),
            worker_version=self.db.workers.find_one({'_id': self.f.worker['_id']})['version'],
            presenting_complaint='DUMMY ONLY', weight=65, status='Finished',
            treating_doctor_id=self.f.doctor_id if doctor_id else None, prescriptions=prescriptions)

    def test_blank_catalogue_unit_allows_doctor_and_admin_choice_without_master_write(self):
        medicine = self.svc.medicines.create(self.admin, MedicineCreate(drug_name_and_dose='DUMMY UNIT CHOICE'), 'dummy')
        before = self.db.medicines.find_one({'_id': ObjectId(medicine['id'])})
        for actor in [self.admin, self.f.doctor]:
            saved = self.svc.opd.create(actor, self.encounter(medicine), 'dummy-choice')
            self.assertEqual(saved['prescriptions'][0]['dose_unit'], 'capsule')
            self.assertEqual(saved['prescriptions'][0]['quantity'], 6)
        self.assertEqual(self.db.medicines.find_one({'_id': before['_id']}), before)
        self.assertEqual(self.db.dispenses.count_documents({}), 0)

    def test_catalogue_default_does_not_override_prescribing_choice_or_correction(self):
        m = self.svc.medicines.create(self.admin, MedicineCreate(drug_name_and_dose='DUMMY DEFAULT', dose_unit='mg'), 'dummy')
        saved = self.svc.opd.create(self.admin, self.encounter(m), 'dummy-create')
        self.assertEqual(saved['prescriptions'][0]['dose_unit'], 'capsule')
        row = {**saved['prescriptions'][0], 'dose_unit': 'tablet'}
        update = OPDUpdate(version=saved['version'], presenting_complaint='DUMMY corrected', weight=65,
                           status='Finished', prescriptions=[row])
        corrected = self.svc.opd.update(self.admin, saved['id'], update, 'dummy-correct')
        self.assertEqual(corrected['prescriptions'][0]['dose_unit'], 'tablet')
        self.assertEqual(self.db.medicines.find_one({'_id': ObjectId(m['id'])})['dose_unit'], 'mg')

    def test_dose_still_needs_valid_unit_on_this_prescription(self):
        m = self.svc.medicines.create(self.admin, MedicineCreate(drug_name_and_dose='DUMMY REQUIRED UNIT'), 'dummy')
        with self.assertRaises(ValidationError):
            self.encounter(m, unit=None)
        self.assertEqual(self.db.opd.count_documents({}), 0)

    def test_self_profile_uses_same_login_and_is_automatically_snapshotted(self):
        users, memberships = list(self.db.users.find({})), list(self.db.memberships.find({}))
        own = self.svc.doctors.save_own_admin(self.admin, self.profile(), 'dummy-self')
        self.assertEqual(own['user_id'], str(self.admin['user']['_id']))
        self.assertTrue(own['available'])
        self.assertEqual(self.svc.doctors.get(self.admin, own=True)['id'], own['id'])
        self.assertEqual(list(self.db.users.find({})), users)
        self.assertEqual(list(self.db.memberships.find({})), memberships)
        saved = self.svc.opd.create(self.admin, self.encounter(doctor_id=False), 'dummy-self-opd')
        self.assertEqual(saved['treating_doctor_id'], own['id'])
        self.assertEqual(saved['treating_doctor']['qualification'], 'MBBS')
        frozen = self.db.opd.find_one({'_id': ObjectId(saved['id'])})
        self.svc.doctors.save_own_admin(self.admin, self.profile(version=1, qualification='MBBS, MD'), 'dummy-new-credentials')
        self.assertEqual(self.db.opd.find_one({'_id': frozen['_id']}), frozen)
        self.assertEqual(list(self.db.users.find({})), users)

    def test_stale_or_duplicate_profile_does_not_overwrite_any_credentials(self):
        self.svc.doctors.save_own_admin(self.admin, self.profile(), 'dummy-first')
        before = list(self.db.doctors.find({}))
        with self.assertRaises(HTTPException) as stale:
            self.svc.doctors.save_own_admin(self.admin, self.profile(version=0), 'dummy-stale')
        self.assertEqual(stale.exception.status_code, 409)
        with self.assertRaises(HTTPException) as duplicate:
            self.svc.doctors.save_own_admin(self.admin, self.profile(version=1, regn_no='DUMMY-1'), 'dummy-duplicate')
        self.assertEqual(duplicate.exception.status_code, 409)
        self.assertEqual(list(self.db.doctors.find({})), before)

    def test_employee_cannot_create_profile_and_foreign_profiles_stay_isolated(self):
        before = list(self.db.doctors.find({}))
        with self.assertRaises(HTTPException) as error:
            self.svc.doctors.save_own_admin(self.f.employee, self.profile(), 'dummy-denied')
        self.assertEqual(error.exception.status_code, 403)
        self.assertEqual(list(self.db.doctors.find({})), before)
        own = self.svc.doctors.save_own_admin(self.admin, self.profile(), 'dummy-own')
        with self.assertRaises(HTTPException):
            self.svc.doctors.get(self.f.other_doctor, own['id'])
        self.assertEqual(self.svc.doctors.get(self.f.other_doctor, own=True)['id'], self.f.foreign_id)

    def test_clinical_credentials_cannot_be_empty_or_used_to_link_another_login(self):
        with self.assertRaises(ValidationError):
            self.profile(qualification='   ')
        with self.assertRaises(ValidationError):
            DoctorSelfSave(name='DUMMY ADMIN', regn_no='DUMMY-SELF')
        with self.assertRaises(ValidationError):
            DoctorSelfSave(**{**self.profile().model_dump(), 'user_id': str(self.f.doctor['user']['_id'])})
        self.assertEqual(self.db.doctors.count_documents({'user_id': self.admin['user']['_id']}), 0)
