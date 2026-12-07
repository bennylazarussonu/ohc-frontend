from pymongo import ASCENDING, DESCENDING, MongoClient

from .config import Settings


def connect(settings: Settings):
    client = MongoClient(settings.mongodb_uri, tz_aware=True, serverSelectionTimeoutMS=5000)
    db = client[settings.mongodb_database]
    client.admin.command("ping")
    if not client.admin.command("hello").get("setName"):
        raise RuntimeError("OHC requires a MongoDB replica set for transactional audit records")
    # Pre-create collections so the first provisioning transaction is portable.
    existing = db.list_collection_names()
    for name in [
        "users",
        "memberships",
        "organisations",
        "sessions",
        "audit",
        "request_events",
        "platform_state",
        "notifications",
        "doctors",
        "counters",
        "workers",
        "worker_import_previews",
        "worker_import_receipts",
        "worker_import_confirmations",
        "preemployment",
        "renewals",
        "fcacc",
        "malaria",
        "opd",
        "medicines",
        "prescription_preferences",
        "bu_items",
        "procurements",
        "stock_batches",
        "stock_movements",
        "dispenses",
        "dispense_returns",
        "prescription_targets",
        "stock_verifications",
        "stock_adjustments",
        "stock_counts",
        "excess_stock_requests",
        "expiry_removals",
        "fab_zones",
        "fab_templates",
        "fab_batches",
        "fab_visits",
        "fab_operations",
        "fab_imports",
        "fab_events",
        "pharmacy_partnerships",
        "pharmacy_indents",
        "pharmacy_indent_revisions",
        "pharmacy_quotes",
        "pharmacy_quote_revisions",
        "pharmacy_orders",
        "pharmacy_iocs",
        "pharmacy_profiles",
        "pharmacy_medicine_defaults",
        "pharmacy_products",
        "pharmacy_batches",
        "pharmacy_stock_events",
        "pharmacy_invoices",
        "pharmacy_supplier_invoices",
        "pharmacy_vendors",
        "pharmacy_supplies",
        "pharmacy_supply_stock",
        "supply_issues",
        "supply_returns",
        "supply_movements",
        "pharmacy_delivery_receipts",
        "pharmacy_purchases",
    ]:
        if name not in existing:
            db.create_collection(name)
    db.users.create_index("username", unique=True)
    db.stock_counts.create_index([('organisation_id', 1), ('request_key', 1)], unique=True)
    db.stock_counts.create_index([('organisation_id', 1), ('created_at', -1)])
    db.excess_stock_requests.create_index([('organisation_id', 1), ('request_key', 1)], unique=True)
    db.excess_stock_requests.create_index([('organisation_id', 1), ('status', 1), ('created_at', -1)])
    db.prescription_preferences.create_index([('organisation_id', 1), ('owner_id', 1), ('medicine_id', 1)], unique=True)
    db.worker_import_previews.create_index('expires_at', expireAfterSeconds=0)
    db.worker_import_previews.create_index([('organisation_id', 1), ('owner_id', 1), ('created_at', -1)])
    db.worker_import_receipts.create_index([('organisation_id', 1), ('content_fingerprint', 1)], unique=True)
    db.worker_import_receipts.create_index([('organisation_id', 1), ('owner_id', 1), ('request_key', 1)], unique=True)
    db.worker_import_receipts.create_index([('organisation_id', 1), ('preview_id', 1)], unique=True)
    db.worker_import_confirmations.create_index([('organisation_id', 1), ('owner_id', 1), ('request_key', 1)], unique=True)
    db.pharmacy_partnerships.create_index([("buyer_id", 1), ("supplier_id", 1)], unique=True)
    db.pharmacy_partnerships.create_index([("supplier_id", 1), ("active", 1)])
    db.pharmacy_indents.create_index([("buyer_id", 1), ("request_key", 1)], unique=True)
    db.pharmacy_indents.create_index([("buyer_id", 1), ("created_at", -1)])
    db.pharmacy_indents.create_index([("suppliers.id", 1), ("created_at", -1)])
    db.pharmacy_indent_revisions.create_index([("indent_id", 1), ("request_revision", 1)], unique=True)
    db.pharmacy_quotes.create_index([("indent_id", 1), ("supplier_id", 1)], unique=True)
    db.pharmacy_quote_revisions.create_index([("quote_id", 1), ("version", 1)], unique=True)
    db.pharmacy_orders.create_index([("indent_id", 1), ("supplier_id", 1)], unique=True)
    db.pharmacy_iocs.create_index([("buyer_id", 1), ("request_key", 1)], unique=True)
    db.pharmacy_iocs.create_index([("indent_id", 1), ("created_at", -1), ("_id", -1)])
    db.pharmacy_iocs.create_index([("buyer_id", 1), ("status", 1), ("created_at", -1)])
    db.pharmacy_orders.create_index([("buyer_id", 1), ("created_at", -1)])
    db.pharmacy_orders.create_index([("supplier_id", 1), ("created_at", -1)])
    db.pharmacy_profiles.create_index("organisation_id", unique=True)
    db.pharmacy_purchases.create_index([("organisation_id", 1), ("request_key", 1)], unique=True)
    db.pharmacy_purchases.create_index([("organisation_id", 1), ("vendor_id", 1), ("financial_year", 1), ("invoice_key", 1)], unique=True)
    db.pharmacy_purchases.create_index([("organisation_id", 1), ("created_at", -1)])
    db.pharmacy_batches.create_index([("organisation_id", 1), ("purchase_id", 1)])
    # Multiple deliveries belong to one invoice. Preserve historical GRNs and
    # migrate only our known previous invoice-only uniqueness constraint.
    previous_grn_index = db.pharmacy_delivery_receipts.index_information().get("invoice_id_1")
    if previous_grn_index and previous_grn_index.get("unique") and previous_grn_index["key"] == [("invoice_id", 1)]:
        db.pharmacy_delivery_receipts.drop_index("invoice_id_1")
    db.pharmacy_delivery_receipts.create_index("invoice_id")
    db.pharmacy_delivery_receipts.create_index(
        [("invoice_id", 1), ("request_key", 1)], unique=True,
        partialFilterExpression={"request_key": {"$type": "string"}},
    )
    db.pharmacy_delivery_receipts.create_index([("organisation_id", 1), ("created_at", -1)])
    db.pharmacy_vendors.create_index([("organisation_id", 1), ("name_key", 1)], unique=True)
    db.pharmacy_vendors.create_index([("organisation_id", 1), ("active", 1), ("name_key", 1)])
    db.pharmacy_batches.create_index([("organisation_id", 1), ("vendor_id", 1), ("created_at", -1)])
    db.pharmacy_products.create_index([("organisation_id", 1), ("kind", 1), ("name", 1)])
    db.pharmacy_supplies.create_index([("organisation_id", 1), ("identity", 1)], unique=True)
    db.pharmacy_supply_stock.create_index([("organisation_id", 1), ("name", 1), ("expiry_date", 1)])
    db.pharmacy_supply_stock.create_index([("invoice_id", 1), ("source_batch_id", 1), ("supply_id", 1)], unique=True)
    db.pharmacy_medicine_defaults.create_index([("organisation_id", 1), ("medicine_id", 1)], unique=True)
    db.pharmacy_products.create_index([("organisation_id", 1), ("identity", 1)], unique=True)
    db.pharmacy_batches.create_index([("organisation_id", 1), ("request_key", 1)], unique=True)
    db.pharmacy_batches.create_index([("organisation_id", 1), ("product_id", 1), ("expiry_date", 1)])
    db.pharmacy_invoices.create_index("order_id", unique=True)
    db.pharmacy_invoices.create_index([("supplier_id", 1), ("number", 1)], unique=True)
    db.pharmacy_supplier_invoices.create_index([("order_id", 1), ("revision", 1)], unique=True)
    db.pharmacy_supplier_invoices.create_index([("order_id", 1), ("active", 1)])
    db.pharmacy_supplier_invoices.create_index([("buyer_id", 1), ("status", 1), ("created_at", -1)])
    # The original permits repeated zone labels. Remove only our earlier
    # development constraint, not any user data or unrelated index.
    old_fab_name_index = db.fab_zones.index_information().get("organisation_id_1_name_key_1")
    if (
        old_fab_name_index
        and old_fab_name_index.get("unique")
        and old_fab_name_index.get("partialFilterExpression") == {"deleted_at": None}
        and old_fab_name_index["key"] == [("organisation_id", ASCENDING), ("name_key", ASCENDING)]
    ):
        db.fab_zones.drop_index("organisation_id_1_name_key_1")
    db.fab_zones.create_index([("organisation_id", ASCENDING), ("name_key", ASCENDING), ("_id", ASCENDING)])
    db.fab_zones.create_index([("organisation_id", ASCENDING), ("number", ASCENDING)], unique=True)
    db.fab_templates.create_index(
        [
            ("organisation_id", ASCENDING),
            ("zone_id", ASCENDING),
            ("medicine_id", ASCENDING),
            ("identity_key", ASCENDING),
        ],
        unique=True,
        partialFilterExpression={"archived_at": None},
    )
    db.fab_batches.create_index([("organisation_id", ASCENDING), ("number", ASCENDING)], unique=True)
    db.fab_batches.create_index(
        [
            ("organisation_id", ASCENDING),
            ("zone_id", ASCENDING),
            ("template_id", ASCENDING),
            ("expiry_date", ASCENDING),
        ]
    )
    db.fab_visits.create_index(
        [("organisation_id", ASCENDING), ("zone_id", ASCENDING), ("status", ASCENDING)],
        unique=True,
        partialFilterExpression={"status": "OPEN"},
    )
    db.fab_visits.create_index(
        [("organisation_id", ASCENDING), ("zone_id", ASCENDING), ("created_at", DESCENDING)]
    )
    db.fab_operations.create_index([("organisation_id", ASCENDING), ("request_key", ASCENDING)], unique=True)
    db.fab_imports.create_index([("organisation_id", ASCENDING), ("source_key", ASCENDING)], unique=True)
    db.fab_imports.create_index([("organisation_id", ASCENDING), ("number", ASCENDING)], unique=True)
    db.fab_imports.create_index([("organisation_id", ASCENDING), ("created_at", DESCENDING)])
    db.fab_events.create_index(
        [("organisation_id", ASCENDING), ("zone_id", ASCENDING), ("created_at", DESCENDING)]
    )
    db.fab_events.create_index([("organisation_id", ASCENDING), ("visit_id", ASCENDING), ("kind", ASCENDING)])
    db.stock_verifications.create_index(
        [("organisation_id", ASCENDING), ("batch_id", ASCENDING), ("verification_date", ASCENDING)],
        unique=True,
    )
    db.stock_adjustments.create_index([("organisation_id", ASCENDING), ("number", ASCENDING)], unique=True)
    db.stock_adjustments.create_index(
        [("organisation_id", ASCENDING), ("request_key", ASCENDING)], unique=True
    )
    db.stock_adjustments.create_index([("organisation_id", ASCENDING), ("to_date", DESCENDING)])
    db.expiry_removals.create_index(
        [
            ("organisation_id", ASCENDING),
            ("source", ASCENDING),
            ("batch_id", ASCENDING),
            ("batch_version", ASCENDING),
        ],
        unique=True,
    )
    db.expiry_removals.create_index([("organisation_id", ASCENDING), ("number", ASCENDING)], unique=True)
    db.expiry_removals.create_index([("organisation_id", ASCENDING), ("created_at", DESCENDING)])
    db.expiry_removals.create_index(
        [("organisation_id", ASCENDING), ("source", ASCENDING), ("created_at", DESCENDING)]
    )
    for stock_collection, quantity_field in [(db.stock_batches, "units"), (db.fab_batches, "quantity")]:
        stock_collection.create_index([("expiry_date", ASCENDING), (quantity_field, ASCENDING)])
        stock_collection.create_index(
            [("organisation_id", ASCENDING), ("expiry_date", ASCENDING), ("number", ASCENDING)]
        )
    db.stock_verifications.create_index(
        [("organisation_id", ASCENDING), ("request_key", ASCENDING)], unique=True
    )
    db.stock_verifications.create_index([("organisation_id", ASCENDING), ("number", ASCENDING)], unique=True)
    db.stock_verifications.create_index(
        [("organisation_id", ASCENDING), ("verification_date", DESCENDING), ("status", ASCENDING)]
    )
    db.prescription_targets.create_index(
        [("organisation_id", ASCENDING), ("request_key", ASCENDING)], unique=True
    )
    db.prescription_targets.create_index(
        [("organisation_id", ASCENDING), ("opd_id", ASCENDING), ("prescription_id", ASCENDING)]
    )
    db.opd.create_index(
        [
            ("organisation_id", ASCENDING),
            ("status", ASCENDING),
            ("dispensing_status", ASCENDING),
            ("encounter_date", DESCENDING),
        ]
    )
    db.dispenses.create_index(
        [("organisation_id", ASCENDING), ("opd_id", ASCENDING), ("items.prescription_id", ASCENDING)]
    )
    db.dispenses.create_index([("organisation_id", ASCENDING), ("request_key", ASCENDING)], unique=True)
    db.dispenses.create_index([("organisation_id", ASCENDING), ("number", ASCENDING)], unique=True)
    db.dispense_returns.create_index([("organisation_id", ASCENDING), ("request_key", ASCENDING)], unique=True)
    db.dispense_returns.create_index([("organisation_id", ASCENDING), ("dispense_id", ASCENDING), ("created_at", DESCENDING)])
    db.dispenses.create_index(
        [("organisation_id", ASCENDING), ("dispensing_date", DESCENDING), ("created_at", DESCENDING)]
    )
    db.procurements.create_index([("organisation_id", ASCENDING), ("request_key", ASCENDING)], unique=True)
    db.procurements.create_index([("organisation_id", ASCENDING), ("number", ASCENDING)], unique=True)
    db.stock_batches.create_index([("organisation_id", ASCENDING), ("number", ASCENDING)], unique=True)
    db.stock_batches.create_index(
        [("organisation_id", ASCENDING), ("medicine_id", ASCENDING), ("expiry_date", ASCENDING)]
    )
    db.stock_movements.create_index(
        [("organisation_id", ASCENDING), ("effective_date", ASCENDING), ("batch_id", ASCENDING)]
    )
    db.stock_movements.create_index([("organisation_id", ASCENDING), ("reference_id", ASCENDING)])
    db.stock_movements.create_index(
        [
            ("organisation_id", ASCENDING),
            ("location_kind", ASCENDING),
            ("effective_date", ASCENDING),
            ("batch_id", ASCENDING),
        ]
    )
    db.bu_items.create_index([("organisation_id", ASCENDING), ("number", ASCENDING)], unique=True)
    db.bu_items.create_index([("organisation_id", ASCENDING), ("item_key", ASCENDING)], unique=True)
    db.bu_items.create_index(
        [("organisation_id", ASCENDING), ("medicine_id", ASCENDING)],
        unique=True,
        partialFilterExpression={"medicine_id": {"$type": "objectId"}},
    )
    db.malaria.create_index([("organisation_id", ASCENDING), ("number", ASCENDING)], unique=True)
    db.malaria.create_index([("organisation_id", ASCENDING), ("request_key", ASCENDING)], unique=True)
    db.malaria.create_index(
        [("organisation_id", ASCENDING), ("worker_id", ASCENDING), ("date_of_test", ASCENDING)]
    )
    db.malaria.create_index([("organisation_id", ASCENDING), ("date_of_test", DESCENDING)])
    db.opd.create_index([("organisation_id", ASCENDING), ("number", ASCENDING)], unique=True)
    db.opd.create_index([("organisation_id", ASCENDING), ("encounter_date", DESCENDING)])
    db.opd.create_index([("organisation_id", ASCENDING), ("request_key", ASCENDING)], unique=True)
    db.opd.create_index([("organisation_id", ASCENDING), ("status", ASCENDING), ("created_at", DESCENDING)])
    db.opd.create_index(
        [("organisation_id", ASCENDING), ("status", ASCENDING), ("encounter_date", DESCENDING)]
    )
    db.opd.create_index(
        [("organisation_id", ASCENDING), ("worker_id", ASCENDING), ("created_at", DESCENDING)]
    )
    db.medicines.create_index([("organisation_id", ASCENDING), ("number", ASCENDING)], unique=True)
    db.medicines.create_index([("organisation_id", ASCENDING), ("name_key", ASCENDING)], unique=True)
    db.medicines.create_index(
        [
            ("organisation_id", ASCENDING),
            ("archived_at", ASCENDING),
            ("drug_name_and_dose", ASCENDING),
            ("_id", ASCENDING),
        ]
    )
    db.fcacc.create_index([("organisation_id", ASCENDING), ("number", ASCENDING)], unique=True)
    db.fcacc.create_index([("organisation_id", ASCENDING), ("request_key", ASCENDING)], unique=True)
    db.fcacc.create_index([("organisation_id", ASCENDING), ("date_of_medical_examination", DESCENDING)])
    db.renewals.create_index([("organisation_id", ASCENDING), ("number", ASCENDING)], unique=True)
    db.renewals.create_index([("organisation_id", ASCENDING), ("request_key", ASCENDING)], unique=True)
    db.renewals.create_index(
        [("organisation_id", ASCENDING), ("worker_id", ASCENDING), ("created_at", DESCENDING)]
    )
    db.renewals.create_index([("organisation_id", ASCENDING), ("date_of_renewal", DESCENDING)])
    db.workers.create_index(
        [("id_status", ASCENDING), ("id_valid_until", ASCENDING), ("deleted_at", ASCENDING)]
    )
    db.preemployment.create_index([("organisation_id", ASCENDING), ("number", ASCENDING)], unique=True)
    db.preemployment.create_index([("organisation_id", ASCENDING), ("date_of_examination", DESCENDING)])
    db.preemployment.create_index(
        [("organisation_id", ASCENDING), ("status", ASCENDING), ("date_of_examination", DESCENDING)]
    )
    db.workers.create_index([("organisation_id", ASCENDING), ("number", ASCENDING)], unique=True)
    db.workers.create_index(
        [("organisation_id", ASCENDING), ("preemployment_id", ASCENDING)],
        unique=True,
        partialFilterExpression={"preemployment_id": {"$type": "objectId"}},
    )
    db.workers.create_index(
        [("organisation_id", ASCENDING), ("deleted_at", ASCENDING), ("name", ASCENDING), ("_id", ASCENDING)]
    )
    db.workers.create_index(
        [("organisation_id", ASCENDING), ("deleted_at", ASCENDING), ("aadhar_no", ASCENDING)]
    )
    db.doctors.create_index([("organisation_id", ASCENDING), ("registration_key", ASCENDING)], unique=True)
    db.doctors.create_index([("organisation_id", ASCENDING), ("number", ASCENDING)], unique=True)
    db.doctors.create_index("user_id", unique=True)
    db.doctors.create_index([("organisation_id", ASCENDING), ("name", ASCENDING), ("_id", ASCENDING)])
    db.memberships.create_index("user_id", unique=True)
    db.memberships.create_index([("organisation_id", ASCENDING), ("role", ASCENDING)])
    db.organisations.create_index("slug", unique=True)
    db.sessions.create_index("token_hash", unique=True)
    db.sessions.create_index("expires_at", expireAfterSeconds=0)
    db.sessions.create_index("user_id")
    db.sessions.create_index("organisation_id")
    db.audit.create_index([("organisation_id", ASCENDING), ("timestamp", DESCENDING)])
    db.audit.create_index([("scope", ASCENDING), ("timestamp", DESCENDING)])
    db.audit.create_index([("organisation_id", ASCENDING), ("action", ASCENDING), ("timestamp", DESCENDING)])
    db.audit.create_index("request_id")
    db.request_events.create_index("request_id", unique=True)
    db.notifications.create_index(
        [("organisation_id", ASCENDING), ("created_at", DESCENDING), ("_id", DESCENDING)]
    )
    db.notifications.create_index(
        [("organisation_id", ASCENDING), ("status", ASCENDING), ("expires_at", ASCENDING)]
    )
    db.request_events.create_index([("organisation_id", ASCENDING), ("timestamp", DESCENDING)])
    db.request_events.create_index(
        [("source_app", ASCENDING), ("route", ASCENDING), ("timestamp", DESCENDING)]
    )

    for name in ["supply_issues", "supply_returns"]:
        db[name].create_index([("organisation_id", ASCENDING), ("request_key", ASCENDING)], unique=True)
        db[name].create_index([("organisation_id", ASCENDING), ("supply_id", ASCENDING), ("created_at", DESCENDING)])
    db.supply_returns.create_index([("organisation_id", ASCENDING), ("issue_id", ASCENDING), ("created_at", DESCENDING)])
    db.supply_movements.create_index([("organisation_id", ASCENDING), ("supply_id", ASCENDING), ("created_at", DESCENDING)])
    db.supply_movements.create_index([("organisation_id", ASCENDING), ("batch_id", ASCENDING), ("created_at", DESCENDING)])

    return client, db
