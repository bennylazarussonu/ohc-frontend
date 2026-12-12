"""Populate only blank TAB./CAP. master units; never infer from strength or pack size.

Used by a scoped maintenance runner after backing up the exact plan/preimages.
No application imports or writes happen on import.
"""
import re
from datetime import datetime, timezone


def explicit_unit(record):
    if record.get('archived_at') is not None or record.get('dose_unit'):
        return None
    if record.get('route_of_administration', '') not in ('', 'Oral'):
        return None
    match = re.match(r'^(TAB|CAP)[._\s]', record['drug_name_and_dose'], re.I)
    return {'TAB': 'tablet', 'CAP': 'capsule'}[match[1].upper()] if match else None


def make_plan(records, organisation_id):
    return [dict(id=r['_id'], organisation_id=organisation_id, version=r['version'],
                 name=r['drug_name_and_dose'], dose_unit=unit)
            for r in records if r['organisation_id'] == organisation_id
            and (unit := explicit_unit(r))]


def apply_plan(service, plan, organisation_id, request_id):
    """All-or-nothing, version checked, tenant checked, and audited per medicine."""
    def action(session):
        timestamp = datetime.now(timezone.utc)
        for item in plan:
            if item['organisation_id'] != organisation_id:
                raise ValueError('Plan contains another organisation')
            query = {'_id': item['id'], 'organisation_id': organisation_id,
                     'version': item['version'], 'archived_at': None,
                     'drug_name_and_dose': item['name']}
            record = service.db.medicines.find_one(query, session=session)
            if record is None or explicit_unit(record) != item['dose_unit']:
                raise ValueError('Medicine changed or classification is no longer valid')
            result = service.db.medicines.update_one(
                query, {'$set': {'dose_unit': item['dose_unit'], 'updated_at': timestamp,
                                'updated_by': None}, '$inc': {'version': 1}}, session=session)
            if result.modified_count != 1:
                raise ValueError('Medicine changed while populating units')
            service.audit(session, 'medicine.dose_unit_populated', organisation_id=organisation_id,
                          target_id=record['_id'], request_id=request_id,
                          metadata={'previous_dose_unit': record.get('dose_unit'),
                                    'previous_field_exists': 'dose_unit' in record,
                                    'dose_unit': item['dose_unit'], 'version': item['version'] + 1,
                                    'basis': 'Explicit TAB./CAP. dosage form; authorised maintenance'})
        return len(plan)

    with service.client.start_session() as session:
        return session.with_transaction(action)
