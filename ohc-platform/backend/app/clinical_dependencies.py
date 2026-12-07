"""Organisation cookie, CSRF and first-password rules for clinical routers."""

import secrets

from fastapi import Depends, HTTPException, Request

from .documents import request_context
from .security import cookie_name


def clinical_dependencies(settings):
    def service(request: Request):
        return request.app.state.service

    def principal(request: Request, svc=Depends(service)):
        request_context.get()["path"] = request.scope["route"].path
        p = svc.principal("organisation", request.cookies.get(cookie_name("organisation")))
        request.state.principal = p
        request_context.get()["session_id"] = str(p["session_id"])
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
            or not token.isascii()
            or not cookie.isascii()
            or not secrets.compare_digest(cookie, token)
        ):
            raise HTTPException(403, "Refresh the page and try again")

    return service, principal, csrf
