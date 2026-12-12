# Compact prescription editor

Add medicine now sits beside the Prescription heading. Each medicine groups its brand and availability, keeps dose, unit, route, frequency and duration labelled, and places the total, optional OHC dispensing checkbox and direction actions together. Desktop uses four prescribing columns when the editor has at least 600 px available. Narrow screens retain readable controls with grouped dose entry and two-column fields where space permits.

The dispensing checkbox has explicit 18 by 18 px dimensions and cannot inherit the OPD form's full-width text-input sizing. Its label remains a larger clickable target, with 44 px controls on touch devices. The dispensing choice remains off by default and does not change stock merely by being selected.

The medicine picker now dismisses outside results after click activation rather than on pointer-down. This prevents its in-flow results from collapsing and moving a favourite before the click reaches it. The original interaction was reproduced in browser testing; adding a second favourite now succeeds on the first click and retains the first medicine's directions.

## Validation

- Production build, targeted ESLint and whitespace checks pass.
- Four React regression tests pass, including the new picker stability test and existing Administrator consultation save tests.
- Browser checks cover 1440, 1050, 390 and 320 px viewports and both Administrator and Doctor flows using dummy API responses only.
- Checks include adding and removing a second medicine, preserving the first dose, expanding instructions, opening and cancelling saved-direction review, checking and unchecking dispensing, the calculated four-tablet total, and completion of new and waiting consultations.
- The updated medicine row measures 206 px on the 1440 px desktop and 202 px in the 1050 px layout. All tested checkboxes measure 18 by 18 px, their label stays on a readable line and no row has horizontal overflow.

## Release

Organisation web release: `/opt/ohc-rx10/backups/compact-prescription-20261212-132106`.

Only the organisation web image and the two corresponding UI source files are updated. The existing API, clinical validation, stock calculations, records, credentials, permissions and report layouts are retained. The release preserves the existing Compose chain, automatic network addressing and previous web assets for rollback.

All 61 application collection counts and hashes match immediately before and after deployment. All 17 other containers retain their IDs, images and running states. Public web and readiness checks return 200.
