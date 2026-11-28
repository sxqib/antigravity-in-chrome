/**
 * Zero-dependency RFC 6455 WebSocket server + frame codec for Node.js.
 * Supports payloads up to 32 MB (needed for screenshots & animated GIFs),
 * fragmented frames, ping/pong keepalive, and localhost-only binding.
 */

import http from 'node:http';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const MAX_PAYLOAD_BYTES = 32 * 1024 * 1024; // 32 MB

export function encodeFrame(opcode, payloadBuffer = Buffer.alloc(0)) {
  const payload = Buffer.isBuffer(payloadBuffer)
    ? payloadBuffer
    : Buffer.from(String(payloadBuffer), 'utf8');
  const len = payload.length;

  let header;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }

  return Buffer.concat([header, payload]);
}

export class WSConnection extends EventEmitter {
  constructor(socket, req) {
    super();
    this.socket = socket;
    this.req = req;
    this.closed = false;
    this._buffer = Buffer.alloc(0);
    this._fragments = [];
    this._fragmentOpcode = null;

    socket.on('data', (chunk) => this._onData(chunk));
    socket.on('close', () => this._handleClose(1006, 'Socket closed'));
    socket.on('error', (err) => {
      this.emit('error', err);
      this._handleClose(1006, err.message);
    });
  }

  sendText(str) {
    if (this.closed || this.socket.destroyed) return false;
    this.socket.write(encodeFrame(0x1, Buffer.from(str, 'utf8')));
    return true;
  }

  sendJson(obj) {
    return this.sendText(JSON.stringify(obj));
  }

  ping(data = '') {
    if (this.closed || this.socket.destroyed) return;
    this.socket.write(encodeFrame(0x9, Buffer.from(data)));
  }

  pong(payload = Buffer.alloc(0)) {
    if (this.closed || this.socket.destroyed) return;
    this.socket.write(encodeFrame(0xa, payload));
  }

  close(code = 1000, reason = '') {
    if (this.closed) return;
    try {
      const reasonBuf = Buffer.from(reason, 'utf8');
      const payload = Buffer.alloc(2 + reasonBuf.length);
      payload.writeUInt16BE(code, 0);
      reasonBuf.copy(payload, 2);
      this.socket.write(encodeFrame(0x8, payload));
    } catch {
      // ignore write errors during close
    }
    this.socket.end();
    this._handleClose(code, reason);
  }

  _handleClose(code, reason) {
    if (this.closed) return;
    this.closed = true;
    this.emit('close', code, reason);
  }

  _onData(chunk) {
    this._buffer = Buffer.concat([this._buffer, chunk]);

    while (this._buffer.length >= 2) {
      const firstByte = this._buffer[0];
      const secondByte = this._buffer[1];
      const fin = (firstByte & 0x80) !== 0;
      const opcode = firstByte & 0x0f;
      const masked = (secondByte & 0x80) !== 0;
      let payloadLen = secondByte & 0x7f;
      let offset = 2;

      if (payloadLen === 126) {
        if (this._buffer.length < 4) return;
        payloadLen = this._buffer.readUInt16BE(2);
        offset = 4;
      } else if (payloadLen === 127) {
        if (this._buffer.length < 10) return;
        const bigLen = this._buffer.readBigUInt64BE(2);
        if (bigLen > BigInt(MAX_PAYLOAD_BYTES)) {
          this.close(1009, 'Payload too large');
          return;
        }
        payloadLen = Number(bigLen);
        offset = 10;
      }

      if (payloadLen > MAX_PAYLOAD_BYTES) {
        this.close(1009, 'Payload too large');
        return;
      }

      const maskLen = masked ? 4 : 0;
      const totalLen = offset + maskLen + payloadLen;
      if (this._buffer.length < totalLen) return;

      let payload = this._buffer.subarray(offset + maskLen, totalLen);
      if (masked) {
        const maskKey = this._buffer.subarray(offset, offset + 4);
        const unmasked = Buffer.allocUnsafe(payloadLen);
        for (let i = 0; i < payloadLen; i++) {
          unmasked[i] = payload[i] ^ maskKey[i & 3];
        }
        payload = unmasked;
      } else {
        payload = Buffer.from(payload);
      }

      this._buffer = this._buffer.subarray(totalLen);
      this._dispatchFrame(fin, opcode, payload);
    }
  }

  _dispatchFrame(fin, opcode, payload) {
    // Control frames
    if (opcode === 0x8) {
      let code = 1000;
      let reason = '';
      if (payload.length >= 2) {
        code = payload.readUInt16BE(0);
        reason = payload.subarray(2).toString('utf8');
      }
      this.close(code, reason);
      return;
    }
    if (opcode === 0x9) {
      this.pong(payload);
      this.emit('ping', payload);
      return;
    }
    if (opcode === 0xa) {
      this.emit('pong', payload);
      return;
    }

    // Data frames (support fragmentation)
    if (opcode !== 0x0) {
      this._fragmentOpcode = opcode;
      this._fragments = [payload];
    } else {
      this._fragments.push(payload);
    }

    if (fin) {
      const fullPayload =
        this._fragments.length === 1
          ? this._fragments[0]
          : Buffer.concat(this._fragments);
      const finalOpcode = this._fragmentOpcode;
      this._fragments = [];
      this._fragmentOpcode = null;

      if (finalOpcode === 0x1) {
        this.emit('message', fullPayload.toString('utf8'));
      } else if (finalOpcode === 0x2) {
        this.emit('binary', fullPayload);
      }
    }
  }
}

export class LocalWSServer extends EventEmitter {
  constructor({ host = '127.0.0.1', port = 17392, healthHandler = null } = {}) {
    super();
    this.host = host;
    this.port = port;
    this.healthHandler = healthHandler;
    this.server = null;
    this.connections = new Set();
  }

  async listen() {
    this.server = http.createServer((req, res) => {
      if (req.url && req.url.startsWith('/health')) {
        const body = this.healthHandler ? this.healthHandler() : { ok: true };
        res.writeHead(200, {
          'Content-Type': 'application/json',
          'Access-Control-Allow-Origin': '*',
        });
        res.end(JSON.stringify(body));
        return;
      }
      res.writeHead(426, { 'Content-Type': 'text/plain' });
      res.end('Upgrade Required (Antigravity in Chrome WebSocket Bridge)');
    });

    this.server.on('upgrade', (req, socket) => {
      const key = req.headers['sec-websocket-key'];
      if (!key) {
        socket.write('HTTP/1.1 400 Bad Request\r\n\r\n');
        socket.destroy();
        return;
      }

      const accept = crypto
        .createHash('sha1')
        .update(key + WS_GUID)
        .digest('base64');

      const responseHeaders = [
        'HTTP/1.1 101 Switching Protocols',
        'Upgrade: websocket',
        'Connection: Upgrade',
        `Sec-WebSocket-Accept: ${accept}`,
        '\r\n',
      ].join('\r\n');

      socket.setNoDelay(true);
      socket.write(responseHeaders);
      const conn = new WSConnection(socket, req);
      this.connections.add(conn);
      conn.on('close', () => this.connections.delete(conn));
      this.emit('connection', conn, req);
    });

    await new Promise((resolve, reject) => {
      this.server.once('error', reject);
      this.server.listen(this.port, this.host, () => {
        this.server.off('error', reject);
        resolve();
      });
    });

    const addr = this.server.address();
    if (addr && typeof addr === 'object') {
      this.port = addr.port;
    }
  }

  async close() {
    for (const conn of this.connections) {
      conn.close(1001, 'Server shutting down');
    }
    this.connections.clear();
    if (this.server) {
      await new Promise((resolve) => this.server.close(() => resolve()));
      this.server = null;
    }
  }
}
