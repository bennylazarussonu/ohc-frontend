"""Two-person approval of excess physical counts; purchases still require their normal receipt."""
import hashlib
from datetime import datetime, timezone
from typing import Literal
from uuid import UUID

from bson import ObjectId
from fastapi import HTTPException
from pydantic import Field, field_validator

from .schemas import Input
from .worker_schemas import clinical_today


class ExcessCount(Input):
    request_key: UUID
    batch_id: str = Field(pattern=r"^[a-f0-9]{24}$")
    batch_version: int = Field(strict=True, ge=1)
    physical_units: int = Field(strict=True, ge=1, le=1_000_000_000)
    reason: str = Field(min_length=10, max_length=1000)

    @field_validator('reason')
    @classmethod
    def meaningful_reason(cls, value):
        if len(value.strip()) < 10:
            raise ValueError('Enter a reason with at least 10 characters')
        return value.strip()


class ExcessDecision(Input):
    version: int = Field(strict=True, ge=1)
    decision: Literal['Approved', 'Rejected']
    reason: str = Field(min_length=10, max_length=1000)
    _reason = field_validator('reason')(ExcessCount.meaningful_reason.__func__)


def public(row):
    return {**{k: row[k] for k in ['number', 'version', 'status', 'batch', 'recorded_units', 'physical_units', 'extra_units', 'reason', 'requester', 'decision_reason', 'approver']},
            'id': str(row['_id']), 'batch_id': str(row['batch_id']),
            'requested_at': row['created_at'].isoformat(timespec='milliseconds'),
            'decided_at': row['decided_at'].isoformat(timespec='milliseconds') if row['decided_at'] else None}


class ExcessStock:
    def __init__(self, service):
        self.svc, self.db = service, service.db

    @staticmethod
    def actor(principal):
        return {'id': str(principal['user']['_id']), 'name': principal['user']['name'], 'role': principal['membership']['role']}

    @staticmethod
    def eligible(batch):
        if batch['is_expired'] or batch.get('expiry_date') and batch['expiry_date'] < clinical_today().isoformat():
            raise HTTPException(422, 'Expired batches cannot receive an excess-stock adjustment.')

    def list(self, p, page, status):
        query = self.svc.inventory.query(p)
        if status != 'All':
            query['status'] = status
        return {'items': [public(r) for r in self.db.excess_stock_requests.find(query).sort('created_at', -1).skip((page-1)*20).limit(20)],
                'total': self.db.excess_stock_requests.count_documents(query)}

    def create(self, p, data, request_id, *, session=None):
        fingerprint = hashlib.sha256(data.model_dump_json().encode()).hexdigest()
        def action(session):
            org = self.svc.organisation_lock(p, session, ['ADMIN', 'DOCTOR', 'EMPLOYEE'])
            previous = self.db.excess_stock_requests.find_one({'organisation_id': org, 'request_key': str(data.request_key)}, session=session)
            if previous:
                if previous['fingerprint'] != fingerprint or previous['created_by'] != p['user']['_id']:
                    raise HTTPException(409, 'This request key already belongs to a different stock count.')
                return public(previous)
            batch = self.svc.dispensing.batch(p, data.batch_id, session)
            self.eligible(batch)
            if batch['version'] != data.batch_version:
                raise HTTPException(409, 'Stock changed. Refresh and recount this batch.')
            if data.physical_units <= batch['units']:
                raise HTTPException(422, 'The physical count must be greater than the recorded quantity.')
            stamp = datetime.now(timezone.utc)
            row = {'_id': ObjectId(), 'organisation_id': org, 'schema_version': 1,
                   'number': self.svc.inventory.number('excess_stock', org, p['user']['_id'], session),
                   'request_key': str(data.request_key), 'fingerprint': fingerprint, 'version': 1, 'status': 'Pending',
                   'batch_id': batch['_id'], 'batch_version': batch['version'],
                   'batch': {k: batch[k] for k in ['number', 'item_name', 'brand', 'expiry_date']},
                   'recorded_units': batch['units'], 'physical_units': data.physical_units,
                   'extra_units': data.physical_units-batch['units'], 'reason': data.reason,
                   'requester': self.actor(p), 'created_by': p['user']['_id'], 'created_at': stamp, 'updated_at': stamp,
                   'approver': None, 'decision_reason': '', 'decided_at': None}
            self.db.excess_stock_requests.insert_one(row, session=session)
            self.svc.audit(session, 'excess_stock.requested', p['user']['_id'], org, row['_id'], request_id,
                           metadata={'batch_id': data.batch_id, 'extra_units': row['extra_units'], 'reason': data.reason})
            return public(row)
        if session is not None:
            return action(session)
        return self.svc.transact(action, duplicate_detail='This count was already submitted. Retry the unchanged request to recover it.')

    def decide(self, p, target, data, request_id):
        if not ObjectId.is_valid(target):
            raise HTTPException(404, 'Excess-stock request not found')
        def action(session):
            org = self.svc.organisation_lock(p, session, ['ADMIN'])
            # Custom permission overrides must never bypass the independent Administrator requirement.
            if not self.db.memberships.find_one({'organisation_id': org, 'user_id': p['user']['_id'], 'active': True, 'role': 'ADMIN'}, session=session):
                raise HTTPException(403, 'An OHC Administrator must approve or reject this request.')
            row = self.db.excess_stock_requests.find_one({'_id': ObjectId(target), 'organisation_id': org}, session=session)
            if not row:
                raise HTTPException(404, 'Excess-stock request not found')
            if row['created_by'] == p['user']['_id']:
                raise HTTPException(403, 'You cannot approve or reject your own excess-stock request.')
            if row['status'] != 'Pending':
                if row['status'] == data.decision and row['approver']['id'] == str(p['user']['_id']) and row['decision_reason'] == data.reason:
                    return public(row)
                raise HTTPException(409, 'This request has already been decided.')
            if row['version'] != data.version:
                raise HTTPException(409, 'This request changed. Refresh before reviewing it.')
            stamp = datetime.now(timezone.utc)
            if data.decision == 'Approved':
                batch = self.svc.dispensing.batch(p, str(row['batch_id']), session)
                self.eligible(batch)
                if batch['version'] != row['batch_version'] or batch['units'] != row['recorded_units']:
                    raise HTTPException(409, 'Stock changed after this count. Reject this request and submit a fresh count.')
                changed = self.db.stock_batches.update_one({'_id': batch['_id'], 'organisation_id': org, 'version': row['batch_version'], 'units': row['recorded_units']},
                    {'$inc': {'units': row['extra_units'], 'version': 1}, '$set': {'updated_at': stamp, 'updated_by': p['user']['_id']}}, session=session)
                if changed.modified_count != 1:
                    raise HTTPException(409, 'Stock changed. Refresh before approving.')
                self.svc.inventory.move(p, batch, 'EXCESS_ADJUSTMENT', row['extra_units'], clinical_today().isoformat(), row['_id'], session)
            changes = {'status': data.decision, 'approver': self.actor(p), 'decision_reason': data.reason, 'decided_at': stamp, 'updated_at': stamp, 'version': row['version']+1}
            self.db.excess_stock_requests.update_one({'_id': row['_id'], 'status': 'Pending', 'version': row['version']}, {'$set': changes}, session=session)
            self.svc.audit(session, 'excess_stock.'+data.decision.lower(), p['user']['_id'], org, row['_id'], request_id,
                           metadata={'extra_units': row['extra_units'], 'reason': data.reason, 'requester': row['requester']['id']})
            return public({**row, **changes})
        return self.svc.transact(action)
