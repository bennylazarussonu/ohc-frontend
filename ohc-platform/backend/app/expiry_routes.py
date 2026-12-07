from typing import Literal

from fastapi import APIRouter, Depends, Query

from .clinical_dependencies import clinical_dependencies
from .medicine_expiry import MedicineExpiry


def mount_expiry(app, settings):
    router = APIRouter(prefix="/api/v1/organisation/medicine-expiry", tags=["medicine expiry"])
    service, principal, _ = clinical_dependencies(settings)

    @router.get("/warnings")
    def warnings(
        source: Literal["central", "zone"] = "central",
        page: int = Query(1, ge=1, le=100000),
        page_size: int = Query(20, ge=1, le=100),
        p=Depends(principal),
        svc=Depends(service),
    ):
        return MedicineExpiry(svc).warnings(p, source, page, page_size)

    @router.get("/history")
    def history(
        source: Literal["all", "central", "zone"] = "all",
        page: int = Query(1, ge=1, le=100000),
        page_size: int = Query(20, ge=1, le=100),
        p=Depends(principal),
        svc=Depends(service),
    ):
        return MedicineExpiry(svc).history(p, source, page, page_size)

    app.include_router(router)
