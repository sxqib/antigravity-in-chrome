/**
 * Antigravity in Chrome — Minimalist Side Panel Controller.
 */

let currentState = null;
let tabSearchQuery = '';

function $(id) {
  return document.getElementById(id);
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function getHostname(url) {
  try {
    const u = new URL(url);
    return u.hostname || u.protocol.replace(':', '');
  } catch {
    return url || '';
  }
}

const TOOL_LABELS = {
  tabs_context_mcp: 'Checked open tabs',
  tabs_create_mcp: 'Opened tab',
  tabs_close_mcp: 'Closed tab',
  switch_tab: 'Switched tab',
  switch_browser: 'Switched browser',
  navigate: 'Navigated',
  read_page: 'Read page',
  find: 'Searched page',
  form_input: 'Filled field',
  fill_form: 'Filled form',
  handle_dialog: 'Handled dialog',
  browser_batch: 'Ran batch sequence',
  wait_for: 'Waited for page',
  computer: 'Browser action',
  get_page_text: 'Read text',
  javascript_tool: 'Ran script',
  read_console_messages: 'Read console',
  read_network_requests: 'Inspected network',
  resize_window: 'Resized window',
  gif_creator: 'GIF recorder',
  upload_image: 'Uploaded file',
  shortcuts_list: 'Listed shortcuts',
  shortcuts_execute: 'Ran shortcut',
  update_plan: 'Updated plan',
  turn_answer_start: 'Finished',
  user_stop: 'Stopped',
};

function send(msg) {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage(msg, (resp) => resolve(resp));
  });
}

function saveSettingPatch(patch) {
  return send({ type: 'UPDATE_SETTINGS', settings: patch });
}

// -----------------------------------------------------------------------------
// Navigation & Settings Drawer
// -----------------------------------------------------------------------------
document.querySelectorAll('.seg-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.seg-btn').forEach((b) => b.classList.remove('active'));
    document.querySelectorAll('.panel').forEach((p) => p.classList.remove('active'));
    btn.classList.add('active');
    $(`tab-${btn.dataset.tab}`).classList.add('active');
  });
});

function setDrawerOpen(open) {
  $('settingsBackdrop').classList.toggle('hidden', !open);
  $('settingsDrawer').classList.toggle('hidden', !open);
}

$('btnOpenSettings').addEventListener('click', () => setDrawerOpen(true));
$('btnCloseSettings').addEventListener('click', () => setDrawerOpen(false));
$('settingsBackdrop').addEventListener('click', () => setDrawerOpen(false));

// -----------------------------------------------------------------------------
// Master Render
// -----------------------------------------------------------------------------
function render(state) {
  if (!state) return;
  currentState = state;
  const s = state.settings || {};

  document.body.dataset.theme = s.theme === 'graphite' ? 'graphite' : 'antigravity';
  document.body.dataset.scheme = s.colorScheme || 'dark';

  // Connection Header
  const dot = $('connDot');
  const label = $('connLabel');
  dot.className = `conn-dot ${state.connectionState || 'disconnected'}`;
  if (state.connectionState === 'connected') {
    label.textContent = s.profileName || 'Connected';
    $('connBanner').classList.add('hidden');
  } else if (state.connectionState === 'connecting') {
    label.textContent = 'Connecting…';
    $('connBanner').classList.remove('hidden');
  } else {
    label.textContent = 'Offline';
    $('connBanner').classList.remove('hidden');
    if (state.lastConnectionError) {
      $('connBannerText').textContent = state.lastConnectionError;
    }
  }

  // Working Banner & Stop Pill (only shown while active)
  const work = state.workingSession || {};
  const isWorking = Boolean(work.active);
  $('btnStop').classList.toggle('hidden', !isWorking);
  $('btnPause').textContent = state.agentPaused ? 'Resume' : 'Pause';

  if (isWorking) {
    $('workingCard').classList.remove('hidden');
    $('workingTitle').textContent = state.agentPaused ? 'Paused' : 'Working';
    $('workingSub').textContent =
      work.subtitle || (work.busy ? 'Executing action…' : 'Thinking…');
  } else {
    $('workingCard').classList.add('hidden');
  }

  const allTabs = state.allTabs || [];
  $('tabCountBadge').textContent = String(allTabs.length);

  renderApprovals(state.pendingApprovals || []);
  renderPlan(state.currentPlan);
  renderGifBar(state.gifState || {});
  renderActivity(state.activityLog || []);
  renderTabsView(allTabs);
  renderWorkflows(state.workflowRecorder || {}, state.savedShortcuts || []);
  renderSettings(s);
}

function renderApprovals(approvals) {
  const container = $('approvalContainer');
  if (!approvals.length) {
    container.innerHTML = '';
    return;
  }
  container.innerHTML = approvals
    .map(
      (req) => `
      <div class="approval-sheet" data-approval-id="${escapeHtml(req.id)}">
        <div class="approval-head">
          <span class="approval-title">Confirm action</span>
          ${req.domain ? `<span class="approval-domain">${escapeHtml(req.domain)}</span>` : ''}
        </div>
        <div class="approval-reason">${escapeHtml(req.reason)}</div>
        <div class="approval-actions">
          <button class="btn-primary sm" data-approve="allow_once">Allow</button>
          ${req.domain ? `<button class="btn-subtle sm" data-approve="allow_domain">Always allow</button>` : ''}
          <button class="btn-ghost sm danger-text" data-approve="deny">Deny</button>
        </div>
      </div>
    `
    )
    .join('');

  container.querySelectorAll('[data-approve]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const card = btn.closest('[data-approval-id]');
      send({
        type: 'APPROVAL_DECISION',
        id: card.dataset.approvalId,
        decision: btn.dataset.approve,
      });
    });
  });
}

function renderPlan(plan) {
  if (plan && Array.isArray(plan.approach) && plan.approach.length > 0) {
    $('planCard').classList.remove('hidden');
    $('planDomains').innerHTML = (plan.domains || [])
      .map((d) => `<span class="tag">${escapeHtml(d)}</span>`)
      .join('');
    $('planSteps').innerHTML = plan.approach
      .map((step) => `<li>${escapeHtml(step)}</li>`)
      .join('');
  } else {
    $('planCard').classList.add('hidden');
  }
}

function renderGifBar(gif) {
  if (gif.recording || gif.frameCount > 0) {
    $('gifBar').classList.remove('hidden');
    $('gifFrameCount').textContent = String(gif.frameCount || 0);
    $('gifRecDot').style.display = gif.recording ? 'inline-block' : 'none';
  } else {
    $('gifBar').classList.add('hidden');
  }
}

function renderActivity(items) {
  const visible = items.filter((a) => a.tool !== 'turn_answer_start');
  $('activityHeader').classList.toggle('hidden', visible.length === 0);

  const feed = $('activityFeed');
  if (!visible.length) {
    feed.innerHTML = `
      <div class="empty-state">
        <div class="empty-title">Ready</div>
        <div class="empty-sub">Actions in Chrome will appear here.</div>
      </div>
    `;
    return;
  }

  feed.innerHTML = visible
    .map((a) => {
      const timeStr = new Date(a.timestamp).toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
      });
      const label = TOOL_LABELS[a.tool] || a.tool;
      return `
        <div class="tl-item ${escapeHtml(a.status || '')}">
          <span class="tl-dot"></span>
          <div class="tl-head">
            <span class="tl-tool" title="${escapeHtml(a.tool)}">${escapeHtml(label)}</span>
            <span class="tl-meta">${timeStr}</span>
          </div>
          ${a.argsSummary ? `<div class="tl-args">${escapeHtml(a.argsSummary)}</div>` : ''}
          ${a.error ? `<div class="tl-err">${escapeHtml(a.error)}</div>` : ''}
          ${a.thumbnail ? `<img class="tl-thumb" src="${a.thumbnail}" alt="" />` : ''}
        </div>
      `;
    })
    .join('');
}

function renderTabRow(t) {
  const host = getHostname(t.url);
  const initial = (t.title || host || '?').trim().charAt(0).toUpperCase();
  const faviconHtml =
    t.favIconUrl && !t.favIconUrl.startsWith('chrome://')
      ? `<img class="tab-favicon" src="${escapeHtml(t.favIconUrl)}" alt="" />`
      : `<span class="tab-favicon-fallback">${escapeHtml(initial)}</span>`;

  const groupIcon = t.inManagedGroup
    ? `<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 8.5l3 3 6-6.5"/></svg>`
    : `<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M8 3.5v9M3.5 8h9"/></svg>`;

  return `
    <div class="tab-row" data-tab-id="${t.tabId}">
      ${faviconHtml}
      <div class="tab-info">
        <div class="tab-title-line">
          ${t.active ? '<span class="tab-active-dot"></span>' : ''}
          <span class="tab-title">${escapeHtml(t.title)}</span>
        </div>
        <div class="tab-host">${escapeHtml(host)}</div>
      </div>
      <div class="tab-row-actions">
        <button class="tab-mini-btn ${t.inManagedGroup ? 'in-group' : ''}" data-toggle-group="${t.tabId}" title="${
          t.inManagedGroup ? 'Remove from group' : 'Add to Antigravity group'
        }">${groupIcon}</button>
        <button class="tab-mini-btn close-btn" data-close-tab="${t.tabId}" title="Close tab">
          <svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M4.5 4.5l7 7M11.5 4.5l-7 7"/></svg>
        </button>
      </div>
    </div>
  `;
}

function bindTabRowEvents(container) {
  container.querySelectorAll('.tab-row').forEach((row) => {
    row.addEventListener('click', (e) => {
      if (e.target.closest('button')) return;
      send({ type: 'FOCUS_TAB', tabId: Number(row.dataset.tabId) });
    });
  });

  container.querySelectorAll('[data-toggle-group]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      send({ type: 'TOGGLE_TAB_IN_GROUP', tabId: Number(btn.dataset.toggleGroup) });
    });
  });

  container.querySelectorAll('[data-close-tab]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      send({ type: 'CLOSE_TAB', tabId: Number(btn.dataset.closeTab) });
    });
  });
}

function renderTabsView(allTabs) {
  const q = tabSearchQuery.trim().toLowerCase();
  const filterFn = (t) =>
    !q ||
    (t.title || '').toLowerCase().includes(q) ||
    (t.url || '').toLowerCase().includes(q);

  const managed = allTabs.filter((t) => t.inManagedGroup).filter(filterFn);
  $('managedGroupSection').classList.toggle('hidden', managed.length === 0);
  if (managed.length > 0) {
    const managedEl = $('managedTabsList');
    managedEl.innerHTML = managed.map(renderTabRow).join('');
    bindTabRowEvents(managedEl);
  }

  const filtered = allTabs.filter(filterFn);
  const allEl = $('allTabsList');
  if (filtered.length === 0) {
    allEl.innerHTML = '<div class="tab-empty">No matching tabs</div>';
  } else {
    allEl.innerHTML = filtered.map(renderTabRow).join('');
    bindTabRowEvents(allEl);
  }
}

function renderWorkflows(rec, shortcuts) {
  const btn = $('btnToggleRecord');
  btn.textContent = rec.recording ? 'Stop' : 'Record';
  btn.classList.toggle('btn-subtle', Boolean(rec.recording));
  btn.classList.toggle('danger-text', Boolean(rec.recording));
  btn.classList.toggle('btn-primary', !rec.recording);

  const hasSteps = (rec.stepCount || 0) > 0;
  $('recordedStepsBox').classList.toggle('hidden', !rec.recording && !hasSteps);
  $('saveShortcutForm').classList.toggle('hidden', rec.recording || !hasSteps);
  $('recStepCount').textContent = String(rec.stepCount || 0);
  $('recStepsList').innerHTML = (rec.steps || [])
    .map(
      (st) =>
        `<li>${escapeHtml(st.kind)} ${escapeHtml(st.target || '')}${
          st.value ? ` = "${escapeHtml(st.value)}"` : ''
        }</li>`
    )
    .join('');

  const list = $('shortcutsList');
  if (!shortcuts.length) {
    list.innerHTML = `
      <div class="empty-state">
        <div class="empty-title">No shortcuts yet</div>
        <div class="empty-sub">Record a routine in Chrome to save it as a reusable /shortcut.</div>
      </div>
    `;
    return;
  }

  list.innerHTML = shortcuts
    .map(
      (sc) => `
      <div class="shortcut-item">
        <div class="shortcut-top">
          <span class="shortcut-slug">${escapeHtml(sc.name)}</span>
          <div class="btn-group">
            <button class="btn-ghost sm" data-copy-sc="${escapeHtml(sc.name)}">Copy</button>
            <button class="btn-ghost sm danger-text" data-del-sc="${escapeHtml(sc.id)}">Delete</button>
          </div>
        </div>
        <div class="shortcut-meta">
          ${escapeHtml(sc.description || `${(sc.steps || []).length} steps`)}
        </div>
      </div>
    `
    )
    .join('');

  list.querySelectorAll('[data-copy-sc]').forEach((b) => {
    b.addEventListener('click', () => {
      navigator.clipboard?.writeText(`Run my saved Chrome shortcut ${b.dataset.copySc}.`);
      b.textContent = 'Copied';
      setTimeout(() => (b.textContent = 'Copy'), 1200);
    });
  });

  list.querySelectorAll('[data-del-sc]').forEach((b) => {
    b.addEventListener('click', () => {
      send({ type: 'SHORTCUT_DELETE', id: b.dataset.delSc });
    });
  });
}

function renderDomainChips(containerId, domains, listKey) {
  const el = $(containerId);
  if (!domains.length) {
    el.innerHTML = '';
    return;
  }
  el.innerHTML = domains
    .map(
      (d) => `
      <span class="chip">
        ${escapeHtml(d)}
        <button data-remove="${escapeHtml(d)}" aria-label="Remove">
          <svg viewBox="0 0 12 12" width="10" height="10" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M3 3l6 6M9 3l-6 6"/></svg>
        </button>
      </span>
    `
    )
    .join('');

  el.querySelectorAll('[data-remove]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const next = (currentState?.settings?.[listKey] || []).filter(
        (item) => item !== btn.dataset.remove
      );
      saveSettingPatch({ [listKey]: next });
    });
  });
}

function renderSettings(s) {
  if (document.activeElement !== $('inputProfileName')) {
    $('inputProfileName').value = s.profileName || '';
  }
  if (document.activeElement !== $('inputWsPort')) {
    $('inputWsPort').value = s.wsPort || 17392;
  }
  if (document.activeElement !== $('inputAuthToken')) {
    $('inputAuthToken').value = s.authToken || '';
  }

  document.querySelectorAll('.mode-option').forEach((card) => {
    card.classList.toggle('active', card.dataset.mode === s.permissionMode);
  });
  $('selectScheme').value = s.colorScheme || 'dark';
  $('selectTheme').value = s.theme === 'graphite' ? 'graphite' : 'antigravity';
  $('selectTransport').value = s.transport || 'websocket';
  $('chkSensitive').checked = s.protectSensitiveDomains !== false;
  $('chkAutoGroup').checked = s.autoGroupTabs !== false;
  $('chkUseCdp').checked = s.useDebuggerCdp !== false;

  renderDomainChips('allowlistChips', s.allowlist || [], 'allowlist');
  renderDomainChips('blocklistChips', s.blocklist || [], 'blocklist');
}

// -----------------------------------------------------------------------------
// Events (Instant Auto-Save — Zero Friction)
// -----------------------------------------------------------------------------
$('btnReconnect').addEventListener('click', () => send({ type: 'RECONNECT_BRIDGE' }));
$('btnStop').addEventListener('click', () => send({ type: 'USER_STOP_AGENT' }));
$('btnPause').addEventListener('click', () =>
  send({ type: currentState?.agentPaused ? 'USER_RESUME_AGENT' : 'USER_PAUSE_AGENT' })
);
$('btnPreviewCursor').addEventListener('click', () => {
  setDrawerOpen(false);
  send({ type: 'PREVIEW_CURSOR_DEMO' });
});

$('inputTabSearch').addEventListener('input', (e) => {
  tabSearchQuery = e.target.value;
  if (currentState) renderTabsView(currentState.allTabs || []);
});

$('btnNewTab').addEventListener('click', () => send({ type: 'CREATE_MANAGED_TAB' }));
$('btnCloseGroup').addEventListener('click', () => send({ type: 'CLOSE_MANAGED_GROUP' }));
$('btnClearActivity').addEventListener('click', () => send({ type: 'CLEAR_ACTIVITY' }));

$('btnExportGif').addEventListener('click', async () => {
  const btn = $('btnExportGif');
  btn.textContent = 'Exporting…';
  await send({ type: 'GIF_EXPORT_NOW' });
  btn.textContent = 'Export GIF';
});
$('btnClearGif').addEventListener('click', () => send({ type: 'GIF_CLEAR_NOW' }));

$('btnToggleRecord').addEventListener('click', () => {
  if (currentState?.workflowRecorder?.recording) {
    send({ type: 'WORKFLOW_STOP_RECORDING' });
  } else {
    send({ type: 'WORKFLOW_START_RECORDING' });
  }
});

$('btnSaveShortcut').addEventListener('click', async () => {
  const name = $('inputShortcutName').value.trim();
  if (!name) {
    $('inputShortcutName').focus();
    return;
  }
  const description = $('inputShortcutDesc').value.trim();
  const intervalMinutes = Number($('selectSchedule').value || 0);
  await send({
    type: 'SHORTCUT_SAVE',
    shortcut: {
      name,
      description,
      schedule: intervalMinutes > 0 ? { intervalMinutes } : null,
    },
  });
  $('inputShortcutName').value = '';
  $('inputShortcutDesc').value = '';
  $('selectSchedule').value = '0';
});

// Auto-save settings immediately on change
document.querySelectorAll('.mode-option').forEach((card) => {
  card.addEventListener('click', () => saveSettingPatch({ permissionMode: card.dataset.mode }));
});
$('selectScheme').addEventListener('change', (e) => saveSettingPatch({ colorScheme: e.target.value }));
$('selectTheme').addEventListener('change', (e) => saveSettingPatch({ theme: e.target.value }));
$('selectTransport').addEventListener('change', (e) => saveSettingPatch({ transport: e.target.value }));
$('chkSensitive').addEventListener('change', (e) =>
  saveSettingPatch({ protectSensitiveDomains: e.target.checked })
);
$('chkAutoGroup').addEventListener('change', (e) =>
  saveSettingPatch({ autoGroupTabs: e.target.checked })
);
$('chkUseCdp').addEventListener('change', (e) =>
  saveSettingPatch({ useDebuggerCdp: e.target.checked })
);
$('inputProfileName').addEventListener('change', (e) =>
  saveSettingPatch({ profileName: e.target.value.trim() })
);
$('inputWsPort').addEventListener('change', (e) =>
  saveSettingPatch({ wsPort: Number(e.target.value) || 17392 })
);
$('inputAuthToken').addEventListener('change', (e) =>
  saveSettingPatch({ authToken: e.target.value.trim() })
);

$('btnAddAllow').addEventListener('click', () => {
  const val = $('inputAllowDomain').value.trim();
  if (!val) return;
  const next = Array.from(new Set([...(currentState?.settings?.allowlist || []), val]));
  saveSettingPatch({ allowlist: next });
  $('inputAllowDomain').value = '';
});

$('btnAddBlock').addEventListener('click', () => {
  const val = $('inputBlockDomain').value.trim();
  if (!val) return;
  const next = Array.from(new Set([...(currentState?.settings?.blocklist || []), val]));
  saveSettingPatch({ blocklist: next });
  $('inputBlockDomain').value = '';
});

// Keyboard shortcuts
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !$('settingsDrawer').classList.contains('hidden')) {
    setDrawerOpen(false);
    return;
  }
  if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return;
  const pending = currentState?.pendingApprovals;
  if (!pending || !pending.length) return;
  if (e.key.toLowerCase() === 'y') {
    send({ type: 'APPROVAL_DECISION', id: pending[0].id, decision: 'allow_once' });
  } else if (e.key.toLowerCase() === 'n' || e.key === 'Escape') {
    send({ type: 'APPROVAL_DECISION', id: pending[0].id, decision: 'deny' });
  }
});

// Connect persistent port so background skips state serialization when Side Panel is closed
const panelPort = chrome.runtime.connect({ name: 'sidepanel' });
panelPort.onMessage.addListener((msg) => {
  if (msg?.type === 'STATE_UPDATE' && msg.state) {
    render(msg.state);
  }
});

send({ type: 'GET_STATE' }).then(render);
