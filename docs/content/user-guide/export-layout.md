# Export Layout (匯出版面)

[Open Export Layout](https://nursescheduling.org/export-layout){ .md-button .md-button--primary }

Export Layout controls workbook styles and count summaries. Style rules apply
with **Prettify XLSX** on or off. When enabled, **Prettify XLSX** also adds
history, shift request annotations, and count summaries. The default layout
marks dates in `FREEDAY` and includes common counts.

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

Drag leading columns into any order. You can repeat or remove Person ID,
People Display, and History columns. Delete every **History** entry to hide
history. Delete **Defaults** to remove all the columns it provides. The
columns before **Freeze** stay visible while you scroll the dates. A layout
can have one explicit **Freeze** entry, which replaces the freeze in
**Defaults**. With no freeze entry, no column stays visible.

Add a **Shift Display** rule, select shift types or groups, and enter the
text to display. Later rules override earlier rules, so put a group rule
first and its exceptions after it.
Select **OFF** to show a day-off value such as `O`. Unmapped shifts display
their IDs, including `OFF`. Leave **Display Value** empty to show a blank
cell. Request annotations can append text to any of these cells.

By default, **Shift Display Rules** holds one **Defaults** entry with the rule
`OFF` → blank, so days off show a blank cell. Select **Expand** on it to edit
the rule. **Add** keeps the Defaults entry, and **Delete** removes its rule.
The page warns when a rule shows a working shift as a blank cell, because
that cell looks like a day off.

For the ward, one rule can select `Evening` and show `E` for `E`,
`E+`, and `E~`. The workbook always includes an **Original Assignments**
worksheet. It shows one person per row and one date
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
These rules compare the whole cell text. They support background colors, font
colors and bold, and apply only to prettified workbooks. Put the rules before
**Defaults** so the default red font for unmet requests stays visible.

The default style fills both History header rows and the history cells in
pale yellow. It fills both date header rows in pale green for dates in
`FREEDAY`. Friday and Sunday columns get a gray right border, regardless of
whether those dates are in `FREEDAY`.

Use `#RRGGBB` color values. Count coefficients are optional and default to `1`.
Rules apply in displayed order within each section, so later styles can change
earlier ones.

### Shift request markings

The default layout makes each individual shift request bold and turns an unmet
request red. To change the markings, add a **Style** rule with type **cell**
and set **Match** to **Shift requests**. **Shift Types** selects the requested
shift types. **Status** limits the rule to met or unmet requests.

The workbook checks the status when someone edits a cell. It compares the cell
text with the display values of the requested shift types. For example, if
`D+`, `D` and `D~` all show `D`, a request for any of them is met by a cell
that shows `D`. Give shifts separate display values if a request must tell
them apart. A rule with a status supports background colors, font colors and
bold.

Below the roster, the workbook shows each shift request rule in its style with
its description. The workbook has no Excel notes.

The **Request Review** worksheet lists each individual request. A row shows the
cell, person, date, description, requested shift, display values, hard or soft
and weight. The roster value and status update when someone edits the roster.
The person name comes from the first Person ID column or from **Original
Assignments** when the roster has no Person ID column. Select the cell
address to open the roster cell.

Export Layouts saved before this change used `appendText` or `when.preference`.
The app shows a warning and uses the default layout instead. It removes the
`note` of other rules and keeps the rest of each rule.

### Alerts during optimization

An alert counts a miss that you want to watch while the optimizer searches.
Turn on **Alert** in a shift request rule whose **Status** is **Unmet**. For
example, set the weight range to the weight of your most important requests.
Each unmet request that the rule matches counts as one alert, and the progress
chart shows the number of alerts for each solution. A request that several
alert rules match counts once. Alerts compare the exact assigned shifts, so a
request for `D+` is unmet when the person works `D`, even if both show `D`. The
default layout has no alert rules.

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
total. Default request details appear on the **Request Review** worksheet.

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

All five sections start with one **Defaults** entry each. The workbook
generates their contents from the current Schedule Spec. Select **Add Export Rule** to add a
custom entry, then move it before or after **Defaults**. Put a custom style
after **Defaults** to override a property set by a default style.

Select **Show Entries** on a **Defaults** entry to list the entries that it
generates now. Select **Expand** to replace it with those entries, so you can
edit, move, or delete each one. Expanded entries stay as they are when people,
dates, or shift types change later. Remove **Defaults** to use only your own
entries in that section. Select **Add Defaults** in the section header to
restore it.

Select **Reset** in a section header to replace that section's entries with its
defaults. The button appears when the section differs from its defaults.
Select **Undo** to restore the replaced entries.

Renaming or deleting people, dates, or shifts updates references in custom
entries. For example, an **Extra Column** can count one shift across `ALL`
dates for each person.

Omit `export` to use the default layout. Omit any of its five lists to use
that section's defaults. In a custom list, place one `type: defaults` entry at
any position to include the defaults there. Set a list to `[]` to leave that
section empty.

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
