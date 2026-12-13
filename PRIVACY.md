# Privacy and Data Handling

This document describes the Nurse Scheduling System's data-handling behavior. Use nicknames or other non-identifying people IDs if a schedule may be sensitive. Self-host when your organization requires full control over processing, logging, and retention.

## Anonymization and Its Limits

The hosted optimization workflow anonymizes individual people IDs and removes descriptions by default. This means names used as people IDs are normally replaced before the Schedule Spec reaches the optimization server. A Schedule Spec without direct identifiers may not identify anyone by itself, but people-group IDs, dates, shift types, histories, preferences, and export configuration can still reveal information in context. Anonymization is not a guarantee, especially for malformed or unsupported data.

## Browser Storage

Schedule Spec and up to 50 undo-history entries are stored in browser `localStorage` until cleared or replaced.

The AI Assistant page stores its selected server and display preferences in browser `localStorage`. It also stores AI API keys by server endpoint there when you choose to save them. It stores the current chat in tab `sessionStorage` so a reload can restore it. That record includes the chat messages and attachment filenames, assistant responses and reasoning, tool activity and Schedule Spec changes with before and after YAML, the full Schedule Spec last synced with the AI service, optimizer progress and job details, and session identifiers and expiry data. These values are stored as plain JSON. The page clears the chat record when you start a new chat or it detects that the session expired or became unavailable. Tab `sessionStorage` normally lasts until the tab is closed. Clearing the chat does not clear saved AI API keys or the Schedule Spec in `localStorage`.

**Recent chats** stores copies of the chat data described above in browser `localStorage` under `nurse-scheduling-ai-history`. Each copy expires seven days after the last chat activity. The AI Assistant page prunes expired copies when it opens and while it remains open. Use **Remove** to delete an individual copy or **Clear history** to delete all copies. Remove retains the server URL and session ID until Clear history so another tab cannot restore the deleted copy.

## Analytics and Error Reporting

The hosted frontend uses Google Analytics and Sentry for analytics, diagnostics, performance monitoring, feedback, and error reporting. Depending on the event, they may receive IP addresses, request headers, interaction metadata, logs, feedback contact details, and Schedule Spec.

- Sentry Session Replay samples video-like page interactions. Its current defaults mask text and input values and block media before transmission, but replay events and technical metadata are still sent.
- Feedback screenshots are optional and user-initiated. They are not automatically fully anonymized; users can redact sensitive areas with Sentry's **Hide** tool before submission.
- One-click optimization ratings send Sentry the rating, job ID, solver, timeout, outcome, score, solver status, termination reason, and whether Schedule Spec anonymization was enabled. They do not include the Schedule Spec YAML or a session replay.
- On frontend or backend errors, the current Schedule Spec YAML may be attached to Sentry. Individual people IDs are anonymized and descriptions are removed where possible, but other sensitive information may remain. If backend anonymization fails, the original YAML may be attached.

The AI backend may send request bodies to Sentry in error reports and performance traces. Error reports may also include the cookie that grants access to a chat. Access to backend Sentry data is limited to server administrators who are already authorized to access the AI chat database.

Data received by Google Analytics and Sentry is subject to their policies and retention settings.

## Optimization Backend

Clicking **Optimize** sends the current Schedule Spec YAML to the backend shown in the API Endpoint field, which may be the hosted server at `https://api.nursescheduling.org` or a user-selected server.

- **Anonymize Schedule Spec** is enabled by default but may be disabled. It replaces individual people IDs and removes descriptions, not all potentially sensitive scheduling information.
- Submitted YAML, XLSX results, and operational job metadata are retained in the hosted backend's Redis job store for up to 24 hours after completion unless capacity cleanup or an explicit deletion removes them earlier. The hosted frontend attempts deletion after a successful download. Minimal reporting telemetry is stored separately as described below.
- Operational logs may include job IDs, pseudonymous client IDs, filenames, statuses, timing, and errors.
- The backend sets a pseudonymous client UUID cookie for up to 7 days.
- The backend counts repeated suspicious requests as a salted digest of the connecting address, never the address itself. Counters expire within minutes and are excluded from reporting telemetry.
- The backend stores a salted digest of the connecting address with each unauthenticated optimization job, never the address itself, to limit how many jobs one address runs at once. The digest is deleted with the job and is excluded from reporting telemetry. The AI service keeps the browser's address in memory to forward it with optimizer requests and does not save it.
- Docker Redis deployments retain minimal per-job telemetry for weekly reports, including job and pseudonymous client IDs, solver, lifecycle timestamps and state, queue and runtime durations, outcome, failure code, solver status, termination reason, configured timeout, download count, people and shift type counts, and the schedule date range. Telemetry excludes the uploaded YAML, people and shift type identifiers, descriptions, filenames, IP addresses, and email addresses. Reporting does not remove telemetry. Rows expire 30 days after the end of their event week by default. Operators may send this telemetry through a configured reporting provider such as Mailgun.

## AI Assistant

The hosted beta AI service is separate from the main optimization backend and requires beta API-key access. Ordinary optimization never uses this route, so users outside the beta will not trigger its data handling.

Assume all AI chats, Schedule Specs, attachments, responses, and request metadata are logged and not anonymized. This data may be used to improve our product and the AI provider's product. Do not submit personal, confidential, regulated, or otherwise sensitive information.

Deployments configured with AI session recovery store each chat session's Schedule Spec snapshot in PostgreSQL. They also store each session's full conversation record in order: the user's messages with attachment filenames, queued follow-up messages, the assistant's text and reasoning, the tools it called with their arguments and results, applied Schedule Spec changes, and replayable chat content. Tool results can contain Schedule Spec content, up to the whole Schedule Spec, and text read from attachments. These deployments also store file contents: uploaded source files, ZIP files that the assistant generates, and optimizer files. Optimizer files include the submitted Schedule Spec, the anonymized backend input, the result workbook, and the job status and result details. Removing an uploaded file or a generated ZIP hides it from later use, but its stored copy remains until the session expires. A chat export contains every stored file of the session, including removed files. Session and run metadata includes the administrative credential ID when authentication is enabled, model, timestamps, attachment count, token usage, status, and error codes. Owner cookies are stored as hashes. Service bearer keys and tool result images are not stored. Recovery data, including stored files, is deleted when its session expires, after 30 days of inactivity by default. Activity renews that period, so an active session can retain older content and files. Without session recovery, uploaded files and generated downloads remain only in memory and are lost when the server restarts. Operators configure log and backup retention separately.

## Opting Out While Using Hosted Services

Ad blockers and privacy-focused browser extensions may block Google Analytics and Sentry, depending on their configuration. They do not prevent Schedule Spec from being sent to the configured backend when you click **Optimize**.

## Self-Hosting

The project is open source so organizations can inspect its data handling and run the frontend and backend locally or on infrastructure they control:

- Disable frontend Sentry with `NEXT_PUBLIC_DISABLE_SENTRY=1`.
- Disable frontend server-side and backend Sentry with `DISABLE_SENTRY=1`.
- Disable the hosted optimization API with `NEXT_PUBLIC_DISABLE_HOSTED_OPTIMIZE_API=1`.
- List your own optimization API first with `NEXT_PUBLIC_OPTIMIZE_API_URL`. A path such as `/optimizer` uses the frontend's own origin.
- Remove or disable Google Analytics before deploying a private frontend.

Self-hosters are responsible for securing their infrastructure and establishing appropriate logging and retention policies.
