"""Organisation-scoped medicine catalogue HTTP contract."""

from fastapi import APIRouter, Depends, HTTPException, Query, Request

from .access_control import allows, is_configured
from .clinical_dependencies import clinical_dependencies
from .medicine_schemas import MedicineCreate, MedicineUpdate, VersionedMutation
from .medicines import public
from .workbooks import read_upload


def mount_medicines(app, settings):
    router = APIRouter(prefix="/api/v1/organisation/medicines", tags=["medicines"])
    service, principal, csrf = clinical_dependencies(settings)

    def admin(p):
        if p["membership"]["role"] != "ADMIN" and not (is_configured(p['membership']) and allows(p, 'catalogue:manage')):
            raise HTTPException(403, "Administrator access required")
        return p

    @router.get("")
    def list_medicines(
        page: int = Query(1, ge=1, le=100000),
        page_size: int = Query(10, ge=1, le=100),
        search: str = Query("", max_length=250),
        include_archived: bool = False,
        p=Depends(principal),
        svc=Depends(service),
    ):
        return svc.medicines.list(p, page, page_size, search, include_archived)

    @router.get("/suggestions")
    def suggestions(
        q: str = Query("", max_length=250),
        limit: int = Query(10, ge=1, le=25),
        p=Depends(principal),
        svc=Depends(service),
    ):
        return svc.medicines.suggestions(p, q, limit)

    @router.get("/field-options")
    def field_options(p=Depends(principal), svc=Depends(service)):
        return svc.medicines.field_options(p)

    @router.post("/import/preview", dependencies=[Depends(csrf)])
    async def preview_import(request: Request, p=Depends(principal), svc=Depends(service)):
        return svc.medicines.preview_import(p, await read_upload(request))

    @router.post("/import", status_code=201, dependencies=[Depends(csrf)])
    async def import_rows(request: Request, p=Depends(principal), svc=Depends(service)):
        return svc.medicines.import_rows(p, await read_upload(request), request.state.request_id)

    @router.post("", status_code=201, dependencies=[Depends(csrf)])
    def create(data: MedicineCreate, request: Request, p=Depends(principal), svc=Depends(service)):
        return svc.medicines.create(p, data, request.state.request_id)

    @router.get("/{target}")
    def details(target: str, p=Depends(principal), svc=Depends(service)):
        return public(svc.medicines.get(p, target, include_archived=p["membership"]["role"] == "ADMIN" or is_configured(p['membership']) and allows(p, 'catalogue:manage')))

    @router.patch("/{target}", dependencies=[Depends(csrf)])
    def update(
        target: str, data: MedicineUpdate, request: Request, p=Depends(principal), svc=Depends(service)
    ):
        admin(p)
        return svc.medicines.update(p, target, data, request.state.request_id)

    @router.delete("/{target}", dependencies=[Depends(csrf)])
    def archive(
        target: str,
        request: Request,
        version: int = Query(..., ge=1),
        p=Depends(principal),
        svc=Depends(service),
    ):
        admin(p)
        return svc.medicines.archive(p, target, version, request.state.request_id)

    @router.post("/{target}/restore", dependencies=[Depends(csrf)])
    def restore(
        target: str, data: VersionedMutation, request: Request, p=Depends(principal), svc=Depends(service)
    ):
        admin(p)
        return svc.medicines.restore(p, target, data.version, request.state.request_id)

    app.include_router(router)
