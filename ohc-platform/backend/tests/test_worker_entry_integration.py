"""Read-only suggestion and shared validation checks on disposable test data only."""
import os
import unittest
from types import SimpleNamespace

from bson import ObjectId
from pymongo import MongoClient
from pydantic import ValidationError

from app.access_control import required_permission
from app.worker_contractors import designation_suggestions
from app.worker_schemas import WorkerCreate, WorkerUpdate
from app.workers import Workers


class AadhaarEntryTests(unittest.TestCase):
    def test_shared_create_and_update_reject_invalid_lengths_and_letters(self):
        for schema, extra in [(WorkerCreate, {'name': 'DUMMY'}), (WorkerUpdate, {'version': 1})]:
            for value in ['123', '1234567890123', '12345678901X']:
                with self.subTest(schema=schema, value=value), self.assertRaises(ValidationError):
                    schema(**extra, aadhar_no=value)
            self.assertEqual(schema(**extra, aadhar_no='0123 4567-8901').aadhar_no, '012345678901')
            self.assertEqual(schema(**extra, aadhar_no='').aadhar_no, '')

    def test_designation_suggestions_require_worker_read_permission(self):
        self.assertEqual(required_permission('/api/v1/organisation/workers/designations', 'GET'), 'workers:read')


@unittest.skipUnless(os.environ.get('AGENCY_TEST_MONGO'), 'Needs disposable MongoDB')
class DesignationEntryTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.client = MongoClient(os.environ['AGENCY_TEST_MONGO'], serverSelectionTimeoutMS=5000)
        cls.db = cls.client['worker_entry_qa']
        cls.a, cls.b = ObjectId(), ObjectId()
        cls.names = [f'ROLE {i:03d}' for i in range(125)] + ['MANAGER', 'A.* ROLE']
        cls.db.workers.insert_many([
            *[{'organisation_id': cls.a, 'designation': name, 'deleted_at': None} for name in cls.names],
            {'organisation_id': cls.a, 'designation': '  manager  ', 'deleted_at': None},
            {'organisation_id': cls.a, 'designation': None, 'deleted_at': None},
            {'organisation_id': cls.a, 'designation': '', 'deleted_at': None},
            {'organisation_id': cls.a, 'designation': 'DELETED ROLE', 'deleted_at': '2026-01-01'},
            {'organisation_id': cls.b, 'designation': 'OTHER TENANT ROLE', 'deleted_at': None},
        ])
        cls.service = SimpleNamespace(db=cls.db, workers=SimpleNamespace(query=Workers.query))
        cls.principal = {'membership': {'organisation_id': cls.a}}
        cls.before = list(cls.db.workers.find().sort('_id', 1))

    @classmethod
    def tearDownClass(cls):
        cls.client.drop_database('worker_entry_qa')
        cls.client.close()

    def test_pagination_reaches_all_saved_designations_once(self):
        rows = [designation_suggestions(self.service, self.principal, '', page, 50) for page in [1, 2, 3]]
        names = [name for row in rows for name in row['items']]
        self.assertEqual({name.casefold() for name in names}, {name.casefold() for name in self.names})
        self.assertEqual(len(names), len(set(names)))
        self.assertEqual(rows[-1]['total'], len(self.names))
        self.assertFalse(rows[-1]['has_more'])

    def test_search_is_case_insensitive_and_literal(self):
        self.assertEqual(designation_suggestions(self.service, self.principal, 'maNa')['items'], ['MANAGER'])
        self.assertEqual(designation_suggestions(self.service, self.principal, 'A.*')['items'], ['A.* ROLE'])

    def test_tenant_and_deleted_records_are_isolated(self):
        self.assertEqual(designation_suggestions(self.service, self.principal, 'OTHER')['total'], 0)
        self.assertEqual(designation_suggestions(self.service, self.principal, 'DELETED')['total'], 0)
        self.assertEqual(designation_suggestions(self.service, {'membership': {'organisation_id': self.b}}, '')['items'], ['OTHER TENANT ROLE'])

    def test_suggestions_never_write_records(self):
        designation_suggestions(self.service, self.principal, '')
        self.assertEqual(self.before, list(self.db.workers.find().sort('_id', 1)))
