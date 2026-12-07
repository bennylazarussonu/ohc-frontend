# OHC platform runtime

This folder contains the OHC platform runtime for rx10.app/ohc, with the standalone pharmacy quotation worklist update. The original application at the repository root is retained on this branch.

Quotation rows show offer totals, award outcomes, confirmed purchase orders, and invoice or receipt status. Awarded orders open the matching invoice action. Unawarded quotations remain accessible. List summaries read only data belonging to the authenticated supplier.

## Development

Use Node 24, run `npm ci`, then `npm run dev:organisation`. The backend uses Python 3.12 and backend/requirements.lock. Deployment recipes are in deploy/. Secrets and business records are excluded.

## Validation

Organisation production build passed. Dummy browser checks passed at 1440px and 390px for missing/rejected/uploaded invoices, partial/completed receipts and unawarded offers. Supplier isolation passed.
