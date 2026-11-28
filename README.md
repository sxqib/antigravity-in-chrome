# Antigravity in Chrome — Browser-Use Chrome Extension & MCP Plugin

[![Release](https://img.shields.io/github/v/release/sxqib/antigravity-in-chrome?style=flat-square&color=3186FF)](https://github.com/sxqib/antigravity-in-chrome/releases)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue?style=flat-square)](LICENSE)
[![Node.js >= 20](https://img.shields.io/badge/node-%3E%3D20-30a46c?style=flat-square)](package.json)
[![MCP Tools: 25](https://img.shields.io/badge/MCP%20tools-25-181715?style=flat-square)](#included-mcp-tools-25)

**Use Google Antigravity directly in your real Chrome, Brave, Edge, or Arc browser.**

**Antigravity in Chrome** is a zero-dependency **Antigravity Chrome extension**, multi-profile WebSocket/Native-Messaging bridge, and **25-tool MCP server plugin** for real-browser AI automation (**Antigravity browser use**). Drive your already-logged-in browser tabs with predictive `browser_batch` execution, an animated on-page AI cursor, accessibility-tree element refs, batch form filling, live console/network debugging, workflow `/shortcuts`, animated GIF89a demos, and granular safety guardrails — without launching a separate headless browser or `--remote-debugging-port`.

---

## Highlights

- **Real Browser Sessions:** Runs directly inside your active Chrome, Brave, Microsoft Edge, Arc, Vivaldi, or Opera profiles — preserving your existing logins, cookies, and open tabs.
- **Multi-Browser & Multi-Profile:** Keep multiple profiles or browsers connected simultaneously (e.g. *Chrome Work*, *Chrome Personal*, *Brave*) and switch live with `switch_browser`.
- **Single-Round-Trip Batching (`browser_batch` + `wait_for`):** Chain predictable multi-step sequences (`navigate` → `wait_for` → `fill_form` → `click` → `screenshot`) in one atomic call with per-step permission checks and stop-on-error semantics.
- **Visual Control & Instant Takeover:** Subtle breathing viewport aura, smooth animated AI cursor with live action tags, floating **Pause / Stop** capsule (`Alt+Shift+S`), and instant 0ms release via `turn_answer_start`.
- **25 MCP Tools:** Full multi-window tab visibility & closing, semantic accessibility-tree refs (`ref_1`, `ref_2`, …), natural-language `find`, batch `fill_form`, computer-use actions, JS `handle_dialog`, console/network inspection, responsive `resize_window`, file uploads, and animated GIF recording.
- **Minimal Side Panel:** Clean 2-tab Chrome Side Panel (**Activity**, **Shortcuts**) styled after Antigravity Desktop 2.0 in Dark or Light mode with instant auto-save preferences.
- **Layered Safety Guardrails:** Four permission modes (`Autonomous`, `Smart`, `Ask first`, `Read only`), hard-blocked `chrome://` & Web Store URLs, custom allowlist/blocklist, anti-race origin verification, and `<untrusted_web_content>` prompt-injection isolation.
- **Zero External Dependencies:** Pure Node.js (`>= 20`) MCP server + RFC 6455 WebSocket Hub + pure-JS GIF89a encoder + optional Chrome Native Messaging host.

---

## Installation (60 Seconds)

### 1. Install the Antigravity Plugin

**Via Antigravity CLI (recommended):**
```bash
agy plugin install https://github.com/sxqib/antigravity-in-chrome
```

**Or manually via Git:**
```bash
git clone https://github.com/sxqib/antigravity-in-chrome.git ~/.gemini/config/plugins/antigravity-in-chrome
```

*(On Windows PowerShell:)*
```powershell
git clone https://github.com/sxqib/antigravity-in-chrome.git "$env:USERPROFILE\.gemini\config\plugins\antigravity-in-chrome"
```

Antigravity automatically discovers `plugin.json`, `mcp_config.json`, `rules/AGENTS.md`, and all three bundled skills (`antigravity-in-chrome`, `chrome-qa`, `chrome-workflows`).

### 2. Load the Chrome Extension
1. Open `chrome://extensions` in Chrome (or `brave://extensions`, `edge://extensions`).
2. Enable **Developer mode** (top-right toggle).
3. Click **Load unpacked** and select the `extension/` folder inside `~/.gemini/config/plugins/antigravity-in-chrome/extension`. *(Or download `antigravity-in-chrome-extension-v1.0.0.zip` from [Releases](https://github.com/sxqib/antigravity-in-chrome/releases).)*
4. Pin **Antigravity in Chrome** to your toolbar and click its icon (or press `Alt+Shift+A`) to open the Side Panel.

Once connected, the status dot turns green (**Connected**). Open **Settings (gear icon)** to optionally label each browser profile (e.g. `Work`, `Personal`).

### Optional: Chrome Native Messaging Transport
By default, the extension connects over localhost WebSocket (`ws://127.0.0.1:17392`) with zero setup. If you prefer Chrome Native Messaging (no localhost port):

```bash
node native-host/install-native-host.mjs --extension-id <YOUR_32_CHAR_EXTENSION_ID>
```

Then switch **Settings → Advanced → Transport** to **Native Messaging**.

---

## Popular Use Cases

- **Web App QA & Localhost Debugging:** Ask Antigravity to test your `localhost:3000` app, fill forms, test mobile/tablet/desktop viewports, inspect console errors and failed API calls, and export an animated GIF bug repro.
- **Multi-Tab Research & Tab Cleanup:** Ask *"list all my open Chrome tabs, summarize the docs tabs, and close the duplicates."*
- **Logged-In Web Workflows:** Automate repetitive routines inside authenticated dashboards, CRMs, or internal tools without re-logging into a headless browser.
- **Reusable `/shortcuts`:** Click **Record** in the Side Panel, demonstrate a workflow once, save it as `/my-workflow`, and run it anytime from Antigravity.

---

## Included MCP Tools (25)

| Category | Tools |
| :--- | :--- |
| **Tabs & Profiles** | `tabs_context_mcp`, `tabs_create_mcp`, `tabs_close_mcp`, `switch_tab`, `switch_browser`, `resize_window` |
| **Batching & Sync** | `browser_batch`, `wait_for` |
| **Perception** | `read_page`, `find`, `get_page_text` |
| **Interaction** | `navigate`, `computer` (`screenshot`, `zoom`, clicks, drag, `type`, `key`, `scroll`, `scroll_to`, `wait`), `form_input`, `fill_form`, `handle_dialog`, `upload_image` |
| **Diagnostics & Demos** | `javascript_tool`, `read_console_messages`, `read_network_requests`, `gif_creator` |
| **Workflows & Lifecycle** | `shortcuts_list`, `shortcuts_execute`, `update_plan`, `turn_answer_start` |

---

## FAQ

### How do I use Antigravity in Chrome?
Install the plugin (`agy plugin install https://github.com/sxqib/antigravity-in-chrome`), load the `extension/` folder in `chrome://extensions`, and prompt Antigravity normally — e.g., *"Inspect my open Chrome tab and check for console errors."*

### Does it work with Brave, Edge, Arc, or multiple Chrome profiles?
Yes. Install the unpacked extension in any Chromium browser or profile. Each profile registers a persistent ID and custom label (e.g. `Work`, `Personal`, `Brave`) so Antigravity can target or switch between them using `switch_browser`.

### Do I need `--remote-debugging-port` or Playwright?
No. The extension runs directly inside your normal browser and bridges to Antigravity over a local WebSocket hub (or optional Chrome Native Messaging).

### How does browser safety work?
Internal browser pages (`chrome://`, Chrome Web Store) and your custom blocklist are always blocked. You can choose between **Autonomous**, **Smart**, **Ask first**, and **Read only** permission modes in Settings, and click **Stop** (or press `Alt+Shift+S`) to take back control immediately.

---

## Project Structure

```text
antigravity-in-chrome/
├── plugin.json             # Antigravity plugin manifest
├── mcp_config.json         # Portable stdio MCP server config (${PLUGIN_ROOT})
├── assets/logo.svg         # Plugin vector mark
├── rules/AGENTS.md         # Always-on browser-use operating rules
├── skills/                 # Bundled Antigravity skills (core, QA, workflows)
├── extension/              # Manifest V3 Chrome extension + Side Panel + GIF89a encoder
├── mcp-server/             # Zero-dependency MCP server + multi-profile WebSocket/IPC hub
├── native-host/            # Optional Chrome Native Messaging host & installer
├── scripts/                # Programmatic PNG icon generator
└── tests/                  # Automated unit & E2E test suite
```

---

## Development & Tests

```bash
npm test
```

## License

[MIT](LICENSE)
