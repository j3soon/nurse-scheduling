---
name: preview-worktree
description: Start, check, and stop a browser preview of one Git checkout on its own free ports and localhost name, so previews of several worktrees run side by side in a dev container or on the host. The preview app selects its own optimizer and AI backend, and the AI Assistant already has the token. Use when asked to preview, host, run, or open the app of a worktree for review, or to check whether a running preview matches the current checkout. Do not use for automated browser tests or a deployment.
---

<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!-- SPDX-FileCopyrightText: 2026 Johnson Sun -->
<!-- This file is mostly AI generated. -->

# Preview Worktree

Use `scripts/preview_worktree.py` to run the app of the current checkout for a
person to review. Run it from any directory inside the checkout. Do not start
`scripts/start_dev.sh` with its default ports in a worktree, because another
worktree can use the same ports.

## Check the environment

Run `test -f /.dockerenv && echo container || echo host` first. The script
prints the same result on its first line.

- Dev container: the image has Bun, the core packages, and the PostgreSQL
  server tools. The container uses the host network, so the host browser opens
  the preview URLs.
- Linux host: dev mode needs Bun, the core packages from
  `./scripts/setup_env.sh`, and a PostgreSQL server installation with
  `pg_config`. Use Compose mode when they are missing.
- macOS host: use Compose mode. Dev mode needs Linux process information.

## Start the preview

```sh
scripts/preview_worktree.py up
```

The default dev mode runs `scripts/start_dev.sh` and starts the frontend,
optimizer, and AI backend in parallel on three free ports. The preview is
ready only after all three services respond. The first start in a checkout
installs the frontend packages with `bun install --frozen-lockfile`.
A start after a change to `web-frontend/package.json` or `bun.lock` installs
them again.
Wait for `Preview ready`, then use the printed URLs to link directly to the
page under review. Provide a sample Schedule Spec YAML if the feature needs
setup. Give the reviewer a short action and its expected result. For a feature
that calls a backend, verify that the action succeeds through the preview.
Loading the page alone does not verify the backend.

- Each checkout starts its three services on a block of ports between 20000 and
  29999. A fourth port reserves the block during startup. A restart keeps the
  previous ports when they are free.
- The hostname includes the branch and a stable suffix for the checkout, such
  as `feat-ui-123456789abc.localhost`. Browsers resolve these names to loopback.
  Each hostname has its own cookies, so previews keep their AI chats apart.
- The **Backend** table on **Optimize and Export** lists only the preview
  optimizer. The **AI Assistant** uses the preview AI backend. Each start
  creates a new AI token. The development build keeps the token in memory, so
  the user enters no token and the browser stores none.
- `up` writes the AI backend's settings to the ignored `docker/.env.preview`
  in the checkout. The file contains only the `AI_PROVIDER_*` and `E2B_*`
  settings of one source file, and the preview's own `E2B_TEMPLATE`. The source
  is `AI_ENV_FILE`, or else the first of `docker/.env.staging` and
  `docker/.env`, each in the checkout before the main clone. Other production
  settings, such as Sentry, Mailgun, tunnel tokens, and capacity limits, stay
  out, so the preview runs with the checkout's code defaults. Exported
  variables take precedence over the file.
- The AI sandbox uses an E2B template named after the content of `docker/e2b/`,
  such as `nurse-scheduling-ai-sandbox-preview-4606c0b9ae01`. A preview
  therefore never replaces the production template or the template of a
  preview with other content. The first start with new template content builds
  the template, which takes a few minutes. `scripts/start_dev.sh` waits up to
  10 minutes for the AI backend. Set `E2B_TEMPLATE` to use another template.

## Keep the preview running

Leave the preview running for the user, and tell the user how to stop it.
A coding-agent tool can stop the processes that the agent started when the
turn or session ends, even though the script starts the servers in their own
session. The preview then stops without a message in its log.

- Run `scripts/preview_worktree.py up --wait` as a background task that the
  tool keeps across turns, such as a background shell command. The command
  stays attached until the preview stops. Stopping the task stops the preview.
- A tool can limit how long a background task runs. For a longer review, give
  the user a command to run in a terminal. In a dev container, the user finds
  the container name with `docker ps` and runs
  `docker exec -it -w /app/<checkout path> <container> scripts/preview_worktree.py up --wait`.
  On the host, the user runs `scripts/preview_worktree.py up --wait` in the
  checkout. Ctrl-C stops the preview.

## Open the preview from another computer

Browsers send every `*.localhost` name to the computer that runs the browser.
To open a preview on another computer, forward the three ports to that
computer's loopback address. `up` prints the SSH command after
`Another computer:`. Give it to the user with the Docker host's SSH login in
place of `USER@HOST`. The servers listen only on `127.0.0.1`, so the command
forwards to that address and not to `localhost`, which can resolve to `::1`.
The same preview URLs then work in the remote browser. Do not publish a dev
preview on a public host name, for example through a tunnel. The page contains
the AI token, so anyone who opens it can use the AI provider.

## Check the preview

```sh
scripts/preview_worktree.py status
```

The command shows whether this preview serves each port. It also compares the
checkout, including uncommitted and untracked files, with the files that the
preview started from. The comparison does not change the Git index.

| Exit code | Meaning | Action |
|---|---|---|
| 0 | The preview runs. The checkout is unchanged, or the dev servers reloaded the changed files. | None |
| 1 | No preview of this checkout runs. | Run `up`. |
| 3 | A dependency, a launcher script, a non-Python file in `core/nurse_scheduling/`, such as a prompt, or an AI provider or E2B setting from the file or shell changed. Or a server stopped, or another process uses a port. | Run `up` to restart. |

## Stop the preview

```sh
scripts/preview_worktree.py down
```

Stop a dev preview before you run the full E2E suite in the same checkout.
`e2e/allowed-dev-origins.spec.ts` starts its own `next dev` there, and Next.js
stops it with `Another next dev server is already running`. Start the preview
again after the suite.

The chat history stays in the checkout's PostgreSQL server. Before you remove
the worktree, stop that server with `scripts/start_postgres.sh --stop`.
`scripts/remove_worktree.sh` then reports the chat history in
`artifacts/dev-postgres` with exit code 4. Follow the root `AGENTS.md` for that
exit code.

## Compose mode on the host

```sh
scripts/preview_worktree.py up --mode compose
scripts/preview_worktree.py up --mode compose --live
```

Compose mode builds the production images of the browser E2E stack in a
Compose project for this checkout. Use it to review a production build or the
nginx routes. It needs Docker on the host and stops in a dev container. The app
uses its own `/optimizer` and `/ai` routes. A production build does not read
the token, so the script prints the AI token for the user to enter.

Without `--live`, the AI backend answers with a scripted model and an
in-memory sandbox. `--live` uses the same provider and E2B settings as
`docker/.env.preview` and the content-named template. `status` exits with 3
after a change to the checkout or to the resolved Compose configuration.
Run `up` with the same mode and provider option to rebuild it.

## Troubleshooting

- The user cannot connect: run `status` before you check the network or a port
  forward. Exit code 1 means that the preview stopped. Start it again as
  [Keep the preview running](#keep-the-preview-running) describes.
- `up` failed: read the printed log lines, then `artifacts/preview/dev.log` or
  `artifacts/preview/compose.log`.
- `This preview runs in the host` or `in the dev container`: run the command in
  the environment that started the preview.
- A port shows `served by another process`: run `up`. The script stops the
  preview and moves it to free ports.
