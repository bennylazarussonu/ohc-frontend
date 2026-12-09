# Approved First Aid Box layout

The selected box now follows the approved mockup composition: back arrow and box identity, Download Excel and Record replacement in the top header, a project/location/holder strip, Register / Box contents / Handover history tabs, inline report controls, a blue register heading, a bordered table and latest-supply detail. On wide desktops the replacement preview docks alongside the register. Smaller screens use a full-width modal, with labelled item cards for the register. Supply requests, inspections, editing and assignment remain available in More actions. Replacement saving remains disabled as previously agreed.

The Register and first Excel worksheet use exactly: S.NO.; ITEM; CATEGORY; EXPIRY DATE; UNIT; QTY; DATE ON WHICH LAST-CHECKED/ REPLACED. QTY remains the standard required quantity. The table shows only the latest check/replacement date, and selecting a row shows its latest supply quantity and balance. Initial-issue headings and historical dated columns are absent from this screen.

Category is read from the existing company-scoped catalogue when the account has catalogue permission; expiry is read from actual box batches. The date uses retained verified inspection entries, completed supplies and confirmed opening entries. Missing details remain blank. No placeholder Not recorded is generated in the register or workbook, and no category, expiry or check date is invented. These are read-only joins through existing APIs; no backend routes or data migrations are added. Current project/holder/target values remain clearly identified in historical exports.

## Validation

- ESLint, production build and nine model/export tests pass.
- Browser checks at 1600, 1280, 390 and 320px pass for exact headers, saved category/expiry/date mapping, header action placement, primary tabs, side-by-side wide preview, disabled saving, inline period selection, month/fortnight downloads, role visibility and history-failure recovery.
- Eight resulting workbooks were independently opened and validated for ZIP integrity, exact first-sheet headers, saved category, standard quantity, date columns and replacement totals.
- Dummy browser requests were intercepted; no production stock or clinical writes were used.
