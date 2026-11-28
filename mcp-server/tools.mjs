/**
 * Complete MCP tool definitions for Antigravity in Chrome
 * (25 tools covering multi-profile tab management, predictive browser_batch
 * sequences, wait_for synchronization, accessibility tree perception,
 * semantic find, batch form filling, computer-use actions, dialog handling,
 * JS execution, console/network diagnostics, GIF recording, file upload,
 * workflow shortcuts, planning, and clean turn handoff).
 */

export const BROWSER_TOOLS = [
  {
    name: 'tabs_context_mcp',
    description:
      'Get full context about ALL currently open Chrome tabs across every window (including titles, URLs, tabIds, windowIds, active/pinned state) as well as the managed Antigravity tab group. Call this first whenever inspecting open tabs or starting a browser session.',
    inputSchema: {
      type: 'object',
      properties: {
        createIfEmpty: {
          type: 'boolean',
          description:
            'Creates a new Antigravity tab group (with a blank tab if needed) when no managed group exists yet. Defaults to false.',
        },
        includeAllTabs: {
          type: 'boolean',
          description:
            'Include all open tabs across all Chrome windows in addition to managed group tabs. Defaults to true.',
        },
        browserId: {
          type: 'string',
          description:
            'Optional browser/profile ID or name (e.g. "Work", "Brave") to inspect a specific connected browser profile without switching the active default.',
        },
      },
    },
  },
  {
    name: 'switch_browser',
    description:
      'List all connected Chrome profiles and Chromium browsers (Chrome, Brave, Edge, Arc, etc.) where the extension is installed, or switch the active target browser/profile by ID or profile name.',
    inputSchema: {
      type: 'object',
      properties: {
        browserId: {
          type: 'string',
          description:
            'Optional browserId, browser name (e.g. "Brave", "Edge"), or profile name (e.g. "Work", "Personal") to switch to. Omit to list all connected browsers/profiles.',
        },
      },
    },
  },
  {
    name: 'tabs_create_mcp',
    description:
      'Create a new tab inside the managed Antigravity tab group, optionally navigating directly to a URL.',
    inputSchema: {
      type: 'object',
      properties: {
        url: {
          type: 'string',
          description: 'Optional URL to open immediately in the newly created tab.',
        },
      },
    },
  },
  {
    name: 'tabs_close_mcp',
    description:
      'Close one or more Chrome tabs by tabId / tabIds, or close all tabs in the managed Antigravity tab group.',
    inputSchema: {
      type: 'object',
      properties: {
        tabId: {
          type: 'number',
          description: 'Single tab ID to close.',
        },
        tabIds: {
          type: 'array',
          items: { type: 'number' },
          description: 'Multiple tab IDs to close at once.',
        },
        closeManagedGroup: {
          type: 'boolean',
          description: 'If true, closes every tab in the managed Antigravity tab group.',
        },
      },
    },
  },
  {
    name: 'switch_tab',
    description: 'Focus and activate a specific browser tab by its tabId.',
    inputSchema: {
      type: 'object',
      properties: {
        tabId: {
          type: 'number',
          description: 'The target tab ID to activate.',
        },
      },
      required: ['tabId'],
    },
  },
  {
    name: 'navigate',
    description:
      'Navigate a tab to a URL, or move through browser history using "back", "forward", or "reload".',
    inputSchema: {
      type: 'object',
      properties: {
        url: {
          type: 'string',
          description:
            'Destination URL (https://... or http://...), or one of "back", "forward", "reload".',
        },
        tabId: {
          type: 'number',
          description: 'Target tab ID (defaults to active managed tab).',
        },
      },
      required: ['url'],
    },
  },
  {
    name: 'read_page',
    description:
      'Read the semantic accessibility tree of a web page. Assigns stable element reference IDs (ref_1, ref_2, ...) that can be passed to computer, form_input, or upload_image.',
    inputSchema: {
      type: 'object',
      properties: {
        tabId: {
          type: 'number',
          description: 'Target tab ID (defaults to active managed tab).',
        },
        filter: {
          type: 'string',
          enum: ['interactive', 'all'],
          description:
            '"interactive" returns only buttons, links, inputs, and controls; "all" includes structural headings and text nodes. Defaults to "interactive".',
        },
        depth: {
          type: 'number',
          description: 'Maximum DOM/accessibility traversal depth (default 15).',
        },
        ref_id: {
          type: 'string',
          description:
            'Optional ref ID (e.g., "ref_12") to focus reading on a specific subtree.',
        },
        max_chars: {
          type: 'number',
          description: 'Maximum output length in characters (default 45000).',
        },
      },
    },
  },
  {
    name: 'find',
    description:
      'Find interactive or visible elements on the page using a natural-language query (matches accessible names, labels, placeholders, roles, button/link text, and aria attributes). Returns up to 20 ranked matches with ref IDs and bounding boxes.',
    inputSchema: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description:
            'Natural-language description of what to find (e.g., "search bar", "Submit button", "email input").',
        },
        tabId: {
          type: 'number',
          description: 'Target tab ID (defaults to active managed tab).',
        },
      },
      required: ['query'],
    },
  },
  {
    name: 'form_input',
    description:
      'Set the value of a single form control (text input, textarea, contenteditable, checkbox, radio, or select dropdown) using its ref ID from read_page or find. For 2+ fields on the same form, prefer fill_form.',
    inputSchema: {
      type: 'object',
      properties: {
        ref: {
          type: 'string',
          description: 'Element reference ID (e.g., "ref_4").',
        },
        value: {
          oneOf: [{ type: 'string' }, { type: 'boolean' }, { type: 'number' }],
          description:
            'Value to set. Use boolean for checkboxes, option value or visible label for <select>, string for text fields.',
        },
        tabId: {
          type: 'number',
          description: 'Target tab ID (defaults to active managed tab).',
        },
      },
      required: ['ref', 'value'],
    },
  },
  {
    name: 'fill_form',
    description:
      'Batch-fill multiple form fields (inputs, textareas, selects, checkboxes, radios, contenteditables) in a single tool call. Always prefer this over calling form_input repeatedly when filling 2 or more fields.',
    inputSchema: {
      type: 'object',
      properties: {
        tabId: {
          type: 'number',
          description: 'Target tab ID (defaults to active managed tab).',
        },
        fields: {
          type: 'array',
          description: 'Ordered list of form fields to fill.',
          items: {
            type: 'object',
            properties: {
              ref: { type: 'string', description: 'Element reference ID (e.g., "ref_4").' },
              value: {
                oneOf: [{ type: 'string' }, { type: 'boolean' }, { type: 'number' }],
                description: 'Value to set on the field.',
              },
            },
            required: ['ref', 'value'],
          },
        },
      },
      required: ['fields'],
    },
  },
  {
    name: 'handle_dialog',
    description:
      'Accept or dismiss an open JavaScript browser dialog (alert, confirm, prompt, or beforeunload), optionally entering text into a prompt dialog.',
    inputSchema: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['accept', 'dismiss'],
          description: 'Whether to accept (OK) or dismiss (Cancel) the dialog.',
        },
        promptText: {
          type: 'string',
          description: 'Optional text to enter when accepting a JS prompt() dialog.',
        },
        tabId: {
          type: 'number',
          description: 'Target tab ID (defaults to active managed tab).',
        },
      },
      required: ['action'],
    },
  },
  {
    name: 'computer',
    description:
      'Perform computer-use browser actions: take screenshots, zoom into a region, click (left/right/double/triple/middle), hover, drag, type text, press keys/shortcuts, scroll, scroll an element into view, or wait.',
    inputSchema: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: [
            'screenshot',
            'zoom',
            'left_click',
            'right_click',
            'double_click',
            'triple_click',
            'middle_click',
            'hover',
            'left_click_drag',
            'type',
            'key',
            'scroll',
            'scroll_to',
            'wait',
          ],
          description: 'The computer-use action to perform.',
        },
        tabId: {
          type: 'number',
          description: 'Target tab ID (defaults to active managed tab).',
        },
        coordinate: {
          type: 'array',
          items: { type: 'number' },
          minItems: 2,
          maxItems: 2,
          description: '[x, y] viewport pixel coordinates for click, hover, scroll, or drag end.',
        },
        start_coordinate: {
          type: 'array',
          items: { type: 'number' },
          minItems: 2,
          maxItems: 2,
          description: '[x, y] start coordinates for left_click_drag.',
        },
        ref: {
          type: 'string',
          description:
            'Optional element ref ID (e.g., "ref_7") as an alternative to coordinate for click, hover, or scroll_to.',
        },
        text: {
          type: 'string',
          description:
            'Text to type (for action="type") or key/chord name (for action="key", e.g., "Enter", "Escape", "Tab", "Control+a", "ArrowDown").',
        },
        modifiers: {
          type: 'string',
          description: 'Optional modifier keys during clicks (e.g., "ctrl", "shift", "alt", "meta").',
        },
        scroll_direction: {
          type: 'string',
          enum: ['up', 'down', 'left', 'right'],
          description: 'Scroll direction for action="scroll".',
        },
        scroll_amount: {
          type: 'number',
          description: 'Number of wheel ticks to scroll (1-20, default 3).',
        },
        region: {
          type: 'array',
          items: { type: 'number' },
          minItems: 4,
          maxItems: 4,
          description: '[x0, y0, x1, y1] viewport bounding box to crop and magnify for action="zoom".',
        },
        duration: {
          type: 'number',
          description: 'Wait duration in seconds for action="wait" (max 30).',
        },
        repeat: {
          type: 'number',
          description: 'Repeat count for action="key" (1-50, default 1).',
        },
      },
      required: ['action'],
    },
  },
  {
    name: 'get_page_text',
    description:
      'Extract clean, readable text content from the web page, prioritizing main article content and stripping scripts, styles, and navigation chrome.',
    inputSchema: {
      type: 'object',
      properties: {
        tabId: {
          type: 'number',
          description: 'Target tab ID (defaults to active managed tab).',
        },
        maxLength: {
          type: 'number',
          description: 'Maximum character count to return (default 40000).',
        },
      },
    },
  },
  {
    name: 'javascript_tool',
    description:
      'Execute JavaScript code in the page MAIN world context (supports async/await and returns JSON-serializable results). Use for inspecting page state, DOM measurements, or debugging.',
    inputSchema: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['javascript_exec'],
          description: 'Must be "javascript_exec".',
        },
        text: {
          type: 'string',
          description: 'JavaScript expression or async function body to execute.',
        },
        tabId: {
          type: 'number',
          description: 'Target tab ID (defaults to active managed tab).',
        },
      },
      required: ['action', 'text'],
    },
  },
  {
    name: 'read_console_messages',
    description:
      'Read browser console logs, warnings, and uncaught runtime errors captured on the tab.',
    inputSchema: {
      type: 'object',
      properties: {
        tabId: {
          type: 'number',
          description: 'Target tab ID (defaults to active managed tab).',
        },
        pattern: {
          type: 'string',
          description: 'Optional regex string to filter log messages.',
        },
        onlyErrors: {
          type: 'boolean',
          description: 'If true, return only console errors and uncaught exceptions.',
        },
        clear: {
          type: 'boolean',
          description: 'If true, clear the captured log buffer after reading.',
        },
        limit: {
          type: 'number',
          description: 'Maximum number of messages to return (default 100).',
        },
      },
    },
  },
  {
    name: 'read_network_requests',
    description:
      'Read HTTP/XHR/fetch/resource network requests captured on the tab, including method, URL, status code, type, and duration.',
    inputSchema: {
      type: 'object',
      properties: {
        tabId: {
          type: 'number',
          description: 'Target tab ID (defaults to active managed tab).',
        },
        urlPattern: {
          type: 'string',
          description: 'Optional substring or regex pattern to filter request URLs.',
        },
        clear: {
          type: 'boolean',
          description: 'If true, clear captured network requests after reading.',
        },
        limit: {
          type: 'number',
          description: 'Maximum number of requests to return (default 100).',
        },
      },
    },
  },
  {
    name: 'resize_window',
    description:
      'Resize the Chrome window containing the target tab to specific pixel dimensions for responsive testing (e.g., 375x812 mobile or 1440x900 desktop).',
    inputSchema: {
      type: 'object',
      properties: {
        tabId: {
          type: 'number',
          description: 'Target tab ID (defaults to active managed tab).',
        },
        width: {
          type: 'number',
          description: 'Target window width in pixels.',
        },
        height: {
          type: 'number',
          description: 'Target window height in pixels.',
        },
      },
      required: ['width', 'height'],
    },
  },
  {
    name: 'gif_creator',
    description:
      'Record browser automation actions and export them as a real animated GIF89a with optional click indicators and step captions.',
    inputSchema: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['start_recording', 'stop_recording', 'export', 'clear'],
          description: 'Recording lifecycle action.',
        },
        tabId: {
          type: 'number',
          description: 'Target tab ID (defaults to active managed tab).',
        },
        filename: {
          type: 'string',
          description: 'Filename when exporting (e.g., "checkout-demo.gif").',
        },
        download: {
          type: 'boolean',
          description: 'Trigger a Chrome download when exporting (default true).',
        },
        outputPath: {
          type: 'string',
          description: 'Optional local filesystem path to also save the exported GIF.',
        },
        options: {
          type: 'object',
          properties: {
            showClickIndicators: { type: 'boolean' },
            showActionLabels: { type: 'boolean' },
            fps: { type: 'number' },
          },
        },
      },
      required: ['action'],
    },
  },
  {
    name: 'upload_image',
    description:
      'Upload a local image or file into a page <input type="file"> element (by ref) or dispatch a drag-and-drop file event onto a target coordinate/element.',
    inputSchema: {
      type: 'object',
      properties: {
        tabId: {
          type: 'number',
          description: 'Target tab ID (defaults to active managed tab).',
        },
        ref: {
          type: 'string',
          description: 'Element ref ID of the file input or drop target.',
        },
        coordinate: {
          type: 'array',
          items: { type: 'number' },
          minItems: 2,
          maxItems: 2,
          description: '[x, y] viewport coordinate of a drag-and-drop target.',
        },
        filePath: {
          type: 'string',
          description: 'Absolute local path to a file to upload.',
        },
        imageBase64: {
          type: 'string',
          description: 'Base64-encoded file contents (alternative to filePath).',
        },
        filename: {
          type: 'string',
          description: 'Filename to assign to the uploaded file (e.g., "screenshot.png").',
        },
        mimeType: {
          type: 'string',
          description: 'MIME type (e.g., "image/png"). Inferred automatically from extension if omitted.',
        },
      },
    },
  },
  {
    name: 'shortcuts_list',
    description:
      'List all user-recorded browser workflows and saved /shortcuts stored in the Antigravity in Chrome side panel.',
    inputSchema: {
      type: 'object',
      properties: {},
    },
  },
  {
    name: 'shortcuts_execute',
    description:
      'Retrieve a saved workflow shortcut by ID or name (with its recorded steps, URLs, and prompt instructions) so the agent can execute it.',
    inputSchema: {
      type: 'object',
      properties: {
        shortcutId: {
          type: 'string',
          description: 'ID or slash-name of the saved shortcut to execute.',
        },
        tabId: {
          type: 'number',
          description: 'Optional target tab ID.',
        },
      },
      required: ['shortcutId'],
    },
  },
  {
    name: 'update_plan',
    description:
      'Present or update your multi-step browser automation plan and target domains inside the Chrome Side Panel so the user has full visibility (and can approve before acting in Ask/Plan mode).',
    inputSchema: {
      type: 'object',
      properties: {
        domains: {
          type: 'array',
          items: { type: 'string' },
          description: 'List of domains the plan will visit or interact with.',
        },
        approach: {
          type: 'array',
          items: { type: 'string' },
          description: 'High-level ordered steps describing what you intend to do.',
        },
      },
      required: ['domains', 'approach'],
    },
  },
  {
    name: 'browser_batch',
    description:
      'Execute a sequence of predictable browser tool calls in ONE single round trip to drastically reduce latency. Actions run strictly in order inside Chrome and stop on the first error. Use extensively whenever you can predict 2+ steps ahead (e.g. navigate -> wait_for -> fill_form -> click -> screenshot). Nesting browser_batch inside browser_batch is not allowed.',
    inputSchema: {
      type: 'object',
      properties: {
        actions: {
          type: 'array',
          description: 'Ordered list of browser tool calls to run sequentially in one round trip (max 25).',
          items: {
            type: 'object',
            properties: {
              name: {
                type: 'string',
                description:
                  'Name of the standalone browser tool (e.g. "navigate", "wait_for", "read_page", "find", "form_input", "fill_form", "computer", "handle_dialog", "get_page_text", "javascript_tool").',
              },
              input: {
                type: 'object',
                description: 'Arguments object matching the standalone schema for that tool.',
              },
            },
            required: ['name', 'input'],
          },
        },
        tabId: {
          type: 'number',
          description: 'Optional default tabId applied to batch actions that omit tabId.',
        },
        browserId: {
          type: 'string',
          description: 'Optional browser/profile ID or label to run the batch against.',
        },
      },
      required: ['actions'],
    },
  },
  {
    name: 'wait_for',
    description:
      'Wait until specific text, a CSS selector, or a URL substring appears on the page (up to timeoutMs). Ideal inside browser_batch after clicks or navigations instead of blind sleeps.',
    inputSchema: {
      type: 'object',
      properties: {
        text: {
          type: 'string',
          description: 'Visible text substring to wait for on the page (case-insensitive).',
        },
        selector: {
          type: 'string',
          description: 'CSS selector to wait until visible in the DOM.',
        },
        urlContains: {
          type: 'string',
          description: 'Substring to wait for in the tab URL.',
        },
        timeoutMs: {
          type: 'number',
          description: 'Maximum milliseconds to wait (default 10000, max 30000).',
        },
        tabId: {
          type: 'number',
          description: 'Target tab ID (defaults to active managed tab).',
        },
      },
    },
  },
  {
    name: 'turn_answer_start',
    description:
      'Signal to the Chrome extension that you have finished your browser tool calls for this turn and are ready to respond to the user. Immediately clears the glowing border, animated AI cursor, working indicator, and debugger attachment.',
    inputSchema: {
      type: 'object',
      properties: {},
    },
  },
];

export const UNTRUSTED_OUTPUT_TOOLS = new Set([
  'read_page',
  'find',
  'get_page_text',
  'read_console_messages',
  'read_network_requests',
]);
