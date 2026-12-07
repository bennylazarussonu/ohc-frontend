from fastapi import APIRouter, Depends, Request

from .clinical_dependencies import clinical_dependencies
from .malaria_schemas import MalariaCreate
from .renewal_schemas import RenewalSearch


def mount_malaria(app, settings):
    router = APIRouter(prefix="/api/v1/organisation/malaria", tags=["malaria"])
    service, principal, csrf = clinical_dependencies(settings)

    @router.post("/search", dependencies=[Depends(csrf)])
    def search(data: RenewalSearch, p=Depends(principal), svc=Depends(service)):
        return svc.malaria.list(p, data)

    @router.post("", status_code=201, dependencies=[Depends(csrf)])
    def create(data: MalariaCreate, request: Request, p=Depends(principal), svc=Depends(service)):
        return svc.malaria.create(p, data, request.state.request_id)

    @router.get("/{target}/card")
    def card(target: str, p=Depends(principal), svc=Depends(service)):
        return svc.malaria.card(p, target)

    app.include_router(router)
