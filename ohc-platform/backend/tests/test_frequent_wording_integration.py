"""Read-only tests: no database or patient record writes."""
from types import SimpleNamespace
import unittest

from app.frequent_wordings import read_frequent_wordings
from app.wording_templates import read_templates, snapshot_wording

OWNER = '6af5bd63bb1214223755cba9'


class FrequentWordingTests(unittest.TestCase):
    def test_counts_are_ranked_after_typo_merges(self):
        groups = read_frequent_wordings(OWNER)['groups']
        self.assertEqual(groups['renewal.general_condition']['options'][0], {'text': 'FAIR', 'count': 2238})
        self.assertEqual(groups['opd.diagnosis']['options'][0]['count'], 69)
        for group in groups.values():
            self.assertLessEqual(len(group['options']), 10)
            counts = [o['count'] for o in group['options']]
            self.assertEqual(counts, sorted(counts, reverse=True))

    def test_foreign_organisation_receives_no_legacy_wording(self):
        self.assertEqual(read_frequent_wordings('another-organisation')['groups'], {})
        self.assertEqual(read_frequent_wordings(None)['groups'], {})

    def test_internally_conflicting_physical_notes_are_excluded_before_ranking(self):
        groups = read_frequent_wordings(OWNER)['groups']
        for cohort in ['fit', 'unfit']:
            options = groups[f'preemployment.{cohort}.physical_examination']['options']
            self.assertEqual(len(options), 1)
            self.assertNotIn('blindness', options[0]['text'].lower())
            self.assertNotIn('perforat', options[0]['text'].lower())

    def test_results_are_independent_copies(self):
        first = read_frequent_wordings(OWNER)
        first['groups'].clear()
        self.assertTrue(read_frequent_wordings(OWNER)['groups'])

    def test_envelope_uses_membership_not_requested_organisation_and_snapshot_is_unchanged(self):
        class Collection:
            def find_one(self, query, **kwargs):
                return None
        svc = SimpleNamespace(db=SimpleNamespace(organisation_wording_settings=Collection()))
        a = {'membership': {'organisation_id': OWNER}}
        b = {'membership': {'organisation_id': 'foreign'}, 'organisation_id': OWNER}
        self.assertTrue(read_templates(svc, a)['frequent_wordings']['groups'])
        self.assertEqual(read_templates(svc, b)['frequent_wordings']['groups'], {})
        self.assertNotIn('frequent_wordings', snapshot_wording(svc, a, 'opd'))

    def test_unfit_refusal_is_not_fabricated_and_certificates_are_parameterised(self):
        groups = read_frequent_wordings(OWNER)['groups']
        self.assertEqual(groups['preemployment.unfit.reason_for_certificate_refusal']['options'], [])
        for outcome in ['fit', 'unfit']:
            for option in groups[f'preemployment.{outcome}.physical_fitness']['options']:
                self.assertIn('{worker_name}', option['text'])


if __name__ == '__main__':
    unittest.main()
