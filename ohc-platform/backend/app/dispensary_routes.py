from fastapi import APIRouter, Depends, Query

from .clinical_dependencies import clinical_dependencies
from .dispensary_schemas import Queue, TodaySummary, TodayTasks


def mount_dispensary(app, settings):
    router = APIRouter(prefix="/api/v1/organisation/dispensary", tags=["dispensary"])
    service, principal, _ = clinical_dependencies(settings)

    @router.get("/today", response_model=TodaySummary)
    def today(limit: int = Query(5, ge=1, le=20), p=Depends(principal), svc=Depends(service)):
        return svc.dispensary.summary(p, limit)

    @router.get("/tasks", response_model=TodayTasks)
    def tasks(
        queue: Queue,
        page: int = Query(1, ge=1, le=100000),
        page_size: int = Query(20, ge=1, le=100),
        p=Depends(principal),
        svc=Depends(service),
    ):
        return svc.dispensary.tasks(p, queue, page, page_size)

    app.include_router(router)
