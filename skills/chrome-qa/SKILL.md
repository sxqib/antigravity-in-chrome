---
name: chrome-qa
description: Test, debug, and visually verify web applications in the user's real Chrome browser — responsive viewport checks, batch form testing, console error & failed network request audits, and animated GIF bug repro / demo recordings.
---

# Chrome Web App QA & Visual Verification Skill

Use this skill when the user asks to test a localhost app or live site, reproduce a UI bug, verify a fix visually, audit console/network errors, or record an animated GIF demo.

## QA Runbook

1. **Attach to target tab:**
   - Call `tabs_context_mcp` to locate the user's app tab (e.g. `localhost:3000`) or open it with `tabs_create_mcp({ url })`.
   - Call `update_plan` listing the QA scenarios to execute.
2. **Baseline visual & DOM check:**
   - Run `computer({ action: "screenshot" })` and `read_page({ filter: "interactive" })` to verify the initial render and interactive controls.
   - Check `read_console_messages({ onlyErrors: true })` and `read_network_requests()` for immediate load failures (4xx/5xx or uncaught exceptions).
3. **Optional GIF recording for demos or bug reports:**
   - Call `gif_creator({ action: "start_recording", options: { showClickIndicators: true, showActionLabels: true, fps: 2 } })` before driving the flow.
4. **Drive the user flow:**
   - Fill forms in one shot with `fill_form`.
   - Click controls via `computer({ action: "left_click", ref })`; handle any JS confirmation prompts with `handle_dialog`.
   - After each major transition, verify DOM state (`read_page`), check console errors (`read_console_messages`), and inspect failed API responses (`read_network_requests`).
5. **Responsive verification (when requested):**
   - Test key breakpoints with `resize_window`: Mobile (`375x812`), Tablet (`768x1024`), Desktop (`1440x900`), taking a `screenshot` at each breakpoint and using `zoom` if layout overlap or clipping needs closer inspection.
6. **Export GIF & clean release:**
   - If recording, call `gif_creator({ action: "stop_recording" })` then `gif_creator({ action: "export", filename: "qa-demo.gif", download: true })`.
   - Call `turn_answer_start()` before presenting your QA summary (repro steps, console/network findings, screenshots, and pass/fail checklist).
