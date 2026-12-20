# Frontend-editable Schedule Spec YAML

## Core structure: dates, people, and shift types

The public anonymized ward example is `/reference/examples/large-ward-with-87-people-2025-11.yaml`.
Use it as a reference. `/workspace/schedule-spec.yaml` remains the user's current Schedule Spec.

---

This document intentionally groups related shapes. Read it once when working in this domain instead of searching for each field separately.

When adding a person without a supplied description, set `description: ''` on the new item.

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
- Before renaming an item or group, confirm the new ID does not collide with any item or group ID in that section.
  If it does, explain the collision and leave the Schedule Spec unchanged.
- A rename updates the declared ID and every exact reference to it. People IDs may occur in people groups,
  preferences, and export rules. Shift-type IDs may occur in shift-type groups, people history, preferences, and
  export rules. Group IDs may occur in preferences and export rules. Do not replace substrings inside other IDs.

---

Path: schedule_spec

Top-level frontend-editable Schedule Spec document.

Fields:
- required `apiVersion`: alpha
- required `dates`
- required `people`
- required `shiftTypes`
- required `preferences`
- optional `appVersion`: string
- optional `description`: string
- optional `export`: mapping, defaults in all three sections when omitted

Related paths:
- dates
- people
- shiftTypes
- preferences
- export

---

Path: dates

Date range and reusable date groups.

Fields:
- required `range`: mapping
- optional empty `items`: list, default []
- optional `groups`: list, default []

Rules:
- Calendar dates are generated from `range`. Do not add entries to `items`. Preserve an existing empty `items` field unless the user asks to remove it.

Related paths:
- dates.range
- dates.groups

---

Path: dates.range

Inclusive calendar range for the schedule.

When resetting to empty Schedule Spec, use `range: {}`. Clear the description,
all items and groups, and export settings. Keep only the `at most one shift per day`
preference. This empty editor state is valid. Set a date range before optimization.

Fields for a configured range:
- required `startDate`: YYYY-MM-DD
- required `endDate`: YYYY-MM-DD

Rules:
- `endDate` must be on or after `startDate`.
- Expanding means moving `startDate` earlier or `endDate` later. Before any expansion, ask whether to renew the Taiwan
  holiday groups and wait for an explicit answer. Do not edit the Schedule Spec in the question turn.
- A date ID is `DD` for a single-month range, `MM-DD` for a multi-month range within one year, and `YYYY-MM-DD` for a
  range crossing years. If a range change selects a different format, migrate every concrete date reference in date
  groups, preference `date` and `countDates` fields, and export date selectors to the new format.
- If Taiwan holiday renewal is declined, preserve every existing date group and migrate only concrete member IDs as
  required by the range's new ID format. Do not add newly covered dates to WORKDAY or FREEDAY.
- If Taiwan holiday renewal is accepted, read `/reference/taiwanHolidays.ts`. Its exported support bounds,
  `SPECIAL_DATE_INFO`, day-type logic, and group builder are the single authoritative source. Reproduce the builder's
  WORKDAY and FREEDAY output for the new range. Preserve other date groups while migrating their concrete members.
- When shrinking the range, remove every now-out-of-range date in one coordinated file edit. Date selectors can occur in `dates.groups[].members`, preference `date` or `countDates`, export formatting `dates`, and export count column `countDates`. Search once with `rg` for all equivalent day, month-day, and full-date forms of the removed dates. Do not repeat that search by section or inspect unrelated preferences. Read containing blocks only where an entry may need deletion, then make the remaining replacements together. If an explicit preference or export rule loses its entire date scope, delete that entry instead of leaving an empty selector or omitting the selector, which could broaden its meaning.

Minimal frontend-compatible YAML:

dates:
  range:
    startDate: 2026-01-01
    endDate: 2026-01-31

This example is validated and authoritative for this shape. Do not search schedule-spec.yaml for another schema example. Read only enough Schedule Spec text to preserve values and locate the edit anchor. If the user requested a change and you have that anchor, make the edit next.

Related paths:
- dates
- dates.selectors
- dates.groups

---

Path: dates.selectors

Supported string selectors for one date or a set of dates.

Fields:
- concrete date: D within a single-month schedule, MM-DD within a single-year schedule, or YYYY-MM-DD
- reserved set: ALL, WEEKDAY, WEEKEND, or MONDAY through SUNDAY
- named date-group ID

Rules:
- Use ASCII digits (0-9) in dates. Every resolved concrete date must fall inside `dates.range`. Use individual dates or a named date group for several days. Raw expressions such as `01~03` are rejected.

Related paths:
- dates.range
- dates.groups

---

Path: dates.groups

Named selectors that contain dates or other date-group IDs.

Fields:
- required `id`: string
- required `description`: string, which may be empty
- required `members`: flat list of string references

Rules:
- Date members must resolve inside `dates.range`.
- Members may name concrete dates, date keywords, weekdays, or groups defined earlier in the list.
- Group IDs must be unique. They cannot be reserved date keywords or weekdays. They cannot look like a day-of-month, MM-DD, or YYYY-MM-DD date or a date range expression such as `3~4`. Reserved-name checks are case-insensitive.

Minimal frontend-compatible YAML:

dates:
  groups:
    - id: FIRST
      description: ''
      members: ['2026-01-01', '2026-01-02']

This example is validated and authoritative for this shape. Do not search schedule-spec.yaml for another schema example. Read only enough Schedule Spec text to preserve values and locate the edit anchor. If the user requested a change and you have that anchor, make the edit next.

Related paths:
- dates
- dates.range
- dates.selectors

---

Path: people

People and reusable people groups.

Fields:
- required `items`: list
- optional `groups`: list, default []

Rules:
- Frontend IDs and references must be strings.

Related paths:
- people.items
- people.groups

---

Path: people.items

People available for scheduling.

Fields:
- required `id`: string
- required `description`: string, which may be empty
- optional `history`: flat list of shift-type IDs or OFF

Rules:
- Person IDs must be unique and cannot case-insensitively equal the reserved selector ALL.
- History may contain concrete shift-type IDs or OFF, but not ALL or shift-type group IDs.
- Keep explicit OFF entries when importing supplied history. An empty list means no history was supplied.
- To remove a person entirely, remove their item, every group membership, and every preference that names only that person in the same coordinated file edit. Locate every exact reference with `rg --word-regexp` and bounded context.

Minimal frontend-compatible YAML:

people:
  items:
    - id: P1
      description: ''
      history: [D]
    - id: P2
      description: ''
      history: []

This example is validated and authoritative for this shape. Do not search schedule-spec.yaml for another schema example. Read only enough Schedule Spec text to preserve values and locate the edit anchor. If the user requested a change and you have that anchor, make the edit next.

Related paths:
- people
- people.groups
- shiftTypes.items

---

Path: people.groups

Named selectors that contain people or other people-group IDs.

Fields:
- required `id`: string
- required `description`: string, which may be empty
- required `members`: flat list of string references

Rules:
- Group IDs must be unique across people and groups and cannot case-insensitively equal the reserved selector ALL.
- Members may name people or groups defined earlier in the list.

Minimal frontend-compatible YAML:

people:
  groups:
    - id: ALL_NURSES
      description: ''
      members: [P1, P2]

This example is validated and authoritative for this shape. Do not search schedule-spec.yaml for another schema example. Read only enough Schedule Spec text to preserve values and locate the edit anchor. If the user requested a change and you have that anchor, make the edit next.

Related paths:
- people
- people.items

---

Path: shiftTypes

Shift types and reusable shift-type groups.

Fields:
- required `items`: list
- optional `groups`: list, default []

Rules:
- Frontend IDs and references must be strings.

Related paths:
- shiftTypes.items
- shiftTypes.groups

---

Path: shiftTypes.items

Individual shift types.

Fields:
- required `id`: string
- required `description`: string, which may be empty

Rules:
- Shift-type IDs must be unique and cannot case-insensitively equal the reserved selectors ALL or OFF.
- To remove a shift type entirely, remove its item, every group membership, every occurrence in people history, and
  every exact preference or export reference in one coordinated edit. Remove a preference or export rule if deleting
  the shift type leaves its required shift-type selector empty. Do not alter IDs that merely contain the deleted ID.

Minimal frontend-compatible YAML:

shiftTypes:
  items:
    - id: D
      description: Day
    - id: N
      description: Night

This example is validated and authoritative for this shape. Do not search schedule-spec.yaml for another schema example. Read only enough Schedule Spec text to preserve values and locate the edit anchor. If the user requested a change and you have that anchor, make the edit next.

Related paths:
- shiftTypes
- shiftTypes.groups

---

Path: shiftTypes.groups

Named selectors that contain shift types or other shift-type-group IDs.

Fields:
- required `id`: string
- required `description`: string, which may be empty
- required `members`: flat list of string references

Rules:
- Group IDs must be unique across shift types and groups and cannot case-insensitively equal the reserved selectors ALL or OFF.
- Members may name shift types or groups defined earlier in the list.
- Keep Day, Evening, and Night assignments separate when the user distinguishes those categories.
- Do not include evening or night shifts in Day unless the user explicitly requests that membership.
- Preserve existing group membership unless its change is requested. Only ALL includes every shift type automatically.

Minimal frontend-compatible YAML:

shiftTypes:
  groups:
    - id: WORK
      description: ''
      members: [D, N]

This example is validated and authoritative for this shape. Do not search schedule-spec.yaml for another schema example. Read only enough Schedule Spec text to preserve values and locate the edit anchor. If the user requested a change and you have that anchor, make the edit next.

Related paths:
- shiftTypes
- shiftTypes.items
