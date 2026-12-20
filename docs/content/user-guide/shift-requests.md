# Shift Requests (排班請求)

[Open Shift Requests](https://nursescheduling.org/shift-requests){ .md-button .md-button--primary }

Requests record preferred or avoided assignments for people and dates. This
page is optional. Skip it when the Schedule Spec has no individual preferences.

## Real scenario example

The anonymized ward uses group requests to keep day, evening, and night teams
on their usual shift families. Red cells show discouraged or forbidden work.
History columns `H-1` through `H-6` let succession rules cross into November.
Early-month cross-team requests have lower penalties while nurses transition
from the previous month's team. Some penalties increase from November 4.

![Group requests and previous-shift history for an anonymized ward](../assets/images/user-guide/14-real-requests.png)

## Add requests

- Select a matrix cell to edit detailed requests.
- Select **Quick Add Preference**, choose shifts and a weight, then click or
  drag across cells for repeated entries.
- Positive weights prefer a shift. Negative weights avoid it.
- Green cells are positive, red are negative, and yellow contain both.

To add an optional description for one date, open its matrix cell, enter a
description for the active request, and select **Save Preferences**. If the
request covers several dates, changing one description keeps the original
description on the other dates. Under **Current Shift Requests**, double-click
the description or **Add description...** to edit it for all dates on the entry.
On a touchscreen, tap once. Press **Enter** or leave the field to save, or press
**Esc** to cancel. Use **Shift+Enter** to add a line. Separate
requests for overlapping date groups keep their own descriptions and weights.
An imported entry that targets several people or shift types, or that combines
a date group with other dates, has no matrix cell. The import keeps it and shows
a warning. Edit its description in the list.

To add labels, open a matrix cell and type them under **Labels**, separated
by commas. Select a suggested label to reuse a label that another request has.
The editor trims spaces around each label and keeps spaces inside it.
Labels are free text, such as `vacation` or `primary shift`. They do not
change the schedule. [Export Layout](export-layout.md#shift-request-markings)
style rules can select requests by label. **Current Shift Requests** shows the
labels of each entry. Entries with different labels stay separate when you edit
dates.

Use finite weights for normal priorities. A `+∞` request should normally target
one concrete shift. On a multi-member group that does not cover every working
shift, it requires every member shift simultaneously and usually conflicts
with one shift per day. A group covering every working shift, including the
automatic `ALL` group, instead requires any non-`OFF` shift. A `-∞` request on
a group forbids every member. Conflicting hard requests make the schedule
infeasible.

The real-schedule walkthrough imports individual requests in two empirical
tiers: `11000000000` for near-hard requests and `11000000` for strong soft
requests. Their relative order matters more than the exact digits. Confirm
how a ward marks request strengths in its workbook before assigning a tier.
Colors or a `1` can mean different things in different wards.

## Add previous-shift history

Columns such as `H-1` describe shifts immediately before the date range. They
let [succession rules](shift-type-successions.md) cross the schedule boundary.
Select a history cell to edit it.

## Upload requests

Open **Quick Add Preference** and set the weight first. Upload one row per
current person with no header. The first column is the exact person ID. Later
columns match displayed dates and contain a shift ID or remain empty.

```text
P1,D,,N
P2,,E,
```

Every current person must appear exactly once. IDs must not contain commas.
Upload is merge-only. Non-empty cells add or update the selected shift and
weight. Blank cells do nothing. Clear existing requests first for replacement
behavior.

For history upload, use one row per current person with no header. Columns are
person ID, shift ID, and repetition count. The upload replaces each person's
history.

```text
P1,N,2
P2,D,1
```
