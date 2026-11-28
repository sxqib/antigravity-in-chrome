---
name: antigravity-in-chrome
description: Drive the user's real authenticated Chrome, Brave, Edge, or Arc browser profiles via the Antigravity in Chrome extension (25 MCP tools) — multi-profile switching, predictive browser_batch sequences, wait_for synchronization, full tab management, accessibility tree refs, batch form filling, animated cursor computer-use, JS dialog handling, console/network debugging, animated GIF demos, and recorded /shortcuts.
---

# Antigravity in Chrome (`/chrome`) — Core Browser-Use Skill

Use the `antigravity-in-chrome` MCP server whenever the user asks to inspect, debug, test, or automate tasks inside their **real, logged-in Chromium browser** (Chrome, Brave, Edge, Arc, Vivaldi, Opera).

## Step-by-Step Workflow

1. **Start with `tabs_context_mcp`**:
   - Inspect `allTabs` (every open tab across all windows), `managedTabs` (Antigravity tab group), `activeTab`, and `connectedBrowsers` (every connected browser/profile).
   - If the user mentions a specific browser or profile (e.g., *"in my Work profile"* or *"in Brave"*), call `switch_browser({ browserId: "Work" })` or pass `browserId` to `tabs_context_mcp`.
   - Use `tabs_create_mcp`, `switch_tab`, and `tabs_close_mcp` (single `tabId`, batch `tabIds`, or `closeManagedGroup: true`) to manage tabs cleanly.
2. **Announce multi-step plans with `update_plan`**:
   - Pass `domains` and `approach` before starting multi-step automation so the user sees live progress in the Chrome Side Panel.
3. **Read & target semantically**:
   - Call `read_page` (`filter: "interactive"` default, or `"all"` for headings/text) or `find` (`query`) to get `ref_1`, `ref_2`, … handles.
   - Call `get_page_text` for clean article/document reading without DOM noise.
4. **Act cleanly & batch aggressively for speed**:
   - Use **`browser_batch`** whenever you can predict 2+ sequential steps ahead (e.g., `navigate` → `wait_for` → `fill_form` → `computer(left_click)` → `computer(screenshot)`) to finish multi-step interactions in a **single round trip**.
   - Use **`wait_for`** (`text`, `selector`, or `urlContains`) inside batches instead of blind delays.
   - Use `fill_form` to fill multiple fields in a single turn; use `form_input` for single-field updates.
   - Use `computer` (`left_click`, `double_click`, `triple_click`, `right_click`, `hover`, `left_click_drag`, `type`, `key`, `scroll`, `scroll_to`, `screenshot`, `zoom`, `wait`) — passing `ref` whenever available so the animated AI cursor glides directly onto the target element.
   - Use `upload_image` with `filePath` (never click OS file-picker buttons).
   - Use `handle_dialog` if a native JS `alert`, `confirm`, or `prompt` blocks the page.
5. **Debug & record when helpful**:
   - Inspect runtime errors via `read_console_messages`, API calls via `read_network_requests`, page state via `javascript_tool`, and responsive layouts via `resize_window`.
   - Record animated GIF89a demos using `gif_creator` (`start_recording` → actions → `stop_recording` → `export`).
6. **Finish every browser turn with `turn_answer_start`**:
   - Call `turn_answer_start()` right before writing your response so the glowing border, animated cursor, and Chrome Debugger release immediately.

## Troubleshooting Connection
If the MCP server reports no connected browser, instruct the user to load the plugin's `extension/` folder via **Load unpacked** at `chrome://extensions` and open the Side Panel (`Alt+Shift+A`).
