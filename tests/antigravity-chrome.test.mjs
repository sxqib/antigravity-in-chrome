import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';

import { BridgeHub } from '../mcp-server/bridge-hub.mjs';
import { AntigravityChromeMCPServer } from '../mcp-server/index.mjs';
import { BROWSER_TOOLS } from '../mcp-server/tools.mjs';
import {
  evaluatePermission,
  verifyOriginUnchanged,
  PERMISSION_MODES,
} from '../extension/lib/safety.js';
import { encodeAnimatedGif } from '../extension/lib/gif-encoder.js';

// -----------------------------------------------------------------------------
// 1. Safety & Permission Guardrails Tests
// -----------------------------------------------------------------------------
test('safety engine enforces hard-blocked URLs, blocklists, modes, and sensitive domains', () => {
  // Hard-blocked chrome:// URL
  const chromeRes = evaluatePermission({
    toolName: 'read_page',
    targetUrl: 'chrome://settings',
    settings: { permissionMode: PERMISSION_MODES.AUTONOMOUS },
  });
  assert.equal(chromeRes.decision, 'block');

  // Hard-blocked Chrome Web Store
  const storeRes = evaluatePermission({
    toolName: 'computer',
    args: { action: 'left_click' },
    targetUrl: 'https://chromewebstore.google.com/detail/xyz',
    settings: { permissionMode: PERMISSION_MODES.AUTONOMOUS },
  });
  assert.equal(storeRes.decision, 'block');

  // Custom blocklist wildcard
  const blockRes = evaluatePermission({
    toolName: 'navigate',
    args: { url: 'https://sub.secretcorp.com/admin' },
    settings: {
      permissionMode: PERMISSION_MODES.AUTONOMOUS,
      blocklist: ['*.secretcorp.com'],
    },
  });
  assert.equal(blockRes.decision, 'block');

  // Plan Only mode allows read_page but blocks form_input
  const planRead = evaluatePermission({
    toolName: 'read_page',
    targetUrl: 'https://example.com',
    settings: { permissionMode: PERMISSION_MODES.PLAN },
  });
  assert.equal(planRead.decision, 'allow');

  const planMutate = evaluatePermission({
    toolName: 'form_input',
    targetUrl: 'https://example.com',
    settings: { permissionMode: PERMISSION_MODES.PLAN },
  });
  assert.equal(planMutate.decision, 'block');

  // Sensitive financial domain forces prompt even in smart mode
  const payRes = evaluatePermission({
    toolName: 'computer',
    args: { action: 'left_click' },
    targetUrl: 'https://www.paypal.com/checkout',
    settings: { permissionMode: PERMISSION_MODES.SMART, protectSensitiveDomains: true },
  });
  assert.equal(payRes.decision, 'prompt');

  // Allowlisted localhost skips prompt in Ask mode for routine clicks
  const localRes = evaluatePermission({
    toolName: 'computer',
    args: { action: 'left_click' },
    targetUrl: 'http://localhost:3000/dashboard',
    settings: { permissionMode: PERMISSION_MODES.ASK, allowlist: ['localhost'] },
  });
  assert.equal(localRes.decision, 'allow');

  // Smart mode prompts on javascript_tool on non-allowlisted domain
  const jsRes = evaluatePermission({
    toolName: 'javascript_tool',
    targetUrl: 'https://example.com',
    settings: { permissionMode: PERMISSION_MODES.SMART, allowlist: ['localhost'] },
  });
  assert.equal(jsRes.decision, 'prompt');

  // tabs_close_mcp respects Plan (block), Ask (prompt), Smart (allow)
  assert.equal(
    evaluatePermission({
      toolName: 'tabs_close_mcp',
      args: { tabId: 12 },
      settings: { permissionMode: PERMISSION_MODES.PLAN },
    }).decision,
    'block'
  );
  assert.equal(
    evaluatePermission({
      toolName: 'tabs_close_mcp',
      args: { tabId: 12 },
      settings: { permissionMode: PERMISSION_MODES.ASK },
    }).decision,
    'prompt'
  );
  assert.equal(
    evaluatePermission({
      toolName: 'tabs_close_mcp',
      args: { tabId: 12 },
      settings: { permissionMode: PERMISSION_MODES.SMART },
    }).decision,
    'allow'
  );

  // turn_answer_start is always allowed even in Read Only (Plan) mode
  assert.equal(
    evaluatePermission({
      toolName: 'turn_answer_start',
      settings: { permissionMode: PERMISSION_MODES.PLAN },
    }).decision,
    'allow'
  );

  // fill_form and handle_dialog are blocked in Plan mode and prompted in Ask mode
  assert.equal(
    evaluatePermission({
      toolName: 'fill_form',
      targetUrl: 'https://example.com',
      settings: { permissionMode: PERMISSION_MODES.PLAN },
    }).decision,
    'block'
  );
  assert.equal(
    evaluatePermission({
      toolName: 'handle_dialog',
      targetUrl: 'https://example.com',
      settings: { permissionMode: PERMISSION_MODES.ASK },
    }).decision,
    'prompt'
  );
});

test('anti-race origin check catches unexpected cross-origin redirects', () => {
  assert.equal(
    verifyOriginUnchanged('https://app.example.com/a', 'https://app.example.com/b').ok,
    true
  );
  const changed = verifyOriginUnchanged('https://app.example.com/a', 'https://evil.example.org/phish');
  assert.equal(changed.ok, false);
  assert.match(changed.reason, /origin changed/i);
});

// -----------------------------------------------------------------------------
// 2. GIF89a Encoder Tests
// -----------------------------------------------------------------------------
test('pure-JS GIF89a encoder produces a valid multi-frame animated GIF', () => {
  const width = 16;
  const height = 12;
  const frame1 = new Uint8ClampedArray(width * height * 4);
  const frame2 = new Uint8ClampedArray(width * height * 4);

  for (let i = 0; i < width * height * 4; i += 4) {
    frame1[i] = 99;
    frame1[i + 1] = 102;
    frame1[i + 2] = 241;
    frame1[i + 3] = 255;

    frame2[i] = 34;
    frame2[i + 1] = 211;
    frame2[i + 2] = 238;
    frame2[i + 3] = 255;
  }

  const bytes = encodeAnimatedGif(
    [
      { rgba: frame1, delayMs: 300 },
      { rgba: frame2, delayMs: 300 },
    ],
    width,
    height
  );

  // Header "GIF89a"
  assert.equal(Buffer.from(bytes.subarray(0, 6)).toString('ascii'), 'GIF89a');
  // Width & height little-endian
  assert.equal(bytes[6] | (bytes[7] << 8), width);
  assert.equal(bytes[8] | (bytes[9] << 8), height);
  // Trailer byte 0x3B
  assert.equal(bytes[bytes.length - 1], 0x3b);
  assert.ok(bytes.length > 800, 'GIF output should include global color table + LZW frames');
});

// -----------------------------------------------------------------------------
// 3. Bridge Hub + WebSocket + Multi-Session Client + MCP Server E2E Test
// -----------------------------------------------------------------------------
test('MCP server + BridgeHub WebSocket + secondary client forwarding roundtrip', async () => {
  // Start primary hub on ephemeral port (0)
  const hub = new BridgeHub({ port: 0, enablePipe: false });
  await hub.start();
  assert.equal(hub.mode, 'hub');
  assert.ok(hub.port > 0);

  // Connect simulated Chrome extension over WebSocket
  const extWs = new WebSocket(`ws://127.0.0.1:${hub.port}/extension`);
  await new Promise((resolve, reject) => {
    extWs.addEventListener('open', resolve, { once: true });
    extWs.addEventListener('error', reject, { once: true });
  });

  extWs.addEventListener('message', (ev) => {
    const msg = JSON.parse(String(ev.data));
    if (msg.type === 'tool_call') {
      if (msg.tool === 'read_page') {
        extWs.send(
          JSON.stringify({
            type: 'tool_result',
            id: msg.id,
            result: {
              tabId: 42,
              url: 'https://example.com',
              title: 'Example Domain',
              text: 'ref_1 [heading] "Example Domain" (200,50)\nref_2 [link] "More info" (200,120)',
            },
          })
        );
      } else if (msg.tool === 'computer' && msg.args.action === 'screenshot') {
        extWs.send(
          JSON.stringify({
            type: 'tool_result',
            id: msg.id,
            result: {
              tabId: 42,
              url: 'https://example.com',
              mimeType: 'image/png',
              imageBase64: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
            },
          })
        );
      } else if (msg.tool === 'upload_image') {
        extWs.send(
          JSON.stringify({
            type: 'tool_result',
            id: msg.id,
            result: {
              ok: true,
              filename: msg.args.filename,
              mimeType: msg.args.mimeType,
              receivedBase64Length: (msg.args.imageBase64 || '').length,
            },
          })
        );
      } else if (msg.tool === 'browser_batch') {
        extWs.send(
          JSON.stringify({
            type: 'tool_result',
            id: msg.id,
            result: {
              ok: true,
              completed: 2,
              total: 2,
              steps: [
                {
                  index: 0,
                  name: 'read_page',
                  ok: true,
                  result: { url: 'https://example.com', text: 'ref_1 [button] "Go"' },
                },
                {
                  index: 1,
                  name: 'computer',
                  ok: true,
                  result: {
                    tabId: 42,
                    mimeType: 'image/jpeg',
                    imageBase64: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
                  },
                },
              ],
            },
          })
        );
      } else {
        extWs.send(
          JSON.stringify({
            type: 'tool_result',
            id: msg.id,
            result: { ok: true, echoedTool: msg.tool },
          })
        );
      }
    }
  });

  // Give welcome handshake a moment
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(hub.isExtensionConnected(), true);

  // Verify HTTP /health endpoint
  const healthRes = await fetch(`http://127.0.0.1:${hub.port}/health`);
  const health = await healthRes.json();
  assert.equal(health.ok, true);
  assert.equal(health.extensionConnected, true);

  // Test MCP server protocol directly
  const mcp = new AntigravityChromeMCPServer(hub);

  const initResp = await mcp.handleRequest({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} });
  assert.equal(initResp.result.serverInfo.name, 'antigravity-in-chrome');

  const listResp = await mcp.handleRequest({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
  assert.equal(listResp.result.tools.length, BROWSER_TOOLS.length);
  assert.equal(listResp.result.tools.length, 25);

  // read_page should wrap untrusted web content
  const readResp = await mcp.handleRequest({
    jsonrpc: '2.0',
    id: 3,
    method: 'tools/call',
    params: { name: 'read_page', arguments: { tabId: 42 } },
  });
  assert.equal(readResp.result.isError, false);
  assert.match(readResp.result.content[0].text, /<untrusted_web_content source="https:\/\/example\.com">/);
  assert.match(readResp.result.content[0].text, /ref_1 \[heading\]/);

  // computer(screenshot) should return MCP image block + metadata text block
  const shotResp = await mcp.handleRequest({
    jsonrpc: '2.0',
    id: 4,
    method: 'tools/call',
    params: { name: 'computer', arguments: { action: 'screenshot', tabId: 42 } },
  });
  assert.equal(shotResp.result.content[0].type, 'image');
  assert.equal(shotResp.result.content[0].mimeType, 'image/png');
  assert.equal(shotResp.result.content[1].type, 'text');

  // upload_image reads local filePath automatically before forwarding
  const tmpFile = path.join(os.tmpdir(), `ag-upload-test-${Date.now()}.txt`);
  await fs.writeFile(tmpFile, 'hello antigravity', 'utf8');
  const uploadResp = await mcp.handleRequest({
    jsonrpc: '2.0',
    id: 5,
    method: 'tools/call',
    params: { name: 'upload_image', arguments: { filePath: tmpFile } },
  });
  await fs.unlink(tmpFile);
  const uploadJson = JSON.parse(uploadResp.result.content[0].text);
  assert.equal(uploadJson.ok, true);
  assert.equal(uploadJson.mimeType, 'text/plain');
  assert.ok(uploadJson.receivedBase64Length > 0);

  // browser_batch returns both structured step summary (with untrusted content framing) and interleaved image blocks
  const batchResp = await mcp.handleRequest({
    jsonrpc: '2.0',
    id: 6,
    method: 'tools/call',
    params: {
      name: 'browser_batch',
      arguments: {
        actions: [
          { name: 'read_page', input: {} },
          { name: 'computer', input: { action: 'screenshot' } },
        ],
      },
    },
  });
  assert.equal(batchResp.result.isError, false);
  assert.equal(batchResp.result.content[0].type, 'text');
  assert.match(batchResp.result.content[0].text, /<untrusted_web_content source=\\"https:\/\/example\.com\\">/);
  assert.equal(batchResp.result.content[1].type, 'image');
  assert.equal(batchResp.result.content[1].mimeType, 'image/jpeg');

  // Secondary BridgeHub on the same port should auto-join as client and forward tool calls!
  const clientHub = new BridgeHub({ port: hub.port, enablePipe: false });
  await clientHub.start();
  assert.equal(clientHub.mode, 'client');
  const clientResult = await clientHub.callExtension('tabs_context_mcp', {});
  assert.equal(clientResult.ok, true);
  assert.equal(clientResult.echoedTool, 'tabs_context_mcp');

  // Cleanup
  extWs.close();
  await clientHub.close();
  await hub.close();
});

// -----------------------------------------------------------------------------
// 4. Multi-Browser & Multi-Profile Differentiation + switch_browser Test
// -----------------------------------------------------------------------------
test('BridgeHub differentiates multiple connected browsers/profiles and routes switch_browser cleanly', async () => {
  const hub = new BridgeHub({ port: 0, enablePipe: false });
  await hub.start();

  const connectMockBrowser = async ({ instanceId, browser, profileName, replyTag }) => {
    const ws = new WebSocket(`ws://127.0.0.1:${hub.port}/extension`);
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve, { once: true });
      ws.addEventListener('error', reject, { once: true });
    });
    ws.send(JSON.stringify({ type: 'hello', instanceId, browser, profileName, version: '1.0.0' }));
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.type === 'tool_call') {
        ws.send(
          JSON.stringify({
            type: 'tool_result',
            id: msg.id,
            result: { ok: true, from: replyTag },
          })
        );
      }
    });
    return ws;
  };

  const chromeWork = await connectMockBrowser({
    instanceId: 'chrome-work1234',
    browser: 'Chrome',
    profileName: 'Work',
    replyTag: 'chrome-work',
  });
  const bravePersonal = await connectMockBrowser({
    instanceId: 'brave-pers5678',
    browser: 'Brave',
    profileName: 'Personal',
    replyTag: 'brave-personal',
  });

  await new Promise((r) => setTimeout(r, 80));

  // Both profiles stay connected simultaneously
  const listed = await hub.callExtension('switch_browser', {});
  assert.equal(listed.connectedBrowsers.length, 2);

  // Default routes to first connected browser (Work)
  const r1 = await hub.callExtension('tabs_context_mcp', {});
  assert.equal(r1.from, 'chrome-work');
  assert.equal(r1.connectedBrowsers.length, 2);

  // Direct per-call override by profileName without switching active default
  const r2 = await hub.callExtension('tabs_context_mcp', { browserId: 'Personal' });
  assert.equal(r2.from, 'brave-personal');

  // Switch active target browser to Brave by browser name
  const switched = await hub.callExtension('switch_browser', { browserId: 'Brave' });
  assert.equal(switched.activeBrowserId, 'brave-pers5678');

  // Subsequent calls now default to Brave Personal
  const r3 = await hub.callExtension('tabs_context_mcp', {});
  assert.equal(r3.from, 'brave-personal');

  chromeWork.close();
  bravePersonal.close();
  await hub.close();
});
