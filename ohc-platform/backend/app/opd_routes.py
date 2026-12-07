from datetime import date

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response

from .access_control import allows, is_configured
from .clinical_dependencies import clinical_dependencies
from .exports import MIME_XLSX
from .opd import public
from .opd_schemas import OPDCreate, OPDSearch, OPDSuggestion, OPDUpdate


def mount_opd(app, settings):
    router = APIRouter(prefix="/api/v1/organisation/opd", tags=["opd"])
    service, principal, csrf = clinical_dependencies(settings)

    from .prescribing import Prescribing, PreferenceChange

    @router.get('/prescribing/medicines')
    def prescribing_medicines(q: str = Query('', max_length=250), limit: int = Query(20, ge=1, le=25), favourites_only: bool = False,
                             p=Depends(principal), svc=Depends(service)):
        return Prescribing(svc).search(p, q, limit, favourites_only)

    @router.patch('/prescribing/preferences/{medicine_id}', dependencies=[Depends(csrf)])
    def prescribing_preference(medicine_id: str, data: PreferenceChange, request: Request, p=Depends(principal), svc=Depends(service)):
        return Prescribing(svc).change(p, medicine_id, data, request.state.request_id)

    @router.get('/prescribing/medicines/{medicine_id}')
    def prescribing_medicine(medicine_id: str, p=Depends(principal), svc=Depends(service)):
        matches = Prescribing(svc).search(p, medicine_id=medicine_id, limit=1)
        if not matches:
            raise HTTPException(404, 'Medicine is unavailable in the current catalogue. Existing prescription details are preserved.')
        return matches[0]

    @router.post("/search", dependencies=[Depends(csrf)])
    def search(data: OPDSearch, p=Depends(principal), svc=Depends(service)):
        if p["membership"]["role"] == "EMPLOYEE" and not (is_configured(p['membership']) and allows(p, 'opd:reports')):
            raise HTTPException(403, "OPD reports are available to Admin and Doctor")
        return svc.opd.list(p, data, status=None if data.status == "all" else data.status)

    @router.post("/consultation/search", dependencies=[Depends(csrf)])
    def consultation_search(data: OPDSearch, p=Depends(principal), svc=Depends(service)):
        if p["membership"]["role"] == "EMPLOYEE":
            raise HTTPException(403, "Doctor consultation queue is available to Admin and Doctor")
        return svc.opd.list(p, data, status="For Consultation")

    @router.post("/suggestions", dependencies=[Depends(csrf)])
    def suggestions(data: OPDSuggestion, p=Depends(principal), svc=Depends(service)):
        return svc.opd.suggestions(p, data)

    @router.post("/prescription-template", dependencies=[Depends(csrf)])
    def prescription_template(data: OPDSuggestion, p=Depends(principal), svc=Depends(service)):
        return svc.opd.template(p, data.field, data.query)

    @router.post("/export", dependencies=[Depends(csrf)])
    def export(data: OPDSearch, p=Depends(principal), svc=Depends(service)):
        if p["membership"]["role"] == "EMPLOYEE":
            raise HTTPException(403, "OPD reports are available to Admin and Doctor")
        return Response(
            svc.opd.export(p, data),
            media_type=MIME_XLSX,
            headers={"Content-Disposition": 'attachment; filename="opd-reports.xlsx"'},
        )

    @router.get("/workers/{worker_id}/history")
    def history(
        worker_id: str, page: int = 1, page_size: int = 10, p=Depends(principal), svc=Depends(service)
    ):
        return svc.opd.history(p, worker_id, OPDSearch(page=page, page_size=page_size))

    @router.get('/workers/{worker_id}/height')
    def height(worker_id: str, as_of: date | None = None,
               exclude_id: str | None = Query(None, pattern=r'^[a-f0-9]{24}$'),
               p=Depends(principal), svc=Depends(service)):
        from .opd_height import latest_height
        from .worker_schemas import clinical_today
        day = (as_of or clinical_today()).isoformat()
        if day > clinical_today().isoformat():
            raise HTTPException(422, 'Choose today or an earlier visit date.')
        return latest_height(svc, p, worker_id, day, exclude_id)

    @router.post("", status_code=201, dependencies=[Depends(csrf)])
    def create(data: OPDCreate, request: Request, p=Depends(principal), svc=Depends(service)):
        return svc.opd.create(p, data, request.state.request_id)

    @router.get("/{target}")
    def details(target: str, p=Depends(principal), svc=Depends(service)):
        return public(svc.opd.get(p, target))

    @router.patch("/{target}", dependencies=[Depends(csrf)])
    def update(target: str, data: OPDUpdate, request: Request, p=Depends(principal), svc=Depends(service)):
        return svc.opd.update(p, target, data, request.state.request_id)

    app.include_router(router)
