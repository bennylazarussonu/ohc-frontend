"""Read-only, permission-scoped vital measurements from existing clinical records."""

import math
import re
from datetime import date, datetime, timezone
from typing import Literal

from bson import ObjectId
from fastapi import APIRouter, Depends, HTTPException, Query

from .access_control import allows, is_configured
from .classroom_renewals import opd_prefill
from .clinical_dependencies import clinical_dependencies
from .worker_schemas import clinical_today

SOURCES = {
    'opd': ('opd', 'encounter_date', 'opd:read', 'OPD'),
    'renewal': ('renewals', 'date_of_renewal', 'renewals:read', 'ID Renewal'),
    'fcacc': ('fcacc', 'date_of_medical_examination', 'fcacc:read', 'FCACC'),
    'preemployment': ('preemployment', 'date_of_examination', 'preemployment:read', 'Pre-employment'),
}


def number(value, maximum):
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return None
    return value if math.isfinite(value) and 0 < value <= maximum else None


def measurements(record, kind):
    raw = record.get('clinical' if kind == 'opd' else 'vitals' if kind == 'preemployment' else 'findings') or {}
    values = {}
    for key, maximum in [('weight', 500), ('height', 300), ('pulse', 400), ('systolic', 400), ('diastolic', 300), ('spo2', 100), ('temperature', 60), ('respiratory_rate', 150), ('chest_inspiration', 250), ('chest_expiration', 250)]:
        origin = 'heart_rate' if kind == 'opd' and key == 'pulse' else key
        value = raw.get(origin)
        if key == 'temperature' and kind == 'preemployment':
            if number(value, 150) is not None:
                values['temperature_f'] = value
            value = round((value - 32) * 5 / 9, 1) if number(value, 150) is not None else None
        value = number(value, maximum)
        if value is not None:
            values[key] = value
    if kind == 'opd':
        bp = re.fullmatch(r'\s*(\d{2,3}(?:\.\d+)?)\s*/\s*(\d{2,3}(?:\.\d+)?)\s*', str(raw.get('blood_pressure') or ''))
        if bp:
            systolic, diastolic = map(float, bp.groups())
            if number(systolic, 400) and number(diastolic, 300) and systolic > diastolic:
                values.update(systolic=systolic, diastolic=diastolic)
    if 'systolic' in values or 'diastolic' in values:
        if values.get('systolic', 0) <= values.get('diastolic', 0) or not all(key in values for key in ['systolic', 'diastolic']):
            values.pop('systolic', None)
            values.pop('diastolic', None)
    return values


def timestamp(value):
    try:
        parsed = value if isinstance(value, datetime) else datetime.fromisoformat(value)
        return parsed.replace(tzinfo=timezone.utc).isoformat() if parsed.tzinfo is None else parsed.isoformat()
    except (TypeError, ValueError):
        return None


class ClinicalMeasurements:
    def __init__(self, service):
        self.service, self.db = service, service.db

    def actor(self, identifier, snapshot=None):
        snapshot = snapshot or {}
        if identifier is None:
            return {'id': None, 'name': 'Recorder not recorded'}
        if str(identifier) == str(snapshot.get('id')) and snapshot.get('name'):
            return {'id': str(identifier), 'name': snapshot['name']}
        person = self.db.users.find_one({'_id': ObjectId(str(identifier))}, {'name': 1}) if ObjectId.is_valid(str(identifier)) else None
        return {'id': str(identifier), 'name': person['name'] if person else 'Recorder no longer available'}

    def provenance(self, record, kind):
        if kind != 'preemployment':
            return timestamp(record.get('created_at')), self.actor(record.get('created_by'), record.get('handler')), []
        event = self.db.audit.find_one(
            {'organisation_id': record['organisation_id'], 'target_id': record['_id'], 'action': 'preemployment.vitals_saved'},
            sort=[('timestamp', -1), ('_id', -1)],
        )
        if event:
            return timestamp(event.get('timestamp')), self.actor(event.get('actor_id'), {'id': event.get('actor_id'), 'name': event.get('actor_name')}), []
        return None, {'id': None, 'name': 'Vitals recorder not recorded'}, ['Original vitals recorder and time are unavailable for this record.']

    def history(self, principal, worker_id, target, exclude_id=None, source=None, source_id=None):
        permission = SOURCES[target][2]
        if not allows(principal, permission):
            raise HTTPException(403, 'Your account cannot view measurements for this clinical service.')
        worker = self.service.workers.get(principal, worker_id)
        today = clinical_today().isoformat()
        current, previous = [], []
        for kind, (collection, date_field, read_permission, label) in SOURCES.items():
            if (source and source != kind) or not allows(principal, read_permission):
                continue
            query = {'organisation_id': principal['membership']['organisation_id'], 'worker_id': worker['_id'], 'deleted_at': None, 'data_context': {'$ne': 'classroom'}}
            if kind == 'preemployment':
                linked = worker.get('preemployment_id')
                if not linked or not ObjectId.is_valid(str(linked)):
                    continue
                query.pop('worker_id')
                query.update(_id=ObjectId(str(linked)), status='Declared Fit', vitals_status='Done')
            if kind == 'opd' and principal['membership']['role'] == 'EMPLOYEE' and not (is_configured(principal['membership']) and allows(principal, 'opd:reports')):
                query['created_by'] = principal['user']['_id']
            if source_id:
                if query.get('_id') and query['_id'] != ObjectId(source_id):
                    continue
                query['_id'] = ObjectId(source_id)
            if exclude_id and kind == target:
                if query.get('_id') == ObjectId(exclude_id):
                    continue
                if '_id' not in query:
                    query['_id'] = {'$ne': ObjectId(exclude_id)}
            for is_current, destination in [(True, current), (False, previous)]:
                dated = {date_field: today if is_current else {'$lt': today}}
                for record in self.db[collection].find({**query, **dated}).sort([(date_field, -1), ('created_at', -1), ('_id', -1)]).limit(5):
                    try:
                        day = date.fromisoformat(record[date_field]).isoformat()
                    except (ValueError, TypeError):
                        continue
                    values = measurements(record, kind)
                    if not values:
                        continue
                    created, recorder, notes = self.provenance(record, kind)
                    updated = timestamp(record.get('updated_at'))
                    destination.append({
                        'id': str(record['_id']), 'source': kind, 'label': label,
                        'number': record.get('number'), 'version': record.get('version', 1),
                        'examination_date': day, 'recorded_at': created,
                        'recorded_by': recorder,
                        'updated_at': updated if updated != created else None,
                        'updated_by': self.actor(record.get('updated_by')) if updated != created else None,
                        'values': values,
                        'notes': notes + (['Temperature converted from °F to °C.'] if kind == 'preemployment' and 'temperature' in values else []),
                    })
        def order(row):
            return row['examination_date'], row['recorded_at'] or '', row['id']
        result = {'worker_id': worker_id, 'today': today, 'current': sorted(current, key=order, reverse=True)[:10], 'previous': sorted(previous, key=order, reverse=True)[:5]}
        if target == 'opd' and not exclude_id and not source and allows(principal, 'opd:create'):
            sample = opd_prefill(self.db, principal['membership']['organisation_id'], worker)
            if sample is not None:
                result['sample_prefill'] = sample
        return result


def mount_clinical_measurements(app, settings):
    router = APIRouter(prefix='/api/v1/organisation/workers', tags=['clinical-measurements'])
    service, principal, _csrf = clinical_dependencies(settings)

    @router.get('/{worker_id}/measurements')
    def history(worker_id: str, target: Literal['opd', 'renewal', 'fcacc', 'preemployment'],
                exclude_id: str | None = Query(None, pattern=r'^[a-f0-9]{24}$'),
                source: Literal['opd', 'renewal', 'fcacc', 'preemployment'] | None = None,
                source_id: str | None = Query(None, pattern=r'^[a-f0-9]{24}$'),
                p=Depends(principal), svc=Depends(service)):
        if source_id and not source:
            raise HTTPException(422, 'Choose the source clinical record.')
        return ClinicalMeasurements(svc).history(p, worker_id, target, exclude_id, source, source_id)

    app.include_router(router)
