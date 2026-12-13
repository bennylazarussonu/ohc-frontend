# Compact ID Renewal

ID Renewal uses a compact, sticky worker header with a single **Review renewal** action. Identity details and the previous renewal remain expandable. Current observations use four columns on desktop and two on narrow screens; examination notes use two columns on desktop and one on mobile.

The clipboard icon beside **Examination & remarks** opens the wording side panel. Standard, normal and deferred wording comes from the organisation's existing template settings. Changes stay in the panel until **Apply wording**; closing and reopening preserves the draft. Applying wording updates only the current examination draft. Existing reports and template settings remain unchanged.

Unfit wording defers renewal and leaves existing ID validity unchanged. Choosing Fit removes only the generated deferral line, retaining custom notes. Applying changed wording requires fresh Doctor certification review; simply browsing or closing the panel does not.

**Review renewal** prepares the report preview. Only the separate, explicit **Confirm & Save** step creates a renewal. Eligibility checks, Doctor credentials, report review and request deduplication remain in force.

Validation: 68 UI tests passed, plus mocked browser flows at desktop widths 1440/1050 and mobile widths 390/320, including Doctor mobile. Browser checks cover draft preservation, Unfit blocking, certification review, sticky actions, preview/back navigation, confirmation and no horizontal page overflow. All API writes in browser tests are intercepted dummy requests.
