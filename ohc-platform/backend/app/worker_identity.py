"""Company-scoped duplicate checks. Reviews never merge existing records."""
import hashlib
import json
import re
import unicodedata
from datetime import datetime, timezone

from bson import ObjectId
from fastapi import APIRouter, Depends, HTTPException
from pydantic import Field

from .access_control import allows
from .clinical_dependencies import clinical_dependencies
from .schemas import Input

IDENTITY_FIELDS = ('name', 'dob', 'phone_no', 'aadhar_no', 'employee_id', 'contractor_name')


def text_key(value):
    return ' '.join(unicodedata.normalize('NFKC', str(value or '')).casefold().split())


def phone_key(value):
    digits = re.sub(r'\D', '', str(value or ''))
    if digits.startswith('00'):
        digits = digits[2:]
    if len(digits) == 12 and digits.startswith('91') and digits[2] in '6789':
        digits = digits[2:]
    elif len(digits) == 11 and digits.startswith('0') and digits[1] in '6789':
        digits = digits[1:]
    return digits


def phone_pattern(value):
    digits = phone_key(value)
    separator = r'[\s()+-]*'
    prefix = r'(?:(?:0091|91|0)' + separator + r')?' if len(digits) == 10 and digits[0] in '6789' else r'(?:00)?'
    return re.compile('^' + separator + prefix + separator.join(digits) + separator + '$')


def identity(values):
    return {key: phone_key(values.get(key)) if key == 'phone_no' else
            re.sub(r'\D', '', values.get(key) or '') if key == 'aadhar_no' else
            str(values.get(key) or '') if key == 'dob' else text_key(values.get(key))
            for key in IDENTITY_FIELDS}


def match_kind(values, other):
    a, b = identity(values), identity(other)
    def same(key):
        return bool(a[key] and a[key] == b[key])
    if same('aadhar_no'):
        return 'blocked', ['Aadhaar']
    if same('name') and same('dob') and same('phone_no'):
        return 'blocked', ['Name', 'Date of birth', 'Phone']
    reasons = []
    if same('name') and same('dob'):
        reasons.append('Name and date of birth')
    if same('name') and same('phone_no'):
        reasons.append('Name and phone')
    if same('employee_id'):
        reasons.append('Employee ID')
    if same('phone_no'):
        reasons.append('Shared phone')
    return ('review', reasons) if reasons else (None, [])


def candidates(db, org, values, session=None, exclude=None):
    key = identity(values)
    choices = []
    if key['dob']:
        choices.append({'dob': key['dob']})
    if key['phone_no']:
        choices.append({'phone_no': phone_pattern(key['phone_no'])})
    if key['aadhar_no']:
        choices.append({'aadhar_no': re.compile(r'^\s*' + r'[\s-]*'.join(key['aadhar_no']) + r'\s*$')})
    if key['employee_id']:
        choices.append({'employee_id': re.compile(r'^\s*' + re.escape(key['employee_id']) + r'\s*$', re.I)})
    if not choices:
        return []
    query = {'organisation_id': org, 'deleted_at': None, '$or': choices}
    if exclude:
        query['_id'] = {'$ne': ObjectId(exclude)}
    rows = list(db.workers.find(query, {**{key: 1 for key in IDENTITY_FIELDS}, 'number': 1, 'version': 1}, session=session).limit(20001))
    if len(rows) > 20000:
        raise HTTPException(422, 'Too many possible identity matches. Add more identity details and try again.')
    return rows


def check(db, org, values, session=None, exclude=None, extra=()):
    matches = []
    by_id = {str(row['_id']): row for row in [*candidates(db, org, values, session, exclude), *extra]
             if str(row['_id']) != str(exclude)}
    for row in by_id.values():
        severity, reasons = match_kind(values, row)
        if severity:
            phone = phone_key(row.get('phone_no'))
            matches.append({'id': str(row['_id']), 'number': row.get('number'), 'name': row['name'],
                            'employee_id': row.get('employee_id', ''), 'dob': row.get('dob'),
                            'agency': row.get('contractor_name', ''), 'phone_display': ('•••• ' + phone[-4:]) if phone else '',
                            'severity': severity, 'reasons': reasons})
    matches.sort(key=lambda row: (row['severity'] != 'blocked', row['id']))
    canonical = {'identity': identity(values), 'exclude': str(exclude or ''),
                 'matches': [(row['id'], identity(by_id[row['id']])) for row in matches]}
    token = hashlib.sha256(json.dumps(canonical, sort_keys=True, separators=(',', ':')).encode()).hexdigest()
    return {'matches': matches[:25], 'total': len(matches), 'blocked': any(row['severity'] == 'blocked' for row in matches),
            'shared_phone': any('Shared phone' in row['reasons'] or 'Phone' in row['reasons'] for row in matches),
            'match_key': token, '_all_ids': [row['id'] for row in matches]}


def enforce(service, principal, values, review=None, *, session=None, existing=None, extra=(), trusted_import=False, reason='', exclude=None):
    if existing and identity(existing) == identity(values):
        return existing.get('identity_review')
    result = check(service.db, principal['membership']['organisation_id'], values, session,
                   str(existing['_id']) if existing else exclude, extra)
    if not result['total']:
        return None
    public = {key: value for key, value in result.items() if not key.startswith('_')}
    if result['blocked']:
        raise HTTPException(409, {'message': 'An existing worker matches this identity. Open the existing worker; a second worker cannot be registered.', 'identity_check': public})
    supplied = review.model_dump() if hasattr(review, 'model_dump') else review or {}
    if not trusted_import and (not supplied.get('reviewed') or supplied.get('match_key') != result['match_key']):
        raise HTTPException(409, {'message': 'Review the current existing-worker matches before saving these details.', 'identity_check': public})
    reason = (supplied.get('shared_phone_reason') or reason or '').strip()
    if result['shared_phone'] and len(reason) < 3:
        raise HTTPException(422, {'message': 'Enter a reason for sharing this phone number with another worker.', 'identity_check': public})
    return {'shared_phone_reason': reason, 'phone_key': phone_key(values.get('phone_no')),
            'matching_worker_ids': result['_all_ids'], 'reviewed_by': str(principal['user']['_id']),
            'reviewed_at': datetime.now(timezone.utc).isoformat(), 'source': 'import' if trusted_import else 'form'}


class IdentityCheck(Input):
    name: str = Field(default='', max_length=120)
    dob: str | None = Field(default=None, pattern=r'^\d{4}-\d{2}-\d{2}$')
    phone_no: str = Field(default='', max_length=32)
    aadhar_no: str = Field(default='', max_length=20)
    employee_id: str = Field(default='', max_length=64)
    contractor_name: str = Field(default='', max_length=160)
    exclude_worker_id: str | None = Field(default=None, pattern=r'^[a-fA-F0-9]{24}$')


def mount_worker_identity(app, settings):
    router = APIRouter(prefix='/api/v1/organisation/workers', tags=['workers'])
    service, principal, csrf = clinical_dependencies(settings)

    @router.post('/duplicate-check', dependencies=[Depends(csrf)])
    def preview(data: IdentityCheck, p=Depends(principal), svc=Depends(service)):
        if not any(allows(p, permission) for permission in ['workers:create', 'workers:update', 'preemployment:create', 'opd:create']):
            raise HTTPException(403, 'Your account cannot register or edit worker details.')
        existing = svc.workers.get(p, data.exclude_worker_id) if data.exclude_worker_id else None
        values = data.model_dump(exclude={'exclude_worker_id'})
        result = check(svc.db, p['membership']['organisation_id'], values, exclude=data.exclude_worker_id)
        result['unchanged'] = bool(existing and identity(existing) == identity(values))
        return {key: value for key, value in result.items() if not key.startswith('_')}

    app.include_router(router)
