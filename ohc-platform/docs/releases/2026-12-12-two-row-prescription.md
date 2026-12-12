# Two-row prescription layout

Showed a screenshot preview before applying the layout. For prescription editors with at least 600 px available, Dose/unit, Route, Frequency, Days and manual Supply quantity now share one row. Total, the OHC dispensing option and direction actions sit below it. The supply input is fixed at 80 px instead of occupying a separate wide grid row.

Narrow layouts wrap the fields while retaining the same compact supply input and existing touch targets. The explanatory supply hint remains available to assistive technology through the input's existing description. No prescription, quantity-validation or stock logic changes are involved.

## Verification

Production build and whitespace checks pass. Browser checks cover Administrator layouts at 1440, 1050, 390 and 320 px, plus Doctor at 390 px. The supply field measures exactly 80 px in every case. The five wide-layout fields align within 0.5 px, and no medicine row has horizontal overflow.

The manual supply and partial-dispensing flow also passes with dummy API responses: 12 prescribed, 5 selected and carried into review, 7 pending after confirmation. Excess quantities are blocked and continuing supply starts empty. No real records are written by browser checks.

## Release

Organisation web release: `/opt/ohc-rx10/backups/two-row-prescription-20261212-140957`.

Only the stylesheet and organisation web image change. The existing API, records, credentials, permissions and network configuration are retained.

All 61 application collection hashes and counts match before and after deployment; all 17 other containers retain their IDs, images and running states. Public web and API readiness checks return 200.
