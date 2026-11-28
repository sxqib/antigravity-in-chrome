/**
 * Antigravity in Chrome — Content Script
 *
 * Provides:
 *  1. Semantic Accessibility Tree (`read_page`) with stable `ref_1`, `ref_2`, ... handles
 *  2. Natural-language Element Finder (`find`)
 *  3. React/Vue/Angular-compatible `form_input` & `upload_image`
 *  4. Clean main-content text extraction (`get_page_text`)
 *  5. Synthetic DOM interaction fallback when CDP debugger is not attached
 *  6. Active Control Visual Overlay (Shadow DOM):
 *     - Radiant animated glowing viewport border + working top shimmer bar
 *     - Animated AI Cursor that smoothly glides to targets before clicking/typing/dragging,
 *       with tactile click press, expanding ripples, typing indicator, & drag trail
 *     - Persistent floating "Antigravity is working" pill with animated spinner,
 *       live action label, Pause & Stop Antigravity buttons
 *     - Page scan shimmer pulse when reading/inspecting the page
 *  7. Interactive Workflow Recorder ("Teach Antigravity" -> saved /shortcuts)
 */

(() => {
  if (window.__antigravityInChromeLoaded) return;
  window.__antigravityInChromeLoaded = true;

  // ---------------------------------------------------------------------------
  // 1. Element Reference Registry (stable ref_1, ref_2, ... across reads)
  // ---------------------------------------------------------------------------
  let nextRefCounter = 1;
  const refToEl = new Map();
  const elToRef = new WeakMap();

  function getOrAssignRef(el) {
    let ref = elToRef.get(el);
    if (!ref) {
      ref = `ref_${nextRefCounter++}`;
      elToRef.set(el, ref);
      refToEl.set(ref, el);
    } else if (refToEl.get(ref) !== el) {
      refToEl.set(ref, el);
    }
    return ref;
  }

  function resolveRef(ref) {
    if (!ref) return null;
    const el = refToEl.get(ref);
    if (!el || !el.isConnected) return null;
    return el;
  }

  // ---------------------------------------------------------------------------
  // 2. Semantic Role, Visibility & Accessible Name Calculation
  // ---------------------------------------------------------------------------
  const INTERACTIVE_ROLES = new Set([
    'button',
    'link',
    'textbox',
    'searchbox',
    'checkbox',
    'radio',
    'switch',
    'combobox',
    'listbox',
    'option',
    'menuitem',
    'menuitemcheckbox',
    'menuitemradio',
    'tab',
    'slider',
    'spinbutton',
    'treeitem',
  ]);

  const INTERACTIVE_TAGS = new Set([
    'A',
    'BUTTON',
    'INPUT',
    'SELECT',
    'TEXTAREA',
    'SUMMARY',
    'DETAILS',
  ]);

  function getRole(el) {
    const explicit = el.getAttribute('role');
    if (explicit) return explicit.trim().toLowerCase();

    const tag = el.tagName;
    if (tag === 'A' && el.hasAttribute('href')) return 'link';
    if (tag === 'BUTTON') return 'button';
    if (tag === 'SELECT') return 'combobox';
    if (tag === 'TEXTAREA') return 'textbox';
    if (tag === 'INPUT') {
      const type = (el.getAttribute('type') || 'text').toLowerCase();
      if (type === 'checkbox') return 'checkbox';
      if (type === 'radio') return 'radio';
      if (type === 'submit' || type === 'button' || type === 'reset') return 'button';
      if (type === 'search') return 'searchbox';
      if (type === 'range') return 'slider';
      if (type === 'number') return 'spinbutton';
      if (type === 'file') return 'fileinput';
      return 'textbox';
    }
    if (/^H[1-6]$/.test(tag)) return 'heading';
    if (tag === 'IMG') return 'img';
    if (tag === 'NAV') return 'navigation';
    if (tag === 'MAIN') return 'main';
    if (tag === 'FORM') return 'form';
    if (tag === 'DIALOG') return 'dialog';
    if (tag === 'TABLE') return 'table';
    if (tag === 'ARTICLE') return 'article';
    if (tag === 'ASIDE') return 'complementary';
    if (tag === 'HEADER') return 'banner';
    if (tag === 'FOOTER') return 'contentinfo';
    if (el.isContentEditable) return 'textbox';
    return 'generic';
  }

  const SKIP_TAGS = new Set([
    'SCRIPT',
    'STYLE',
    'NOSCRIPT',
    'SVG',
    'PATH',
    'META',
    'LINK',
    'TEMPLATE',
    'HEAD',
    'BR',
    'HR',
  ]);

  function isInteractive(el, role, computedStyle = null) {
    if (INTERACTIVE_ROLES.has(role) || role === 'fileinput') return true;
    if (INTERACTIVE_TAGS.has(el.tagName)) return true;
    if (el.isContentEditable) return true;
    const tabIndex = el.getAttribute('tabindex');
    if (tabIndex !== null && tabIndex !== '-1') return true;
    if (el.hasAttribute('onclick')) return true;
    if (el.childElementCount <= 3) {
      const style = computedStyle || window.getComputedStyle(el);
      if (style && style.cursor === 'pointer') return true;
    }
    return false;
  }

  function getVisibleStyleAndRect(el) {
    if (!el || el.nodeType !== 1) return null;
    if (SKIP_TAGS.has(el.tagName)) return null;
    if (el.id === 'antigravity-chrome-overlay') return null;
    if (el.hidden || el.getAttribute('aria-hidden') === 'true') return null;
    if (el.style && (el.style.display === 'none' || el.style.visibility === 'hidden')) return null;

    const rect = el.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) return null;

    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
      return null;
    }
    return { style, rect };
  }

  function getAccessibleName(el) {
    const ariaLabel = el.getAttribute('aria-label');
    if (ariaLabel && ariaLabel.trim()) return ariaLabel.trim();

    const labelledBy = el.getAttribute('aria-labelledby');
    if (labelledBy) {
      const text = labelledBy
        .split(/\s+/)
        .map((id) => document.getElementById(id)?.textContent?.trim() || '')
        .filter(Boolean)
        .join(' ');
      if (text) return text;
    }

    if (el.id) {
      const label = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
      if (label && label.textContent?.trim()) return label.textContent.trim();
    }

    const parentLabel = el.closest('label');
    if (parentLabel && parentLabel !== el) {
      const cloned = parentLabel.cloneNode(true);
      cloned.querySelectorAll('input, select, textarea').forEach((n) => n.remove());
      const lblText = cloned.textContent?.trim();
      if (lblText) return lblText;
    }

    const placeholder = el.getAttribute('placeholder');
    if (placeholder && placeholder.trim()) return placeholder.trim();

    const alt = el.getAttribute('alt');
    if (alt && alt.trim()) return alt.trim();

    const title = el.getAttribute('title');
    if (title && title.trim()) return title.trim();

    if (el.tagName === 'INPUT') {
      const type = (el.getAttribute('type') || 'text').toLowerCase();
      if (type === 'submit' || type === 'button' || type === 'reset') {
        return el.value || type;
      }
      return el.getAttribute('name') || '';
    }

    const inner = (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim();
    return inner.slice(0, 120);
  }

  function getElementStateSuffix(el, role) {
    const parts = [];
    if (el.disabled || el.getAttribute('aria-disabled') === 'true') parts.push('disabled');
    if (role === 'checkbox' || role === 'radio' || role === 'switch') {
      const checked = el.checked ?? el.getAttribute('aria-checked') === 'true';
      parts.push(checked ? 'checked' : 'unchecked');
    }
    const expanded = el.getAttribute('aria-expanded');
    if (expanded !== null) parts.push(expanded === 'true' ? 'expanded' : 'collapsed');
    if (
      el.tagName === 'INPUT' &&
      !['checkbox', 'radio', 'password', 'submit', 'button'].includes((el.type || '').toLowerCase())
    ) {
      if (el.value) parts.push(`value="${String(el.value).slice(0, 60)}"`);
    } else if (el.tagName === 'INPUT' && (el.type || '').toLowerCase() === 'password' && el.value) {
      parts.push('value="••••"');
    } else if (el.tagName === 'TEXTAREA' && el.value) {
      parts.push(`value="${String(el.value).slice(0, 60)}"`);
    } else if (el.tagName === 'SELECT') {
      const opt = el.options[el.selectedIndex];
      if (opt) parts.push(`selected="${opt.text.trim().slice(0, 50)}"`);
    }
    if (el.tagName === 'A' && el.getAttribute('href')) {
      const href = el.getAttribute('href');
      if (href.length <= 80 && !href.startsWith('javascript:')) {
        parts.push(`href="${href}"`);
      }
    }
    return parts.length ? ` [${parts.join(', ')}]` : '';
  }

  // ---------------------------------------------------------------------------
  // 3. Tool Implementations inside Page Context
  // ---------------------------------------------------------------------------
  function readPage({ filter = 'interactive', depth = 15, ref_id = null, max_chars = 45000 } = {}) {
    const root = ref_id ? resolveRef(ref_id) : document.body;
    if (!root) {
      return { error: ref_id ? `Element "${ref_id}" not found on page.` : 'Document body not available.' };
    }

    const lines = [];
    let charCount = 0;
    let truncated = false;
    let nodeCount = 0;

    const pushLine = (line) => {
      if (charCount + line.length + 1 > max_chars) {
        truncated = true;
        return false;
      }
      lines.push(line);
      charCount += line.length + 1;
      nodeCount++;
      return true;
    };

    const vpW = window.innerWidth;
    const vpH = window.innerHeight;

    const walk = (el, level) => {
      if (truncated || level > depth) return;
      if (SKIP_TAGS.has(el.tagName)) return;
      const vis = getVisibleStyleAndRect(el);
      if (!vis) return;

      const { style, rect } = vis;
      const role = getRole(el);
      const interactive = isInteractive(el, role, style);
      const isLandmarkOrHeading =
        role === 'heading' ||
        role === 'main' ||
        role === 'navigation' ||
        role === 'dialog' ||
        role === 'form' ||
        role === 'img';

      let include = false;
      if (filter === 'interactive') {
        include = interactive || role === 'heading' || role === 'dialog';
      } else {
        include =
          interactive ||
          isLandmarkOrHeading ||
          (el.childElementCount === 0 && (el.textContent || '').trim().length > 0);
      }

      if (include) {
        const ref = getOrAssignRef(el);
        const name = getAccessibleName(el).replace(/"/g, '\\"');
        const cx = Math.round(rect.left + rect.width / 2);
        const cy = Math.round(rect.top + rect.height / 2);
        const state = getElementStateSuffix(el, role);
        const indent = '  '.repeat(Math.min(level, 10));
        const inViewport = rect.bottom >= 0 && rect.top <= vpH && rect.right >= 0 && rect.left <= vpW;
        const pos = inViewport ? ` (${cx},${cy})` : ' (offscreen)';

        const labelPart = name ? ` "${name}"` : '';
        if (!pushLine(`${indent}${ref} [${role}]${labelPart}${state}${pos}`)) return;
      }

      for (const child of el.children) {
        walk(child, include ? level + 1 : level);
        if (truncated) return;
      }
    };

    walk(root, 0);

    return {
      url: window.location.href,
      title: document.title,
      viewport: {
        width: vpW,
        height: vpH,
        scrollX: Math.round(window.scrollX),
        scrollY: Math.round(window.scrollY),
        scrollHeight: document.documentElement.scrollHeight,
      },
      nodeCount,
      truncated,
      text: lines.join('\n') || '(No matching visible elements found)',
    };
  }

  function findElements({ query = '' } = {}) {
    const q = String(query || '').trim().toLowerCase();
    if (!q) return { matches: [], url: window.location.href };

    const tokens = q.split(/\s+/).filter(Boolean);
    const vpH = window.innerHeight;
    const candidates = document.querySelectorAll(
      'a, button, input, select, textarea, [role], [tabindex], [contenteditable="true"], h1, h2, h3, h4, img, label, summary'
    );

    const scored = [];
    for (const el of candidates) {
      const vis = getVisibleStyleAndRect(el);
      if (!vis) continue;
      const { style, rect } = vis;
      const role = getRole(el);
      const name = getAccessibleName(el);
      const placeholder = el.getAttribute('placeholder') || '';
      const testId = el.getAttribute('data-testid') || el.getAttribute('id') || '';
      const haystack = `${name} ${role} ${placeholder} ${testId} ${el.tagName}`.toLowerCase();

      let score = 0;
      if (name.toLowerCase() === q) score += 100;
      else if (name.toLowerCase().includes(q)) score += 60;
      if (haystack.includes(q)) score += 30;

      let tokenHits = 0;
      for (const t of tokens) {
        if (haystack.includes(t)) {
          tokenHits++;
          score += 12;
        }
      }

      if (tokenHits === 0 && score === 0) continue;
      if (isInteractive(el, role, style)) score += 15;

      if (rect.top >= 0 && rect.bottom <= vpH) score += 8;

      scored.push({
        score,
        ref: getOrAssignRef(el),
        role,
        name: name.slice(0, 120),
        state: getElementStateSuffix(el, role).trim(),
        coordinate: [Math.round(rect.left + rect.width / 2), Math.round(rect.top + rect.height / 2)],
        rect: {
          x: Math.round(rect.left),
          y: Math.round(rect.top),
          width: Math.round(rect.width),
          height: Math.round(rect.height),
        },
      });
    }

    scored.sort((a, b) => b.score - a.score);
    return {
      url: window.location.href,
      title: document.title,
      query,
      totalMatches: scored.length,
      matches: scored.slice(0, 20),
    };
  }

  async function setFormInput({ ref, value, theme, fast = false }) {
    const el = resolveRef(ref);
    if (!el) {
      return { error: `Element "${ref}" is no longer on the page. Call read_page or find again.` };
    }

    el.scrollIntoView({ behavior: 'instant', block: 'center', inline: 'center' });
    const rect = el.getBoundingClientRect();
    const cx = Math.round(rect.left + rect.width / 2);
    const cy = Math.round(rect.top + rect.height / 2);
    await moveCursorTo(cx, cy, 'Typing…', theme, fast ? 75 : undefined);
    highlightElement(el, theme);
    showClickRipple(cx, cy, theme);
    el.focus();

    const tag = el.tagName;
    if (tag === 'INPUT') {
      const type = (el.getAttribute('type') || 'text').toLowerCase();
      if (type === 'checkbox' || type === 'radio') {
        const desired = Boolean(value === true || value === 'true' || value === 1 || value === 'on');
        if (el.checked !== desired) {
          el.click();
        }
        el.checked = desired;
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        return { ok: true, ref, checked: el.checked };
      }

      const nativeSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
      if (nativeSetter) nativeSetter.call(el, String(value));
      else el.value = String(value);

      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return { ok: true, ref, value: type === 'password' ? '••••' : el.value };
    }

    if (tag === 'TEXTAREA') {
      const nativeSetter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
      if (nativeSetter) nativeSetter.call(el, String(value));
      else el.value = String(value);

      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return { ok: true, ref, length: el.value.length };
    }

    if (tag === 'SELECT') {
      const strVal = String(value);
      let matched = false;
      for (const opt of el.options) {
        if (opt.value === strVal || opt.text.trim().toLowerCase() === strVal.toLowerCase()) {
          el.value = opt.value;
          matched = true;
          break;
        }
      }
      if (!matched) {
        return {
          error: `Option "${strVal}" not found in <select>. Available: ${Array.from(el.options)
            .map((o) => `${o.value} (${o.text.trim()})`)
            .slice(0, 20)
            .join(', ')}`,
        };
      }
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return { ok: true, ref, selectedValue: el.value };
    }

    if (el.isContentEditable) {
      el.textContent = String(value);
      el.dispatchEvent(new InputEvent('input', { bubbles: true, data: String(value) }));
      return { ok: true, ref, length: el.textContent.length };
    }

    return { error: `Element "${ref}" (${tag}) is not a supported form input control.` };
  }

  async function fillFormBatch({ fields = [], theme }) {
    if (!Array.isArray(fields) || fields.length === 0) {
      return { error: 'fill_form requires a non-empty fields array.' };
    }
    const results = [];
    let filledCount = 0;
    for (const field of fields) {
      const res = await setFormInput({ ref: field.ref, value: field.value, theme, fast: true });
      if (res && !res.error) filledCount++;
      results.push({ ref: field.ref, ...res });
    }
    return {
      ok: filledCount > 0,
      filledCount,
      totalFields: fields.length,
      results,
    };
  }

  function getPageText({ maxLength = 40000 } = {}) {
    const mainEl = document.querySelector('main, article, [role="main"]') || document.body;
    if (!mainEl) return { url: window.location.href, title: document.title, text: '' };

    const clone = mainEl.cloneNode(true);
    clone
      .querySelectorAll('script, style, noscript, svg, iframe, #antigravity-chrome-overlay')
      .forEach((n) => n.remove());

    const raw = (clone.innerText || clone.textContent || '')
      .replace(/\r\n/g, '\n')
      .replace(/[ \t]+/g, ' ')
      .replace(/\n{3,}/g, '\n\n')
      .trim();

    const truncated = raw.length > maxLength;
    return {
      url: window.location.href,
      title: document.title,
      truncated,
      text: truncated ? raw.slice(0, maxLength) + '\n...[truncated]' : raw,
    };
  }

  async function uploadFile({
    ref,
    coordinate,
    imageBase64,
    filename = 'upload.png',
    mimeType = 'image/png',
    theme,
  }) {
    if (!imageBase64) return { error: 'Missing file data (imageBase64 or filePath).' };

    const binaryStr = atob(imageBase64);
    const bytes = new Uint8Array(binaryStr.length);
    for (let i = 0; i < binaryStr.length; i++) {
      bytes[i] = binaryStr.charCodeAt(i);
    }
    const file = new File([bytes], filename, { type: mimeType });
    const dt = new DataTransfer();
    dt.items.add(file);

    let target = ref ? resolveRef(ref) : null;
    if (!target && Array.isArray(coordinate)) {
      target = document.elementFromPoint(coordinate[0], coordinate[1]);
    }
    if (!target) {
      target = document.querySelector('input[type="file"]');
    }
    if (!target) {
      return { error: 'Could not find a file input or drop target element.' };
    }

    const rect = target.getBoundingClientRect();
    await moveCursorTo(
      Math.round(rect.left + rect.width / 2),
      Math.round(rect.top + rect.height / 2),
      `Uploading ${filename}`,
      theme
    );
    highlightElement(target, theme);

    if (target.tagName === 'INPUT' && target.type === 'file') {
      target.files = dt.files;
      target.dispatchEvent(new Event('input', { bubbles: true }));
      target.dispatchEvent(new Event('change', { bubbles: true }));
      return { ok: true, method: 'input_files', filename, size: bytes.length };
    }

    for (const evType of ['dragenter', 'dragover', 'drop']) {
      const ev = new DragEvent(evType, {
        bubbles: true,
        cancelable: true,
        dataTransfer: dt,
      });
      target.dispatchEvent(ev);
    }
    return { ok: true, method: 'drag_drop', filename, size: bytes.length };
  }

  function getRefCenter(ref) {
    const el = resolveRef(ref);
    if (!el) return null;
    el.scrollIntoView({ behavior: 'instant', block: 'center', inline: 'center' });
    const rect = el.getBoundingClientRect();
    return {
      x: Math.round(rect.left + rect.width / 2),
      y: Math.round(rect.top + rect.height / 2),
      rect: { x: rect.left, y: rect.top, width: rect.width, height: rect.height },
      label: getAccessibleName(el) || el.tagName.toLowerCase(),
    };
  }

  async function scrollToRef(ref, theme) {
    const el = resolveRef(ref);
    if (!el) return { error: `Element "${ref}" not found.` };
    el.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'center' });
    await new Promise((r) => setTimeout(r, 220));
    const rect = el.getBoundingClientRect();
    const cx = Math.round(rect.left + rect.width / 2);
    const cy = Math.round(rect.top + rect.height / 2);
    await moveCursorTo(cx, cy, 'Focused', theme);
    highlightElement(el, theme);
    return { ok: true, ref, coordinate: [cx, cy] };
  }

  function syntheticDomAction({ action, x, y, text, scroll_direction, scroll_amount = 3 }) {
    if (action === 'scroll') {
      const step = (scroll_amount || 3) * 120;
      const dx = scroll_direction === 'left' ? -step : scroll_direction === 'right' ? step : 0;
      const dy = scroll_direction === 'up' ? -step : scroll_direction === 'down' ? step : 0;
      const target =
        typeof x === 'number' && typeof y === 'number' ? document.elementFromPoint(x, y) : null;
      if (target && target !== document.body && target !== document.documentElement) {
        let scrollable = target;
        while (scrollable && scrollable !== document.body) {
          const st = window.getComputedStyle(scrollable);
          if (/(auto|scroll)/.test(st.overflowY + st.overflowX) && scrollable.scrollHeight > scrollable.clientHeight) {
            scrollable.scrollBy({ left: dx, top: dy, behavior: 'instant' });
            return { ok: true, scrolled: 'container', dx, dy };
          }
          scrollable = scrollable.parentElement;
        }
      }
      window.scrollBy({ left: dx, top: dy, behavior: 'instant' });
      return { ok: true, scrolled: 'window', dx, dy };
    }

    if (action === 'type') {
      const active = document.activeElement;
      if (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA')) {
        const start = active.selectionStart ?? active.value.length;
        const end = active.selectionEnd ?? active.value.length;
        const nextVal = active.value.slice(0, start) + text + active.value.slice(end);
        const proto = active.tagName === 'INPUT' ? HTMLInputElement.prototype : HTMLTextAreaElement.prototype;
        const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
        if (setter) setter.call(active, nextVal);
        else active.value = nextVal;
        active.dispatchEvent(new Event('input', { bubbles: true }));
        return { ok: true, typed: text.length };
      }
      document.execCommand('insertText', false, text);
      return { ok: true, typed: text.length };
    }

    if (action === 'key') {
      const active = document.activeElement || document.body;
      const key = text || 'Enter';
      for (const type of ['keydown', 'keypress', 'keyup']) {
        active.dispatchEvent(new KeyboardEvent(type, { key, bubbles: true, cancelable: true }));
      }
      if (key === 'Enter' && active.form) {
        active.form.requestSubmit ? active.form.requestSubmit() : active.form.submit();
      }
      return { ok: true, key };
    }

    const target = document.elementFromPoint(x, y);
    if (!target) return { error: `No element at (${x}, ${y})` };

    const opts = { bubbles: true, cancelable: true, clientX: x, clientY: y, view: window };
    if (action === 'hover') {
      target.dispatchEvent(new MouseEvent('mouseover', opts));
      target.dispatchEvent(new MouseEvent('mousemove', opts));
      return { ok: true };
    }

    if (action === 'right_click') {
      target.dispatchEvent(new MouseEvent('contextmenu', { ...opts, button: 2 }));
      return { ok: true };
    }

    target.focus?.();
    target.dispatchEvent(new MouseEvent('mousedown', opts));
    target.dispatchEvent(new MouseEvent('mouseup', opts));
    target.dispatchEvent(new MouseEvent('click', opts));
    if (action === 'double_click') {
      target.dispatchEvent(new MouseEvent('dblclick', opts));
    }
    return { ok: true, tag: target.tagName };
  }

  // ---------------------------------------------------------------------------
  // 4. Active Control Overlay + Animated AI Cursor (Shadow DOM)
  // ---------------------------------------------------------------------------
  let overlayHost = null;
  let overlayRoot = null;
  let borderEl = null;
  let shimmerEl = null;
  let scanEl = null;
  let pillEl = null;
  let pillTitleEl = null;
  let pillSubEl = null;
  let spinnerEl = null;
  let pauseBtnEl = null;
  let cursorEl = null;
  let cursorSvgEl = null;
  let cursorTagEl = null;
  let isPaused = false;
  let currentTheme = 'antigravity';
  let cursorPos = {
    x: Math.round(window.innerWidth * 0.5),
    y: Math.round(window.innerHeight * 0.45),
  };
  let cursorVisible = false;

  function ensureOverlay(theme = currentTheme) {
    currentTheme = theme || currentTheme || 'antigravity';
    if (overlayHost && overlayHost.isConnected) {
      overlayHost.dataset.theme = currentTheme;
      return;
    }

    overlayHost = document.createElement('div');
    overlayHost.id = 'antigravity-chrome-overlay';
    overlayHost.dataset.theme = currentTheme;
    overlayHost.style.cssText =
      'position:fixed;inset:0;z-index:2147483647;pointer-events:none;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Inter,sans-serif;';

    overlayRoot = overlayHost.attachShadow({ mode: 'open' });
    overlayRoot.innerHTML = `
      <style>
        :host {
          --ag-accent: #3186ff;
          --ag-accent-2: #8ab4f8;
          --ag-accent-soft: rgba(49, 134, 255, 0.22);
          --ag-accent-bloom: rgba(49, 134, 255, 0.38);
          --ag-pill-bg: rgba(18, 19, 23, 0.90);
          --ag-cursor-fill: #3186ff;
          --ag-cursor-tint: rgba(49, 134, 255, 0.15);
        }
        :host([data-theme="graphite"]) {
          --ag-accent: #8ab4f8;
          --ag-accent-2: #e6eaf0;
          --ag-accent-soft: rgba(138, 180, 248, 0.20);
          --ag-accent-bloom: rgba(138, 180, 248, 0.34);
          --ag-pill-bg: rgba(18, 19, 23, 0.92);
          --ag-cursor-fill: #212226;
          --ag-cursor-tint: rgba(230, 234, 240, 0.12);
        }

        /* Ambient Viewport Aura */
        .ag-border {
          position: fixed;
          inset: 0;
          pointer-events: none;
          opacity: 0;
          transition: opacity 280ms cubic-bezier(0.22, 1, 0.36, 1);
          box-shadow:
            inset 0 0 0 2.5px var(--ag-accent),
            inset 0 0 22px 2px var(--ag-accent-soft),
            inset 0 0 56px 0px var(--ag-accent-soft);
          animation: agAmbientBreath 2.8s ease-in-out infinite;
        }
        .ag-border.active { opacity: 1; }
        .ag-border.paused {
          animation: none;
          box-shadow:
            inset 0 0 0 2.5px #d4a72c,
            inset 0 0 18px 2px rgba(212, 167, 44, 0.22);
        }
        @keyframes agAmbientBreath {
          0%, 100% {
            box-shadow:
              inset 0 0 0 2px var(--ag-accent),
              inset 0 0 18px 2px var(--ag-accent-soft),
              inset 0 0 44px 0px var(--ag-accent-soft);
          }
          50% {
            box-shadow:
              inset 0 0 0 3px var(--ag-accent),
              inset 0 0 30px 4px var(--ag-accent-bloom),
              inset 0 0 68px 2px var(--ag-accent-soft);
          }
        }

        /* Hairline Top Working Progress Line */
        .ag-shimmer {
          position: fixed;
          top: 0;
          left: 0;
          right: 0;
          height: 2.5px;
          opacity: 0;
          pointer-events: none;
          background: linear-gradient(
            90deg,
            transparent 0%,
            var(--ag-accent) 45%,
            rgba(255, 255, 255, 0.72) 50%,
            var(--ag-accent) 55%,
            transparent 100%
          );
          background-size: 200% 100%;
          transition: opacity 240ms ease;
          animation: agShimmerMove 1.5s ease-in-out infinite;
        }
        .ag-shimmer.active { opacity: 0.95; }
        @keyframes agShimmerMove {
          0% { background-position: 180% 0; }
          100% { background-position: -180% 0; }
        }

        /* Subtle Page Scan Wash */
        .ag-scan {
          position: fixed;
          left: 0;
          right: 0;
          top: -96px;
          height: 96px;
          pointer-events: none;
          opacity: 0;
          background: linear-gradient(180deg, transparent, var(--ag-accent-soft), transparent);
        }
        .ag-scan.sweeping {
          animation: agScanSweep 680ms cubic-bezier(0.22, 1, 0.36, 1) forwards;
        }
        @keyframes agScanSweep {
          0% { opacity: 0.75; transform: translateY(0); }
          100% { opacity: 0; transform: translateY(calc(100vh + 120px)); }
        }

        /* Precision Vector AI Cursor */
        .ag-cursor {
          position: fixed;
          top: 0;
          left: 0;
          pointer-events: none;
          opacity: 0;
          will-change: transform, opacity;
          transition: opacity 180ms ease;
          z-index: 4;
        }
        .ag-cursor.visible { opacity: 1; }
        .ag-cursor-halo { display: none; }

        .ag-cursor-svg {
          position: relative;
          display: block;
          width: 24px;
          height: 24px;
          transform-origin: 2px 2px;
          filter: drop-shadow(0 2px 6px rgba(0, 0, 0, 0.36));
          transition: transform 90ms cubic-bezier(0.2, 0.9, 0.2, 1);
        }
        .ag-cursor-svg.clicking {
          transform: scale(0.84) rotate(-4deg);
        }

        .ag-cursor-tag {
          position: absolute;
          top: 19px;
          left: 15px;
          display: inline-flex;
          align-items: center;
          gap: 5px;
          padding: 3px 8px;
          border-radius: 6px;
          background: var(--ag-cursor-fill);
          color: #ffffff;
          font-size: 11px;
          font-weight: 600;
          letter-spacing: -0.01em;
          white-space: nowrap;
          box-shadow: 0 3px 10px rgba(0, 0, 0, 0.26), 0 0 0 1px rgba(255, 255, 255, 0.22);
        }

        /* Frosted Glass Floating Capsule */
        .ag-pill {
          position: fixed;
          bottom: 20px;
          left: 50%;
          transform: translateX(-50%) translateY(18px);
          opacity: 0;
          pointer-events: auto;
          display: flex;
          align-items: center;
          gap: 10px;
          padding: 7px 8px 7px 13px;
          border-radius: 999px;
          background: var(--ag-pill-bg);
          backdrop-filter: blur(20px) saturate(160%);
          -webkit-backdrop-filter: blur(20px) saturate(160%);
          color: #f3f2ee;
          font-size: 12.5px;
          border: 1px solid rgba(255, 255, 255, 0.12);
          box-shadow:
            0 12px 32px rgba(0, 0, 0, 0.36),
            0 1px 2px rgba(0, 0, 0, 0.25);
          transition: opacity 200ms ease, transform 240ms cubic-bezier(0.22, 1, 0.36, 1);
          z-index: 5;
        }
        .ag-pill.active {
          opacity: 1;
          transform: translateX(-50%) translateY(0);
        }

        .ag-spinner {
          width: 15px;
          height: 15px;
          border-radius: 50%;
          border: 1.8px solid rgba(255, 255, 255, 0.16);
          border-top-color: var(--ag-accent);
          animation: agSpin 0.8s linear infinite;
          flex-shrink: 0;
        }
        .ag-spinner.idle { animation-duration: 2s; }
        .ag-spinner.paused { animation: none; border-color: #d4a72c; }
        @keyframes agSpin { to { transform: rotate(360deg); } }

        .ag-pill-copy {
          display: flex;
          align-items: baseline;
          gap: 7px;
          min-width: 0;
          max-width: 340px;
        }
        .ag-pill-title {
          font-weight: 600;
          font-size: 12.5px;
          letter-spacing: -0.01em;
          white-space: nowrap;
        }
        .ag-pill-sub {
          font-size: 11.5px;
          color: rgba(243, 242, 238, 0.62);
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
        }

        .ag-btn {
          border: none;
          border-radius: 999px;
          padding: 5px 11px;
          font-size: 11.5px;
          font-weight: 600;
          letter-spacing: -0.01em;
          cursor: pointer;
          transition: background 120ms ease, transform 90ms ease;
          flex-shrink: 0;
        }
        .ag-btn:active { transform: scale(0.96); }
        .ag-btn-pause {
          background: rgba(255, 255, 255, 0.10);
          color: #f3f2ee;
        }
        .ag-btn-pause:hover { background: rgba(255, 255, 255, 0.16); }
        .ag-btn-stop {
          background: #fc413d;
          color: #ffffff;
        }
        .ag-btn-stop:hover { background: #e33531; }

        /* Clean Restrained Click Ripple */
        .ag-ripple {
          position: fixed;
          width: 20px;
          height: 20px;
          border-radius: 50%;
          border: 2px solid var(--ag-accent);
          background: var(--ag-cursor-tint);
          transform: translate(-50%, -50%) scale(0.35);
          pointer-events: none;
          animation: agRippleOut 460ms cubic-bezier(0.16, 1, 0.3, 1) forwards;
          z-index: 3;
        }
        .ag-ripple-2 { display: none; }
        @keyframes agRippleOut {
          0% { opacity: 0.9; transform: translate(-50%, -50%) scale(0.35); }
          100% { opacity: 0; transform: translate(-50%, -50%) scale(2.15); }
        }

        /* Crisp Element Focus Outline */
        .ag-box {
          position: fixed;
          border: 1.5px solid var(--ag-accent);
          background: var(--ag-cursor-tint);
          border-radius: 6px;
          pointer-events: none;
          transition: opacity 400ms ease;
          z-index: 2;
        }

        .ag-scroll-badge {
          position: fixed;
          transform: translate(-50%, -50%);
          padding: 4px 9px;
          border-radius: 999px;
          background: var(--ag-pill-bg);
          color: #f3f2ee;
          border: 1px solid rgba(255, 255, 255, 0.14);
          font-size: 11px;
          font-weight: 600;
          pointer-events: none;
          animation: agFadeUp 580ms ease forwards;
          z-index: 4;
        }
        @keyframes agFadeUp {
          0% { opacity: 1; transform: translate(-50%, -50%) scale(0.95); }
          100% { opacity: 0; transform: translate(-50%, -72%) scale(1.02); }
        }
      </style>

      <div class="ag-border"></div>
      <div class="ag-shimmer"></div>
      <div class="ag-scan"></div>

      <div class="ag-cursor">
        <div class="ag-cursor-halo"></div>
        <svg class="ag-cursor-svg" viewBox="0 0 28 28" fill="none" xmlns="http://www.w3.org/2000/svg">
          <path
            d="M3.5 2.5L23.5 11.2L14.5 14.3L11.4 23.3L3.5 2.5Z"
            fill="var(--ag-cursor-fill)"
            stroke="#ffffff"
            stroke-width="2"
            stroke-linejoin="round"
          />
        </svg>
        <div class="ag-cursor-tag">Antigravity</div>
      </div>

      <div class="ag-pill">
        <div class="ag-spinner"></div>
        <div class="ag-pill-copy">
          <div class="ag-pill-title">Antigravity is working</div>
          <div class="ag-pill-sub">Controlling this tab</div>
        </div>
        <button class="ag-btn ag-btn-pause" type="button">Pause</button>
        <button class="ag-btn ag-btn-stop" type="button">Stop</button>
      </div>
    `;

    borderEl = overlayRoot.querySelector('.ag-border');
    shimmerEl = overlayRoot.querySelector('.ag-shimmer');
    scanEl = overlayRoot.querySelector('.ag-scan');
    pillEl = overlayRoot.querySelector('.ag-pill');
    pillTitleEl = overlayRoot.querySelector('.ag-pill-title');
    pillSubEl = overlayRoot.querySelector('.ag-pill-sub');
    spinnerEl = overlayRoot.querySelector('.ag-spinner');
    pauseBtnEl = overlayRoot.querySelector('.ag-btn-pause');
    cursorEl = overlayRoot.querySelector('.ag-cursor');
    cursorSvgEl = overlayRoot.querySelector('.ag-cursor-svg');
    cursorTagEl = overlayRoot.querySelector('.ag-cursor-tag');
    const stopBtn = overlayRoot.querySelector('.ag-btn-stop');

    cursorEl.style.transform = `translate3d(${cursorPos.x}px, ${cursorPos.y}px, 0)`;

    pauseBtnEl.addEventListener('click', (e) => {
      e.stopPropagation();
      isPaused = !isPaused;
      pauseBtnEl.textContent = isPaused ? 'Resume' : 'Pause';
      borderEl.classList.toggle('paused', isPaused);
      spinnerEl.classList.toggle('paused', isPaused);
      pillTitleEl.textContent = isPaused ? 'Antigravity paused' : 'Antigravity is working';
      chrome.runtime.sendMessage({ type: isPaused ? 'USER_PAUSE_AGENT' : 'USER_RESUME_AGENT' });
    });

    stopBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      hideActiveOverlay();
      chrome.runtime.sendMessage({ type: 'USER_STOP_AGENT' });
    });

    (document.documentElement || document.body).appendChild(overlayHost);
  }

  function setWorkingState({
    active = true,
    busy = true,
    paused = false,
    title = 'Antigravity is working',
    subtitle = '',
    theme = currentTheme,
    showCursor = true,
    cursor = null,
  } = {}) {
    if (!active) {
      hideActiveOverlay();
      return;
    }
    ensureOverlay(theme);
    isPaused = Boolean(paused);

    borderEl.classList.add('active');
    borderEl.classList.toggle('paused', isPaused);
    shimmerEl.classList.toggle('active', busy && !isPaused);
    pillEl.classList.add('active');

    spinnerEl.classList.toggle('paused', isPaused);
    spinnerEl.classList.toggle('idle', !busy && !isPaused);

    pillTitleEl.textContent = isPaused ? 'Antigravity paused' : title || 'Antigravity is working';
    pillSubEl.textContent = subtitle || (busy ? 'Executing action…' : 'Thinking next step…');
    pauseBtnEl.textContent = isPaused ? 'Resume' : 'Pause';

    if (showCursor) {
      if (Array.isArray(cursor) && cursor.length === 2) {
        cursorPos = { x: cursor[0], y: cursor[1] };
        cursorEl.style.transition = 'opacity 200ms ease';
        cursorEl.style.transform = `translate3d(${cursorPos.x}px, ${cursorPos.y}px, 0)`;
      }
      cursorEl.classList.add('visible');
      cursorVisible = true;
    }
  }

  function hideActiveOverlay() {
    isPaused = false;
    cursorVisible = false;
    if (borderEl) borderEl.classList.remove('active', 'paused');
    if (shimmerEl) shimmerEl.classList.remove('active');
    if (pillEl) pillEl.classList.remove('active');
    if (cursorEl) cursorEl.classList.remove('visible');
    if (pauseBtnEl) pauseBtnEl.textContent = 'Pause';
  }

  function moveCursorTo(x, y, tagLabel = 'Antigravity', theme = currentTheme, maxMs = null) {
    ensureOverlay(theme);
    const targetX = Math.max(2, Math.min(window.innerWidth - 4, Math.round(x)));
    const targetY = Math.max(2, Math.min(window.innerHeight - 4, Math.round(y)));

    const dist = Math.hypot(targetX - cursorPos.x, targetY - cursorPos.y);
    const computedMs = cursorVisible
      ? Math.max(95, Math.min(185, Math.round(75 + dist * 0.16)))
      : 110;
    const durationMs = maxMs !== null ? Math.min(maxMs, computedMs) : computedMs;

    cursorTagEl.textContent = tagLabel || 'Antigravity';

    // If cursor wasn't visible yet, start slightly offset so you see it glide in smoothly
    if (!cursorVisible) {
      cursorPos = {
        x: Math.round(window.innerWidth * 0.5),
        y: Math.round(window.innerHeight * 0.5),
      };
      cursorEl.style.transition = 'none';
      cursorEl.style.transform = `translate3d(${cursorPos.x}px, ${cursorPos.y}px, 0)`;
      void cursorEl.offsetWidth;
      cursorEl.classList.add('visible');
      cursorVisible = true;
    }

    cursorEl.style.transition = `transform ${durationMs}ms cubic-bezier(0.22, 1, 0.36, 1), opacity 160ms ease`;
    cursorEl.style.transform = `translate3d(${targetX}px, ${targetY}px, 0)`;
    cursorPos = { x: targetX, y: targetY };

    return new Promise((resolve) => setTimeout(resolve, durationMs + 10));
  }

  function showClickRipple(x, y, theme = currentTheme) {
    ensureOverlay(theme);
    if (cursorSvgEl) {
      cursorSvgEl.classList.add('clicking');
      setTimeout(() => cursorSvgEl.classList.remove('clicking'), 150);
    }

    for (const cls of ['ag-ripple', 'ag-ripple-2']) {
      const ring = document.createElement('div');
      ring.className = cls;
      ring.style.left = `${x}px`;
      ring.style.top = `${y}px`;
      overlayRoot.appendChild(ring);
      setTimeout(() => ring.remove(), 760);
    }
  }

  function triggerScanEffect(theme = currentTheme) {
    ensureOverlay(theme);
    scanEl.classList.remove('sweeping');
    void scanEl.offsetWidth;
    scanEl.classList.add('sweeping');
    if (cursorTagEl) cursorTagEl.textContent = 'Reading page…';
  }

  function triggerScrollEffect(x, y, direction, theme = currentTheme) {
    ensureOverlay(theme);
    const arrowMap = { up: '↑ Scrolling up', down: '↓ Scrolling down', left: '← Left', right: '→ Right' };
    const badge = document.createElement('div');
    badge.className = 'ag-scroll-badge';
    badge.textContent = arrowMap[direction] || 'Scrolling';
    badge.style.left = `${x}px`;
    badge.style.top = `${y}px`;
    overlayRoot.appendChild(badge);
    setTimeout(() => badge.remove(), 700);
  }

  function highlightElement(el, theme = currentTheme) {
    if (!el || !el.getBoundingClientRect) return;
    ensureOverlay(theme);
    const rect = el.getBoundingClientRect();
    const box = document.createElement('div');
    box.className = 'ag-box';
    box.style.left = `${Math.max(0, rect.left - 3)}px`;
    box.style.top = `${Math.max(0, rect.top - 3)}px`;
    box.style.width = `${rect.width + 6}px`;
    box.style.height = `${rect.height + 6}px`;
    overlayRoot.appendChild(box);
    setTimeout(() => {
      box.style.opacity = '0';
      setTimeout(() => box.remove(), 460);
    }, 900);
  }

  async function runVisualCursorDemo(theme = currentTheme) {
    setWorkingState({
      active: true,
      busy: true,
      title: 'Antigravity is working',
      subtitle: 'Previewing AI cursor & glowing border…',
      theme,
    });
    triggerScanEffect(theme);
    await new Promise((r) => setTimeout(r, 350));

    const w = window.innerWidth;
    const h = window.innerHeight;
    const waypoints = [
      [Math.round(w * 0.32), Math.round(h * 0.30), 'Inspecting UI'],
      [Math.round(w * 0.64), Math.round(h * 0.42), 'Clicking target'],
      [Math.round(w * 0.48), Math.round(h * 0.62), 'Done'],
    ];

    for (const [wx, wy, lbl] of waypoints) {
      await moveCursorTo(wx, wy, lbl, theme);
      showClickRipple(wx, wy, theme);
      await new Promise((r) => setTimeout(r, 260));
    }

    setWorkingState({
      active: true,
      busy: false,
      title: 'Antigravity preview complete',
      subtitle: 'Click Stop anytime to take over',
      theme,
    });
    await new Promise((r) => setTimeout(r, 2200));
    hideActiveOverlay();
    return { ok: true };
  }

  // ---------------------------------------------------------------------------
  // 5. Interactive Workflow Recorder ("Teach Antigravity")
  // ---------------------------------------------------------------------------
  let isRecordingWorkflow = false;

  function describeTarget(el) {
    if (!el || el.nodeType !== 1) return 'element';
    const role = getRole(el);
    const name = getAccessibleName(el);
    return name ? `${role} "${name.slice(0, 60)}"` : `${el.tagName.toLowerCase()} [${role}]`;
  }

  function onRecordClick(e) {
    if (!isRecordingWorkflow) return;
    if (e.target && e.target.closest?.('#antigravity-chrome-overlay')) return;
    chrome.runtime.sendMessage({
      type: 'WORKFLOW_RECORD_STEP',
      step: {
        kind: 'click',
        url: window.location.href,
        target: describeTarget(e.target),
        coordinate: [Math.round(e.clientX), Math.round(e.clientY)],
        timestamp: Date.now(),
      },
    });
  }

  function onRecordChange(e) {
    if (!isRecordingWorkflow) return;
    const el = e.target;
    if (!el || !['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName)) return;
    const isPassword = el.tagName === 'INPUT' && (el.type || '').toLowerCase() === 'password';
    chrome.runtime.sendMessage({
      type: 'WORKFLOW_RECORD_STEP',
      step: {
        kind: 'input',
        url: window.location.href,
        target: describeTarget(el),
        value: isPassword ? '<redacted-password>' : String(el.value || '').slice(0, 120),
        timestamp: Date.now(),
      },
    });
  }

  function setWorkflowRecording(enabled) {
    if (enabled === isRecordingWorkflow) return;
    isRecordingWorkflow = enabled;
    if (enabled) {
      document.addEventListener('click', onRecordClick, true);
      document.addEventListener('change', onRecordChange, true);
      setWorkingState({
        active: true,
        busy: true,
        title: 'Recording workflow…',
        subtitle: 'Perform your clicks & inputs normally',
        theme: 'antigravity',
        showCursor: false,
      });
    } else {
      document.removeEventListener('click', onRecordClick, true);
      document.removeEventListener('change', onRecordChange, true);
      hideActiveOverlay();
    }
  }

  // ---------------------------------------------------------------------------
  // 6. Message Router from Background Service Worker
  // ---------------------------------------------------------------------------
  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || !msg.type) return false;

    const handleAsync = async () => {
      switch (msg.type) {
        case 'PING_CONTENT':
          return { ok: true, url: window.location.href };

        case 'READ_PAGE':
          return readPage(msg.args);

        case 'FIND_ELEMENTS':
          return findElements(msg.args);

        case 'FORM_INPUT':
          return setFormInput({ ...msg.args, theme: msg.theme });

        case 'FILL_FORM':
          return fillFormBatch({ ...msg.args, theme: msg.theme });

        case 'GET_PAGE_TEXT':
          return getPageText(msg.args);

        case 'UPLOAD_FILE':
          return uploadFile({ ...msg.args, theme: msg.theme });

        case 'GET_REF_CENTER': {
          const info = getRefCenter(msg.ref);
          return info || { error: `Element "${msg.ref}" not found.` };
        }

        case 'SCROLL_TO_REF':
          return scrollToRef(msg.ref, msg.theme);

        case 'SYNTHETIC_DOM_ACTION':
          return syntheticDomAction(msg.args);

        case 'SET_WORKING_STATE':
          setWorkingState(msg);
          return { ok: true };

        case 'OVERLAY_HIDE':
          hideActiveOverlay();
          return { ok: true };

        case 'CURSOR_MOVE':
          await moveCursorTo(msg.x, msg.y, msg.label, msg.theme);
          return { ok: true, cursor: [cursorPos.x, cursorPos.y] };

        case 'CURSOR_CLICK':
          showClickRipple(msg.x, msg.y, msg.theme);
          return { ok: true };

        case 'OVERLAY_SCAN':
          triggerScanEffect(msg.theme);
          return { ok: true };

        case 'OVERLAY_SCROLL':
          triggerScrollEffect(msg.x, msg.y, msg.direction, msg.theme);
          return { ok: true };

        case 'RUN_CURSOR_DEMO':
          return runVisualCursorDemo(msg.theme);

        case 'SET_WORKFLOW_RECORDING':
          setWorkflowRecording(Boolean(msg.enabled));
          return { ok: true };

        case 'GET_VIEWPORT_METRICS':
          return {
            width: window.innerWidth,
            height: window.innerHeight,
            dpr: window.devicePixelRatio || 1,
            url: window.location.href,
            title: document.title,
          };

        case 'CHECK_WAIT_CONDITION': {
          const { text, selector, urlContains } = msg.args || {};
          if (urlContains && !window.location.href.toLowerCase().includes(String(urlContains).toLowerCase())) {
            return { matched: false };
          }
          if (selector) {
            const el = document.querySelector(selector);
            if (!el || !getVisibleStyleAndRect(el)) return { matched: false };
          }
          if (text) {
            const bodyText = (document.body?.innerText || '').toLowerCase();
            if (!bodyText.includes(String(text).toLowerCase())) return { matched: false };
          }
          return { matched: true, url: window.location.href, title: document.title };
        }

        default:
          return null;
      }
    };

    handleAsync()
      .then((res) => {
        if (res !== null) sendResponse(res);
      })
      .catch((err) => {
        sendResponse({ error: err.message || String(err) });
      });

    return true;
  });
})();
