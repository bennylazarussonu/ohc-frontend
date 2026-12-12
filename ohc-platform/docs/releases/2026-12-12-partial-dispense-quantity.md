# Partial dispensing from OPD

Checking Dispense now from OHC stock reveals a compact Give now field. It starts empty and requires a positive whole quantity. Its maximum is the lower of usable stock for the selected medicine/brand and the prescribed quantity still due. Existing supplied quantities are subtracted when editing a saved prescription. The control revalidates if the prescription or brand changes and shows the remaining balance alongside the limit.

Saving the OPD carries that exact quantity into the dispensing review, matched by the saved clinical line ID and medicine ID. Other lines, including a second line for the same medicine, are left unselected. The quantity is an in-memory dispensing intention, not a change to the prescribed total or a stock movement.

The operator confirms Dispense in the review. The existing transactional service checks the current remaining balance, stock versions and batch availability. A stale quantity is retained for correction rather than silently increased or reduced. Quick fill now refreshes its saved receipt and remaining balance after successful supply. Continue supply starts empty after that receipt, so the first requested quantity is not automatically repeated.

Example: 25 prescribed, 20 in stock, 10 given now. The prescription retains its total of 25, supplied becomes 10, remaining is 15, and stock becomes 10.

## Administrator verification

- The real production API image passed three tests against an isolated disposable MongoDB replica set, with no production network access: Administrator partial supply and retry idempotency; rejecting more than usable stock without writes; rejecting more than the remaining prescription even after stock increases.
- All 28 React tests pass, covering the quantity limits, previous supply, brand changes, invalid quantities, exact line selection, refreshed partial balances, stale preview validation and existing Administrator consultation saves.
- Browser checks exercise Administrator flows at 1440, 1050, 390 and 320 px and a Doctor flow at 390 px: prescribed 25, stock 20, requested and supplied 10, pending 15, stock left 10. Excess quantities cannot submit, the review retains 10, and Continue supply does not reuse it.
- Browser API responses use dummy data only; no real prescriptions or stock records are created or changed by the checks.
- Production build, targeted ESLint, Ruff for the integration test and whitespace checks pass. Three pre-existing test expectations were aligned with the already deployed button and help-text wording.

## Release

Published only the organisation web service. The API already enforces partial-supply limits and is retained unchanged. Backup and rollback state: `/opt/ohc-rx10/backups/partial-dispense-20261212-135535`.

All 61 application collection hashes and counts match before and after deployment, including clinical records, stock and credentials. All 17 other containers retain their IDs, images and running states. Existing permissions, Compose configuration and automatic network addressing are preserved.
