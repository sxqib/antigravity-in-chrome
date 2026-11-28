---
name: chrome-workflows
description: Discover and run user-recorded Chrome /shortcuts workflows, coordinate multi-tab research across multiple browser profiles (Chrome, Brave, Edge, Arc), and clean up open tabs cleanly.
---

# Chrome Recorded `/shortcuts` & Multi-Tab Workflows Skill

Use this skill when the user wants to run a saved browser `/shortcut` workflow recorded in the Side Panel, organize or audit tabs across multiple Chrome profiles/browsers, or automate a multi-tab web routine.

## Procedure

### Running User-Recorded `/shortcuts`
1. Call `shortcuts_list()` to inspect all saved workflows (names, descriptions, step counts, schedules).
2. Call `shortcuts_execute({ shortcutId })` to load the recorded steps (URLs, targets, inputs).
3. Call `update_plan` summarizing the workflow domains and steps.
4. Replay the workflow intelligently:
   - Navigate with `navigate`, re-locate elements resiliently via `find` or `read_page` if the page DOM shifted since recording, and batch form fills with `fill_form`.
   - Pause and ask the user before submitting irreversible actions, payments, or passwords (`<redacted-password>` placeholders).
5. Finish with `turn_answer_start()`.

### Multi-Profile & Multi-Tab Organization
1. Call `switch_browser()` with no arguments to see every connected browser & profile (`Chrome · Work`, `Chrome · Personal`, `Brave`, `Edge`, etc.).
2. Call `tabs_context_mcp({ includeAllTabs: true })` (or pass `browserId` to inspect another profile without switching default focus).
3. To summarize, deduplicate, or tidy tabs:
   - Read needed tabs via `get_page_text({ tabId })` without disturbing unrelated windows.
   - Close unwanted or duplicate tabs in one batch using `tabs_close_mcp({ tabIds: [...] })`, or clean up the Antigravity group with `tabs_close_mcp({ closeManagedGroup: true })`.
4. Always finish with `turn_answer_start()`.
