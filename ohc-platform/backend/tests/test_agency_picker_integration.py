"""Run only against an explicitly supplied, isolated disposable MongoDB."""
import os
import unittest
from types import SimpleNamespace

from bson import ObjectId
from pymongo import MongoClient

from app.worker_contractors import contractor_suggestions
from app.workers import Workers


@unittest.skipUnless(os.environ.get('AGENCY_TEST_MONGO'), 'Needs the disposable agency test MongoDB')
class AgencyPaginationTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.client = MongoClient(os.environ['AGENCY_TEST_MONGO'], serverSelectionTimeoutMS=5000)
        cls.db = cls.client['agency_picker_qa']
        cls.a, cls.b = ObjectId(), ObjectId()
        cls.names = [f'Agency {i:03d}' for i in range(300)] + ['B. S. Patel', 'Zebra Agency', 'A.* Services']
        cls.db.workers.insert_many([
            *[{'organisation_id': cls.a, 'contractor_name': name, 'deleted_at': None} for name in cls.names],
            {'organisation_id': cls.a, 'contractor_name': '  agency 000  ', 'deleted_at': None},
            {'organisation_id': cls.a, 'contractor_name': '', 'deleted_at': None},
            {'organisation_id': cls.a, 'contractor_name': None, 'deleted_at': None},
            {'organisation_id': cls.a, 'contractor_name': 'DELETED AGENCY', 'deleted_at': '2026-01-01'},
            {'organisation_id': cls.b, 'contractor_name': 'FOREIGN SECRET', 'deleted_at': None},
        ])
        cls.service = SimpleNamespace(db=cls.db, workers=SimpleNamespace(query=Workers.query))
        cls.principal = {'membership': {'organisation_id': cls.a}}
        cls.original = list(cls.db.workers.find().sort('_id', 1))

    @classmethod
    def tearDownClass(cls):
        # Only the disposable container hosts this fixed-name test database.
        cls.client.drop_database('agency_picker_qa')
        cls.client.close()

    def test_all_pages_reach_every_agency_once(self):
        names, page = [], 1
        while True:
            result = contractor_suggestions(self.service, self.principal, '', page, 50)
            self.assertEqual(result['total'], len(self.names))
            self.assertLessEqual(len(result['items']), 50)
            names.extend(result['items'])
            if not result['has_more']:
                break
            page += 1
        self.assertEqual(len(names), len(set(names)))
        self.assertEqual({name.casefold() for name in names}, {name.casefold() for name in self.names})
        self.assertIn('Zebra Agency', names)

    def test_any_letter_and_case_can_be_searched(self):
        result = contractor_suggestions(self.service, self.principal, 'zEbRa', 1, 50)
        self.assertEqual(result['items'], ['Zebra Agency'])
        self.assertEqual(result['total'], 1)

    def test_search_is_literal_and_not_a_regular_expression(self):
        self.assertEqual(contractor_suggestions(self.service, self.principal, 'A.*')['items'], ['A.* Services'])

    def test_other_company_and_deleted_workers_are_excluded(self):
        result = contractor_suggestions(self.service, {'membership': {'organisation_id': self.b}}, '')
        self.assertEqual(result['items'], ['FOREIGN SECRET'])
        self.assertEqual(contractor_suggestions(self.service, self.principal, 'DELETED')['total'], 0)

    def test_out_of_range_page_retains_total(self):
        result = contractor_suggestions(self.service, self.principal, '', 100, 50)
        self.assertEqual(result['items'], [])
        self.assertEqual(result['total'], len(self.names))
        self.assertFalse(result['has_more'])

    def test_suggestions_do_not_modify_source_records(self):
        contractor_suggestions(self.service, self.principal, '')
        self.assertEqual(self.original, list(self.db.workers.find().sort('_id', 1)))
