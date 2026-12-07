from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response

from .clinical_dependencies import clinical_dependencies
from .exports import MIME_XLSX
from .inventory_schemas import ReceiptCreate, WorksheetExport
from .procurement_workbooks import ProcurementWorkbooks
from .stock_workspace import StockWorkspace
from .workbooks import read_upload


def mount_inventory(app, settings):
    router = APIRouter(prefix="/api/v1/organisation", tags=["inventory"])
    service, principal, csrf = clinical_dependencies(settings)

    @router.post("/procurements/preview", dependencies=[Depends(csrf)])
    def preview(data: ReceiptCreate, p=Depends(principal), svc=Depends(service)):
        return svc.inventory.preview(p, data)

    @router.post("/procurements", status_code=201, dependencies=[Depends(csrf)])
    def receive(data: ReceiptCreate, request: Request, p=Depends(principal), svc=Depends(service)):
        return svc.inventory.receive(p, data, request.state.request_id)

    @router.get("/procurements/template")
    def template(p=Depends(principal), svc=Depends(service)):
        return Response(
            ProcurementWorkbooks(svc).template(p),
            media_type=MIME_XLSX,
            headers={"Content-Disposition": 'attachment; filename="procurement-template.xlsx"'},
        )

    @router.post("/procurements/template", dependencies=[Depends(csrf)])
    def draft_template(data: WorksheetExport, p=Depends(principal), svc=Depends(service)):
        try:
            payload = ProcurementWorkbooks(svc).template(p, data)
        except ValueError as error:
            raise HTTPException(422, str(error)) from None
        return Response(
            payload,
            media_type=MIME_XLSX,
            headers={"Content-Disposition": 'attachment; filename="procurement-worksheet.xlsx"'},
        )

    @router.post("/procurements/import/preview", dependencies=[Depends(csrf)])
    async def import_preview(request: Request, p=Depends(principal), svc=Depends(service)):
        return ProcurementWorkbooks(svc).preview(p, await read_upload(request))

    @router.get("/procurements/{target}")
    def receipt(target: str, p=Depends(principal), svc=Depends(service)):
        return svc.inventory.get(p, target)

    @router.get("/inventory")
    def grouped(
        page: int = Query(1, ge=1, le=100000),
        page_size: int = Query(20, ge=1, le=100),
        search: str = Query("", max_length=250),
        p=Depends(principal),
        svc=Depends(service),
    ):
        return svc.inventory.stock(p, page, page_size, search)

    @router.get("/inventory/batches")
    def batches(
        page: int = Query(1, ge=1, le=100000),
        page_size: int = Query(20, ge=1, le=100),
        search: str = Query("", max_length=250),
        p=Depends(principal),
        svc=Depends(service),
    ):
        return svc.inventory.stock(p, page, page_size, search, raw=True)

    @router.get("/inventory/workspace")
    def stock_workspace(
        kind: Literal["medicine", "consumable", "device"] = "medicine",
        search: str = Query("", max_length=250),
        status: Literal["all", "available", "expiring", "out"] = "all",
        page: int = Query(1, ge=1, le=100000),
        page_size: int = Query(20, ge=1, le=100),
        p=Depends(principal),
        svc=Depends(service),
    ):
        return StockWorkspace(svc).listing(p, kind, search, status, page, page_size)

    @router.get("/inventory/workspace/{kind}/{target}")
    def stock_detail(
        kind: Literal["medicine", "consumable", "device"],
        target: str,
        page: int = Query(1, ge=1, le=100000),
        movement_page: int = Query(1, ge=1, le=100000),
        issue_page: int = Query(1, ge=1, le=100000),
        p=Depends(principal),
        svc=Depends(service),
    ):
        return StockWorkspace(svc).detail(p, kind, target, page, movement_page, issue_page)

    app.include_router(router)
