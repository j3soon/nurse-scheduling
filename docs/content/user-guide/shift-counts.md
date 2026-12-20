# Shift Counts (班次計數)

[Open Shift Counts](https://nursescheduling.org/shift-counts){ .md-button .md-button--primary }

Count rules control workload totals for each selected person. This page is
optional. Skip it when staffing requirements alone describe the workload.

## Real scenario example

The anonymized ward prefers 11 `OFF` days for each non-student nurse. Separate
rules prefer four freedays for day, evening, and night teams. Each uses squared
distance with weight `-1000`, so closer counts score better. These targets are
empirical starting points for distributing days off fairly, not labor-policy
constants. Run an initial optimization, inspect the distribution and staffing,
then adjust the targets for that month and ward.

Two more counts use `x >= T` with weight `1`. They set the alert targets of
at least 9 `OFF` days and at least 3 freedays, with the labels
`total off target` and `freeday off target`. The **Nurse ward (compact)**
workbook shows a count below its target in bold red. See
[Count alerts](export-layout.md#count-alerts).

![Workload-balancing and alert-target count rules from an anonymized ward](../assets/images/user-guide/16-real-counts.png)

## Add a count rule

1. Select **Add Shift Count**.
2. Select people, dates, and shifts to count.
3. Choose an expression and target `T`.
4. Set the weight and select **Add**.

| Expression | Meaning |
| --- | --- |
| `x >= T` | At least `T` matching shifts |
| `x <= T` | At most `T` matching shifts |
| `x = T` | Exactly `T` matching shifts |
| `x > T` or `x < T` | Strict bound |
| <code>&#124;x - T&#124;^2</code> | Prefer a count close to `T` |

A people group expands to its members, and the rule is evaluated separately
for each person. Shift coefficients change how selected assignments contribute
to `x`. Coefficients are optional. Leave them at `1` for an ordinary count.

Use finite weights when a target may be traded against other preferences. Use
infinity only for a limit that must not be violated.

## Label a count rule

**Labels** are optional names, separated by commas. They do not change the
optimization. A count style in **Export Layout** uses a label to find the
target that a workbook count compares against. **Nurse ward (compact)** reads
the labels `total off target` and `freeday off target`. See
[Count alerts](export-layout.md#count-alerts).
