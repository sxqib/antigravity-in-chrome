/**
 * Antigravity in Chrome — Permission & Safety Guardrails Engine.
 *
 * Layered browser security model:
 *  - 4 permission modes: 'ask' | 'smart' | 'plan' | 'autonomous'
 *  - Hard-blocked internal browser URLs & custom blocklist
 *  - High-risk / financial / payment domain detection (always prompts unless allowlisted)
 *  - User allowlist (defaults include localhost / 127.0.0.1 for dev testing)
 *  - URL Anti-Race origin verification before mutating actions
 */

export const PERMISSION_MODES = {
  ASK: 'ask',
  SMART: 'smart',
  PLAN: 'plan',
  AUTONOMOUS: 'autonomous',
};

export const DEFAULT_SAFETY_SETTINGS = {
  permissionMode: PERMISSION_MODES.AUTONOMOUS,
  allowlist: ['localhost', '127.0.0.1'],
  blocklist: [],
  protectSensitiveDomains: true,
};

const HARD_BLOCKED_PREFIXES = [
  'chrome://',
  'chrome-extension://',
  'chrome-search://',
  'devtools://',
  'edge://',
  'about:',
  'view-source:',
];

const HARD_BLOCKED_HOSTS = [
  'chrome.google.com',
  'chromewebstore.google.com',
];

const SENSITIVE_HOST_PATTERNS = [
  /(^|\.)paypal\.com$/i,
  /(^|\.)stripe\.com$/i,
  /(^|\.)chase\.com$/i,
  /(^|\.)bankofamerica\.com$/i,
  /(^|\.)wellsfargo\.com$/i,
  /(^|\.)citibank\.com$/i,
  /(^|\.)coinbase\.com$/i,
  /(^|\.)binance\.com$/i,
  /(^|\.)wise\.com$/i,
  /(^|\.)venmo\.com$/i,
  /(^|\.)checkout\./i,
  /(^|\.)pay\./i,
  /(^|\.)banking\./i,
];

const READ_ONLY_TOOLS = new Set([
  'tabs_context_mcp',
  'read_page',
  'find',
  'get_page_text',
  'read_console_messages',
  'read_network_requests',
  'shortcuts_list',
  'update_plan',
  'gif_creator',
  'turn_answer_start',
  'switch_browser',
  'wait_for',
  'browser_batch',
]);

const READ_ONLY_COMPUTER_ACTIONS = new Set(['screenshot', 'zoom', 'wait', 'scroll', 'scroll_to']);

export function parseUrlSafe(url) {
  if (!url || typeof url !== 'string') return null;
  try {
    return new URL(url);
  } catch {
    return null;
  }
}

export function extractDomain(url) {
  const parsed = parseUrlSafe(url);
  return parsed ? parsed.hostname.toLowerCase() : '';
}

export function extractOrigin(url) {
  const parsed = parseUrlSafe(url);
  return parsed ? parsed.origin : '';
}

export function matchesDomainPattern(hostname, pattern) {
  if (!hostname || !pattern) return false;
  const cleanHost = hostname.toLowerCase().trim();
  const cleanPat = pattern.toLowerCase().trim().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  if (!cleanPat) return false;
  if (cleanPat.startsWith('*.')) {
    const suffix = cleanPat.slice(2);
    return cleanHost === suffix || cleanHost.endsWith('.' + suffix);
  }
  return cleanHost === cleanPat || cleanHost.endsWith('.' + cleanPat);
}

export function isHardBlockedUrl(url) {
  if (!url || typeof url !== 'string') return false;
  const lower = url.toLowerCase().trim();
  if (HARD_BLOCKED_PREFIXES.some((p) => lower.startsWith(p))) {
    // Allow about:blank when creating a fresh tab
    if (lower === 'about:blank') return false;
    return true;
  }
  const host = extractDomain(url);
  if (HARD_BLOCKED_HOSTS.some((h) => host === h)) {
    return true;
  }
  return false;
}

export function isSensitiveDomain(url) {
  const host = extractDomain(url);
  if (!host) return false;
  return SENSITIVE_HOST_PATTERNS.some((rx) => rx.test(host));
}

export function classifyToolAction(toolName, args = {}) {
  if (READ_ONLY_TOOLS.has(toolName)) {
    return 'read';
  }
  if (toolName === 'computer' && READ_ONLY_COMPUTER_ACTIONS.has(args.action)) {
    return 'read';
  }
  if (toolName === 'switch_tab' || toolName === 'tabs_create_mcp' || toolName === 'resize_window') {
    return 'tab';
  }
  if (toolName === 'tabs_close_mcp') {
    return 'mutate';
  }
  if (toolName === 'navigate') {
    return 'navigate';
  }
  if (toolName === 'javascript_tool') {
    return 'code_exec';
  }
  return 'mutate';
}

/**
 * Evaluates whether a tool call should be allowed, blocked, or require explicit user approval.
 * Returns: { decision: 'allow' | 'prompt' | 'block', reason: string, risk: string, domain: string }
 */
export function evaluatePermission({ toolName, args = {}, targetUrl = '', settings = DEFAULT_SAFETY_SETTINGS }) {
  const merged = { ...DEFAULT_SAFETY_SETTINGS, ...settings };
  const effectiveUrl = toolName === 'navigate' && args.url && /^https?:\/\//i.test(args.url)
    ? args.url
    : targetUrl;

  const domain = extractDomain(effectiveUrl);
  const risk = classifyToolAction(toolName, args);

  // 1. Hard-blocked internal Chrome URLs (except tab listing / creating / switching / plan)
  if (
    effectiveUrl &&
    isHardBlockedUrl(effectiveUrl) &&
    !['tabs_context_mcp', 'tabs_create_mcp', 'switch_tab', 'update_plan', 'shortcuts_list'].includes(toolName)
  ) {
    return {
      decision: 'block',
      reason: `Blocked by browser safety guardrail: "${effectiveUrl}" is a restricted internal browser page.`,
      risk,
      domain,
    };
  }

  // 2. User blocklist (always enforced in every mode)
  if (domain && (merged.blocklist || []).some((p) => matchesDomainPattern(domain, p))) {
    return {
      decision: 'block',
      reason: `Blocked by user domain blocklist: "${domain}" is blocked in Antigravity in Chrome settings.`,
      risk,
      domain,
    };
  }

  // 3. Plan-Only mode blocks all mutating / navigation / JS execution actions
  if (merged.permissionMode === PERMISSION_MODES.PLAN) {
    if (risk !== 'read' && toolName !== 'tabs_context_mcp' && toolName !== 'switch_tab') {
      return {
        decision: 'block',
        reason: `Blocked in Plan Only mode: "${toolName}" modifies browser state. Switch to Smart or Ask mode in the Chrome side panel to execute actions.`,
        risk,
        domain,
      };
    }
    return { decision: 'allow', reason: 'Read-only action permitted in Plan Only mode.', risk, domain };
  }

  const isAllowlisted = domain && (merged.allowlist || []).some((p) => matchesDomainPattern(domain, p));
  const sensitive = merged.protectSensitiveDomains && isSensitiveDomain(effectiveUrl);

  // 4. Sensitive / financial domain guard (prompts for mutating or JS actions unless explicitly allowlisted)
  if (sensitive && !isAllowlisted && (risk === 'mutate' || risk === 'code_exec')) {
    return {
      decision: 'prompt',
      reason: `High-risk financial/payment domain detected (${domain}). Explicit user approval required before ${toolName}.`,
      risk: 'high',
      domain,
    };
  }

  // 5. Autonomous mode allows everything not hard-blocked or blocklisted
  if (merged.permissionMode === PERMISSION_MODES.AUTONOMOUS) {
    return { decision: 'allow', reason: 'Autonomous mode enabled.', risk, domain };
  }

  // 6. Ask Before Acting mode prompts on all mutations, navigations, and JS execution (unless allowlisted)
  if (merged.permissionMode === PERMISSION_MODES.ASK) {
    if (risk === 'read' || risk === 'tab') {
      return { decision: 'allow', reason: 'Non-destructive inspection/tab action.', risk, domain };
    }
    if (isAllowlisted && risk !== 'code_exec') {
      return { decision: 'allow', reason: `Domain "${domain}" is in your trusted allowlist.`, risk, domain };
    }
    return {
      decision: 'prompt',
      reason: `Ask Before Acting mode requires confirmation for ${toolName}${domain ? ` on ${domain}` : ''}.`,
      risk,
      domain,
    };
  }

  // 7. Smart Guardrails (default):
  //    - Allows read, tab, navigate, and routine actions on allowlisted domains
  //    - Prompts on javascript_tool and upload_image on non-allowlisted domains
  if (risk === 'code_exec' && !isAllowlisted) {
    return {
      decision: 'prompt',
      reason: `Smart Guardrails: JavaScript execution on "${domain || 'page'}" requires confirmation.`,
      risk: 'high',
      domain,
    };
  }
  if (toolName === 'upload_image' && !isAllowlisted) {
    return {
      decision: 'prompt',
      reason: `Smart Guardrails: File upload on "${domain || 'page'}" requires confirmation.`,
      risk: 'high',
      domain,
    };
  }

  return { decision: 'allow', reason: 'Permitted under Smart Guardrails.', risk, domain };
}

/**
 * Anti-Race URL Verification:
 * Verifies right before executing a mutating action that the tab hasn't unexpectedly
 * redirected to a different origin since the action was authorized/initiated.
 */
export function verifyOriginUnchanged(expectedUrl, currentUrl) {
  if (!expectedUrl || !currentUrl) return { ok: true };
  const expectedOrigin = extractOrigin(expectedUrl);
  const currentOrigin = extractOrigin(currentUrl);
  if (expectedOrigin && currentOrigin && expectedOrigin !== currentOrigin) {
    return {
      ok: false,
      reason: `Security abort (anti-race check): tab origin changed unexpectedly from ${expectedOrigin} to ${currentOrigin} before executing action.`,
    };
  }
  return { ok: true };
}
