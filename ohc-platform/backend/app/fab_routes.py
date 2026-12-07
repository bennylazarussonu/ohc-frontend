from fastapi import APIRouter, Depends, Query, Request, Response

from .clinical_dependencies import clinical_dependencies
from .exports import MIME_XLSX
from .fab import FAB
from .fab_assignment import Assignment, FABAssignment
from .fab_box_templates import FABBoxTemplates, BoxFromTemplate
from .fab_opening import FABOpening, OpeningStock
from .fab_replenishment import FABReplenishment, ReplenishmentInput, ReplenishmentAction
from .fab_replenishment_exceptions import FABReplenishmentExceptions, ExceptionReason, TransitProblem, ExceptionDecision
from .fab_excess import FABExcessDecision, FABExcessStock
from .fab_history import FABHistory
from .fab_lifecycle import FABLifecycle, BoxLifecycle
from .fab_inspections import FABInspections, InspectionPolicy, InspectionSubmit, InspectionDecision
from .fab_schemas import (
    BatchAdjustment,
    Consumption,
    DirectAllocation,
    InventoryChange,
    TemplateCreate,
    TemplateUpdate,
    VisitOperation,
    ZoneCreate,
    ZoneDetails,
    ZoneDelete,
    ZoneOperation,
)
from .fab_schemas import (
    FABHistory as HistoryQuery,
)


def mount_fab(app, settings):
    router = APIRouter(prefix="/api/v1/organisation/fab", tags=["FAB"])
    service, principal, csrf = clinical_dependencies(settings)

    @router.get('/directory')
    def box_directory(page: int = Query(1, ge=1, le=100000), page_size: int = Query(40, ge=1, le=40),
                      search: str = Query('', max_length=200),
                      attention: str = Query('all', pattern='^(all|due|pending|not_inspected|low_stock|expiring|expired|unassigned)$'),
                      location: str = Query('', max_length=300), holder: str = Query('', max_length=200),
                      sort: str = Query('attention', pattern='^(attention|code|location|holder)$'),
                      status: str = Query('active', pattern='^(active|archived|all)$'),
                      p=Depends(principal), svc=Depends(service)):
        return FABInspections(svc).directory(p, page, page_size, search, attention, location, holder, sort, status)

    @router.post('/zones/{target}/lifecycle', dependencies=[Depends(csrf)])
    def box_lifecycle(target: str, data: BoxLifecycle, request: Request, p=Depends(principal), svc=Depends(service)):
        return FABLifecycle(svc).change(p, target, data, request.state.request_id)

    @router.get('/zones/{target}/lifecycle')
    def box_lifecycle_history(target: str, p=Depends(principal), svc=Depends(service)):
        return FABLifecycle(svc).history(p, target)

    @router.get('/inspection-settings')
    def inspection_settings(p=Depends(principal), svc=Depends(service)):
        return FABInspections(svc).policy(p)

    @router.post('/inspection-settings', dependencies=[Depends(csrf)])
    def save_inspection_settings(data: InspectionPolicy, request: Request, p=Depends(principal), svc=Depends(service)):
        return FABInspections(svc).save_policy(p, data, request.state.request_id)

    @router.get('/zones/{target}/inspections')
    def inspections(target: str, p=Depends(principal), svc=Depends(service)):
        return FABInspections(svc).listing(p, target)

    @router.post('/zones/{target}/submit-inspection', dependencies=[Depends(csrf)])
    def submit_inspection(target: str, data: InspectionSubmit, request: Request, p=Depends(principal), svc=Depends(service)):
        return FABInspections(svc).submit(p, target, data, request.state.request_id)

    @router.post('/zones/{target}/inspections/{identifier}/verify', dependencies=[Depends(csrf)])
    def verify_inspection(target: str, identifier: str, data: InspectionDecision, request: Request,
                          p=Depends(principal), svc=Depends(service)):
        return FABInspections(svc).decide(p, target, identifier, data, request.state.request_id)

    @router.post('/zones/{target}/opening-stock', dependencies=[Depends(csrf)])
    def record_opening_stock(target: str, data: OpeningStock, request: Request, p=Depends(principal), svc=Depends(service)):
        return FABOpening(svc).record(p, target, data, request.state.request_id)

    @router.get('/box-template')
    def box_template(source_zone_id: str | None = Query(default=None, pattern=r'^[a-f0-9]{24}$'), p=Depends(principal), svc=Depends(service)):
        return FABBoxTemplates(svc).suggestion(p, source_zone_id)

    @router.post('/zones/from-template', status_code=201, dependencies=[Depends(csrf)])
    def create_from_template(data: BoxFromTemplate, request: Request, p=Depends(principal), svc=Depends(service)):
        return FABBoxTemplates(svc).create(p, data, request.state.request_id)

    @router.get('/replenishment-exceptions')
    def replenishment_exception_queue(p=Depends(principal), svc=Depends(service)):
        return FABReplenishmentExceptions(svc).queue(p)

    @router.get('/zones/{target}/replenishment-requests')
    def replenishments(target: str, p=Depends(principal), svc=Depends(service)):
        return FABReplenishment(svc).listing(p, target)

    @router.post('/zones/{target}/replenishment-requests', dependencies=[Depends(csrf)])
    def request_supplies(target: str, data: ReplenishmentInput, request: Request,
                         p=Depends(principal), svc=Depends(service)):
        return FABReplenishment(svc).create(p, target, data, request.state.request_id)

    @router.post('/zones/{target}/replenishment-requests/{identifier}/confirm-receipt', dependencies=[Depends(csrf)])
    def confirm_replenishment(target: str, identifier: str, data: ReplenishmentAction,
                             request: Request, p=Depends(principal), svc=Depends(service)):
        return FABReplenishment(svc).change(p,target,identifier,'confirm-receipt',data,request.state.request_id)

    @router.post('/zones/{target}/replenishment-requests/{identifier}/request-cancellation', dependencies=[Depends(csrf)])
    def request_cancellation(target: str, identifier: str, data: ExceptionReason,
                             request: Request, p=Depends(principal), svc=Depends(service)):
        return FABReplenishmentExceptions(svc).request(p,target,identifier,data,request.state.request_id,cancellation=True)

    @router.post('/zones/{target}/replenishment-requests/{identifier}/report-problem', dependencies=[Depends(csrf)])
    def report_problem(target: str, identifier: str, data: TransitProblem,
                       request: Request, p=Depends(principal), svc=Depends(service)):
        return FABReplenishmentExceptions(svc).request(p,target,identifier,data,request.state.request_id)

    @router.post('/zones/{target}/replenishment-requests/{identifier}/exception-decision', dependencies=[Depends(csrf)])
    def exception_decision(target: str, identifier: str, data: ExceptionDecision,
                           request: Request, p=Depends(principal), svc=Depends(service)):
        return FABReplenishmentExceptions(svc).decide(p,target,identifier,data,request.state.request_id)

    @router.post('/zones/{target}/replenishment-requests/{identifier}/{operation}', dependencies=[Depends(csrf)])
    def change_replenishment(target: str, identifier: str, operation: str, data: ReplenishmentAction,
                             request: Request, p=Depends(principal), svc=Depends(service)):
        return FABReplenishment(svc).change(p,target,identifier,operation,data,request.state.request_id)

    @router.get('/custodians')
    def custodians(p=Depends(principal), svc=Depends(service)):
        return FABAssignment(svc).people(p)

    @router.get('/zones/{target}/handovers')
    def box_handovers(target: str, page: int = Query(1, ge=1, le=100000), p=Depends(principal), svc=Depends(service)):
        return FABAssignment(svc).handovers(p, target, page)

    @router.post('/zones/{target}/assignment', dependencies=[Depends(csrf)])
    def assign_custodian(target: str, data: Assignment, request: Request,
                         p=Depends(principal), svc=Depends(service)):
        return FABAssignment(svc).assign(p, target, data, request.state.request_id)

    @router.get('/excess-stock')
    def excess_requests(page: int = Query(1, ge=1, le=100000),
                        status: str = Query('Pending', pattern='^(Pending|Approved|Rejected|All)$'),
                        p=Depends(principal), svc=Depends(service)):
        return FABExcessStock(svc).listing(p, page, status)

    @router.post('/zones/{target}/excess-stock/{request_id}/decision', dependencies=[Depends(csrf)])
    def excess_decision(target: str, request_id: str, data: FABExcessDecision,
                        request: Request, p=Depends(principal), svc=Depends(service)):
        return FABExcessStock(svc).decide(p, target, request_id, data, request.state.request_id)

    @router.get("/zones")
    def zones(
        page: int = Query(1, ge=1, le=100000),
        page_size: int = Query(20, ge=1, le=100),
        search: str = Query('', max_length=200),
        p=Depends(principal),
        svc=Depends(service),
    ):
        return FAB(svc).zones(p, page, page_size, search)

    @router.post('/zones/{target}/details', dependencies=[Depends(csrf)])
    def box_details(target: str, data: ZoneDetails, request: Request, p=Depends(principal), svc=Depends(service)):
        return FABAssignment(svc).details(p, target, data, request.state.request_id)

    @router.post("/zones", status_code=201, dependencies=[Depends(csrf)])
    def create_zone(data: ZoneCreate, request: Request, p=Depends(principal), svc=Depends(service)):
        return FAB(svc).create_zone(p, data, request.state.request_id)

    @router.get("/zones/{target}/inventory")
    def inventory(target: str, p=Depends(principal), svc=Depends(service)):
        result = FAB(svc).inventory(p, target)
        result['opening_stock'] = FABOpening(svc).availability(p, target)
        return result

    @router.post("/zones/{target}/templates", status_code=201, dependencies=[Depends(csrf)])
    def template(
        target: str, data: TemplateCreate, request: Request, p=Depends(principal), svc=Depends(service)
    ):
        return FAB(svc).template(p, target, data, request.state.request_id)

    @router.post("/zones/{target}/visits/open", status_code=201, dependencies=[Depends(csrf)])
    def open_visit(
        target: str, data: ZoneOperation, request: Request, p=Depends(principal), svc=Depends(service)
    ):
        return FAB(svc).visit(p, target, data, request.state.request_id)

    @router.post("/zones/{target}/visits/close", status_code=201, dependencies=[Depends(csrf)])
    def close_visit(
        target: str, data: VisitOperation, request: Request, p=Depends(principal), svc=Depends(service)
    ):
        return FAB(svc).visit(p, target, data, request.state.request_id, close=True)

    @router.post("/zones/{target}/save-inventory", status_code=201, dependencies=[Depends(csrf)])
    def save_inventory(
        target: str, data: InventoryChange, request: Request, p=Depends(principal), svc=Depends(service)
    ):
        return FAB(svc).save_inventory(p, target, data, request.state.request_id)

    @router.post("/zones/{target}/reconcile", status_code=201, dependencies=[Depends(csrf)])
    def reconcile(
        target: str, data: InventoryChange, request: Request, p=Depends(principal), svc=Depends(service)
    ):
        return FAB(svc).save_inventory(p, target, data, request.state.request_id, reconcile=True)

    @router.post("/zones/{target}/delete", status_code=201, dependencies=[Depends(csrf)])
    def delete(target: str, data: ZoneDelete, request: Request, p=Depends(principal), svc=Depends(service)):
        return FAB(svc).delete_zone(p, target, data, request.state.request_id)

    @router.post(
        "/zones/{target}/templates/{template_id}/update", status_code=201, dependencies=[Depends(csrf)]
    )
    def edit_template(
        target: str,
        template_id: str,
        data: TemplateUpdate,
        request: Request,
        p=Depends(principal),
        svc=Depends(service),
    ):
        return FAB(svc).edit_template(p, target, template_id, data, request.state.request_id)

    @router.post("/zones/{target}/allocate", status_code=201, dependencies=[Depends(csrf)])
    def allocate(
        target: str, data: DirectAllocation, request: Request, p=Depends(principal), svc=Depends(service)
    ):
        return FAB(svc).direct_allocate(p, target, data, request.state.request_id)

    @router.post("/zones/{target}/consume", status_code=201, dependencies=[Depends(csrf)])
    def consume(target: str, data: Consumption, request: Request, p=Depends(principal), svc=Depends(service)):
        return FAB(svc).consume(p, target, data, request.state.request_id)

    @router.post(
        "/zones/{target}/batches/{batch_id}/adjustment", status_code=201, dependencies=[Depends(csrf)]
    )
    def adjust(
        target: str,
        batch_id: str,
        data: BatchAdjustment,
        request: Request,
        p=Depends(principal),
        svc=Depends(service),
    ):
        return FAB(svc).adjust_batch(p, target, batch_id, data, request.state.request_id)

    @router.post("/zones/{target}/stock-count", status_code=201, dependencies=[Depends(csrf)])
    def stock_count(
        target: str, data: InventoryChange, request: Request, p=Depends(principal), svc=Depends(service)
    ):
        return FAB(svc).save_inventory(p, target, data, request.state.request_id, stock_count=True)

    @router.post("/zones/{target}/history/search", dependencies=[Depends(csrf)])
    def history(target: str, data: HistoryQuery, p=Depends(principal), svc=Depends(service)):
        return FABHistory(svc).history(p, target, data)

    @router.post("/zones/{target}/history/export", dependencies=[Depends(csrf)])
    def history_export(target: str, data: HistoryQuery, p=Depends(principal), svc=Depends(service)):
        return Response(
            FABHistory(svc).history(p, target, data, export=True),
            media_type=MIME_XLSX,
            headers={"Content-Disposition": 'attachment; filename="fab-history.xlsx"'},
        )

    @router.post("/zones/{target}/inventory/export", dependencies=[Depends(csrf)])
    def inventory_export(target: str, p=Depends(principal), svc=Depends(service)):
        return Response(
            FABHistory(svc).inventory_export(p, target),
            media_type=MIME_XLSX,
            headers={"Content-Disposition": 'attachment; filename="fab-inventory.xlsx"'},
        )

    @router.get("/zones/{target}/templates/{template_id}/central-stock")
    def central_stock(
        target: str,
        template_id: str,
        page: int = Query(1, ge=1, le=100000),
        page_size: int = Query(10, ge=1, le=100),
        search: str = Query("", max_length=250),
        p=Depends(principal),
        svc=Depends(service),
    ):
        return FAB(svc).central_stock(p, target, template_id, page, page_size, search)

    app.include_router(router)
