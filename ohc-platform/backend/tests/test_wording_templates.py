import unittest
from types import SimpleNamespace

from fastapi import HTTPException
from pydantic import ValidationError

from app.wording_templates import (
    CATALOG,
    TemplateChange,
    checked_snapshot,
    read_templates,
    render_wording,
    validate_wording,
)


class WordingCatalogueTests(unittest.TestCase):
    def test_unknown_and_missing_fact_placeholders_are_rejected(self):
        with self.assertRaises(HTTPException):
            validate_wording('vision.note', 'Vision {another_tenant}')
        with self.assertRaises(HTTPException):
            validate_wording('vision.note', 'Normal vision')
        with self.assertRaises(HTTPException):
            validate_wording('missing.key', 'Hello')

    def test_plain_text_is_rendered_once_without_code_or_nested_expansion(self):
        self.assertEqual(render_wording('Hello {worker_name}', {'worker_name': '{exam_date} <script>'}),
                         'Hello {exam_date} <script>')

    def test_certification_template_accounts_for_expanded_patient_details(self):
        with self.assertRaises(HTTPException):
            validate_wording('renewal.certification', 'x' * 1400 + '{worker_identity} {exam_date}')

    def test_confirmation_rejects_wording_changed_after_preview(self):
        class Collection:
            def find_one(self, *_args, **_kwargs):
                return {'version': 3, 'overrides': {}}
        svc = SimpleNamespace(db=SimpleNamespace(organisation_wording_settings=Collection()))
        principal = {'membership': {'organisation_id': 'a'}}
        with self.assertRaises(HTTPException) as error:
            checked_snapshot(svc, principal, 'renewal', 2)
        self.assertEqual(error.exception.status_code, 409)
        self.assertEqual(checked_snapshot(svc, principal, 'fcacc', 3)['wording_version'], 3)

    def test_organisation_id_and_unknown_fields_cannot_be_supplied(self):
        with self.assertRaises(ValidationError):
            TemplateChange(version=0, key='renewal.remarks', text='Reviewed', organisation_id='other')

    def test_catalogue_has_unique_keys_and_valid_defaults(self):
        self.assertGreaterEqual(len(CATALOG), 35)
        for key, item in CATALOG.items():
            self.assertEqual(key, item['key'])
            self.assertEqual(validate_wording(key, item['default']), item['default'])

    def test_read_uses_only_membership_organisation_and_does_not_mutate_defaults(self):
        class Collection:
            def find_one(self, query, **_):
                return {'version': 2, 'overrides': {'renewal.remarks': 'Only A'}} if query['_id'] == 'a' else None
        svc = SimpleNamespace(db=SimpleNamespace(organisation_wording_settings=Collection()))
        a = read_templates(svc, {'membership': {'organisation_id': 'a'}})
        b = read_templates(svc, {'membership': {'organisation_id': 'b'}})
        self.assertEqual(a['values']['renewal.remarks'], 'Only A')
        self.assertEqual(b['values']['renewal.remarks'], CATALOG['renewal.remarks']['default'])
        self.assertEqual(a['organisation_id'], 'a')
        self.assertEqual(b['version'], 0)


if __name__ == '__main__':
    unittest.main()
