"""Write tests run only in an explicitly supplied disposable Mongo container."""
import asyncio
import hashlib
import json
import os
import unittest
from datetime import datetime, timezone
from types import SimpleNamespace
from urllib.parse import urlsplit
from uuid import uuid4

from bson import ObjectId
from fastapi import FastAPI, HTTPException
from pymongo import MongoClient

from app.documents import request_context
from app.wording_templates import mount_wording_templates, read_templates, snapshot_wording


class ASGIClient:
    """Small in-process HTTP adapter; avoids adding a test client to the runtime image."""
    def __init__(self, app):
        self.app, self.cookies = app, {}

    def request(self, method, url, json_body=None, headers=None):
        url = urlsplit(url)
        raw = json.dumps(json_body).encode() if json_body is not None else b''
        header_values = {'host': 'testserver', 'content-type': 'application/json',
                         'cookie': '; '.join(f'{key}={value}' for key, value in self.cookies.items()), **(headers or {})}
        scope = {'type': 'http', 'http_version': '1.1', 'method': method, 'scheme': 'http',
                 'path': url.path, 'raw_path': url.path.encode(), 'root_path': '', 'query_string': url.query.encode(),
                 'headers': [(key.encode(), value.encode()) for key, value in header_values.items()],
                 'server': ('testserver', 80), 'client': ('127.0.0.1', 12345)}
        events, consumed = [], False
        async def receive():
            nonlocal consumed
            if consumed:
                await asyncio.Event().wait()
            consumed = True
            return {'type': 'http.request', 'body': raw, 'more_body': False}
        async def send(event):
            events.append(event)
        asyncio.run(self.app(scope, receive, send))
        status = next(event['status'] for event in events if event['type'] == 'http.response.start')
        body = b''.join(event.get('body', b'') for event in events if event['type'] == 'http.response.body')
        return SimpleNamespace(status_code=status, json=lambda: json.loads(body))

    def get(self, url):
        return self.request('GET', url)

    def post(self, url, json=None, headers=None):
        return self.request('POST', url, json, headers)


@unittest.skipUnless(os.environ.get('WORDING_TEST_MONGO'), 'Requires disposable wording test MongoDB')
class OrganisationWordingTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.mongo = MongoClient(os.environ['WORDING_TEST_MONGO'], serverSelectionTimeoutMS=5000)
        cls.db = cls.mongo.wording_settings_qa
        cls.a, cls.b, cls.actor = ObjectId(), ObjectId(), ObjectId()

    @classmethod
    def tearDownClass(cls):
        cls.mongo.drop_database('wording_settings_qa')
        cls.mongo.close()

    def setUp(self):
        for name in self.db.list_collection_names():
            self.db[name].delete_many({})
        self.db.workers.insert_one({'name': 'Existing worker', 'organisation_id': self.a, 'clinical': {'remarks': 'Unchanged'}})
        self.db.users.insert_one({'password_hash': 'UNCHANGED HASH'})
        service = SimpleNamespace(db=self.db, transact=lambda action: action(None))

        def principal(_audience, cookie):
            org, role = (self.b, 'ADMIN') if cookie == 'b' else (self.a, 'EMPLOYEE') if cookie == 'staff' else (self.a, 'DOCTOR') if cookie == 'doctor' else (self.a, 'ADMIN')
            return {'membership': {'organisation_id': org, 'role': role}, 'session_id': self.actor, 'user': {'_id': self.actor, 'name': role, 'must_change_password': False}}

        def lock(p, _session, roles):
            if p['membership']['role'] not in roles:
                raise HTTPException(403)
            return p['membership']['organisation_id']

        service.principal, service.organisation_lock = principal, lock
        service.audit = lambda *_args, **_kwargs: None
        app = FastAPI()
        app.state.service = service

        @app.middleware('http')
        async def context(request, call_next):
            request.state.request_id = 'dummy-request'
            token = request_context.set({})
            try:
                return await call_next(request)
            finally:
                request_context.reset(token)

        mount_wording_templates(app, SimpleNamespace(origin=lambda _audience: 'http://testserver'))
        self.client = ASGIClient(app)
        self.service = service
        self.headers = {'origin': 'http://testserver', 'x-csrf-token': 'dummy-csrf'}
        self.client.cookies['ohc_organisation_csrf'] = 'dummy-csrf'
        self.client.cookies['ohc_organisation_session'] = 'a'
        self.path = '/api/v1/organisation/wording-templates'

    def login(self, cookie):
        self.client.cookies['ohc_organisation_session'] = cookie

    def save(self, text, version=0, key='renewal.remarks'):
        return self.client.post(self.path, json={'key': key, 'text': text, 'version': version}, headers=self.headers)

    def test_tenant_isolation_for_read_save_reset_and_history(self):
        saved = self.save('Only organisation A').json()
        self.assertEqual(saved['version'], 1)
        self.login('b')
        self.assertNotEqual(self.client.get(self.path + '?organisation_id=' + str(self.a)).json()['values']['renewal.remarks'], 'Only organisation A')
        self.assertEqual(self.client.get(self.path + '/history?key=renewal.remarks').json()['items'], [])
        self.assertEqual(self.save('Only organisation B').status_code, 200)
        self.login('a')
        self.assertEqual(self.client.get(self.path).json()['values']['renewal.remarks'], 'Only organisation A')
        self.assertEqual(self.save(None, 1).status_code, 200)
        self.assertEqual(self.client.get(self.path + '/history?key=renewal.remarks').json()['total'], 2)
        self.login('b')
        self.assertEqual(self.client.get(self.path).json()['values']['renewal.remarks'], 'Only organisation B')

    def test_doctor_can_edit_staff_cannot_and_csrf_is_required(self):
        self.login('doctor')
        self.assertEqual(self.save('Doctor wording').status_code, 200)
        self.login('staff')
        self.assertEqual(self.client.get(self.path).status_code, 200)
        self.assertEqual(self.save('Forbidden', 1).status_code, 403)
        self.assertEqual(self.client.get(self.path + '/history?key=renewal.remarks').status_code, 403)
        self.login('a')
        self.assertEqual(self.client.post(self.path, json={'key': 'renewal.remarks', 'version': 1, 'text': 'No CSRF'}).status_code, 403)

    def test_conflicts_and_tenant_injection_leave_saved_wording_intact(self):
        self.assertEqual(self.save('First edit').status_code, 200)
        self.assertEqual(self.save('Stale edit', 0).status_code, 409)
        response = self.client.post(self.path, json={'key': 'renewal.remarks', 'text': 'Injected', 'version': 1, 'organisation_id': str(self.b)}, headers=self.headers)
        self.assertEqual(response.status_code, 422)
        self.assertEqual(self.client.get(self.path).json()['values']['renewal.remarks'], 'First edit')
        self.assertEqual(self.db.organisation_wording_history.count_documents({}), 1)

    def test_saved_document_snapshot_and_existing_clinical_records_are_preserved(self):
        existing = list(self.db.workers.find()), list(self.db.users.find())
        p = self.service.principal('organisation', 'a')
        old = snapshot_wording(self.service, p, 'opd')
        self.assertEqual(self.save('Custom prescription', key='report.opd.title').status_code, 200)
        new = snapshot_wording(self.service, p, 'opd')
        self.assertNotEqual(old['document_wording']['report.opd.title'], new['document_wording']['report.opd.title'])
        self.assertEqual(new['document_wording']['report.opd.title'], 'Custom prescription')
        self.assertEqual(existing, (list(self.db.workers.find()), list(self.db.users.find())))
        self.assertEqual(read_templates(self.service, p)['version'], 1)

    def test_full_application_allows_configured_pharmacy_only_organisation(self):
        from app.config import Settings
        from app.main import create_app
        settings = Settings(organisation_origin='http://testserver', worker_expiry_enabled=False, medicine_expiry_enabled=False)
        original = self.service.principal
        def pharmacy_principal(audience, cookie):
            p = original(audience, cookie)
            p['organisation'] = {'_id': self.a, 'modules': ['pharmacy'], 'pharmacy_mode': 'commercial'}
            p['membership']['access_profile'] = 'pharmacy_admin'
            return p
        self.service.principal = pharmacy_principal
        self.service.settings = settings
        app = create_app(settings)
        app.state.service = self.service
        self.client.app = app
        self.assertEqual(self.client.get(self.path).status_code, 200)
        self.assertEqual(self.save('Supplier-specific cover', key='pharmacy.cover_letter').status_code, 200)
        self.assertEqual(self.client.get(self.path + '/history?key=pharmacy.cover_letter').status_code, 200)

    def test_retry_original_preview_recognises_previously_confirmed_record(self):
        from app.fcacc import FCACC
        from app.fcacc_schemas import FCACCCreate
        from app.renewal_schemas import RenewalCreate
        from app.renewals import Renewals, payload_fingerprint
        from app.worker_schemas import clinical_today
        findings = {'general_condition': 'Reviewed', 'pulse': 72, 'systolic': 118, 'diastolic': 78,
                    'spo2': 98, 'height': 170, 'weight': 65, 'vertigo_test_passed': 'Passed'}
        original = RenewalCreate(request_key=uuid4(), worker_id=str(ObjectId()), worker_version=1, findings=findings)
        confirmed = original.model_copy(update={'wording_version': 4, 'confirmation_date': clinical_today()})
        stamp = datetime.now(timezone.utc)
        p = self.service.principal('organisation', 'a')
        meta = {'organisation_id': self.a, 'created_by': self.actor, 'created_at': stamp, 'updated_at': stamp, 'number': 1}
        self.db.renewals.insert_one({**meta, 'request_key': str(original.request_key),
            'worker_id': ObjectId(original.worker_id), 'date_of_renewal': clinical_today().isoformat(),
            'payload_fingerprint': payload_fingerprint(confirmed), 'findings': findings})
        self.assertTrue(Renewals(self.service).preview(p, original)['already_saved'])
        f = dict(findings)
        f['general_examination'] = f.pop('general_condition')
        original_fcacc = FCACCCreate(request_key=uuid4(), worker_id=str(ObjectId()), worker_version=1,
            competency_assessment_by='Dummy', date_of_issuance=clinical_today().isoformat(), findings=f)
        confirmed_fcacc = original_fcacc.model_copy(update={'wording_version': 4, 'confirmation_date': clinical_today()})
        fingerprint = hashlib.sha256(confirmed_fcacc.model_dump_json(exclude={'wording_version'}).encode()).hexdigest()
        self.db.fcacc.insert_one({**meta, 'request_key': str(original_fcacc.request_key),
            'worker_id': ObjectId(original_fcacc.worker_id), 'date_of_medical_examination': clinical_today().isoformat(),
            'payload_fingerprint': fingerprint})
        self.assertTrue(FCACC(self.service).preview(p, original_fcacc)['already_saved'])


if __name__ == '__main__':
    unittest.main()
