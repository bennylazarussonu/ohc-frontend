"""Organisation-owned report headers. Clinical records are never modified."""

import base64
import binascii
import re
from datetime import datetime, timezone
from io import BytesIO

from fastapi import APIRouter, Depends, HTTPException, Request
from PIL import Image, UnidentifiedImageError
from pydantic import Field, field_validator
from pymongo.read_concern import ReadConcern

from .clinical_dependencies import clinical_dependencies
from .schemas import Input

MAX_IMAGE_BYTES = 2 * 1024 * 1024


class OrganisationNameChange(Input):
    version: int = Field(ge=0)
    name: str = Field(min_length=1, max_length=120)

    @field_validator('name')
    @classmethod
    def clean_name(cls, value):
        if any(ord(char) < 32 or ord(char) == 127 for char in value):
            raise ValueError('Enter the organisation name on one line.')
        value = value.strip()
        if not value:
            raise ValueError('Enter the organisation name.')
        return value


class LetterheadChange(Input):
    version: int = Field(ge=0)
    image_data_url: str | None = Field(max_length=2_800_000)


def validate_image(value):
    if value is None:
        return
    match = re.fullmatch(r'data:image/(png|jpeg);base64,([A-Za-z0-9+/=]+)', value)
    if not match:
        raise HTTPException(422, 'Choose a PNG or JPG image for the letterhead.')
    try:
        image = base64.b64decode(match[2], validate=True)
    except (ValueError, binascii.Error):
        raise HTTPException(422, 'The image could not be read. Choose another PNG or JPG.') from None
    valid = (
        len(image) >= 33 and image.startswith(b'\x89PNG\r\n\x1a\n')
        and image[12:16] == b'IHDR' and image.endswith(b'IEND\xaeB`\x82')
    ) if match[1] == 'png' else len(image) >= 20 and image.startswith(b'\xff\xd8\xff') and image.endswith(b'\xff\xd9')
    if not valid or len(image) > MAX_IMAGE_BYTES:
        raise HTTPException(422, 'Choose a valid PNG or JPG image smaller than 2 MB.')
    try:
        with Image.open(BytesIO(image), formats=['PNG', 'JPEG']) as decoded:
            if decoded.format != ('PNG' if match[1] == 'png' else 'JPEG') or decoded.width * decoded.height > 6_000_000 or getattr(decoded, 'n_frames', 1) != 1:
                raise ValueError('Unsupported image dimensions or format')
            decoded.verify()
        with Image.open(BytesIO(image), formats=['PNG', 'JPEG']) as decoded:
            decoded.load()
    except (UnidentifiedImageError, OSError, ValueError, SyntaxError, IndexError, EOFError, Image.DecompressionBombError):
        raise HTTPException(422, 'The image is incomplete or too large. Choose a smaller PNG or JPG header.') from None


def public(record):
    return {'version': record['version'], 'image_data_url': record.get('image_data_url')} if record else {'version': 0, 'image_data_url': None}


def read_letterhead(svc, principal):
    return public(svc.db.organisation_print_settings.find_one({'_id': principal['membership']['organisation_id']}))


def read_branding(svc, principal):
    from .service import org_public

    def action(session):
        key = {'_id': principal['membership']['organisation_id']}
        org = svc.db.organisations.find_one(key, session=session)
        if not org:
            raise HTTPException(404, 'Organisation not found.')
        return {'organisation': org_public(org), **public(svc.db.organisation_print_settings.find_one(key, session=session))}

    return svc.transact(action, read_concern=ReadConcern('snapshot'))


def save_organisation_name(svc, principal, data, request_id):
    if principal['membership']['role'] != 'ADMIN':
        raise HTTPException(403, 'Only your Organisation Administrator can change the organisation name.')

    def action(session):
        from .service import org_public

        svc.organisation_lock(principal, session, ['ADMIN'])
        org_id = principal['membership']['organisation_id']
        key = {'_id': org_id}
        previous = svc.db.organisation_print_settings.find_one(key, session=session)
        if data.version != (previous['version'] if previous else 0):
            raise HTTPException(409, 'The organisation name or letterhead changed. Reload the saved details and review your change.')
        before = svc.db.organisations.find_one(key, session=session)
        if before['name'] == data.name:
            return {'organisation': org_public(before), **public(previous)}
        timestamp = datetime.now(timezone.utc)
        actor = principal['user']['_id']
        org = svc.db.organisations.find_one_and_update(
            key, {'$set': {'name': data.name, 'updated_at': timestamp, 'updated_by': actor},
                  '$inc': {'branding_version': 1}}, return_document=True, session=session,
        )
        values = {**key, 'version': data.version + 1, 'image_data_url': previous.get('image_data_url') if previous else None,
                  'updated_at': timestamp, 'updated_by': actor}
        svc.db.organisation_print_settings.replace_one(key, values, upsert=True, session=session)
        svc.audit(session, 'organisation.name_updated', actor, org_id, org_id, request_id,
                  metadata={'before': before['name'], 'after': data.name, 'version': values['version']})
        return {'organisation': org_public(org), **public(values)}

    return svc.transact(action)


def save_letterhead(svc, principal, data, request_id):
    if principal['membership']['role'] != 'ADMIN':
        raise HTTPException(403, 'Only your Organisation Administrator can change the letterhead.')
    validate_image(data.image_data_url)

    def action(session):
        svc.organisation_lock(principal, session, ['ADMIN'])
        organisation_id = principal['membership']['organisation_id']
        key = {'_id': organisation_id}
        previous = svc.db.organisation_print_settings.find_one(key, session=session)
        if data.version != (previous['version'] if previous else 0):
            raise HTTPException(409, 'The letterhead changed. Reload it before saving your changes.')
        values = {**key, 'version': data.version + 1, 'image_data_url': data.image_data_url,
                  'updated_at': datetime.now(timezone.utc), 'updated_by': principal['user']['_id']}
        svc.db.organisation_print_settings.replace_one(key, values, upsert=True, session=session)
        svc.db.organisations.update_one(key, {'$inc': {'branding_version': 1}}, session=session)
        svc.audit(session, 'organisation.letterhead_updated', principal['user']['_id'], organisation_id,
                  organisation_id, request_id, metadata={'version': values['version'], 'has_letterhead': data.image_data_url is not None})
        return public(values)

    return svc.transact(action)


def mount_letterhead(app, settings):
    router = APIRouter(prefix='/api/v1/organisation/organisation/letterhead', tags=['organisation'])
    service, principal, csrf = clinical_dependencies(settings)

    @router.get('')
    def read(p=Depends(principal), svc=Depends(service)):
        return read_letterhead(svc, p)

    @router.post('', dependencies=[Depends(csrf)])
    async def save(request: Request, p=Depends(principal), svc=Depends(service)):
        if p['membership']['role'] != 'ADMIN':
            raise HTTPException(403, 'Only your Organisation Administrator can change the letterhead.')
        size, chunks = 0, []
        async for chunk in request.stream():
            size += len(chunk)
            if size > 2_801_000:
                raise HTTPException(413, 'Choose an image smaller than 2 MB.')
            chunks.append(chunk)
        try:
            data = LetterheadChange.model_validate_json(b''.join(chunks))
        except ValueError:
            raise HTTPException(422, 'Choose a valid PNG or JPG and reload the current letterhead before saving.') from None
        from starlette.concurrency import run_in_threadpool
        return await run_in_threadpool(save_letterhead, svc, p, data, request.state.request_id)

    app.include_router(router)
    branding = APIRouter(prefix='/api/v1/organisation/organisation/branding', tags=['organisation'])

    @branding.get('')
    def organisation_branding(p=Depends(principal), svc=Depends(service)):
        return read_branding(svc, p)

    @branding.patch('', dependencies=[Depends(csrf)])
    def organisation_name(data: OrganisationNameChange, request: Request, p=Depends(principal), svc=Depends(service)):
        return save_organisation_name(svc, p, data, request.state.request_id)

    app.include_router(branding)
