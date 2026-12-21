# Export Layout (匯出版面)

[Open Export Layout](https://nursescheduling.org/export-layout){ .md-button .md-button--primary }

!!! warning "Beta"
    Export Layout can change in later versions. After an update, a layout that
    the new version can't read can return to the default layout. Keep a copy of
    the Schedule Spec YAML if you need to recreate a custom layout.

Export Layout controls workbook styles, shift display, columns, rows, and
count summaries. Style rules for selected cells apply with **Prettify XLSX**
on or off. **Prettify XLSX** enables the custom layout and adds **Original
Assignments**. When there are personal requests, it also adds **Request
Review**. The default layout marks dates in `FREEDAY` and includes common counts.

## Real scenario example

The anonymized ward uses the nurse ward compact template. The workbook shows
shift letters with their own fills, adds Role and Shift columns, and
highlights requested and unmet shifts. It underlines shifts outside a nurse's
monthly primary shift and includes counts for its shift display values.

![The ward’s columns after expanding Defaults](../assets/images/user-guide/18-real-export-layout.png)

## Customize the layout

- **Columns** orders person information, the Dates block, and per-person count columns.
- **Shift Display** changes visible assignments in a prettified workbook.
- **Style** changes selected cells, rows, columns, or history areas.
- **Rows** orders the header, people, Alert Total, Optimization Results, counts, and Legends.

Select **Add Export Rule** and choose a **Rule Kind**, or select **Add** in a
section header to start with the **Rule Kind** of that section.

Most entries and each people display rule can have a **Description**. It
appears in the editor and the Schedule Spec YAML. In the workbook, only style
rule descriptions appear, as legend labels.
Dates, Empty, Freeze, and the Rows entries other than counts have no description.

By default, the workbook shows person IDs and, when any person has history,
one **History** column per day. The person IDs stay visible while you scroll the dates.
The **Columns** Defaults card generates **Person ID**, **Freeze**,
**History**, **Dates**, an **Empty Column**, and **Default Counts**. Select
**Add Column** and choose a **Column Type**. **Count** adds
a total for each person. **People Display** adds person information, such as
a role or team.
Each rule selects people or groups and sets the text to display. Select
**Choose People** to show the people list of a rule. Drag a rule to change
its order. Later rules override earlier rules, so put an `ALL` rule first as
the fallback. People without a matching rule show a blank cell.

Drag entries into workbook order. You can edit the Person ID and History
headers, and delete either column if you do not need it. The **Original
Assignments** worksheet keeps the person IDs. All dates stay together
in one block. You can move other columns before or after it, but not between
dates. New person columns and Freeze go before Dates. New counts and **Empty**
spacers go to the end. You can move or delete a spacer.
Columns before **Freeze** stay visible while you scroll. Move Freeze
to the top of the list if you do not want to freeze any columns.

On the **Dates** card, select **Edit** to change **Weekday labels** for
**Prettify XLSX**. Choose **English (3 letters)** (`Mon` through `Sun`) or
**繁體中文** (`一` through `日`). This changes the weekday row, not the date
numbers. In Schedule Spec YAML, set `weekdayLabels: zh-TW` on the `dates`
entry. Omit the field or use `en` for English.

On the **History** card, select **Edit** and set **Display format** for the
prettified workbook. For example, with history `D,D,N,D`:

- **One column per day** (`displayFormat: per-day`, the default) shows `H-4` through `H-1`.
  The most recent shift goes in `H-1`. Earlier cells stay blank for people with shorter histories.
- **Comma-separated** (`displayFormat: comma-separated`) shows `D,D,N,D`.
- **Compact (count before shift)** (`displayFormat: compact`) shows `2D1N1D`.
  The editor warns if any display value starts with a digit. Two days that show `2D` look like `22D`.

Set `displayFormat` on the `type: history` entry in `export.columns`. All three
formats show the same display values as the date cells. A day off with a blank
display value shows `OFF`, because a blank History cell can also mean no
history. Compact History shows any other blank display value as a space. The
formats do not change the saved history or the solver. Use **Style** to change the History colors and borders.

Add a **Shift Display** rule, select shift types or groups, and enter the
text to display. Later rules override earlier rules, so put a group rule
first and its exceptions after it.
Select **OFF** to show a day-off value such as `O`. Unmapped shifts display
their IDs, including `OFF`. Leave **Display Value** empty to show a blank
cell.

By default, **Shift Display Rules** holds one **Defaults** entry. In the
standard template, it holds the rule `OFF` → blank, so days off show a blank
cell. Select **Expand** on it to edit the rule. **Add** keeps the Defaults entry, and **Delete** removes its rule.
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
version in cell A1. History and count rules use the display values.

To color assignments, add a **Style** rule with type **cell** and set
**Match** to **Display values**. Enter one value per line, such as `D` or `O`,
and choose a background or font color. The workbook stores the rule as an Excel
conditional format, so a cell changes color when someone edits its text.
These rules compare the whole cell text. They support background colors, font
colors, bold and underline, and apply only to prettified workbooks. The last
matching rule that sets a style property wins for that property. A background
color changes the fill only, even on a dark background. Set **Font Color**
explicitly when a cell needs light text.
For **Bold** and **Underline**, choose **Inherit** to keep earlier formatting
or **Off** to clear it. **Off** saves `false` in the Schedule Spec YAML.
LibreOffice Calc can show only the first matching conditional format when
separate conditional formats overlap.

The default style of the standard template fills both History header rows and the history cells in
pale yellow. It fills Saturday and Sunday columns in pale blue. When the
Schedule Spec has these date groups, `FREEDAY` columns are pale green and
`WORKDAY` columns have no fill, so a holiday looks like a day off and a make-up
workday looks like a weekday. Saturday columns get a gray right border,
regardless of the date groups.

Use `#RRGGBB` color values. Select **No fill** for the background to remove a
fill that an earlier rule set. In Schedule Spec YAML, this is
`backgroundColor: none`. Rules that match display values or a request status
cannot use it, because an Excel conditional format can add a fill but cannot
remove one. Count coefficients are optional and default to `1`.

### Shift request markings

Both templates use bold text and a thick blue border for unmet requests that
name one person and one date. A met request keeps the plain cell. A thick red
border replaces the blue one when an unmet personal request has a weight of at
least 11 billion in absolute value. The **Request
Review** worksheet lists the status and weight of each personal request.
Nurse ward (compact) also shows the requested shift with a dotted fill for
unmet personal requests and underlines unmet avoid requests labeled `primary shift`.
It also counts those mismatches as alerts. A positive request for the same person
and date excuses an assigned shift it includes, even when the request names a shift
group. When a displayed label could mean several shifts, the workbook underlines
it if any match would be a mismatch. If the ambiguous label still matches the
exported value, the check uses the original shift IDs.

To change the markings, add a **Style** rule with type **cell**, keep
**Match** at **Shift types**, and select **Add Condition** under **When**.
Each condition card edits one item of the rule's `when` list in Schedule Spec
YAML, and each field edits the key of the same name. With conditions,
**Shift Types** selects the requested shift types. **Status** limits a
condition to met or unmet requests. **Labels** limits it to requests that have
any of the selected [labels](shift-requests.md#add-requests). **Request Shape**
limits it to requests that select people and dates in that way, whatever their
labels. The built-in `ALL` people group matches the same shapes as named
people groups. The two **Weight Range** inputs set the minimum and maximum of
`weightRange`. Select **Choose Labels** or **Choose Request Shape** to change a
list. Drag the cards to change the order of the `when` list.

A rule has exactly one condition whose **Presence** is `present`. It selects
the requests that the rule marks. A condition whose **Presence** is `absent`
is an exception. With **Match Shift** set to `assigned`, it skips a cell when
the person also has a matching request for the assigned shift. An exception
needs a present condition with **Status** `unmet` and a negative weight range.
A new condition has no **Presence**, and the rule can't be saved until you
choose one. Its other fields start empty, so it matches any request.

The workbook checks the status when someone edits a cell. It compares the cell
text with the display values of the requested shift types. For example, if
`D+`, `D` and `D~` all show `D`, a request for any of them is met by a cell
that shows `D`. Give shifts separate display values if a request must tell
them apart. A rule with a status supports background colors, font colors,
bold, underline, a **Border Color** and a **Pattern Color**. **Border Color**
draws a thick outline for matching requests. With a status, the outline
follows edits. A later bottom or right border rule replaces that edge.
A later outline replaces all four edges. The pattern covers a quarter of the
cell with dots over the background color or the fill of an earlier rule.

Below the roster, the workbook shows each shift request rule that marks a cell,
in its style with its description. The workbook has no Excel notes.

The **Request Review** worksheet lists each personal request. A row shows the
cell, person, date, description, requested shift, display values, hard or soft
and weight. The roster value and status update when someone edits the roster.
The person ID follows the first Person ID column when the roster shows one.
When that column is absent, each request keeps the person ID from export time.
Select the cell address to open the roster cell.
If the app reports that a Request Review or conditional formatting formula
exceeds Excel's length limit, shorten the display values or match fewer values.

If an Export Layout contains retired style or count rules, the app replaces the
entire layout with Defaults. This applies to `appendText`, `note`, the older
`when.preference` mapping, and export counts that use `countShiftTypes` or
`countShiftTypeCoefficients`. The app warns when it loads an affected Schedule
Spec or Undo/Redo entry.

### Alerts during optimization

An alert counts a miss that you want to watch while the optimizer searches.
Turn on **Alert** in a shift request rule whose present condition has
**Status** `unmet`. For
example, set the weight range to the weight of your most important requests.
Each unmet request that the rule matches counts as one alert, and the progress
chart shows the number of alerts for each solution. A request that several
alert rules match counts once. Alerts compare the exact assigned shifts, so a
request for `D+` is unmet when the person works `D`, even if both show `D`.
**Nurse ward (compact)** enables alerts by default for unmet requests that
name one person and one date and have a weight of at least 11 billion in
absolute value. It also counts the mismatches of unmet avoid requests labeled
`primary shift`, as [Shift request markings](#shift-request-markings) describes,
and the counts below their labeled targets, as [Count alerts](#count-alerts)
describes. In **Standard**, turn on **Alert** for the rules you want to track.

In a prettified workbook, filter **Request Review** by **Alert at export** to find
the requests that triggered alerts. The flag records the solver's assignments at
export time. The **Status** column continues to update with roster edits.
The **Alert Total** row shows the number on the Schedule sheet. It shows zero
when alert rules exist and none triggered. Without alert rules, the row is
omitted from the workbook.

### Workbook rows

Drag **Rows** entries to set their order in the prettified workbook.
Both templates start with **Header**, **Freeze Rows**, then **People**.
**Header** contains the date and weekday rows. **People** contains the
assignments. Keep one of each. **Freeze Rows** keeps the rows above it
visible while you scroll. Without a Freeze Rows entry, no rows are frozen.
Select **Add Row** and choose a **Row Type**: **Count**, **Empty**,
**Freeze**, or a deleted Optimization Results, Alert Total, or Legends block. Freeze goes
directly after Header. The other rows go to the end.

**Optimization Results** shows Score and Status together. The Standard template
places them above the count rows. Nurse ward (compact) leaves them out.
An explicit Optimization Results block keeps its position when you switch templates.
Standard places **Alert Total** above Optimization Results. Nurse ward (compact)
places it below the count rows, with an empty row before Legends.
**Legends** explains shift request and count markings in the workbook. Each sample
looks like the cells it explains, including the styles of broader request
rules. Expand Defaults to move or remove Alert Total, Optimization Results,
or Legends from the **Schedule** worksheet. Original Assignments retains
the score and status.

Both templates size the **Schedule** columns to their contents. All dates
share a width that fits the longest date label, weekday, assignment, or daily
count. Legend labels can extend into adjacent empty cells.

### Counts that update when you edit the workbook

Add a column or row with the **Count** type. Select the labels to count or enter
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

A count row can also select a **Match Column**, which is a People Display
column such as Role. The row then counts only the people whose cell in that
column shows one of the **Match Values**. When you change a Role cell in the
workbook, the count follows. The column header must be unique. Renaming the
column updates the count rows that match it.
Duplicating a matched column gives the copy a distinct header.
If deleting a person, date, shift type, or group would remove a count that a
style targets, first change or remove the style in Export Layout.
To remove a matched column or choose a template without it, first edit the
count rows to select a different column or clear **Match Column**.
The same check applies to changes in People groups that add or remove a
generated column.

```yaml
export:
  columns:
    - {type: person id}
    - {type: freeze}
    - type: people display
      header: Role
      peopleDisplay:
        - {people: [ALL], displayValue: Nurse}
        - {people: [Senior Nurses], displayValue: Senior}
    - {type: history}
    - {type: dates}
    - {type: empty}
    - type: count
      header: Days off
      countDisplayValues: ['']
      countDates: [ALL]
  rows:
    - type: count
      header: On duty
      countDisplayValues: [D, E, N]
      countPeople: [ALL]
    - type: count
      header: Senior D
      countDisplayValues: [D]
      countPeople: [ALL]
      countColumnValues: {header: Role, values: [Senior]}
    - {type: empty}
    - {type: header}
    - {type: freeze}
    - {type: people}
    - {type: empty}
    - {type: default counts}
    - {type: optimization results}
    - {type: empty}
    - {type: legends}
```

### Count alerts

In **Style Rules**, choose **row** or **column** and select a **Match Header**
to style a count already in the workbook. The **When** card shows the rule's
single condition. Its **Type** is `shiftTypeRequirement` for a row and
`shiftCount` for a column. Select the **Labels** of the scheduling preferences
that supply the target, and set **Compare** to flag values `below` or `above`
it. For a row, **Compare To** `preferred` uses the preferred staffing count and
falls back to the required count. Keep each matching count header unique on
its axis. When several selected targets apply to the same count, set
**Reduction** to `sum`. The workbook then compares the count with the sum of
those targets. When a style rule cannot find its count or
cannot compare it with a target, optimization and export stop with an error.
The error names the style rule and the preference to change, such as
`preferences[2]`. Before you optimize, **Count style warnings** at the top of
the page show the style rules whose count or labels are missing. They also show
a style rule that sums targets when only some of its labels are missing, because
each count then compares with only part of its target. When you rename a count
in Export Layout, its style rules follow the new header. A rename of a shift
type or group keeps the old **Match Header**, so the warnings show that style
rule until you select the new header. An edit that removes or duplicates a
matched count stops with a message. Change or delete the style rule first.

The style follows live count formulas, including any Role filter. **Row Count
Review** uses a **Date** column for staffing targets. **Column Count Review**
uses a **Person** column for shift count targets. Both sheets include targets
selected by alert rules, including those that were met. The workbook includes
each sheet when it has targets to review.
Select the cell address to open the count in **Schedule**. Each row shows the
description, the preference, the exact count at export, and whether the
preference is hard or soft.

- For a shift count, **Requested** shows the expression with its target, such
  as `≥ 9` for `x >= T` or `|x - 9|²` for `|x - T|^2`. **Request** shows
  **Want** for a positive weight and **Avoid** for zero or a negative weight, as
  in **Request Review**. **Status** is **Met** when a wanted expression holds or
  an avoided expression does not. A squared deviation holds when the count
  differs from the target.
- For staffing, the style's **Compare To** selects the target. The required
  count is hard. It shows as `≥ 2`, or as `= 2` when the requirement has no
  preferred count, because the optimizer then assigns exactly that count. The
  preferred count shows as `≥ 3`, and each missing person costs the weight.
  Staffing rows always show **Want**, because a negative staffing weight
  penalizes missing staff.

**Weight** shows the objective weight of a soft preference and of a hard shift
count. **Status** follows the preference, and **Alert at export** follows the
style. A style that alerts above a minimum can therefore show **Met** with an
alert.
**Current count** and **Status** update with the matching Schedule count. If the
Schedule has only a combined count or a count that measures different shifts or
people, **Current count** shows **N/A** and **Status** shows **Met at export** or
**Unmet at export**. If a live count stops returning a number after an edit,
**Current count** shows **N/A** and **Status** shows **Unavailable**.

Filter **Alert at export** to find the original alerts. This column and the
roster's **Alerts at export** total stay fixed after edits. When several styles
alert on the same preference for a person or date, only the first alert counts.

In **Nurse ward (compact)**, label a shift count `total off target` or
`freeday off target` to connect it to the corresponding OFF column. Use
`day senior staffing`, `evening senior staffing`, or `night senior staffing`
for the senior row targets. The senior rows compare against the preferred
staffing count when set and the required count otherwise. They count people
whose workbook Role is Senior, Admin, or Head Nurse. Use `day regular staffing`,
`evening regular staffing`, or `night regular staffing` for the targets of the
regular shifts. **D Count**, **E Count**, and **N Count** also show senior shifts,
so they compare against the sum of the regular and senior targets. A count
below its target is bold red. These styles share the description
`Count below target`, so the legend shows them as one entry.

### Templates

The **Template** card at the top of the page chooses what each **Defaults**
entry generates. In Schedule Spec YAML, set `export.template`. A new template
keeps your custom entries and changes only the generated ones.
The dot on the **Export Layout** tab marks custom entries. Choosing a template
and keeping its defaults leaves the dot hidden.

- **Standard** (`standard`) is the default. Days off show a blank cell,
  History shows one column per day, and weekend columns are shaded.
- **Nurse ward (compact)** (`nurse-ward-compact`) reads common ward group
  names. It skips each column or rule whose groups the Schedule Spec lacks.

The nurse ward template generates these entries:

- **Shift Display** shows the `Day`, `Evening`, and `Night` shift type groups
  as `D`, `E`, and `N`. Days off show `O`, or `OFF` when a shift type or group
  ID is `O`.
- **Columns** adds a **Role** column for the `Senior Nurses`, `Admin People`,
  `Head Nurses`, and `Students` people groups. Everyone else shows `Nurse`. A
  **Shift** column shows `D`, `E`, or `N` for the `Day People`,
  `Evening People`, and `Night People` groups. History uses the compact format.
  Freeze follows Person ID, so only the IDs stay visible while you scroll.
- **Default Counts** count only the values that cells show. Columns count
  days off in total and on `WORKDAY` and `FREEDAY` dates, then each working
  display value. Rows count each working display value. With a single **Role**
  column, **D Count**, **E Count**, and **N Count** count people whose Role shows
  `Nurse`, `Senior`, `Admin`, or `Head Nurse`. Other Role values, such as
  `Student` or a role that you add, are not counted. With no Role column, these
  rows count everyone.
  After an empty row, Senior rows such as **Senior D** count the same values
  for people whose Role shows `Senior`, `Admin`, or `Head Nurse`. Without a
  Role column, the Senior rows are left out.
- **Rows** leaves out Optimization Results. The Original Assignments worksheet
  keeps the score and status.
- **Style** pins `D` (yellow), `E` (peach), `N` (indigo), `A` (lavender), and
  `K` (teal) to fixed light fills. Other working display values take 15
  distinct light fills in shift-type declaration order and repeat after 15.
  Days off use very light gray. Gray right borders on Friday and Sunday
  columns frame the weekend.
  The `FREEDAY` date headers are pale green. An unmet personal request's fill
  shows the requested shift with white dots.
  An `E` on dotted yellow, for example, means that the nurse asked for `D`. A
  `D` on dotted light gray means that the nurse asked for a day off. The dotted
  fill is a little darker, so from a distance it matches the plain fill.
  LibreOffice Calc shows the request border and the darker fill of the requested
  shift, but no dots.

In the example below, each person asks for one shift on every date, and each
date assigns one shift to everyone. Only the requests on the diagonal are met,
so only those cells have no dots and no border.

![Unmet requests in the nurse ward template, with the requested shift in each row and the assigned shift in each column](../assets/images/user-guide/export-layout-unmet-requests.png)

### Defaults and reset

The workbook generates **Defaults** and **Default Counts** from the current
Schedule Spec. Put a custom style after
**Defaults** to override a property set by a default style.

Select **Show Entries** to see which entries a card generates. Select
**Expand** to replace the card with individual entries you can edit, move, or
delete. Delete the card to remove all entries it generates. **Add Default
Counts** restores the generated counts at the end of its list. In
the other sections use **Add Defaults**.

Columns and Rows start with a single **Defaults** card. Select **Show Entries**
to preview the layout, or use the card's **Expand** action to edit individual
entries. Expand Columns before inserting a custom column between default
columns. **Default Counts** stays live until you expand that card separately.
These two **Defaults** cards hold the required Dates, Header, and People
entries, so they have no **Delete** action. Expand them to delete other entries.

Select **Reset** in a section header to replace that section's entries with its
defaults. The button is hidden when the section uses a single unexpanded
**Defaults** entry. It appears for explicit entries, even when they match the
template layout. Select **Undo** to restore the replaced entries.

Renaming or deleting people, dates, or shifts updates references in custom
entries. For example, a count column can count one shift across `ALL`
dates for each person.

Counts and style rules that match display values follow a shift when its
display value changes. This happens when you rename a shift whose cells show
its ID, edit a **Shift Display** rule, or change the template. If another shift
still shows the old value, the rule keeps it and adds the new one. A rule
stays unchanged when the update would make it match another shift or count a
shift with a different weight. For example, if D and E both start to show `W`,
a count of `D` and `E` becomes a count of `W`, but a count of only `D` stays
the same. The rules also ignore a change to a blank cell.

Omit `export` or a list to use its defaults. A custom list can contain one
`type: defaults` entry. The `columns` and `rows` lists require one Dates and
one People block respectively. A `type: defaults` entry supplies the required
block for its list. Set other lists to `[]` to disable them. Remove the
**Default Counts** card and any custom count rows to omit counts from Rows.

An older `extraColumns` list places its count columns after the Dates block.
Editing Columns saves that layout as one `columns` list.
Older custom `extraRows` lists convert to `rows`, keeping their count rows
after Score and Status. A single Defaults entry uses the current template's
row order.

```yaml
export:
  columns:
    - {type: person id, header: 人員}
    - type: people display
      header: 身分
      peopleDisplay:
        - {people: [ALL], displayValue: 一般}
        - {people: [Senior], displayValue: 資深}
    - {type: freeze}
    - {type: history}
    - {type: dates}
    - {type: empty}
    - {type: default counts}
  shiftDisplay:
    - shiftTypes: [Evening]
      displayValue: E
    - shiftTypes: [OFF]
      displayValue: O
  formatting:
    - {type: cell, people: [ALL], dates: [ALL], displayValues: [D], backgroundColor: "#fef9c3"}
    - {type: defaults}
  rows: [{type: defaults}]
```

The solver model is unchanged by export layout rules. Continue with
[Save and Load](save-and-load.md) or [Optimize and Export](optimize-and-export.md).
