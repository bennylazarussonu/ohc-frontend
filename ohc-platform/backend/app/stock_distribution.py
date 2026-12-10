"""Confirmed consumption and central-to-location supply, using the existing ledger."""
from datetime import date
from typing import Literal

from bson import ObjectId
from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import Field, model_validator

from .access_control import require_action
from .clinical_dependencies import clinical_dependencies
from .documents import persisted
from .fab import FAB, fefo, public_zone
from .fab_documents import ZoneDocument
from .fab_schemas import ZoneCreate, ZoneOperation
from .medicine_schemas import medicine_key
from .schemas import Input
from .worker_schemas import clinical_today


class ReplacementLine(Input):
    template_id: str = Field(pattern=r"^[a-f0-9]{24}$")
    used_quantity: int = Field(default=0, strict=True, ge=0, le=1_000_000)
    supplied_quantity: int = Field(default=0, strict=True, ge=0, le=1_000_000)


class Replacement(ZoneOperation):
    items: list[ReplacementLine] = Field(min_length=1, max_length=1000)
    mode: Literal['replacement', 'supply', 'different'] = 'replacement'
    effective_date: date = Field(default_factory=clinical_today)
    confirmed: bool = Field(strict=True)
    note: str = Field(default='', max_length=1000)

    @model_validator(mode='after')
    def checked(self):
        if not self.confirmed:
            raise ValueError('Confirm the actual quantities used and supplied')
        if self.effective_date > clinical_today():
            raise ValueError('Stock activity cannot be dated in the future')
        if len({r.template_id for r in self.items}) != len(self.items):
            raise ValueError('Include each item once')
        if not any(r.used_quantity or r.supplied_quantity for r in self.items):
            raise ValueError('Enter at least one quantity used or supplied')
        if self.mode == 'replacement' and any(r.used_quantity != r.supplied_quantity for r in self.items):
            raise ValueError('Routine replacement records equal used and supplied quantities')
        if self.mode == 'supply' and any(r.used_quantity for r in self.items):
            raise ValueError('Supply-only entries cannot record consumption')
        return self


class LocationCreate(ZoneCreate):
    destination_type: Literal['ambulance', 'other']


class LocationDocument(ZoneDocument):
    destination_type: Literal['ambulance', 'other']


class StockDistribution:
    def __init__(self, service):
        self.service, self.db, self.fab = service, service.db, FAB(service)

    def locations(self, principal, search='', page=1):
        require_action(principal, 'fab:read')
        import re
        scope = {**self.fab.query(principal), 'destination_type': {'$in': ['ambulance', 'other']}, 'deleted_at': None}
        if principal['membership'].get('access_profile') == 'fab_custodian':
            scope['custodian_id'] = principal['user']['_id']
        if search.strip():
            match = {'$regex': re.escape(search.strip()), '$options': 'i'}
            scope['$or'] = [{k: match} for k in ['zone_name', 'location', 'holder_name', 'asset_reference']]
        rows = self.db.fab_zones.find(scope).sort([('zone_name', 1), ('_id', 1)]).skip((page-1)*40).limit(40)
        items = [public_zone(row) for row in rows]
        today = clinical_today().isoformat()
        quantities = {row['_id']: row['units'] for row in self.db.fab_batches.aggregate([
            {'$match': {**self.fab.query(principal), 'zone_id': {'$in': [ObjectId(row['id']) for row in items]}, 'quantity': {'$gt': 0}}},
            {'$group': {'_id': '$zone_id', 'units': {'$sum': {'$cond': [{'$and': [{'$ne': ['$is_expired', True]},
                {'$or': [{'$eq': ['$expiry_date', None]}, {'$gte': ['$expiry_date', today]}]}]}, '$quantity', 0]}}}}
        ])}
        templates = {row['_id']: row['count'] for row in self.db.fab_templates.aggregate([
            {'$match': {**self.fab.query(principal), 'zone_id': {'$in': [ObjectId(item['id']) for item in items]}, 'archived_at': None}},
            {'$group': {'_id': '$zone_id', 'count': {'$sum': 1}}}
        ])}
        for item in items:
            identifier = ObjectId(item['id'])
            item['balance_units'] = quantities.get(identifier, 0)
            item['item_count'] = templates.get(identifier, 0)
        return {'items': items, 'total': self.db.fab_zones.count_documents(scope), 'page': page}

    def create(self, principal, data, request_id):
        require_action(principal, 'fab:manage')
        def action(c):
            row = persisted(LocationDocument, organisation_id=c['org'],
                number=self.service.inventory.number('fab_zone', c['org'], c['created_by'], c['session']),
                zone_name=data.zone_name, name_key=medicine_key(data.zone_name), location=data.location,
                holder_name=data.holder_name.strip(), holder_phone=data.holder_phone.strip(),
                asset_reference=data.asset_reference.strip(), destination_type=data.destination_type, **self.fab.meta(c))
            self.db.fab_zones.insert_one(row, session=c['session'])
            return {'zone': public_zone(row), 'zone_version': 1}
        return self.fab.perform(principal, None, 'location_created', data, action, request_id)

    def activity(self, principal, start, end):
        require_action(principal, 'fab:read')
        if start > end or (end - start).days > 366:
            raise HTTPException(422, 'Choose a valid date range of up to 367 days.')
        org = self.fab.query(principal)['organisation_id']
        movement_scope = {'organisation_id': org, 'effective_date': {'$gte': start.isoformat(), '$lte': end.isoformat()},
            'kind': {'$in': ['DISPENSE', 'CONSUMED_ADJUSTMENT', 'FAB_CONSUMPTION', 'FAB_ALLOCATION']}}
        if principal['membership'].get('access_profile') == 'fab_custodian':
            owned = [row['_id'] for row in self.db.fab_zones.find({**self.fab.query(principal), 'custodian_id': principal['user']['_id']}, {'_id': 1})]
            movement_scope = {'organisation_id': org, 'location_kind': 'zone', 'zone_id': {'$in': owned},
                'effective_date': {'$gte': start.isoformat(), '$lte': end.isoformat()},
                'kind': {'$in': ['FAB_CONSUMPTION', 'FAB_ALLOCATION']}}
        grouped = list(self.db.stock_movements.aggregate([
            {'$match': movement_scope},
            {'$group': {'_id': {'date': '$effective_date', 'location_kind': '$location_kind', 'zone_id': '$zone_id',
                'medicine_id': '$medicine_id', 'kind': '$kind'}, 'quantity': {'$sum': '$quantity'}}},
            {'$sort': {'_id.date': 1, '_id.location_kind': 1, '_id.zone_id': 1, '_id.medicine_id': 1}}
        ]))
        zones = {row['_id']: row for row in self.db.fab_zones.find({'organisation_id': org,
            '_id': {'$in': list({item['_id']['zone_id'] for item in grouped if item['_id']['zone_id']})}},
            {'zone_name': 1, 'destination_type': 1, 'location': 1})}
        medicines = {row['_id']: row for row in self.db.medicines.find({'organisation_id': org,
            '_id': {'$in': list({item['_id']['medicine_id'] for item in grouped})}}, {'drug_name_and_dose': 1})}
        items = []
        for item in grouped:
            key = item['_id']
            kind = key['kind']
            loc = key['location_kind']
            quantity = item['quantity']
            if not quantity:
                continue
            if loc == 'central' and kind in ('DISPENSE', 'CONSUMED_ADJUSTMENT'):
                activity = 'dispensed_at_ohc'
                units = -quantity
                zone = None
            elif loc == 'zone' and kind == 'FAB_CONSUMPTION':
                activity = 'used_at_location'
                units = -quantity
                zone = zones.get(key['zone_id'])
            elif loc == 'zone' and kind == 'FAB_ALLOCATION':
                activity = 'supplied_to_location'
                units = quantity
                zone = zones.get(key['zone_id'])
            else:
                continue
            medicine = medicines.get(key['medicine_id'])
            items.append({'date': key['date'], 'activity': activity, 'location': zone.get('zone_name') if zone else 'OHC dispensary',
                'destination_type': zone.get('destination_type', 'first_aid_box') if zone else 'ohc_dispensary',
                'medicine_id': str(key['medicine_id']), 'medicine': medicine.get('drug_name_and_dose', 'Medicine') if medicine else 'Medicine',
                'units': max(0, units)})
        items.sort(key=lambda row: (row['date'], row['location'].casefold(), row['medicine'].casefold(), row['activity']))
        totals = {name: sum(row['units'] for row in items if row['activity'] == name) for name in ('dispensed_at_ohc', 'used_at_location', 'supplied_to_location')}
        return {'date_from': start.isoformat(), 'date_to': end.isoformat(), 'items': items, 'totals': totals}

    def replace(self, principal, target, data, request_id):
        require_action(principal, 'fab:manage')
        def action(c):
            c['effective_date'] = data.effective_date.isoformat()
            results = []
            for line in data.items:
                template = self.fab.get_template(principal, line.template_id, c)
                if not line.used_quantity and not line.supplied_quantity:
                    continue
                # Backdated entries cannot precede the stock batches they change.
                batches = list(self.db.fab_batches.find({**self.fab.query(principal),
                    'zone_id': c['zone']['_id'], 'template_id': template['_id'], 'quantity': {'$gt': 0}}, session=c['session']))
                # Reject backdating only when it would change the balance chronology
                # of a batch this entry actually consumes or allocates.
                affected_ids = [batch['_id'] for batch in batches] if line.used_quantity else []
                if line.supplied_quantity:
                    central = list(self.db.stock_batches.find({**self.fab.query(principal),
                        'medicine_id': template['medicine_id'], 'units': {'$gt': 0}, 'is_expired': False,
                        '$or': [{'expiry_date': None}, {'expiry_date': {'$gte': clinical_today().isoformat()}}]}, session=c['session']))
                    central = sorted([row for row in central if medicine_key(row['item_name']) == template['identity_key']], key=fefo)
                    left = line.supplied_quantity
                    for row in central:
                        if left <= 0:
                            break
                        affected_ids.append(row['_id'])
                        left -= min(left, row['units'])
                if affected_ids:
                    latest = self.db.stock_movements.find_one({**self.fab.query(principal), 'batch_id': {'$in': affected_ids},
                        'effective_date': {'$gt': c['effective_date']}}, sort=[('effective_date', -1)], session=c['session'])
                    if latest:
                        raise HTTPException(409, 'Later stock activity exists for an affected batch. Use its latest activity date or today.')
                usable = sorted([b for b in batches if not b.get('is_expired') and
                    (not b['expiry_date'] or b['expiry_date'] >= clinical_today().isoformat())], key=fefo)
                if line.used_quantity > sum(b['quantity'] for b in usable):
                    raise HTTPException(409, f"Used quantity exceeds usable stock for {template['medicine_name']}. No changes were saved.")
                remaining = line.used_quantity
                for batch in usable:
                    take = min(remaining, batch['quantity'])
                    if take:
                        self.fab.change_batch(principal, batch, batch['quantity']-take, 'FAB_CONSUMPTION', c,
                            data.note or 'Confirmed location use', None)
                        remaining -= take
                    if not remaining:
                        break
                if line.supplied_quantity:
                    self.fab.allocate(principal, template, line.supplied_quantity, c, None)
                final = list(self.db.fab_batches.find({**self.fab.query(principal),
                    'zone_id': c['zone']['_id'], 'template_id': template['_id'], 'quantity': {'$gt': 0}}, session=c['session']))
                available = sum(b['quantity'] for b in final if not b.get('is_expired') and
                    (not b['expiry_date'] or b['expiry_date'] >= clinical_today().isoformat()))
                results.append({'template_id': line.template_id, 'used_quantity': line.used_quantity,
                    'supplied_quantity': line.supplied_quantity, 'available_quantity': available,
                    'pending_refill': max(0, template['required_quantity']-available)})
            return {'results': results, 'effective_date': c['effective_date']}
        return self.fab.perform(principal, target, 'replacement_recorded', data, action, request_id)


def mount_stock_distribution(app, settings):
    router = APIRouter(prefix='/api/v1/organisation/fab', tags=['Stock distribution'])
    service, principal, csrf = clinical_dependencies(settings)

    @router.get('/distribution/locations')
    def locations(search: str = Query('', max_length=200), page: int = Query(1, ge=1, le=100000), p=Depends(principal), svc=Depends(service)):
        return StockDistribution(svc).locations(p, search, page)

    @router.post('/distribution/locations', dependencies=[Depends(csrf)], status_code=201)
    def create_location(data: LocationCreate, request: Request, p=Depends(principal), svc=Depends(service)):
        return StockDistribution(svc).create(p, data, request.state.request_id)

    @router.post('/zones/{target}/replacement', dependencies=[Depends(csrf)])
    def replace(target: str, data: Replacement, request: Request, p=Depends(principal), svc=Depends(service)):
        return StockDistribution(svc).replace(p, target, data, request.state.request_id)

    @router.get('/distribution/activity')
    def activity(date_from: date, date_to: date, p=Depends(principal), svc=Depends(service)):
        return StockDistribution(svc).activity(p, date_from, date_to)

    app.include_router(router)
