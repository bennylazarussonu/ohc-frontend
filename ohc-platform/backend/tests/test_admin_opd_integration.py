"""Administrator OPD tests against an isolated disposable replica-set MongoDB."""
import os
import unittest
from datetime import datetime, timedelta, timezone
from uuid import uuid4

from bson import ObjectId
from fastapi import HTTPException
from pymongo import MongoClient

from app.config import Settings
from app.documents import DoctorDocument, WorkerDocument, persisted, request_context
from app.opd_schemas import OPDCreate, OPDUpdate
from app.service import Service


@unittest.skipUnless(os.environ.get('ADMIN_OPD_TEST_MONGO'), 'Needs disposable OPD test MongoDB')
class AdministratorOPDTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.client = MongoClient(os.environ['ADMIN_OPD_TEST_MONGO'], tz_aware=True, serverSelectionTimeoutMS=5000)
        cls.db = cls.client.opd_admin_qa

    @classmethod
    def tearDownClass(cls):
        cls.client.drop_database('opd_admin_qa')
        cls.client.close()

    def setUp(self):
        for name in self.db.list_collection_names():
            self.db[name].delete_many({})
        self.org, self.other = ObjectId(), ObjectId()
        self.now = datetime.now(timezone.utc)
        for org in [self.org, self.other]:
            self.db.organisations.insert_one({'_id': org, 'name': 'DUMMY OHC', 'active': True, 'modules': ['ohc', 'pharmacy'], 'pharmacy_mode': 'internal'})
        self.svc = Service(self.client, self.db, Settings())
        self.admin = self.principal('ADMIN', self.org, 'ohc_admin')
        self.doctor = self.principal('DOCTOR', self.org, 'doctor')
        self.employee = self.principal('EMPLOYEE', self.org, 'unknown-restricted-profile')
        self.other_doctor = self.principal('DOCTOR', self.other, 'doctor')
        self.doctor_id = self.add_doctor(self.doctor, 1)
        self.foreign_id = self.add_doctor(self.other_doctor, 2)
        self.worker = persisted(WorkerDocument, organisation_id=self.org, number=1, name='DUMMY WORKER',
            created_at=self.now, updated_at=self.now, created_by=self.admin['user']['_id'], updated_by=self.admin['user']['_id'])
        self.db.workers.insert_one(self.worker)
        self.token = request_context.set({'path': '/api/v1/organisation/opd', 'method': 'POST'})

    def tearDown(self):
        request_context.reset(self.token)

    def principal(self, role, org, profile):
        user = {'_id': ObjectId(), 'name': 'DUMMY ' + role, 'username': 'dummy-' + str(ObjectId()), 'kind': 'organisation',
                'active': True, 'must_change_password': False, 'password_hash': 'DUMMY UNCHANGED', 'auth_version': 1,
                'created_at': self.now, 'updated_at': self.now}
        member = {'_id': ObjectId(), 'user_id': user['_id'], 'organisation_id': org, 'role': role, 'active': True, 'access_profile': profile}
        session = {'_id': ObjectId(), 'user_id': user['_id'], 'audience': 'organisation', 'expires_at': self.now + timedelta(hours=1)}
        self.db.users.insert_one(user)
        self.db.memberships.insert_one(member)
        self.db.sessions.insert_one(session)
        return {'user': user, 'membership': member, 'organisation': self.db.organisations.find_one({'_id': org}), 'session_id': session['_id']}

    def add_doctor(self, principal, number):
        doc = persisted(DoctorDocument, organisation_id=principal['membership']['organisation_id'], user_id=principal['user']['_id'],
            number=number, name=principal['user']['name'], qualification='MBBS', designation='Medical Officer', regn_no=f'DUMMY-{number}',
            registration_key=f'dummy-{number}', created_at=self.now, updated_at=self.now)
        self.db.doctors.insert_one(doc)
        return str(doc['_id'])

    def create(self, status='For Consultation', actor=None, doctor_id=None):
        data = OPDCreate(request_key=uuid4(), worker_id=str(self.worker['_id']),
            worker_version=self.db.workers.find_one({'_id': self.worker['_id']})['version'],
            presenting_complaint='DUMMY complaint', weight=65, status=status, treating_doctor_id=doctor_id)
        return self.svc.opd.create(actor or self.admin, data, 'dummy-request')

    def update(self, record, actor=None, doctor_id=None):
        request_context.get().update(path='/api/v1/organisation/opd/{target}', method='PATCH')
        data = OPDUpdate(version=record['version'], presenting_complaint='DUMMY reviewed complaint', weight=65,
            status='Finished', treating_doctor_id=doctor_id)
        return self.svc.opd.update(actor or self.admin, record['id'], data, 'dummy-update')

    def test_admin_can_create_finished_consultation_under_selected_doctor(self):
        result = self.create('Finished', doctor_id=self.doctor_id)
        self.assertEqual(result['status'], 'Finished')
        self.assertEqual(result['treating_doctor_id'], self.doctor_id)
        self.assertEqual(result['handler']['role'], 'ADMIN')

    def test_admin_can_complete_unassigned_waiting_consultation(self):
        waiting = self.create()
        self.assertEqual(waiting['status'], 'For Consultation')
        result = self.update(waiting, doctor_id=self.doctor_id)
        self.assertEqual(result['status'], 'Finished')
        self.assertEqual(result['treating_doctor_id'], self.doctor_id)
        self.assertEqual(result['treating_doctor']['name'], 'DUMMY DOCTOR')
        self.assertEqual(result['version'], 2)

    def test_missing_doctor_blocks_completion_and_keeps_queue_record_unchanged(self):
        waiting = self.create()
        before = self.db.opd.find_one({'_id': ObjectId(waiting['id'])})
        with self.assertRaises(HTTPException) as error:
            self.update(waiting)
        self.assertEqual(error.exception.status_code, 422)
        self.assertEqual(self.db.opd.find_one({'_id': before['_id']}), before)

    def test_other_organisation_doctor_cannot_be_assigned(self):
        waiting = self.create()
        with self.assertRaises(HTTPException) as error:
            self.update(waiting, doctor_id=self.foreign_id)
        self.assertEqual(error.exception.status_code, 404)
        self.assertEqual(self.db.opd.find_one({'_id': ObjectId(waiting['id'])})['status'], 'For Consultation')

    def test_inactive_doctor_cannot_complete_waiting_consultation(self):
        waiting = self.create()
        self.db.users.update_one({'_id': self.doctor['user']['_id']}, {'$set': {'active': False}})
        with self.assertRaises(HTTPException) as error:
            self.update(waiting, doctor_id=self.doctor_id)
        self.assertEqual(error.exception.status_code, 409)

    def test_restricted_employee_cannot_complete_consultation(self):
        waiting = self.create()
        with self.assertRaises(HTTPException) as error:
            self.update(waiting, actor=self.employee, doctor_id=self.doctor_id)
        self.assertEqual(error.exception.status_code, 403)

    def test_doctor_completes_under_own_profile_and_cannot_use_another_profile(self):
        waiting = self.create()
        with self.assertRaises(HTTPException) as error:
            self.update(waiting, actor=self.doctor, doctor_id=self.foreign_id)
        self.assertEqual(error.exception.status_code, 403)
        result = self.update(waiting, actor=self.doctor)
        self.assertEqual(result['treating_doctor_id'], self.doctor_id)

    def test_completed_doctor_snapshot_is_preserved_when_admin_corrects_notes(self):
        result = self.create('Finished', doctor_id=self.doctor_id)
        snapshot = result['treating_doctor']
        self.db.doctors.update_one({'_id': ObjectId(self.doctor_id)}, {'$set': {'name': 'RENAMED LATER'}})
        updated = self.update(result)
        self.assertEqual(updated['treating_doctor'], snapshot)
        with self.assertRaises(HTTPException) as error:
            self.update(updated, doctor_id=self.foreign_id)
        self.assertEqual(error.exception.status_code, 422)
