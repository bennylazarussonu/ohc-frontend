"""Reasoned, independent approval of cancellation and in-transit damage/loss.

Central stock has already been deducted at issue. These decisions resolve only
the in-transit balance; they never credit usable stock or deduct central twice.
"""
from typing import Literal

from bson import ObjectId
from fastapi import HTTPException
from pydantic import Field, field_validator

from .access_control import effective_permissions
from .excess_stock import ExcessCount
from .fab import FAB, actor
from .fab_excess import FABExcessStock
from .fab_replenishment import delivery_status, pending, pending_exception, public
from .fab_schemas import ZoneOperation
from .schemas import Input


class ExceptionReason(ZoneOperation):
    version: int = Field(strict=True, ge=1)
    reason: str = Field(min_length=10, max_length=1000)
    _reason = field_validator('reason')(ExcessCount.meaningful_reason.__func__)


class TransitLine(Input):
    source_id: str = Field(pattern=r'^[a-f0-9]{24}$')
    quantity: int = Field(strict=True, ge=0, le=1_000_000)


class TransitProblem(ExceptionReason):
    kind: Literal['Damaged', 'Lost']
    batches: list[TransitLine] = Field(min_length=1, max_length=1000)


class ExceptionDecision(ExceptionReason):
    exception_id: str = Field(pattern=r'^[a-f0-9]{24}$')
    decision: Literal['Approved', 'Rejected']


class FABReplenishmentExceptions:
    def __init__(self, service):
        self.svc, self.db, self.fab = service, service.db, FAB(service)

    def queue(self, principal):
        if not FABExcessStock(self.svc).can_approve(principal):
            return {'items': [], 'total': 0, 'can_review': False}
        query = {**self.fab.query(principal), 'exceptions.status': 'Pending'}
        rows = list(self.db.fab_replenishments.find(query).sort('updated_at', 1).limit(100))
        return {'items': [{'id': str(row['_id']), 'zone_id': str(row['zone_id']), 'zone': row['zone'],
                           'kind': pending_exception(row)['kind'], 'reason': pending_exception(row)['reason'],
                           'requester': pending_exception(row)['requester'],
                           'own_request': pending_exception(row)['requester']['id'] == str(principal['user']['_id'])}
                          for row in rows], 'total': self.db.fab_replenishments.count_documents(query), 'can_review': True}

    @staticmethod
    def may_report(principal, zone):
        return zone.get('custodian_id') == principal['user']['_id'] or (
            principal['membership'].get('access_profile') != 'fab_custodian'
            and 'fab:manage' in effective_permissions(principal['membership'], principal['organisation'])
        )

    def current(self, context, target, version):
        if not ObjectId.is_valid(target):
            raise HTTPException(404, 'Replenishment request not found.')
        row = self.db.fab_replenishments.find_one({
            '_id': ObjectId(target), 'organisation_id': context['org'], 'zone_id': context['zone']['_id']
        }, session=context['session'])
        if not row:
            raise HTTPException(404, 'Replenishment request not found.')
        if row['version'] != version:
            raise HTTPException(409, 'This request changed. Refresh the box before continuing.')
        return row

    def save(self, row, context):
        row.update(version=row['version'] + 1, updated_at=context['updated_at'], updated_by=context['updated_by'])
        self.db.fab_replenishments.replace_one({
            '_id': row['_id'], 'organisation_id': context['org'], 'zone_id': context['zone']['_id']
        }, row, session=context['session'])
        return {'request': public(row)}

    def request(self, principal, zone_id, target, data, request_id, *, cancellation=False):
        def action(context):
            if not self.may_report(principal, context['zone']):
                raise HTTPException(403, 'Only the assigned custodian or authorised OHC staff can report this problem.')
            row = self.current(context, target, data.version)
            if pending_exception(row):
                raise HTTPException(409, 'This request already has a problem awaiting Administrator review.')
            kind = 'Cancellation' if cancellation else data.kind
            lines = []
            if cancellation:
                if row['status'] != 'Approved' or row.get('allocations') or any(line['issued'] for line in row['items']):
                    raise HTTPException(409, 'Cancellation is available only before supplies are issued.')
            else:
                if row['status'] not in ['Issued', 'Partially received']:
                    raise HTTPException(409, 'Report only supplies that are still in transit.')
                choices = {line.source_id: line.quantity for line in data.batches}
                if len(choices) != len(data.batches):
                    raise HTTPException(422, 'Enter each issued batch once.')
                allocations = {str(entry['source']['_id']): entry for entry in row['allocations']}
                if set(choices) - allocations.keys():
                    raise HTTPException(422, 'Choose batches from this shipment.')
                for source_id, quantity in choices.items():
                    if not quantity:
                        continue
                    allocation = allocations[source_id]
                    if quantity > pending(allocation, 'quantity'):
                        raise HTTPException(422, 'Affected quantity exceeds the batch quantity still in transit.')
                    source = allocation['source']
                    lines.append({
                        'source_id': source_id, 'template_id': allocation['template_id'], 'quantity': quantity,
                        'name': source['item_name'], 'brand': source['brand'],
                        'number': source['number'], 'expiry_date': source['expiry_date'],
                    })
                if not lines:
                    raise HTTPException(422, 'Enter at least one affected quantity.')
            row.setdefault('exceptions', []).append({
                'id': str(ObjectId()), 'kind': kind, 'status': 'Pending', 'reason': data.reason,
                'requester': actor(principal), 'requested_at': context['updated_at'].isoformat(), 'batches': lines,
            })
            return self.save(row, context)

        return self.fab.perform(principal, zone_id, 'replenishment_exception_requested', data, action,
                                request_id, subject=target)

    def decide(self, principal, zone_id, target, data, request_id):
        def action(context):
            if not FABExcessStock(self.svc).can_approve(principal, context['session']):
                raise HTTPException(403, 'An OHC Administrator with First Aid Box access must review this request.')
            row = self.current(context, target, data.version)
            report = pending_exception(row)
            if not report or report['id'] != data.exception_id:
                raise HTTPException(409, 'This problem has already been reviewed or changed. Refresh the box.')
            if report['requester']['id'] == str(principal['user']['_id']):
                raise HTTPException(403, 'A different OHC Administrator must review your request.')
            if data.decision == 'Approved':
                if report['kind'] == 'Cancellation':
                    if row['status'] != 'Approved' or row.get('allocations') or any(line['issued'] for line in row['items']):
                        raise HTTPException(409, 'Supplies have already been issued. Cancellation cannot change stock.')
                    row['status'] = 'Cancelled'
                else:
                    if row['status'] not in ['Issued', 'Partially received']:
                        raise HTTPException(409, 'This shipment is no longer awaiting receipt.')
                    field = 'damaged' if report['kind'] == 'Damaged' else 'lost'
                    for line in report['batches']:
                        allocation = next((entry for entry in row['allocations']
                                           if str(entry['source']['_id']) == line['source_id']
                                           and entry['template_id'] == line['template_id']), None)
                        if not allocation or line['quantity'] > pending(allocation, 'quantity'):
                            raise HTTPException(409, 'Batch balances changed. Reject the problem and record a fresh report.')
                        item = next(entry for entry in row['items'] if entry['template_id'] == line['template_id'])
                        if line['quantity'] > pending(item):
                            raise HTTPException(409, 'Item balances changed. Refresh the box.')
                        allocation[field] = allocation.get(field, 0) + line['quantity']
                        item[field] = item.get(field, 0) + line['quantity']
                    row['status'] = delivery_status(row)
            report.update(status=data.decision, decision_reason=data.reason, approver=actor(principal),
                          decided_at=context['updated_at'].isoformat())
            return self.save(row, context)

        return self.fab.perform(principal, zone_id, 'replenishment_exception_decided', data, action,
                                request_id, subject=target)
