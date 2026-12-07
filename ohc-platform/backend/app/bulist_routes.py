from fastapi import APIRouter, Depends, Query, Request

from .bulist import BUAdd, BULink
from .clinical_dependencies import clinical_dependencies
from .workbooks import read_upload


def mount_bulist(app, settings):
    router = APIRouter(prefix="/api/v1/organisation/bu-list", tags=["bu-list"])
    service, principal, csrf = clinical_dependencies(settings)

    @router.get("")
    def listing(
        page: int = Query(1, ge=1, le=100000),
        page_size: int = Query(20, ge=1, le=100),
        search: str = Query("", max_length=250),
        p=Depends(principal),
        svc=Depends(service),
    ):
        return svc.bulist.list(p, page, page_size, search)

    @router.post("/import/preview", dependencies=[Depends(csrf)])
    async def preview(request: Request, p=Depends(principal), svc=Depends(service)):
        svc.bulist.setup_role(p)
        return svc.bulist.preview(p, await read_upload(request))

    @router.post("/import", status_code=201, dependencies=[Depends(csrf)])
    async def import_rows(request: Request, p=Depends(principal), svc=Depends(service)):
        svc.bulist.setup_role(p)
        return svc.bulist.import_rows(p, await read_upload(request), request.state.request_id)

    @router.post("", status_code=201, dependencies=[Depends(csrf)])
    def add(data: BUAdd, request: Request, p=Depends(principal), svc=Depends(service)):
        return svc.bulist.add(p, data, request.state.request_id)

    @router.patch("/{target}", dependencies=[Depends(csrf)])
    def link(target: str, data: BULink, request: Request, p=Depends(principal), svc=Depends(service)):
        return svc.bulist.add(p, data, request.state.request_id, target)

    app.include_router(router)
