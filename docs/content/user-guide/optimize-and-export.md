# Optimize and Export (最佳化與匯出)

[Open Optimize and Export](https://nursescheduling.org/optimize-and-export){ .md-button .md-button--primary }

This page sends the Schedule Spec to a solver and downloads the
schedule as XLSX. Server selection and submission are required. Workbook
formatting, anonymization, and timeout changes are optional.

## Real scenario example

For the anonymized 87-person ward, confirm an approved backend is online,
leave workbook formatting and anonymization enabled, and allow enough solve
time for the larger model. The screenshot shows the configuration before a run
starts.

![Large ward scenario ready to run against an online backend](../assets/images/user-guide/20-real-optimize.png)

## Before submitting

- Resolve undefined staffing coverage.
- Review duplicate coverage and remove unintended overlap.
- Check hard requests, successions, and counts for conflicts when those optional
  rules are used.
- Download a current [YAML backup](save-and-load.md).

## Run optimization

1. Use **Auto** for the first online compatible backend, or select an approved
   server explicitly.
1. If the server reports **Credentials required**, select **Enter token**, paste
   the token for that backend, and select **Save**. Enable **Remember on this
   device** to keep it for later visits, or leave it unchecked to use it only
   until the page is reloaded.
2. Optional: keep **Prettify XLSX** enabled for history, count summaries, and
   the **Request Review** worksheet. Style rules for selected cells apply in
   either mode.
3. Optional: review **Anonymize Schedule Spec**. Keep it enabled unless there
   is an approved reason to send original people IDs.
4. Optional: change the timeout when the default is unsuitable.
5. Select **Optimize and Download**.

Anonymization applies to YAML sent to the server. Dates, groups, shifts, and
rules may remain sensitive. The browser removes descriptions, but sends
placeholders for style rule and shift request descriptions, which the workbook
shows. It restores the original people IDs and these descriptions in the
downloaded workbook.

Stay on the page until download or cancellation. **Get Results Now** is
available only for a supported running solver. It asks the backend to complete
the job with its feasible incumbent and create the workbook. If no incumbent
is available, the job may fail with `no_solution_found`. **Cancel** is
asynchronous for a running job. The job first becomes `cancelling`, then
`cancelled`, without retaining a result or creating a workbook.

## Interpret the result

`OPTIMAL` means the solver proved the best score for this model. A feasible
result can still be useful when the timeout ends first. The optimizer maximizes
the score, so higher is better. Compare scores only between runs of the same model.

The **Schedule** worksheet shows one person per row. Date cells show shift
IDs by default and leave days off blank. **Shift Display** rules can change
those values in a prettified workbook. The default layout uses bold text and
a thick blue border for unmet requests that name one person and one date. A thick red border marks
an unmet request with a weight of at least 11 billion in absolute value. The
**Request Review** sheet in the prettified workbook lists each of these requests
with its weight and status. The **Original Assignments** sheet keeps the exact
shift IDs at export time. Count summaries appear at the edges. In the Standard
template, **Score** and **Status** appear below the schedule.

The **Schedule** worksheet prints the grid one page wide on landscape A4 with a
black outline and 5 mm margins. Date headers repeat on later pages. Person ID
columns are sized for roster names. Longer entries use smaller text to stay on
one line, and rows keep their default height. Select the summary columns to
print them separately. With **Prettify XLSX** enabled, History defaults to one
column per day. Use [Export Layout](export-layout.md#customize-the-layout)
to change the History display format. Long histories can make the print smaller.

## Fix common problems

| Problem | What to do |
| --- | --- |
| Optimize is disabled | Add dates, at least one person, and one shift. Wait for the server check. |
| Server is offline or incompatible | Select **Check all**, start the approved backend, or select another compatible server. |
| Server needs credentials | Select **Enter token** and paste the token for that backend. If it was rejected, select **Change** and enter the current token. |
| Undefined staffing | Add a requirement for every listed date and working shift. |
| Duplicate staffing | Remove unintended overlap. Intentional layered requirements all apply. |
| Result is infeasible | Check hard staffing, requests, successions, counts, and qualified people. Relax one rule at a time. |
| Timeout returns a feasible result | Review it as an unproven best result, or increase the timeout and retry. |
| Download fails | Use **Download Again**, allow site downloads, then retry. |
