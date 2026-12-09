# First Aid Box: Register and History

The separate Box contents tab, legacy Box stock table, Counted / Used / Add from store fields, reconciliation controls and stock-check start/finish buttons have been removed from the box detail UI. The rendered legacy stock table is removed, rather than retained as hidden content.

Register continues to show the approved seven columns, latest supply, actual balance, refill shortfall, expiry information and Excel download. A visible History tab now exposes the existing read-only stock activity viewer, date/type filters and history export. Handover history remains separate. The Register footer opens History; there are no links to the removed screen.

Existing configuration remains available: Add item moved into a dialog under More actions; selecting a register item exposes Edit standard quantity. Eligible opening stock remains available through More actions. Box details, custodian assignment, inspections, supply requests, archival and exports remain accessible. Existing open visits are retained in history without automatically closing them or altering stock. The replacement entry form remains preview-only, as previously agreed pending dispensary integration; this UI change does not enable new stock transfers.

## Validation and release

- Nine register/export tests passed; focused ESLint and production build passed.
- Local dummy Doctor desktop (1600px), Administrator mobile (390px) and Custodian mobile (320px) checks passed: removed table and controls absent from the DOM, History/filter payloads, handovers, item configuration, quantity editing, preview restrictions, XLSX download and no viewport overflow.
- The published assets passed the same Register/History checks at https://itrosh.com with all API calls intercepted by dummy fixtures. No production business writes or real test records were created. New-box standard contents still auto-load all 33 distinct items from the supplied 34 rows.
- The downloaded workbook remains a valid two-sheet XLSX with the exact approved seven headers. The Box contents sheet name is retained for the existing Excel report; only the separate application screen was removed.
- Before/after canonical counts and hashes match across all 61 record collections, excluding audit/request/session telemetry. Passwords and existing records are unchanged.
- Only web-org was updated. The API and ten other existing containers retained their IDs, images and running states. No Akshar services or data were modified.

Live URL: https://itrosh.com/ohc/?view=dispensary&section=first-aid-boxes

Production image: ohc-fab-register-history-web-org:20261209

Backup and rollback files: /opt/ohc-rx10/backups/fab-register-history-20261209

Local evidence: D:/CodexReleases/ohc-fab-density-tools/register-history/browser-result.json, live-browser-result.json and live-register.xlsx; history-final-verification.json and history-records.before.json / history-records.after.json in the tools directory.

Credentials remain in an ignored local .env and are excluded from Git and release artifacts.
