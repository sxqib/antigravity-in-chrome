/**
 * Antigravity in Chrome — Multi-Browser / Multi-Profile Local Bridge Hub.
 *
 * Supports:
 *  1. Multiple simultaneous Chrome profiles & Chromium browsers (Chrome, Brave,
 *     Edge, Arc, Vivaldi, etc.) connected at once, each keyed by its persistent
 *     per-profile `instanceId` and human-readable `profileName` + `browser`.
 *  2. Switching active target browser via `switch_browser`, or routing any call
 *     to a specific profile via optional `browserId`.
 *  3. Primary Hub mode (localhost WebSocket + Native Messaging IPC pipe) AND
 *     Secondary Client mode so multiple Antigravity sessions share the same hub.
 */

import net from 'node:net';
import os from 'node:os';
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { LocalWSServer } from './ws-server.mjs';

export const DEFAULT_PORT = Number(process.env.ANTIGRAVITY_CHROME_PORT || 17392);
export const AUTH_TOKEN = process.env.ANTIGRAVITY_CHROME_TOKEN || '';

export function getPipePath() {
  const user = (os.userInfo().username || 'default').replace(/[^a-zA-Z0-9_-]/g, '_');
  if (process.platform === 'win32') {
    return `\\\\.\\pipe\\antigravity-chrome-bridge-${user}`;
  }
  return path.join(os.tmpdir(), `antigravity-chrome-bridge-${user}.sock`);
}

function inferMimeType(filename) {
  const ext = path.extname(filename || '').toLowerCase();
  const map = {
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.gif': 'image/gif',
    '.webp': 'image/webp',
    '.svg': 'image/svg+xml',
    '.pdf': 'application/pdf',
    '.txt': 'text/plain',
    '.json': 'application/json',
    '.csv': 'text/csv',
  };
  return map[ext] || 'application/octet-stream';
}

export class BridgeHub {
  constructor({ port = DEFAULT_PORT, authToken = AUTH_TOKEN, enablePipe = true } = {}) {
    this.port = port;
    this.authToken = authToken;
    this.enablePipe = enablePipe;

    this.mode = 'idle'; // 'hub' | 'client'
    this.wsServer = null;
    this.pipeServer = null;

    // Connected browser/profile transports: instanceId -> { transport, meta }
    this.browsers = new Map();
    this.activeBrowserId = null;

    // Pending tool calls keyed by requestId -> { resolve, reject, timer, clientConn?, browserId? }
    this.pending = new Map();

    // Secondary MCP client connections (when running in 'hub' mode)
    this.clients = new Set();

    // WebSocket to primary hub (when running in 'client' mode)
    this.upstreamWs = null;
    this._reconnectTimer = null;
    this._pingTimer = null;
    this._closed = false;
  }

  log(...args) {
    console.error('[antigravity-chrome-bridge]', ...args);
  }

  listConnectedBrowsers() {
    const out = [];
    for (const [id, entry] of this.browsers.entries()) {
      out.push({
        browserId: id,
        browser: entry.meta.browser || 'Chrome',
        profileName: entry.meta.profileName || 'Default',
        transport: entry.meta.transport || 'websocket',
        permissionMode: entry.meta.permissionMode || 'autonomous',
        extensionVersion: entry.meta.extensionVersion || '1.0.0',
        active: id === this.activeBrowserId,
        connectedAt: entry.meta.connectedAt,
      });
    }
    return out;
  }

  isExtensionConnected() {
    if (this.mode === 'hub') {
      return this.browsers.size > 0;
    }
    return Boolean(this.upstreamWs && this.upstreamWs.readyState === WebSocket.OPEN);
  }

  resolveBrowserEntry(requestedId) {
    if (this.browsers.size === 0) return null;

    if (requestedId) {
      // 1. Exact ID match
      if (this.browsers.has(requestedId)) {
        return { id: requestedId, ...this.browsers.get(requestedId) };
      }
      // 2. Case-insensitive fuzzy match on profileName or browser name
      const needle = String(requestedId).trim().toLowerCase();
      for (const [id, entry] of this.browsers.entries()) {
        const label = `${entry.meta.browser || ''} ${entry.meta.profileName || ''}`.toLowerCase();
        if (
          (entry.meta.profileName || '').toLowerCase() === needle ||
          (entry.meta.browser || '').toLowerCase() === needle ||
          label.includes(needle)
        ) {
          return { id, ...entry };
        }
      }
      return null;
    }

    if (this.activeBrowserId && this.browsers.has(this.activeBrowserId)) {
      return { id: this.activeBrowserId, ...this.browsers.get(this.activeBrowserId) };
    }

    const firstKey = this.browsers.keys().next().value;
    if (firstKey) {
      this.activeBrowserId = firstKey;
      return { id: firstKey, ...this.browsers.get(firstKey) };
    }
    return null;
  }

  async start() {
    try {
      await this._startHub();
    } catch (err) {
      if (err && err.code === 'EADDRINUSE') {
        this.log(`Port ${this.port} already active; joining existing bridge hub as client.`);
        await this._startClient();
      } else {
        throw err;
      }
    }
  }

  async _startHub() {
    this.wsServer = new LocalWSServer({
      host: '127.0.0.1',
      port: this.port,
      healthHandler: () => ({
        ok: true,
        name: 'antigravity-in-chrome',
        version: '1.0.0',
        mode: this.mode,
        extensionConnected: this.browsers.size > 0,
        activeBrowserId: this.activeBrowserId,
        connectedBrowsers: this.listConnectedBrowsers(),
        mcpClients: this.clients.size + 1,
      }),
    });

    this.wsServer.on('connection', (conn, req) => this._handleWSConnection(conn, req));
    await this.wsServer.listen();
    this.port = this.wsServer.port;
    this.mode = 'hub';
    this.log(`Bridge hub listening on ws://127.0.0.1:${this.port}`);

    if (this.enablePipe) {
      await this._startPipeServer();
    }

    this._pingTimer = setInterval(() => {
      for (const entry of this.browsers.values()) {
        if (entry.transport.kind === 'ws') {
          entry.transport.conn.ping('hb');
        }
      }
    }, 20000);
    this._pingTimer.unref();
  }

  async _startPipeServer() {
    const pipePath = getPipePath();
    if (process.platform !== 'win32') {
      try {
        await fs.unlink(pipePath);
      } catch {
        // ignore
      }
    }

    this.pipeServer = net.createServer((socket) => {
      this.log('Native Messaging Host connected via local IPC pipe');
      let buf = '';
      const tempId = `native-${crypto.randomBytes(4).toString('hex')}`;
      const transport = {
        kind: 'pipe',
        socket,
        instanceId: tempId,
        send: (obj) => {
          if (!socket.destroyed) {
            socket.write(JSON.stringify(obj) + '\n');
          }
        },
        close: () => socket.destroy(),
      };

      this._registerTransport(tempId, transport, { transport: 'native-messaging' });

      socket.on('data', (chunk) => {
        buf += chunk.toString('utf8');
        let idx;
        while ((idx = buf.indexOf('\n')) !== -1) {
          const line = buf.slice(0, idx).trim();
          buf = buf.slice(idx + 1);
          if (!line) continue;
          try {
            const msg = JSON.parse(line);
            this._handleExtensionMessage(transport, msg);
          } catch (e) {
            this.log('Invalid JSON from native host pipe:', e.message);
          }
        }
      });

      socket.on('close', () => {
        this._unregisterTransport(transport, 'Chrome extension disconnected (Native Messaging Host closed).');
      });

      socket.on('error', (err) => {
        this.log('Pipe socket error:', err.message);
      });
    });

    await new Promise((resolve) => {
      this.pipeServer.once('error', (err) => {
        this.log('Could not bind local IPC pipe (WebSocket bridge still active):', err.message);
        this.pipeServer = null;
        resolve();
      });
      this.pipeServer.listen(pipePath, () => {
        this.log(`Local IPC pipe listening at ${pipePath}`);
        resolve();
      });
    });
  }

  _handleWSConnection(conn, req) {
    const parsedUrl = new URL(req.url || '/', `http://127.0.0.1:${this.port}`);
    const reqToken = parsedUrl.searchParams.get('token') || req.headers['x-antigravity-token'] || '';

    if (this.authToken && reqToken !== this.authToken) {
      conn.close(4001, 'Unauthorized: invalid bridge token');
      return;
    }

    if (parsedUrl.pathname === '/client') {
      this.clients.add(conn);
      conn.on('message', (raw) => this._handleClientMessage(conn, raw));
      conn.on('close', () => this.clients.delete(conn));
      conn.sendJson({
        type: 'hub_ready',
        extensionConnected: this.browsers.size > 0,
        connectedBrowsers: this.listConnectedBrowsers(),
      });
      return;
    }

    // Default path (/ or /extension): Chrome / Brave / Edge / Arc extension instance
    const tempId = `ws-${crypto.randomBytes(4).toString('hex')}`;
    const transport = {
      kind: 'ws',
      conn,
      instanceId: tempId,
      send: (obj) => conn.sendJson(obj),
      close: () => conn.close(1000, 'Replaced by reconnecting instance'),
    };

    this._registerTransport(tempId, transport, { transport: 'websocket' });

    conn.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw);
        this._handleExtensionMessage(transport, msg);
      } catch (e) {
        this.log('Invalid JSON from extension:', e.message);
      }
    });

    conn.on('close', () => {
      this._unregisterTransport(transport, 'Chrome extension disconnected during tool call.');
    });
  }

  _registerTransport(id, transport, meta) {
    const existing = this.browsers.get(id);
    if (existing && existing.transport !== transport) {
      try {
        existing.transport.close();
      } catch {
        // ignore
      }
    }

    transport.instanceId = id;
    this.browsers.set(id, {
      transport,
      meta: {
        browser: 'Chrome',
        profileName: 'Default',
        ...meta,
        connectedAt: new Date().toISOString(),
      },
    });

    if (!this.activeBrowserId || !this.browsers.has(this.activeBrowserId)) {
      this.activeBrowserId = id;
    }

    this.log(`Extension connected [${id}] via ${meta.transport} (total: ${this.browsers.size})`);
    transport.send({
      type: 'welcome',
      server: 'antigravity-in-chrome',
      version: '1.0.0',
      assignedId: id,
      timestamp: Date.now(),
    });
  }

  _unregisterTransport(transport, reason) {
    const id = transport.instanceId;
    const entry = this.browsers.get(id);
    if (!entry || entry.transport !== transport) return;

    this.browsers.delete(id);
    this.log(`Extension disconnected [${id}] (remaining: ${this.browsers.size})`);

    if (this.activeBrowserId === id) {
      this.activeBrowserId = this.browsers.keys().next().value || null;
    }

    // Reject only pending requests belonging to this disconnected browser instance
    for (const [reqId, pending] of this.pending.entries()) {
      if (pending.browserId !== id) continue;
      clearTimeout(pending.timer);
      this.pending.delete(reqId);
      if (pending.clientConn) {
        pending.clientConn.sendJson({ type: 'tool_result', id: reqId, error: reason });
      } else if (pending.reject) {
        pending.reject(new Error(reason));
      }
    }
  }

  _handleExtensionMessage(transport, msg) {
    if (!msg || typeof msg !== 'object') return;

    if (msg.type === 'hello') {
      const oldId = transport.instanceId;
      const newId = msg.instanceId ? String(msg.instanceId) : oldId;
      const prevEntry = this.browsers.get(oldId);

      // Re-key map entry from temporary connection ID to persistent per-profile instanceId
      if (newId !== oldId) {
        this.browsers.delete(oldId);
        const dup = this.browsers.get(newId);
        if (dup && dup.transport !== transport) {
          try {
            dup.transport.close();
          } catch {
            // ignore
          }
        }
        transport.instanceId = newId;
        if (this.activeBrowserId === oldId) {
          this.activeBrowserId = newId;
        }
      }

      const existingMeta = prevEntry?.meta || { transport: transport.kind, connectedAt: new Date().toISOString() };
      const browserLabel = msg.browser || existingMeta.browser || 'Chrome';
      const defaultProfile =
        msg.profileName ||
        existingMeta.profileName ||
        `Profile ${this.browsers.size + 1}`;

      this.browsers.set(newId, {
        transport,
        meta: {
          ...existingMeta,
          extensionVersion: msg.version || existingMeta.extensionVersion,
          browser: browserLabel,
          profileName: defaultProfile,
          permissionMode: msg.permissionMode || existingMeta.permissionMode,
        },
      });

      if (!this.activeBrowserId || !this.browsers.has(this.activeBrowserId)) {
        this.activeBrowserId = newId;
      }
      return;
    }

    if (msg.type === 'ping') {
      transport.send({ type: 'pong', ts: Date.now() });
      return;
    }

    if (msg.type === 'tool_result' && msg.id) {
      const entry = this.pending.get(msg.id);
      if (!entry) return;
      clearTimeout(entry.timer);
      this.pending.delete(msg.id);

      if (entry.clientConn) {
        entry.clientConn.sendJson(msg);
      } else if (msg.error) {
        entry.reject(new Error(msg.error));
      } else {
        entry.resolve(msg.result);
      }
    }
  }

  _handleSwitchBrowserLocal(args = {}) {
    const list = this.listConnectedBrowsers();
    if (!args.browserId) {
      return {
        ok: true,
        activeBrowserId: this.activeBrowserId,
        connectedBrowsers: list,
      };
    }

    const match = this.resolveBrowserEntry(args.browserId);
    if (!match) {
      throw new Error(
        `Browser/profile "${args.browserId}" not found. Connected: ${
          list.map((b) => `${b.browserId} (${b.browser} · ${b.profileName})`).join(', ') || 'none'
        }`
      );
    }

    this.activeBrowserId = match.id;
    return {
      ok: true,
      activeBrowserId: match.id,
      switchedTo: {
        browserId: match.id,
        browser: match.meta.browser,
        profileName: match.meta.profileName,
      },
      connectedBrowsers: this.listConnectedBrowsers(),
    };
  }

  _handleClientMessage(clientConn, raw) {
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    if (msg.type !== 'tool_call' || !msg.id) return;

    if (msg.tool === 'switch_browser') {
      try {
        const result = this._handleSwitchBrowserLocal(msg.args || {});
        clientConn.sendJson({ type: 'tool_result', id: msg.id, result });
      } catch (err) {
        clientConn.sendJson({ type: 'tool_result', id: msg.id, error: err.message });
      }
      return;
    }

    const target = this.resolveBrowserEntry(msg.args?.browserId);
    if (!target) {
      clientConn.sendJson({
        type: 'tool_result',
        id: msg.id,
        error: msg.args?.browserId
          ? `Browser/profile "${msg.args.browserId}" is not connected.`
          : this._notConnectedMessage(),
      });
      return;
    }

    const timeoutMs = msg.timeoutMs || 120000;
    const timer = setTimeout(() => {
      this.pending.delete(msg.id);
      clientConn.sendJson({
        type: 'tool_result',
        id: msg.id,
        error: `Timed out after ${Math.round(timeoutMs / 1000)}s waiting for browser response.`,
      });
    }, timeoutMs);

    this.pending.set(msg.id, { clientConn, timer, browserId: target.id });
    target.transport.send(msg);
  }

  async _startClient() {
    this.mode = 'client';
    await this._connectUpstream();
  }

  async _connectUpstream() {
    if (this._closed) return;
    const tokenParam = this.authToken ? `?token=${encodeURIComponent(this.authToken)}` : '';
    const url = `ws://127.0.0.1:${this.port}/client${tokenParam}`;

    await new Promise((resolve) => {
      let settled = false;
      const done = () => {
        if (!settled) {
          settled = true;
          resolve();
        }
      };

      const ws = new WebSocket(url);
      this.upstreamWs = ws;

      ws.addEventListener('open', () => {
        this.log('Connected to primary Antigravity Chrome bridge hub');
        done();
      });

      ws.addEventListener('message', (ev) => {
        try {
          const msg = JSON.parse(String(ev.data));
          if (msg.type === 'tool_result' && msg.id) {
            const entry = this.pending.get(msg.id);
            if (!entry) return;
            clearTimeout(entry.timer);
            this.pending.delete(msg.id);
            if (msg.error) entry.reject(new Error(msg.error));
            else entry.resolve(msg.result);
          }
        } catch {
          // ignore
        }
      });

      ws.addEventListener('close', () => {
        this._rejectAllPending('Lost connection to primary Antigravity Chrome bridge hub.');
        done();
        if (!this._closed) {
          this._reconnectTimer = setTimeout(async () => {
            try {
              await this._startHub();
            } catch {
              await this._connectUpstream();
            }
          }, 1500);
          this._reconnectTimer.unref();
        }
      });

      ws.addEventListener('error', () => {
        done();
      });
    });
  }

  _notConnectedMessage() {
    return [
      'Antigravity in Chrome extension is not connected.',
      'To connect:',
      '1. Open chrome://extensions in Chrome (or Brave/Edge/Arc) and enable Developer Mode.',
      '2. Click "Load unpacked" and select the Antigravity in Chrome `extension/` folder.',
      `3. Click the Antigravity extension icon to open the side panel — it connects automatically to ws://127.0.0.1:${this.port}.`,
    ].join('\n');
  }

  _rejectAllPending(reason) {
    for (const [id, entry] of this.pending.entries()) {
      clearTimeout(entry.timer);
      if (entry.clientConn) {
        entry.clientConn.sendJson({ type: 'tool_result', id, error: reason });
      } else if (entry.reject) {
        entry.reject(new Error(reason));
      }
    }
    this.pending.clear();
  }

  async _prepareArgs(toolName, args = {}) {
    const prepared = { ...args };
    if (toolName === 'upload_image' && prepared.filePath && !prepared.imageBase64) {
      const data = await fs.readFile(prepared.filePath);
      prepared.imageBase64 = data.toString('base64');
      if (!prepared.filename) {
        prepared.filename = path.basename(prepared.filePath);
      }
      if (!prepared.mimeType) {
        prepared.mimeType = inferMimeType(prepared.filename);
      }
    }
    if (toolName === 'browser_batch' && Array.isArray(prepared.actions)) {
      prepared.actions = await Promise.all(
        prepared.actions.map(async (act) => {
          if (act && act.name === 'upload_image' && act.input) {
            return { ...act, input: await this._prepareArgs('upload_image', act.input) };
          }
          return act;
        })
      );
    }
    return prepared;
  }

  async _postProcessResult(toolName, args, result, targetId = null) {
    if (
      toolName === 'gif_creator' &&
      args?.action === 'export' &&
      args?.outputPath &&
      result?.gifBase64
    ) {
      const buf = Buffer.from(result.gifBase64, 'base64');
      await fs.mkdir(path.dirname(args.outputPath), { recursive: true });
      await fs.writeFile(args.outputPath, buf);
      result.savedTo = args.outputPath;
      result.bytes = buf.length;
      delete result.gifBase64;
    }

    // Enrich tabs_context_mcp with full multi-browser/profile awareness
    if (toolName === 'tabs_context_mcp' && this.mode === 'hub' && result && typeof result === 'object') {
      const activeEntry = targetId ? this.browsers.get(targetId) : null;
      result.browser = activeEntry
        ? {
            browserId: targetId,
            browser: activeEntry.meta.browser,
            profileName: activeEntry.meta.profileName,
          }
        : undefined;
      result.connectedBrowsers = this.listConnectedBrowsers();
    }

    return result;
  }

  async callExtension(toolName, args = {}, timeoutMs = 120000) {
    // Handle hub-level switch_browser directly in hub mode
    if (toolName === 'switch_browser' && this.mode === 'hub') {
      return this._handleSwitchBrowserLocal(args);
    }

    const preparedArgs = await this._prepareArgs(toolName, args);
    const id = crypto.randomUUID();
    const payload = {
      type: 'tool_call',
      id,
      tool: toolName,
      args: preparedArgs,
      timeoutMs,
      timestamp: Date.now(),
    };

    let targetId = null;
    const rawResult = await new Promise((resolve, reject) => {
      if (this.mode === 'hub') {
        const target = this.resolveBrowserEntry(preparedArgs.browserId);
        if (!target) {
          reject(
            new Error(
              preparedArgs.browserId
                ? `Browser/profile "${preparedArgs.browserId}" is not connected. Call switch_browser() with no arguments to list connected browsers/profiles.`
                : this._notConnectedMessage()
            )
          );
          return;
        }
        targetId = target.id;

        const timer = setTimeout(() => {
          this.pending.delete(id);
          reject(
            new Error(
              `Timed out after ${Math.round(timeoutMs / 1000)}s waiting for browser (${toolName}). If Permission Mode is "Ask", check the Chrome side panel for an approval prompt.`
            )
          );
        }, timeoutMs);

        this.pending.set(id, { resolve, reject, timer, browserId: target.id });
        target.transport.send(payload);
      } else {
        if (!this.upstreamWs || this.upstreamWs.readyState !== WebSocket.OPEN) {
          reject(new Error(this._notConnectedMessage()));
          return;
        }
        const timer = setTimeout(() => {
          this.pending.delete(id);
          reject(new Error(`Timed out waiting for bridge hub (${toolName}).`));
        }, timeoutMs);

        this.pending.set(id, { resolve, reject, timer });
        this.upstreamWs.send(JSON.stringify(payload));
      }
    });

    return this._postProcessResult(toolName, args, rawResult, targetId);
  }

  async close() {
    this._closed = true;
    if (this._reconnectTimer) clearTimeout(this._reconnectTimer);
    if (this._pingTimer) clearInterval(this._pingTimer);
    this._rejectAllPending('Bridge hub closed.');

    for (const entry of this.browsers.values()) {
      try {
        entry.transport.close();
      } catch {
        // ignore
      }
    }
    this.browsers.clear();

    if (this.upstreamWs) {
      try {
        this.upstreamWs.close();
      } catch {
        // ignore
      }
      this.upstreamWs = null;
    }
    if (this.pipeServer) {
      await new Promise((resolve) => this.pipeServer.close(() => resolve()));
      this.pipeServer = null;
    }
    if (this.wsServer) {
      await this.wsServer.close();
      this.wsServer = null;
    }
  }
}
