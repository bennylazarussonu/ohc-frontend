"""Doctor-owned renewal certifications. Saved snapshots never read a later profile."""

from .wording_templates import read_templates, render_wording
import hashlib
import json

from fastapi import HTTPException

from .worker_schemas import clinical_today


def profile_snapshot(service, principal, session=None):
    if principal['membership']['role'] != 'DOCTOR':
        raise HTTPException(403, 'Only the examining Doctor can approve a medical certification.')
    try:
        doctor = service.doctors.get(principal, own=True, session=session)
    except HTTPException as error:
        if error.status_code != 404:
            raise
        raise HTTPException(409, 'Your linked Doctor profile is unavailable. Ask your Administrator to review it.') from None
    fields = ['id', 'user_id', 'name', 'qualification', 'designation', 'regn_no']
    if not doctor.get('available') or any(not str(doctor.get(key) or '').strip() for key in fields):
        raise HTTPException(409, 'Complete and activate your saved Doctor profile before approving certification.')
    snapshot = {key: doctor[key] for key in fields}
    snapshot['profile_updated_at'] = doctor['updated_at']
    key = hashlib.sha256(json.dumps(snapshot, sort_keys=True, separators=(',', ':')).encode()).hexdigest()
    return snapshot, key


def default_statement(worker, today, template=None):
    identity = worker['name']
    if worker.get('employee_id'):
        identity += f" (Employee ID: {worker['employee_id']})"
    duties = f" as {worker['designation']}" if worker.get('designation') else ''
    date_label = today.strftime('%d/%m/%Y')
    if template is not None:
        return render_wording(template, {'worker_identity': identity, 'exam_date': date_label, 'duties': duties})
    return (
        f'I certify that I have personally examined {identity} on {date_label} and reviewed the '
        f'recorded examination findings. In my medical opinion, the worker is fit to continue '
        f'the duties recorded for this assessment{duties}.'
    )


def certification_prefill(service, principal, worker):
    if principal['membership']['role'] != 'DOCTOR':
        return None
    try:
        doctor, key = profile_snapshot(service, principal)
    except HTTPException as error:
        return {'doctor': None, 'error': error.detail}
    return {'doctor': doctor, 'doctor_profile_key': key, 'statement': default_statement(worker, clinical_today(), read_templates(service, principal)['values']['renewal.certification'])}


def reviewed_snapshot(service, principal, data, session=None):
    if data.certification is None:
        return {}
    doctor, key = profile_snapshot(service, principal, session)
    if key != data.certification.doctor_profile_key:
        raise HTTPException(409, 'Your Doctor profile changed. Reload Doctor details and review the certification again.')
    if data.assessment != 'Fit':
        raise HTTPException(422, 'Approve the Fit assessment before confirming a medical certification.')
    return {
        'examiner': doctor,
        'certification': {
            'statement': data.certification.statement.strip(),
            'assessment': 'Fit',
            'reviewed': True,
            'certified_on': clinical_today().isoformat(),
            'doctor_profile_key': key,
        },
    }
