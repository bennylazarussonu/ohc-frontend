import asyncio
import logging
import secrets
import threading
import time
from contextlib import asynccontextmanager
from uuid import uuid4

from fastapi import APIRouter, Depends, FastAPI, HTTPException, Query, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import AwareDatetime
from pymongo.errors import PyMongoError
from starlette.concurrency import run_in_threadpool

from .config import Settings, get_settings
from .database import connect
from .documents import RequestEventDocument, persisted, request_context
from .maintenance import medicine_expiry_loop, worker_expiry_loop
from .module_access import enforce_modules
from .request_metadata import capture_request
from .schemas import (
    DoctorCreate,
    DoctorCreated,
    DoctorSelfSave,
    Login,
    NotificationCreate,
    NotificationPage,
    NotificationUpdate,
    Organisation,
    OrganisationCreate,
    OrganisationDirectoryPage,
    OrganisationModuleFilter,
    OrganisationStatusFilter,
    OrganisationUpdate,
    PasswordChange,
    PasswordReset,
    PlatformOrganisation,
    PlatformUserCreate,
    PublicDoctor,
    PublicNotification,
    PublicUser,
    StaffCreate,
    UserCreate,
    UserUpdate,
)
from .security import cookie_name, new_token
from .service import Service, now, oid, org_public
from .worker_schemas import (
    PublicWorker,
    WorkerCreate,
    WorkerPage,
    WorkerSearch,
    WorkerUpdate,
    WorkerValidityFilter,
)
from .workspaces import CATALOGUE, ModuleWorkspace, workspace


class LoginLimiter:
    def __init__(self, limit):
        self.limit, self.entries, self.lock = limit, {}, threading.Lock()

    def check(self, key):
        with self.lock:
            stamp = time.monotonic()
            self.entries = {k: v for k, v in self.entries.items() if v[0] > stamp - 300}
            start, count = self.entries.get(key, (stamp, 0))
            if count >= self.limit:
                raise HTTPException(
                    429,
                    "Too many sign-in attempts. Try again in five minutes.",
                    headers={"Retry-After": "300"},
                )
            if len(self.entries) >= 10000 and key not in self.entries:
                raise HTTPException(429, "Sign-in is busy. Please try again shortly.")
            self.entries[key] = (start, count + 1)


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or get_settings()

    @asynccontextmanager
    async def lifespan(app):
        client, db = connect(settings)
        app.state.service = Service(client, db, settings)
        stop = asyncio.Event()
        expiry_task = (
            asyncio.create_task(worker_expiry_loop(app.state.service, stop))
            if settings.worker_expiry_enabled
            else None
        )
        medicine_task = (
            asyncio.create_task(medicine_expiry_loop(app.state.service, stop))
            if settings.medicine_expiry_enabled
            else None
        )
        try:
            yield
        finally:
            stop.set()
            if expiry_task:
                await expiry_task
            if medicine_task:
                await medicine_task
            client.close()

    app = FastAPI(
        title="OHC Healthcare Platform",
        version="0.1.0",
        lifespan=lifespan,
        dependencies=[Depends(enforce_modules)],
    )
    limiter = LoginLimiter(settings.login_limit)
    from .identity_capture import mount_identity_capture
    mount_identity_capture(app, settings)

    @app.middleware("http")
    async def request_metadata(request, call_next):
        request.state.request_id = str(uuid4())
        started = time.perf_counter()
        status = 500
        context_token = request_context.set(capture_request(request))
        try:
            response = await call_next(request)
            status = response.status_code
        finally:
            path = request.url.path
            if path.startswith(("/api/v1/platform/", "/api/v1/organisation/")):
                principal = getattr(request.state, "principal", {})
                membership = principal.get("membership", {})
                context = request_context.get()
                event = persisted(
                    RequestEventDocument,
                    timestamp=now(),
                    request_id=request.state.request_id,
                    source_app="platform" if path.startswith("/api/v1/platform/") else "organisation",
                    organisation_id=membership.get("organisation_id"),
                    actor_id=principal.get("user", {}).get("_id"),
                    actor_role=membership.get("role")
                    or ("SUPERADMIN" if principal.get("audience") == "platform" else None),
                    method=request.method,
                    route=getattr(request.scope.get("route"), "path", path)[:512],
                    status_code=status,
                    duration_ms=round((time.perf_counter() - started) * 1000, 3),
                    client_ip=context.get("client_ip"),
                    user_agent=context.get("user_agent"),
                    request=context,
                )
                try:
                    await run_in_threadpool(request.app.state.service.db.request_events.insert_one, event)
                except PyMongoError:
                    # Business audit is transactional; passive request analytics must not repeat a committed mutation.
                    logging.getLogger("ohc.analytics").error(
                        "Request analytics write failed", extra={"request_id": request.state.request_id}
                    )
            request_context.reset(context_token)
        response.headers["X-Request-ID"] = request.state.request_id
        response.headers["Cache-Control"] = "no-store"
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["Referrer-Policy"] = "same-origin"
        return response

    @app.exception_handler(RequestValidationError)
    async def validation_error(request, exc):
        # Pydantic's raw errors may include the submitted password.
        errors = [
            {"field": ".".join(str(x) for x in e["loc"] if x != "body"), "message": e["msg"]}
            for e in exc.errors()
        ]
        return JSONResponse(
            status_code=422, content={"detail": "Please check the highlighted fields", "errors": errors}
        )

    @app.exception_handler(PyMongoError)
    async def database_error(request, exc):
        return JSONResponse(
            status_code=503, content={"detail": "Database temporarily unavailable. Please try again."}
        )

    @app.get("/api/v1/health/live")
    def liveness():
        return {"status": "ok"}

    @app.get("/api/v1/health/ready")
    def readiness(request: Request):
        request.app.state.service.db.command("ping")
        return {"status": "ready"}

    def mount(audience):
        router = APIRouter(prefix=f"/api/v1/{audience}", tags=[audience])
        csrf_cookie = f"ohc_{audience}_csrf"

        def service(request: Request):
            return request.app.state.service

        def csrf_check(request: Request):
            origin = request.headers.get("origin")
            if origin != settings.origin(audience):
                raise HTTPException(403, "Request origin is not allowed")
            cookie = request.cookies.get(csrf_cookie, "")
            token = request.headers.get("x-csrf-token", "")
            if not cookie or len(token) > 128 or not secrets.compare_digest(cookie, token):
                raise HTTPException(403, "Refresh the page and try again")

        def principal(request: Request, svc=Depends(service)):
            request_context.get()["path"] = getattr(request.scope.get("route"), "path", request.url.path)
            p = svc.principal(audience, request.cookies.get(cookie_name(audience)))
            request.state.principal = p
            request_context.get()["session_id"] = str(p["session_id"])
            return p

        def ready_principal(p=Depends(principal)):
            if p["user"]["must_change_password"]:
                raise HTTPException(403, "Change your temporary password before continuing")
            return p

        def admin(p=Depends(ready_principal)):
            if audience == "organisation" and p["membership"]["role"] != "ADMIN":
                raise HTTPException(403, "Administrator access required")
            return p

        @router.get("/auth/csrf")
        def csrf(request: Request, response: Response):
            existing = request.cookies.get(csrf_cookie, "")
            token = (
                existing
                if len(existing) == 64 and all(c.isalnum() or c in "-_" for c in existing)
                else new_token()
            )
            response.set_cookie(
                csrf_cookie,
                token,
                httponly=True,
                secure=settings.cookie_secure,
                samesite="lax",
                path=f"/api/v1/{audience}",
            )
            return {"csrf_token": token}

        @router.post("/auth/login", dependencies=[Depends(csrf_check)])
        def login(data: Login, request: Request, response: Response, svc=Depends(service)):
            # Only trust the ASGI peer. VPS proxy does not forward arbitrary client IP headers.
            limiter.check((audience, request.client.host if request.client else "unknown"))
            token, snapshot = svc.login(audience, data.username, data.password, request.state.request_id)
            response.set_cookie(
                cookie_name(audience),
                token,
                httponly=True,
                secure=settings.cookie_secure,
                samesite="lax",
                max_age=settings.session_hours * 3600,
                path=f"/api/v1/{audience}",
            )
            return snapshot

        @router.get("/auth/me")
        def me(p=Depends(principal), svc=Depends(service)):
            return svc.snapshot(p)

        @router.post("/auth/logout", status_code=204, dependencies=[Depends(csrf_check)])
        def logout(request: Request, response: Response, p=Depends(principal), svc=Depends(service)):
            svc.logout(p, request.state.request_id)
            response.delete_cookie(
                cookie_name(audience),
                path=f"/api/v1/{audience}",
                secure=settings.cookie_secure,
                httponly=True,
                samesite="lax",
            )

        @router.post("/auth/change-password", status_code=204, dependencies=[Depends(csrf_check)])
        def password(
            data: PasswordChange,
            request: Request,
            response: Response,
            p=Depends(principal),
            svc=Depends(service),
        ):
            svc.change_password(p, data.current_password, data.new_password, request.state.request_id)
            response.delete_cookie(
                cookie_name(audience),
                path=f"/api/v1/{audience}",
                secure=settings.cookie_secure,
                httponly=True,
                samesite="lax",
            )

        @router.get("/audit")
        def audit(
            page: int = Query(1, ge=1, le=100000),
            page_size: int = Query(20, ge=1, le=100),
            action: str | None = Query(None, max_length=100),
            date_from: AwareDatetime | None = None,
            date_to: AwareDatetime | None = None,
            p=Depends(admin),
            svc=Depends(service),
        ):
            if date_from and date_to and date_from > date_to:
                raise HTTPException(422, "The start date must be before the end date")
            return svc.list_audit(p, page, page_size, action, date_from, date_to)

        if audience == "platform":
            from .pharmacy_schemas import PartnershipInput

            @router.get("/pharmacy/candidates")
            def pharmacy_candidates(
                organisation_id: str,
                search: str = Query("", max_length=120),
                p=Depends(admin),
                svc=Depends(service),
            ):
                target = svc.platform_organisation_lock(p, organisation_id)
                organisation = svc.db.organisations.find_one({"_id": target})
                other_mode = "commercial" if organisation.get("pharmacy_mode") == "internal" else "internal"
                query = {
                    "_id": {"$ne": target},
                    "active": True,
                    "pharmacy_mode": other_mode,
                    "modules": {"$all": ["pharmacy"] if other_mode == "commercial" else ["pharmacy", "ohc"]},
                }
                if search:
                    import re

                    query["name"] = {"$regex": re.escape(search), "$options": "i"}
                return {
                    "items": [
                        {"id": str(row["_id"]), "name": row["name"]}
                        for row in svc.db.organisations.find(query).sort("name", 1).limit(20)
                    ]
                }

            @router.get("/pharmacy/partners")
            def pharmacy_partners(organisation_id: str, p=Depends(admin), svc=Depends(service)):
                return svc.pharmacy.platform_partners(p, organisation_id)

            @router.post("/pharmacy/partners", dependencies=[Depends(csrf_check)])
            def pharmacy_partner(
                data: PartnershipInput, request: Request, p=Depends(admin), svc=Depends(service)
            ):
                return svc.pharmacy.save_partner(p, data, request.state.request_id)

            @router.get("/organisations/{target}", response_model=PlatformOrganisation)
            def organisation_details(target: str, p=Depends(admin), svc=Depends(service)):
                org = svc.db.organisations.find_one({"_id": oid(target)})
                if not org:
                    raise HTTPException(404, "Organisation not found")
                return {**org_public(org), "organisation_login_url": settings.organisation_origin}

            @router.get("/organisations", response_model=OrganisationDirectoryPage)
            def organisations(
                page: int = Query(1, ge=1, le=100000),
                page_size: int = Query(20, ge=1, le=100),
                search: str = Query("", max_length=120),
                status: OrganisationStatusFilter = "all",
                module: OrganisationModuleFilter = "all",
                p=Depends(admin),
                svc=Depends(service),
            ):
                return svc.list_organisations(page, page_size, search, status=status, module=module)

            @router.post(
                "/organisations",
                response_model=PlatformOrganisation,
                status_code=201,
                dependencies=[Depends(csrf_check)],
            )
            def create_org(
                data: OrganisationCreate, request: Request, p=Depends(admin), svc=Depends(service)
            ):
                return {
                    **svc.create_organisation(p, data, request.state.request_id),
                    "organisation_login_url": settings.organisation_origin,
                }

            @router.get("/organisations/{organisation_id}/users")
            def platform_users(
                organisation_id: str,
                page: int = Query(1, ge=1, le=100000),
                page_size: int = Query(20, ge=1, le=100),
                search: str = Query("", max_length=120),
                p=Depends(admin),
                svc=Depends(service),
            ):
                return svc.list_users(p, page, page_size, search, organisation_id=organisation_id)

            @router.post(
                "/organisations/{organisation_id}/users",
                status_code=201,
                response_model=PublicUser,
                dependencies=[Depends(csrf_check)],
            )
            def platform_create_user(
                organisation_id: str,
                data: PlatformUserCreate,
                request: Request,
                p=Depends(admin),
                svc=Depends(service),
            ):
                return svc.create_user(p, data, request.state.request_id, organisation_id=organisation_id)

            @router.get('/organisations/{organisation_id}/users/{target}/access')
            def platform_user_access(organisation_id: str, target: str, p=Depends(admin), svc=Depends(service)):
                from .staff_access import access_details
                return access_details(svc, p, target, organisation_id=organisation_id)

            @router.patch(
                "/organisations/{organisation_id}/users/{target}",
                response_model=PublicUser,
                dependencies=[Depends(csrf_check)],
            )
            def platform_update_user(
                organisation_id: str,
                target: str,
                data: UserUpdate,
                request: Request,
                p=Depends(admin),
                svc=Depends(service),
            ):
                changes = data.model_dump(exclude_none=True)
                if not changes:
                    raise HTTPException(422, "Provide an account change")
                return svc.update_user(
                    p, target, changes, request.state.request_id, organisation_id=organisation_id
                )

            @router.post(
                "/organisations/{organisation_id}/users/{target}/reset-password",
                status_code=204,
                dependencies=[Depends(csrf_check)],
            )
            def platform_reset_password(
                organisation_id: str,
                target: str,
                data: PasswordReset,
                request: Request,
                p=Depends(admin),
                svc=Depends(service),
            ):
                svc.reset_password(
                    p, target, data.password, request.state.request_id, organisation_id=organisation_id
                )

            @router.post(
                "/organisations/{organisation_id}/doctors",
                status_code=201,
                response_model=DoctorCreated,
                dependencies=[Depends(csrf_check)],
            )
            def platform_create_doctor(
                organisation_id: str,
                data: DoctorCreate,
                request: Request,
                p=Depends(admin),
                svc=Depends(service),
            ):
                return svc.doctors.create(p, data, request.state.request_id, organisation_id=organisation_id)

            @router.patch(
                "/organisations/{target}", response_model=Organisation, dependencies=[Depends(csrf_check)]
            )
            def update_org(
                target: str,
                data: OrganisationUpdate,
                request: Request,
                p=Depends(admin),
                svc=Depends(service),
            ):
                changes = data.model_dump(exclude_none=True)
                if not changes:
                    raise HTTPException(422, "Provide an organisation change")
                return svc.update_organisation(p, target, changes, request.state.request_id)
        else:

            @router.get("/workspaces")
            def enabled_workspaces(p=Depends(ready_principal)):
                return {
                    "items": [
                        workspace(p, module) for module in CATALOGUE if module in p["organisation"]["modules"]
                    ]
                }

            @router.get("/workspaces/{module}", response_model=ModuleWorkspace)
            def module_workspace(module: str, p=Depends(ready_principal)):
                return workspace(p, module)

            @router.get("/notifications", response_model=NotificationPage)
            def notifications(
                page: int = Query(1, ge=1, le=100000),
                page_size: int = Query(20, ge=1, le=100),
                p=Depends(ready_principal),
                svc=Depends(service),
            ):
                return svc.announcements.list(p, page, page_size)

            @router.get("/notifications/count")
            def notification_count(p=Depends(ready_principal), svc=Depends(service)):
                return svc.announcements.count(p)

            @router.post(
                "/notifications",
                status_code=201,
                response_model=PublicNotification,
                dependencies=[Depends(csrf_check)],
            )
            def publish_notification(
                data: NotificationCreate, request: Request, p=Depends(admin), svc=Depends(service)
            ):
                return svc.announcements.create(p, data, request.state.request_id)

            @router.patch(
                "/notifications/{target}",
                response_model=PublicNotification,
                dependencies=[Depends(csrf_check)],
            )
            def update_notification(
                target: str,
                data: NotificationUpdate,
                request: Request,
                p=Depends(admin),
                svc=Depends(service),
            ):
                return svc.announcements.mutate(
                    p, target, request.state.request_id, data.model_dump(exclude_none=True)
                )

            @router.delete("/notifications/{target}", status_code=204, dependencies=[Depends(csrf_check)])
            def delete_notification(target: str, request: Request, p=Depends(admin), svc=Depends(service)):
                svc.announcements.mutate(p, target, request.state.request_id)

            @router.get("/organisation", response_model=Organisation)
            def organisation(p=Depends(ready_principal)):
                return org_public(p["organisation"])

            @router.get("/users")
            def users(
                page: int = Query(1, ge=1, le=100000),
                page_size: int = Query(20, ge=1, le=100),
                search: str = Query("", max_length=120),
                p=Depends(admin),
                svc=Depends(service),
            ):
                return svc.list_users(p, page, page_size, search)

            @router.get("/workers", response_model=WorkerPage)
            def workers(
                page: int = Query(1, ge=1, le=100000),
                page_size: int = Query(10, ge=1, le=100),
                contractor: str = Query("", max_length=160),
                validity: WorkerValidityFilter = "all",
                p=Depends(ready_principal),
                svc=Depends(service),
            ):
                return svc.workers.list(p, page, page_size, contractor=contractor, validity=validity)

            @router.post("/workers/search", response_model=WorkerPage, dependencies=[Depends(csrf_check)])
            def search_workers(data: WorkerSearch, p=Depends(ready_principal), svc=Depends(service)):
                return svc.workers.list(p, data.page, data.page_size, data.search, data.contractor, data.validity)

            @router.get("/workers/contractors")
            def worker_contractors(
                search: str = Query("", max_length=160),
                page: int = Query(1, ge=1, le=100000),
                page_size: int = Query(20, ge=1, le=100),
                p=Depends(ready_principal), svc=Depends(service),
            ):
                from .worker_contractors import contractor_suggestions
                return contractor_suggestions(svc, p, search, page, page_size)

            @router.get("/workers/designations")
            def worker_designations(
                search: str = Query("", max_length=120),
                page: int = Query(1, ge=1, le=100000),
                page_size: int = Query(20, ge=1, le=100),
                p=Depends(ready_principal), svc=Depends(service),
            ):
                from .worker_contractors import designation_suggestions
                return designation_suggestions(svc, p, search, page, page_size)

            @router.get("/workers/{target}", response_model=PublicWorker)
            def worker(target: str, p=Depends(ready_principal), svc=Depends(service)):
                from .workers import public

                return public(svc.workers.get(p, target))

            @router.post(
                "/workers", status_code=201, response_model=PublicWorker, dependencies=[Depends(csrf_check)]
            )
            def create_worker(
                data: WorkerCreate, request: Request, p=Depends(ready_principal), svc=Depends(service)
            ):
                return svc.workers.create(p, data, request.state.request_id)

            @router.patch(
                "/workers/{target}", response_model=PublicWorker, dependencies=[Depends(csrf_check)]
            )
            def update_worker(
                target: str, data: WorkerUpdate, request: Request, p=Depends(ready_principal), svc=Depends(service)
            ):
                return svc.workers.update(p, target, data, request.state.request_id)

            @router.delete("/workers/{target}", status_code=204, dependencies=[Depends(csrf_check)])
            def delete_worker(
                target: str,
                request: Request,
                version: int = Query(..., ge=1),
                p=Depends(admin),
                svc=Depends(service),
            ):
                svc.workers.delete(p, target, version, request.state.request_id)

            @router.get("/doctors")
            def doctors(
                page: int = Query(1, ge=1, le=100000),
                page_size: int = Query(20, ge=1, le=100),
                available_only: bool = False,
                p=Depends(ready_principal),
                svc=Depends(service),
            ):
                return svc.doctors.list(p, page, page_size, available_only)

            @router.get("/doctors/me", response_model=PublicDoctor)
            def my_doctor(p=Depends(ready_principal), svc=Depends(service)):
                return svc.doctors.get(p, own=True)

            @router.put('/doctors/me', response_model=PublicDoctor, dependencies=[Depends(csrf_check)])
            def save_my_doctor(data: DoctorSelfSave, request: Request, p=Depends(admin), svc=Depends(service)):
                return svc.doctors.save_own_admin(p, data, request.state.request_id)

            @router.get("/doctors/{target}", response_model=PublicDoctor)
            def doctor(target: str, p=Depends(ready_principal), svc=Depends(service)):
                return svc.doctors.get(p, target)

            @router.post(
                "/doctors", status_code=201, response_model=DoctorCreated, dependencies=[Depends(csrf_check)]
            )
            def create_doctor(data: DoctorCreate, request: Request, p=Depends(admin), svc=Depends(service)):
                return svc.doctors.create(p, data, request.state.request_id)

            @router.post(
                "/users", status_code=201, response_model=PublicUser, dependencies=[Depends(csrf_check)]
            )
            def create_user(data: UserCreate, request: Request, p=Depends(admin), svc=Depends(service)):
                return svc.create_user(p, data, request.state.request_id)

            @router.post(
                "/staff", status_code=201, response_model=PublicUser, dependencies=[Depends(csrf_check)]
            )
            def create_staff(data: StaffCreate, request: Request, p=Depends(admin), svc=Depends(service)):
                employee = UserCreate(
                    username=data.username,
                    name=data.username,
                    password=data.password,
                    role="EMPLOYEE",
                    procurement_enabled=data.procurement_enabled,
                    procurement_approver=data.procurement_approver,
                )
                return svc.create_user(p, employee, request.state.request_id)

            @router.patch("/users/{target}", response_model=PublicUser, dependencies=[Depends(csrf_check)])
            def update_user(
                target: str, data: UserUpdate, request: Request, p=Depends(admin), svc=Depends(service)
            ):
                changes = data.model_dump(exclude_none=True)
                if not changes:
                    raise HTTPException(422, "Provide an account change")
                return svc.update_user(p, target, changes, request.state.request_id)

            @router.get('/users/{target}/access')
            def user_access(target: str, p=Depends(admin), svc=Depends(service)):
                from .staff_access import access_details
                return access_details(svc, p, target)

            @router.post(
                "/users/{target}/reset-password", status_code=204, dependencies=[Depends(csrf_check)]
            )
            def reset_password(
                target: str, data: PasswordReset, request: Request, p=Depends(admin), svc=Depends(service)
            ):
                svc.reset_password(p, target, data.password, request.state.request_id)

        app.include_router(router)

    from .clinical_measurements import mount_clinical_measurements
    from .letterhead import mount_letterhead
    from .bulist_routes import mount_bulist
    from .dashboard_routes import mount_dashboard
    from .dispensary_routes import mount_dispensary
    from .dispensing_routes import mount_dispensing
    from .expiry_routes import mount_expiry
    from .fab_routes import mount_fab
    from .stock_distribution import mount_stock_distribution
    from .fcacc_routes import mount_fcacc
    from .inventory_routes import mount_inventory
    from .supply_routes import mount_supply_tracking
    from .malaria_routes import mount_malaria
    from .medicines_routes import mount_medicines
    from .opd_routes import mount_opd
    from .pharmacy_routes import mount_pharmacy
    from .preemployment_routes import mount_preemployment
    from .renewal_routes import mount_renewals
    from .worker_bulk_routes import mount_worker_downloads
    from .worker_import_routes import mount_worker_imports
    from .worker_identity import mount_worker_identity

    # The clinical router uses the same cookie, ready-principal and CSRF rules.
    mount_clinical_measurements(app, settings)
    mount_letterhead(app, settings)
    from .wording_templates import mount_wording_templates
    mount_wording_templates(app, settings)
    mount_preemployment(app, settings)
    mount_renewals(app, settings)
    mount_fcacc(app, settings)
    mount_malaria(app, settings)
    mount_opd(app, settings)
    mount_medicines(app, settings)
    mount_bulist(app, settings)
    mount_inventory(app, settings)
    mount_dispensing(app, settings)
    mount_supply_tracking(app, settings)
    mount_dispensary(app, settings)
    mount_fab(app, settings)
    mount_stock_distribution(app, settings)
    mount_expiry(app, settings)
    mount_dashboard(app, settings)
    mount_pharmacy(app, settings)
    mount_worker_downloads(app, settings)
    mount_worker_imports(app, settings)
    mount_worker_identity(app, settings)
    mount("platform")
    mount("organisation")
    return app
