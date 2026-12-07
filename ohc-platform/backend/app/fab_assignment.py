"""Administrator-owned custody of existing boxes, within one organisation."""
from bson import ObjectId
from fastapi import HTTPException
from pydantic import Field
from .fab_schemas import ZoneOperation
from .fab import FAB, public_zone


class Assignment(ZoneOperation):
    custodian_id: str | None = Field(default=None, pattern=r'^[a-f0-9]{24}$')
    holder_phone: str | None = Field(default=None, max_length=30, pattern=r'^[0-9+() .-]*$')
    note: str = Field(default='', max_length=1000)


class FABAssignment:
    def __init__(self, service):
        self.service, self.db, self.fab = service, service.db, FAB(service)

    @staticmethod
    def administrator(principal):
        if principal['membership']['role'] != 'ADMIN':
            raise HTTPException(403, 'An OHC Administrator assigns box custodians.')

    def people(self, principal):
        self.administrator(principal)
        members = list(self.db.memberships.find({**self.fab.query(principal), 'active': True,
                                                  'access_profile': 'fab_custodian'}))
        users = self.db.users.find({'_id': {'$in': [m['user_id'] for m in members]}, 'active': True})
        items = []
        for user in users:
            previous = self.db.fab_zones.find_one({**self.fab.query(principal), 'custodian_id': user['_id'],
                'deleted_at': None, 'holder_phone': {'$nin': ['', None]}}, sort=[('updated_at', -1)])
            items.append({'id': str(user['_id']), 'name': user['name'], 'username': user['username'],
                          'phone': (previous or {}).get('holder_phone') or user.get('phone_no', '')})
        return {'items': sorted(items, key=lambda u: (u['name'], u['id']))}

    def handovers(self, principal, target, page=1):
        zone = self.fab.zone(principal, target)
        query = {**self.fab.query(principal), 'zone_id': zone['_id'], 'kind': 'custodian_assigned',
                 'result.handover': {'$type': 'object'}}
        records = self.db.fab_operations.find(query).sort([('created_at', -1), ('_id', -1)]).skip((page-1)*20).limit(20)
        return {'items': [{'id': str(row['_id']), **row['result']['handover']} for row in records],
                'total': self.db.fab_operations.count_documents(query), 'page': page, 'page_size': 20}

    def assign(self, principal, target, data, request_id):
        self.administrator(principal)

        def action(c):
            custodian, user_id, phone = None, None, ''
            if data.custodian_id:
                user_id = ObjectId(data.custodian_id)
                member = self.db.memberships.find_one({'organisation_id': c['org'], 'user_id': user_id,
                    'active': True, 'access_profile': 'fab_custodian'}, session=c['session'])
                user = self.db.users.find_one({'_id': user_id, 'active': True}, session=c['session'])
                if not member or not user:
                    raise HTTPException(422, 'Choose an active custodian from this company.')
                custodian = {k: user[k] for k in ['name', 'username']}
                custodian['id'] = str(user_id)
                if data.holder_phone is not None:
                    phone = data.holder_phone.strip()
                elif c['zone'].get('custodian_id') == user_id:
                    phone = c['zone'].get('holder_phone', '')
                else:
                    previous = self.db.fab_zones.find_one({'organisation_id': c['org'], 'custodian_id': user_id,
                        'deleted_at': None, 'holder_phone': {'$nin': ['', None]}},
                        sort=[('updated_at', -1)], session=c['session'])
                    phone = (previous or {}).get('holder_phone') or user.get('phone_no', '')
            def contact(zone):
                return {'custodian': zone.get('custodian'), 'name': zone.get('holder_name', ''),
                        'phone': zone.get('holder_phone', '')}
            values = {'custodian_id': user_id, 'custodian': custodian,
                      'holder_name': custodian['name'] if custodian else '', 'holder_phone': phone}
            before, after = contact(c['zone']), contact(values)
            result = {'zone': public_zone({**c['zone'], **values})}
            if before != after:
                result['handover'] = {'from': before, 'to': after, 'at': c['created_at'].isoformat(),
                    'by': c['handler'], 'note': data.note.strip(), 'location': c['zone']['location'],
                    'asset_reference': c['zone'].get('asset_reference', ''),
                    'box_code': public_zone(c['zone'])['box_code']}
            self.db.fab_zones.update_one({'_id': c['zone']['_id'], 'organisation_id': c['org']},
                {'$set': values}, session=c['session'])
            return result

        return self.fab.perform(principal, target, 'custodian_assigned', data, action, request_id)

    def details(self, principal, target, data, request_id):
        def action(c):
            from .medicine_schemas import medicine_key
            values = {key: getattr(data, key).strip() for key in
                      ['zone_name', 'location', 'holder_name', 'holder_phone', 'asset_reference']}
            values['name_key'] = medicine_key(values['zone_name'])
            self.db.fab_zones.update_one({'_id': c['zone']['_id'], 'organisation_id': c['org']},
                                        {'$set': values}, session=c['session'])
            return {'zone': public_zone({**c['zone'], **values})}
        return self.fab.perform(principal, target, 'box_details_updated', data, action, request_id)
