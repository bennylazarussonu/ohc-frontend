"""Personal prescribing tools. Availability is advisory and never reserves stock."""

import re
from datetime import datetime, timezone

from bson import ObjectId
from fastapi import HTTPException
from pydantic import Field, model_validator

from .access_control import require_action
from .documents import Entity, persisted
from .medicines import public as medicine_public
from .opd_schemas import PrescriptionRow
from .schemas import Input
from .worker_schemas import clinical_today


class SavedDirections(PrescriptionRow):
    medicine_name: str = 'Saved directions'

    @model_validator(mode='after')
    def complete_directions(self):
        if not (self.dose and self.dose_unit and self.route_of_administration and self.frequency and self.quantity):
            raise ValueError('Complete dose, unit, route, frequency and supply quantity before saving directions')
        if self.frequency != 'stat' and not self.days:
            raise ValueError('Enter the duration before saving directions')
        return self


DIRECTION_FIELDS = {'dose', 'dose_unit', 'route_of_administration', 'frequency', 'days', 'quantity', 'instructions'}


class PreferenceChange(Input):
    version: int = Field(ge=0)
    favourite: bool | None = None
    directions: SavedDirections | None = None
    reviewed: bool = False

    @model_validator(mode='after')
    def review(self):
        if not ({'favourite', 'directions'} & self.model_fields_set):
            raise ValueError('Choose a favourite or saved-directions change')
        if 'favourite' in self.model_fields_set and self.favourite is None:
            raise ValueError('Choose whether this medicine is a favourite')
        if self.directions is not None and not self.reviewed:
            raise ValueError('Review the directions before saving them for reuse')
        return self


class PreferenceDocument(Entity):
    organisation_id: ObjectId
    owner_id: ObjectId
    medicine_id: ObjectId
    version: int = 1
    favourite: bool = False
    directions: dict | None = None


def public_preference(record):
    return {'version': record['version'], 'favourite': record['favourite'], 'directions': record['directions'],
            'updated_at': record['updated_at'].isoformat()}


class Prescribing:
    def __init__(self, service):
        self.service, self.db = service, service.db

    def scope(self, principal):
        require_action(principal, 'opd:prescribe')
        return {'organisation_id': principal['membership']['organisation_id'], 'owner_id': principal['user']['_id']}

    def search(self, principal, query='', limit=20, favourites_only=False, medicine_id=None):
        scope = self.scope(principal)
        match = {'organisation_id': scope['organisation_id'], 'archived_at': None}
        if medicine_id:
            if not ObjectId.is_valid(medicine_id):
                raise HTTPException(404, 'Medicine not found')
            match['_id'] = ObjectId(medicine_id)
        words = re.findall(r'[^\W_]+', query, re.UNICODE)
        if words:
            match['$and'] = [{'$or': [{key: {'$regex': re.escape(word), '$options': 'i'}}
                                    for key in ['drug_name_and_dose', 'brands']]} for word in words]
        pipeline = [{'$match': match}, {'$lookup': {
            'from': 'prescription_preferences', 'let': {'medicine': '$_id'}, 'pipeline': [
                {'$match': {**scope, '$expr': {'$eq': ['$medicine_id', '$$medicine']}}},
                {'$project': {'_id': 0, 'version': 1, 'favourite': 1, 'directions': 1, 'updated_at': 1}}
            ], 'as': 'preference'}}, {'$set': {'preference': {'$arrayElemAt': ['$preference', 0]}}}]
        if favourites_only:
            pipeline.append({'$match': {'preference.favourite': True}})
        pipeline += [{'$lookup': {
            'from': 'stock_batches', 'let': {'medicine': '$_id', 'name': '$drug_name_and_dose'}, 'pipeline': [
                {'$match': {'organisation_id': scope['organisation_id'], 'units': {'$gt': 0}, 'is_expired': False,
                            '$or': [{'expiry_date': None}, {'expiry_date': {'$gte': clinical_today().isoformat()}}],
                            '$expr': {'$and': [{'$eq': ['$medicine_id', '$$medicine']},
                                              {'$eq': [{'$toLower': {'$trim': {'input': '$item_name'}}},
                                                       {'$toLower': {'$trim': {'input': '$$name'}}}]}]}}},
                {'$group': {'_id': '$brand', 'available_units': {'$sum': '$units'}}},
                {'$sort': {'available_units': -1, '_id': 1}}
            ], 'as': 'stock_brands'}},
            {'$set': {'available_units': {'$sum': '$stock_brands.available_units'}}},
            {'$set': {'has_stock': {'$gt': ['$available_units', 0]}}},
            {'$sort': {'has_stock': -1, 'preference.favourite': -1, 'drug_name_and_dose': 1, '_id': 1}},
            {'$limit': limit}]
        result = []
        for row in self.db.medicines.aggregate(pipeline):
            preference = row.get('preference')
            result.append({**medicine_public(row), 'available_units': row['available_units'],
                           'stock_brands': [{'brand': b['_id'], 'available_units': b['available_units']} for b in row['stock_brands']],
                           'preference': public_preference(preference) if preference else {'version': 0, 'favourite': False, 'directions': None, 'updated_at': None}})
        return result

    def change(self, principal, target, data, request_id):
        scope = self.scope(principal)

        def action(session):
            self.service.organisation_lock(principal, session, ['ADMIN', 'DOCTOR', 'EMPLOYEE'])
            medicine = self.service.medicines.get(principal, target, session=session)
            key = {**scope, 'medicine_id': medicine['_id']}
            previous = self.db.prescription_preferences.find_one(key, session=session)
            if data.version != (previous['version'] if previous else 0):
                raise HTTPException(409, 'Your saved preference changed. Reload the medicine list and review it again.')
            if not previous and self.db.prescription_preferences.count_documents(scope, session=session) >= 1000:
                raise HTTPException(422, 'Review your saved medicines before adding more than 1,000 preferences.')
            stamp = datetime.now(timezone.utc)
            values = {**(previous or {}), **key, 'created_at': previous['created_at'] if previous else stamp,
                      'created_by': principal['user']['_id'], 'updated_at': stamp, 'updated_by': principal['user']['_id'],
                      'version': data.version + 1, 'favourite': previous['favourite'] if previous else False,
                      'directions': previous['directions'] if previous else None}
            if 'favourite' in data.model_fields_set:
                values['favourite'] = data.favourite
            if 'directions' in data.model_fields_set:
                values['directions'] = data.directions.model_dump(mode='json', include=DIRECTION_FIELDS) if data.directions else None
            values = persisted(PreferenceDocument, **values)
            if previous:
                self.db.prescription_preferences.replace_one({'_id': previous['_id'], 'version': data.version}, values, session=session)
            else:
                self.db.prescription_preferences.insert_one(values, session=session)
            self.service.audit(session, 'medicine.prescribing_preference_updated', principal['user']['_id'], scope['organisation_id'], medicine['_id'], request_id,
                               metadata={'preference_id': str(values['_id']), 'version': values['version'], 'favourite': values['favourite'],
                                         'directions_changed': 'directions' in data.model_fields_set, 'directions_reviewed': data.reviewed})
            return public_preference(values)

        return self.service.transact(action)
