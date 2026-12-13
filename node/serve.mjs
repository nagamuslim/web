#!/usr/bin/env node
// node node/serve.mjs [--port=8080] [--allow-local] [--backend=auto|passt|js] [--tcp=2222:22] [--udp=5353:5353]
// Serves this folder with COOP/COEP on 127.0.0.1 and bridges terminal.html?hostnet=1 (eth1) to passt.
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { startHostLink } from './hostlink.mjs';

const { values: v } = parseArgs({ options: {
  port: { type: 'string', default: '8080' }, backend: { type: 'string', default: 'auto' }, 'allow-local': { type: 'boolean' },
  tcp: { type: 'string', multiple: true }, udp: { type: 'string', multiple: true } } });
const root = fileURLToPath(new URL('../', import.meta.url));
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm' };
const hosts = new Set([`127.0.0.1:${v.port}`, `localhost:${v.port}`]);

const server = createServer(async (req, res) => {
  if (!hosts.has(req.headers.host)) return res.writeHead(403).end();   // DNS rebinding
  try {
    let file = join(root, normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)));
    if (!(file + sep).startsWith(root)) throw new Error('outside root');
    if ((await stat(file)).isDirectory()) file = join(file, 'index.html');
    const { size } = await stat(file);
    res.writeHead(200, { 'Content-Type': types[extname(file)] ?? 'application/octet-stream', 'Content-Length': size,
      'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' });
    createReadStream(file).pipe(res);
  } catch { res.writeHead(404).end('not found'); }
});

// Minimal WebSocket server (binary, unfragmented messages: all a browser sends for small frames).
server.on('upgrade', async (req, socket) => {
  socket.on('error', () => {});
  // Only pages served by this process may use the network: other sites have another Origin.
  const { host, origin } = req.headers, key = req.headers['sec-websocket-key'];
  if (req.url !== '/hostnet' || !hosts.has(host) || origin !== `http://${host}` || !key) return socket.destroy();
  let passt, closed = false, buffer = Buffer.alloc(0);
  const send = frame => {
    if (socket.destroyed || socket.writableLength > 1 << 20) return;
    const n = frame.length;
    socket.write(Buffer.concat([Buffer.from(n < 126 ? [0x82, n] : [0x82, 126, n >> 8, n & 255]), frame]));
  };
  socket.on('close', () => { closed = true; passt?.close(); });
  const onData = data => {
    buffer = Buffer.concat([buffer, data]);
    for (;;) {
      if (buffer.length < 6) return;
      let n = buffer[1] & 127, at = 2;
      if (n === 126) { n = buffer.readUInt16BE(2); at = 4; }
      if (n === 127 || (buffer[1] & 128) === 0 || (buffer[0] & 128) === 0) return socket.destroy();
      if (buffer.length < at + 4 + n) return;
      const mask = buffer.subarray(at, at + 4), body = Buffer.from(buffer.subarray(at + 4, at + 4 + n));
      for (let i = 0; i < n; i++) body[i] ^= mask[i & 3];
      const op = buffer[0] & 15;
      buffer = buffer.subarray(at + 4 + n);
      if (op === 8) return socket.end();
      if (op === 2) passt.send(body);
    }
  };
  try { passt = await startHostLink(send, { backend: v.backend, allowLocal: v['allow-local'], tcp: v.tcp, udp: v.udp }); }
  catch (e) { console.error(e.message); return socket.destroy(); }
  if (closed) return passt.close();
  const accept = createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
  socket.on('data', onData);
});
server.listen(Number(v.port), '127.0.0.1', () => console.log(`http://127.0.0.1:${v.port}/terminal.html?hostnet=1`));
