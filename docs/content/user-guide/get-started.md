# Quick Start

This walkthrough creates a small Schedule Spec, saves a YAML backup, and
downloads a schedule as XLSX. It was validated with the frontend and backend running
locally.

!!! warning "Protect Schedule Spec"

    Use test names until your organization approves this system. The hosted
    app stores the Schedule Spec in your browser and sends it to the selected
    optimization server. It also uses Google Analytics and Sentry for
    analytics, replay, and error reporting. Error reports may attach partly
    anonymized Schedule Spec YAML. **Anonymize Schedule Spec** does not remove
    every potentially sensitive field. Read the full [privacy
    policy](https://github.com/j3soon/nurse-scheduling/blob/dev/PRIVACY.md).

## 1. Start a Schedule Spec {#1-start-a-schedule}

1. Open the [Nurse Scheduling app](https://nursescheduling.org/) on **Home (首頁)**.
2. Select **New Schedule Spec**.
3. In the confirmation dialog, select **Create empty Schedule Spec**.

The new Schedule Spec has no people or working shifts. The dropdown next to
**New Schedule Spec** also offers the **87-person example**. Download a YAML backup
first when replacing useful work.

![Confirmation before creating an empty Schedule Spec](../assets/images/user-guide/01-start-new.png)

## 2. Choose the dates

1. On **Dates (日期)**, select **Set Date Range**.
2. Enter the first and last scheduling dates.
3. Keep **Import Taiwan holidays into date groups** enabled only when those
   groups match your workplace calendar.
4. Select **Update**.

The app creates one date item per day and common groups such as `ALL`,
`WEEKDAY`, and `WEEKEND`.

![A seven-day range selected in Date Management](../assets/images/user-guide/02-date-range.png)

## 3. Add one person and one shift

1. On **People (人員)**, select **Add Person** and add one person, `P1`.
2. On **Shift Types (班別)**, select **Add Shift Type** and add one working shift,
   `D`.
3. For a real schedule, manage people and qualification groups on the
   [People](people.md) page. Keep workplace shifts and create groups such as
   `Day` or `Night` when several shifts share rules.

The `ALL` groups and `OFF` shift type are maintained automatically.

![Only the D and automatic OFF shift types](../assets/images/user-guide/03-shift-types.png)

## 4. Add minimum staffing

1. On **Shift Type Requirements (班別需求)**, select **Add Requirement**.
2. Select one shift type or shift-type group.
3. Enter **Required Number of People**.
4. Select the qualified people or a people group.
5. Select the dates or a date group.
6. Select **Add**.

For this test, choose shift `D`, required `1`, qualified `ALL`, and dates `ALL`.
For a real schedule, define every staffed shift and date. The coverage warning
lists missing pairs that the solver may otherwise fill arbitrarily.

![A saved day-shift requirement with complete coverage](../assets/images/user-guide/04-staffing-requirement.png)

## 5. Add a request

1. On **Shift Requests (排班請求)**, select **Quick Add Preference**.
2. Choose shift `D` and enter weight `5`.
3. Select a person and date cell. Drag across cells to apply the same request
   to several dates.

Positive weights prefer the selected shift. Negative weights avoid it. Larger
absolute values have higher priority.

![A positive day-shift request in the preference matrix](../assets/images/user-guide/05-shift-request.png)

## 6. Save a backup

1. On **Save and Load (儲存與載入)**, select **Download**.
2. Keep the YAML file with the scheduling records for this period.
3. To restore it later, select **Upload** and choose the same file.

Do not edit the YAML by hand unless you understand the web app's expected
format.

![Download and upload controls on Save and Load](../assets/images/user-guide/06-save-and-load.png)

## 7. Optimize and download

1. On **Optimize and Export (最佳化與匯出)**, confirm **Server: Online**.
2. Leave **Prettify XLSX** and **Anonymize Schedule Spec** enabled for the first
   run.
3. Keep the default timeout unless the schedule needs more solve time.
4. Select **Optimize and Download**.

The first online compatible server is selected in **Auto** mode. Submitting
sends the Schedule Spec to that server. Anonymization applies to the outbound YAML.
The downloaded workbook restores the original people IDs.

![Online server and run options before optimization](../assets/images/user-guide/07-optimize.png)

When the run succeeds, the browser downloads an XLSX file. **Download Again**
is available on the result panel while that result remains open.

![Successful optimization with a downloadable result](../assets/images/user-guide/08-result.png)

## 8. Review the workbook

Open the XLSX and confirm:

- every person and date is present
- each staffed shift has the required coverage
- the request from this walkthrough is met, so its cell has no border. A thick
  blue border marks an unmet request

![Optimized XLSX with the schedule, counts, score, and status](../assets/images/user-guide/09-workbook.png)

Adjust the rules and optimize again when the result needs improvement. See
[Interpret the result](optimize-and-export.md#interpret-the-result) for request
markings and count summaries.

Next, open the guide for the page you want to refine:

- [Staffing requirements](shift-type-requirements.md)
- [Requests](shift-requests.md)
- [Optional rules](shift-type-successions.md)
- [Optimization and workbook results](optimize-and-export.md)
