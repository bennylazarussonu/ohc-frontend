from fastapi import APIRouter, Depends

from .clinical_dependencies import clinical_dependencies
from .dashboard import Dashboard
from .dashboard_overview import DashboardOverview
from .dashboard_schemas import DashboardQuery, DashboardRecords


def mount_dashboard(app, settings):
    router = APIRouter(prefix="/api/v1/organisation/dashboard", tags=["clinical dashboard"])
    service, principal, csrf = clinical_dependencies(settings)

    @router.get("/overview")
    def overview(p=Depends(principal), svc=Depends(service)):
        return DashboardOverview(svc).read(p)

    @router.post("/report", dependencies=[Depends(csrf)])
    def report(data: DashboardQuery, p=Depends(principal), svc=Depends(service)):
        return Dashboard(svc).report(p, data)

    @router.post("/records", dependencies=[Depends(csrf)])
    def records(data: DashboardRecords, p=Depends(principal), svc=Depends(service)):
        return Dashboard(svc).records(p, data)

    app.include_router(router)
