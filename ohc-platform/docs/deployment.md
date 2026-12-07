# OHC production deployment

The OHC product is deployed at https://rx10.app/ohc/ on VPS 76.13.195.83 under /opt/ohc-rx10. Akshar shares this host and is a separate product.

The OHC Compose definition is deploy/compose.rx10.yaml. Its organisation frontend, API and database are ohc-rx10-web-org-1, ohc-rx10-api-1 and ohc-rx10-mongo-1. Environment secrets are supplied on the server in /opt/ohc-rx10/.env and are excluded from Git.

Release only scoped OHC services with --no-deps. Preserve all data volumes. Snapshot the current source and images, build against that live source, and retain rollback images before changing services. Compare business collection fingerprints and unaffected container identities after release. Never run down -v.

This branch keeps the newer platform in ohc-platform/ while preserving the original application at the repository root. Use the ohc-platform folder for this product.

The 2026-12-07 pharmacy release changes only backend/app/pharmacy.py, packages/ui/src/pharmacy-request-queue.jsx and packages/ui/src/pharmacy-density.css. No schema migration is required.
