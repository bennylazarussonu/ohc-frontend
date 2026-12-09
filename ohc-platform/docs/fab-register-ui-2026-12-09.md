# First Aid Box Register UI

The selected box now opens Register. It shows each item's standard quantity, current usable balance, latest completed supply quantity/date, refill shortfall and status. Earlier dated columns and the initial-issue date are absent from this view. The existing detailed stock workflow remains in Box contents; supply requests, inspections, handover history and stock history retain their existing APIs and permissions.

Record replacement opens an explicitly labelled entry preview. The Save control is disabled, no write API is called, and entries are discarded on close. This is the user-approved UI-only stage; central-store distribution and replacement saving are deferred to the next stage.

Download Excel offers a month or custom date range, including fortnightly periods. It generates one actual XLSX with Box contents and Replacement register sheets from the existing company-scoped read API. Zero-stock target items remain in the output, opening stock is excluded from replacement totals, completed supply movements are grouped by date, and historical-only items remain in the replacement sheet. Balances are reconstructed from the complete movement history through period end; exports stop if the ledger does not reconcile with current recorded stock. More than 10,000 events or a range over 366 days is rejected explicitly. Partial history is never silently exported.

Historical project/holder/target versions do not exist in the current API. The dialog and workbook explicitly identify those details as current saved values, rather than representing them as historical snapshots. Missing project/category details are labelled Not recorded; units use the existing generic stock unit when no specific unit is supplied. This release adds no backend endpoints, database changes or migrations.

## Validation

- Eight focused model/export tests pass, including split batches, zero stock, leap-year/current-month boundaries, opening-stock separation, period balances, missing history, historical-only items, pagination failures and literal formula-like text.
- Desktop/mobile browser journeys pass at 1600, 1280, 390 and 320px. Latest quantities, preview-only behaviour, monthly/fortnightly downloads, retained Box contents and handover history, role visibility and history-failure recovery were checked. No browser errors or horizontal page overflow occurred.
- Eight downloaded workbooks were independently read with openpyxl and ZIP CRC validation. Sheet names, headers, frozen rows, balances, date columns and totals matched the dummy source data.
- ESLint and the organisation production build pass.
