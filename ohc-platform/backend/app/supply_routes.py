from fastapi import APIRouter, Depends, Request

from .clinical_dependencies import clinical_dependencies
from .supply_schemas import SupplyIssue, SupplyReturn
from .supply_tracking import SupplyTracking


def mount_supply_tracking(app, settings):
    router = APIRouter(prefix="/api/v1/organisation/dispensing/supplies", tags=["supply movements"])
    service, principal, csrf = clinical_dependencies(settings)

    @router.post("/preview", dependencies=[Depends(csrf)])
    def preview(data: SupplyIssue, p=Depends(principal), svc=Depends(service)):
        return SupplyTracking(svc).preview(p, data)

    @router.post("", status_code=201, dependencies=[Depends(csrf)])
    def issue(data: SupplyIssue, request: Request, p=Depends(principal), svc=Depends(service)):
        return SupplyTracking(svc).issue(p, data, request.state.request_id)

    @router.get("/{target}/returns")
    def returns(target: str, p=Depends(principal), svc=Depends(service)):
        return SupplyTracking(svc).return_preview(p, target)

    @router.post("/{target}/returns", status_code=201, dependencies=[Depends(csrf)])
    def accept_return(
        target: str, data: SupplyReturn, request: Request, p=Depends(principal), svc=Depends(service)
    ):
        return SupplyTracking(svc).accept_return(p, target, data, request.state.request_id)

    app.include_router(router)
