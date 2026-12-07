from datetime import date
from decimal import Decimal
from typing import Literal

from fastapi import APIRouter, Depends, Query, Request, Response

from .clinical_dependencies import clinical_dependencies
from .comparison_workbook import comparison_workbook
from .exports import MIME_XLSX
from .invoice_review import InvoiceVerificationInput
from .pharmacy_schemas import (
    AllocationInput,
    DraftInput,
    IndentInput,
    IOCDecisionInput,
    QuoteInput,
    RecommendationInput,
    SupplierReceiptInput,
    VersionInput,
)
from .pharmacy_stock_schemas import (
    BatchInput,
    BusinessProfile,
    InvoiceInput,
    MedicineDefaults,
    ProductInput,
    PurchaseInput,
    SupplyInput,
    VendorInput,
    VendorUpdate,
)

ItemKindFilter = Literal["all", "medicine", "consumable", "device"]


def mount_pharmacy(app, settings):
    service, principal, csrf = clinical_dependencies(settings)
    router = APIRouter(prefix="/api/v1/organisation/pharmacy", tags=["pharmacy"])

    @router.get("/purchases")
    def purchases(
        page: int = Query(1, ge=1, le=100000),
        search: str = Query("", max_length=120),
        vendor_id: str | None = Query(None, pattern=r"^[a-f0-9]{24}$"),
        p=Depends(principal),
        svc=Depends(service),
    ):
        return svc.pharmacy.purchases.listing(p, page, search, vendor_id)

    @router.get("/purchases/{target}")
    def purchase_detail(target: str, p=Depends(principal), svc=Depends(service)):
        return svc.pharmacy.purchases.detail(p, target)

    @router.post("/purchases/preview", dependencies=[Depends(csrf)])
    def purchase_preview(data: PurchaseInput, p=Depends(principal), svc=Depends(service)):
        return svc.pharmacy.purchases.preview(p, data)

    @router.post("/purchases", status_code=201, dependencies=[Depends(csrf)])
    def receive_purchase(data: PurchaseInput, request: Request, p=Depends(principal), svc=Depends(service)):
        return svc.pharmacy.purchases.receive(p, data, request.state.request_id)

    @router.get("/overview")
    def overview(p=Depends(principal), svc=Depends(service)):
        return svc.pharmacy.stock.overview(p)

    @router.get("/vendors")
    def vendors(
        page: int = Query(1, ge=1, le=100000),
        search: str = Query("", max_length=120),
        active: Literal["all", "active", "inactive"] = "all",
        p=Depends(principal),
        svc=Depends(service),
    ):
        return svc.pharmacy.vendors.listing(p, page, search, active)

    @router.post("/vendors", status_code=201, dependencies=[Depends(csrf)])
    def create_vendor(data: VendorInput, request: Request, p=Depends(principal), svc=Depends(service)):
        return svc.pharmacy.vendors.save(p, data, request.state.request_id)

    @router.patch("/vendors/{target}", dependencies=[Depends(csrf)])
    def edit_vendor(
        target: str, data: VendorUpdate, request: Request, p=Depends(principal), svc=Depends(service)
    ):
        return svc.pharmacy.vendors.save(p, data, request.state.request_id, target)

    @router.post("/supplies", status_code=201, dependencies=[Depends(csrf)])
    def create_supply(data: SupplyInput, request: Request, p=Depends(principal), svc=Depends(service)):
        return svc.pharmacy.stock.create_supply(p, data, request.state.request_id)

    @router.get("/supplies/stock")
    def supply_stock(page: int = Query(1, ge=1, le=100000), p=Depends(principal), svc=Depends(service)):
        return svc.pharmacy.stock.supply_stock(p, page)

    @router.get("/business-profile")
    def profile(p=Depends(principal), svc=Depends(service)):
        return svc.pharmacy.stock.profile(p)

    @router.patch("/business-profile", dependencies=[Depends(csrf)])
    def save_profile(data: BusinessProfile, request: Request, p=Depends(principal), svc=Depends(service)):
        return svc.pharmacy.stock.save_profile(p, data, request.state.request_id)

    @router.patch("/catalogue/{medicine_id}/defaults", dependencies=[Depends(csrf)])
    def defaults(
        medicine_id: str, data: MedicineDefaults, request: Request, p=Depends(principal), svc=Depends(service)
    ):
        return svc.pharmacy.stock.save_defaults(p, medicine_id, data, request.state.request_id)

    @router.get("/products")
    def products(
        search: str = Query("", max_length=120),
        kind: ItemKindFilter = "all",
        p=Depends(principal),
        svc=Depends(service),
    ):
        return svc.pharmacy.stock.products(p, search, kind)

    @router.post("/products", status_code=201, dependencies=[Depends(csrf)])
    def product(data: ProductInput, request: Request, p=Depends(principal), svc=Depends(service)):
        return svc.pharmacy.stock.create_product(p, data, request.state.request_id)

    @router.get("/batches")
    def batches(
        page: int = Query(1, ge=1, le=100000),
        search: str = Query("", max_length=120),
        kind: ItemKindFilter = "all",
        vendor_id: str | None = Query(None, pattern=r"^[a-f0-9]{24}$"),
        expiry: Literal["all", "expiring", "expired"] = "all",
        legacy_only: bool = False,
        p=Depends(principal),
        svc=Depends(service),
    ):
        return svc.pharmacy.stock.batches(p, page, search, kind, vendor_id, expiry, legacy_only)

    @router.post("/batches", status_code=201, dependencies=[Depends(csrf)])
    def batch(data: BatchInput, request: Request, p=Depends(principal), svc=Depends(service)):
        return svc.pharmacy.stock.receive_batch(p, data, request.state.request_id)

    @router.get("/deliveries")
    def deliveries(
        page: int = Query(1, ge=1, le=100000),
        stage: Literal["open", "all", "waiting", "correction", "verification", "ready", "partial", "completed", "attention"] = "open",
        search: str = Query("", max_length=120),
        p=Depends(principal),
        svc=Depends(service),
    ):
        from .pharmacy_deliveries import DeliveryDesk
        return DeliveryDesk(svc.pharmacy).listing(p, page, stage, search)

    @router.get("/deliveries/{target}")
    def delivery(target: str, p=Depends(principal), svc=Depends(service)):
        from .pharmacy_deliveries import DeliveryDesk
        return DeliveryDesk(svc.pharmacy).detail(p, target)

    @router.get("/orders")
    def orders(
        page: int = Query(1, ge=1, le=100000),
        status: Literal["all", "needs_invoice", "awaiting_receipt"] = "all",
        p=Depends(principal),
        svc=Depends(service),
    ):
        return svc.pharmacy.stock.orders(p, page, status)

    @router.post("/orders/{target}/supplier-invoice", status_code=201, dependencies=[Depends(csrf)])
    async def upload_supplier_invoice(
        target: str,
        request: Request,
        invoice_number: str = Query(min_length=1, max_length=80),
        invoice_date: date = Query(),
        total: Decimal = Query(gt=0, max_digits=12, decimal_places=2),
        gst_total: Decimal | None = Query(default=None, ge=0, max_digits=12, decimal_places=2),
        filename: str = Query(min_length=1, max_length=180),
        p=Depends(principal),
        svc=Depends(service),
    ):
        content_type = request.headers.get("content-type", "").split(";", 1)[0].lower()
        return svc.pharmacy.documents.upload(
            p,
            target,
            await request.body(),
            content_type,
            filename,
            invoice_number,
            invoice_date,
            total,
            gst_total,
            request.state.request_id,
        )

    @router.get("/supplier-invoices/{target}/file")
    def supplier_invoice_file(target: str, p=Depends(principal), svc=Depends(service)):
        invoice = svc.pharmacy.documents.file(p, target)
        safe_name = invoice["filename"].replace('"', "")
        return Response(
            content=invoice["content"],
            media_type=invoice["content_type"],
            headers={"Content-Disposition": f'inline; filename="{safe_name}"', "X-Content-Type-Options": "nosniff"},
        )

    @router.post("/supplier-invoices/{target}/verify", dependencies=[Depends(csrf)])
    def verify_supplier_invoice(target: str, request: Request, data: InvoiceVerificationInput | None = None,
                                p=Depends(principal), svc=Depends(service)):
        return svc.pharmacy.documents.decision(p, target, True, "", request.state.request_id,
                                              review=data.review if data else None)

    @router.post("/supplier-invoices/{target}/reject", dependencies=[Depends(csrf)])
    def reject_supplier_invoice(
        target: str,
        request: Request,
        reason: str = Query(min_length=1, max_length=500),
        p=Depends(principal),
        svc=Depends(service),
    ):
        return svc.pharmacy.documents.decision(p, target, False, reason, request.state.request_id)

    @router.post("/supplier-invoices/{target}/receive", dependencies=[Depends(csrf)])
    def receive_supplier_invoice(
        target: str, data: SupplierReceiptInput, request: Request, p=Depends(principal), svc=Depends(service)
    ):
        return svc.pharmacy.documents.receive(p, target, data, request.state.request_id)

    @router.post("/invoices/preview", dependencies=[Depends(csrf)])
    def preview_invoice(data: InvoiceInput, p=Depends(principal), svc=Depends(service)):
        return svc.pharmacy.stock.preview_invoice(p, data)

    @router.post("/invoices", status_code=201, dependencies=[Depends(csrf)])
    def invoice(data: InvoiceInput, request: Request, p=Depends(principal), svc=Depends(service)):
        return svc.pharmacy.stock.issue(p, data, request.state.request_id)

    @router.post("/invoices/{target}/receive", dependencies=[Depends(csrf)])
    def receive_invoice(target: str, request: Request, p=Depends(principal), svc=Depends(service)):
        return svc.pharmacy.stock.receive_invoice(p, target, request.state.request_id)

    @router.get("/partners")
    def partners(p=Depends(principal), svc=Depends(service)):
        return svc.pharmacy.partners(p)

    @router.get("/catalogue")
    def catalogue(
        search: str = Query("", max_length=120),
        kind: ItemKindFilter = "all",
        p=Depends(principal),
        svc=Depends(service),
    ):
        return svc.pharmacy.catalogue(p, search, kind)

    @router.get("/worklist")
    def worklist(page: int = Query(1, ge=1, le=100000), view: str = Query("all", max_length=40),
                 search: str = Query("", max_length=120), buyer_id: str | None = Query(None, max_length=24),
                 created_from: date | None = None, created_to: date | None = None,
                 p=Depends(principal), svc=Depends(service)):
        from .pharmacy_worklist import ProcurementWorklist
        return ProcurementWorklist(svc.pharmacy).listing(p, page, view, search, buyer_id, created_from, created_to)

    @router.get("/indents")
    def listing(
        page: int = Query(1, ge=1, le=100000),
        search: str = Query("", max_length=120),
        attention: bool = False,
        status: Literal["all", "sent", "ordered"] = "all",
        buyer_id: str | None = Query(None, max_length=24),
        created_from: date | None = None,
        created_to: date | None = None,
        desk: Literal["all", "indents", "quotations", "orders", "invoices"] = "all",
        p=Depends(principal),
        svc=Depends(service),
    ):
        return svc.pharmacy.listing(p, page, search, attention, status, buyer_id, created_from, created_to, desk)

    @router.post("/indents", status_code=201, dependencies=[Depends(csrf)])
    def create(data: IndentInput, request: Request, p=Depends(principal), svc=Depends(service)):
        return svc.pharmacy.create(p, data, request.state.request_id)

    @router.get("/indents/{target}")
    def detail(target: str, p=Depends(principal), svc=Depends(service)):
        return svc.pharmacy.detail(p, target)

    @router.get("/indents/{target}/comparison.xlsx")
    def export_comparison(target: str, version: int = Query(ge=1), ioc_id: str | None = Query(None, pattern=r"^[a-f0-9]{24}$"), p=Depends(principal), svc=Depends(service)):
        statement = svc.pharmacy.approvals.statement(p, target, version, ioc_id)
        return Response(comparison_workbook(statement), media_type=MIME_XLSX,
                        headers={"Content-Disposition": f'attachment; filename="{statement["code"]}-comparative-r{statement["request_revision"]}.xlsx"'})

    @router.patch("/indents/{target}", dependencies=[Depends(csrf)])
    def edit(target: str, data: DraftInput, request: Request, p=Depends(principal), svc=Depends(service)):
        return svc.pharmacy.edit(p, target, data, request.state.request_id)

    @router.post("/indents/{target}/send", dependencies=[Depends(csrf)])
    def send(target: str, data: VersionInput, request: Request, p=Depends(principal), svc=Depends(service)):
        return svc.pharmacy.send(p, target, data.version, request.state.request_id)

    @router.post("/indents/{target}/quote", dependencies=[Depends(csrf)])
    def quote(target: str, data: QuoteInput, request: Request, p=Depends(principal), svc=Depends(service)):
        return svc.pharmacy.quote(p, target, data, request.state.request_id)

    @router.post("/indents/{target}/withdraw", dependencies=[Depends(csrf)])
    def withdraw(
        target: str, data: VersionInput, request: Request, p=Depends(principal), svc=Depends(service)
    ):
        return svc.pharmacy.withdraw(p, target, data.version, request.state.request_id)

    @router.post("/indents/{target}/preview", dependencies=[Depends(csrf)])
    def preview(target: str, data: AllocationInput, p=Depends(principal), svc=Depends(service)):
        return svc.pharmacy.preview(p, target, data)

    @router.post("/indents/{target}/confirm", dependencies=[Depends(csrf)])
    def confirm(
        target: str, data: AllocationInput, request: Request, p=Depends(principal), svc=Depends(service)
    ):
        return svc.pharmacy.confirm(p, target, data, request.state.request_id)

    @router.post("/indents/{target}/recommend", dependencies=[Depends(csrf)])
    def recommend(target: str, data: RecommendationInput, request: Request, p=Depends(principal), svc=Depends(service)):
        return svc.pharmacy.approvals.recommend(p, target, data, request.state.request_id)

    @router.post("/indents/{target}/iocs/{ioc_id}/decision", dependencies=[Depends(csrf)])
    def decide_ioc(target: str, ioc_id: str, data: IOCDecisionInput, request: Request, p=Depends(principal), svc=Depends(service)):
        return svc.pharmacy.approvals.decide(p, target, ioc_id, data, request.state.request_id)

    app.include_router(router)
