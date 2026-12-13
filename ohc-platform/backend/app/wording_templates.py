"""Organisation-owned plain-text wording; saved clinical records are never rewritten."""

import json
import re
from datetime import datetime, timezone
from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from pydantic import Field

from .schemas import Input
from .frequent_wordings import read_frequent_wordings

CATALOG = {item['key']: item for item in json.loads(Path(__file__).with_name('wording_catalog.json').read_text(encoding='utf-8'))}
TOKEN = re.compile(r'\{([^{}]*)\}')


class TemplateChange(Input):
    version: int = Field(ge=0)
    key: str = Field(min_length=1, max_length=100)
    text: str | None = Field(max_length=10000)


def validate_wording(key, text):
    item = CATALOG.get(key)
    if not item:
        raise HTTPException(422, 'Choose a template from the wording library.')
    if text is None:
        return None
    text = text.replace('\r\n', '\n').replace('\r', '\n')
    if len(text) > item['limit'] or (item['default'] and not text.strip()):
        raise HTTPException(422, f"Enter wording of up to {item['limit']} characters.")
    if any(ord(char) < 32 and char not in '\n\t' for char in text):
        raise HTTPException(422, 'Remove unsupported control characters from the wording.')
    tokens = set(TOKEN.findall(text))
    remainder = TOKEN.sub('', text)
    if tokens - set(item['tokens']) or '{' in remainder or '}' in remainder:
        raise HTTPException(422, 'Use only the placeholders listed for this template.')
    missing = set(item['required']) - tokens
    if missing:
        raise HTTPException(422, 'Keep these placeholders: ' + ', '.join('{' + key + '}' for key in sorted(missing)))
    if item.get('render_limit') and len(render_wording(text, {key: 'x' * length for key, length in item['token_limits'].items()})) > item['render_limit']:
        raise HTTPException(422, f"Shorten the wording to leave room for the patient details (maximum {item['render_limit']} characters after insertion).")
    return text


def render_wording(text, values):
    return TOKEN.sub(lambda match: str(values.get(match[1], match[0])), text)


def read_templates(svc, principal, session=None):
    org = principal['membership']['organisation_id']
    record = svc.db.organisation_wording_settings.find_one({'_id': org}, session=session)
    overrides = {key: value for key, value in (record or {}).get('overrides', {}).items() if key in CATALOG}
    return {'organisation_id': str(org), 'version': (record or {}).get('version', 0),
            'values': {key: overrides.get(key, item['default']) for key, item in CATALOG.items()},
            'overrides': list(overrides), 'frequent_wordings': read_frequent_wordings(org)}


def snapshot_wording(svc, principal, document, session=None):
    settings = read_templates(svc, principal, session)
    return {'wording_version': settings['version'], 'document_wording': {
        key: value for key, value in settings['values'].items() if CATALOG[key].get('document') == document or isinstance(CATALOG[key].get('document'), list) and document in CATALOG[key]['document']}}


def checked_snapshot(svc, principal, document, reviewed_version=None, session=None):
    snapshot = snapshot_wording(svc, principal, document, session)
    if reviewed_version is not None and reviewed_version != snapshot['wording_version']:
        raise HTTPException(409, 'Organisation wording changed after preview. Preview the report again before confirming.')
    return snapshot


def require_editor(principal):
    if principal['membership']['role'] not in ('ADMIN', 'DOCTOR'):
        raise HTTPException(403, 'Only Administrators and Doctors can edit organisation wording.')


def save_template(svc, principal, data, request_id):
    require_editor(principal)
    text = validate_wording(data.key, data.text)

    def action(session):
        org = svc.organisation_lock(principal, session, ['ADMIN', 'DOCTOR'])
        previous = read_templates(svc, principal, session)
        if previous['version'] != data.version:
            raise HTTPException(409, 'Wording changed since you opened it. Reload the saved wording, then review your edit.')
        target = CATALOG[data.key]['default'] if text is None else text
        if previous['values'][data.key] == target and (text is None) == (data.key not in previous['overrides']):
            return previous
        overrides = {key: previous['values'][key] for key in previous['overrides']}
        if text is None or text == CATALOG[data.key]['default']:
            overrides.pop(data.key, None)
        else:
            overrides[data.key] = text
        timestamp = datetime.now(timezone.utc)
        version = data.version + 1
        actor = principal['user']
        svc.db.organisation_wording_settings.replace_one({'_id': org}, {
            '_id': org, 'version': version, 'overrides': overrides,
            'updated_at': timestamp, 'updated_by': actor['_id'],
        }, upsert=True, session=session)
        svc.db.organisation_wording_history.insert_one({
            'organisation_id': org, 'key': data.key, 'version': version,
            'before': previous['values'][data.key], 'after': target,
            'action': 'reset' if data.key not in overrides else 'update',
            'changed_at': timestamp, 'changed_by': actor['_id'], 'changed_by_name': actor['name'],
        }, session=session)
        svc.audit(session, 'organisation.wording_updated', actor['_id'], org, org, request_id,
                  metadata={'key': data.key, 'version': version, 'reset': data.key not in overrides})
        return read_templates(svc, principal, session)

    return svc.transact(action)


def template_history(svc, principal, key, page=1):
    require_editor(principal)
    validate_wording(key, None)
    query = {'organisation_id': principal['membership']['organisation_id'], 'key': key}
    rows = svc.db.organisation_wording_history.find(query).sort('version', -1).skip((page - 1) * 20).limit(20)
    return {'items': [{name: row[name] for name in ('version', 'before', 'after', 'action', 'changed_by_name')} |
                      {'changed_at': row['changed_at'].isoformat()} for row in rows],
            'total': svc.db.organisation_wording_history.count_documents(query), 'page': page}


def mount_wording_templates(app, settings):
    from .clinical_dependencies import clinical_dependencies

    router = APIRouter(prefix='/api/v1/organisation/wording-templates', tags=['organisation'])
    service, principal, csrf = clinical_dependencies(settings)

    @router.get('')
    def read(response: Response, p=Depends(principal), svc=Depends(service)):
        response.headers['Cache-Control'] = 'private, no-store'
        return read_templates(svc, p)

    @router.post('', dependencies=[Depends(csrf)])
    def save(data: TemplateChange, request: Request, response: Response, p=Depends(principal), svc=Depends(service)):
        response.headers['Cache-Control'] = 'private, no-store'
        return save_template(svc, p, data, request.state.request_id)

    @router.get('/history')
    def history(response: Response, key: str = Query(max_length=100), page: int = Query(default=1, ge=1, le=10000), p=Depends(principal), svc=Depends(service)):
        response.headers['Cache-Control'] = 'private, no-store'
        return template_history(svc, p, key, page)

    app.include_router(router)
