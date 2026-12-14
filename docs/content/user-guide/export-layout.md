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

- **Style** changes selected cells, rows, columns, or history areas.
- **Extra Column** adds a per-person count over selected dates and shifts.
- **Extra Row** adds a per-date count over selected people and shifts.

Select **Add Export Rule** and choose a **Rule Kind**, or select **Add** in a
section header to start with the **Rule Kind** of that section.

Each entry can have a **Description**. It
appears in the editor and the Schedule Spec YAML, but not in the workbook.

Use `#RRGGBB` color values. Count coefficients are optional and default to `1`.
Rules apply in displayed order within each section, so later styles can change
earlier ones. In request annotations, `{shiftType}` uses the original target.
Use `{shortShiftType}` to show `O` for `OFF` when no shift type or group uses
`O` (case-insensitive).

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
has no entries.

```yaml
export:
  formatting:
    - {type: defaults}
  extraColumns: [{type: defaults}]
  extraRows: [{type: defaults}]
```

The solver model is unchanged by export layout rules. Continue with
[Save and Load](save-and-load.md) or [Optimize and Export](optimize-and-export.md).
