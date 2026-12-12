"""Company-owned inspection records; reporting never changes inventory balances."""
import hashlib
from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone
from typing import Literal

from bson import ObjectId
from fastapi import HTTPException
from pydantic import Field, model_validator

from .access_control import effective_permissions
from .fab import FAB, actor, expired, public_zone
from .fab_schemas import Operation, ZoneOperation
from .schemas import Input
from .worker_schemas import clinical_today


class InspectionPolicy(Operation):
    version: int = Field(strict=True, ge=0)
    interval_days: int = Field(strict=True, ge=1, le=365)
    due_soon_days: int = Field(default=7, strict=True, ge=0, le=365)
    expiry_warning_days: int = Field(default=30, strict=True, ge=0, le=365)

    @model_validator(mode='after')
    def warning(self):
        if self.due_soon_days > self.interval_days:
            raise ValueError('The inspection reminder cannot exceed the inspection interval.')
        return self


class InspectionLine(Input):
    template_id: str = Field(pattern=r'^[a-f0-9]{24}$')
    counted_quantity: int = Field(strict=True, ge=0, le=1_000_000_000)
    expiry_status: Literal['Checked', 'Expired', 'Unreadable', 'Not applicable']


class InspectionSubmit(ZoneOperation):
    items: list[InspectionLine] = Field(min_length=1, max_length=1000)
    condition: Literal['Good', 'Damaged', 'Missing items', 'Needs attention']
    note: str = Field(default='', max_length=2000)
    confirmed: bool

    @model_validator(mode='after')
    def complete(self):
        if not self.confirmed:
            raise ValueError('Confirm that you checked stock, expiry labels and box condition.')
        if len({row.template_id for row in self.items}) != len(self.items):
            raise ValueError('Enter each box item once.')
        return self


class InspectionDecision(Operation):
    version: int = Field(strict=True, ge=1)
    decision: Literal['Verified', 'Returned']
    note: str = Field(default='', max_length=2000)
    confirmed: bool


def stamp(value):
    return value.isoformat(timespec='milliseconds') if isinstance(value, datetime) else value


def public_inspection(row):
    return {'id': str(row['_id']), **{key: row.get(key) for key in
        ['version', 'status', 'zone', 'zone_version', 'custodian', 'items', 'condition', 'note',
         'issues', 'reviewer', 'review_note']},
        'submitted_at': stamp(row['created_at']), 'verified_at': stamp(row.get('verified_at'))}


class FABInspections:
    def __init__(self, svc):
        self.svc, self.db, self.fab = svc, svc.db, FAB(svc)

    @staticmethod
    def can_verify(p):
        return (p['membership']['role'] in ['ADMIN', 'DOCTOR']
                and p['membership'].get('access_profile') != 'fab_custodian'
                and 'fab:manage' in effective_permissions(p['membership'], p['organisation']))

    def policy(self, p, session=None):
        row = self.db.fab_inspection_policies.find_one({'_id': p['membership']['organisation_id']}, session=session)
        return {'configured': bool(row), 'version': row['version'] if row else 0,
                'interval_days': row['interval_days'] if row else None,
                'due_soon_days': row['due_soon_days'] if row else 7,
                'expiry_warning_days': row['expiry_warning_days'] if row else 30,
                'can_edit': p['membership']['role'] == 'ADMIN'}

    def save_policy(self, p, data, request_id):
        if p['membership']['role'] != 'ADMIN':
            raise HTTPException(403, 'An Organisation Administrator sets the inspection schedule.')
        fingerprint = hashlib.sha256(data.model_dump_json().encode()).hexdigest()
        def action(session):
            org = self.svc.organisation_lock(p, session, ['ADMIN'])
            old = self.db.fab_inspection_policies.find_one({'_id': org}, session=session)
            if old and old.get('request_key') == str(data.request_key):
                if old.get('fingerprint') != fingerprint or old.get('updated_by') != p['user']['_id']:
                    raise HTTPException(409, 'This save already used different schedule details.')
                return self.policy(p, session)
            if (old['version'] if old else 0) != data.version:
                raise HTTPException(409, 'The schedule changed. Reload it before saving.')
            row = {'_id': org, 'version': data.version+1, 'interval_days': data.interval_days,
                   'due_soon_days': data.due_soon_days, 'expiry_warning_days': data.expiry_warning_days,
                   'request_key': str(data.request_key), 'fingerprint': fingerprint,
                   'updated_by': p['user']['_id'], 'updated_at': datetime.now(timezone.utc)}
            self.db.fab_inspection_policies.replace_one({'_id': org}, row, upsert=True, session=session)
            self.svc.audit(session, 'fab.inspection_schedule_updated', p['user']['_id'], org, org,
                           request_id, metadata={'interval_days': data.interval_days, 'version': row['version']})
            return self.policy(p, session)
        return self.svc.transact(action)

    def listing(self, p, target):
        zone = self.fab.zone(p, target)
        rows = list(self.db.fab_inspections.find({**self.fab.query(p), 'zone_id': zone['_id']})
                    .sort([('created_at', -1), ('_id', -1)]).limit(50))
        return {'items': [{**public_inspection(row),
                    'can_review': not zone.get('archived_at') and self.can_verify(p) and row['custodian_id'] != p['user']['_id'],
                    'needs_recheck': zone['version'] != row['zone_version'] or zone.get('custodian_id') != row['custodian_id']}
                    for row in rows], 'policy': self.policy(p),
                'can_submit': not zone.get('archived_at') and zone.get('custodian_id') == p['user']['_id'],
                'can_verify': self.can_verify(p), 'current_zone_version': zone['version']}

    def submit(self, p, target, data, request_id):
        identifier = ObjectId(hashlib.sha256((str(p['membership']['organisation_id']) + ':' +
            str(p['user']['_id']) + ':' + str(data.request_key)).encode()).digest()[:12])
        fingerprint = hashlib.sha256((target + ':' + data.model_dump_json()).encode()).hexdigest()
        def action(session):
            org = self.svc.organisation_lock(p, session, ['ADMIN', 'DOCTOR', 'EMPLOYEE'])
            previous = self.db.fab_inspections.find_one({'_id': identifier, 'organisation_id': org}, session=session)
            if previous:
                if previous['fingerprint'] != fingerprint:
                    raise HTTPException(409, 'This inspection already saved different details.')
                return {'inspection': public_inspection(previous)}
            zone = self.fab.zone(p, target, session)
            self.fab.require_active(zone)
            if zone.get('custodian_id') != p['user']['_id']:
                raise HTTPException(403, 'Only the currently assigned custodian can submit this inspection.')
            if zone['version'] != data.zone_version:
                raise HTTPException(409, 'The box or stock changed. Reload and check the current contents.')
            scope = {'organisation_id': org, 'zone_id': zone['_id']}
            if self.db.fab_inspections.find_one({**scope, 'status': 'Pending'}, session=session):
                raise HTTPException(409, 'This box already has an inspection awaiting OHC verification.')
            templates = list(self.db.fab_templates.find({**scope, 'archived_at': None}, session=session))
            if {str(t['_id']) for t in templates} != {line.template_id for line in data.items}:
                raise HTTPException(409, 'Check every current box item. Reload if its item list changed.')
            batches = list(self.db.fab_batches.find(scope, session=session))
            by_template = defaultdict(list)
            for batch in batches:
                by_template[str(batch['template_id'])].append(batch)
            by_id = {str(t['_id']): t for t in templates}
            items, issues = [], int(data.condition != 'Good')
            for line in data.items:
                template = by_id[line.template_id]
                stock = by_template[line.template_id]
                recorded_count = sum(b['quantity'] for b in stock)
                known_expired = sum(b['quantity'] for b in stock if expired(b))
                difference = line.counted_quantity - recorded_count
                issue = bool(difference or known_expired or line.expiry_status in ['Expired', 'Unreadable'])
                issues += int(issue)
                items.append({'template_id': line.template_id, 'name': template['medicine_name'],
                    'recorded_quantity': recorded_count, 'counted_quantity': line.counted_quantity,
                    'difference': difference, 'target_quantity': template['required_quantity'],
                    'shortfall': max(0, template['required_quantity']-line.counted_quantity),
                    'expiry_status': line.expiry_status, 'recorded_expired_quantity': known_expired,
                    'issue': issue})
            if issues and len(data.note.strip()) < 5:
                raise HTTPException(422, 'Explain the stock difference, expiry issue or box damage for OHC review.')
            now = datetime.now(timezone.utc)
            row = {'_id': identifier, **scope, 'version': 1, 'status': 'Pending', 'zone': public_zone(zone),
                   'zone_version': zone['version'], 'custodian_id': p['user']['_id'], 'custodian': actor(p),
                   'items': items, 'condition': data.condition, 'note': data.note.strip(), 'issues': issues,
                   'created_at': now, 'verified_at': None, 'fingerprint': fingerprint,
                   'reviewer': None, 'review_note': ''}
            self.db.fab_inspections.insert_one(row, session=session)
            self.svc.audit(session, 'fab.inspection_submitted', p['user']['_id'], org, zone['_id'], request_id,
                           metadata={'inspection_id': str(identifier), 'issues': issues})
            return {'inspection': public_inspection(row)}
        return self.svc.transact(action)

    def decide(self, p, target, identifier, data, request_id):
        if not self.can_verify(p):
            raise HTTPException(403, 'An OHC Doctor or Administrator must verify the inspection.')
        if not ObjectId.is_valid(identifier):
            raise HTTPException(404, 'Inspection not found.')
        if not data.confirmed:
            raise HTTPException(422, 'Confirm that you reviewed the stock, expiry and condition checks.')
        if data.decision == 'Returned' and len(data.note.strip()) < 5:
            raise HTTPException(422, 'Give the custodian a reason for returning this inspection.')
        fingerprint = hashlib.sha256(data.model_dump_json().encode()).hexdigest()
        def action(session):
            org = self.svc.organisation_lock(p, session, ['ADMIN', 'DOCTOR'])
            zone = self.fab.zone(p, target, session)
            self.fab.require_active(zone)
            row = self.db.fab_inspections.find_one({'_id': ObjectId(identifier), 'organisation_id': org,
                                                   'zone_id': zone['_id']}, session=session)
            if not row:
                raise HTTPException(404, 'Inspection not found.')
            if row['custodian_id'] == p['user']['_id']:
                raise HTTPException(403, 'A different OHC reviewer must verify your inspection.')
            if row.get('decision_key') == str(data.request_key):
                if row.get('decision_fingerprint') != fingerprint or row.get('reviewer', {}).get('id') != str(p['user']['_id']):
                    raise HTTPException(409, 'This decision already saved different details.')
                return {'inspection': public_inspection(row)}
            if row['version'] != data.version or row['status'] != 'Pending':
                raise HTTPException(409, 'This inspection was already reviewed. Reload its current status.')
            if data.decision == 'Verified' and (zone['version'] != row['zone_version'] or
                    zone.get('custodian_id') != row['custodian_id']):
                raise HTTPException(409, 'Stock or custody changed after this check. Return it for a fresh inspection.')
            values = {'status': data.decision, 'version': row['version']+1,
                      'verified_at': datetime.now(timezone.utc) if data.decision == 'Verified' else None,
                      'reviewer': actor(p), 'review_note': data.note.strip(),
                      'decision_key': str(data.request_key), 'decision_fingerprint': fingerprint}
            self.db.fab_inspections.update_one({'_id': row['_id'], 'organisation_id': org, 'version': row['version']},
                                               {'$set': values}, session=session)
            self.svc.audit(session, 'fab.inspection_'+data.decision.lower(), p['user']['_id'], org,
                           zone['_id'], request_id, metadata={'inspection_id': identifier, 'issues': row['issues']})
            return {'inspection': public_inspection({**row, **values})}
        return self.svc.transact(action)

    def directory(self, p, page=1, page_size=40, search='', attention='all', location='', holder='', sort='attention', status='active'):
        query = {**self.fab.query(p), 'deleted_at': None, 'destination_type': {'$in': [None, 'first_aid_box']}}
        assigned = p['membership'].get('access_profile') == 'fab_custodian'
        if assigned:
            query['custodian_id'] = p['user']['_id']
        zones = list(self.db.fab_zones.find(query))
        identifiers = [row['_id'] for row in zones]
        scope = {**self.fab.query(p), 'zone_id': {'$in': identifiers}}
        policy = self.policy(p)
        today = clinical_today()
        warning = (today+timedelta(days=policy['expiry_warning_days'])).isoformat()
        quantities = defaultdict(dict)
        for row in self.db.fab_batches.aggregate([
            {'$match': scope}, {'$group': {'_id': {'zone': '$zone_id', 'template': '$template_id'},
                'available': {'$sum': {'$cond': [{'$or': [{'$eq': ['$is_expired', True]},
                    {'$and': [{'$ne': ['$expiry_date', None]}, {'$lt': ['$expiry_date', today.isoformat()]}]}]}, 0, '$quantity']}},
                'expired': {'$sum': {'$cond': [{'$or': [{'$eq': ['$is_expired', True]},
                    {'$and': [{'$ne': ['$expiry_date', None]}, {'$lt': ['$expiry_date', today.isoformat()]}]}]}, '$quantity', 0]}},
                'expiring': {'$sum': {'$cond': [{'$and': [{'$gt': ['$quantity', 0]}, {'$ne': ['$expiry_date', None]},
                    {'$gte': ['$expiry_date', today.isoformat()]}, {'$lte': ['$expiry_date', warning]}, {'$ne': ['$is_expired', True]}]}, 1, 0]}},
                'last_stocked': {'$max': '$created_at'}}}
        ]):
            quantities[row['_id']['zone']][row['_id']['template']] = row
        templates = defaultdict(list)
        for row in self.db.fab_templates.find({**scope, 'archived_at': None}, {'required_quantity': 1, 'zone_id': 1}):
            templates[row['zone_id']].append(row)
        checks = {}
        for row in self.db.fab_inspections.aggregate([
            {'$match': scope}, {'$project': {'zone_id': 1, 'status': 1, 'created_at': 1, 'verified_at': 1, 'issues': 1}},
            {'$sort': {'created_at': -1, '_id': -1}}, {'$group': {'_id': '$zone_id', 'latest': {'$first': '$$ROOT'},
                'last_verified': {'$max': {'$cond': [{'$eq': ['$status', 'Verified']}, '$verified_at', None]}},
                'last_inspected': {'$max': {'$cond': [{'$eq': ['$status', 'Verified']}, '$created_at', None]}}}}
        ]):
            checks[row['_id']] = row
        last_counts = {row['_id']: row['at'] for row in self.db.fab_visits.aggregate([
            {'$match': {**scope, 'status': 'CLOSED'}}, {'$group': {'_id': '$zone_id', 'at': {'$max': '$closed_at'}}}])}
        locations = sorted({row.get('location', '') for row in zones if row.get('location')})
        holders = sorted({row.get('holder_name') or (row.get('custodian') or {}).get('name', '') for row in zones} - {''})
        results, counts, status_counts = [], Counter(), Counter()
        term = search.strip().casefold()
        for zone in zones:
            shown = public_zone(zone)
            if term and not any(term in str(value or '').casefold() for value in
                [shown['box_code'], zone['zone_name'], zone.get('location'), zone.get('holder_name'),
                 zone.get('holder_phone'), zone.get('asset_reference'), (zone.get('custodian') or {}).get('name')]):
                continue
            if location and zone.get('location') != location:
                continue
            if holder and (zone.get('holder_name') or (zone.get('custodian') or {}).get('name', '')) != holder:
                continue
            box_status = 'archived' if zone.get('archived_at') else 'active'
            status_counts.update([box_status, 'all'])
            if status != 'all' and box_status != status:
                continue
            stock = quantities.get(zone['_id'], {})
            low = sum(stock.get(t['_id'], {}).get('available', 0) < t['required_quantity'] for t in templates[zone['_id']])
            expired_count = sum(row['expired'] > 0 for row in stock.values())
            expiring = sum(row['expiring'] for row in stock.values())
            check = checks.get(zone['_id'], {})
            last = check.get('last_inspected')
            latest = check.get('latest') or {}
            checked_on = (last.replace(tzinfo=timezone.utc) if last and last.tzinfo is None else last)
            due = checked_on.astimezone(timezone(timedelta(hours=5, minutes=30))).date()+timedelta(days=policy['interval_days']) if last and policy['configured'] else None
            overdue = bool(due and due < today)
            due_soon = bool(due and today <= due <= today+timedelta(days=policy['due_soon_days']))
            flags = {'all': True, 'due': overdue or due_soon or (not last and policy['configured']) or latest.get('status') == 'Returned',
                     'pending': latest.get('status') == 'Pending', 'not_inspected': not last,
                     'low_stock': bool(low), 'expiring': bool(expiring), 'expired': bool(expired_count),
                     'unassigned': not zone.get('custodian_id')}
            counts.update(key for key, value in flags.items() if value)
            if attention != 'all' and not flags.get(attention):
                continue
            last_stocked = max((row['last_stocked'] for row in stock.values() if row.get('last_stocked')), default=None)
            results.append({**shown, 'low_items': low, 'expired_items': expired_count, 'expiring_batches': expiring,
                'item_count': len(templates[zone['_id']]), 'last_stocked_at': stamp(last_stocked),
                'last_stock_check_at': stamp(last_counts.get(zone['_id'])), 'last_inspected_at': stamp(last),
                'last_verified_at': stamp(check.get('last_verified')),
                'next_inspection_due': due.isoformat() if due else None,
                'inspection_status': 'Pending verification' if flags['pending'] else 'Recheck requested' if latest.get('status') == 'Returned' else 'Overdue' if overdue else
                    'Due soon' if due_soon else 'Not inspected' if not last else 'Verified',
                'inspection_issues': latest.get('issues', 0), 'inspection_id': str(latest['_id']) if latest else None,
                'unassigned': flags['unassigned'], '_rank': (0 if flags['pending'] else 1 if flags['due'] else
                    2 if expired_count else 3 if low else 4)})
        sort_keys = {'code': lambda row: row['number'], 'location': lambda row: (row['location'].casefold(), row['number']),
                     'holder': lambda row: ((row.get('holder_name') or '').casefold(), row['number']),
                     'attention': lambda row: (row['_rank'], row['number'])}
        results.sort(key=sort_keys.get(sort, sort_keys['attention']))
        items = [{k: v for k, v in row.items() if k != '_rank'} for row in results[(page-1)*page_size:page*page_size]]
        return {'items': items, 'total': len(results), 'page': page, 'page_size': page_size,
                'counts': dict(counts), 'status_counts': dict(status_counts), 'locations': locations, 'holders': holders, 'policy': policy,
                'assigned_only': assigned, 'can_assign': p['membership']['role'] == 'ADMIN',
                'can_verify': self.can_verify(p)}
