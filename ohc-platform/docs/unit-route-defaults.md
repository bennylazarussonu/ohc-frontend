# Route suggestions from dose units

Selecting a dose unit can fill a blank route with an editable common default:

| Unit | Suggested route |
| --- | --- |
| tablet, capsule, sachet | Oral |
| puff | Inhalation |
| application (shown as apply) | Topical |
| mL, mg, g, drop, unit | No unit-only suggestion |

A medicine-specific catalogue route, an existing prescription route, a clinician's manual
selection, or explicitly reviewed saved directions always takes priority. Unit defaults are
not universal clinical rules: for example, some capsules are intended for inhalation.

Automatically suggested routes are labelled **Route (auto)** and stay editable. Selecting
another mapped unit updates an automatic suggestion. Selecting an ambiguous unit clears
an automatic suggestion instead of leaving an unrelated route behind.

The route source is temporary editor state and is omitted from the clinical request payload.
No catalogue entries, saved prescriptions, stock or credentials are modified by these suggestions.
