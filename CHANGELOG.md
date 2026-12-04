# Changelog

This changelog starts at **v2.2.11**. Earlier Loophole IDE releases were not consistently recorded in this file.

## 2.2.20

### Added
- Experts can now ask you questions. When an expert uses the question tool, a card shows up in the Experts sidebar and in the Expert Canvas tab. You can pick an answer, type your own, or skip.
- The expert shows **Waiting for you** while a question is open, and carries on as soon as you answer.

### Fixed
- Experts no longer hang forever when they ask a question. The question was never shown, so nothing could answer it.
- Stop, or a failed turn, now dismisses any open question, so the expert is never left waiting on an answer.
- Questions from subagents are answered in their own session.
- Delete requests are now treated like edits. Read-only experts are refused, and the others ask you first unless auto-approve is on or delete is set to always allow. Before, deletes were approved without asking.

### Changed
- The question card is now shared by the chat sidebar and the Experts sidebar, so both look and work the same way.
- Sara still can't ask questions. She has no tools, so a question from her is dismissed.

## 2.2.19

### Changed
- Jake, the QA engineer, now checks only what the earlier reports say changed. He no longer explores the codebase.
- Jake runs at most 4 commands, runs each once, and finds the build and test commands with a single read of `package.json`.
- Jake runs nothing when the change is only docs or text, or when there is no build or test command. If Karl's build already passed and there are no tests, he doesn't rebuild.

### Fixed
- Jake no longer runs dozens of shell commands. He stops at the first failure, reports the error with file and line, and gives his verdict instead of re-checking.

## 2.2.18

### Changed
- Expert prompts are rewritten to be shorter and simpler. Each expert sticks to its task, uses as few tool calls as it needs, and gives a short final report.
- Experts read code with the file tools and use the shell only to build, test or run. Karl runs the build or typecheck once, and Jake runs the existing build and tests once each.
- Sara plans for every expert the goal needs, and each task says what to do and where.

### Fixed
- Sara no longer runs shell commands. She only writes the plan, and every tool request from her is refused.
- Experts are told the workspace directory, so questions like "what directory are you in" need no commands.

## 2.2.17

### Changed
- Experts are now shorter and more direct. They do only what the task asks, skip long explanations, and stop running extra commands.
- Experts use the file tools instead of shell commands, and run checks once instead of repeating them.
- Each expert has a short crew identity in its prompt. Names are unchanged.
- Karl runs lint, typecheck or build once when he's done. Jake runs the project's existing tests and doesn't write new ones. Max writes only the docs the task asks for.

## 2.2.16

### Fixed
- Expert Canvas: saved **expert history** now shows up. The history list used to load before the history service was ready, so it came up empty after a restart until something else changed.
- Expert Canvas: a finished run now appears in the history list as soon as it is saved. Before, the list read the folder before the (debounced) save had landed, so new runs stayed hidden.

### Changed
- The history list now refreshes when a run is saved or deleted, instead of on every canvas update, which also avoids re-reading the folder on each streamed token.

## 2.2.15

### Added
- Expert Canvas: durable **expert history**. Every expert run is saved **locally, encrypted**, in `.loophole/experts-history/`, **separate from chat history and Loophole CLI sessions**, and can be restored or deleted.
- New `ExpertHistoryList` in the canvas, matching the chat history UI (recent runs, Today/Yesterday, `Show N more...`, two-step delete, click to restore).

## 2.2.14

### Changed
- The Welcome page no longer opens at startup. `workbench.startupEditor` now defaults to `none`.
- "Welcome" and "Open Walkthrough..." are removed from the Help menu and the Command Palette.

## Unreleased

### Expert Canvas
- Expert settings moved out of the Expert Canvas into **Settings > Experts**. The settings button in the canvas is gone.
- Each expert can now have its own **prompt**, **rules** and **skills**. Your prompt is added to the built-in one, or replaces it if you turn that on.
- New setting: `loophole.experts.custom`.
- Karl (Engineer) can now run commands as well as edit files, so he can build and run what he writes.
- QA now sends problems back to the engineer. When Jake's verdict is FAIL or PASS WITH ISSUES, his report goes to Karl (or Nora) to fix, then Jake checks again. This repeats up to 2 times.
- Rewrote the expert prompts so they act instead of narrating: tool call first, no running commentary, finish the whole job, and a short final message instead of a long summary.

## v2.2.12 - 2026-11-28

### Expert Canvas
- Added **Expert Canvas**, a team of AI experts that works on your goal together. Open it from the new **Experts** view in the activity bar, or run **Loophole: Open Expert Canvas** from the command palette.
- Eight experts, each with a role: Sara (Team Lead), Leo (Researcher), Karl (Engineer), Jake (QA Engineer), Ray (Code Reviewer), Nora (Debug Engineer), Elena (UI/UX Operator) and Max (Docs Writer).
- Sara plans the goal and picks which experts to bring in and in what order. Each expert hands its result to the next one.
- Experts run on the Loophole CLI and use the same models and providers as chat.
- Experts have role-based limits. Ray, Leo and Elena are read-only, Jake can run commands, Karl and Max can edit files, and Nora can do both. Anything outside a role is refused.
- Edits and commands wait for your approval in the canvas. Turn on **auto-approve** to skip the prompts.
- Talk to one expert directly with **@mention**.
- Each expert can use its own model. An expert with no choice uses the chat model ("Same as Chat").
- New settings: `loophole.experts.models`, `loophole.experts.disabled` and `loophole.experts.autoApprove`.

### Onboarding
- The **Add a Provider** page now uses the Loophole CLI instead of the old Void provider setup.
- Connect with an API key from the **Popular** or **All** tab, or add an OpenAI-compatible endpoint in **Custom**.
- Shows progress while the CLI starts and offers **Try again** if it fails.
- Choose which models to switch on right in onboarding. The first one you pick becomes your default chat model.
- Added a **Skip for now** button, so you can set up providers later in Settings.
- Removed the local voice model download from onboarding.
---

## v2.2.11 - 2026-11-26

### CLI & Connection
- Start the CLI automatically when the editor opens.
- Added a health check for stale CLI connections and improved reconnect recovery.
- Improved CLI status in Settings/About, including clearer download/not-installed states.
- Wait for plugins before reporting connected and auto-restart the CLI on crash.
- Refresh the sidebar model dropdown when CLI model settings change.

### Models & Providers
- Added opt-in model management: models are grouped by provider and can be enabled from **Manage models**.
- Chat and commit-message model pickers now show only enabled models.
- New provider models are left unchecked by default so users can choose the models they want.
- Replaced disabled-model tracking with enabled-model tracking for clearer model selection behavior.

### Build & Stability
- Fixed React bundle external import path rewriting that caused `minify-vscode` to fail resolving `voidSettingsPane.js`.
- Limited build import rewriting to project source files and bundled npm dependencies correctly.
- Fixed a missing `count` field in the dummy diff change type.

### SCM & UI
- Generated commit messages now include a short description body and the Loophole co-author trailer.
- Simplified the read tool block in chat.
