# Export Layout (匯出版面)

[Open Export Layout](https://nursescheduling.org/export-layout){ .md-button .md-button--primary }

Export Layout controls workbook styles and count summaries. Style rules apply
with **Prettify XLSX** on or off. When enabled, **Prettify XLSX** also adds
history, shift request annotations, and count summaries. The default layout
already covers weekends and common counts.

## Real scenario example

The anonymized ward uses the default layout. The workbook highlights
requested and unmet shifts and includes counts for its shift types.

![The ward’s generated style and count rules](../assets/images/user-guide/18-real-export-layout.png)

## Customize the layout

- **Leading Columns** sets the columns before the dates.
- **Shift Display** changes visible assignments in a prettified workbook.
- **Style** changes selected cells, rows, columns, or history areas.
- **Extra Column** adds a per-person count over selected dates and shifts.
- **Extra Row** adds a per-date count over selected people and shifts.

Select **Add Export Rule** and choose a **Rule Kind**, or select **Add** in a
section header to start with the **Rule Kind** of that section.

Each entry and each people display rule can have a **Description**. It
appears in the editor and the Schedule Spec YAML, but not in the workbook.

By default, the workbook shows person IDs and, when any person has history, a
**History** column. The person IDs stay visible while you scroll the dates.
**Leading Columns** then shows one **Defaults** entry. Select **Expand** on it
to list the person ID, **Freeze**, and **History** entries, so you can change
them. Select **Add** in the **Leading Columns** header to add a
**People Display** column, such as a role or team.
Each rule selects people or groups and sets the text to display. Select
**Choose People** to show the people list of a rule. Drag a rule to change
its order. Later rules override earlier rules, so put an `ALL` rule first as
the fallback. People without a matching rule show a blank cell.

Drag leading columns into any order. Each column type can repeat, but the
layout needs at least one person ID column. Delete every **History** column to
hide history. The columns above the **Freeze** entry stay visible while you
scroll the dates. A layout has at most one **Freeze** entry. Without it, no
column stays visible.

Add a **Shift Display** rule, select shift types or groups, and enter the
text to display. Later rules override earlier rules, so put a group rule
first and its exceptions after it.
Select **OFF** to show a day-off value such as `O`. Unmapped shifts display
their IDs, including `OFF`. Leave **Display Value** empty to show a blank
cell. Request annotations can append text to any of these cells.

By default, **Shift Display Rules** holds one **Defaults** entry with the rule
`OFF` → blank, so days off show a blank cell. Select **Expand** on it to edit
the rule. Your own rules replace the default rule, so the first rule that you
add keeps `OFF` → blank before it. The page warns when a rule shows a working
shift as a blank cell, because that cell looks like a day off.

For the ward, one rule can select `Evening` and show `E` for `E`,
`E+`, and `E~`. When you list shift display rules, the workbook includes an
**Original Assignments** worksheet. It shows one person per row and one date
per column. Date headers show just the day within one month, month and day
across multiple months, or the year too when the schedule crosses a year
boundary. A hidden row retains the full dates. Each assignment cell shows the
original shift ID at export time, or `OFF` for a day off. The score and solver
status appear below the grid. The **Version** worksheet contains the app build
version in cell A1. History and count rules use the original IDs.

To color assignments, add a **Style** rule with type **cell** and set
**Match** to **Display values**. Enter one value per line, such as `D` or `O`,
and choose a background or font color. The workbook stores the rule as an Excel
conditional format, so a cell changes color when someone edits its text.
These rules compare the whole cell text, so a cell with request text appended,
such as `D [D]`, keeps its default color. They support only background and font
colors and apply only to prettified workbooks. When a display value rule exists,
the default weekend and holiday fills mark only the date headers. Put the rules
before **Defaults** so the default red font for unmet requests stays visible.

Use `#RRGGBB` color values. Count coefficients are optional and default to `1`.
Rules apply in displayed order within each section, so later styles can change
earlier ones. In request annotations, `{shiftType}` uses the original target.
Use `{shortShiftType}` to show `O` for `OFF` when no shift type or group uses
`O` (case-insensitive).

### Counts that update when you edit the workbook

Add an **Extra Column** or **Extra Row**. Select the labels to count or enter
one display value per line. Selecting a label adds its line. Selecting it
again removes that line.
Choose the dates or people to include and turn on **Prettify XLSX**. Every
total includes its value at export time and recalculates when you edit the
workbook. Counts match whole cell values as exact text, including case. A displayed `D` counts
once even if several shift types share that value. Select **Blank** to count
empty cells. Enter numeric-looking labels as text.

Each selected value has a weight of 1 unless you set another positive whole
number. Export Layout warns when no shift can display any of the values in a
count. You can still type a matching label into the workbook to change the
total. Default request details appear in Excel notes. Custom rules that append
text change the value a count must match.

```yaml
export:
  extraColumns:
    - type: count
      header: Days off
      countDisplayValues: ['']
      countDates: [ALL]
  extraRows:
    - type: count
      header: On duty
      countDisplayValues: [D, E, N]
      countPeople: [ALL]
```

### Defaults and reset

Style rules and count sections start with one **Defaults** entry each. The workbook generates their
contents from the current Schedule Spec. Select **Add Export Rule** to add a
custom entry, then move it before or after **Defaults**. Put a custom style
after **Defaults** to override a property set by a default style.

Select **Show Entries** on a **Defaults** entry to list the entries that it
generates now. Select **Expand** to replace it with those entries, so you can
edit, move, or delete each one. Expanded entries stay as they are when people,
dates, or shift types change later. Remove **Defaults** to use only your own
entries in that section. Select **Add Defaults** in the section header to
restore it.

Select **Reset** in a section header, or the matching button in the
**Reset Data** panel, to replace all entries of that section with its defaults.
Each section returns to one **Defaults** entry.
**Reset to Defaults** resets every section. Select **Undo** to restore the
replaced entries.

Renaming or deleting people, dates, or shifts updates references in custom
entries. For example, an **Extra Column** can count one shift across `ALL`
dates for each person.

YAML omits `export` for the default layout. A custom layout can place
`type: defaults` at any position in the formatting and count lists.
Within an explicit `export` mapping, a missing or empty formatting or count list
has no entries. A missing `shiftDisplay` or `leadingColumns` list uses its
defaults.

```yaml
export:
  leadingColumns:
    - {type: person id, header: 人員}
    - type: people display
      header: 身分
      peopleDisplay:
        - {people: [ALL], displayValue: 一般}
        - {people: [Senior], displayValue: 資深}
    - {type: freeze}
    - {type: history}
  shiftDisplay:
    - shiftTypes: [Evening]
      displayValue: E
    - shiftTypes: [OFF]
      displayValue: O
  formatting:
    - {type: cell, people: [ALL], dates: [ALL], displayValues: [D], backgroundColor: "#fef9c3"}
    - {type: defaults}
  extraColumns: [{type: defaults}]
  extraRows: [{type: defaults}]
```

The solver model is unchanged by export layout rules. Continue with
[Save and Load](save-and-load.md) or [Optimize and Export](optimize-and-export.md).
