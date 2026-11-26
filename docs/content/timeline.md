# Timeline

A list of major milestones in the development of the project. For a visual overview of codebase activity, see the [code frequency plot](https://github.com/j3soon/nurse-scheduling/graphs/code-frequency).

- **2026-10-17**: The AI Assistant can automatically apply validated YAML changes without manual approval (PR [#120](https://github.com/j3soon/nurse-scheduling/pull/120)).
- **2026-09-22**: The AI Assistant can run optimization, inspect results, and iteratively refine schedules (PR [#99](https://github.com/j3soon/nurse-scheduling/pull/99)).
- **2026-09-05**: First AI Assistant with chat and YAML editing capabilities (PR [#91](https://github.com/j3soon/nurse-scheduling/pull/91)).
- **2026-07-23**: Brought a lower-capacity secondary optimization server online as a backup. At this point, the primary server had accumulated more than 99.9% uptime.
- **2026-07**: From 2025-11 through 2026-07, different non-developer assistants independently generated final schedules for real-world ward operations by learning the workflow and reusing existing templates, with little or no developer support.
- **2026-06-08**: Brought the public, free-to-use optimization server online.
- **2025-11-14**: Successfully reused the pre-created template, with a non-developer assistant user filling in the actual data, and validated by head nurses and put into use with minimal adjustments.
- **2025-10**: Successfully applied to three real-world complex multi-ward scenarios involving ~100 nurses. The developer created ward templates via the web GUI, populated them with real data, and iteratively refined them with head nurses feedback. The final outputs were validated and put into use with minimal adjustments.
- **2025-09**: Begin attempting to apply to real-world scenarios.
- **2025-08-14**: Basic version of web frontend GUI for developer usage (commit [9a6f414](https://github.com/j3soon/nurse-scheduling/commit/9a6f4141eb485db0ffb2ec10a9cbc74a3b4c4f46)).
- **2025-08-12**: Basic version of refactored CLI capable of handling the CLI prototype scenario (commit [bc6dc47](https://github.com/j3soon/nurse-scheduling/commit/bc6dc475c1a941d99dae03ddd822c31270103f4e)).
- **2023-08-20**: Proof of concept (POC) verified by domain experts under a multi-ward scenario with a CLI prototype.
- **2023-08-13**: First commit.
