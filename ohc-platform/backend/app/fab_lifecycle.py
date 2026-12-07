"""Reversible company-scoped box retirement; never moves or removes stock."""
from typing import Literal
from fastapi import HTTPException
from pydantic import Field
from .fab import FAB, public_zone
from .fab_schemas import ZoneOperation

class BoxLifecycle(ZoneOperation):
    action: Literal['archive', 'restore']
    reason: str = Field(min_length=5, max_length=1000)

class FABLifecycle:
    def __init__(self, svc):
        self.svc, self.db, self.fab = svc, svc.db, FAB(svc)

    def change(self, p, target, data, request_id):
        if p['membership']['role'] not in ['ADMIN', 'DOCTOR'] or p['membership'].get('access_profile') == 'fab_custodian':
            raise HTTPException(403, 'An OHC Doctor or Administrator archives or restores boxes.')
        reason = data.reason.strip()
        if len(reason) < 5:
            raise HTTPException(422, 'Enter a brief reason for the box status change.')
        def action(c):
            zone, session = c['zone'], c['session']
            archived = bool(zone.get('archived_at'))
            if archived == (data.action == 'archive'):
                raise HTTPException(409, 'This box is already '+('archived.' if archived else 'active.'))
            scope = {'organisation_id': c['org'], 'zone_id': zone['_id']}
            if data.action == 'archive':
                if self.db.fab_visits.find_one({**scope, 'status': 'OPEN'}, session=session):
                    raise HTTPException(409, 'Finish the open stock check before archiving this box.')
                if self.db.fab_replenishments.find_one({**scope, '$or': [{'status': {'$nin': ['Completed', 'Closed with exceptions', 'Cancelled', 'Rejected']}}, {'exceptions': {'$elemMatch': {'status': 'Pending'}}}]}, session=session):
                    raise HTTPException(409, 'Complete or cancel outstanding supply requests before archiving this box.')
                if self.db.fab_excess_stock_requests.find_one({**scope, 'status': 'Pending'}, session=session):
                    raise HTTPException(409, 'Resolve pending excess-stock approval before archiving this box.')
                if self.db.fab_inspections.find_one({**scope, 'status': 'Pending'}, session=session):
                    raise HTTPException(409, 'Review or return the pending inspection before archiving this box.')
            values = {'archived_at': c['updated_at'] if data.action == 'archive' else None,
                      'archived_by': p['user']['_id'] if data.action == 'archive' else None,
                      'archive_reason': reason if data.action == 'archive' else ''}
            self.db.fab_zones.update_one({'_id': zone['_id'], 'organisation_id': c['org']}, {'$set': values}, session=session)
            return {'zone': public_zone({**zone, **values, 'version':zone['version']+1}), 'reason':reason,
                    'action':data.action, 'stock_changed':False}
        return self.fab.perform(p, target, 'box_archived' if data.action == 'archive' else 'box_restored', data, action, request_id)

    def history(self, p, target):
        zone = self.fab.zone(p, target)
        rows = self.db.fab_operations.find({'organisation_id':p['membership']['organisation_id'],
            'zone_id':zone['_id'], 'kind':{'$in':['box_archived','box_restored']}}).sort([('created_at',-1),('_id',-1)]).limit(100)
        return {'items':[{'id':str(row['_id']), 'action':row['kind'], 'reason':row['result']['reason'],
            'by':row['handler'], 'at':row['created_at'].isoformat(timespec='milliseconds')} for row in rows]}
