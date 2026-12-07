from bson import ObjectId
from pydantic import AwareDatetime, Field

from .documents import Document, Entity


class WorkerImportPreviewDocument(Entity):
    organisation_id: ObjectId
    owner_id: ObjectId
    source_sha256: str
    content_fingerprint: str
    template_version: int
    preview_digest: str
    parsed_rows: list[dict] = Field(min_length=1, max_length=1000)
    rows: list[dict] = Field(min_length=1, max_length=1000)
    counts: dict
    expires_at: AwareDatetime
    handler: dict


class WorkerImportReceiptDocument(Entity):
    organisation_id: ObjectId
    owner_id: ObjectId
    preview_id: ObjectId
    preview_digest: str
    source_sha256: str
    content_fingerprint: str
    template_version: int
    number: int = Field(ge=1)
    request_key: str
    imported_count: int = Field(ge=1, le=1000)
    excluded_count: int = Field(ge=0, le=1000)
    handler: dict
    workers: list[dict] = Field(min_length=1, max_length=1000)


class WorkerImportConfirmationDocument(Document):
    organisation_id: ObjectId
    owner_id: ObjectId
    request_key: str
    preview_id: ObjectId
    preview_digest: str
    receipt_id: ObjectId
    created_at: AwareDatetime
    created_by: ObjectId
