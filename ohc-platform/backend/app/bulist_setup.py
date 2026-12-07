"""Explicit BU setup: authenticate, preview by default, apply only when requested."""

from fastapi import HTTPException


def run_import(service, username, password, payload, apply=False):
    token, _ = service.login("organisation", username, password, "bu-setup")
    principal = service.principal("organisation", token)
    result = {}
    try:
        if principal["user"]["must_change_password"]:
            raise HTTPException(403, "Change your temporary password in the organisation app before setup")
        preview = service.bulist.preview(principal, payload)
        result.update(applied=False, preview=preview)
        if apply:
            result["result"] = service.bulist.import_rows(principal, payload, "bu-setup")
            result["applied"] = True
        return result
    finally:
        try:
            service.logout(principal, "bu-setup")
        except HTTPException:
            # A cleanup failure must not disguise an already committed import as an import failure.
            result["signout_warning"] = (
                "Temporary setup-session sign-out failed; the import status is unchanged."
            )
