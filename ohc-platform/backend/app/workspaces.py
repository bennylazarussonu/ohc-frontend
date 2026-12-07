"""Module workspace contracts; planned workflows expose no business actions/data."""

from typing import Literal

from fastapi import HTTPException
from pydantic import BaseModel

from .schemas import Module


class WorkspaceFeature(BaseModel):
    id: str
    title: str
    description: str
    status: Literal["available", "planned"]
    view: str | None = None


class ModuleWorkspace(BaseModel):
    module: Module
    name: str
    description: str
    organisation_id: str
    organisation_name: str
    features: list[WorkspaceFeature]


CATALOGUE = {
    "ohc": {
        "name": "OHC",
        "description": "Clinical care and the OHC workflows your team already uses.",
        "features": [
            {
                "id": "workers",
                "title": "Workers",
                "description": "Worker and patient register.",
                "status": "available",
                "view": "workers",
            },
            {
                "id": "opd",
                "title": "OPD & Prescription",
                "description": "Consultations and prescriptions.",
                "status": "available",
                "view": "opd",
            },
            {
                "id": "preemployment",
                "title": "Pre-Employment",
                "description": "Pre-employment examinations and reports.",
                "status": "available",
                "view": "pre-emp",
            },
            {
                "id": "renewals",
                "title": "ID Renewal",
                "description": "Worker identity renewal and clinical findings.",
                "status": "available",
                "view": "id-renew",
            },
            {
                "id": "dispensary",
                "title": "Dispensary",
                "description": "OHC dispensing, procurement and inventory.",
                "status": "available",
                "view": "dispensary",
            },
        ],
    },
    "laboratory": {
        "name": "Laboratory",
        "description": "A dedicated workspace for your organisation's laboratory services.",
        "features": [
            {
                "id": "catalogue",
                "title": "Test catalogue",
                "description": "Laboratory tests and service definitions.",
                "status": "planned",
            },
            {
                "id": "samples",
                "title": "Sample collection",
                "description": "Sample collection and tracking.",
                "status": "planned",
            },
            {
                "id": "results",
                "title": "Results and reports",
                "description": "Record results and prepare laboratory reports.",
                "status": "planned",
            },
            {
                "id": "billing",
                "title": "Laboratory billing",
                "description": "Billing for laboratory services.",
                "status": "planned",
            },
        ],
    },
    "pharmacy": {
        "name": "Pharmacy",
        "description": "A dedicated workspace for your organisation's pharmacy operations.",
        "features": [
            {
                "id": "purchasing",
                "title": "Purchasing",
                "description": "Pharmacy purchasing and suppliers.",
                "status": "planned",
            },
            {
                "id": "stock",
                "title": "Vendor stock",
                "description": "Pharmacy vendor stock and availability.",
                "status": "planned",
            },
            {
                "id": "invoices",
                "title": "Invoices",
                "description": "Pharmacy invoices and transaction records.",
                "status": "planned",
            },
            {
                "id": "dispatch",
                "title": "Dispatch",
                "description": "Prepare and track pharmacy dispatches.",
                "status": "planned",
            },
            {
                "id": "grns",
                "title": "Goods receipt notes",
                "description": "Record goods received against orders.",
                "status": "planned",
            },
        ],
    },
    "industry": {
        "name": "Industry",
        "description": "A dedicated workspace for your organisation's industry procurement and expenditure.",
        "features": [
            {
                "id": "indents",
                "title": "Indent approvals",
                "description": "Review and approve industry indents.",
                "status": "planned",
            },
            {
                "id": "quotations",
                "title": "Quotations",
                "description": "Request and compare quotations.",
                "status": "planned",
            },
            {
                "id": "orders",
                "title": "Purchase orders",
                "description": "Prepare and track purchase orders.",
                "status": "planned",
            },
            {
                "id": "expenditure",
                "title": "Expenditure",
                "description": "Review purchasing expenditure.",
                "status": "planned",
            },
        ],
    },
}


def require_module(organisation, module):
    if module not in CATALOGUE:
        raise HTTPException(404, "Module workspace not found")
    if module not in organisation["modules"]:
        raise HTTPException(
            403,
            f"{CATALOGUE[module]['name']} is not enabled for your organisation. Contact your administrator.",
            headers={"X-OHC-Module-Disabled": module},
        )


def workspace(principal, module):
    organisation = principal["organisation"]
    require_module(organisation, module)
    catalogue = CATALOGUE[module]
    if module == "pharmacy" and organisation.get("pharmacy_mode"):
        internal = organisation["pharmacy_mode"] == "internal"
        catalogue = {
            **catalogue,
            "features": [
                {
                    **feature,
                    **(
                        {
                            "title": "Indents" if internal else "Received indents",
                            "description": "Requests, private quotations and confirmed supplier orders.",
                            "status": "available",
                            "view": "pharmacy",
                        }
                        if feature["id"] == "purchasing"
                        else {}
                    ),
                }
                for feature in catalogue["features"]
            ],
        }
    return ModuleWorkspace(
        module=module,
        **catalogue,
        organisation_id=str(organisation["_id"]),
        organisation_name=organisation["name"],
    )
