"""Independent approval for excess counts in existing First Aid Box batches."""
from typing import Literal

from bson import ObjectId
from fastapi import HTTPException
from pydantic import AwareDatetime, Field, field_validator

from .access_control import effective_permissions
from .documents import Entity, persisted
from .excess_stock import ExcessCount
from .fab import FAB, actor, expired
from .fab_schemas import ZoneOperation


class FABExcessDecision(ZoneOperation):
    version: int = Field(strict=True, ge=1)
    decision: Literal['Approved', 'Rejected']
    reason: str = Field(min_length=10, max_length=1000)
    _reason = field_validator('reason')(ExcessCount.meaningful_reason.__func__)


class FABExcessDocument(Entity):
    organisation_id: ObjectId
    zone_id: ObjectId
    batch_id: ObjectId
    template_id: ObjectId
    visit_id: ObjectId
    number: int = Field(ge=1)
    version: int = Field(default=1, ge=1)
    status: Literal['Pending', 'Approved', 'Rejected'] = 'Pending'
    batch_version: int = Field(ge=1)
    zone: dict
    batch: dict
    recorded_units: int = Field(ge=0)
    physical_units: int = Field(ge=1)
    extra_units: int = Field(ge=1)
    reason: str
    requester: dict
    approver: dict | None = None
    decision_reason: str = ''
    decided_at: AwareDatetime | None = None


def public(row):
    return {**{name: row[name] for name in ['number', 'version', 'status', 'zone', 'batch',
            'recorded_units', 'physical_units', 'extra_units', 'reason', 'requester', 'approver', 'decision_reason']},
            'id': str(row['_id']), 'zone_id': str(row['zone_id']), 'batch_id': str(row['batch_id']),
            'requested_at': row['created_at'].isoformat(timespec='milliseconds'),
            'decided_at': row['decided_at'].isoformat(timespec='milliseconds') if row['decided_at'] else None}


class FABExcessStock:
    def __init__(self, service):
        self.svc, self.db, self.fab = service, service.db, FAB(service)

    def can_approve(self, principal, session=None):
        org_id = principal['membership']['organisation_id']
        member = self.db.memberships.find_one({'organisation_id': org_id, 'user_id': principal['user']['_id'], 'active': True}, session=session)
        org = self.db.organisations.find_one({'_id': org_id}, session=session)
        return bool(member and member['role'] == 'ADMIN' and 'fab:manage' in effective_permissions(member, org))

    def listing(self, principal, page, status):
        query = self.fab.query(principal)
        if principal["membership"].get("access_profile") == "fab_custodian":
            return {"items": [], "total": 0}
        if status != 'All':
            query['status'] = status
        rows = list(self.db.fab_excess_stock_requests.find(query).sort([('created_at', -1), ('_id', -1)]).skip((page-1)*20).limit(20))
        zones = {row['_id']: row for row in self.db.fab_zones.find({**self.fab.query(principal), '_id': {'$in': [row['zone_id'] for row in rows]}})}
        may_approve = self.can_approve(principal)
        return {'items': [{**public(row), 'zone_version': zones[row['zone_id']]['version'],
                          'own_request': row['created_by'] == principal['user']['_id'],
                          'can_decide': may_approve and row['created_by'] != principal['user']['_id']}
                         for row in rows if row['zone_id'] in zones],
                'total': self.db.fab_excess_stock_requests.count_documents(query)}

    def request(self, principal, batch, data, context, visit):
        reason = data.reason.strip()
        if len(reason) < 10:
            raise HTTPException(422, 'Explain the excess count using at least 10 characters.')
        if expired(batch):
            raise HTTPException(422, 'Expired batches cannot receive an excess-stock increase.')
        scope = {'organisation_id': context['org'], 'batch_id': batch['_id'], 'status': 'Pending'}
        if self.db.fab_excess_stock_requests.find_one(scope, session=context['session']):
            raise HTTPException(409, 'This batch already has an excess count awaiting approval. Review that request first.')
        zone = context['zone']
        row = persisted(FABExcessDocument, organisation_id=context['org'], zone_id=zone['_id'],
                        batch_id=batch['_id'], template_id=batch['template_id'], visit_id=visit['_id'],
                        number=self.svc.inventory.number('fab_excess_stock', context['org'], principal['user']['_id'], context['session']),
                        batch_version=batch['version'], zone={'id': str(zone['_id']), 'name': zone['zone_name'], 'location': zone['location']},
                        batch={name: batch[name] for name in ['number', 'item_name', 'brand', 'expiry_date', 'source_type']},
                        recorded_units=batch['quantity'], physical_units=data.new_quantity,
                        extra_units=data.new_quantity-batch['quantity'], reason=reason, requester=actor(principal), **self.fab.meta(context))
        self.db.fab_excess_stock_requests.insert_one(row, session=context['session'])
        return {'batch_id': str(batch['_id']), 'previous_quantity': batch['quantity'],
                'new_quantity': batch['quantity'], 'difference': 0, 'excess_request': public(row)}

    def decide(self, principal, zone_id, target, data, request_id):
        if not ObjectId.is_valid(target):
            raise HTTPException(404, 'First Aid Box excess request not found')

        def action(context):
            session = context['session']
            if not self.can_approve(principal, session):
                raise HTTPException(403, 'An OHC Administrator with First Aid Box access must review this request.')
            row = self.db.fab_excess_stock_requests.find_one({'_id': ObjectId(target), 'organisation_id': context['org'], 'zone_id': context['zone']['_id']}, session=session)
            if not row:
                raise HTTPException(404, 'First Aid Box excess request not found')
            if row['created_by'] == principal['user']['_id']:
                raise HTTPException(403, 'You cannot approve or reject your own excess-stock request.')
            if row['status'] != 'Pending' or row['version'] != data.version:
                raise HTTPException(409, 'This request has changed or has already been decided. Refresh requests.')
            if data.decision == 'Approved':
                zone = context['zone']
                template = self.db.fab_templates.find_one({'_id': row['template_id'], 'organisation_id': context['org'], 'zone_id': zone['_id'], 'archived_at': None}, session=session)
                if zone.get('deleted_at') or not template:
                    raise HTTPException(409, 'This box or medicine list is no longer active. Reject the request.')
                batch = self.db.fab_batches.find_one({'_id': row['batch_id'], 'organisation_id': context['org'], 'zone_id': zone['_id'], 'template_id': row['template_id']}, session=session)
                if not batch or batch['version'] != row['batch_version'] or batch['quantity'] != row['recorded_units']:
                    raise HTTPException(409, 'Stock changed after this count. Reject the request and record a fresh count.')
                if expired(batch):
                    raise HTTPException(422, 'This batch has expired. Reject the excess-stock request.')
                visit = self.db.fab_visits.find_one({'_id': row['visit_id'], 'organisation_id': context['org'], 'zone_id': zone['_id']}, session=session)
                self.fab.change_batch(principal, batch, row['physical_units'], 'FAB_ADJUSTMENT', context,
                                      f"Excess request {row['number']}: {row['reason']} | Approval: {data.reason}", visit)
            changes = {'status': data.decision, 'version': row['version']+1, 'approver': actor(principal),
                       'decision_reason': data.reason, 'decided_at': context['updated_at'],
                       'updated_at': context['updated_at'], 'updated_by': principal['user']['_id']}
            changed = self.db.fab_excess_stock_requests.update_one({'_id': row['_id'], 'status': 'Pending', 'version': row['version']}, {'$set': changes}, session=session)
            if changed.modified_count != 1:
                raise HTTPException(409, 'This request was decided elsewhere. Refresh requests.')
            return {'excess_request': public({**row, **changes})}

        return self.fab.perform(principal, zone_id, 'excess_'+data.decision.lower(), data, action,
                                request_id, subject=target, allow_deleted=True)
