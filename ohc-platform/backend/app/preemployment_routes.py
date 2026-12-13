"""Clinical routes share the organisation session policy."""

import secrets

from fastapi import APIRouter, Depends, HTTPException, Request, Response

from .documents import request_context
from .exports import MIME_XLSX
from .preemployment import public
from .preemployment_schemas import (
    BloodSave,
    CandidateCreate,
    ExaminationAction,
    ExaminationSearch,
    ExaminationSave,
    MedicalReview,
    VisionSave,
    VitalsSave,
    WorkerExaminationCreate,
)
from .security import cookie_name


def mount_preemployment(app, settings):
    router = APIRouter(prefix="/api/v1/organisation/preemployment", tags=["preemployment"])

    def service(request: Request):
        return request.app.state.service

    def principal(request: Request, svc=Depends(service)):
        request_context.get()["path"] = request.scope["route"].path
        p = svc.principal("organisation", request.cookies.get(cookie_name("organisation")))
        request.state.principal = p
        if p["user"]["must_change_password"]:
            raise HTTPException(403, "Change your temporary password before continuing")
        return p

    def csrf(request: Request):
        token = request.headers.get("x-csrf-token", "")
        cookie = request.cookies.get("ohc_organisation_csrf", "")
        if (
            request.headers.get("origin") != settings.origin("organisation")
            or not cookie
            or len(token) > 128
            or not secrets.compare_digest(cookie, token)
        ):
            raise HTTPException(403, "Refresh the page and try again")

    @router.post("/search", dependencies=[Depends(csrf)])
    def search(data: ExaminationSearch, p=Depends(principal), svc=Depends(service)):
        return svc.preemployment.list(p, data)

    @router.post("", status_code=201, dependencies=[Depends(csrf)])
    def create(data: WorkerExaminationCreate | CandidateCreate, request: Request, p=Depends(principal), svc=Depends(service)):
        return svc.preemployment.create(p, data, request.state.request_id)

    @router.post("/export", dependencies=[Depends(csrf)])
    def export(data: ExaminationSearch, p=Depends(principal), svc=Depends(service)):
        return Response(
            svc.preemployment.export(p, data),
            media_type=MIME_XLSX,
            headers={"Content-Disposition": 'attachment; filename="pre-employment.xlsx"'},
        )

    @router.get("/{target}")
    def get(target: str, p=Depends(principal), svc=Depends(service)):
        result = public(svc.preemployment.get(p, target))
        draft = svc.preemployment.classroom_prefill(p, target)
        if draft:
            result["classroom_prefill"] = draft
        return result

    @router.post("/{target}/vitals", dependencies=[Depends(csrf)])
    def vitals(target: str, data: VitalsSave, request: Request, p=Depends(principal), svc=Depends(service)):
        return svc.preemployment.change(p, target, data, "vitals", request.state.request_id)

    @router.post("/{target}/vision", dependencies=[Depends(csrf)])
    def vision(target: str, data: VisionSave, request: Request, p=Depends(principal), svc=Depends(service)):
        return svc.preemployment.change(p, target, data, "vision", request.state.request_id)

    @router.post("/{target}/examination", dependencies=[Depends(csrf)])
    def examination(target: str, data: ExaminationSave, request: Request, p=Depends(principal), svc=Depends(service)):
        return svc.preemployment.change(p, target, data, "examination", request.state.request_id)

    @router.post("/{target}/action", dependencies=[Depends(csrf)])
    def action(
        target: str, data: ExaminationAction, request: Request, p=Depends(principal), svc=Depends(service)
    ):
        return svc.preemployment.change(p, target, data, "action", request.state.request_id)

    @router.post("/{target}/finalize", dependencies=[Depends(csrf)])
    def finalize(
        target: str, data: MedicalReview, request: Request, p=Depends(principal), svc=Depends(service)
    ):
        return svc.preemployment.finalize(p, target, data, request.state.request_id)

    @router.post("/{target}/blood", dependencies=[Depends(csrf)])
    def blood(target: str, data: BloodSave, request: Request, p=Depends(principal), svc=Depends(service)):
        return svc.preemployment.blood(p, target, data, request.state.request_id)

    app.include_router(router)
