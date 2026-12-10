"""One organisation access catalogue; absent configuration preserves legacy behaviour."""

from fastapi import HTTPException

ALL = ("ADMIN", "DOCTOR", "EMPLOYEE")
CAPABILITIES = {}
GROUPS = []


def group(identifier, label, entries, workspace="ohc"):
    GROUPS.append({"id": identifier, "label": label, "workspace": workspace})
    for key, title, roles, requires in entries:
        CAPABILITIES[key] = {
            "id": key,
            "label": title,
            "roles": roles,
            "requires": requires,
            "group": identifier,
            "workspace": workspace,
        }


group(
    "workers",
    "Workers",
    [
        ("workers:read", "View workers and identity", ALL, []),
        ("workers:create", "Register workers", ALL, ["workers:read"]),
        ("workers:update", "Edit worker details", ALL, ["workers:read"]),
        ("workers:manage", "Remove workers", ("ADMIN",), ["workers:read"]),
        ("workers:import", "Bulk upload workers", ("ADMIN",), ["workers:read"]),
        ("workers:export", "Download workers", ALL, ["workers:read"]),
    ],
)
group(
    "opd",
    "OPD & prescriptions",
    [
        ("opd:read", "View own visits and worker history", ALL, ["workers:read"]),
        ("opd:reports", "View all visits and reports", ALL, ["opd:read"]),
        ("opd:create", "Register a visit", ALL, ["workers:read", "opd:read"]),
        ("opd:complete", "Complete a consultation", ALL, ["opd:read"]),
        ("opd:consult", "Open the Doctor consultation queue", ("ADMIN", "DOCTOR"), ["opd:reports"]),
        ("opd:prescribe", "Add or change prescriptions", ALL, ["opd:read", "catalogue:read"]),
        ("opd:update", "Correct saved consultations", ("ADMIN", "DOCTOR"), ["opd:read"]),
        ("opd:export", "Export OPD reports", ("ADMIN", "DOCTOR"), ["opd:reports"]),
    ],
)
group(
    "preemployment",
    "Pre-employment",
    [
        ("preemployment:read", "View candidates and reports", ALL, []),
        ("preemployment:create", "Register candidates", ALL, ["preemployment:read"]),
        (
            "preemployment:examine",
            "Record measurements and examination stations",
            ALL,
            ["preemployment:read"],
        ),
        (
            "preemployment:finalize",
            "Review fitness and register fit candidates",
            ("ADMIN", "DOCTOR"),
            ["preemployment:read", "workers:create"],
        ),
        ("preemployment:export", "Export examination reports", ALL, ["preemployment:read"]),
    ],
)
for prefix, title in [("renewals", "ID Renewal"), ("fcacc", "Competency fitness clearance")]:
    group(
        prefix,
        title,
        [
            (prefix + ":read", "View examinations and reports", ALL, ["workers:read"]),
            (prefix + ":create", "Examine and confirm a new record", ALL, [prefix + ":read"]),
            (prefix + ":update", "Correct saved examinations", ALL, [prefix + ":read"]),
            (prefix + ":export", "Export reports", ALL, [prefix + ":read"]),
        ],
    )
group(
    "malaria",
    "Malaria screening",
    [
        ("malaria:read", "View screening cards", ALL, ["workers:read"]),
        ("malaria:create", "Record screening", ALL, ["malaria:read"]),
    ],
)
group(
    "dispensing",
    "Dispensing & returns",
    [
        ("dispense:read", "View supplies and prescription balances", ALL, ["workers:read"]),
        ("dispense:create", "Dispense directly", ALL, ["dispense:read", "stock:read"]),
        (
            "dispense:fill",
            "Fill prescriptions and set intended supply quantities",
            ALL,
            ["dispense:read", "stock:read"],
        ),
        ("dispense:return", "Accept unused-medicine returns", ALL, ["dispense:read", "stock:read"]),
    ],
)
group(
    "stock",
    "Stock & medicine catalogue",
    [
        ("stock:read", "View stock, batches and expiry", ALL, []),
        ("stock:receive", "Receive goods against verified invoices", ALL, ["procurement:read", "stock:read"]),
        ("stock:verify", "Record physical stock checks", ALL, ["stock:read"]),
        ("stock:reconcile", "Reconcile and adjust stock", ALL, ["stock:read"]),
        ("stock:opening", "Record opening stock with a reason", ("ADMIN",), ["stock:read", "catalogue:read"]),
        ("catalogue:read", "View medicine catalogue", ALL, []),
        ("catalogue:create", "Add medicine definitions", ALL, ["catalogue:read"]),
        ("catalogue:manage", "Edit, archive and restore medicines", ALL, ["catalogue:read"]),
        ("catalogue:import", "Import medicine definitions", ALL, ["catalogue:read"]),
    ],
)
group(
    "fab",
    "First Aid Boxes",
    [
        ("fab:read", "View boxes, requirements and visits", ALL, []),
        ("fab:manage", "Inspect, replenish and manage boxes", ALL, ["fab:read", "stock:read"]),
        ("fab:export", "Export box stock and visit history", ALL, ["fab:read"]),
    ],
)
group(
    "procurement",
    "Indents, orders & approval",
    [
        ("procurement:read", "View indents, quotations and order documents", ALL, []),
        (
            "procurement:request",
            "Create, send, revise and withdraw indents",
            ALL,
            ["procurement:read", "catalogue:read"],
        ),
        ("procurement:recommend", "Recommend suppliers as Doctor", ("DOCTOR",), ["procurement:read"]),
        (
            "procurement:approve",
            "Approve or return IOC as Doctor or Project Manager",
            ("ADMIN", "DOCTOR", "EMPLOYEE"),
            ["procurement:read"],
        ),
        ("procurement:export", "Download comparative statements", ALL, ["procurement:read"]),
        ("orders:confirm", "Confirm IOC-approved orders", ALL, ["procurement:read"]),
        ("invoices:verify", "Verify or return original supplier invoices", ALL, ["procurement:read"]),
    ],
    "internal",
)
group(
    "pharmacy",
    "Pharmacy supply desk",
    [
        ("procurement:read", "View linked OHC indents and own orders", ALL, []),
        ("quotations:write", "Prepare and revise quotations", ("ADMIN", "EMPLOYEE"), ["procurement:read"]),
        ("invoices:upload", "Upload original invoices", ("ADMIN", "EMPLOYEE"), ["procurement:read"]),
        ("pharmacy:manage", "Manage pharmacy business details", ("ADMIN",), ["procurement:read"]),
    ],
    "commercial",
)
# procurement:read is shared by both workspaces, while its displayed group differs.
CAPABILITIES["procurement:read"]["workspace"] = "procurement"
CAPABILITIES["stock:receive"]["workspace"] = "internal"
group(
    "reports",
    "Reports & overview",
    [
        ("dashboard:read", "View the OHC dashboard", ALL, []),
        ("reports:read", "View stock balance and movement reports", ALL, []),
        ("reports:export", "Download stock reports", ALL, ["reports:read"]),
    ],
)
group(
    "administration",
    "Organisation administration",
    [
        ("users:manage", "Manage staff accounts and access", ("ADMIN",), []),
        ("doctors:manage", "Add Doctors and linked logins", ("ADMIN",), []),
        ("audit:read", "View audit history", ("ADMIN",), []),
        ("announcements:manage", "Publish organisation announcements", ("ADMIN",), []),
    ],
    "common",
)

RESERVED = {"users:manage"}
ROUTINE_PROCUREMENT = {"procurement:request", "orders:confirm", "invoices:verify", "stock:receive"}


def is_configured(member):
    return bool(member.get("access_profile") or member.get("access_overrides"))


def available(organisation):
    ohc = "ohc" in organisation.get("modules", [])
    mode = organisation.get("pharmacy_mode") if "pharmacy" in organisation.get("modules", []) else None
    result = set()
    for key, item in CAPABILITIES.items():
        space = item["workspace"]
        if (
            space == "common"
            or space == "ohc"
            and ohc
            or space == "internal"
            and ohc
            and mode == "internal"
            or space == "commercial"
            and mode == "commercial"
            or space == "procurement"
            and (mode == "commercial" or mode == "internal" and ohc)
        ):
            result.add(key)
    if not ohc:
        result.discard("doctors:manage")
    while any(not set(CAPABILITIES[key]["requires"]) <= result for key in result):
        result = {key for key in result if set(CAPABILITIES[key]["requires"]) <= result}
    return result


def allowed_for_role(permission, role):
    if permission == "opd:save":
        return role in ("ADMIN", "DOCTOR")
    return permission in CAPABILITIES and role in CAPABILITIES[permission]["roles"]


def legacy_permissions(member, organisation):
    role = member["role"]
    flags = {**member, **(member.get("access_legacy") or {})}
    rights = {key for key in available(organisation) if allowed_for_role(key, role)}
    if role != "ADMIN":
        rights -= {
            "workers:manage",
            "workers:import",
            "users:manage",
            "doctors:manage",
            "audit:read",
            "announcements:manage",
            "catalogue:manage",
            "stock:opening",
        }
    if role == "EMPLOYEE":
        rights -= {"workers:update", "opd:reports"}
    if role == "DOCTOR":
        rights -= {"orders:confirm", "invoices:verify", "stock:receive", "pharmacy:manage"}
    if role != "ADMIN" and not (role == "EMPLOYEE" and flags.get("procurement_enabled")):
        rights -= ROUTINE_PROCUREMENT
        if role == "DOCTOR" and organisation.get("pharmacy_mode") == "internal":
            rights.add("procurement:request")
        if (
            role == "EMPLOYEE"
            and not flags.get("procurement_approver")
            or organisation.get("pharmacy_mode") == "commercial"
        ):
            rights -= {"procurement:read", "procurement:export", "quotations:write", "invoices:upload"}
    if not (role == "DOCTOR" or role in ("ADMIN", "EMPLOYEE") and flags.get("procurement_approver")):
        rights.discard("procurement:approve")
    return rights & available(organisation)


def profiles(organisation):
    if organisation.get("pharmacy_mode") == "commercial" and "ohc" not in organisation.get("modules", []):
        return [
            (
                "pharmacy_admin",
                "Pharmacy Administrator",
                "Supply-desk operations and organisation management.",
                set(available(organisation)),
            ),
            (
                "pharmacy_staff",
                "Pharmacy Staff",
                "Linked OHC requests, quotations and invoice uploads.",
                {"procurement:read", "quotations:write", "invoices:upload"},
            ),
        ]
    clinical = {
        key
        for key in available(organisation)
        if key.startswith(("workers:", "opd:", "preemployment:", "renewals:", "fcacc:", "malaria:"))
    }
    storekeeper_rights = {
        "workers:read", "catalogue:read", "stock:read", "stock:verify",
        "dispense:read", "dispense:create", "dispense:fill", "dispense:return",
        "fab:read", "fab:manage", "fab:export", "reports:read", "reports:export",
    }
    common = {"dashboard:read", "catalogue:read"}
    return [
        ("fab_custodian", "First Aid Box Custodian", "View assigned boxes, request supplies and confirm receipt.", {"fab:read", "fab:export"}),
        (
            "ohc_admin",
            "OHC Administrator",
            "Enabled organisation operations, staff and access.",
            set(available(organisation)),
        ),
        (
            "doctor",
            "Doctor",
            "Consultation, examinations, prescribing and supplier recommendations.",
            clinical
            | common
            | {
                "stock:read",
                "stock:verify",
                "dispense:read",
                "dispense:create",
                "dispense:fill",
                "dispense:return",
                "fab:read",
                "fab:manage",
                "fab:export",
                "procurement:read",
                "procurement:request",
                "procurement:recommend",
                "procurement:approve",
                "procurement:export",
                "reports:read",
                "reports:export",
            },
        ),
        (
            "registration",
            "Registration / Clinical Staff",
            "Register workers and visits; record pre-employment stations.",
            common
            | {
                "workers:read",
                "workers:create",
                "workers:export",
                "opd:read",
                "opd:reports",
                "opd:create",
                "preemployment:read",
                "preemployment:create",
                "preemployment:examine",
                "preemployment:export",
                "renewals:read",
                "fcacc:read",
                "malaria:read",
                "malaria:create",
            },
        ),
        (
            "dispenser",
            "Dispenser / Storekeeper",
            "Dispensing, returns, stock checks and first aid replenishment.",
            storekeeper_rights,
        ),
        (
            "receiving_storekeeper",
            "Storekeeper – goods receipts",
            "Receive full or partial deliveries against verified invoices, dispense and check stock. Invoice verification and purchasing approvals remain separate.",
            storekeeper_rights | {"procurement:read", "stock:receive"},
        ),
        (
            "procurement",
            "Procurement Staff",
            "Manage indents, approved orders, invoices and deliveries.",
            {
                "catalogue:read",
                "stock:read",
                "stock:receive",
                "procurement:read",
                "procurement:request",
                "procurement:export",
                "orders:confirm",
                "invoices:verify",
                "reports:read",
                "reports:export",
            },
        ),
        (
            "project_manager",
            "Project Manager",
            "Review quotations and decide IOC recommendations.",
            {"procurement:read", "procurement:approve", "procurement:export"},
        ),
    ]


def eligible_profile(identifier, role):
    if identifier == "receiving_storekeeper":
        return role in ("ADMIN", "EMPLOYEE")
    return identifier not in ("ohc_admin", "pharmacy_admin", "doctor") or role == (
        "DOCTOR" if identifier == "doctor" else "ADMIN"
    )


def effective_permissions(member, organisation):
    identifier = member.get("access_profile") or "legacy"
    rights = legacy_permissions(member, organisation)
    if identifier != "legacy":
        rights = next((set(row[3]) for row in profiles(organisation) if row[0] == identifier), set())
    for key, enabled in member.get("access_overrides", {}).items():
        if enabled:
            rights.add(key)
        else:
            rights.discard(key)
    rights &= {key for key in available(organisation) if allowed_for_role(key, member["role"])}
    if member["role"] == "ADMIN":
        rights |= RESERVED
    changed = True
    while changed:
        prior = set(rights)
        rights = {key for key in rights if set(CAPABILITIES[key]["requires"]) <= rights}
        changed = prior != rights
    if rights & {
        "stock:read",
        "dispense:read",
        "fab:read",
        "procurement:read",
        "catalogue:read",
        "reports:read",
    }:
        rights.add("dispensary:read")
    if member.get("access_profile") == "fab_custodian":
        rights.discard("dispensary:read")
    if rights & {"opd:consult", "opd:update"}:
        rights.add("opd:save")
    return rights


def access_snapshot(member, organisation):
    return {
        "configured": is_configured(member),
        "profile_id": member.get("access_profile") or "legacy",
        "version": member.get("access_version", 1),
        "permissions": sorted(effective_permissions(member, organisation)),
    }


def catalogue(member, organisation):
    choices = [
        {
            "id": "legacy",
            "label": "Current access",
            "description": "Keep this account’s existing role and delegated access.",
            "permissions": sorted(legacy_permissions(member, organisation)),
        }
    ]
    choices.extend(
        {
            "id": key,
            "label": label,
            "description": description,
            "permissions": sorted(
                effective_permissions({**member, "access_profile": key, "access_overrides": {}}, organisation)
            ),
        }
        for key, label, description, _ in profiles(organisation)
        if eligible_profile(key, member["role"])
    )
    present = available(organisation)
    groups = []
    for item in GROUPS:
        entries = [
            dict(
                id=key,
                label=cap["label"],
                requires=cap["requires"],
                eligible=allowed_for_role(key, member["role"]) and key not in RESERVED,
                description="Retained by the Administrator role."
                if key in RESERVED
                else "Available to "
                + ", ".join(
                    {"ADMIN": "Administrators", "DOCTOR": "Doctors", "EMPLOYEE": "Staff"}[role]
                    for role in cap["roles"]
                )
                + "."
                if not allowed_for_role(key, member["role"])
                else "",
            )
            for key, cap in CAPABILITIES.items()
            if key in present and cap["group"] == item["id"]
        ]
        # Shared procurement read belongs to the buyer group in an OHC.
        if item["id"] == "pharmacy" and organisation.get("pharmacy_mode") != "commercial":
            if "procurement:read" in present:
                next(g for g in groups if g["id"] == "procurement")["permissions"].insert(0, entries[0])
            continue
        if entries:
            groups.append({"id": item["id"], "label": item["label"], "permissions": entries})
    return {"groups": groups, "profiles": choices}


def validate_configuration(member, organisation, identifier, overrides):
    allowed_profiles = {row["id"] for row in catalogue(member, organisation)["profiles"]}
    if identifier not in allowed_profiles:
        raise HTTPException(422, "Choose a profile available for this account and organisation.")
    for key, enabled in overrides.items():
        if key not in available(organisation) or type(enabled) is not bool:
            raise HTTPException(
                422, "Check the selected permissions against this organisation’s available features."
            )
        if enabled and not allowed_for_role(key, member["role"]) or key in RESERVED and not enabled:
            raise HTTPException(
                422, "This permission is protected by the account’s professional or Administrator role."
            )
    return {
        "access_profile": None if identifier == "legacy" else identifier,
        "access_overrides": dict(overrides),
    }


def allows(principal, permission):
    return permission in effective_permissions(principal["membership"], principal["organisation"])


def require_action(principal, permission):
    if is_configured(principal["membership"]) and not allows(principal, permission):
        raise HTTPException(
            403,
            "Your account does not have permission for this action. Ask your Administrator to review Staff & access.",
        )


def required_permission(path, method):
    prefix = "/api/v1/organisation/"
    if not path.startswith(prefix):
        return None
    route = path[len(prefix) :].strip("/")
    parts = route.split("/")
    area = parts[0]
    read = method in ("GET", "HEAD")
    if area in ("auth", "organisation", "workspaces", "wording-templates"):
        return None
    if area in ("users", "staff"):
        return "users:manage"
    if area == "audit":
        return "audit:read"
    if area == "notifications":
        return None if read else "announcements:manage"
    if area == "doctors":
        return None if read else "doctors:manage"
    if area == "dashboard":
        return "dashboard:read"
    if area == "dispensary":
        return "dispensary:read"
    if area == "workers":
        if parts[-1] in {'identity-preview', 'duplicate-check'}:
            # The endpoint checks the three permitted registration/edit actions.
            return None
        return (
            "workers:export"
            if parts[-1] == "export"
            else "workers:read"
            if read or parts[-1] == "search"
            else "workers:update"
            if method == "PATCH"
            else "workers:manage"
            if method == "DELETE"
            else "workers:create"
        )
    if area == "worker-imports":
        return "workers:import"
    if area == "opd":
        if len(parts) > 1 and parts[1] == 'prescribing':
            return 'opd:prescribe'
        return (
            "opd:export"
            if parts[-1] == "export"
            else "opd:consult"
            if "consultation" in parts
            else "opd:reports"
            if parts[-1] == "search"
            else "opd:read"
            if read or parts[-1] in ("suggestions", "prescription-template")
            else "opd:save"
            if method == "PATCH"
            else "opd:create"
        )
    if area == "preemployment":
        return (
            "preemployment:export"
            if parts[-1] == "export"
            else "preemployment:read"
            if read or parts[-1] == "search"
            else "preemployment:create"
            if len(parts) == 1
            else "preemployment:finalize"
            if parts[-1] == "finalize"
            else "preemployment:examine"
        )
    if area in ("id-renewals", "fcacc", "malaria"):
        base = "renewals" if area == "id-renewals" else area
        return base + (
            ":export"
            if parts[-1] == "export"
            else ":read"
            if read or parts[-1] == "search"
            else ":update"
            if method == "PATCH"
            else ":create"
        )
    if area == "medicines":
        return (
            "catalogue:read"
            if read
            else "catalogue:import"
            if "import" in parts
            else "catalogue:manage"
            if method in ("PATCH", "DELETE") or parts[-1] == "restore"
            else "catalogue:create"
        )
    if area == "bu-list":
        return "catalogue:read" if read else "catalogue:manage"
    if area in ("inventory", "medicine-expiry"):
        return "stock:read"
    if area == "procurements":
        return "stock:read" if read or "template" in parts or "import" in parts else "stock:opening"
    if area == "dispensing":
        if "balance-sheet" in parts:
            return "reports:export" if parts[-1] == "export" else "reports:read"
        if "verification" in parts:
            return "stock:read" if read else "stock:verify"
        if "reconciliation" in parts:
            # Unified counts accept either count-only or adjustment access.
            # StockCounts rechecks those rights under the organisation lock.
            if "counts" in parts:
                return "stock:read"
            return "stock:read" if read else "stock:reconcile"
        if "stock" in parts:
            return "stock:read"
        if "returns" in parts:
            return "dispense:read" if read else "dispense:return"
        if "prescriptions" in parts:
            return "dispense:read" if read or parts[-1] == "search" else "dispense:fill"
        return "dispense:read" if read or parts[-1] == "search" else "dispense:create"
    if area == "fab":
        return (
            "fab:export"
            if parts[-1] == "export"
            else "fab:read"
            if read or parts[-1] in {"search", "replenishment-requests", "confirm-receipt", "request-cancellation", "report-problem", "submit-inspection"}
            else "fab:manage"
        )
    if area == "pharmacy":
        if "comparison.xlsx" in parts:
            return "procurement:export"
        if "supplier-invoices" in parts:
            return (
                "procurement:read"
                if read
                else "stock:receive"
                if parts[-1] == "receive"
                else "invoices:verify"
            )
        if "supplier-invoice" in parts:
            return "invoices:upload"
        if area and "indents" in parts:
            return (
                "procurement:read"
                if read or parts[-1] == "preview"
                else {
                    "quote": "quotations:write",
                    "confirm": "orders:confirm",
                    "recommend": "procurement:recommend",
                    "decision": "procurement:approve",
                }.get(parts[-1], "procurement:request")
            )
        if read:
            return "procurement:read"
        return (
            "pharmacy:manage"
            if "business-profile" in parts
            else "catalogue:manage"
            if "supplies" in parts or "defaults" in parts
            else "pharmacy:legacy"
        )
    return "unavailable:permission"
