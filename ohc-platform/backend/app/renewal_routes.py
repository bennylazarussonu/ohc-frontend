from fastapi import APIRouter, Depends, Query, Request, Response

from .clinical_dependencies import clinical_dependencies
from .exports import MIME_XLSX
from .renewal_schemas import RenewalCreate, RenewalSearch, RenewalUpdate


def mount_renewals(app, settings):
    router = APIRouter(prefix="/api/v1/organisation/id-renewals", tags=["id-renewals"])
    service, principal, csrf = clinical_dependencies(settings)

    @router.get("/workers/{worker_id}/latest")
    def latest(worker_id: str, p=Depends(principal), svc=Depends(service)):
        return svc.renewals.latest(p, worker_id)

    @router.get("/workers/{worker_id}/history")
    def history(worker_id: str, page: int = Query(1, ge=1, le=100000),
                page_size: int = Query(10, ge=1, le=100), p=Depends(principal), svc=Depends(service)):
        return svc.renewals.history(p, worker_id, page, page_size)

    @router.post("/search", dependencies=[Depends(csrf)])
    def search(data: RenewalSearch, p=Depends(principal), svc=Depends(service)):
        return svc.renewals.list(p, data)

    @router.post("/export", dependencies=[Depends(csrf)])
    def export(data: RenewalSearch, p=Depends(principal), svc=Depends(service)):
        return Response(
            svc.renewals.export(p, data),
            media_type=MIME_XLSX,
            headers={"Content-Disposition": 'attachment; filename="id-renewals.xlsx"'},
        )

    @router.post("/preview", dependencies=[Depends(csrf)])
    def preview(data: RenewalCreate, p=Depends(principal), svc=Depends(service)):
        return svc.renewals.preview(p, data)

    @router.post("", status_code=201, dependencies=[Depends(csrf)])
    def create(data: RenewalCreate, request: Request, p=Depends(principal), svc=Depends(service)):
        return svc.renewals.create(p, data, request.state.request_id)

    @router.get("/{target}")
    def details(target: str, p=Depends(principal), svc=Depends(service)):
        return svc.renewals.details(p, target)

    @router.patch("/{target}", dependencies=[Depends(csrf)])
    def update(
        target: str, data: RenewalUpdate, request: Request, p=Depends(principal), svc=Depends(service)
    ):
        return svc.renewals.update(p, target, data, request.state.request_id)

    app.include_router(router)
