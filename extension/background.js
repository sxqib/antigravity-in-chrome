/**
 * Antigravity in Chrome — Manifest V3 Background Service Worker.
 *
 * Orchestrates:
 *  - Dual Bridge Connection (Local WebSocket Hub + Chrome Native Messaging Host)
 *  - Chrome Tab Group management ("Antigravity" group)
 *  - All 23 browser automation MCP tools
 *  - CDP (`chrome.debugger`) trusted mouse/keyboard/console/network engine + DOM fallback
 *  - Permission prompts, anti-race origin verification, & instant Stop/Pause takeover
 *  - GIF89a workflow recorder & Scheduled workflow shortcuts (`chrome.alarms`)
 *  - Live state synchronization with the Chrome Side Panel
 */

import {
  DEFAULT_SAFETY_SETTINGS,
  evaluatePermission,
  verifyOriginUnchanged,
  extractDomain,
} from './lib/safety.js';
import { encodeAnimatedGif } from './lib/gif-encoder.js';

const DEFAULT_SETTINGS = {
  ...DEFAULT_SAFETY_SETTINGS,
  transport: 'websocket', // 'websocket' | 'native'
  wsPort: 17392,
  authToken: '',
  profileName: '', // Custom human label per browser profile (e.g. "Work", "Personal")
  theme: 'antigravity', // 'antigravity' | 'graphite'
  colorScheme: 'dark', // 'dark' | 'light'
  useDebuggerCdp: true,
  autoGroupTabs: true,
  tabGroupColor: 'blue',
};

const NATIVE_HOST_NAME = 'com.antigravity.browser_extension';

function detectBrowserBrand() {
  const brands = (navigator.userAgentData?.brands || []).map((b) => b.brand);
  if (brands.some((b) => /Brave/i.test(b))) return 'Brave';
  if (brands.some((b) => /Edge/i.test(b))) return 'Edge';
  if (brands.some((b) => /Opera/i.test(b))) return 'Opera';
  if (brands.some((b) => /Vivaldi/i.test(b))) return 'Vivaldi';
  if (brands.some((b) => /Google Chrome/i.test(b))) return 'Chrome';
  const ua = navigator.userAgent || '';
  if (/Edg\//i.test(ua)) return 'Edge';
  if (/OPR\//i.test(ua)) return 'Opera';
  if (/Vivaldi/i.test(ua)) return 'Vivaldi';
  if (/Brave/i.test(ua)) return 'Brave';
  if (/Chrome\//i.test(ua)) return 'Chrome';
  return 'Chromium';
}

const BROWSER_BRAND = detectBrowserBrand();
let instanceId = null;

// -----------------------------------------------------------------------------
// Runtime State
// -----------------------------------------------------------------------------
let settings = { ...DEFAULT_SETTINGS };
let connectionState = 'disconnected'; // 'connected' | 'connecting' | 'disconnected'
let lastConnectionError = '';
let ws = null;
let nativePort = null;
let reconnectAttempt = 0;
let reconnectTimer = null;

let managedGroupId = null;
let agentPaused = false;
let agentStopped = false;
let currentPlan = null;

// Persistent Active Working Session State
const workingSession = {
  active: false,
  busy: false,
  tabId: null,
  title: 'Antigravity is working',
  subtitle: '',
  cursor: null, // [x, y]
  idleTimer: null,
};

// Live activity log (capped to 100 entries)
const activityLog = [];

// Pending interactive user approvals: approvalId -> { resolve, request }
const pendingApprovals = new Map();

// CDP Debugger attached tabs & captured telemetry
const attachedDebuggerTabs = new Set();
const consoleLogsByTab = new Map(); // tabId -> Array<{ level, text, timestamp, url }>
const networkLogsByTab = new Map(); // tabId -> Map<requestId, entry>
const openDialogsByTab = new Map(); // tabId -> { type, message, defaultPrompt, url }

// GIF Recording state
const gifState = {
  recording: false,
  tabId: null,
  frames: [], // Array<{ dataUrl, timestamp, actionLabel, clickPoint }>
  options: { showClickIndicators: true, showActionLabels: true, fps: 2 },
};

// Workflow ("Teach Antigravity") recording state
const workflowRecorder = {
  recording: false,
  steps: [],
};

// Saved shortcuts & schedules (persisted in chrome.storage.local)
let savedShortcuts = [];

// -----------------------------------------------------------------------------
// Persistence & Side Panel Broadcasting
// -----------------------------------------------------------------------------
async function loadPersistedState() {
  const stored = await chrome.storage.local.get([
    'ag_settings',
    'ag_shortcuts',
    'ag_group_id',
    'ag_instance_id',
  ]);
  if (stored.ag_settings) {
    settings = { ...DEFAULT_SETTINGS, ...stored.ag_settings };
  }
  if (Array.isArray(stored.ag_shortcuts)) {
    savedShortcuts = stored.ag_shortcuts;
  }
  if (typeof stored.ag_group_id === 'number') {
    managedGroupId = stored.ag_group_id;
  }
  if (stored.ag_instance_id) {
    instanceId = stored.ag_instance_id;
  } else {
    const slug = BROWSER_BRAND.toLowerCase().replace(/[^a-z0-9]/g, '');
    instanceId = `${slug}-${crypto.randomUUID().slice(0, 8)}`;
    await chrome.storage.local.set({ ag_instance_id: instanceId });
  }
}

function sendHello() {
  sendToBridge({
    type: 'hello',
    instanceId,
    version: chrome.runtime.getManifest().version,
    browser: BROWSER_BRAND,
    profileName: settings.profileName || `${BROWSER_BRAND} (${instanceId?.slice(-4) || 'main'})`,
    permissionMode: settings.permissionMode,
  });
}

async function saveSettings(partial) {
  const prevTransport = settings.transport;
  const prevPort = settings.wsPort;
  const prevToken = settings.authToken;
  const prevProfile = settings.profileName;
  const prevMode = settings.permissionMode;
  settings = { ...settings, ...partial };
  await chrome.storage.local.set({ ag_settings: settings });
  broadcastState();

  if (
    settings.transport !== prevTransport ||
    settings.wsPort !== prevPort ||
    settings.authToken !== prevToken
  ) {
    disconnectBridge();
    connectBridge();
  } else if (settings.profileName !== prevProfile || settings.permissionMode !== prevMode) {
    sendHello();
  }
}

async function saveShortcuts() {
  await chrome.storage.local.set({ ag_shortcuts: savedShortcuts });
  broadcastState();
}

function addActivity(entry) {
  const item = {
    id: crypto.randomUUID(),
    timestamp: Date.now(),
    ...entry,
  };
  activityLog.unshift(item);
  if (activityLog.length > 100) activityLog.pop();
  broadcastState();
  return item;
}

function updateActivity(id, patch) {
  const found = activityLog.find((a) => a.id === id);
  if (found) {
    Object.assign(found, patch);
    // Keep thumbnails only on the 4 most recent screenshot items to keep IPC light
    if (patch.thumbnail) {
      let kept = 0;
      for (const item of activityLog) {
        if (item.thumbnail) {
          kept++;
          if (kept > 4) delete item.thumbnail;
        }
      }
    }
    broadcastState();
  }
}

async function getAllOpenTabs() {
  const validGroupId = await validateManagedGroup();
  const tabs = await chrome.tabs.query({});
  tabs.sort((a, b) => (a.windowId - b.windowId) || (a.index - b.index));
  return tabs.map((t) => ({
    tabId: t.id,
    windowId: t.windowId,
    index: t.index,
    title: t.title || '(Untitled)',
    url: t.url || '',
    favIconUrl: t.favIconUrl || '',
    active: Boolean(t.active),
    pinned: Boolean(t.pinned),
    audible: Boolean(t.audible),
    groupId: t.groupId ?? -1,
    inManagedGroup: validGroupId !== null && t.groupId === validGroupId,
  }));
}

async function getSnapshotState() {
  const [managedTabs, allTabs] = await Promise.all([getManagedTabs(), getAllOpenTabs()]);
  return {
    instanceId,
    browserBrand: BROWSER_BRAND,
    connectionState,
    lastConnectionError,
    settings,
    agentPaused,
    workingSession: {
      active: workingSession.active,
      busy: workingSession.busy,
      tabId: workingSession.tabId,
      title: workingSession.title,
      subtitle: workingSession.subtitle,
    },
    currentPlan,
    managedGroupId,
    managedTabs,
    allTabs,
    activityLog: activityLog.slice(0, 60),
    pendingApprovals: Array.from(pendingApprovals.values()).map((p) => p.request),
    gifState: {
      recording: gifState.recording,
      frameCount: gifState.frames.length,
      tabId: gifState.tabId,
    },
    workflowRecorder: {
      recording: workflowRecorder.recording,
      stepCount: workflowRecorder.steps.length,
      steps: workflowRecorder.steps.slice(-20),
    },
    savedShortcuts,
  };
}

// Open Side Panel ports (skip broadcast work completely when side panel is closed!)
const sidePanelPorts = new Set();
let broadcastTimer = null;

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== 'sidepanel') return;
  sidePanelPorts.add(port);
  port.onDisconnect.addListener(() => sidePanelPorts.delete(port));
  getSnapshotState()
    .then((state) => port.postMessage({ type: 'STATE_UPDATE', state }))
    .catch(() => {});
});

function broadcastState(immediate = false) {
  if (sidePanelPorts.size === 0) return;

  const flush = () => {
    broadcastTimer = null;
    if (sidePanelPorts.size === 0) return;
    getSnapshotState()
      .then((state) => {
        for (const port of sidePanelPorts) {
          try {
            port.postMessage({ type: 'STATE_UPDATE', state });
          } catch {
            sidePanelPorts.delete(port);
          }
        }
      })
      .catch(() => {});
  };

  if (immediate) {
    if (broadcastTimer) clearTimeout(broadcastTimer);
    flush();
    return;
  }

  if (!broadcastTimer) {
    broadcastTimer = setTimeout(flush, 90);
  }
}

function updateActionBadge() {
  if (pendingApprovals.size > 0) {
    chrome.action.setBadgeText({ text: '!' });
    chrome.action.setBadgeBackgroundColor({ color: '#fbbc04' });
  } else {
    // Keep the toolbar icon clean and unobstructed during normal use
    chrome.action.setBadgeText({ text: '' });
  }
}

// -----------------------------------------------------------------------------
// Dual Bridge Connection (WebSocket Hub OR Chrome Native Messaging)
// -----------------------------------------------------------------------------
function disconnectBridge() {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  if (ws) {
    try {
      ws.close();
    } catch {}
    ws = null;
  }
  if (nativePort) {
    try {
      nativePort.disconnect();
    } catch {}
    nativePort = null;
  }
  connectionState = 'disconnected';
  updateActionBadge();
  broadcastState();
}

function sendToBridge(obj) {
  if (settings.transport === 'native' && nativePort) {
    nativePort.postMessage(obj);
    return true;
  }
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(obj));
    return true;
  }
  return false;
}

function scheduleReconnect() {
  if (reconnectTimer) return;
  const delay = Math.min(15000, 1200 * Math.pow(1.4, reconnectAttempt++));
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    connectBridge();
  }, delay);
}

function connectBridge() {
  if (settings.transport === 'native') {
    connectNativeHost();
  } else {
    connectWebSocket();
  }
}

function connectWebSocket() {
  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) return;

  connectionState = 'connecting';
  updateActionBadge();
  broadcastState();

  const tokenQuery = settings.authToken
    ? `?token=${encodeURIComponent(settings.authToken)}`
    : '';
  const url = `ws://127.0.0.1:${settings.wsPort || 17392}/extension${tokenQuery}`;

  try {
    ws = new WebSocket(url);
  } catch (err) {
    connectionState = 'disconnected';
    lastConnectionError = err.message;
    scheduleReconnect();
    return;
  }

  ws.addEventListener('open', () => {
    reconnectAttempt = 0;
    connectionState = 'connected';
    lastConnectionError = '';
    updateActionBadge();
    broadcastState();
    sendHello();
  });

  ws.addEventListener('message', (ev) => {
    try {
      const msg = JSON.parse(String(ev.data));
      handleBridgeMessage(msg);
    } catch (err) {
      console.error('[antigravity-chrome] Bad WS message:', err);
    }
  });

  ws.addEventListener('close', () => {
    ws = null;
    connectionState = 'disconnected';
    updateActionBadge();
    broadcastState();
    scheduleReconnect();
  });

  ws.addEventListener('error', () => {
    lastConnectionError = `Waiting for Antigravity MCP bridge on ws://127.0.0.1:${settings.wsPort || 17392}`;
  });
}

function connectNativeHost() {
  if (nativePort) return;
  connectionState = 'connecting';
  updateActionBadge();
  broadcastState();

  try {
    nativePort = chrome.runtime.connectNative(NATIVE_HOST_NAME);
  } catch (err) {
    connectionState = 'disconnected';
    lastConnectionError = `Native host error: ${err.message}`;
    broadcastState();
    return;
  }

  connectionState = 'connected';
  lastConnectionError = '';
  reconnectAttempt = 0;
  updateActionBadge();
  broadcastState();

  sendHello();

  nativePort.onMessage.addListener((msg) => handleBridgeMessage(msg));
  nativePort.onDisconnect.addListener(() => {
    const errMsg = chrome.runtime.lastError?.message || 'Native host disconnected';
    nativePort = null;
    connectionState = 'disconnected';
    lastConnectionError = errMsg;
    updateActionBadge();
    broadcastState();
    scheduleReconnect();
  });
}

async function handleBridgeMessage(msg) {
  if (!msg || typeof msg !== 'object') return;
  if (msg.type === 'welcome' || msg.type === 'pong') return;

  if (msg.type === 'tool_call' && msg.id && msg.tool) {
    agentStopped = false;
    const act = addActivity({
      tool: msg.tool,
      argsSummary: summarizeArgs(msg.tool, msg.args),
      status: 'running',
    });

    try {
      const result = await executeTool(msg.tool, msg.args || {}, act.id);
      updateActivity(act.id, {
        status: 'done',
        durationMs: Date.now() - act.timestamp,
        thumbnail: result?.imageBase64
          ? `data:${result.mimeType || 'image/png'};base64,${result.imageBase64}`
          : undefined,
      });
      sendToBridge({ type: 'tool_result', id: msg.id, result });
    } catch (err) {
      updateActivity(act.id, {
        status: 'error',
        error: err.message,
        durationMs: Date.now() - act.timestamp,
      });
      sendToBridge({
        type: 'tool_result',
        id: msg.id,
        error: err.message || String(err),
      });
    }
  }
}

function summarizeArgs(tool, args = {}) {
  if (tool === 'navigate') return args.url || '';
  if (tool === 'find') return `"${args.query || ''}"`;
  if (tool === 'form_input') return `${args.ref} = "${String(args.value ?? '').slice(0, 40)}"`;
  if (tool === 'fill_form') return `${(args.fields || []).length} fields`;
  if (tool === 'handle_dialog') return `${args.action || 'accept'} dialog`;
  if (tool === 'browser_batch') return `${(args.actions || []).length} steps`;
  if (tool === 'wait_for') return args.text ? `"${args.text}"` : args.selector || args.urlContains || '';
  if (tool === 'turn_answer_start') return 'Finished turn';
  if (tool === 'computer') {
    if (args.action === 'type') return `type "${String(args.text || '').slice(0, 30)}"`;
    if (args.action === 'key') return `key ${args.text || ''}`;
    if (args.ref) return `${args.action} (${args.ref})`;
    if (args.coordinate) return `${args.action} [${args.coordinate.join(', ')}]`;
    return args.action || '';
  }
  if (tool === 'javascript_tool') return String(args.text || '').slice(0, 50);
  if (tool === 'gif_creator') return args.action || '';
  if (tool === 'update_plan') return `${(args.approach || []).length} steps`;
  if (tool === 'tabs_close_mcp') {
    if (args.closeManagedGroup) return 'managed group';
    if (Array.isArray(args.tabIds)) return `${args.tabIds.length} tabs`;
    if (args.tabId) return `tab #${args.tabId}`;
  }
  return args.tabId ? `tab ${args.tabId}` : '';
}

// Track newly opened child tabs so the agent is informed immediately
const recentChildTabs = [];

// -----------------------------------------------------------------------------
// Tab Group Manager (auto-reuses existing "Antigravity" group, adopts active & child tabs)
// -----------------------------------------------------------------------------
async function validateManagedGroup(preferredWindowId = null) {
  if (managedGroupId !== null) {
    try {
      const grp = await chrome.tabGroups.get(managedGroupId);
      if (!preferredWindowId || grp.windowId === preferredWindowId) {
        return managedGroupId;
      }
    } catch {
      managedGroupId = null;
      await chrome.storage.local.remove('ag_group_id');
    }
  }

  // Re-attach to an existing "Antigravity" tab group instead of creating duplicate groups
  try {
    const query = preferredWindowId
      ? { title: 'Antigravity', windowId: preferredWindowId }
      : { title: 'Antigravity' };
    const existing = await chrome.tabGroups.query(query);
    if (existing && existing.length > 0) {
      managedGroupId = existing[0].id;
      await chrome.storage.local.set({ ag_group_id: managedGroupId });
      return managedGroupId;
    }
  } catch {
    // ignore
  }
  return null;
}

async function getManagedTabs() {
  const validId = await validateManagedGroup();
  if (validId === null) return [];
  try {
    const tabs = await chrome.tabs.query({ groupId: validId });
    return tabs.map((t) => ({
      tabId: t.id,
      title: t.title || '(Untitled)',
      url: t.url || '',
      active: t.active,
      windowId: t.windowId,
    }));
  } catch {
    return [];
  }
}

async function getNormalWindowId() {
  try {
    const win = await chrome.windows.getLastFocused({ windowTypes: ['normal'] });
    if (win && win.id) return win.id;
  } catch {
    // fallback
  }
  const all = await chrome.windows.getAll({ windowTypes: ['normal'] });
  return all[0]?.id;
}

async function createTabInExistingWindow(url = 'about:blank') {
  const windowId = await getNormalWindowId();
  return chrome.tabs.create(
    windowId ? { windowId, url, active: true } : { url, active: true }
  );
}

async function addTabToManagedGroup(tabId) {
  let tab;
  try {
    tab = await chrome.tabs.get(tabId);
  } catch {
    return null;
  }
  // Pinned tabs cannot be grouped in Chrome
  if (tab.pinned) return managedGroupId;

  const validId = await validateManagedGroup(tab.windowId);
  let groupId;
  if (validId !== null) {
    if (tab.groupId === validId) return validId;
    groupId = await chrome.tabs.group({ groupId: validId, tabIds: [tabId] });
  } else {
    groupId = await chrome.tabs.group({
      createProperties: { windowId: tab.windowId },
      tabIds: [tabId],
    });
    await chrome.tabGroups.update(groupId, {
      title: 'Antigravity',
      color: settings.theme === 'graphite' ? 'grey' : settings.tabGroupColor || 'blue',
      collapsed: false,
    });
  }
  managedGroupId = groupId;
  await chrome.storage.local.set({ ag_group_id: groupId });
  broadcastState();
  return groupId;
}

async function ensureTabGroupedIfEnabled(tab) {
  if (settings.autoGroupTabs === false || !tab || tab.pinned) return;
  try {
    await addTabToManagedGroup(tab.id);
  } catch {
    // Ignore on non-normal windows (popups, devtools)
  }
}

async function closeManagedGroup() {
  const tabs = await getManagedTabs();
  if (tabs.length > 0) {
    await chrome.tabs.remove(tabs.map((t) => t.tabId));
  }
  managedGroupId = null;
  await chrome.storage.local.remove('ag_group_id');
  broadcastState();
}

async function resolveTargetTab(tabId) {
  if (typeof tabId === 'number') {
    return chrome.tabs.get(tabId);
  }
  const managed = await getManagedTabs();
  if (managed.length > 0) {
    const activeManaged = managed.find((t) => t.active) || managed[0];
    return chrome.tabs.get(activeManaged.tabId);
  }
  const [activeTab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (!activeTab) {
    throw new Error('No active browser tab found. Call tabs_context_mcp({ createIfEmpty: true }) first.');
  }
  return activeTab;
}

// -----------------------------------------------------------------------------
// Content Script Messaging (Direct-first: 1 IPC roundtrip instead of 2)
// -----------------------------------------------------------------------------
async function sendToContent(tabId, message) {
  try {
    return await chrome.tabs.sendMessage(tabId, message);
  } catch (err) {
    const msg = err?.message || '';
    if (msg.includes('Receiving end does not exist') || msg.includes('Could not establish connection')) {
      await chrome.scripting.executeScript({
        target: { tabId },
        files: ['content.js'],
      });
      return chrome.tabs.sendMessage(tabId, message);
    }
    throw err;
  }
}

function humanizeToolAction(toolName, args = {}) {
  if (toolName === 'navigate') return `Navigating to ${extractDomain(args.url) || args.url || 'page'}`;
  if (toolName === 'read_page') return 'Reading page structure…';
  if (toolName === 'find') return `Searching for "${args.query || ''}"`;
  if (toolName === 'get_page_text') return 'Reading page text…';
  if (toolName === 'form_input') return `Filling input (${args.ref})`;
  if (toolName === 'fill_form') return `Filling ${(args.fields || []).length} form fields…`;
  if (toolName === 'handle_dialog') return `${args.action === 'dismiss' ? 'Dismissing' : 'Accepting'} dialog…`;
  if (toolName === 'wait_for') return `Waiting for ${args.text || args.selector || args.urlContains || 'page'}…`;
  if (toolName === 'upload_image') return `Uploading ${args.filename || 'file'}…`;
  if (toolName === 'javascript_tool') return 'Running page script…';
  if (toolName === 'read_console_messages') return 'Inspecting console logs…';
  if (toolName === 'read_network_requests') return 'Inspecting network requests…';
  if (toolName === 'resize_window') return `Resizing to ${args.width}×${args.height}`;
  if (toolName === 'computer') {
    const a = args.action;
    if (a === 'screenshot') return 'Capturing viewport…';
    if (a === 'zoom') return 'Inspecting zoomed region…';
    if (a === 'left_click') return args.ref ? `Clicking ${args.ref}` : 'Clicking…';
    if (a === 'double_click') return 'Double-clicking…';
    if (a === 'right_click') return 'Right-clicking…';
    if (a === 'hover') return 'Hovering…';
    if (a === 'left_click_drag') return 'Dragging…';
    if (a === 'type') return `Typing "${String(args.text || '').slice(0, 24)}"`;
    if (a === 'key') return `Pressing ${args.text || 'key'}`;
    if (a === 'scroll' || a === 'scroll_to') return `Scrolling ${args.scroll_direction || 'to element'}…`;
    if (a === 'wait') return `Waiting ${args.duration || 1}s…`;
  }
  return `Running ${toolName}…`;
}

async function setTabWorking(tabId, { busy = true, title = 'Antigravity is working', subtitle = '' } = {}) {
  if (workingSession.idleTimer) {
    clearTimeout(workingSession.idleTimer);
    workingSession.idleTimer = null;
  }

  // If switching active working tab, clear overlay on previous tab
  if (workingSession.tabId && workingSession.tabId !== tabId) {
    chrome.tabs.sendMessage(workingSession.tabId, { type: 'OVERLAY_HIDE' }).catch(() => {});
  }

  workingSession.active = true;
  workingSession.busy = busy;
  workingSession.tabId = tabId;
  workingSession.title = title;
  workingSession.subtitle = subtitle;
  broadcastState();

  try {
    await sendToContent(tabId, {
      type: 'SET_WORKING_STATE',
      active: true,
      busy,
      paused: agentPaused,
      title,
      subtitle,
      theme: settings.theme,
      showCursor: true,
      cursor: workingSession.cursor,
    });
  } catch {
    // Ignore on restricted pages
  }
}

function markTabThinking(tabId) {
  if (!workingSession.active || workingSession.tabId !== tabId) return;
  workingSession.busy = false;
  workingSession.subtitle = 'Thinking next step…';
  broadcastState();

  chrome.tabs
    .sendMessage(tabId, {
      type: 'SET_WORKING_STATE',
      active: true,
      busy: false,
      paused: agentPaused,
      title: 'Antigravity is working',
      subtitle: 'Thinking next step…',
      theme: settings.theme,
      showCursor: true,
      cursor: workingSession.cursor,
    })
    .catch(() => {});

  // Keep the working highlight steady while the model thinks between iterations.
  // Normal turns end instantaneously via `turn_answer_start`; 45s is only a crash/orphan fallback.
  if (workingSession.idleTimer) clearTimeout(workingSession.idleTimer);
  workingSession.idleTimer = setTimeout(() => {
    clearWorkingSession();
  }, 45000);
}

async function detachDebuggerSafe(tabId) {
  if (!tabId || !attachedDebuggerTabs.has(tabId)) return;
  attachedDebuggerTabs.delete(tabId);
  try {
    await chrome.debugger.detach({ tabId });
  } catch {
    // Already detached or tab closed
  }
}

async function clearWorkingSession() {
  if (workingSession.idleTimer) {
    clearTimeout(workingSession.idleTimer);
    workingSession.idleTimer = null;
  }
  const prevTab = workingSession.tabId;
  workingSession.active = false;
  workingSession.busy = false;
  workingSession.tabId = null;
  workingSession.subtitle = '';
  broadcastState();

  if (prevTab) {
    chrome.tabs.sendMessage(prevTab, { type: 'OVERLAY_HIDE' }).catch(() => {});
  }

  // Release Chrome Debugger automatically when finished so nothing keeps reading/hooking in the background
  for (const tid of Array.from(attachedDebuggerTabs)) {
    await detachDebuggerSafe(tid);
  }
}

// -----------------------------------------------------------------------------
// CDP (chrome.debugger) Engine — Console, Network & Trusted Input
// -----------------------------------------------------------------------------
chrome.debugger.onEvent.addListener((source, method, params) => {
  const tabId = source.tabId;
  if (!tabId) return;

  if (method === 'Runtime.consoleAPICalled') {
    const list = consoleLogsByTab.get(tabId) || [];
    const text = (params.args || [])
      .map((a) => (a.value !== undefined ? String(a.value) : a.description || a.type))
      .join(' ');
    list.push({
      level: params.type || 'log',
      text,
      timestamp: Date.now(),
    });
    if (list.length > 500) list.shift();
    consoleLogsByTab.set(tabId, list);
  }

  if (method === 'Runtime.exceptionThrown') {
    const list = consoleLogsByTab.get(tabId) || [];
    const ex = params.exceptionDetails || {};
    list.push({
      level: 'error',
      text: ex.exception?.description || ex.text || 'Uncaught exception',
      url: ex.url,
      lineNumber: ex.lineNumber,
      timestamp: Date.now(),
    });
    if (list.length > 500) list.shift();
    consoleLogsByTab.set(tabId, list);
  }

  if (method === 'Network.requestWillBeSent') {
    const map = networkLogsByTab.get(tabId) || new Map();
    map.set(params.requestId, {
      requestId: params.requestId,
      method: params.request?.method || 'GET',
      url: params.request?.url || '',
      type: params.type || 'Other',
      startTime: Date.now(),
      status: null,
      statusText: '',
      failed: false,
    });
    if (map.size > 400) {
      const firstKey = map.keys().next().value;
      map.delete(firstKey);
    }
    networkLogsByTab.set(tabId, map);
  }

  if (method === 'Network.responseReceived') {
    const map = networkLogsByTab.get(tabId);
    const entry = map?.get(params.requestId);
    if (entry) {
      entry.status = params.response?.status;
      entry.statusText = params.response?.statusText || '';
      entry.mimeType = params.response?.mimeType || '';
      entry.durationMs = Date.now() - entry.startTime;
    }
  }

  if (method === 'Network.loadingFailed') {
    const map = networkLogsByTab.get(tabId);
    const entry = map?.get(params.requestId);
    if (entry) {
      entry.failed = true;
      entry.errorText = params.errorText || 'Failed';
      entry.durationMs = Date.now() - entry.startTime;
    }
  }

  if (method === 'Page.javascriptDialogOpening') {
    openDialogsByTab.set(tabId, {
      type: params.type || 'alert',
      message: params.message || '',
      defaultPrompt: params.defaultPrompt || '',
      url: params.url || '',
    });
  }

  if (method === 'Page.javascriptDialogClosed') {
    openDialogsByTab.delete(tabId);
  }
});

chrome.debugger.onDetach.addListener((source) => {
  if (source.tabId) attachedDebuggerTabs.delete(source.tabId);
});

chrome.tabs.onRemoved.addListener((tabId) => {
  attachedDebuggerTabs.delete(tabId);
  consoleLogsByTab.delete(tabId);
  networkLogsByTab.delete(tabId);
  openDialogsByTab.delete(tabId);
  broadcastState();
});

async function ensureDebugger(tabId) {
  if (!settings.useDebuggerCdp) return false;
  if (attachedDebuggerTabs.has(tabId)) return true;

  try {
    await chrome.debugger.attach({ tabId }, '1.3');
    attachedDebuggerTabs.add(tabId);
    await Promise.all([
      chrome.debugger.sendCommand({ tabId }, 'Page.enable').catch(() => {}),
      chrome.debugger.sendCommand({ tabId }, 'Runtime.enable').catch(() => {}),
      chrome.debugger.sendCommand({ tabId }, 'Network.enable').catch(() => {}),
    ]);
    return true;
  } catch {
    return false;
  }
}

function parseModifierMask(modifiersStr = '') {
  let mask = 0;
  const parts = String(modifiersStr || '')
    .toLowerCase()
    .split(/[+,\s]+/)
    .filter(Boolean);
  if (parts.includes('alt')) mask |= 1;
  if (parts.includes('ctrl') || parts.includes('control')) mask |= 2;
  if (parts.includes('meta') || parts.includes('cmd') || parts.includes('command')) mask |= 4;
  if (parts.includes('shift')) mask |= 8;
  return mask;
}

const KEY_CODE_MAP = {
  Enter: { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 },
  Tab: { key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 },
  Escape: { key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 },
  Backspace: { key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 },
  Delete: { key: 'Delete', code: 'Delete', windowsVirtualKeyCode: 46 },
  ArrowUp: { key: 'ArrowUp', code: 'ArrowUp', windowsVirtualKeyCode: 38 },
  ArrowDown: { key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40 },
  ArrowLeft: { key: 'ArrowLeft', code: 'ArrowLeft', windowsVirtualKeyCode: 37 },
  ArrowRight: { key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 },
  Home: { key: 'Home', code: 'Home', windowsVirtualKeyCode: 36 },
  End: { key: 'End', code: 'End', windowsVirtualKeyCode: 35 },
  PageUp: { key: 'PageUp', code: 'PageUp', windowsVirtualKeyCode: 33 },
  PageDown: { key: 'PageDown', code: 'PageDown', windowsVirtualKeyCode: 34 },
  Space: { key: ' ', code: 'Space', windowsVirtualKeyCode: 32 },
  ' ': { key: ' ', code: 'Space', windowsVirtualKeyCode: 32 },
};

async function dispatchCdpKey(tabId, keyExpr) {
  const parts = String(keyExpr || 'Enter').split('+').map((p) => p.trim());
  const mainKey = parts.pop() || 'Enter';
  const modifiers = parseModifierMask(parts.join('+'));
  const mapped = KEY_CODE_MAP[mainKey] || {
    key: mainKey,
    code: mainKey.length === 1 ? `Key${mainKey.toUpperCase()}` : mainKey,
    windowsVirtualKeyCode: mainKey.length === 1 ? mainKey.toUpperCase().charCodeAt(0) : 0,
  };

  await chrome.debugger.sendCommand({ tabId }, 'Input.dispatchKeyEvent', {
    type: 'rawKeyDown',
    modifiers,
    key: mapped.key,
    code: mapped.code,
    windowsVirtualKeyCode: mapped.windowsVirtualKeyCode,
    text: mainKey.length === 1 && modifiers === 0 ? mainKey : undefined,
  });

  if (mainKey === 'Enter') {
    await chrome.debugger.sendCommand({ tabId }, 'Input.dispatchKeyEvent', {
      type: 'char',
      modifiers,
      text: '\r',
    });
  }

  await chrome.debugger.sendCommand({ tabId }, 'Input.dispatchKeyEvent', {
    type: 'keyUp',
    modifiers,
    key: mapped.key,
    code: mapped.code,
    windowsVirtualKeyCode: mapped.windowsVirtualKeyCode,
  });
}

// -----------------------------------------------------------------------------
// Permission Prompt & Pause/Stop Gate
// -----------------------------------------------------------------------------
async function waitIfPaused() {
  while (agentPaused && !agentStopped) {
    await new Promise((r) => setTimeout(r, 250));
  }
  if (agentStopped) {
    throw new Error('Action cancelled: User clicked Stop in Antigravity in Chrome.');
  }
}

async function requestUserApproval({ toolName, args, domain, reason, risk }) {
  const id = crypto.randomUUID();
  const request = {
    id,
    toolName,
    argsSummary: summarizeArgs(toolName, args),
    domain,
    reason,
    risk,
    timestamp: Date.now(),
  };

  return new Promise((resolve, reject) => {
    pendingApprovals.set(id, {
      request,
      resolve: (decision) => {
        pendingApprovals.delete(id);
        updateActionBadge();
        broadcastState();
        resolve(decision);
      },
      reject: (err) => {
        pendingApprovals.delete(id);
        updateActionBadge();
        broadcastState();
        reject(err);
      },
    });
    updateActionBadge();
    broadcastState();
  });
}

// -----------------------------------------------------------------------------
// Screenshot, Zoom & GIF Frame Helpers
// -----------------------------------------------------------------------------
async function captureTabDataUrl(tab, { format = 'jpeg', quality = 82 } = {}) {
  if (!tab.active) {
    await chrome.tabs.update(tab.id, { active: true });
    await new Promise((r) => setTimeout(r, 35));
  }
  const opts = format === 'png' ? { format: 'png' } : { format: 'jpeg', quality };
  return chrome.tabs.captureVisibleTab(tab.windowId, opts);
}

async function cropImageRegion(dataUrl, region, dpr = 1) {
  const [x0, y0, x1, y1] = region;
  const resp = await fetch(dataUrl);
  const blob = await resp.blob();
  const bitmap = await createImageBitmap(blob);

  const sx = Math.max(0, Math.round(x0 * dpr));
  const sy = Math.max(0, Math.round(y0 * dpr));
  const sw = Math.max(1, Math.min(bitmap.width - sx, Math.round((x1 - x0) * dpr)));
  const sh = Math.max(1, Math.min(bitmap.height - sy, Math.round((y1 - y0) * dpr)));

  const canvas = new OffscreenCanvas(sw, sh);
  const ctx = canvas.getContext('2d');
  ctx.drawImage(bitmap, sx, sy, sw, sh, 0, 0, sw, sh);
  bitmap.close();

  const outBlob = await canvas.convertToBlob({ type: 'image/png' });
  const buf = new Uint8Array(await outBlob.arrayBuffer());
  let binary = '';
  for (let i = 0; i < buf.length; i++) binary += String.fromCharCode(buf[i]);
  return { base64: btoa(binary), width: sw, height: sh };
}

async function recordGifFrameIfActive(tab, actionLabel, clickPoint = null) {
  if (!gifState.recording) return;
  if (gifState.frames.length >= 60) return; // safety cap
  try {
    const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
    gifState.frames.push({
      dataUrl,
      timestamp: Date.now(),
      actionLabel,
      clickPoint,
    });
    broadcastState();
  } catch {
    // ignore transient capture errors during navigation
  }
}

async function exportRecordedGif({ filename = 'antigravity-recording.gif', download = true } = {}) {
  if (gifState.frames.length === 0) {
    throw new Error('No frames recorded yet. Start recording with gif_creator("start_recording") and perform actions first.');
  }

  const targetW = 720;
  const firstBlob = await (await fetch(gifState.frames[0].dataUrl)).blob();
  const firstBmp = await createImageBitmap(firstBlob);
  const scale = Math.min(1, targetW / firstBmp.width);
  const width = Math.max(16, Math.round(firstBmp.width * scale));
  const height = Math.max(16, Math.round(firstBmp.height * scale));
  firstBmp.close();

  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const fps = Math.max(1, Math.min(10, gifState.options.fps || 2));
  const delayMs = Math.round(1000 / fps);

  const rgbaFrames = [];
  for (let i = 0; i < gifState.frames.length; i++) {
    const f = gifState.frames[i];
    const blob = await (await fetch(f.dataUrl)).blob();
    const bmp = await createImageBitmap(blob);
    ctx.clearRect(0, 0, width, height);
    ctx.drawImage(bmp, 0, 0, width, height);
    bmp.close();

    // Draw click indicator ring
    if (gifState.options.showClickIndicators && f.clickPoint) {
      const cx = Math.round(f.clickPoint[0] * scale);
      const cy = Math.round(f.clickPoint[1] * scale);
      ctx.beginPath();
      ctx.arc(cx, cy, 14, 0, Math.PI * 2);
      ctx.strokeStyle = '#22d3ee';
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.fillStyle = 'rgba(99, 102, 241, 0.3)';
      ctx.fill();
    }

    // Draw action label bar
    if (gifState.options.showActionLabels && f.actionLabel) {
      const label = `Step ${i + 1}: ${f.actionLabel}`.slice(0, 72);
      ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
      ctx.fillRect(0, height - 28, width, 28);
      ctx.fillStyle = '#f8fafc';
      ctx.font = 'bold 13px sans-serif';
      ctx.fillText(label, 10, height - 9);
    }

    const imgData = ctx.getImageData(0, 0, width, height);
    rgbaFrames.push({ rgba: imgData.data, delayMs });
  }

  const gifBytes = encodeAnimatedGif(rgbaFrames, width, height);
  let binary = '';
  for (let i = 0; i < gifBytes.length; i++) binary += String.fromCharCode(gifBytes[i]);
  const gifBase64 = btoa(binary);

  let downloadId = null;
  if (download) {
    const safeName = filename.endsWith('.gif') ? filename : `${filename}.gif`;
    downloadId = await chrome.downloads.download({
      url: `data:image/gif;base64,${gifBase64}`,
      filename: safeName,
      saveAs: false,
    });
  }

  return {
    ok: true,
    filename,
    frameCount: rgbaFrames.length,
    width,
    height,
    bytes: gifBytes.length,
    downloadId,
    gifBase64,
  };
}

// -----------------------------------------------------------------------------
// Master 18-Tool Execution Engine
// -----------------------------------------------------------------------------
async function executeTool(toolName, args = {}, activityId = null) {
  await waitIfPaused();

  // Tab-agnostic tools first
  if (toolName === 'turn_answer_start') {
    await clearWorkingSession();
    return { ok: true, released: true };
  }

  if (toolName === 'browser_batch') {
    const actions = args.actions;
    if (!Array.isArray(actions) || actions.length === 0) {
      throw new Error('browser_batch requires a non-empty actions array.');
    }
    if (actions.length > 25) {
      throw new Error('browser_batch supports at most 25 actions per call.');
    }

    const defaultTabId = typeof args.tabId === 'number' ? args.tabId : undefined;
    const steps = [];
    let currentTabId = defaultTabId;

    for (let i = 0; i < actions.length; i++) {
      await waitIfPaused();
      const item = actions[i];
      if (!item || typeof item.name !== 'string') {
        steps.push({ index: i, name: 'unknown', ok: false, error: 'Each batch action requires { name, input }.' });
        return {
          ok: false,
          completed: i,
          total: actions.length,
          stoppedOnError: { index: i, error: 'Invalid action format' },
          steps,
        };
      }
      if (item.name === 'browser_batch') {
        steps.push({ index: i, name: 'browser_batch', ok: false, error: 'Nested browser_batch calls are not allowed.' });
        return {
          ok: false,
          completed: i,
          total: actions.length,
          stoppedOnError: { index: i, error: 'Nested browser_batch calls are not allowed.' },
          steps,
        };
      }

      const stepInput = { ...(item.input || {}) };
      if (stepInput.tabId === undefined && currentTabId !== undefined) {
        stepInput.tabId = currentTabId;
      }

      try {
        const res = await executeTool(item.name, stepInput, null);
        if (res && typeof res.tabId === 'number') {
          currentTabId = res.tabId;
        }
        steps.push({ index: i, name: item.name, ok: true, result: res });
      } catch (stepErr) {
        const errMsg = stepErr?.message || String(stepErr);
        steps.push({ index: i, name: item.name, ok: false, error: errMsg });
        return {
          ok: false,
          completed: i,
          total: actions.length,
          stoppedOnError: { index: i, name: item.name, error: errMsg },
          steps,
        };
      }
    }

    return {
      ok: true,
      completed: actions.length,
      total: actions.length,
      steps,
    };
  }

  if (toolName === 'update_plan') {
    currentPlan = {
      domains: args.domains || [],
      approach: args.approach || [],
      updatedAt: Date.now(),
    };
    broadcastState();
    return { ok: true, planDisplayed: true, steps: currentPlan.approach.length };
  }

  if (toolName === 'shortcuts_list') {
    return {
      shortcuts: savedShortcuts.map((s) => ({
        id: s.id,
        name: s.name,
        description: s.description,
        stepCount: s.steps?.length || 0,
        schedule: s.schedule || null,
        createdAt: s.createdAt,
      })),
    };
  }

  if (toolName === 'shortcuts_execute') {
    const needle = String(args.shortcutId || '').toLowerCase().replace(/^\//, '');
    const found = savedShortcuts.find(
      (s) => s.id === args.shortcutId || s.name.toLowerCase().replace(/^\//, '') === needle
    );
    if (!found) {
      throw new Error(`Shortcut "${args.shortcutId}" not found. Call shortcuts_list to see available shortcuts.`);
    }
    return {
      ok: true,
      shortcut: found,
      instruction: `Execute this user-recorded workflow "${found.name}" step by step, adapting selectors if the page layout changed.`,
    };
  }

  if (toolName === 'tabs_context_mcp') {
    let managedTabs = await getManagedTabs();
    if (managedTabs.length === 0 && args.createIfEmpty) {
      const created = await createTabInExistingWindow('about:blank');
      await addTabToManagedGroup(created.id);
      managedTabs = await getManagedTabs();
    }
    const includeAll = args.includeAllTabs !== false;
    const allTabs = includeAll ? await getAllOpenTabs() : [];
    const [activeWindowTab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });

    return {
      groupId: managedGroupId,
      totalOpenTabs: allTabs.length,
      activeTab: activeWindowTab
        ? {
            tabId: activeWindowTab.id,
            windowId: activeWindowTab.windowId,
            title: activeWindowTab.title,
            url: activeWindowTab.url,
            inManagedGroup:
              managedGroupId !== null && activeWindowTab.groupId === managedGroupId,
          }
        : null,
      managedTabs,
      allTabs: allTabs.map(({ favIconUrl: _icon, ...rest }) => rest),
      permissionMode: settings.permissionMode,
    };
  }

  if (toolName === 'tabs_create_mcp') {
    const perm = evaluatePermission({
      toolName: 'navigate',
      args: { url: args.url || 'about:blank' },
      targetUrl: args.url || '',
      settings,
    });
    if (perm.decision === 'block') throw new Error(perm.reason);

    const tab = await createTabInExistingWindow(args.url || 'about:blank');
    await addTabToManagedGroup(tab.id);
    if (args.url && args.url !== 'about:blank') {
      await waitForTabLoad(tab.id, 12000);
    }
    const updated = await chrome.tabs.get(tab.id);
    return {
      ok: true,
      tabId: updated.id,
      url: updated.url,
      title: updated.title,
      groupId: managedGroupId,
    };
  }

  if (toolName === 'tabs_close_mcp') {
    const perm = evaluatePermission({
      toolName: 'tabs_close_mcp',
      args,
      targetUrl: '',
      settings,
    });
    if (perm.decision === 'block') throw new Error(perm.reason);
    if (perm.decision === 'prompt') {
      if (activityId) updateActivity(activityId, { status: 'awaiting_approval' });
      const choice = await requestUserApproval({
        toolName: 'tabs_close_mcp',
        args,
        domain: '',
        reason: perm.reason,
        risk: perm.risk,
      });
      if (choice === 'deny') {
        throw new Error('User denied closing browser tab(s).');
      }
      if (activityId) updateActivity(activityId, { status: 'running' });
    }

    if (args.closeManagedGroup) {
      const managed = await getManagedTabs();
      const ids = managed.map((t) => t.tabId);
      for (const tid of ids) await detachDebuggerSafe(tid);
      await closeManagedGroup();
      const remaining = await getAllOpenTabs();
      return { ok: true, closedTabIds: ids, closedCount: ids.length, remainingTabs: remaining.length };
    }

    const requested = [];
    if (typeof args.tabId === 'number') requested.push(args.tabId);
    if (Array.isArray(args.tabIds)) {
      for (const id of args.tabIds) {
        if (typeof id === 'number' && !requested.includes(id)) requested.push(id);
      }
    }
    if (requested.length === 0) {
      throw new Error('tabs_close_mcp requires tabId, tabIds, or closeManagedGroup: true.');
    }

    const closedTabIds = [];
    const failedTabIds = [];
    for (const tid of requested) {
      try {
        await detachDebuggerSafe(tid);
        await chrome.tabs.remove(tid);
        closedTabIds.push(tid);
      } catch {
        failedTabIds.push(tid);
      }
    }
    broadcastState();
    const remaining = await getAllOpenTabs();
    return {
      ok: closedTabIds.length > 0,
      closedTabIds,
      failedTabIds: failedTabIds.length ? failedTabIds : undefined,
      closedCount: closedTabIds.length,
      remainingTabs: remaining.length,
    };
  }

  if (toolName === 'switch_tab') {
    const tab = await chrome.tabs.update(args.tabId, { active: true });
    await chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});
    return { ok: true, tabId: tab.id, url: tab.url, title: tab.title };
  }

  // Resolve target tab for all page-level tools
  const tab = await resolveTargetTab(args.tabId);
  const initialUrl = tab.url || '';

  // Safety & Permission Gate
  const perm = evaluatePermission({
    toolName,
    args,
    targetUrl: initialUrl,
    settings,
  });

  if (perm.decision === 'block') {
    throw new Error(perm.reason);
  }

  if (perm.decision === 'prompt') {
    if (activityId) updateActivity(activityId, { status: 'awaiting_approval' });
    const choice = await requestUserApproval({
      toolName,
      args,
      domain: perm.domain,
      reason: perm.reason,
      risk: perm.risk,
    });
    if (choice === 'deny') {
      throw new Error(`User denied permission for ${toolName} on ${perm.domain || 'this page'}.`);
    }
    if (choice === 'allow_domain' && perm.domain) {
      const nextAllow = Array.from(new Set([...(settings.allowlist || []), perm.domain]));
      await saveSettings({ allowlist: nextAllow });
    }
    if (activityId) updateActivity(activityId, { status: 'running' });
  }

  await waitIfPaused();

  // Anti-Race Origin Re-Verification for mutating operations
  if (['computer', 'form_input', 'javascript_tool', 'upload_image'].includes(toolName)) {
    const liveTab = await chrome.tabs.get(tab.id);
    const raceCheck = verifyOriginUnchanged(initialUrl, liveTab.url);
    if (!raceCheck.ok) throw new Error(raceCheck.reason);
  }

  // Automatically add controlled tab into the "Antigravity" Chrome Tab Group
  await ensureTabGroupedIfEnabled(tab);

  // Show persistent glowing working indicator + AI cursor (non-blocking for speed!)
  const actionSubtitle = humanizeToolAction(toolName, args);
  setTabWorking(tab.id, {
    busy: true,
    title: 'Antigravity is working',
    subtitle: actionSubtitle,
  });

  try {
    const res = await dispatchPageTool(tab, toolName, args);
    if (recentChildTabs.length > 0 && res && typeof res === 'object') {
      res.newlyOpenedTabsInGroup = recentChildTabs.splice(0, recentChildTabs.length);
    }
    return res;
  } finally {
    if (!agentStopped) {
      markTabThinking(tab.id);
    }
  }
}

async function dispatchPageTool(tab, toolName, args) {
  switch (toolName) {
    case 'navigate': {
      const dest = String(args.url || '').trim();
      const prevUrl = tab.url || '';
      let isHashOnly = false;
      if (dest === 'back') {
        await chrome.tabs.goBack(tab.id);
      } else if (dest === 'forward') {
        await chrome.tabs.goForward(tab.id);
      } else if (dest === 'reload') {
        await chrome.tabs.reload(tab.id);
      } else {
        const normalized = /^[a-zA-Z]+:\/\//.test(dest) ? dest : `https://${dest}`;
        try {
          const a = new URL(prevUrl);
          const b = new URL(normalized);
          isHashOnly = a.origin === b.origin && a.pathname === b.pathname && a.search === b.search && a.hash !== b.hash;
        } catch {}
        await chrome.tabs.update(tab.id, { url: normalized });
      }
      if (!isHashOnly) {
        await waitForTabLoad(tab.id, 12000);
      }
      const loaded = await chrome.tabs.get(tab.id);
      setTabWorking(loaded.id, {
        busy: true,
        title: 'Antigravity is working',
        subtitle: `Loaded ${extractDomain(loaded.url) || dest}`,
      });
      await recordGifFrameIfActive(loaded, `Navigate to ${extractDomain(loaded.url) || dest}`);
      return { ok: true, tabId: loaded.id, url: loaded.url, title: loaded.title };
    }

    case 'read_page': {
      sendToContent(tab.id, { type: 'OVERLAY_SCAN', theme: settings.theme }).catch(() => {});
      const res = await sendToContent(tab.id, { type: 'READ_PAGE', args });
      if (res?.error) throw new Error(res.error);
      return { tabId: tab.id, ...res };
    }

    case 'find': {
      sendToContent(tab.id, { type: 'OVERLAY_SCAN', theme: settings.theme }).catch(() => {});
      const res = await sendToContent(tab.id, { type: 'FIND_ELEMENTS', args });
      if (res?.error) throw new Error(res.error);
      return { tabId: tab.id, ...res };
    }

    case 'form_input': {
      const res = await sendToContent(tab.id, { type: 'FORM_INPUT', args, theme: settings.theme });
      if (res?.error) throw new Error(res.error);
      await recordGifFrameIfActive(tab, `Fill ${args.ref}`);
      return { tabId: tab.id, ...res };
    }

    case 'fill_form': {
      const res = await sendToContent(tab.id, { type: 'FILL_FORM', args, theme: settings.theme });
      if (res?.error) throw new Error(res.error);
      await recordGifFrameIfActive(tab, `Filled ${res.filledCount}/${res.totalFields} fields`);
      return { tabId: tab.id, ...res };
    }

    case 'handle_dialog': {
      const hasCdp = await ensureDebugger(tab.id);
      if (!hasCdp) {
        throw new Error(
          'Cannot handle native JS dialog without Chrome Debugger (CDP) enabled in Preferences.'
        );
      }
      const dialogInfo = openDialogsByTab.get(tab.id) || null;
      const accept = args.action !== 'dismiss';
      await chrome.debugger.sendCommand({ tabId: tab.id }, 'Page.handleJavaScriptDialog', {
        accept,
        promptText: typeof args.promptText === 'string' ? args.promptText : undefined,
      });
      openDialogsByTab.delete(tab.id);
      return {
        ok: true,
        tabId: tab.id,
        action: accept ? 'accept' : 'dismiss',
        dialog: dialogInfo,
      };
    }

    case 'get_page_text': {
      sendToContent(tab.id, { type: 'OVERLAY_SCAN', theme: settings.theme }).catch(() => {});
      const res = await sendToContent(tab.id, { type: 'GET_PAGE_TEXT', args });
      if (res?.error) throw new Error(res.error);
      return { tabId: tab.id, ...res };
    }

    case 'upload_image': {
      const res = await sendToContent(tab.id, { type: 'UPLOAD_FILE', args, theme: settings.theme });
      if (res?.error) throw new Error(res.error);
      await recordGifFrameIfActive(tab, `Upload ${args.filename || 'file'}`);
      return { tabId: tab.id, ...res };
    }

    case 'resize_window': {
      const win = await chrome.windows.update(tab.windowId, {
        width: Math.max(320, Math.round(args.width)),
        height: Math.max(320, Math.round(args.height)),
        state: 'normal',
      });
      return { ok: true, tabId: tab.id, width: win.width, height: win.height };
    }

    case 'javascript_tool': {
      const code = String(args.text || '');
      if (attachedDebuggerTabs.has(tab.id)) {
        const evalRes = await chrome.debugger.sendCommand({ tabId: tab.id }, 'Runtime.evaluate', {
          expression: `(async () => { ${code.includes('return') || code.includes(';') ? code : `return (${code});`} })()`,
          awaitPromise: true,
          returnByValue: true,
        });
        if (evalRes.exceptionDetails) {
          throw new Error(
            evalRes.exceptionDetails.exception?.description ||
              evalRes.exceptionDetails.text ||
              'JavaScript execution error'
          );
        }
        return { ok: true, tabId: tab.id, value: evalRes.result?.value };
      }

      // Default: run cleanly in MAIN world without attaching Chrome's debugger infobar
      const [{ result, error }] = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        world: 'MAIN',
        func: async (src) => {
          try {
            const fn = new Function(`return (async () => { ${src.includes('return') || src.includes(';') ? src : `return (${src});`} })();`);
            return { result: await fn() };
          } catch (e) {
            return { error: e.message || String(e) };
          }
        },
        args: [code],
      });
      if (error) throw new Error(error);
      return { ok: true, tabId: tab.id, value: result };
    }

    case 'read_console_messages': {
      await ensureDebugger(tab.id);
      let msgs = [...(consoleLogsByTab.get(tab.id) || [])];
      if (args.onlyErrors) {
        msgs = msgs.filter((m) => m.level === 'error' || m.level === 'assert');
      }
      if (args.pattern) {
        const rx = new RegExp(args.pattern, 'i');
        msgs = msgs.filter((m) => rx.test(m.text));
      }
      const limit = Math.min(500, args.limit || 100);
      const sliced = msgs.slice(-limit);
      if (args.clear) consoleLogsByTab.set(tab.id, []);
      return { tabId: tab.id, url: tab.url, count: sliced.length, messages: sliced };
    }

    case 'read_network_requests': {
      await ensureDebugger(tab.id);
      let list = Array.from((networkLogsByTab.get(tab.id) || new Map()).values());
      if (args.urlPattern) {
        const rx = new RegExp(args.urlPattern, 'i');
        list = list.filter((r) => rx.test(r.url));
      }
      const limit = Math.min(500, args.limit || 100);
      const sliced = list.slice(-limit);
      if (args.clear) networkLogsByTab.set(tab.id, new Map());
      return { tabId: tab.id, url: tab.url, count: sliced.length, requests: sliced };
    }

    case 'gif_creator': {
      if (args.action === 'start_recording') {
        gifState.recording = true;
        gifState.tabId = tab.id;
        gifState.frames = [];
        gifState.options = { ...gifState.options, ...(args.options || {}) };
        await recordGifFrameIfActive(tab, 'Start recording');
        broadcastState();
        return { ok: true, status: 'recording', frameCount: gifState.frames.length };
      }
      if (args.action === 'stop_recording') {
        await recordGifFrameIfActive(tab, 'Recording complete');
        gifState.recording = false;
        broadcastState();
        return { ok: true, status: 'stopped', frameCount: gifState.frames.length };
      }
      if (args.action === 'clear') {
        gifState.recording = false;
        gifState.frames = [];
        broadcastState();
        return { ok: true, status: 'cleared' };
      }
      if (args.action === 'export') {
        gifState.recording = false;
        const exported = await exportRecordedGif({
          filename: args.filename || 'antigravity-recording.gif',
          download: args.download !== false,
        });
        broadcastState();
        return exported;
      }
      throw new Error(`Unknown gif_creator action: ${args.action}`);
    }

    case 'wait_for': {
      const timeoutMs = Math.max(200, Math.min(30000, Number(args.timeoutMs || 10000)));
      if (!args.text && !args.selector && !args.urlContains) {
        throw new Error('wait_for requires at least one of: text, selector, or urlContains.');
      }
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        await waitIfPaused();
        try {
          const liveTab = await chrome.tabs.get(tab.id);
          if (args.urlContains && !args.text && !args.selector) {
            if ((liveTab.url || '').toLowerCase().includes(String(args.urlContains).toLowerCase())) {
              return { ok: true, matched: true, tabId: tab.id, url: liveTab.url, title: liveTab.title };
            }
          } else {
            const check = await sendToContent(tab.id, { type: 'CHECK_WAIT_CONDITION', args });
            if (check?.matched) {
              return { ok: true, matched: true, tabId: tab.id, url: check.url, title: check.title };
            }
          }
        } catch {
          // Page may be mid-navigation; retry cleanly
        }
        await new Promise((r) => setTimeout(r, 160));
      }
      throw new Error(
        `Timed out after ${timeoutMs}ms waiting for ${args.text ? `text "${args.text}"` : args.selector || args.urlContains}.`
      );
    }

    case 'computer':
      return executeComputerAction(tab, args);

    default:
      throw new Error(`Unsupported tool: ${toolName}`);
  }
}

async function executeComputerAction(tab, args) {
  const { action } = args;

  if (action === 'wait') {
    const secs = Math.max(0.1, Math.min(30, Number(args.duration || 1)));
    await new Promise((r) => setTimeout(r, secs * 1000));
    return { ok: true, waitedSeconds: secs };
  }

  if (action === 'screenshot') {
    const [dataUrl, metrics] = await Promise.all([
      captureTabDataUrl(tab, { format: 'jpeg', quality: 82 }),
      sendToContent(tab.id, { type: 'GET_VIEWPORT_METRICS' }).catch(() => ({})),
    ]);
    return {
      tabId: tab.id,
      url: tab.url,
      title: tab.title,
      viewport: metrics.width ? { width: metrics.width, height: metrics.height, dpr: metrics.dpr } : undefined,
      mimeType: 'image/jpeg',
      imageBase64: dataUrl.replace(/^data:image\/jpeg;base64,/, ''),
    };
  }

  if (action === 'zoom') {
    if (!Array.isArray(args.region) || args.region.length !== 4) {
      throw new Error('computer(action="zoom") requires region: [x0, y0, x1, y1].');
    }
    const [dataUrl, metrics] = await Promise.all([
      captureTabDataUrl(tab, { format: 'png' }),
      sendToContent(tab.id, { type: 'GET_VIEWPORT_METRICS' }).catch(() => ({ dpr: 1 })),
    ]);
    const cropped = await cropImageRegion(dataUrl, args.region, metrics.dpr || 1);
    return {
      tabId: tab.id,
      region: args.region,
      width: cropped.width,
      height: cropped.height,
      mimeType: 'image/png',
      imageBase64: cropped.base64,
    };
  }

  if (action === 'scroll_to') {
    if (!args.ref) throw new Error('computer(action="scroll_to") requires ref.');
    const res = await sendToContent(tab.id, {
      type: 'SCROLL_TO_REF',
      ref: args.ref,
      theme: settings.theme,
    });
    if (res?.error) throw new Error(res.error);
    if (Array.isArray(res.coordinate)) workingSession.cursor = res.coordinate;
    return { tabId: tab.id, ...res };
  }

  // Resolve coordinate from ref if provided
  let x = args.coordinate?.[0];
  let y = args.coordinate?.[1];
  let targetLabel = '';
  if (args.ref && (typeof x !== 'number' || typeof y !== 'number')) {
    const info = await sendToContent(tab.id, { type: 'GET_REF_CENTER', ref: args.ref });
    if (info?.error) throw new Error(info.error);
    x = info.x;
    y = info.y;
    targetLabel = info.label || args.ref;
  }

  const hasCdp = await ensureDebugger(tab.id);

  // Pointer actions — smoothly glide AI cursor to target BEFORE clicking!
  if (
    ['left_click', 'right_click', 'double_click', 'triple_click', 'middle_click', 'hover'].includes(action)
  ) {
    if (typeof x !== 'number' || typeof y !== 'number') {
      throw new Error(`computer(action="${action}") requires coordinate [x, y] or ref.`);
    }

    const cursorTag =
      action === 'hover'
        ? targetLabel
          ? `Hovering ${targetLabel.slice(0, 22)}`
          : 'Hovering'
        : targetLabel
          ? `Clicking "${targetLabel.slice(0, 22)}"`
          : 'Clicking';

    await sendToContent(tab.id, {
      type: 'CURSOR_MOVE',
      x,
      y,
      label: cursorTag,
      theme: settings.theme,
    }).catch(() => {});
    workingSession.cursor = [x, y];

    if (action !== 'hover') {
      sendToContent(tab.id, { type: 'CURSOR_CLICK', x, y, theme: settings.theme }).catch(() => {});
    }

    if (hasCdp) {
      const modifiers = parseModifierMask(args.modifiers);
      await chrome.debugger.sendCommand({ tabId: tab.id }, 'Input.dispatchMouseEvent', {
        type: 'mouseMoved',
        x,
        y,
        modifiers,
      });

      if (action !== 'hover') {
        const button =
          action === 'right_click' ? 'right' : action === 'middle_click' ? 'middle' : 'left';
        const clicks = action === 'double_click' ? 2 : action === 'triple_click' ? 3 : 1;
        for (let c = 1; c <= clicks; c++) {
          await chrome.debugger.sendCommand({ tabId: tab.id }, 'Input.dispatchMouseEvent', {
            type: 'mousePressed',
            x,
            y,
            button,
            clickCount: c,
            modifiers,
          });
          await chrome.debugger.sendCommand({ tabId: tab.id }, 'Input.dispatchMouseEvent', {
            type: 'mouseReleased',
            x,
            y,
            button,
            clickCount: c,
            modifiers,
          });
        }
      }
    } else {
      const res = await sendToContent(tab.id, {
        type: 'SYNTHETIC_DOM_ACTION',
        args: { action, x, y },
      });
      if (res?.error) throw new Error(res.error);
    }

    if (action !== 'hover') {
      await new Promise((r) => setTimeout(r, 40));
    }
    await recordGifFrameIfActive(tab, `${action} ${targetLabel || `(${x},${y})`}`, [x, y]);
    return { ok: true, tabId: tab.id, action, coordinate: [x, y], engine: hasCdp ? 'cdp' : 'dom' };
  }

  if (action === 'left_click_drag') {
    const start = args.start_coordinate;
    const end = args.coordinate;
    if (!Array.isArray(start) || !Array.isArray(end)) {
      throw new Error('left_click_drag requires both start_coordinate and coordinate.');
    }
    await sendToContent(tab.id, {
      type: 'CURSOR_MOVE',
      x: start[0],
      y: start[1],
      label: 'Dragging…',
      theme: settings.theme,
    }).catch(() => {});
    await sendToContent(tab.id, { type: 'CURSOR_CLICK', x: start[0], y: start[1], theme: settings.theme }).catch(() => {});

    if (hasCdp) {
      await chrome.debugger.sendCommand({ tabId: tab.id }, 'Input.dispatchMouseEvent', {
        type: 'mouseMoved',
        x: start[0],
        y: start[1],
      });
      await chrome.debugger.sendCommand({ tabId: tab.id }, 'Input.dispatchMouseEvent', {
        type: 'mousePressed',
        x: start[0],
        y: start[1],
        button: 'left',
        clickCount: 1,
      });
      const steps = 8;
      for (let i = 1; i <= steps; i++) {
        const mx = Math.round(start[0] + ((end[0] - start[0]) * i) / steps);
        const my = Math.round(start[1] + ((end[1] - start[1]) * i) / steps);
        await chrome.debugger.sendCommand({ tabId: tab.id }, 'Input.dispatchMouseEvent', {
          type: 'mouseMoved',
          x: mx,
          y: my,
          buttons: 1,
        });
      }
      await chrome.debugger.sendCommand({ tabId: tab.id }, 'Input.dispatchMouseEvent', {
        type: 'mouseReleased',
        x: end[0],
        y: end[1],
        button: 'left',
        clickCount: 1,
      });
    }
    await sendToContent(tab.id, {
      type: 'CURSOR_MOVE',
      x: end[0],
      y: end[1],
      label: 'Dropped',
      theme: settings.theme,
    }).catch(() => {});
    workingSession.cursor = end;
    await recordGifFrameIfActive(tab, `Drag (${start.join(',')}) -> (${end.join(',')})`, end);
    return { ok: true, tabId: tab.id, action, start, end };
  }

  if (action === 'type') {
    const text = String(args.text || '');
    if (hasCdp) {
      await chrome.debugger.sendCommand({ tabId: tab.id }, 'Input.insertText', { text });
    } else {
      await sendToContent(tab.id, { type: 'SYNTHETIC_DOM_ACTION', args: { action: 'type', text } });
    }
    await recordGifFrameIfActive(tab, `Type "${text.slice(0, 24)}"`);
    return { ok: true, tabId: tab.id, action, length: text.length };
  }

  if (action === 'key') {
    const repeat = Math.max(1, Math.min(50, Number(args.repeat || 1)));
    const keyExpr = String(args.text || 'Enter');
    for (let i = 0; i < repeat; i++) {
      if (hasCdp) {
        await dispatchCdpKey(tab.id, keyExpr);
      } else {
        await sendToContent(tab.id, {
          type: 'SYNTHETIC_DOM_ACTION',
          args: { action: 'key', text: keyExpr },
        });
      }
    }
    await recordGifFrameIfActive(tab, `Key ${keyExpr}`);
    return { ok: true, tabId: tab.id, action, key: keyExpr, repeat };
  }

  if (action === 'scroll') {
    const dir = args.scroll_direction || 'down';
    const amount = Math.max(1, Math.min(20, Number(args.scroll_amount || 3)));
    const sx = typeof x === 'number' ? x : 400;
    const sy = typeof y === 'number' ? y : 400;
    await sendToContent(tab.id, {
      type: 'CURSOR_MOVE',
      x: sx,
      y: sy,
      label: `Scrolling ${dir}`,
      theme: settings.theme,
    }).catch(() => {});
    await sendToContent(tab.id, {
      type: 'OVERLAY_SCROLL',
      x: sx,
      y: sy,
      direction: dir,
      theme: settings.theme,
    }).catch(() => {});
    workingSession.cursor = [sx, sy];
    if (hasCdp) {
      const delta = amount * 120;
      await chrome.debugger.sendCommand({ tabId: tab.id }, 'Input.dispatchMouseEvent', {
        type: 'mouseWheel',
        x: sx,
        y: sy,
        deltaX: dir === 'left' ? -delta : dir === 'right' ? delta : 0,
        deltaY: dir === 'up' ? -delta : dir === 'down' ? delta : 0,
      });
    } else {
      await sendToContent(tab.id, {
        type: 'SYNTHETIC_DOM_ACTION',
        args: { action: 'scroll', x: sx, y: sy, scroll_direction: dir, scroll_amount: amount },
      });
    }
    await recordGifFrameIfActive(tab, `Scroll ${dir}`);
    return { ok: true, tabId: tab.id, action, direction: dir, amount };
  }

  throw new Error(`Unsupported computer action: ${action}`);
}

function waitForTabLoad(tabId, timeoutMs = 15000) {
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      chrome.tabs.onUpdated.removeListener(onUpdated);
      clearTimeout(timer);
      resolve();
    };
    const onUpdated = (id, info) => {
      if (id === tabId && info.status === 'complete') finish();
    };
    const timer = setTimeout(finish, timeoutMs);
    chrome.tabs.onUpdated.addListener(onUpdated);
  });
}

// -----------------------------------------------------------------------------
// Stop / Pause / Side Panel Control Messages
// -----------------------------------------------------------------------------
async function stopActiveAgent() {
  agentStopped = true;
  agentPaused = false;
  await clearWorkingSession();
  for (const entry of pendingApprovals.values()) {
    entry.resolve('deny');
  }
  const tabs = await chrome.tabs.query({});
  for (const t of tabs) {
    chrome.tabs.sendMessage(t.id, { type: 'OVERLAY_HIDE' }).catch(() => {});
  }
  addActivity({ tool: 'user_stop', argsSummary: 'Stopped by user', status: 'done' });
  broadcastState();
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || !msg.type) return false;

  (async () => {
    try {
      switch (msg.type) {
        case 'GET_STATE':
          sendResponse(await getSnapshotState());
          break;

        case 'UPDATE_SETTINGS':
          await saveSettings(msg.settings || {});
          sendResponse({ ok: true, settings });
          break;

        case 'RECONNECT_BRIDGE':
          disconnectBridge();
          connectBridge();
          sendResponse({ ok: true });
          break;

        case 'APPROVAL_DECISION': {
          const entry = pendingApprovals.get(msg.id);
          if (entry) entry.resolve(msg.decision);
          sendResponse({ ok: true });
          break;
        }

        case 'USER_STOP_AGENT':
          await stopActiveAgent();
          sendResponse({ ok: true });
          break;

        case 'USER_PAUSE_AGENT':
          agentPaused = true;
          broadcastState();
          sendResponse({ ok: true });
          break;

        case 'USER_RESUME_AGENT':
          agentPaused = false;
          broadcastState();
          sendResponse({ ok: true });
          break;

        case 'ADD_ACTIVE_TAB_TO_GROUP': {
          const [activeTab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
          if (activeTab) await addTabToManagedGroup(activeTab.id);
          sendResponse({ ok: true });
          break;
        }

        case 'TOGGLE_TAB_IN_GROUP': {
          const targetId = Number(msg.tabId);
          if (targetId) {
            const tab = await chrome.tabs.get(targetId);
            const validGroup = await validateManagedGroup();
            if (validGroup !== null && tab.groupId === validGroup) {
              await chrome.tabs.ungroup([targetId]);
            } else {
              await addTabToManagedGroup(targetId);
            }
            broadcastState();
          }
          sendResponse({ ok: true });
          break;
        }

        case 'FOCUS_TAB': {
          const targetId = Number(msg.tabId);
          if (targetId) {
            const tab = await chrome.tabs.update(targetId, { active: true });
            await chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});
            broadcastState();
          }
          sendResponse({ ok: true });
          break;
        }

        case 'CLOSE_TAB': {
          const targetId = Number(msg.tabId);
          if (targetId) {
            await chrome.tabs.remove(targetId);
            broadcastState();
          }
          sendResponse({ ok: true });
          break;
        }

        case 'CREATE_MANAGED_TAB': {
          const tab = await createTabInExistingWindow(msg.url || 'about:blank');
          await addTabToManagedGroup(tab.id);
          sendResponse({ ok: true, tabId: tab.id });
          break;
        }

        case 'CLOSE_MANAGED_GROUP':
          await closeManagedGroup();
          sendResponse({ ok: true });
          break;

        case 'CLEAR_ACTIVITY':
          activityLog.length = 0;
          broadcastState();
          sendResponse({ ok: true });
          break;

        case 'WORKFLOW_START_RECORDING': {
          workflowRecorder.recording = true;
          workflowRecorder.steps = [];
          const [activeTab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
          if (activeTab) {
            await sendToContent(activeTab.id, { type: 'SET_WORKFLOW_RECORDING', enabled: true }).catch(() => {});
          }
          broadcastState();
          sendResponse({ ok: true });
          break;
        }

        case 'WORKFLOW_STOP_RECORDING': {
          workflowRecorder.recording = false;
          const tabs = await chrome.tabs.query({});
          for (const t of tabs) {
            chrome.tabs.sendMessage(t.id, { type: 'SET_WORKFLOW_RECORDING', enabled: false }).catch(() => {});
          }
          broadcastState();
          sendResponse({ ok: true, steps: workflowRecorder.steps });
          break;
        }

        case 'WORKFLOW_RECORD_STEP':
          if (workflowRecorder.recording && msg.step) {
            workflowRecorder.steps.push(msg.step);
            broadcastState();
          }
          sendResponse({ ok: true });
          break;

        case 'SHORTCUT_SAVE': {
          const item = {
            id: msg.shortcut.id || crypto.randomUUID(),
            name: msg.shortcut.name.startsWith('/') ? msg.shortcut.name : `/${msg.shortcut.name}`,
            description: msg.shortcut.description || '',
            steps: msg.shortcut.steps || [...workflowRecorder.steps],
            schedule: msg.shortcut.schedule || null,
            createdAt: Date.now(),
          };
          const idx = savedShortcuts.findIndex((s) => s.id === item.id);
          if (idx >= 0) savedShortcuts[idx] = item;
          else savedShortcuts.unshift(item);

          // Register Chrome alarm if scheduled
          const alarmName = `ag_shortcut_${item.id}`;
          await chrome.alarms.clear(alarmName);
          if (item.schedule && item.schedule.intervalMinutes > 0) {
            chrome.alarms.create(alarmName, {
              periodInMinutes: Math.max(1, Number(item.schedule.intervalMinutes)),
            });
          }

          await saveShortcuts();
          sendResponse({ ok: true, shortcut: item });
          break;
        }

        case 'SHORTCUT_DELETE': {
          savedShortcuts = savedShortcuts.filter((s) => s.id !== msg.id);
          await chrome.alarms.clear(`ag_shortcut_${msg.id}`);
          await saveShortcuts();
          sendResponse({ ok: true });
          break;
        }

        case 'GIF_EXPORT_NOW': {
          const exported = await exportRecordedGif({
            filename: `antigravity-${Date.now()}.gif`,
            download: true,
          });
          sendResponse({ ok: true, frameCount: exported.frameCount, bytes: exported.bytes });
          break;
        }

        case 'GIF_CLEAR_NOW':
          gifState.recording = false;
          gifState.frames = [];
          broadcastState();
          sendResponse({ ok: true });
          break;

        case 'PREVIEW_CURSOR_DEMO': {
          const [activeTab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
          if (activeTab) {
            await sendToContent(activeTab.id, {
              type: 'RUN_CURSOR_DEMO',
              theme: settings.theme,
            });
          }
          sendResponse({ ok: true });
          break;
        }

        default:
          sendResponse({ error: `Unknown internal message: ${msg.type}` });
      }
    } catch (err) {
      sendResponse({ error: err.message || String(err) });
    }
  })();

  return true;
});

// -----------------------------------------------------------------------------
// Chrome Lifecycle, Side Panel, Commands & Keepalive Alarms
// -----------------------------------------------------------------------------
chrome.sidePanel
  .setPanelBehavior({ openPanelOnActionClick: true })
  .catch(() => {});

chrome.commands.onCommand.addListener((command) => {
  if (command === 'stop-agent') {
    stopActiveAgent();
  }
});

chrome.alarms.create('ag_keepalive', { periodInMinutes: 0.5 });

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === 'ag_keepalive') {
    if (connectionState === 'disconnected') {
      connectBridge();
    } else if (ws && ws.readyState === WebSocket.OPEN) {
      sendToBridge({ type: 'ping', ts: Date.now() });
    }
    return;
  }

  if (alarm.name.startsWith('ag_shortcut_')) {
    const id = alarm.name.replace('ag_shortcut_', '');
    const sc = savedShortcuts.find((s) => s.id === id);
    if (sc) {
      addActivity({
        tool: 'scheduled_shortcut',
        argsSummary: `Scheduled reminder: ${sc.name}`,
        status: 'done',
      });
    }
  }
});

// Record navigation transitions during workflow recording
chrome.webNavigation.onCommitted.addListener((details) => {
  if (!workflowRecorder.recording || details.frameId !== 0) return;
  if (details.url && /^https?:\/\//.test(details.url)) {
    workflowRecorder.steps.push({
      kind: 'navigate',
      url: details.url,
      target: extractDomain(details.url),
      timestamp: Date.now(),
    });
    broadcastState();
  }
});

// Keep Side Panel tab list live, adopt child tabs opened from the Antigravity group,
// and re-apply working overlay across navigations
chrome.tabs.onCreated.addListener(async (newTab) => {
  if (settings.autoGroupTabs !== false && newTab.openerTabId) {
    try {
      const opener = await chrome.tabs.get(newTab.openerTabId);
      const validGroup = await validateManagedGroup(opener.windowId);
      if (validGroup !== null && opener.groupId === validGroup) {
        await addTabToManagedGroup(newTab.id);
        recentChildTabs.push({
          tabId: newTab.id,
          url: newTab.pendingUrl || newTab.url || '',
          openerTabId: newTab.openerTabId,
        });
        if (recentChildTabs.length > 10) recentChildTabs.shift();
      }
    } catch {
      // ignore
    }
  }
  broadcastState();
});
chrome.tabs.onActivated.addListener(() => broadcastState());
chrome.tabs.onUpdated.addListener((tabId, info) => {
  if (info.status === 'complete' || info.title) {
    broadcastState();
  }
  if (info.status === 'complete' && workingSession.active && workingSession.tabId === tabId) {
    sendToContent(tabId, {
      type: 'SET_WORKING_STATE',
      active: true,
      busy: workingSession.busy,
      paused: agentPaused,
      title: workingSession.title,
      subtitle: workingSession.subtitle || 'Working…',
      theme: settings.theme,
      showCursor: true,
      cursor: workingSession.cursor,
    }).catch(() => {});
  }
});

// Boot
loadPersistedState().then(() => {
  connectBridge();
});
