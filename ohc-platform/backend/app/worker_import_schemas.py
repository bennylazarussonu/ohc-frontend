from uuid import UUID

from pydantic import Field

from .schemas import Input


class WorkerImportConfirm(Input):
    request_key: UUID
    preview_digest: str = Field(pattern=r"^[a-f0-9]{64}$")
