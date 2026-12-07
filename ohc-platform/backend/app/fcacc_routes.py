from fastapi import APIRouter, Depends, Request, Response

from .clinical_dependencies import clinical_dependencies
from .exports import MIME_XLSX
from .fcacc import public
from .fcacc_schemas import FCACCCreate, FCACCUpdate
from .renewal_schemas import RenewalSearch


def mount_fcacc(app, settings):
    router = APIRouter(prefix="/api/v1/organisation/fcacc", tags=["fcacc"])
    service, principal, csrf = clinical_dependencies(settings)

    @router.post("/search", dependencies=[Depends(csrf)])
    def search(data: RenewalSearch, p=Depends(principal), svc=Depends(service)):
        return svc.fcacc.list(p, data)

    @router.post("/export", dependencies=[Depends(csrf)])
    def export(data: RenewalSearch, p=Depends(principal), svc=Depends(service)):
        return Response(
            svc.fcacc.export(p, data),
            media_type=MIME_XLSX,
            headers={"Content-Disposition": 'attachment; filename="fcacc.xlsx"'},
        )

    @router.post("/preview", dependencies=[Depends(csrf)])
    def preview(data: FCACCCreate, p=Depends(principal), svc=Depends(service)):
        return svc.fcacc.preview(p, data)

    @router.get("/prefill/{worker_id}")
    def prefill(worker_id: str, p=Depends(principal), svc=Depends(service)):
        return {"prefill": svc.fcacc.classroom_prefill(p, worker_id)}

    @router.post("", status_code=201, dependencies=[Depends(csrf)])
    def create(data: FCACCCreate, request: Request, p=Depends(principal), svc=Depends(service)):
        return svc.fcacc.create(p, data, request.state.request_id)

    @router.get("/{target}")
    def details(target: str, p=Depends(principal), svc=Depends(service)):
        return public(svc.fcacc.get(p, target))

    @router.patch("/{target}", dependencies=[Depends(csrf)])
    def update(target: str, data: FCACCUpdate, request: Request, p=Depends(principal), svc=Depends(service)):
        return svc.fcacc.update(p, target, data, request.state.request_id)

    app.include_router(router)
