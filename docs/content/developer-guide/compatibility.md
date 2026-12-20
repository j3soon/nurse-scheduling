<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!-- SPDX-FileCopyrightText: 2026 Johnson Sun -->
<!-- This file is mostly AI generated. -->

# Deployment and Compatibility

Every push to `dev` deploys the frontend, optimizer backend, AI backend, and
documentation together. The deployment replaces the previous development
services. Tagged release frontends can remain hosted and use newer optimizer
backends. An already-open development tab can require a reload after an update.

## Supported contracts

| Contract | Requirement |
| --- | --- |
| Tagged frontend → newer optimizer | Preserve the optimizer requests, responses, job controls, events, and downloads used by tagged release frontends. |
| Browser Schedule Specs and settings | Automatically migrate Schedule Specs, Undo/Redo history, settings, and saved backend selections when their stored format changes. |
| Beta Schedule Spec sections | Export Layout is beta. A change can break its YAML. Keep simple migrations, such as a renamed key, but do not convert or reinterpret values. A layout that no longer validates falls back to the default layout. |
| AI Assistant conversations | Client and server upgrade together. AI APIs, browser conversations, backend sessions, and chat history have no compatibility guarantee across updates or restarts. |

The current development frontend uses the current optimizer API. It does not
need to support an older optimizer backend, and the backends do not need to
support an older development frontend. Python imports, sandbox filenames,
and developer-tool export formats can change with the same deployment.

Keep existing Schedule Spec YAML valid when only terminology changes. Schema
changes must state how tagged frontend input and saved browser input remain
usable.

### Tagged optimizer contract

| Frontend release | Advertised optimizer API version | Submission |
| --- | --- | --- |
| `v0.2.0` | `0.2.0` | `POST /optimize` with multipart `file`, `prettify`, and `timeout`. |

This frontend checks the advertised API version. The optimizer application
version can advance while the supported API version remains `0.2.0`. Existing
job routes, response fields, and workbook downloads remain available. The
release sends no bearer token, so it requires a deployment that permits those
requests under its authentication policy.

Schedule workbooks omit unused outline properties on the first sheet. This
allows the tagged frontend to restore people IDs while keeping the A4 print
settings in valid worksheet XML. Schedule Specs submitted by v0.2.0 also keep
the minimum width for person ID columns, since that release restores names
without resizing the columns.

Prettified exports for v0.2.0 use a Schedule worksheet and a Notes worksheet
when requests are unmet. This keeps person IDs in the worksheet that the
tagged frontend can restore. Its progress events include `commentCount`, the
number of Notes entries.

Both optimizer routes require ASCII digits in dates and reject date-shaped
group IDs such as `3~4`. When repairing an older Schedule Spec, use ASCII
digits for dates and rename any date-shaped groups along with their references.

Record the optimizer contract when tagging a frontend release. Test its original
request and response formats against the current backend. Do not rename the
legacy fixtures together with the implementation.

## Verify live XLSX formulas

Run the Calc recalculation test in the core suite when changing workbook
formulas. Also open the unmodified export in Microsoft 365 Excel and check
the values before editing any formulas. Excel can interpret an ordinary
worksheet formula with implicit intersection and show `@` beside a range
argument. That can reduce a range to a single value. The formula saved in
the XLSX may have no `@` even when Excel adds one in the formula bar.
[Excel formula evaluation](https://learn.microsoft.com/en-us/office/vba/excel/concepts/cells-and-ranges/range-formula-vs-formula2)

When a text count compares a range, write one array formula whose output
reference is the count cell. The full range goes into `EXACT`, and the sum
fits in one cell. The workbook writer records `t="array"` and the count cell
reference on the formula element. Check that person ID restoration preserves
both attributes. [Excel array evaluation rules](https://learn.microsoft.com/en-us/openspecs/office_standards/ms-oi29500/c45b0396-bc38-4fd6-abf7-9782b7d6f926)

The core Calc regression compares every cached formula result in fresh XLSX
regression exports with the result after recalculation. Calc keeps the
nonempty cached result of an ordinary formula, so the test clears the cached
results before Calc opens the workbook. It covers roster counts and Request
Review formulas, including person ID `0`.

Each live count also stores its export-time total in the cell's cached value.
Read the fresh workbook with openpyxl in data-only mode to check those totals
before recalculation, including zero. Check that the formula and cached value
survive person ID restoration. Then edit the roster in a spreadsheet app and
verify that recalculation updates the total.

Keep the `ISTEXT` guard in text counts so numeric-looking shift labels match
text cells only. Test both a label stored as text and a pasted numeric value
with the same digits. Blank counts use `COUNTBLANK`. A blank count that
matches a People Display value uses `SUMPRODUCT` with `--(range="")`.

Run the desktop check from `core/` in a Windows user session with Microsoft
365 Excel and Windows PowerShell installed:

```powershell
$env:NURSE_SCHEDULING_TEST_EXCEL = '1'
pytest -q tests/test_exporter.py::test_display_value_counts_recalculate_in_desktop_excel
```

The check opens a fresh export in Excel, reads its totals, edits the roster,
and reads the totals again. It covers an absent label, exact case, numeric
text, literal wildcard characters, a blank count, and sparse row and date
selections. A failure includes the Excel build and the `Formula` and
`Formula2` spellings that Excel reports. Keep the original workbook available
for comparison with an Excel-saved copy when investigating a failure.

## Implementation rules

Keep the current API and storage format separate from compatibility code.
Put required legacy route adapters and browser migrations in dedicated
`compat.py`, `compat.ts`, or `compat/` modules. Current application code uses
current names and formats. Avoid compatibility adapters for unsupported contracts.

For browser migration, read the current key first. Validate an older record
before writing its replacement, and remove the old key only after that write
succeeds. Preserve the original record on failure. AI conversation snapshots
and chat history are excluded from this migration guarantee.

Keep numbered database schema migrations needed to upgrade an installation.
They do not promise that older AI session contents remain readable. Validate
current AI session recovery and exports independently of legacy AI formats.
