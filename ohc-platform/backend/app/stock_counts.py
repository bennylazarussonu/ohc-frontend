"""One observed count, with transactional reductions and independent excess approval."""
import hashlib
from datetime import date, datetime, timezone
from typing import Literal
from uuid import UUID, uuid5

from bson import ObjectId
from fastapi import HTTPException
from pydantic import Field, model_validator

from .access_control import effective_permissions
from .adjustment_schemas import StockAdjustmentCreate
from .adjustments import Adjustments
from .excess_stock import ExcessCount, ExcessStock
from .inventory import public_batch
from .schemas import Input
from .worker_schemas import clinical_today


class CountLine(Input):
    batch_id: str = Field(pattern=r'^[a-f0-9]{24}$')
    batch_version: int = Field(strict=True, ge=1)
    physical_units: int = Field(strict=True, ge=0, le=1_000_000_000)
    classification: Literal['Consumed', 'Lost'] | None = None
    reason: str = Field(default='', max_length=1000)


class StockCountCreate(Input):
    request_key: UUID
    count_date: date
    source_count_id: str | None = Field(default=None, pattern=r'^[a-f0-9]{24}$')
    items: list[CountLine] = Field(min_length=1, max_length=1000)

    @model_validator(mode='after')
    def unique_batches(self):
        if len({x.batch_id for x in self.items}) != len(self.items):
            raise ValueError('Enter each batch only once')
        return self


class StockCounts:
    def __init__(self, service):
        self.svc, self.db = service, service.db

    def list(self, p, page):
        query = self.svc.inventory.query(p)
        records = list(self.db.stock_counts.find(query).sort([('created_at', -1), ('_id', -1)]).skip((page-1)*20).limit(20))
        ids = [ObjectId(line['excess_request_id']) for record in records for line in record['result']['items'] if line.get('excess_request_id')]
        requests = {str(x['_id']): x['status'] for x in self.db.excess_stock_requests.find({**query, '_id': {'$in': ids}})}
        resolved = {x['result']['source_count_id'] for x in self.db.stock_counts.find({**query, 'result.source_count_id': {'$in': [str(x['_id']) for x in records]}})}
        items = []
        for record in records:
            result = record['result']
            items.append({**result, 'resolved': result['id'] in resolved, 'items': [{**x, 'approval_status': requests.get(x.get('excess_request_id'))} for x in result['items']]})
        return {'items': items, 'total': self.db.stock_counts.count_documents(query)}

    def get(self, p, target):
        if not ObjectId.is_valid(target):
            raise HTTPException(404, 'Stock count not found')
        query = self.svc.inventory.query(p)
        row = self.db.stock_counts.find_one({**query, '_id': ObjectId(target)})
        if not row:
            raise HTTPException(404, 'Stock count not found')
        batches = self.db.stock_batches.find({**query, '_id': {'$in': [ObjectId(x['batch_id']) for x in row['result']['items']]}})
        return {**row['result'], 'live_batches': [public_batch(x) for x in batches]}

    def create(self, p, data, request_id):
        fingerprint = hashlib.sha256(data.model_dump_json().encode()).hexdigest()

        def action(session):
            org = self.svc.organisation_lock(p, session, ['ADMIN', 'DOCTOR', 'EMPLOYEE'])
            member = self.db.memberships.find_one({'organisation_id': org, 'user_id': p['user']['_id'], 'active': True}, session=session)
            organisation = self.db.organisations.find_one({'_id': org}, session=session)
            rights = effective_permissions(member, organisation)
            if not {'stock:verify', 'stock:reconcile'} & rights:
                raise HTTPException(403, 'Your account can view stock but cannot record or adjust counts.')
            can_adjust = 'stock:reconcile' in rights
            previous = self.db.stock_counts.find_one({'organisation_id': org, 'request_key': str(data.request_key)}, session=session)
            if previous:
                if previous['fingerprint'] != fingerprint or previous['created_by'] != p['user']['_id']:
                    raise HTTPException(409, 'This request already saved a different count. Retry it unchanged.')
                return previous['result']
            if data.count_date != clinical_today():
                raise HTTPException(409, 'The count date changed. Review the current stock before saving.')
            if data.source_count_id:
                source = self.db.stock_counts.find_one({'_id': ObjectId(data.source_count_id), 'organisation_id': org}, session=session)
                if not source:
                    raise HTTPException(404, 'Original stock count not found')
                available = {x['batch_id']: x for x in source['result']['items'] if x['outcome'] == 'review_required'}
                if self.db.stock_counts.find_one({'organisation_id': org, 'result.source_count_id': data.source_count_id}, session=session):
                    raise HTTPException(409, 'This saved count has already been reviewed. Record a new count if stock differs.')
                if not can_adjust or {x.batch_id for x in data.items} != set(available) or any(x.physical_units != available[x.batch_id]['physical_units'] or x.batch_version != available[x.batch_id]['batch_version'] for x in data.items):
                    raise HTTPException(422, 'Use the original observed counts and versions when resolving a saved check.')
            rows, reductions = [], []
            for line in data.items:
                batch = self.svc.dispensing.batch(p, line.batch_id, session)
                if batch['version'] != line.batch_version:
                    raise HTTPException(409, f"Batch {batch['number']} changed while counting. Review the new balance; your count is kept.")
                difference = line.physical_units - batch['units']
                reason = line.reason.strip()
                if difference and len(reason) < 10:
                    raise HTTPException(422, f"Explain the difference for batch {batch['number']} using at least 10 characters.")
                if difference < 0 and can_adjust and line.classification is None:
                    raise HTTPException(422, f"Choose used stock or missing stock for batch {batch['number']}.")
                row = {'batch_id': line.batch_id, 'batch_version': batch['version'], 'number': batch['number'],
                       'item_name': batch['item_name'], 'brand': batch['brand'], 'expiry_date': batch['expiry_date'],
                       'recorded_units': batch['units'], 'physical_units': line.physical_units, 'difference': difference,
                       'classification': line.classification if difference < 0 else None, 'reason': reason,
                       'outcome': 'matched' if difference == 0 else 'review_required'}
                if can_adjust and difference < 0:
                    reductions.append({'batch_id': line.batch_id, 'batch_version': line.batch_version, 'remaining_units': line.physical_units, 'classification': line.classification})
                    row['outcome'] = 'adjusted'
                elif can_adjust and difference > 0:
                    if self.db.excess_stock_requests.find_one({'organisation_id': org, 'batch_id': batch['_id'], 'status': 'Pending'}, session=session):
                        raise HTTPException(409, f"Batch {batch['number']} already has an excess count awaiting approval. Review that request first.")
                    request = ExcessStock(self.svc).create(p, ExcessCount(request_key=uuid5(data.request_key, line.batch_id), batch_id=line.batch_id, batch_version=line.batch_version, physical_units=line.physical_units, reason=reason), request_id, session=session)
                    row.update(outcome='awaiting_approval', excess_request_id=request['id'], excess_request_number=request['number'])
                rows.append(row)
            adjustment = None
            if reductions:
                adjustment = Adjustments(self.svc).create(p, StockAdjustmentCreate(request_key=uuid5(data.request_key, 'reductions'), from_date=data.count_date, to_date=data.count_date, items=reductions), request_id, session=session)
            stamp, identifier = datetime.now(timezone.utc), ObjectId()
            result = {'id': str(identifier), 'count_date': data.count_date.isoformat(), 'recorded_at': stamp.isoformat(timespec='milliseconds'),
                      'handler': ExcessStock.actor(p), 'source_count_id': data.source_count_id, 'items': rows,
                      'adjustment_id': adjustment['id'] if adjustment else None}
            self.db.stock_counts.insert_one({'_id': identifier, 'organisation_id': org, 'schema_version': 1,
                'request_key': str(data.request_key), 'fingerprint': fingerprint, 'created_by': p['user']['_id'], 'created_at': stamp,
                'result': result}, session=session)
            self.svc.audit(session, 'stock_adjustment.count_recorded', p['user']['_id'], org, identifier, request_id,
                metadata={'counted_batches': len(rows), 'adjustment_id': result['adjustment_id'], 'source_count_id': data.source_count_id})
            return result

        return self.svc.transact(action, duplicate_detail='This count was already saved. Retry the unchanged request to recover it.')
