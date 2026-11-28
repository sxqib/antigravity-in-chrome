# Antigravity in Chrome

Drive your **real, authenticated Chromium browsers** (Google Chrome, Brave, Microsoft Edge, Arc, Vivaldi, Opera) directly from **Google Antigravity** — zero external dependencies, 23 MCP tools, animated on-page AI cursor, multi-profile switching, workflow recording, animated GIF89a capture, and layered safety controls.

---

## Highlights

- **Real Browser Sessions:** Operates inside your live browser profiles with your existing logins, cookies, and tabs — no separate headless browser or `--remote-debugging-port` flags required.
- **Multi-Browser & Multi-Profile:** Install in multiple Chrome profiles or browsers simultaneously (e.g. *Chrome Work*, *Chrome Personal*, *Brave*) and switch between them live via `switch_browser`.
- **Visual Control & Instant Takeover:** Subtle breathing viewport aura, smooth animated AI cursor with live action tags, floating **Pause / Stop** capsule (`Alt+Shift+S`), and instant release via `turn_answer_start`.
- **23 MCP Tools:** Full tab management across all windows, semantic accessibility-tree refs (`ref_1`, `ref_2`, …), natural-language element search, batch form filling, computer-use actions, JS dialog handling, console/network inspection, responsive window resizing, file uploads, and animated GIF recording.
- **Minimal Side Panel:** Clean 3-tab Chrome Side Panel (**Activity**, **Tabs**, **Shortcuts**) in Obsidian Dark or Alabaster Light with instant auto-save settings.
- **Layered Safety Guardrails:** Four permission modes (`Autonomous`, `Smart`, `Ask first`, `Read only`), hard-blocked `chrome://` & Web Store URLs, custom allowlist/blocklist, anti-race origin verification, and `<untrusted_web_content>` prompt-injection framing.
- **Zero Dependencies:** Pure Node.js (`>= 20`) MCP server + RFC 6455 WebSocket Hub + pure-JS GIF89a encoder + optional Chrome Native Messaging host.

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
3. Click **Load unpacked** and select the `extension/` folder inside `~/.gemini/config/plugins/antigravity-in-chrome/extension`.
4. Pin **Antigravity in Chrome** to your toolbar and click its icon (or press `Alt+Shift+A`) to open the Side Panel.

Once connected, the status dot turns green (**Connected**). Open **Settings (gear icon)** to optionally label each browser profile (e.g. `Work`, `Personal`).

### Optional: Chrome Native Messaging Transport
By default, the extension connects over localhost WebSocket (`ws://127.0.0.1:17392`) with zero setup. If you prefer Chrome Native Messaging (no localhost port):

```bash
node native-host/install-native-host.mjs --extension-id <YOUR_32_CHAR_EXTENSION_ID>
```

Then switch **Settings → Advanced → Transport** to **Native Messaging**.

---

## Included MCP Tools (23)

| Category | Tools |
| :--- | :--- |
| **Tabs & Profiles** | `tabs_context_mcp`, `tabs_create_mcp`, `tabs_close_mcp`, `switch_tab`, `switch_browser`, `resize_window` |
| **Perception** | `read_page`, `find`, `get_page_text` |
| **Interaction** | `navigate`, `computer` (`screenshot`, `zoom`, clicks, drag, `type`, `key`, `scroll`, `scroll_to`, `wait`), `form_input`, `fill_form`, `handle_dialog`, `upload_image` |
| **Diagnostics & Demos** | `javascript_tool`, `read_console_messages`, `read_network_requests`, `gif_creator` |
| **Workflows & Lifecycle** | `shortcuts_list`, `shortcuts_execute`, `update_plan`, `turn_answer_start` |

---

## Project Structure

```text
antigravity-in-chrome/
├── plugin.json             # Antigravity plugin manifest
├── mcp_config.json         # Portable stdio MCP server config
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
