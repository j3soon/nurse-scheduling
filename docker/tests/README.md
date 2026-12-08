<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!-- This file is mostly AI generated. -->

# Browser end-to-end checks

Run the direct optimizer check on an Ubuntu host with Docker:

```bash
docker/tests/test_browser_direct.sh https://nursescheduling.org/
```

The script builds a headless Chromium runner from this checkout. It loads the
87-person example from Home. For v0.2.0, it downloads the example from the
release commit on GitHub and uploads it through Save and Load. It then
submits a 30-second solve and opens the downloaded workbook. It checks
the person and date headers, shift values, staffing, qualifications, and
feasible solver status. The score is diagnostic because the solver can produce
different feasible schedules within the same time limit.

The frontend and its optimizer must already be reachable from the runner.
The hosted production workflow runs on Monday at 06:07 in Asia/Taipei and
supports manual dispatch. Use a frontend origin you intend to test.

Run the AI Assistant check with the token accepted by the target frontend.
Set `AI_BROWSER_TOKEN` in your environment before running:

```bash
docker/tests/test_browser_ai.sh https://dev.nursescheduling.org/
```

The command saves the token through the UI, sends `optimize 30s for me`, and
checks the solver timeout on the optimizer result before downloading and
validating the workbook. The target deployment needs a working optimizer, AI
provider, and E2B sandbox. The browser command only needs the frontend AI
token. Supply it only to a frontend you trust. The command runs with a fresh
browser profile and emits no browser traces.

The dev workflow runs daily at 07:07 in Asia/Taipei. Set the repository secret
`HOSTED_E2E_AI_TOKEN` to a dedicated token for the hosted AI Assistant.

Start a full stack from the current checkout and run the same browser command
against its loopback URL:

```bash
export AI_BROWSER_TOKEN=browser-e2e-loopback-only-token-0001
frontend_url="$(docker/tests/browser_e2e_compose.sh up)"
docker/tests/test_browser_ai.sh "$frontend_url"
docker/tests/browser_e2e_compose.sh down
```

The launcher combines the backend Compose file with the overrides in
`docker/tests/` and builds the frontend and optimizer from the checkout. It starts nginx, the AI service, Redis, and
PostgreSQL with the browser-facing port assigned by Docker. It leaves the
services running for manual testing. To use Optimize and Export manually in
this stack, add `<frontend URL>/optimizer` as a custom backend. Use
`docker/tests/browser_e2e_compose.sh logs` for service logs. The `down` command
removes the test stack and its PostgreSQL and Redis volumes.

The default `scripted` mode uses a scripted model and an in-memory sandbox.
The browser, AI service, optimizer, queue, chat database, and workbook are
real. For live testing, set `BROWSER_E2E_PROVIDER=live` and export
`AI_PROVIDER_BASE_URL`, `AI_PROVIDER_API_KEY`, `AI_PROVIDER_MODEL`, and
`E2B_API_KEY` before running `up`. The AI service publishes its sandbox
template on startup. Use a dedicated `E2B_TEMPLATE` alias for each
concurrent live stack. The launcher uses its own Compose project and skips
`docker/.env`. Keep the local browser token with this loopback stack.

The Ubuntu push and pull request workflow runs the 87-person check using the
tested checkout. Same-repository runs in the main repository use the
`AI_PROVIDER_BASE_URL`, `AI_PROVIDER_API_KEY`, and `E2B_API_KEY` repository
secrets. They serialize live runs that share the template name in
`BROWSER_E2E_E2B_TEMPLATE`, which defaults to
`nurse-scheduling-browser-e2e-ci`. Fork pull requests and Dependabot use the
scripted mode. The scheduled runs use the currently published stable and
dev sites, whose deployment lifecycle is managed separately.
