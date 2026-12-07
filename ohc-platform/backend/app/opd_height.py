"""Optional height reuse: scoped, dated and independently checked at save time."""
from datetime import date

from bson import ObjectId
from fastapi import HTTPException

from .access_control import allows, is_configured
from .clinical_measurements import SOURCES, number


def source_query(principal, worker, source):
    if not allows(principal, SOURCES[source][2]):
        return None
    query = {'organisation_id': principal['membership']['organisation_id'], 'worker_id': worker['_id'], 'deleted_at': None, 'data_context': {'$ne': 'classroom'}}
    if source == 'preemployment':
        linked = worker.get('preemployment_id')
        if not linked or not ObjectId.is_valid(str(linked)):
            return None
        query.pop('worker_id')
        query.update(_id=ObjectId(str(linked)), status='Declared Fit', vitals_status='Done')
    if source == 'opd' and principal['membership']['role'] == 'EMPLOYEE' and not (is_configured(principal['membership']) and allows(principal, 'opd:reports')):
        query['created_by'] = principal['user']['_id']
    return query


def reading(record, source):
    raw = record.get('clinical' if source == 'opd' else 'vitals' if source == 'preemployment' else 'findings') or {}
    height = number(raw.get('height'), 300)
    if height is None:
        return None
    reference = raw.get('height_reference') or {'source': source, 'id': str(record['_id']), 'examination_date': record.get(SOURCES[source][1])}
    try:
        date.fromisoformat(reference['examination_date'])
    except (ValueError, TypeError, KeyError):
        return None
    return {'height': height, 'height_reference': reference}


def latest_height(service, principal, worker_id, as_of, exclude_id=None):
    worker = service.workers.get(principal, worker_id)
    candidates = []
    for source, (collection, day_field, _permission, _label) in SOURCES.items():
        query = source_query(principal, worker, source)
        if query is None:
            continue
        query[day_field] = {'$lte': as_of}
        raw = 'clinical' if source == 'opd' else 'vitals' if source == 'preemployment' else 'findings'
        query[raw + '.height'] = {'$gt': 0, '$lte': 300}
        if source == 'opd' and exclude_id:
            query['_id'] = {'$ne': ObjectId(exclude_id)}
        measured_date = {'$ifNull': ['$clinical.height_reference.examination_date', '$encounter_date']} if source == 'opd' else '$' + day_field
        pipeline = [{'$match': query}, {'$set': {'_height_measured_on': measured_date}},
                    {'$match': {'_height_measured_on': {'$lte': as_of}}},
                    {'$sort': {'_height_measured_on': -1, 'created_at': -1, '_id': -1}}, {'$limit': 1}]
        for row in service.db[collection].aggregate(pipeline):
            value = reading(row, source)
            if value and value['height_reference']['examination_date'] <= as_of:
                candidates.append(value)
    return max(candidates, key=lambda row: row['height_reference']['examination_date']) if candidates else {'height': None, 'height_reference': None}


def validate_height(service, principal, worker, data, as_of, previous=None, session=None):
    reference = data.height_reference
    if reference is None:
        return
    reference = reference.model_dump(mode='json')
    previous = previous or {}
    if data.height == previous.get('height') and reference == previous.get('height_reference'):
        return  # A correction preserves the historical snapshot even if its source was removed.
    source = reference['source']
    query = source_query(principal, worker, source)
    if query is None:
        raise HTTPException(422, 'This saved height is unavailable. Enter a measured height or refresh its source.')
    if query.get('_id') is not None and query['_id'] != ObjectId(reference['id']):
        raise HTTPException(422, 'Select a height recorded for this worker.')
    query['_id'] = ObjectId(reference['id'])
    record = service.db[SOURCES[source][0]].find_one(query, session=session)
    expected = reading(record, source) if record else None
    if not expected or expected['height'] != data.height or expected['height_reference']['examination_date'] != reference['examination_date'] or reference['examination_date'] > as_of:
        raise HTTPException(409, 'The saved height changed or does not match this worker and visit date. Refresh and review it again.')
