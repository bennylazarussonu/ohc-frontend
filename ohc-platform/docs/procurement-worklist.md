# One procurement worklist

OHC users open Dispensary > Procurement. Standalone pharmacies open Supply desk. Each workspace uses one table and a Show dropdown to select its current task. Reports remain in the OHC Reports section.

OHC views include draft indents, waiting quotations, comparison, pending approval, approved POs to create, confirmed orders, invoice review, ready receipts, partial deliveries and completed receipts. Supplier views include quotations to prepare, submitted quotations, awaiting OHC decision, approved offers awaiting PO, awarded orders, invoice follow-up, pending deliveries and unawarded offers.

One row represents an indent until orders are confirmed. Confirmed split orders have one row for each supplier PO, so the action, invoice and pending item count always belong to the matching order. The Documents menu provides the available indent, quotation, approval, PO and invoice/receipt links.

Filters and counts run on the server before pagination. Buyer and supplier ownership is enforced before joins. Supplier responses never contain another supplier's offer, approval allocations or file content. Existing order, invoice, verification, receipt and approval endpoints retain their existing permissions and transaction guards.

Search actions disappear during debounce, refresh and failures. Search, date and selected view are retained in document links and return navigation. Existing approval/order/quotation/invoice bookmarks open the corresponding dropdown view.

The new worklist GET endpoint is read-only and requires no data migration. Desktop and mobile tests use intercepted dummy API responses; the separate data checks use read-only queries. No dummy worker, indent, order, invoice or receipt is created by these checks.
