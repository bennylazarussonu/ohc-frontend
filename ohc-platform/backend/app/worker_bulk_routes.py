from fastapi import APIRouter, Depends, Request, Response

from .clinical_dependencies import clinical_dependencies
from .exports import MIME_XLSX
from .worker_bulk import WorkerDownloads
from .worker_bulk_schemas import WorkerExport


def mount_worker_downloads(app, settings):
    router = APIRouter(prefix="/api/v1/organisation/workers", tags=["workers"])
    service, principal, csrf = clinical_dependencies(settings)

    @router.post("/export", dependencies=[Depends(csrf)])
    def export(data: WorkerExport, request: Request, p=Depends(principal), svc=Depends(service)):
        content = WorkerDownloads(svc).export(p, data, request.state.request_id)
        return Response(
            content,
            media_type=MIME_XLSX,
            headers={
                "Content-Disposition": f'attachment; filename="workers-{data.scope}.xlsx"',
                "Cache-Control": "no-store",
            },
        )

    app.include_router(router)
