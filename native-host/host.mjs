#!/usr/bin/env node
/**
 * Antigravity in Chrome — Chrome Native Messaging Host (`com.antigravity.browser_extension`).
 *
 * Bridges Chrome's 4-byte length-prefixed stdio Native Messaging protocol to the
 * Antigravity Bridge Hub's local Named Pipe (Windows) / Unix Domain Socket (macOS/Linux).
 */

import net from 'node:net';
import { getPipePath } from '../mcp-server/bridge-hub.mjs';

const pipePath = getPipePath();
let pipeSocket = null;
let reconnectTimer = null;
const outboundQueue = [];

function writeNativeMessage(obj) {
  const jsonBuf = Buffer.from(JSON.stringify(obj), 'utf8');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32LE(jsonBuf.length, 0);
  process.stdout.write(Buffer.concat([lenBuf, jsonBuf]));
}

function sendToPipe(obj) {
  const line = JSON.stringify(obj) + '\n';
  if (pipeSocket && !pipeSocket.destroyed) {
    pipeSocket.write(line);
  } else {
    if (outboundQueue.length < 50) outboundQueue.push(line);
  }
}

function connectPipe() {
  if (pipeSocket) return;
  const sock = net.createConnection(pipePath);
  let buf = '';

  sock.on('connect', () => {
    pipeSocket = sock;
    while (outboundQueue.length > 0) {
      sock.write(outboundQueue.shift());
    }
  });

  sock.on('data', (chunk) => {
    buf += chunk.toString('utf8');
    let idx;
    while ((idx = buf.indexOf('\n')) !== -1) {
      const line = buf.slice(0, idx).trim();
      buf = buf.slice(idx + 1);
      if (!line) continue;
      try {
        writeNativeMessage(JSON.parse(line));
      } catch {
        // ignore malformed line
      }
    }
  });

  const retry = () => {
    if (pipeSocket === sock) pipeSocket = null;
    if (!reconnectTimer) {
      reconnectTimer = setTimeout(() => {
        reconnectTimer = null;
        connectPipe();
      }, 1500);
    }
  };

  sock.on('close', retry);
  sock.on('error', retry);
}

// Read 4-byte LE length-prefixed JSON messages from Chrome stdin
let stdinBuf = Buffer.alloc(0);
process.stdin.on('data', (chunk) => {
  stdinBuf = Buffer.concat([stdinBuf, chunk]);
  while (stdinBuf.length >= 4) {
    const msgLen = stdinBuf.readUInt32LE(0);
    if (stdinBuf.length < 4 + msgLen) return;
    const body = stdinBuf.subarray(4, 4 + msgLen).toString('utf8');
    stdinBuf = stdinBuf.subarray(4 + msgLen);
    try {
      const parsed = JSON.parse(body);
      sendToPipe(parsed);
    } catch {
      // ignore invalid JSON
    }
  }
});

process.stdin.on('end', () => {
  if (pipeSocket) pipeSocket.destroy();
  process.exit(0);
});

connectPipe();
