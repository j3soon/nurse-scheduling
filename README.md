# Nurse Scheduling System

[![tests](https://img.shields.io/github/actions/workflow/status/j3soon/nurse-scheduling/test-core.yaml?label=tests)](https://github.com/j3soon/nurse-scheduling/actions/workflows/test-core.yaml)
[![Netlify Status](https://api.netlify.com/api/v1/badges/8ec5c5da-89e1-41e5-87b3-133ce1007783/deploy-status)](https://nursescheduling.org/)
[![codecov](https://codecov.io/github/j3soon/nurse-scheduling/branch/dev/graph/badge.svg)](https://codecov.io/github/j3soon/nurse-scheduling)
[![docs](https://img.shields.io/badge/docs-online-blue?logo=googledocs)](https://nursescheduling.org/docs/)

An open-source web app for automated nurse schedule optimization, with a flexible backend for complex real-world constraints, proven in hospital wards, and featuring an AI scheduling assistant.

- Stable version hosted at [nursescheduling.org](https://nursescheduling.org/).
- Latest development features hosted at [dev.nursescheduling.org](https://dev.nursescheduling.org/).
- Versioned releases remain available at URLs such as [release-0-2.nursescheduling.org](https://release-0-2.nursescheduling.org/).
- Documentation hosted at [nursescheduling.org/docs](https://nursescheduling.org/docs/).
- Source code hosted on [GitHub](https://github.com/j3soon/nurse-scheduling).

![Optimize and Export showing a 90-second CP-SAT run of the bundled 87-person ward Schedule Spec with incumbent score and alert progress charts and a downloadable XLSX result](https://dev.nursescheduling.org/docs/assets/images/readme/optimize-and-export.png)

## Introduction

The nurse scheduling (or employee scheduling) problem is a well-known problem in the field of operations research (OR) and can be (approximately) solved efficiently by constrained optimization.

However, constraints can differ greatly between hospitals and wards, and there is currently no unified framework for modeling these diverse requirements. Most existing literature focuses on modeling an over-simplified constraint set, which is not applicable to real-world situations. Therefore, in practice, the problem is still often solved by hand with the help of Excel, which is often extremely time-consuming. The entire process requires several hours or even more than ten hours, depending on the problem complexity (e.g., co-scheduling of multiple understaffed wards).

This project (Nurse Scheduling System, or 護理排班系統 in Mandarin) provides a flexible web app and framework for automating schedule optimization across real-world scenarios. It has generated schedules used by real wards with minimal post-adjustment. We keep the main deployment stable, publish the latest features separately, retain versioned releases, and preserve the [supported compatibility contracts](https://nursescheduling.org/docs/developer-guide/compatibility/).

Development builds may introduce breaking changes. Use the stable or versioned deployments when repeatability is important.

A **Schedule Spec** defines the people, dates, shift types, constraints, preferences,
and export settings. The app imports and exports it as YAML. A **Schedule**
contains the actual shift assignments produced by the optimizer or entered manually.

The rendered XLSX preview below shows the first 15 people and 14 days of a schedule generated from the bundled 87-person ward Schedule Spec using the compact ward export template. It includes role, monthly primary shift, compact previous-month history, color-coded shifts, underlined assignments outside a nurse's primary shift, and red or blue borders marking unmet strong or moderate personal requests.

![Rendered XLSX preview of the first 15 people and 14 days from an optimized 87-person ward schedule](https://dev.nursescheduling.org/docs/assets/images/readme/schedule-workbook.png)

## Project Scope

This project focuses on the difficult and time-consuming part of rostering: turning staffing requirements, rules, and individual preferences into a good schedule. A scheduler still needs to define the ward's concrete rules. Infeasible staffing requirements may also require the scheduler to decide what can safely be relaxed. We continue to improve the ease and flexibility of expressing these constraints. Automated re-optimization also makes changed requests less costly and allows more preferences to be considered than a manual process often can.

The system complements rather than replaces a hospital's existing coordination and workforce-management processes. It intentionally does not prescribe user accounts, leave approvals, shift swaps, schedule publication, audit trails, or other self-service and governance workflows. Preferences can come from an existing hospital system, a spreadsheet, or paper and then be entered by the person preparing the schedule. In our on-site discussions, a head nurse or senior ward member typically owned this task, collecting requests was not the main bottleneck, and constructing or revising the schedule could take several hours or more than ten hours. Organizations can retain any required approvals and audit records in their existing systems.

Keeping request coordination separate makes the optimizer hospital-system agnostic and easier to adopt. Hospitals that need direct integration can import data into the scheduling format and export the result to their systems. Please [open an issue](https://github.com/j3soon/nurse-scheduling/issues) to discuss additional import or export requirements.

Two hosted optimization servers are provided as free, shared, best-effort services. The lower-capacity secondary server is available as a fallback. Please use them fairly and do not abuse them. You can also self-host the backend software from this repository.

## Milestones

The project began in 2023 as a proof of concept verified by domain experts in a multi-ward scenario. In late 2025 it moved into real wards: three complex multi-ward scenarios with about 100 nurses, where ward templates were built in the web GUI and refined with head nurses, and the schedules were put into use with minimal adjustments. Since then, non-developer assistants have generated final schedules for real ward operations by learning the workflow and reusing templates, with little or no developer support. The public, free optimization server went online in June 2026; as of July 2026 the primary server had accumulated over 99.9% uptime, with a lower-capacity secondary server as backup. See the [timeline](https://dev.nursescheduling.org/docs/timeline/) for dated details.

## Privacy Notice

The hosted application anonymizes individual people IDs and removes descriptions by default before sending a Schedule Spec for optimization. A Schedule Spec without direct identifiers may not identify anyone by itself, but dates, groups, and patterns can still be sensitive in context. Use nicknames or non-identifying IDs when in doubt. For greater control, self-host the open-source frontend and backend so your organization can inspect the code and apply its own security and retention policies. See [Privacy and Data Handling](https://github.com/j3soon/nurse-scheduling/blob/dev/PRIVACY.md) for details.

## AI Beta Access

The **AI Assistant** is the web app's chat for asking scheduling questions and
editing the current Schedule Spec. Its backend follows the execution and session
boundaries of [Pi v1.0.0](https://github.com/earendil-works/pi/releases/tag/v1.0.0)
(`a13d35a`) and uses ports of its default tools.
See the [architectural comparison](https://dev.nursescheduling.org/docs/developer-guide/ai-assistant/#mapping-to-pi)
for the sandbox, optimizer, and browser-specific differences.

![AI Assistant answering a night-shift staffing question and applying a validated Schedule Spec update to the browser](https://dev.nursescheduling.org/docs/assets/images/readme/ai-assistant.png)

During the evaluation period, the hosted AI Assistant is gated by an API key by default.

To request access for experimentation, email [admin@nursescheduling.org](mailto:admin@nursescheduling.org) from your institution email address. Include your institution's name and a short description of how you plan to evaluate the assistant.

Before requesting or using access, review [Privacy and Data Handling](https://github.com/j3soon/nurse-scheduling/blob/dev/PRIVACY.md). Do not submit personal, confidential, regulated, or otherwise sensitive information.

## Support

For general questions, [open a GitHub issue](https://github.com/j3soon/nurse-scheduling/issues). For personal questions, email [admin@nursescheduling.org](mailto:admin@nursescheduling.org).

## How to run

### Prerequisites

- [bun](https://bun.com/docs/installation) (for frontend development).
- [uv](https://docs.astral.sh/uv/getting-started/installation/) (for backend development).
- [Docker](https://docs.docker.com/engine/install/ubuntu/) (optional, for Docker-based development environment and GPU solver).
- [NVIDIA Container Toolkit](https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/latest/install-guide.html) (optional, for GPU solver).

These are not hard requirements. If you know what you are doing, you can also use other tools to manage dependencies, such as [`nvm`/`npm`](https://nodejs.org/en/download) for Next.js, and `virtualenv` or `conda` for Python.

### Quick Start

Clone the repository:

```sh
git clone https://github.com/j3soon/nurse-scheduling.git
cd nurse-scheduling
```

On Linux and macOS (bash), set up all local environments (`core`,
`web-frontend`, and `docs`) in one go:

```sh
./scripts/setup_env.sh
```

Then start the backend and the frontend in separate terminals:

```sh
./scripts/start_backend.sh
./scripts/start_frontend.sh
```

Open `http://localhost:3000`.

On Windows, use WSL and the same commands, or install the environments
manually with the commands in
[core/README.md](https://github.com/j3soon/nurse-scheduling/blob/dev/core/README.md)
and
[web-frontend/README.md](https://github.com/j3soon/nurse-scheduling/blob/dev/web-frontend/README.md),
then use the same start scripts (WSL) or the PowerShell block below.

Module and deployment guides:

- Core (CLI, backend, AI backend, configuration, tests): [core/README.md](https://github.com/j3soon/nurse-scheduling/blob/dev/core/README.md)
- Web frontend (development, tests, builds, Netlify hosting): [web-frontend/README.md](https://github.com/j3soon/nurse-scheduling/blob/dev/web-frontend/README.md)
- Documentation site (preview and build): [docs/README.md](https://github.com/j3soon/nurse-scheduling/blob/dev/docs/README.md)
- Backend deployment (Docker Compose, tunnel, Sentry, reports): [docker/README.md](https://github.com/j3soon/nurse-scheduling/blob/dev/docker/README.md)

Local optimization development needs no environment variables. The AI backend reads
`docker/.env` for its provider and sandbox settings. Copy the lines that you
change from the tracked `docker/.env.example`.

### Windows (PowerShell)

> Windows OS support is experimental.

Start frontend:

```powershell
cd web-frontend
bun install
bun run dev
```

In a new terminal, start backend:

```powershell
cd core
uv sync --locked --no-dev --python 3.14
Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass
.venv\Scripts\Activate.ps1
fastapi dev nurse_scheduling\serve.py
```

### Linux Development and Docker

The commands below are Linux-focused reference material for setup, testing, and Docker.

For Linux only: to quickly set up all local environments (`core`, `web-frontend`, and `docs`) in one go, run:

```sh
./scripts/setup_env.sh
```

For Docker-based development environment:

Use the launcher in the main clone, where `.git` is a directory. It finds the
repository root from the script's location and mounts it at `/app` so
`.worktrees/` and Git metadata stay in the same mount. If you run the launcher
from a linked worktree, it asks before mounting that checkout. The image can
build, but Git commands in the mounted checkout may fail.

The development images include GitHub CLI. GitHub authentication is optional.
For read-only GitHub access, create a short-lived
[fine-grained personal access token](https://github.com/settings/personal-access-tokens/new)
with access limited to this repository. Grant read-only repository permissions
for Contents, Pull requests, Issues, and Actions, then export it on the host:

```sh
export GH_TOKEN=github_pat_your_token
```

The launcher passes `GH_TOKEN` into the container when it is set. Do not
put the token in the image, this repository, or a tracked environment file. Run
`gh auth status` inside the container to verify access.

Build and enter the CPU or GPU development container from the main clone.

```sh
./scripts/run_dev_container.sh --build
./scripts/run_dev_container.sh --gpu --build
```

Omit `--build` to reuse the image. Add `--x11` to forward the display for
interactive Playwright.

The container runs as the account `user`, which has your host UID and GID and
passwordless `sudo`. Files that the container creates in the clone therefore
belong to you on the host. Rebuild with `--build` after you change the host
account. Rootless Docker already maps container root to your account, so with
rootless Docker the container keeps root.

The launcher keeps coding tool state in `~/docker/user`. Containers that run as
root, including those of other projects, keep theirs in `~/docker`. Earlier dev
containers ran as root, so on the first run the launcher prints a command that
copies their state from `~/docker`. When root-owned files remain in the clone
or in `~/docker/user`, the launcher stops and prints a `sudo chown` command
that gives them to your account.

After entering a container, use the [Core](#core) commands to run the CLI or
the [Web Backend](#web-backend) commands to start a server. Use the GPU image
for `pulp/cuopt`.

To run the full local app with AI chat export, configure the AI provider in
`docker/.env` or point `AI_ENV_FILE` at another file, then run this inside the
dev container:

```sh
./scripts/start_dev.sh
```

Open the printed frontend URL when the services are ready. Select the printed
AI server URL in **AI Assistant**. Ctrl+C stops the app servers and leaves
PostgreSQL running. Use `DEV_FRONTEND_PORT`, `DEV_OPTIMIZER_PORT`, and
`DEV_AI_PORT` for a checkout that needs different ports. To run the app of
several checkouts at the same time, use the preview in
[Concurrent agent worktrees](#concurrent-agent-worktrees) instead.

The AI backend uses the optimizer that this script starts, even when the AI
environment file sets `AI_OPTIMIZER_BASE_URL`. To use that optimizer in
**Optimize and Export**, click **Add localhost** in the **Backend** table. With
another `DEV_OPTIMIZER_PORT`, double-click **Double-click to add URL** in that
table instead, and enter `http://localhost:PORT` with that port.

To launch only the AI backend with chat export, run
`./scripts/start_ai_backend.sh --with-postgres`. Add `--optimizer-url URL` to
replace the optimizer that the environment file names. The launcher uses
`AI_HISTORY_POSTGRES_URL` when configured. Otherwise, it starts a checkout-local
PostgreSQL database using `./scripts/start_postgres.sh`. Run that script directly
to start the database and print its connection URL. The database uses a private
Unix socket and keeps its data in `artifacts/dev-postgres/` across container
rebuilds. The CPU and GPU images ship different PostgreSQL major versions, and
a database runs only with its own version. Each version therefore keeps
separate chat history in a subdirectory named after the version, such as
`artifacts/dev-postgres/pg16/`. A database also accepts only the account that
created it. The container account therefore keeps its chat history in a
subdirectory such as `pg16-user/`. Chat history from earlier dev containers
that ran as root stays in `pg16/`.

Stop the database with `./scripts/start_postgres.sh --stop`. Its data stays in
place. A lock lets only one server use the data, even when several dev
containers mount the checkout. If the script reports a server in another
container, run the stop command there or exit that container. After a container
exit or a crash, the next start recovers the data.

Python 3.14 environments, including both development images, omit `highspy`.
The release that matches the HiGHS library in OR-Tools has no CPython 3.14
wheel. For the `pulp/highs` solver, use a host checkout with Python 3.13 or
earlier.

> May need to run `rm -rf .next` in `web-frontend` to clear the Next.js cache when switching between host and Docker environments.

### T3 Code

Start [T3 Code](https://github.com/pingdotgg/t3code) from the main clone's root.
Add `--build` to build the image first.

```sh
./scripts/run_t3code_container.sh
```

Open the printed pairing URL on the host. For remote access, see
[T3 Connect](https://github.com/pingdotgg/t3code/blob/main/docs/user/remote-access.md#t3-connect-recommended).
T3 Code state persists in `~/docker/user/.t3`, or in `~/docker/.t3` when the
container runs as root.

### Concurrent agent worktrees

Use Git 2.48 or newer on the host and in the container. Both Ubuntu development
images install Git through APT from `ppa:git-core/ppa`. The CPU image uses
Ubuntu 24.04 and a uv-managed Python 3.14. Rebuild older images before using this workflow.

Create a branch and checkout for each coding agent from the main clone. Use a prefix
that describes the change, such as `fix/`, `feat/`, or `docs/`.

```sh
./scripts/add_worktree.sh fix/api
./scripts/add_worktree.sh feat/ui
cd .worktrees/fix/api
```

The helper creates `fix/api` in `.worktrees/fix/api` from the current
`HEAD`. Pass another base as the second argument when needed. Relative Git
paths keep these checkouts usable both on the host and under `/app`. This
optional workflow enables Git's relative-worktree repository extension, so
older Git clients cannot use the repository until they are upgraded.

Use one agent per worktree. Install frontend dependencies inside each checkout
with `bun install --frozen-lockfile`. Core packages are already installed in
the dev container. Keep build output separate. Load credentials from the main
clone's ignored `docker/.env`. The helper copies the main clone's ignored
`docker/.env.staging` into the new checkout when that file exists.

To try the app of a checkout in the browser, run this in the checkout:

```sh
./scripts/preview_worktree.py up
```

The script starts the frontend, optimizer, and AI backend of that checkout on
free ports under its own name, such as `http://fix-api-123456789abc.localhost:24310`.
Several checkouts can run side by side. The app already uses
the preview optimizer and AI backend, and the AI Assistant has the access
token. The AI backend uses only the AI provider and E2B settings, from
`docker/.env.staging` when it exists and from `docker/.env` otherwise. Run `./scripts/preview_worktree.py status` to check whether the preview
matches the checkout, and `./scripts/preview_worktree.py down` to stop it. The
[preview skill](https://github.com/j3soon/nurse-scheduling/blob/dev/skills/preview-worktree/SKILL.md)
describes Compose mode on the host and troubleshooting.

Review the agent's commits before integrating them. From the main clone:

```sh
git merge --no-ff fix/api -m "Merge reviewed API fix"
./scripts/remove_worktree.sh fix/api
```

`remove_worktree.sh` removes a clean checkout and deletes its branch only when
`dev` contains every commit of the branch or the same change. For cherry-picks,
the script also checks that merging the branch would leave the base tree
unchanged. Pass `--base REF` to check another ref, such as `FETCH_HEAD` after
a fetch. The script also compares the checkout's
`docker/.env.staging` with the main clone. If the checkout changed that file,
the script lists the changed setting names without their values and stops with
exit code 3. Rerun it with `--update-env-staging` to copy the checkout's file to
the main clone, or with `--keep-env-staging` to leave the main copy unchanged.
When the checkout keeps AI chat history in `artifacts/dev-postgres`, for
example after a preview, the script stops with exit code 4. Stop that server with
`./scripts/start_postgres.sh --stop`. Then move the directory to keep the
history, or rerun the script with `--delete-chat-history`.

### Web Frontend

See the [frontend README](https://github.com/j3soon/nurse-scheduling/blob/dev/web-frontend/README.md)
for development, tests, coverage, and static builds.

#### Hosting on Netlify

Follow the [Netlify hosting instructions](https://github.com/j3soon/nurse-scheduling/blob/dev/web-frontend/README.md#hosting-on-netlify)
for build settings and Sentry credentials.

### AI Assistant

Follow the [AI startup instructions](https://github.com/j3soon/nurse-scheduling/blob/dev/core/README.md#ai-assistant).
The chat runs as a separate backend and answers questions about the browser Schedule Spec.

### Core

See the [core README](https://github.com/j3soon/nurse-scheduling/blob/dev/core/README.md#cli)
for solver selectors, CLI examples, installation, tests, and coverage.

### Web Backend

See the [backend instructions](https://github.com/j3soon/nurse-scheduling/blob/dev/core/README.md#web-backend)
for local startup, configuration, Redis, and API examples.

#### Inspect Redis Data

Follow the [Redis inspection instructions](https://github.com/j3soon/nurse-scheduling/blob/dev/core/README.md#inspect-redis-data).

### Documentation

See the [documentation README](https://github.com/j3soon/nurse-scheduling/blob/dev/docs/README.md)
for preview and strict build commands.

## Acknowledgments

This project would not have been possible without the contributors in [CONTRIBUTORS.md](https://github.com/j3soon/nurse-scheduling/blob/dev/CONTRIBUTORS.md).

See [ACKNOWLEDGMENTS.md](https://github.com/j3soon/nurse-scheduling/blob/dev/ACKNOWLEDGMENTS.md) for the free services this project relies on.

## License

This project is licensed under the [AGPL-3.0 License](https://github.com/j3soon/nurse-scheduling/blob/dev/LICENSE).

## References

- [Nurse rostering - Timefold](https://timefold.ai/docs/timefold-solver/latest/use-cases-and-examples/nurse-rostering/nurse-rostering.html)
- [A nurse scheduling problem - OR-Tools](https://developers.google.com/optimization/scheduling/employee_scheduling#a_nurse_scheduling_problem)
- Haspeslagh et al., 2010, [First International Nurse Rostering Competition 2010](https://nrpcompetition.kuleuven-kulak.be/wp-content/uploads/2020/06/nrpcompetition_description.pdf) [[website](https://nrpcompetition.kuleuven-kulak.be/)]
- Ceschia et al., 2015, [Second International Nurse Rostering Competition (INRC-II) --- Problem Description and Rules ---](https://arxiv.org/abs/1501.04177) [[website](https://mobiz.vives.be/inrc2/)]
