"""Read-only, tenant-bound aggregates from the reviewed legacy export."""
from copy import deepcopy
import json
from pathlib import Path

_LIBRARY = json.loads(Path(__file__).with_suffix('.json').read_text(encoding='utf-8'))
for _groups in _LIBRARY['organisations'].values():
    for _group in _groups.values():
        _options = _group['options']
        assert len(_options) <= 10
        assert all(isinstance(o['count'], int) and o['count'] > 0 and o['text'].strip() for o in _options)
        assert [o['count'] for o in _options] == sorted((o['count'] for o in _options), reverse=True)


def read_frequent_wordings(organisation_id):
    return {'version': _LIBRARY['version'], 'source_export': _LIBRARY['source_export'],
            'groups': deepcopy(_LIBRARY['organisations'].get(str(organisation_id), {}))}
