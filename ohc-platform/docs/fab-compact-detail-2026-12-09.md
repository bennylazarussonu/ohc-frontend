# First Aid Box compact workspace

The selected box previously stacked a page heading, separate directory button, panel title and two identity rows before the stock controls. The detail now starts with the box name and ID beside All boxes, the stock-check action and More actions. Location, holder, phone, equipment and custodian stay together beneath it; assignment, editing and handover history remain visible.

Stock, Supply requests and Inspections share a compact tab row. Save changes now submits the original inventory form from the toolbar above the table, beside Reconcile Stock and Add item. Unsaved-entry, version, permission and stock-check guards remain in place. Desktop inventory cells have column borders and tighter spacing; mobile retains labelled stock cards and 44px touch targets.

## Validation

- ESLint for the changed JSX and the organisation production build passed.
- Synthetic browser journeys passed at 1600, 1280, 390 and 320px: count entry, external-form save, unsaved-entry navigation/finish protection, stock-check finish, handover dialog and More actions keyboard dismissal.
- Custodian checks at desktop and mobile widths retained read-only stock and access to Supply requests.
- At 1600px the fixture table moved from y=508 to y=286, saving 222px; all nine stock rows fit in a 950px viewport. No horizontal document overflow or browser errors occurred.
- All test writes were handled by dummy APIs. No real stock, clinical or password updates were used.

The release changes only `packages/ui/src/fab.jsx` and its scoped `fab-density.css`. The organisation web container is the only service to replace; the API, database and other projects stay running.

## Live verification

Published to `https://rx10.app/ohc/` as `ohc-fab-density-web-org:20261209`. The public index matches the built release and the readiness endpoint returns HTTP 200. Browser checks against the published assets, with every API request intercepted by dummy fixtures, passed for Doctor (1600/390px), Administrator (1280px) and Custodian (390px). No unexpected requests, browser errors or horizontal page overflow occurred.

Before/after fingerprints of all 61 checked OHC collections match. The API and all 31 other running containers remained unchanged, including Akshar. A source backup and the previous image are retained under `/opt/ohc-rx10/backups/fab-density-20261209` for rollback. No database migration was run.
