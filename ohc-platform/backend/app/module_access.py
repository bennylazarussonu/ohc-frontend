"""Current operational routes are migrated OHC workflows, including its dispensary."""

from fastapi import HTTPException, Request

from .access_control import allows, is_configured, required_permission
from .clinical_dependencies import clinical_dependencies
from .documents import request_context
from .security import cookie_name
from .workspaces import require_module

ADMINISTRATION = {"auth", "notifications", "organisation", "users", "staff", "audit", "workspaces", "pharmacy", "wording-templates"}


def needs_ohc(path):
    prefix = "/api/v1/organisation/"
    return path.startswith(prefix) and path[len(prefix) :].split("/")[0] not in ADMINISTRATION


def check_ohc(organisation, path):
    if needs_ohc(path):
        require_module(organisation, "ohc")


def enforce_modules(request: Request):
    organisation_path = request.url.path.startswith('/api/v1/organisation/')
    if not organisation_path or request.url.path.startswith('/api/v1/organisation/auth/'):
        return
    service = request.app.state.service
    if request.method not in {"GET", "HEAD", "OPTIONS"}:
        # Preserve the existing CSRF-before-auth contract for unsafe requests.
        _, _, csrf = clinical_dependencies(service.settings)
        csrf(request)
    p = service.principal("organisation", request.cookies.get(cookie_name("organisation")))
    request.state.principal = p
    request_context.get()["path"] = getattr(request.scope.get("route"), "path", request.url.path)
    request_context.get()['method'] = request.method
    check_ohc(p["organisation"], request.url.path)
    if is_configured(p['membership']):
        permission = required_permission(request_context.get()['path'], request.method)
        if permission and not allows(p, permission):
            raise HTTPException(403, 'Your account does not have permission for this action. Ask your Administrator to review Staff & access.')
