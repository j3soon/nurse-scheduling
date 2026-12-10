<!--
This file is part of Nurse Scheduling Project.
SPDX-License-Identifier: AGPL-3.0-or-later
-->
<!-- This file is mostly AI generated. -->

# Human-reviewed AI testcases

`testcases/` contains manually authored AI regression conversations. A human
must review each case before merging it. An AI generation marker records file
provenance, not review status. These tests are independent of `ai_eval` and
`ai_fixtures` and use production provider and workspace APIs.

From `core/`, validate all definitions without AI credentials:

```sh
python -m tests.ai.runner validate
pytest -q tests/test_ai_testcases.py
```

Run all cases, or select files or directories:

```sh
python -m tests.ai.runner run
python -m tests.ai.runner run tests/ai/testcases/basics
```

For local live runs, export the existing settings from repository-root
`docker/.env`, or `docker/.env.staging` if `.env` does not exist. From the
repository root:

```sh
set -a
source docker/.env.staging  # Use docker/.env when present.
set +a
export AI_SANDBOX_TURN_TIMEOUT_SECONDS=300
cd core
python -m tests.ai.runner run
```

Set the turn limit after loading the environment file. This matches CI's
five-minute per-turn limit and prevents local smoke tests from inheriting the
service's six-hour default.

Required settings are `AI_PROVIDER_BASE_URL`, `AI_PROVIDER_API_KEY`, and
`E2B_API_KEY`. Set `AI_SANDBOX_BACKEND=e2b` and select `AI_PROVIDER_MODEL`
and `E2B_TEMPLATE` for your deployment. Independent cases run in parallel using
LiteLLM deployment limits and cached health, capped at 20 sandboxes. Missing
metadata or health uses the shared conservative fallback of at most four jobs.
`--jobs` can lower concurrency. See `concurrency.json` in the run directory for
the selected limit and reason. By default, each case runs once. A case can set
`attempts` and `required_passes` to use a fixed conversation count and pass threshold.
The new-schedule case and the last two spec-guide cases run three conversations
and require two passes, because a single reply misses a point in a few percent of runs.
The raw Traditional Chinese case runs one conversation and requires no pass.
Its assertions judge raw backend replies and report their script. The frontend
converts assistant prose with OpenCC, so raw Simplified characters do not fail CI.

Use `--repeat 12` to run each selected case twelve times with fresh history and
sandboxes. Repeated runs share the same concurrency limit and save transcripts
under separate `run-N/` directories. Each repetition must meet its case's pass
threshold. Passes from different repetitions or cases are never pooled.
`--diagnostic-attempts 3` runs three independent attempts when the first fails,
even if the second passes. It also judges the same conversation twice more
when an assertion's first judge verdict fails or errors. Judge retries do not
rerun the assistant or include earlier verdicts in the judge request. Every verdict
is saved with its attempt number. A failed judge keeps that conversation failed,
even when later judges pass. CI uses this option. Cases without a fixed count
stay failed after any failed conversation. A testcase `attempts` value greater
than one overrides the diagnostic conversation count and always runs every
attempt. Judge diagnostics still retain all failed verdicts within each conversation.

Assistant and judge requests use production provider retries, with at most five total
HTTP attempts per request. Transient HTTP errors such as 429 and 5xx, network
failures, and request timeouts use exponential backoff with jitter and bounded
`Retry-After` delays. The provider allows up to two minutes for recovery after
the first error. Authentication and quota errors fail immediately. A recovered
request does not fail the testcase. Retries keep the same request and do not
repeat completed tools or conversation turns. Interrupted drafts and retry
notices remain in transcripts but do not count toward assertions or judging.

An E2B or AI provider error that remains after these retries is an
infrastructure error, not a testcase failure. Such errors include exhausted
provider retries, authentication and quota errors, E2B platform errors, sandbox
cleanup failures, and unavailable attachments. Context overflow, overlong
replies, turn timeouts, and rejected Schedule Spec candidates can come from the
conversation, so they remain testcase failures. The runner skips judging for an
attempt with an infrastructure error, reports it as ERROR, and reruns it with a
fresh conversation up to two more times. An attempt that already failed a check
reports FAIL, even when a later diagnostic judge request hits an infrastructure
error. ERROR attempts never count as passes or failures. When every retry ends in ERROR, the case reports ERROR and fails the
run, unless its testcase failures already decide the outcome. The final summary
counts testcase failures and infrastructure errors separately.

Missing configuration fails the run. Failures include a case, turn, step, and
observed evidence. Failed attempts print the full conversation to stdout,
including reasoning, tool calls and results, and before/after Schedule Spec YAML.
Every attempt saves a readable Markdown transcript under repository-root
`artifacts/ai-testcases/<run>/`, including successful conversations. Passing
attempts print one status line with the file path. Each run has its own directory,
with a separate file for each case and attempt. The final summary shows each
attempt, the case outcome, passed/total attempt counts, and required passes.
Assertion failures do not stop later turns.
Execution errors stop that attempt.

Completion lines and the CI summary report total, assistant, and judge wall-clock
seconds for every attempt. Assistant time covers workspace execution, including
sandbox setup, tools, provider requests, retries, and cleanup. Transcripts show
assistant time per turn and elapsed time for every judge attempt. Judge time includes
every verdict attempt and its provider retries. Attempt totals also include test
preparation and assertions, but exclude queue wait and transcript writing.

Each run saves these measurements and aggregate case outcomes in `timings.json`
beside `concurrency.json`.
Use them together when comparing runs. Run wall time covers the parallel case
execution and attempt reporting, so adding individual attempt times can exceed
it. Initial capacity discovery and CI template building are outside that interval.

## Authoring

Use the ordered `steps` list in
[testcases/basics/00_open-ai-assistant_already-here.yaml](testcases/basics/00_open-ai-assistant_already-here.yaml)
as an example. Optional top-level `attempts` must be a positive integer and
defaults to one. `required_passes` defaults to `attempts` and must be between
zero and `attempts`. Zero runs the case without requiring a pass, and a
threshold below `attempts` runs exactly `attempts` conversations without
diagnostic attempts. Each attempt runs the complete steps with fresh history
and workspace state. Each step has exactly one primary key:

| Key | Meaning |
| --- | --- |
| `date` | ISO 8601 datetime with timezone. Persists until changed. |
| `yaml` | Schedule fixture name relative to `fixtures/`. Replaces current Schedule Spec. |
| `user` | Starts a new turn. Optional `attachment` accepts a fixture name or list. |
| `tool` | Requires a tool call with the exact name and matching supplied arguments. |
| `tool_result` | Requires a successful tool result containing the supplied literal text. |
| `assistant` | Requires `contains_any`, `contains_all`, a `judge` rubric, or a combination. Optional `case_sensitive` applies to phrase matching. |
| `schedule` | Requires `unchanged: true`, an `added` mapping, `equals: <fixture.yaml>`, or `allow_changes: true`. |
| `optimizer` | Requires `invoked: false` to forbid optimizer calls during the preceding user turn. |

Unknown fields fail validation, except tool argument fields, which depend on
the tool being asserted. Attachments must exist inside `fixtures/`. Schedule
fixtures can reference existing files within `core/tests/`, relative to
`fixtures/`, and must contain YAML mappings. Duplicate YAML keys are rejected.

Cases with an `optimizer` assertion expose the production optimizer tool.
`optimizer: {invoked: false}` checks the entire preceding turn, regardless of
assertion order. Any attempted optimizer call fails, including rejected calls
and status requests. This assertion does not consume a chronological event.
The runner returns an explicit unsupported-execution error if the tool is called.
It does not launch solver jobs. `invoked: true` is not supported yet.

Configuration affects the next user turn. Finish a turn's assertions before
its next `date` or `yaml` step. Conversation history survives replacements.
Without `yaml`, the starting schedule is `fixtures/empty.yaml`, including the
app's mandatory one-shift-per-day rule. Without `date`, the clock is real UTC.

Attachments remain available in later turns. Production paths include the
one-based upload position, for example `/workspace/attachments/01-people.txt`.
Use the actual production path when asserting a read.

Tool, tool result, and assistant assertions match chronological events within
the preceding user turn. Unasserted events are allowed between matches. Each
match consumes an event, so duplicate assertions require separate events.
`tool` matches an attempted call with the supplied arguments and allows other
arguments. Require a specific tool only when it is part of the intended behavior.
Use `tool_result` when any tool may provide the required text. Match a short,
distinctive excerpt from the expected output.

Assistant assertions inspect individual completed messages, including text
before a tool call. They exclude reasoning and failed responses. Matching is
case-insensitive unless `case_sensitive: true` is set.

`assistant.judge` is a nonempty rubric string. Write it as a positive pass
condition. Prefer judge-only assertions for meaning. Add phrase matching only
when the words themselves are required. A judge-only assertion requires a nonempty reply.
`contains_any` matches at least one literal phrase; `contains_all` requires every
literal phrase in the same completed reply. When both are supplied, both must
match. Phrase matching is case-insensitive by default. When phrase matching and
the LLM judge are supplied, both must pass.
Set `assistant.opencc: true` to check the text displayed with the frontend's
Chinese conversion. It applies the bundled `cn` to `twp` OpenCC dictionary to
rendered Markdown prose for literal matching and judging. Code, links, and
blockquotes remain unchanged. The saved conversation retains the raw reply.
This option requires Node.js. Raw-reply language cases should leave it off.
The language cases use judge-only assertions for English and Chinese script.
For a numbered rubric, optional `assistant.count: 12` asks the judge to include
`N/12` in its explanation and identify omitted or incomplete points by number.
The entire rubric must still pass. An omitted or null `count` adds no scoring
instructions. `count` requires `judge` and must be a positive integer or null.

The default `assistant.judge_context: replies` sends the current user request and
the latest completed, nonempty assistant reply. Earlier turns and intermediate
assistant messages are excluded. Write each rubric with the facts needed to
assess that reply. Set `judge_context: conversation` when grading also needs the
current turn's tool calls and results. This option never includes earlier turns.
Assert Schedule Spec changes and required tools explicitly. Both modes retain
the full conversation in the saved transcript. `judge_context` requires `judge`.

Use `judge_context: characters` for Chinese script checks. It adds a deduplicated
Han character inventory from the latest reply. Exact quoted strings also present
in the current user request are listed separately. The full reply remains
visible. This evidence does not convert text or classify characters by script.
The CLI uses a separate judge with a strict JSON schema, a 512-token output
limit, and a reason limited to 240 characters. Qwen judges use non-thinking mode
for these checks. Other assertions keep the normal judge. The endpoint must
support JSON schema output for both judges. Validate script rubrics against both mixed-script
failures and valid shared characters, source quotations and identifiers.

Chinese-language users always receive Traditional Chinese with Taiwan vocabulary
and phrasing, including when they use or request Simplified Chinese. Support for
other Chinese scripts is deferred. English-language users receive English.
The judge runs when the executed turn has a completed, nonempty assistant reply,
even when phrase matching or a later assistant operation fails. A turn without such
a reply fails locally and records why judging was skipped. It makes no judge
requests or diagnostic judge retries. Earlier completed turns are still judged.
The judge reads the conversation in a separate request with no tools and returns
a boolean verdict and explanation. A strict JSON schema constrains the verdict
without limiting reasoning or output length, because Qwen4 35B-A3B occasionally
wrote invalid JSON such as `{"passed": true", ...}` without it. Invalid verdicts
and exhausted provider retries fail the attempt.
The judge uses the provider's configured request timeout and retry budget.
All saved transcripts include the rubric, model, full judge
request, raw response, verdict, and explanation. The judge uses the configured
provider and model by default. `AI_TEST_JUDGE_MODEL` selects another model on
the same provider. Other cases have no judge unless their assertion requests one.

Schedule assertions compare parsed YAML at the beginning and end of the turn.
Formatting and mapping-key order do not matter. Without a schedule assertion,
no Schedule Spec change is allowed. `allow_changes: true` permits edits or unchanged
data without checking the final contents. Production schedule validation still
applies. It cannot be combined with other schedule assertions in the same turn.
Multiple `added` steps combine into one expected
change. Each listed object must match exactly, including all of its fields.
For `people.items`, omitted `history`, `history: null`, and `history: []` are equivalent.
Omitted `description`, `description: null`, and `description: ''` are also equivalent.
Nonempty values and all other fields must match exactly.
For additions, extra fields, additions, removals, edits, and reordered existing
items fail. New items can appear anywhere in the target list.

`equals: empty.yaml` requires the complete schedule to match that fixture,
including the mandatory one-shift-per-day rule. It ignores `appVersion` metadata.
Optional empty groups, date items, description, and export settings can be omitted.
Mapping-key order and formatting do not matter. Neither `unchanged` nor `equals` can be combined with another
schedule assertion. See `testcases/basics/00_reset_empty-schedule-spec.yaml` for reuse of
the existing 87-person solver fixture without duplication.

When a date is configured, the tester sets and verifies the E2B system clock
immediately after sandbox creation, before hydration. E2B synchronizes the
guest clock on resume, so the backend restores and verifies the simulated clock
before letting the next tool run. The simulated time advances from the configured
instant using elapsed host monotonic time, including time spent paused. Each new
sandbox starts at that instant, even across turns. The timestamp offset determines
the sandbox timezone. A failed clock check discards the sandbox and allows the
runner to retry with a fresh one. Run deadlines still use host monotonic time.

To check the clock across an explicit E2B pause and resume, load the live E2B
settings and run this from `core/`:

```sh
RUN_E2B_INTEGRATION=1 pytest -rx tests/test_ai_sandbox_e2b_live.py::test_simulated_clock_across_manual_pause_resume
```

This checks the raw E2B clock reset as an expected failure. Use `--runxfail` to
see the failing clock assertion directly. In the same file,
`test_dated_sandbox_restores_clock_before_first_tool_after_each_resume` checks the
application's restoration across repeated resumes.

## CI

The dedicated **Test Core AI** workflow validates definitions and runs the
deterministic tester tests on Ubuntu for pushes and pull requests. Live
conversations run after validation passes for pushes to
`j3soon/nurse-scheduling` and pull requests whose head branch is in that
repository. Pull requests from forks run validation only.

Configure repository secrets `AI_PROVIDER_BASE_URL`, `AI_PROVIDER_API_KEY`, and
`E2B_API_KEY`. No repository variables are required. Optional repository
variables `AI_PROVIDER_MODEL` and `E2B_TEMPLATE` override the CI defaults:
`unsloth/Qwen4-35B-A3B-GGUF:UD-Q4_K_XL` and `nurse-scheduling-ai-sandbox-github-ci`.
Optional variable `AI_TEST_JUDGE_MODEL` overrides the judge model.
The live job builds its template from `docker/e2b/e2b.Dockerfile` before running
the conversations. Jobs with the same template alias serialize building and
testing, without cancelling an active job. The default CI alias is separate
from production and staging. Missing credentials or a failed template build
fail the live job. Each turn has a five-minute limit.
CI runs two diagnostic attempts for each initially failed case and stays failed,
unless the case defines a fixed attempt count and pass threshold as described above.
Read failed attempts' full conversations and the final summary in the
**Run human-reviewed AI conversations** step's job log. CI uploads all saved
transcripts in the `ai-testcase-conversations` artifact, on success and failure.

### Qwen4 reasoning effort

Keep `high` for the default Qwen4 35B-A3B GGUF deployment. Two comparisons used
20 runs per effort on each of three primary cases under a shared limit of 16
conversations. The cases cover new-schedule intake, A-shift rest and continuity,
and head-nurse seniority and staffing totals. Timings measure assistant work
through the end of the turn. The judge used `high` in both arms.

| Turn limit | `high` passes | `xhigh` passes | `high` p95 | `xhigh` p95 |
| --- | ---: | ---: | ---: | ---: |
| 5 minutes (`e05f2e15`) | 58/60 | 24/60 | 184 s | 300 s |
| 10 minutes (`3208691d`) | 56/60 | 58/60 | 172 s | 470 s |

In the five-minute run, `xhigh` hit the deadline 32 times and `high` never did.
Accepting equivalent guide reads raised the `xhigh` score to 27/60 on the same
transcripts. The ten-minute comparison used the corrected guide-read and dated
sandbox handling. Within that run, 56 `high` passes and 40 `xhigh` passes took
at most five minutes. The extra time yielded 18 more `xhigh` passes. The final
gain of 3.3 percentage points had a 95% confidence interval of −7.3 to +14.6
points. The observed gain was uncertain, and `xhigh` took about 2.7 times as
long at p95. Keep the five-minute CI limit to catch slow turns.

The gateway exposes `none`, `low`, `high`, and `xhigh` for this model. The
application rejects a `medium` selection with HTTP 422. Qwen's
[chat template](https://huggingface.co/Qwen/Qwen4-35B-A3B/blob/main/tokenizer-compat/chat_template.jinja)
supports `off`, `low`, `high`, and `xhigh`.

The `low` comparison (`67f7c276`) used the same three cases, 20 runs per
effort per case, 16 shared slots, a ten-minute turn limit, and a `high` judge.
`low` passed 57/60 and `high` passed 55/60. The 3.3-point difference had a 95%
confidence interval of −8.0 to +14.8 points. All passes occurred within five
minutes. For `low` versus `high`, median assistant time was 69 s versus 100 s,
p95 was 112 s versus 174 s, and median reasoning tokens were 967 versus 2,050.
This shows a latency benefit on these cases. Use broader testcase coverage
to check quality before changing the default.
