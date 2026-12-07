"""Consent-based, transient Aadhaar QR extraction. No QR image or payload is stored."""

import re
import zlib
from datetime import datetime, timedelta, timezone
from functools import lru_cache
from pathlib import Path
from xml.etree import ElementTree

from cryptography import x509
from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric import padding
from fastapi import APIRouter, Depends, HTTPException
from pydantic import Field

from .access_control import allows
from .clinical_dependencies import clinical_dependencies
from .schemas import Input

INDIA = timezone(timedelta(hours=5, minutes=30))
MAX_DECOMPRESSED = 65536
QR_FIELDS = ['email_mobile_status', 'referenceid', 'name', 'dob', 'gender', 'careof', 'district',
             'landmark', 'house', 'location', 'pincode', 'postoffice', 'state', 'street', 'subdistrict', 'vtc']


class IdentityPreview(Input):
    qr_data: str = Field(min_length=10, max_length=20000)
    consent: bool


@lru_cache(maxsize=1)
def signing_certificates():
    return tuple(x509.load_pem_x509_certificate(path.read_bytes())
                 for path in sorted((Path(__file__).parent / 'identity_certificates').glob('*.pem')))


def date_of_birth(value):
    value = value.strip()
    for fmt in ['%d-%m-%Y', '%d/%m/%Y', '%Y-%m-%d']:
        try:
            parsed = datetime.strptime(value, fmt).date()
            if parsed > datetime.now(INDIA).date():
                raise HTTPException(422, 'Check the date of birth on the original document.')
            return parsed.isoformat(), None
        except ValueError:
            pass
    if re.fullmatch(r'(19|20)\d{2}', value):
        return None, int(value)
    return None, None


def reviewed_fields(raw, *, signed, source):
    name = raw.get('name', '').strip()
    if not name or len(name) > 120:
        raise HTTPException(422, 'The QR code does not contain a usable name. Enter the identity details manually.')
    dob, year = date_of_birth(raw.get('dob', raw.get('yob', '')))
    gender = {'M': 'MALE', 'F': 'FEMALE', 'O': 'OTHER', 'MALE': 'MALE', 'FEMALE': 'FEMALE', 'OTHER': 'OTHER'}.get(raw.get('gender', '').strip().upper())
    address = []
    for key in ['careof', 'co', 'house', 'building', 'street', 'location', 'loc', 'landmark', 'lm', 'vtc', 'postoffice', 'po', 'subdistrict', 'district', 'dist', 'state', 'pincode', 'pc']:
        value = raw.get(key, '').strip()
        if value and value not in address:
            address.append(value)
    uid = raw.get('uid', '')
    # A secure QR contains the final four digits, not the complete Aadhaar number.
    full_uid = uid if re.fullmatch(r'\d{12}', uid) else ''
    last4 = full_uid[-4:] or raw.get('referenceid', '')[:4]
    fields = {'name': name, 'dob': dob, 'gender': gender, 'residence': ', '.join(address)[:500]}
    if full_uid:
        fields['aadhar_no'] = full_uid
    notes = []
    if year:
        notes.append(f'Only birth year {year} is available. Confirm the complete date or use the age field; a full birth date has not been created.')
    elif not dob:
        notes.append('Confirm the date of birth from the original document.')
    if not full_uid:
        notes.append('This QR does not share the complete Aadhaar number. The existing Aadhaar field will stay unchanged.')
    if not signed and source == 'Older Aadhaar QR':
        notes.append('This is an older unsigned QR. Check the original document before using its details.')
    return {'fields': fields, 'signature_verified': signed, 'source': source,
            'aadhaar_last_four': last4 if re.fullmatch(r'\d{4}', last4) else '', 'notes': notes}


def decompress_secure(text):
    if not re.fullmatch(r'\d{10,20000}', text):
        raise HTTPException(422, 'Use the printed Aadhaar QR code, or enter details manually. This QR format is not supported.')
    # QR decimal strings can exceed Python's default integer-string digit limit.
    value = 0
    for start in range(0, len(text), 1000):
        chunk = text[start:start + 1000]
        value = value * (10 ** len(chunk)) + int(chunk)
    compressed = value.to_bytes((value.bit_length() + 7) // 8, 'big')
    for window in [31, 15]:
        try:
            decoder = zlib.decompressobj(window)
            result = decoder.decompress(compressed, MAX_DECOMPRESSED + 1)
            if len(result) > MAX_DECOMPRESSED or decoder.unconsumed_tail or not decoder.eof or decoder.unused_data:
                continue
            return result
        except zlib.error:
            pass
    raise HTTPException(422, 'The QR code could not be read. Try a clearer image of the QR code.')


def secure_details(text):
    blob = decompress_secure(text)
    if len(blob) < 300:
        raise HTTPException(422, 'The Aadhaar QR code is incomplete.')
    payload, signature = blob[:-256], blob[-256:]
    keys = signing_certificates()
    cert = None
    for candidate in keys:
        try:
            candidate.public_key().verify(signature, payload, padding.PKCS1v15(), hashes.SHA256())
            cert = candidate
            break
        except InvalidSignature:
            continue
    if keys and cert is None:
        raise HTTPException(422, 'The Aadhaar QR signature could not be verified. Try a recent e-Aadhaar QR or enter details manually.')
    fields = list(QR_FIELDS)
    if payload.startswith(b'V'):
        version = payload[:2]
        if version not in [b'V2', b'V3', b'V4', b'V5'] or payload[2:3] != b'\xff':
            raise HTTPException(422, 'This Aadhaar QR version is not supported. Enter details manually.')
        fields.insert(0, 'version')
    pieces = payload.split(b'\xff', len(fields))
    if len(pieces) <= len(fields):
        raise HTTPException(422, 'The Aadhaar QR details are incomplete.')
    raw = {}
    for key, piece in zip(fields, pieces):
        if len(piece) > 1000 or b'\x00' in piece:
            raise HTTPException(422, 'The Aadhaar QR details are not readable.')
        try:
            raw[key] = piece.decode('utf-8')
        except UnicodeDecodeError:
            raw[key] = piece.decode('iso-8859-1')
    if raw['email_mobile_status'] not in ['0', '1', '2', '3'] or not re.fullmatch(r'\d{4,30}', raw['referenceid']):
        raise HTTPException(422, 'The Aadhaar QR details are not in the expected format.')
    # Historical cards remain readable when their signing key was valid at issue.
    # This checks the document signature; it does not query Aadhaar's current status.
    reference = raw['referenceid']
    if cert is not None and len(reference) >= 18:
        try:
            issued = datetime.strptime(reference[4:18], '%Y%m%d%H%M%S').replace(tzinfo=INDIA)
        except ValueError:
            raise HTTPException(422, 'The Aadhaar QR issue date is not readable.') from None
        if not cert.not_valid_before_utc <= issued <= cert.not_valid_after_utc or issued > datetime.now(INDIA) + timedelta(days=1):
            raise HTTPException(422, 'The QR signing date does not match its certificate. Enter details manually or use a recent e-Aadhaar.')
    result = reviewed_fields(raw, signed=cert is not None, source='Aadhaar Secure QR')
    if cert is None:
        result['notes'].insert(0, 'QR details were read, but the digital signature could not be checked. Check the original document before using these details. This is not an Aadhaar identity verification.')
    return result


def extract_identity(text):
    text = text.strip()
    if text.startswith('<'):
        if '<!DOCTYPE' in text.upper() or '<!ENTITY' in text.upper():
            raise HTTPException(422, 'Use the Aadhaar QR code or enter details manually.')
        try:
            element = ElementTree.fromstring(text)
        except ElementTree.ParseError:
            raise HTTPException(422, 'The QR code is not readable.') from None
        if element.tag != 'PrintLetterBarcodeData' or len(list(element)):
            raise HTTPException(422, 'This is not a supported Aadhaar QR code.')
        return reviewed_fields(element.attrib, signed=False, source='Older Aadhaar QR')
    return secure_details(text)


def mount_identity_capture(app, settings):
    router = APIRouter(prefix='/api/v1/organisation/workers', tags=['workers'])
    service, principal, csrf = clinical_dependencies(settings)

    @router.post('/identity-preview', dependencies=[Depends(csrf)])
    def preview(data: IdentityPreview, p=Depends(principal)):
        if not any(allows(p, key) for key in ['workers:create', 'workers:update', 'preemployment:create']):
            raise HTTPException(403, 'Your account cannot register or edit worker details.')
        if not data.consent:
            raise HTTPException(422, 'Confirm the worker’s consent before reading the document.')
        return extract_identity(data.qr_data)

    app.include_router(router)
