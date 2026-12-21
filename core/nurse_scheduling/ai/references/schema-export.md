# Frontend-editable Schedule Spec YAML

## Export formatting and count rows or columns

---

This document intentionally groups related shapes. Read it once when working in this domain instead of searching for each field separately.

---

Selector fidelity:
- The document must be one YAML mapping without aliases.
- Unknown mapping fields are rejected. Use only fields documented for that shape.
- Frontend IDs and references are strings. Quote numeric-looking IDs and full-date selectors in YAML.
- Every reference must resolve to an existing item, supported reserved selector, or available group.
- Preserve an exact selector supplied by the user when validation accepts it. IDs such as `Person 3` and `P3` are different.
- Keep reserved selectors such as `ALL` literal. Do not expand a group or reserved selector into its members.
- Keep concrete IDs distinct from group IDs. For example, shift type `D` is not group `Day`.
- Use the shortest date ID for the current range. The browser normalizes equivalent date spellings after applying an edit. Preserve named date-group selectors.
- Quote a YAML string containing `: `, `#`, or another syntax-significant character.

---

Path: export

Workbook shift display, formatting and count summaries.

Fields:
- optional `template`: `standard` (default) or `nurse-ward-compact`. It chooses what each `{type: defaults}` entry stands for. Custom entries stay unchanged.
- optional `shiftDisplay`: ordered list of shift display rules. Omit it to use the template defaults. The standard template shows days off as blank cells.
- optional `columns`: ordered workbook columns. Include exactly one `{type: dates}` for the contiguous date block, or use `{type: defaults}` for the full default layout. Use `{type: empty}` for a spacer column and `{type: default counts}` for the generated count columns. Do not combine this field with `leadingColumns` or `extraColumns`.
- optional `formatting`: ordered list of style rules. Omit it to use the template defaults. An empty list adds no styles.
- optional `rows`: ordered workbook rows. Include one `{type: header}` and one `{type: people}` or use `{type: defaults}` for the full default layout. Do not combine this field with `extraRows`.
- optional legacy `extraColumns`: count columns after the dates in older layouts.
- optional legacy `extraRows`: count rows after Score and Status in older layouts.

Rules:
- Omit `export` to use the current defaults in all sections.
- Prefer a built-in template (`standard` or `nurse-ward-compact`) with omitted sections instead of hand-written custom rules. Do not add or modify custom `shiftDisplay`, `columns`, `formatting`, or `rows` rules unless the user explicitly asks for custom export layout changes. A rename or deletion still updates the IDs that existing export rules reference.
- `nurse-ward-compact` generates these defaults from the current Schedule Spec even when `export` contains only `template: nurse-ward-compact`:
  - **Implicit shift display:** Shift type groups literally named `Day`, `Evening`, and `Night` show `D`, `E`, and `N`. Days off show `O`, or `OFF` when a shift type or group ID is `O`. Renaming `Day`, `Evening`, or `Night` changes workbook display values and counts even though those groups are not written under `export`.
  - **Implicit columns:** Adds a `Role` column from people groups `Senior Nurses`, `Admin People`, `Head Nurses`, and `Students` (with `Nurse` for everyone else), and a `Shift` column from `Day People`, `Evening People`, and `Night People`. Each rule and column appears only when its groups exist. Only `person id` is frozen, and History uses `compact`.
  - **Style fills and holidays:** Pins `D` (`#fef9c3`), `E` (`#ffedd5`), `N` (`#e0e7ff`), `A` (`#f3e8ff`), and `K` (`#c7f4f2`) to fixed fills regardless of declaration order. Other working display values take 15 distinct light fills in shift-type declaration order and repeat after 15. Days off use `#fafafa`. Unmet personal requests show matching dotted fills. Unlike `standard`, `nurse-ward-compact` does not shade weekend or `FREEDAY` columns. It fills only `FREEDAY` date headers and adds right borders to Friday and Sunday columns.
  - **Built-in count-alert labels:** Automatically adds bold red `Count below target` alerts when the matching count exists and a preference has its label:
    - `total off target` -> column `OFF (Total)` (`shift count`, no `reduction`)
    - `freeday off target` -> column `OFF (FREEDAY)` (`shift count`, no `reduction`)
    - `day senior staffing`, `evening senior staffing`, `night senior staffing` -> rows `Senior D`, `Senior E`, `Senior N` (`shift type requirement`, `compareTo: preferred`)
    - `day regular staffing`, `evening regular staffing`, `night regular staffing` -> rows `D Count`, `E Count`, `N Count` (`shift type requirement`, `compareTo: preferred`, `reduction: sum` with the matching senior staffing label)
    A count with no `reduction` allows one labeled target in each count cell. Several `shift count` rules may share `total off target` or `freeday off target` only when their selected people do not overlap. Several requirements may share a senior staffing label only when their dates do not overlap. Two labeled targets for the same person or date fail validation. `D Count`, `E Count`, and `N Count` add their targets instead.
- Omit a list to use its defaults. Use `[]` to disable a section other than `columns` and `rows`. Columns needs Dates. Rows needs Header and People.
- To add custom rules while retaining defaults, include `{type: defaults}` in each section where defaults should still apply.
- Write `columns` and `rows` for new layouts.

Related paths:
- export.shiftDisplay
- export.columns
- export.columns.dates
- export.columns.empty
- export.columns.history
- export.columns.default counts
- export.columns.count
- export.defaults
- export.formatting
- export.rows

---

Path: export.shiftDisplay

Replace the text of selected assignments in a prettified workbook.

Fields:
- required `shiftTypes`: flat list of shift IDs or group IDs. Use `OFF` for days off and `ALL` for all working shifts.
- required `displayValue`: single-line string. Use an empty string for a blank cell. A value of only spaces is invalid.
- optional `description`: string

Rules:
- Later rules override earlier rules. Put a group rule first and its exceptions after it. Unmapped shifts display their original IDs, including `OFF`.
- Use `{type: defaults}` to show days off as blank at that position in the rule list. An empty list uses the original shift IDs, including `OFF`.
- Map only `OFF` to an empty value. A blank working shift looks like a day off.
- The prettified workbook always has an Original Assignments worksheet with the exact shift IDs at export time in a person-by-date grid. Days off show `OFF`.
- History and count rules use the display values. History shows `OFF` for a day off with a blank display value. Request targets continue to use original shift IDs.

Example:

```yaml
export:
  shiftDisplay:
    - shiftTypes: ["Evening"]
      displayValue: "E"
    - shiftTypes: ["OFF"]
      displayValue: "O"
  formatting: [{type: defaults}]
  columns: [{type: defaults}]
  rows: [{type: defaults}]
```

---

Path: export.columns.dates

Use `{type: dates}` to place all schedule dates together as one block in `columns`.

Fields:
- required `type`: dates
- optional `weekdayLabels`: `en` (default) shows `Mon` through `Sun`. `zh-TW` shows `一` through `日`. This changes only the weekday header row in the prettified workbook.

---

Path: export.columns.history

Use `{type: history}` to show previous shifts with their shift display values. History is omitted when nobody has prior shifts.

Fields:
- required `type`: history
- optional `header`: text in the first header row. Defaults to `History`.
- optional `description`: string
- optional `displayFormat`: `per-day` (default) shows one column per day. The most recent day is `H-1`, and missing earlier days are blank. `comma-separated` shows `D,D,N,D`. `compact` shows `2D1N1D` by counting consecutive identical shifts with no separator. It shows a blank working shift as a space. These formats do not change any shift assignments or history data.

---

Path: export.columns.default counts

Use `{type: default counts}` in `columns` to place the generated count columns without adding the other defaults.

Fields:
- required `type`: default counts

---

Path: export.columns.empty

Use `{type: empty}` in `columns` to add one blank column.

Fields:
- required `type`: empty

---

Path: export.columns

Order the person information, date block, spacers and count columns in a prettified workbook.

Entries:
- `type: person id`: show person IDs. Optional `header` defaults to empty. Optional `description` describes the rule in the editor.
- `type: people display`: show another value for each person, such as a role or team.
- `type: history`: show previous shifts when anyone has history.
- `type: dates`: place the contiguous date block.
- `type: freeze`: freeze the columns before this entry.
- `type: empty`: insert a blank column.
- `type: default counts`: insert the generated count columns.
- `type: count`: count selected display values per person.
- `type: defaults`: insert the template layout, including Dates and Default Counts.

Rules:
- Person ID columns are optional. Person ID, People Display and History can repeat and appear in any order.
- Include exactly one Dates entry or one Defaults entry. Use at most one Default Counts entry, including the one in Defaults.
- An explicit Freeze entry replaces the Freeze in Defaults. Without either entry, no columns are frozen.

Related paths:
- export.columns.person id
- export.columns.people display
- export.columns.peopleDisplay
- export.columns.freeze
- export.columns.count

Example:

```yaml
export:
  columns:
    - type: person id
      header: "人員"
    - type: people display
      header: "身分"
      peopleDisplay:
        - people: ["ALL"]
          displayValue: "一般"
        - people: ["Senior"]
          displayValue: "資深"
    - type: freeze
    - type: history
    - type: dates
    - type: empty
    - type: default counts
```

---

Path: export.columns.person id

Show person IDs in a column on the Schedule worksheet.

Fields:
- required `type`: `person id`
- optional `header`: text in the first header row. Defaults to empty.
- optional `description`: string

---

Path: export.columns.people display

Show a value for each person, such as a role or team.

Fields:
- required `type`: `people display`
- required `header`: text in the first header row
- required `peopleDisplay`: ordered list of people display rules
- optional `description`: string

---

Path: export.columns.peopleDisplay

Fields:
- required `people`: flat list of person IDs, people group IDs or `ALL`
- required `displayValue`: nonblank, single-line string
- optional `description`: string

Rules:
- Later rules override earlier rules. Put an `ALL` rule first as the fallback. People without a matching rule show a blank cell.

---

Path: export.columns.freeze

Keep the columns before this entry visible while scrolling.

Fields:
- required `type`: `freeze`

Rules:
- Use at most one explicit `freeze` entry. It replaces the freeze that `{type: defaults}` would insert. It adds no column and has no header.

---

Path: export.defaults

Include the live defaults in one section of a custom layout.

Fields:
- required `type`: defaults

Rules:
- Each export list accepts at most one Defaults entry. The entry has no other fields.
- Rules run in list order. The workbook expands the entry in place from the current Schedule Spec.
- Insert a custom style after Defaults to override a default style property. Move count entries before or after Defaults to change their display order.

Example:

```yaml
export:
  formatting:
    - type: defaults
    - type: column
      dates: [WEEKEND]
      backgroundColor: "#ede9fe"
  columns:
    - type: defaults
  rows:
    - {type: header}
    - {type: freeze}
    - {type: people}
    - {type: optimization results}
    - {type: legends}
```

---

Path: export.formatting

Formatting rules selected by their `type`.

Fields:
- all custom variants optionally accept `description`: string
- all custom variants optionally accept `backgroundColor`, `bottomBorderColor`, `rightBorderColor`, and `fontColor`
- all custom variants optionally accept `bold` and `underline`: boolean

Rules:
- Colors use six-digit #RRGGBB strings. `backgroundColor: none` removes a fill that an earlier rule set. Rules with `displayValues` or a shift request `status` cannot use `none`.
- `bold: false` and `underline: false` clear the corresponding font property. Omit a property to keep the earlier style.
- Use `when` and `alert` on `cell` rules and on count-target `row` and `column` rules with `matchHeader`.

Related paths:
- export.formatting.row
- export.formatting.people header
- export.formatting.history
- export.formatting.column
- export.formatting.date header
- export.formatting.history header
- export.formatting.cell

---

Path: export.formatting.row

Format spreadsheet rows for selected people.

Fields:
- required `type`: row
- optional `people`: flat list of person or group IDs. Required without `matchHeader`.
- optional `matchHeader`: unique header of an existing Count row. Omit `people` when using this field.
- optional `when`: list with one `shiftTypeRequirement` condition for a count target
- optional `borderColor`: outline a count cell when its live value crosses the target
- optional `alert`: record qualifying export-time shortfalls
- optional colors

Minimal frontend-compatible YAML:

export:
  formatting:
    - type: row
      people: [P1]
      backgroundColor: '#e0f2fe'

This example is validated and authoritative for this shape. Do not search schedule-spec.yaml for another schema example. Read only enough Schedule Spec text to preserve values and locate the edit anchor. If the user requested a change and you have that anchor, make the edit next.

Related paths:
- export.formatting
- export.formatting.condition.count

---

Path: export.formatting.people header

Format people header cells for selected people.

Fields:
- required `type`: people header
- required `people`: flat list of person or group IDs
- optional colors

Minimal frontend-compatible YAML:

export:
  formatting:
    - type: people header
      people: [P1]
      backgroundColor: '#e0f2fe'

This example is validated and authoritative for this shape. Do not search schedule-spec.yaml for another schema example. Read only enough Schedule Spec text to preserve values and locate the edit anchor. If the user requested a change and you have that anchor, make the edit next.

Related paths:
- export.formatting

---

Path: export.formatting.history

Format history cells for selected people.

Fields:
- required `type`: history
- required `people`: flat list of person or group IDs
- optional colors

Minimal frontend-compatible YAML:

export:
  formatting:
    - type: history
      people: [P1]
      backgroundColor: '#e0f2fe'

This example is validated and authoritative for this shape. Do not search schedule-spec.yaml for another schema example. Read only enough Schedule Spec text to preserve values and locate the edit anchor. If the user requested a change and you have that anchor, make the edit next.

Related paths:
- export.formatting

---

Path: export.formatting.column

Format spreadsheet columns for selected dates.

Fields:
- required `type`: column
- optional `dates`: flat list of date or group IDs. Required without `matchHeader`.
- optional `matchHeader`: unique header of an existing Count column. Omit `dates` when using this field.
- optional `when`: list with one `shiftCount` condition for a count target
- optional `borderColor`: outline a count cell when its live value crosses the target
- optional `alert`: record qualifying export-time shortfalls
- optional colors

Rules:
- For a day-of-month request such as 'the 1st', use the quoted two-digit selector `01`. Do not replace it with a full date unless the user supplied that full-date selector.

Minimal frontend-compatible YAML:

export:
  formatting:
    - type: column
      dates: ['01']
      fontColor: '#ff0000'

This example is validated and authoritative for this shape. Do not search schedule-spec.yaml for another schema example. Read only enough Schedule Spec text to preserve values and locate the edit anchor. If the user requested a change and you have that anchor, make the edit next.

Related paths:
- export.formatting
- export.formatting.condition.count

---

Path: export.formatting.date header

Format both header rows for the selected dates.

Fields:
- required `type`: date header
- required `dates`: flat list of date or group IDs
- optional colors

Minimal frontend-compatible YAML:

export:
  formatting:
    - type: date header
      dates: [FIRST]
      backgroundColor: '#e0f2fe'

This example is validated and authoritative for this shape. Do not search schedule-spec.yaml for another schema example. Read only enough Schedule Spec text to preserve values and locate the edit anchor. If the user requested a change and you have that anchor, make the edit next.

Related paths:
- export.formatting

---

Path: export.formatting.history header

Format both header rows of each History column.

Fields:
- required `type`: history header
- optional colors

Rules:
- If `export` is absent, add this `export` mapping at the top level. Other export lists may be omitted.

Minimal frontend-compatible YAML:

export:
  formatting:
    - type: history header
      backgroundColor: '#e0f2fe'

This example is validated and authoritative for this shape. Do not search schedule-spec.yaml for another schema example. Read only enough Schedule Spec text to preserve values and locate the edit anchor. If the user requested a change and you have that anchor, make the edit next.

Related paths:
- export.formatting
- export.formatting.history

---

Path: export.formatting.cell

Format schedule cells selected by people, dates, and shift types or display values.

Fields:
- required `type`: cell
- required `people` and `dates`: flat string-reference lists
- optional `shiftTypes`: flat string-reference list that matches the original assignments
- optional `displayValues`: flat list of nonblank, single-line texts of at most 255 characters that match the displayed cell text
- optional common formatting fields
- optional `when`: formatting condition mapping
- optional `borderColor`: #RRGGBB string
- optional `patternColor`: #RRGGBB string
- optional `alert`: boolean

Rules:
- Use exactly one of `shiftTypes` and `displayValues`.
- A `displayValues` rule becomes an Excel conditional format, so the color follows edits in the workbook. It supports only `backgroundColor`, `fontColor`, `bold` and `underline`, without `when`. It applies only to prettified workbooks.
- Standard template Defaults fill Saturday and Sunday columns, then fill `FREEDAY` columns and remove the fill from `WORKDAY` columns when those date groups exist. They add a right border to Saturday columns.
- The last matching rule that sets a style property wins for that property. A `backgroundColor` changes the fill only. Set `fontColor` explicitly for light text on a dark fill. A `displayValues` rule after Defaults can replace a nurse ward fill with `backgroundColor` while keeping any font color.
- `when` is a list of conditions, for example `[{type: shiftRequest, status: unmet}]`. With `when`, `shiftTypes` selects the requested shift types.
- Both templates make unmet personal requests, which name one person item and one date item, bold with a thick blue border. Met personal requests keep the plain cell. An unmet personal request with an absolute weight of at least 11 billion has a thick red border. Nurse ward template Defaults show the requested shift with white dots when a personal request is unmet and underline unmet requests labeled `primary shift`.
- A rule with `status` becomes an Excel conditional format that compares the cell text with the display values of the requested shift types, so it follows edits. It supports only `backgroundColor`, `fontColor`, `bold`, `underline`, `borderColor`, `patternColor` and `alert`. A shift request rule with `borderColor` draws a thick outline around the cell. With `status` the outline follows edits. `patternColor` needs `status` and draws dots over 25% of the cell, on `backgroundColor` or on the fill of an earlier rule.
- `alert: true` needs `status: unmet`. Each unmet request that the rule matches in the solved assignments counts as one alert in the optimization progress, even when the rule has no style. A request that several alert rules match counts once. Use alerts for the misses the user wants to watch, such as requests above a weight.
- The workbook lists each `when` rule below the roster with its style and `description`.

Minimal frontend-compatible YAML:

export:
  formatting:
    - type: cell
      people: [ALL]
      dates: [ALL]
      displayValues: [D]
      backgroundColor: '#fef9c3'
    - type: cell
      people: [ALL]
      dates: [ALL]
      shiftTypes: [ALL]
      bold: true
      when:
        - type: shiftRequest
          status: unmet

This example is validated and authoritative for this shape. Do not search schedule-spec.yaml for another schema example. Read only enough Schedule Spec text to preserve values and locate the edit anchor. If the user requested a change and you have that anchor, make the edit next.

Related paths:
- export.formatting
- export.formatting.condition
- preferences.shift request

---

Path: export.formatting.condition

Conditionally apply a cell formatting rule based on a matching shift request.

Fields:
- Use one present shift request condition. An unmet avoid request can also specify absent conditions for the same person, date, and assigned shift.

Rules:
- Shift request conditions are supported by rules with `type: cell`. Count conditions are supported by Count row and column styles.

Related paths:
- export.formatting.cell
- export.formatting.condition.shiftRequest

---

Path: export.formatting.condition.shiftRequest

Select the shift requests that control conditional cell formatting.

Fields:
- required `type`: `shiftRequest`
- optional `presence`: `present` (default) or `absent`
- optional `matchShift`: `assigned`, required for an absent condition
- optional `labels`: flat list of shift request labels
- optional `requestShape`: flat list containing person-item-to-date-item, people-group-to-date-item, person-item-to-date-group, people-group-to-date-group, or ALL
- optional `status`: met or unmet
- optional `weightRange`: two-value numeric list

Rules:
- `labels` matches a request that has any of the listed labels. `requestShape` matches what the request selects, whatever its labels.
- The built-in `ALL` people selector has the same request shape as a named people group.
- `weightRange` must contain exactly [minimum, maximum], with minimum no greater than maximum.

Related paths:
- export.formatting.cell
- export.formatting.condition

---

Path: export.formatting.condition.count

Compare an existing count cell with a labeled scheduling target.

Fields:
- required `type`: `shiftCount` for a count column, or `shiftTypeRequirement` for a count row
- required `labels`: flat list of scheduling preference labels
- required `compare`: `below` or `above`
- optional `compareTo`: `required` or `preferred`. Required for staffing targets. `preferred` uses the required count when the requirement has no preferred count.
- optional `reduction`: `sum`. Adds the selected targets that apply to the same count cell.

Rules:
- Apply the style to the count selected by `matchHeader`. The format compares the live workbook count with the selected target.
- Export alerts count exact solved assignments.
- Without `reduction`, at most one selected target can apply to each count cell. With `reduction: sum`, the format compares each cell with the sum of its targets. Export alerts still check each target alone and count a target once when several styles select it.

Related paths:
- export.formatting.row
- export.formatting.column

---

Path: export.columns.count

Add a per-person column that counts selected display values over selected dates.

Fields:
- required `type`: count
- required `header`: string
- required `countDisplayValues`: flat list of single-line strings. Use an empty string to count blank cells
- optional `countDisplayValueCoefficients`: [selected display value, positive integer] pairs
- required `countDates`: flat list of date or group IDs. Use ALL for the entire schedule range
- optional `description`: string and `rightBorderColor`: #RRGGBB string

Rules:
- Include one Dates or Defaults entry in `export.columns`.
- Each count recalculates from the edited roster, including empty cells if selected.
- Compare complete cell values as exact, case-sensitive text. Each selected value can have one weight, which defaults to 1.

Minimal frontend-compatible YAML:

export:
  columns:
    - type: defaults
    - type: count
      header: Nights
      countDisplayValues: [N]
      countDates: [ALL]

This example is validated and authoritative for this shape. Do not search schedule-spec.yaml for another schema example. Read only enough Schedule Spec text to preserve values and locate the edit anchor. If the user requested a change and you have that anchor, make the edit next.

Related paths:
- export
- export.rows

---

Path: export.rows

Order the row blocks in a prettified workbook. In Standard, `{type: defaults}`
expands to `header`, `freeze`, `people`, `alert total`, `optimization results`, `empty`,
`default counts`, `empty` and `legends`. Nurse ward (compact) leaves out `optimization results`
and puts `alert total` after `default counts`. Its `default counts`
end with an `empty` entry and Senior rows when the `Role` column shows `Senior`, `Admin` or `Head Nurse`.
With a single `Role` column, the `D Count`, `E Count`, and `N Count` rows count people whose Role shows
`Nurse`, `Senior`, `Admin`, or `Head Nurse`. With no Role column, these rows count everyone.

Entries:
- `type: header`: the date and weekday header rows.
- `type: people`: all assignment rows.
- `type: freeze`: freeze the rows above this entry. An explicit Freeze replaces the one in Defaults.
  Without a Freeze entry, no rows are frozen.
- `type: empty`: add one blank row at this position. Use as many as needed.
- `type: optimization results`: Score and Status together. An explicit block sets the position and replaces the one in Defaults.
- `type: alert total`: export-time alert count. An explicit block sets the position and replaces the one in Defaults. The workbook omits this row when no alert rules apply to the layout.
- `type: default counts`: template-generated count rows expanded at this position.
- `type: legends`: legends for the styles used in the workbook.
- `type: count`: a per-date count across selected people.

Use each named block at most once after applying the Freeze, Optimization Results and Alert Total overrides.
Empty and Count entries can repeat. Move a count before Header to show it above the headers.
To hide an optional block supplied by Defaults, expand Defaults into individual entries and leave out that block.

Fields:
- required `type`: one of the entries above or `defaults`
- required `header`: string for a count row
- required `countDisplayValues`: flat list of single-line strings. Use an empty string to count blank cells
- optional `countDisplayValueCoefficients`: [selected display value, positive integer] pairs
- required `countPeople`: flat list of person or group IDs. Use ALL to count every person
- optional `countColumnValues`: count only the selected people whose People Display cell shows a listed value. See export.rows.countColumnValues
- optional `description`: string and `bottomBorderColor`: #RRGGBB string

Rules:
- The same live count and weight rules as `export.columns.count` apply. People selectors use Schedule Spec IDs and groups.

Minimal frontend-compatible YAML:

export:
  rows:
    - type: count
      header: Night staffing
      countDisplayValues: [N]
      countPeople: [ALL]
    - {type: header}
    - {type: freeze}
    - {type: people}
    - {type: default counts}
    - {type: optimization results}
    - {type: legends}

This example is validated and authoritative for this shape. Do not search schedule-spec.yaml for another schema example. Read only enough Schedule Spec text to preserve values and locate the edit anchor. If the user requested a change and you have that anchor, make the edit next.

Related paths:
- export
- export.columns.count
- export.rows.countColumnValues

---

Path: export.rows.countColumnValues

Count only the people whose cell in one People Display column shows one of the values. Editing that cell in the
workbook updates the count.

Fields:
- required `header`: the header of exactly one People Display column
- required `values`: flat list of nonblank, single-line strings. A cell matches when it shows any of them. The match is case-sensitive.

Rules:
- `countPeople` still selects the people first. Give the People Display columns distinct headers. Renaming the column on the Export Layout page also renames this header.
