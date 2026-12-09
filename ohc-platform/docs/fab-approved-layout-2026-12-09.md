# Approved First Aid Box layout

The selected box now follows the approved mockup composition: back arrow and box identity, Download Excel and Record replacement in the top header, a project/location/holder strip, Register / Box contents / Handover history tabs, inline report controls, a blue register heading, a bordered table and latest-supply detail. On wide desktops the replacement preview docks alongside the register. Smaller screens use a full-width modal, with labelled item cards for the register. Supply requests, inspections, editing and assignment remain available in More actions. Replacement saving remains disabled as previously agreed.

The Register and first Excel worksheet use exactly: S.NO.; ITEM; CATEGORY; EXPIRY DATE; UNIT; QTY; DATE ON WHICH LAST-CHECKED/ REPLACED. QTY remains the standard required quantity. The table shows only the latest check/replacement date, and selecting a row shows its latest supply quantity and balance. Initial-issue headings and historical dated columns are absent from this screen.

Category is read from the existing company-scoped catalogue when the account has catalogue permission; expiry is read from actual box batches. The date uses retained verified inspection entries, completed supplies and confirmed opening entries. Missing details remain blank. No placeholder Not recorded is generated in the register or workbook, and no category, expiry or check date is invented. These are read-only joins through existing APIs; no backend routes or data migrations are added. Current project/holder/target values remain clearly identified in historical exports.

## Validation

- ESLint, production build and nine model/export tests pass.
- Browser checks at 1600, 1280, 390 and 320px pass for exact headers, saved category/expiry/date mapping, header action placement, primary tabs, side-by-side wide preview, disabled saving, inline period selection, month/fortnight downloads, role visibility and history-failure recovery.
- Eight resulting workbooks were independently opened and validated for ZIP integrity, exact first-sheet headers, saved category, standard quantity, date columns and replacement totals.
- Dummy browser requests were intercepted; no production stock or clinical writes were used.

## Live verification

Published as `ohc-fab-approved-layout-web-org:20261209`. The public index matches the built release and the readiness endpoint returns HTTP 200. Published-asset browser checks passed for Doctor (1600/390px), Administrator (1280px), and Custodian (390px), with all API requests intercepted by dummy fixtures. The four live-downloaded workbooks independently passed ZIP/read validation for exact headers, permitted catalogue values, standard quantity, latest dates and replacement totals. No browser errors or horizontal document overflow occurred. The wide replacement preview is a non-modal side panel; smaller viewports use the existing accessible modal.

All 61 checked OHC collection fingerprints match before and after deployment. The API and all 31 other containers, including Akshar, remain unchanged. No password change or database migration was performed. Rollback files and the previous web image are retained in `/opt/ohc-rx10/backups/fab-approved-layout-20261209`.
