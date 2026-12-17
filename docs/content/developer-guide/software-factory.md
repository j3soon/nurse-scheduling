<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<!-- SPDX-FileCopyrightText: 2026 Johnson Sun -->

# Software Factory

Run a coding agent in Docker, directly in a VM, or through T3 Code. Give each
task its own Git worktree so its changes stay separate. Review each worktree
in VS Code and preview its app in your browser before integrating the branch.

## 0. Privacy

Check what each tool sends before you start. Your prompts, files, and command
output go to the coding agent's AI provider, and some tools also send usage
data to their developer.

### Codex and Claude Code

The coding agent sends your prompts and files to its AI provider. The
provider's terms control data retention and model training. To stop a
subscription account from training on your data, turn off:

- **Improve the model for everyone** in
  [ChatGPT data controls](https://chatgpt.com/#settings/DataControls) for
  Codex.
- **Help improve Claude** in
  [Claude privacy settings](https://claude.ai/settings/data-privacy-controls)
  for Claude Code.

### T3 Code

T3 Code sends product usage telemetry by default. The development images set
`T3CODE_TELEMETRY_ENABLED=false` to turn it off. See the
[T3 Code telemetry documentation](https://t3.codes/docs/telemetry) and the
[T3 Code privacy policy](https://t3.codes/privacy-policy) for what each
setting controls.

- Mobile app: turn off **Send crash reports** and **Send connection traces**
  in **Settings → About T3 Code → Diagnostics**.
- Desktop app: the documentation lists no toggle. Export
  `T3CODE_TELEMETRY_ENABLED=false` in your shell profile on macOS or Linux,
  or in your user environment variables on Windows, then restart the app.
- Web app: the documentation lists no toggle.
- T3 Connect sends environment and device details to the T3 relay. If you
  enable **Publish agent activity**, the relay also receives project and
  thread titles, model names, and turn status.
- An agent feedback report sends the report text to T3 Code. If you select
  **Include the conversation**, the report also contains conversation text.
  Read each report before you approve it.

## 1. Start the agent

Choose one environment below. Use YOLO or Dangerous mode for every agent run
in this workflow so the agent can run routine commands without pausing for
approval. Run it in the development container or a dedicated VM. A worktree
separates Git changes. The agent can access the files, mounts, and credentials
available to its process.

### Docker

1. From the main clone's root on the Docker host, start the container. Use
   `--build` on the first run or to rebuild the image. Add `--gpu` for cuOpt
   or `--x11` for interactive Playwright.

    ```sh
    ./scripts/run_dev_container.sh --build
    ```

2. From `/app` in the container, run `co` for Codex, `cl` for Claude Code,
   `pi` for Pi, or `op` for OpenCode.
   The aliases enable YOLO or Dangerous mode. Pi runs tools with the permissions
   of its process by default.

### Directly in a VM

1. Clone the repository inside the VM and follow [Setup and run](reproduce/setup.md).
   Install and sign in to your agent in the VM.
2. From the VM's main clone, start the agent with the command for your CLI.

| Agent | Command |
| --- | --- |
| Codex | `codex --yolo` |
| Claude Code | `claude --dangerously-skip-permissions` |
| Pi | `pi` |
| OpenCode | `opencode --auto` |

### T3 Code (experimental)

Use T3 Code to switch between coding agents and accounts from one interface.
Add a **provider instance** for each account or API configuration under
**Settings → Providers**. For example, add separate Codex instances for your
work and personal ChatGPT subscriptions. You can also use Claude Code, Google
Antigravity, OpenCode, or Pi configured with your model provider's API key.
Choose the instance you want in the model picker when you start a thread.

See the [T3 Code setup guide](https://t3.codes/docs/install) for provider
configuration and the [Codex account guide](https://t3.codes/docs/providers-codex#use-multiple-accounts)
for setting up separate Codex logins.

1. From the main clone's root on the Docker host, start
   [T3 Code](https://github.com/pingdotgg/t3code). Add `--build` to build
   the image first.

    ```sh
    ./scripts/run_t3code_container.sh
    ```

2. Open the printed pairing URL on the host. The first connection can take a
   few minutes. Leave the page open while it connects, then add `/app` as the
   project and enable your agent under **Settings → Providers**.
3. Start a thread for the project and select **Full access** in the message
   composer.

For access from another device, see the
[T3 Connect guide](https://github.com/pingdotgg/t3code/blob/main/docs/user/remote-access.md#t3-connect-recommended).

## 2. Ask the agent to create a worktree

Start your prompt with a request such as:

> Create a new worktree from `<base branch>` and use it to `<describe the task>`.
> Run `<the checks you want>` and report the worktree path, branch, and check results.

Use Git 2.48 or newer so relative worktree paths resolve both on the host and
in Docker. Keep dependency installs and build output in each task's worktree.
The [preview](#4-preview-the-worktree) gives each worktree its own ports.
See the [worktree setup and cleanup instructions](reproduce/setup.md#concurrent-agent-worktrees).

## 3. Review the worktree in VS Code

1. Open the main clone in VS Code. Press **Ctrl+Shift+P** (**Cmd+Shift+P** on
   macOS), then run **Preferences: Open Workspace Settings (JSON)**. You can
   also press **Ctrl+P** (**Cmd+P** on macOS) and type `>` to enter command mode.
2. Save these settings in `.vscode/settings.json`. If the file already has
   settings, add these keys to its existing JSON object.

    ```json
    {
        "git.detectWorktrees": true,
        "git.repositoryScanMaxDepth": 3
    }
    ```

3. Press **Ctrl+Shift+G** to open **Source Control**. In the Command Palette,
   run **Source Control: Focus on Repositories View**, then select the
   worktree reported by the agent under **Repositories**.
4. Under **Changes**, select a file to see its uncommitted diff. To review
   committed work, expand **Source Control Graph**, select a commit, then
   select a changed file to open its diff. To see the entire commit in one
   view, right-click the commit and choose **Open Changes**.

Check the diffs against the task and read the agent's check results before
integrating the branch. Follow the
[Review and Merge Guidelines](review-and-merge.md) to decide which areas need
line-by-line review versus outcome verification. See the VS Code guides for
[workspace settings](https://code.visualstudio.com/docs/configure/settings#_workspace-settings),
[worktree detection](https://code.visualstudio.com/docs/sourcecontrol/branches-worktrees#_automatically-detect-worktrees),
and [commit history](https://code.visualstudio.com/docs/sourcecontrol/history#_inspect-a-commit).

## 4. Preview the worktree

Ask the agent to start a preview:

> Preview this worktree and give me the URLs.

The agent runs `scripts/preview_worktree.py up` in the worktree. The script
starts the frontend, the optimizer, and the AI backend in development mode.
Each worktree gets its own free ports and its own host name, such as
`http://feat-ui-123456789abc.localhost:24310`, so several previews can run at
once. Browsers send every `*.localhost` name to your own computer. A
development container shares the host network, so open the same URLs in
the host browser.

The preview app is ready to use. **Optimize and Export** uses the preview
optimizer, and the **AI Assistant** uses the preview AI backend with a new
access token. You do not enter the token. The AI backend takes only the AI
provider and E2B settings from `docker/.env.staging`, or from `docker/.env`
when no staging file exists.

Some coding-agent tools stop the processes that the agent started when its
turn ends. If the preview stops, run it in a terminal, so that it runs until
you press Ctrl-C. In the development container, find the container name with
`docker ps`, then run:

```sh
docker exec -it -w /app/.worktrees/feat/ui <container> scripts/preview_worktree.py up --wait
```

On the host, run `scripts/preview_worktree.py up --wait` in the worktree.

To open the preview from another computer, forward its three ports over SSH
to `127.0.0.1` on the Docker host, as the
[preview skill](https://github.com/j3soon/nurse-scheduling/blob/dev/skills/preview-worktree/SKILL.md#open-the-preview-from-another-computer)
describes. The same URLs then work in the other computer's browser. Do not
publish a development preview on a public host name, because its pages
contain the AI token.

The development servers reload edited source files. Run
`scripts/preview_worktree.py status` to check whether the preview matches
the worktree. After a dependency or launcher change, the command asks you
to restart the preview with `scripts/preview_worktree.py up`. Stop the
preview with `scripts/preview_worktree.py down`. On the host,
`--mode compose` previews the production build of the browser test stack
instead. See the [preview skill](https://github.com/j3soon/nurse-scheduling/blob/dev/skills/preview-worktree/SKILL.md)
for details.
