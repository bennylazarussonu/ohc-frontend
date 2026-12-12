from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Query, Request, Response

from .adjustment_schemas import StockAdjustmentCreate
from .adjustments import Adjustments
from .balance_schemas import BalanceQuery
from .balances import Balances
from .clinical_dependencies import clinical_dependencies
from .dispense_return_schemas import PrescriptionReturn
from .dispense_returns import PrescriptionReturns
from .dispensing_schemas import DirectDispense, DispenseSearch
from .excess_stock import ExcessCount, ExcessDecision, ExcessStock
from .exports import MIME_XLSX
from .inventory import public_batch
from .prescription_fill_schemas import PrescriptionFill, PrescriptionSearch, PrescriptionTarget
from .stock_counts import StockCountCreate, StockCounts
from .stock_reports import StockReportQuery, StockReports
from .verification_schemas import StockVerificationCreate
from .verifications import Verifications


def mount_dispensing(app, settings):
    router = APIRouter(prefix="/api/v1/organisation/dispensing", tags=["dispensing"])
    service, principal, csrf = clinical_dependencies(settings)

    @router.get('/reconciliation/counts')
    def count_history(page: int = Query(1, ge=1), p=Depends(principal), svc=Depends(service)):
        return StockCounts(svc).list(p, page)

    @router.get('/reconciliation/counts/{target}')
    def saved_count(target: str, p=Depends(principal), svc=Depends(service)):
        return StockCounts(svc).get(p, target)

    @router.post('/reconciliation/counts', status_code=201, dependencies=[Depends(csrf)])
    def save_count(data: StockCountCreate, request: Request, p=Depends(principal), svc=Depends(service)):
        return StockCounts(svc).create(p, data, request.state.request_id)

    @router.get('/reconciliation/excess')
    def excess_requests(page: int = Query(1, ge=1), status: Literal['Pending', 'Approved', 'Rejected', 'All'] = 'Pending', p=Depends(principal), svc=Depends(service)):
        return ExcessStock(svc).list(p, page, status)

    @router.post('/reconciliation/excess', status_code=201, dependencies=[Depends(csrf)])
    def request_excess(data: ExcessCount, request: Request, p=Depends(principal), svc=Depends(service)):
        return ExcessStock(svc).create(p, data, request.state.request_id)

    @router.post('/reconciliation/excess/{target}/decision', dependencies=[Depends(csrf)])
    def decide_excess(target: str, data: ExcessDecision, request: Request, p=Depends(principal), svc=Depends(service)):
        return ExcessStock(svc).decide(p, target, data, request.state.request_id)

    @router.get("/reconciliation/stock")
    def reconciliation_stock(
        page: int = Query(1, ge=1, le=100000),
        page_size: int = Query(20, ge=1, le=100),
        search: str = Query("", max_length=250),
        p=Depends(principal),
        svc=Depends(service),
    ):
        return Adjustments(svc).stock(p, page, page_size, search)

    @router.post("/reconciliation", status_code=201, dependencies=[Depends(csrf)])
    def reconcile_stock(
        data: StockAdjustmentCreate, request: Request, p=Depends(principal), svc=Depends(service)
    ):
        return Adjustments(svc).create(p, data, request.state.request_id)

    @router.get("/reconciliation/{target}")
    def stock_adjustment(target: str, p=Depends(principal), svc=Depends(service)):
        return Adjustments(svc).get(p, target)

    @router.get("/stock")
    def stock(
        page: int = Query(1, ge=1, le=100000),
        page_size: int = Query(10, ge=1, le=100),
        search: str = Query("", max_length=250),
        p=Depends(principal),
        svc=Depends(service),
    ):
        return svc.dispensing.stock(p, page, page_size, search)

    @router.get("/stock/{target}")
    def batch(target: str, p=Depends(principal), svc=Depends(service)):
        return public_batch(svc.dispensing.batch(p, target))

    @router.post("", status_code=201, dependencies=[Depends(csrf)])
    def create(data: DirectDispense, request: Request, p=Depends(principal), svc=Depends(service)):
        return svc.dispensing.create(p, data, request.state.request_id)

    @router.post("/history/search", dependencies=[Depends(csrf)])
    def history(data: DispenseSearch, p=Depends(principal), svc=Depends(service)):
        return svc.dispensing.history(p, data)

    @router.post("/prescriptions/search", dependencies=[Depends(csrf)])
    def prescriptions(data: PrescriptionSearch, p=Depends(principal), svc=Depends(service)):
        return svc.prescription_fills.search(p, data)

    @router.get("/prescriptions/{target}")
    def prescription(target: str, p=Depends(principal), svc=Depends(service)):
        return svc.prescription_fills.preview(p, target)

    @router.post("/prescriptions/{target}/fill", status_code=201, dependencies=[Depends(csrf)])
    def fill_prescription(
        target: str, data: PrescriptionFill, request: Request, p=Depends(principal), svc=Depends(service)
    ):
        return svc.prescription_fills.fill(p, target, data, request.state.request_id)

    @router.post("/prescriptions/{target}/target", dependencies=[Depends(csrf)])
    def prescription_target(
        target: str, data: PrescriptionTarget, request: Request, p=Depends(principal), svc=Depends(service)
    ):
        return svc.prescription_fills.set_target(p, target, data, request.state.request_id)

    @router.get("/balance-sheet/locations")
    def report_locations(p=Depends(principal), svc=Depends(service)):
        return {"items": StockReports(svc).locations(p)}

    @router.get("/balance-sheet/location-report")
    def location_report(data: Annotated[StockReportQuery, Query()], p=Depends(principal), svc=Depends(service)):
        return StockReports(svc).report(p, data)

    @router.post("/balance-sheet", dependencies=[Depends(csrf)])
    def balance_sheet(data: BalanceQuery, p=Depends(principal), svc=Depends(service)):
        return Balances(svc).report(p, data)

    @router.post("/balance-sheet/export", dependencies=[Depends(csrf)])
    def balance_export(data: BalanceQuery, p=Depends(principal), svc=Depends(service)):
        payload = Balances(svc).report(p, data, export=True)
        name = (
            f"Balance_Sheet_{data.date_from}.xlsx"
            if data.mode == "date"
            else f"Balance_Range_{data.date_from}_to_{data.date_to}.xlsx"
        )
        return Response(
            payload, media_type=MIME_XLSX, headers={"Content-Disposition": f'attachment; filename="{name}"'}
        )

    @router.get("/verification")
    def verifications(
        status: Literal["UNVERIFIED", "VERIFIED", "DISPUTE"] = "UNVERIFIED",
        page: int = Query(1, ge=1, le=100000),
        page_size: int = Query(20, ge=1, le=100),
        p=Depends(principal),
        svc=Depends(service),
    ):
        return Verifications(svc).list(p, status, page, page_size)

    @router.post("/verification/{target}", status_code=201, dependencies=[Depends(csrf)])
    def verify_stock(
        target: str,
        data: StockVerificationCreate,
        request: Request,
        p=Depends(principal),
        svc=Depends(service),
    ):
        return Verifications(svc).create(p, target, data, request.state.request_id)

    @router.get("/{target}/returns")
    def return_details(target: str, p=Depends(principal), svc=Depends(service)):
        return PrescriptionReturns(svc).preview(p, target)

    @router.post("/{target}/returns", status_code=201, dependencies=[Depends(csrf)])
    def return_unused(target: str, data: PrescriptionReturn, request: Request, p=Depends(principal), svc=Depends(service)):
        return PrescriptionReturns(svc).create(p, target, data, request.state.request_id)

    @router.get("/{target}")
    def record(target: str, p=Depends(principal), svc=Depends(service)):
        return svc.dispensing.get(p, target)

    app.include_router(router)
