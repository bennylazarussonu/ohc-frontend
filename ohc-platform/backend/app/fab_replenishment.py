"""Box-specific replenishment with explicit in-transit stock and receipt."""
from typing import Literal
from bson import ObjectId
from fastapi import HTTPException
from pydantic import Field
from .documents import Entity, persisted
from .access_control import effective_permissions
from .fab import FAB, actor, fefo
from .fab_schemas import ZoneOperation
from .schemas import Input
from .medicine_schemas import medicine_key
from .worker_schemas import clinical_today


class RequestLine(Input):
    template_id: str = Field(pattern=r'^[a-f0-9]{24}$')
    quantity: int = Field(strict=True, ge=0, le=1000000)


class ReplenishmentInput(ZoneOperation):
    items: list[RequestLine] = Field(min_length=1, max_length=1000)
    note: str = Field(default='', max_length=1000)


class ReplenishmentAction(ReplenishmentInput):
    version: int = Field(strict=True, ge=1)


class ReplenishmentDocument(Entity):
    organisation_id: ObjectId
    zone_id: ObjectId
    version: int = 1
    status: Literal['Requested', 'Approved', 'Issued', 'Partially received', 'Completed', 'Rejected', 'Cancelled', 'Closed with exceptions'] = 'Requested'
    zone: dict
    requester: dict
    items: list[dict]
    allocations: list[dict] = Field(default_factory=list)
    receipts: list[dict] = Field(default_factory=list)
    exceptions: list[dict] = Field(default_factory=list)
    note: str = ''
    reviewer: dict | None = None
    issuer: dict | None = None
    recipient: dict | None = None


def pending(line, quantity_key='issued'):
    return line[quantity_key] - line['received'] - line.get('damaged', 0) - line.get('lost', 0)


def pending_exception(row):
    return next((entry for entry in row.get('exceptions', []) if entry['status'] == 'Pending'), None)


def delivery_status(row):
    if any(pending(line) for line in row['items']):
        return 'Partially received' if any(line['received'] for line in row['items']) else 'Issued'
    return 'Closed with exceptions' if any(line.get('damaged', 0) + line.get('lost', 0) for line in row['items']) else 'Completed'


def public(row):
    return {**{k: row.get(k) for k in ['version','status','zone','requester','items','note','reviewer','issuer','recipient','receipts']},
            'id': str(row['_id']), 'created_at': row['created_at'].isoformat(),
            'items': [{**line, 'damaged':line.get('damaged',0), 'lost':line.get('lost',0), 'pending':pending(line)} for line in row['items']],
            'exceptions':row.get('exceptions', []),
            'batches': [{'template_id':a['template_id'],'source_id':str(a['source']['_id']),'name':a['source']['item_name'],'brand':a['source']['brand'],
                         'number':a['source']['number'],'expiry_date':a['source']['expiry_date'],
                         'quantity':a['quantity'],'received':a['received'],'damaged':a.get('damaged',0),'lost':a.get('lost',0),
                         'pending':pending(a,'quantity')} for a in row.get('allocations',[])]}


class FABReplenishment:
    def __init__(self, svc):
        self.svc, self.db, self.fab = svc, svc.db, FAB(svc)

    @staticmethod
    def holder(p, zone):
        if zone.get('custodian_id') != p['user']['_id']:
            raise HTTPException(403, 'Only the currently assigned custodian can request or confirm receipt.')

    def listing(self, p, target):
        zone = self.fab.zone(p, target)
        rows = self.db.fab_replenishments.find({**self.fab.query(p), 'zone_id':zone['_id']}).sort('created_at',-1).limit(100)
        rights=effective_permissions(p['membership'],p['organisation'])
        holder=zone.get('custodian_id')==p['user']['_id']
        manage='fab:manage' in rights and p['membership'].get('access_profile')!='fab_custodian'
        from .fab_excess import FABExcessStock
        can_decide=FABExcessStock(self.svc).can_approve(p)
        return {'items':[{**public(row), 'can_decide_exception':can_decide and bool(pending_exception(row)) and pending_exception(row)['requester']['id']!=str(p['user']['_id'])} for row in rows],
                'can_request':holder, 'can_receive':holder, 'can_report':holder or manage,
                'can_review':manage and p['membership']['role'] in ['ADMIN','DOCTOR'], 'can_issue':manage}

    @staticmethod
    def quantities(data):
        result = {line.template_id:line.quantity for line in data.items}
        if len(result) != len(data.items):
            raise HTTPException(422,'Enter each item once.')
        return result

    def create(self, p, target, data, request_id):
        def action(c):
            self.holder(p,c['zone'])
            scope = {'organisation_id':c['org'],'zone_id':c['zone']['_id']}
            if self.db.fab_replenishments.find_one({**scope,'status':{'$in':['Requested','Approved','Issued','Partially received']}},session=c['session']):
                raise HTTPException(409,'This box already has an open replenishment request.')
            items=[]
            for key, quantity in self.quantities(data).items():
                if not quantity: continue
                template=self.fab.get_template(p,key,c)
                items.append({'template_id':key,'name':template['medicine_name'],'requested':quantity,'approved':0,'issued':0,'received':0})
            if not items: raise HTTPException(422,'Request at least one item.')
            row=persisted(ReplenishmentDocument,organisation_id=c['org'],zone_id=c['zone']['_id'],
                zone={'name':c['zone']['zone_name'],'location':c['zone']['location']},requester=actor(p),items=items,note=data.note,**self.fab.meta(c))
            self.db.fab_replenishments.insert_one(row,session=c['session'])
            return {'request':public(row)}
        return self.fab.perform(p,target,'replenishment_requested',data,action,request_id)

    def change(self,p,target,identifier,operation,data,request_id):
        if not ObjectId.is_valid(identifier): raise HTTPException(404,'Request not found.')
        def action(c):
            row=self.db.fab_replenishments.find_one({'_id':ObjectId(identifier),'organisation_id':c['org'],'zone_id':c['zone']['_id']},session=c['session'])
            if not row: raise HTTPException(404,'Request not found.')
            if row['version']!=data.version: raise HTTPException(409,'This request changed. Refresh before continuing.')
            if pending_exception(row): raise HTTPException(409,'An Administrator must review the pending cancellation or supply problem first.')
            quantities=self.quantities(data)
            keys={line['template_id'] for line in row['items']}
            if set(quantities)-keys: raise HTTPException(422,'Choose items from this request.')
            if operation in ['approve','reject']:
                if p['membership']['role'] not in ['ADMIN','DOCTOR']: raise HTTPException(403,'Doctor or Administrator review required.')
                if row['status']!='Requested': raise HTTPException(409,'This request has already been reviewed.')
                if operation=='reject':
                    if not data.note.strip(): raise HTTPException(422,'Enter a rejection reason.')
                    row['status']='Rejected'
                else:
                    for line in row['items']:
                        quantity=quantities.get(line['template_id'],0)
                        if quantity>line['requested']: raise HTTPException(422,'Approved quantity cannot exceed the request.')
                        line['approved']=quantity
                    if not any(x['approved'] for x in row['items']): raise HTTPException(422,'Approve at least one item.')
                    row['status']='Approved'
                row['reviewer']={**actor(p),'note':data.note,'at':c['updated_at'].isoformat()}
            elif operation=='issue':
                if row['status']!='Approved': raise HTTPException(409,'Only approved requests can be issued.')
                for line in row['items']:
                    template=self.fab.get_template(p,line['template_id'],c)
                    batches=list(self.db.stock_batches.find({**self.fab.query(p),'medicine_id':template['medicine_id'],'units':{'$gt':0},'is_expired':False,
                        '$or':[{'expiry_date':None},{'expiry_date':{'$gte':clinical_today().isoformat()}}]},session=c['session']).limit(1001))
                    if len(batches)>1000: raise HTTPException(422,'Too many central batches. Contact OHC stock staff.')
                    batches=sorted([b for b in batches if medicine_key(b['item_name'])==template['identity_key']],key=fefo)
                    remaining=line['approved']
                    if sum(b['units'] for b in batches)<remaining: raise HTTPException(409,'Insufficient central stock for '+line['name']+'. No issue was saved.')
                    for batch in batches:
                        take=min(remaining,batch['units'])
                        if not take: continue
                        changed=self.db.stock_batches.update_one({'_id':batch['_id'],'organisation_id':c['org'],'version':batch['version'],'units':{'$gte':take}},
                            {'$inc':{'units':-take,'version':1},'$set':{'updated_at':c['updated_at'],'updated_by':c['created_by']}},session=c['session'])
                        if changed.modified_count!=1: raise HTTPException(409,'Central stock changed. Refresh and retry.')
                        self.svc.inventory.move(p,batch,'FAB_ALLOCATION',-take,clinical_today().isoformat(),c['operation_id'],c['session'])
                        row['allocations'].append({'template_id':line['template_id'],'quantity':take,'received':0,'source':{k:batch[k] for k in ['_id','number','item_name','brand','expiry_date','per_unit_cost']}})
                        remaining-=take
                        if not remaining: break
                    line['issued']=line['approved']
                row['status']='Issued';row['issuer']={**actor(p),'at':c['updated_at'].isoformat(),'note':data.note}
            elif operation=='confirm-receipt':
                self.holder(p,c['zone'])
                if row['status'] not in ['Issued','Partially received']: raise HTTPException(409,'This request is not awaiting receipt.')
                if not any(quantities.values()): raise HTTPException(422,'Enter at least one received quantity.')
                for line in row['items']:
                    remaining=quantities.get(line['template_id'],0)
                    if remaining>pending(line): raise HTTPException(422,'Received quantity exceeds the pending balance.')
                    template=self.fab.get_template(p,line['template_id'],c)
                    line['received']+=remaining
                    for allocation in row['allocations']:
                        if allocation['template_id']!=line['template_id']: continue
                        take=min(remaining,pending(allocation,'quantity'))
                        if not take: continue
                        batch=allocation['source']
                        if batch.get('expiry_date') and batch['expiry_date']<clinical_today().isoformat(): raise HTTPException(409,'An issued batch has expired. Contact OHC before accepting it.')
                        self.fab.new_batch(p,template,take,batch['brand'],batch['expiry_date'],batch['per_unit_cost'],batch,c)
                        allocation['received']+=take;remaining-=take
                    if remaining: raise HTTPException(409,'Issued batch balances need review before receipt.')
                row['status']=delivery_status(row)
                row['recipient']={**actor(p),'at':c['updated_at'].isoformat()}
                row.setdefault('receipts',[]).append({'recipient':row['recipient'],'quantities':quantities,'note':data.note})
            else: raise HTTPException(422,'Unknown replenishment action.')
            row.update(version=row['version']+1,updated_at=c['updated_at'],updated_by=c['created_by'])
            self.db.fab_replenishments.replace_one({'_id':row['_id'],'organisation_id':c['org']},row,session=c['session'])
            return {'request':public(row)}
        return self.fab.perform(p,target,'replenishment_received' if operation=='confirm-receipt' else 'replenishment_'+operation,data,action,request_id,subject=identifier)
