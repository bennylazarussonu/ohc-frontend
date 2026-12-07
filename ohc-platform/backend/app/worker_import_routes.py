from fastapi import APIRouter, Depends, HTTPException, Request, Response

from .clinical_dependencies import clinical_dependencies
from .exports import MIME_XLSX
from .workbooks import read_upload
from .worker_import_schemas import WorkerImportConfirm
from .worker_import_workbook import template
from .worker_imports import WorkerImports


def mount_worker_imports(app, settings):
    router = APIRouter(prefix="/api/v1/organisation/worker-imports", tags=["worker-imports"])
    service, principal, csrf = clinical_dependencies(settings)

    def admin(p=Depends(principal)):
        if p["membership"]["role"] != "ADMIN":
            raise HTTPException(403, "Administrator access is required to upload workers")
        return p

    @router.get("/template")
    def download_template(p=Depends(admin)):
        return Response(
            template(),
            media_type=MIME_XLSX,
            headers={
                "Content-Disposition": 'attachment; filename="workers-upload-v2.xlsx"',
                "Cache-Control": "no-store",
            },
        )

    @router.post("/preview", dependencies=[Depends(csrf)])
    async def preview(request: Request, p=Depends(admin), svc=Depends(service)):
        payload = await read_upload(request)
        return WorkerImports(svc).preview(p, payload, request.state.request_id)

    @router.get("/{target}")
    def details(target: str, p=Depends(admin), svc=Depends(service)):
        return WorkerImports(svc).details(p, target)

    @router.get("/{target}/errors.xlsx")
    def errors(target: str, request: Request, p=Depends(admin), svc=Depends(service)):
        return Response(
            WorkerImports(svc).report(p, target, request.state.request_id),
            media_type=MIME_XLSX,
            headers={
                "Content-Disposition": 'attachment; filename="workers-upload-review.xlsx"',
                "Cache-Control": "no-store",
            },
        )

    @router.post("/{target}/confirm", dependencies=[Depends(csrf)])
    def confirm(
        target: str, data: WorkerImportConfirm, request: Request, p=Depends(admin), svc=Depends(service)
    ):
        return WorkerImports(svc).confirm(p, target, data, request.state.request_id)

    app.include_router(router)
