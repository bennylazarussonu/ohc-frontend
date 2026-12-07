"""Versioned access editing and legacy-flag compatibility, always within the caller's tenant."""

from fastapi import HTTPException

from .access_control import (
    ROUTINE_PROCUREMENT,
    access_snapshot,
    catalogue,
    effective_permissions,
    is_configured,
    validate_configuration,
)


def access_details(service, principal, target, organisation_id=None):
    from .service import oid

    if organisation_id is not None:
        org_id = service.platform_organisation_lock(principal, organisation_id)
    else:
        if principal["membership"]["role"] != "ADMIN":
            raise HTTPException(403, "Administrator access required")
        org_id = principal["membership"]["organisation_id"]
    member = service.db.memberships.find_one({"user_id": oid(target), "organisation_id": org_id})
    user = service.db.users.find_one({"_id": oid(target)})
    if not member or not user:
        raise HTTPException(404, "User not found")
    org = service.db.organisations.find_one({"_id": org_id})
    access = access_snapshot(member, org)
    return {
        "user": {
            key: str(user["_id"]) if key == "id" else member["role"] if key == "role" else user[key]
            for key in ["id", "name", "username", "role"]
        },
        "version": access["version"],
        "profile_id": access["profile_id"],
        "overrides": member.get("access_overrides", {}),
        "effective_permissions": access["permissions"],
        **catalogue(member, org),
    }


def prepare_changes(member, org, changes):
    changes = dict(changes)
    explicit = "access_profile" in changes
    role = changes.get("role", member["role"])
    before = dict(member)
    if role != member["role"] and not explicit:
        changes.update(access_profile=None, access_overrides={}, access_legacy=None)
    if explicit:
        if changes.pop("access_version") != member.get("access_version", 1):
            raise HTTPException(
                409, "Access changed while this screen was open. Reload and review the latest permissions."
            )
        before["role"] = role
        settings = validate_configuration(before, org, changes["access_profile"], changes["access_overrides"])
        changes.update(settings)
        changes["access_legacy"] = member.get("access_legacy") or {
            "procurement_enabled": member.get("procurement_enabled", False),
            "procurement_approver": member.get("procurement_approver", False),
        }
    elif is_configured(member) and any(
        key in changes for key in ["procurement_enabled", "procurement_approver"]
    ):
        overrides = dict(member.get("access_overrides", {}))
        if "procurement_enabled" in changes:
            overrides.update({key: changes["procurement_enabled"] for key in ROUTINE_PROCUREMENT})
        if "procurement_approver" in changes:
            overrides["procurement:approve"] = changes["procurement_approver"]
        changes["access_overrides"] = overrides
    if explicit or any(
        key in changes for key in ["role", "active", "procurement_enabled", "procurement_approver"]
    ):
        changes["access_version"] = member.get("access_version", 1) + 1
    updated = {**member, **changes}
    if is_configured(updated) or explicit:
        rights = effective_permissions(updated, org)
        changes["procurement_enabled"] = role == "EMPLOYEE" and bool(rights & ROUTINE_PROCUREMENT)
        changes["procurement_approver"] = "procurement:approve" in rights
        if not is_configured(updated) and updated.get("access_legacy"):
            changes["procurement_enabled"] = role == "EMPLOYEE" and bool(
                updated["access_legacy"]["procurement_enabled"]
            )
            changes["procurement_approver"] = role in ("ADMIN", "EMPLOYEE") and bool(
                updated["access_legacy"]["procurement_approver"]
            )
    return changes


def configured_permissions(member, org):
    rights = effective_permissions(member, org)
    if rights & {"orders:confirm", "invoices:verify", "stock:receive", "quotations:write", "invoices:upload"}:
        rights.add("procurement:manage")
    rights.add("organisation:read")
    return sorted(rights)
