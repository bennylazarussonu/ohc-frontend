# Worker entry and field-specific OPD wording

Designation / occupation uses the same searchable, scrollable typeahead as Agency in all shared worker registration and edit forms, including clinical entry flows. Suggestions are paginated, case-insensitive, literal searches of active worker designations belonging to the signed-in organisation. Free text remains accepted, including saved custom occupations. Reading suggestions creates or changes no records.

Aadhaar manual entry and captured-detail review allow digits only, up to 12 characters. Pasting a formatted number removes separators and preserves leading zeros. A provided number must contain exactly 12 digits; blank remains allowed. The existing shared API validation continues to enforce the same rule across registration and update endpoints. No historic identity values are migrated.

Complaint and Diagnosis each have a clipboard icon beside their label. Complaint opens only complaint shortcuts and preview; Diagnosis opens only assessment shortcuts and preview. Drafts are independent and survive closing/reopening. Apply wording updates only the selected note. It neither assigns medicines nor saves a consultation. Existing explicit consultation save and medicine review steps are unchanged.

Validation: 75 UI tests, 20 backend checks against disposable MongoDB, and mocked Admin/Doctor browser flows at desktop 1440/1050 and mobile 390/320. Checks include tenant isolation, pagination, literal search, custom occupation selection, preservation of saved values, Aadhaar typing/paste and field-specific application without real clinical writes.
