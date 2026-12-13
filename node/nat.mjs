// A small user-space NAT in plain Node (no packages, no root): the fallback for eth1 where passt is not available.
// Ethernet frames in and out, same interface as startPasst. IPv4 only: ARP, DHCP, DNS forward, UDP, TCP, ping.
// The guest link is in memory and ordered, so TCP here is deliberately simple (go-back-N, no congestion control).
import { execFile } from 'node:child_process';
import dgram from 'node:dgram';
import { getServers } from 'node:dns';
import net from 'node:net';
import { networkInterfaces } from 'node:os';

const GUEST = '10.0.2.15', GATEWAY = '10.0.2.2', DNS = '10.0.2.3';
const MAC = Buffer.from([0x02, 0, 0, 0, 2, 2]), MSS = 1460;
const FIN = 1, SYN = 2, RST = 4, PSH = 8, ACK = 16;

const ip4 = s => Buffer.from(s.split('.').map(Number));
const str = b => [...b].join('.');
const u16 = n => { const b = Buffer.alloc(2); b.writeUInt16BE(n & 65535); return b; };
const u32 = n => { const b = Buffer.alloc(4); b.writeUInt32BE(n >>> 0); return b; };
function sum(...parts) {
  const d = Buffer.concat(parts); let s = 0;
  for (let i = 0; i < d.length; i += 2) s += (d[i] << 8) | (d[i + 1] ?? 0);
  while (s > 65535) s = (s & 65535) + (s >>> 16);
  return ~s & 65535;
}
const local = new net.BlockList();   // refused unless allowLocal
for (const [a, n] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.168.0.0', 16], ['224.0.0.0', 3]]) local.addSubnet(a, n);

export async function startNat(onFrame, { allowLocal = false, tcp = [], udp = [] } = {}) {
  const own = new Set(Object.values(networkInterfaces()).flat().map(i => i.address));
  const resolver = getServers().find(s => net.isIPv4(s.split(':')[0]))?.split(':')[0] ?? '1.1.1.1';
  const conns = new Map(), flows = new Map(), fragments = new Map(), servers = [];
  let guestMac = Buffer.alloc(6, 0xff), ident = 0, nextPort = 40000, pings = 0, closed = false;

  // destination the guest asked for -> address the host should use, or null if refused
  const target = (ip, port) => ip === DNS ? (port === 53 ? resolver : null)   // only DNS: it may be a loopback address
    : ip === GATEWAY ? (allowLocal ? '127.0.0.1' : null)
    : !allowLocal && (local.check(ip) || own.has(ip)) ? null : ip;

  const frame = (type, payload, to = guestMac) => { if (!closed) onFrame(Buffer.concat([to, MAC, u16(type), payload])); };
  function ipv4(src, dst, proto, data) {
    const id = ++ident;
    for (let at = 0; at === 0 || at < data.length; at += 1480) {
      const part = data.subarray(at, at + 1480), more = at + 1480 < data.length ? 0x2000 : 0;
      const h = Buffer.concat([Buffer.from([0x45, 0]), u16(20 + part.length), u16(id), u16(more | (at >> 3)),
        Buffer.from([64, proto, 0, 0]), ip4(src), ip4(dst)]);
      h.writeUInt16BE(sum(h), 10);
      frame(0x800, Buffer.concat([h, part]));
    }
  }
  function udpOut(src, sport, dst, dport, data) {
    ipv4(src, dst, 17, Buffer.concat([u16(sport), u16(dport), u16(8 + data.length), u16(0), data]));
  }

  // ---- TCP: one object per connection; `buf` holds host data not yet acknowledged, starting at `una` ----
  function segment(c, flags, data = Buffer.alloc(0), seq = c.nxt) {
    const options = flags & SYN ? Buffer.from([2, 4, MSS >> 8, MSS & 255]) : Buffer.alloc(0);
    const h = Buffer.concat([u16(c.port), u16(c.guestPort), u32(seq), u32(flags & ACK ? c.rcv : 0),
      Buffer.from([(20 + options.length) << 2, flags]), u16(65535), u32(0), options]);
    h.writeUInt16BE(sum(ip4(c.ip), ip4(GUEST), Buffer.from([0, 6]), u16(h.length + data.length), h, data), 16);
    ipv4(c.ip, GUEST, 6, Buffer.concat([h, data]));
  }
  function drop(c, reset) {
    if (reset) segment(c, RST | ACK);
    clearInterval(c.timer); c.socket.destroy(); conns.delete(c.key);
  }
  function pump(c) {
    if (c.state !== 'open') return;
    for (;;) {
      const sent = (c.nxt - c.una) >>> 0, room = c.window - sent;
      const n = Math.min(MSS, c.buf.length - sent, room);
      if (n <= 0) break;
      segment(c, ACK | PSH, c.buf.subarray(sent, sent + n));
      c.nxt = (c.nxt + n) >>> 0;
    }
    if (c.ended && !c.finSent && ((c.nxt - c.una) >>> 0) === c.buf.length) {
      segment(c, FIN | ACK); c.nxt = (c.nxt + 1) >>> 0; c.finSent = true;
    }
    if (c.buf.length < 131072) c.socket.resume();
  }
  function connection(key, ip, port, guestPort, socket, state) {
    const iss = Math.floor(Math.random() * 2 ** 32);
    const c = { key, ip, port, guestPort, socket, state, una: iss, nxt: iss, rcv: 0, window: 0, buf: Buffer.alloc(0), idle: 0 };
    conns.set(key, c);
    socket.on('data', d => { c.buf = Buffer.concat([c.buf, d]); if (c.buf.length >= 131072) socket.pause(); pump(c); });
    socket.on('end', () => { c.ended = true; pump(c); });
    socket.on('error', () => { if (conns.get(key) === c) drop(c, true); });
    c.timer = setInterval(() => {                     // retransmit after a second without progress
      if (c.una === c.nxt && !c.buf.length) return;
      if (++c.idle < 2) return;
      if (c.idle > 60) return drop(c, true);
      if (c.state === 'syn-sent') return segment(c, SYN, undefined, c.una);
      if (c.state === 'syn-received') return segment(c, SYN | ACK, undefined, c.una);
      if (c.state !== 'open') return;
      c.nxt = c.una; c.finSent = false;
      if (c.window === 0 && c.buf.length) { segment(c, ACK, c.buf.subarray(0, 1)); c.nxt = (c.nxt + 1) >>> 0; }
      else pump(c);
    }, 500);
    return c;
  }
  function tcpIn(dst, data) {
    if (data.length < 20) return;
    const sport = data.readUInt16BE(0), dport = data.readUInt16BE(2), seq = data.readUInt32BE(4), ack = data.readUInt32BE(8);
    const flags = data[13], body = data.subarray((data[12] >> 4) * 4), key = `${sport}>${dst}:${dport}`;
    let c = conns.get(key);
    if (flags & RST) return c && drop(c);
    if (!c) {
      if ((flags & (SYN | ACK)) !== SYN) return;
      const host = target(dst, dport);
      const refuse = () => segment({ ip: dst, port: dport, guestPort: sport, nxt: 0, rcv: (seq + 1) >>> 0 }, RST | ACK);
      if (!host) return refuse();
      const socket = new net.Socket({ allowHalfOpen: true });
      c = connection(key, dst, dport, sport, socket, 'connecting');
      c.rcv = (seq + 1) >>> 0; c.window = data.readUInt16BE(14);
      socket.once('connect', () => { c.state = 'syn-received'; segment(c, SYN | ACK); c.nxt = (c.nxt + 1) >>> 0; });
      socket.connect(dport, host);
      return;
    }
    c.window = data.readUInt16BE(14);
    if (c.state === 'connecting') return;
    if (c.state === 'syn-sent') {                      // our connection into the guest (port forwarding)
      if (!(flags & SYN) || !(flags & ACK)) return;
      c.rcv = (seq + 1) >>> 0; c.una = c.nxt = ack; c.state = 'open'; c.idle = 0;
      segment(c, ACK); return pump(c);
    }
    if (flags & SYN) return;
    if (flags & ACK) {
      const n = (ack - c.una) >>> 0;
      if (n > 0 && n <= c.buf.length + 2) {
        c.idle = 0;
        if (c.state === 'syn-received') { c.state = 'open'; c.una = ack; }
        else { c.buf = c.buf.subarray(Math.min(n, c.buf.length)); c.una = ack; if (((c.nxt - ack) | 0) < 0) c.nxt = ack; }
      }
    }
    if (body.length || flags & FIN) {
      if (seq !== c.rcv) return segment(c, ACK);       // old or out of order: repeat what we expect
      c.rcv = (c.rcv + body.length + (flags & FIN ? 1 : 0)) >>> 0;
      const ackNow = () => conns.get(key) === c && segment(c, ACK);
      if (flags & FIN) { c.peerEnded = true; c.socket.end(Buffer.from(body)); ackNow(); }
      else if (c.socket.write(Buffer.from(body))) ackNow();
      else c.socket.once('drain', ackNow);             // not acknowledging throttles the guest
    }
    if (c.peerEnded && c.finSent && c.una === c.nxt) { clearInterval(c.timer); conns.delete(key); return; }
    pump(c);
  }

  // ---- UDP ----
  function udpFlow(key, make) {
    let f = flows.get(key);
    if (!f) { f = make(); flows.set(key, f); }
    clearTimeout(f.timer);
    f.timer = setTimeout(() => { flows.delete(key); f.close(); }, 60000);
    return f;
  }
  function udpIn(dst, data) {
    if (data.length < 8) return;
    const sport = data.readUInt16BE(0), dport = data.readUInt16BE(2), body = Buffer.from(data.subarray(8));
    if (dport === 67) return dhcp(body);
    const forwarded = flows.get(`in:${dport}`);        // reply to a forwarded host client
    if (dst === GATEWAY && forwarded) return udpFlow(`in:${dport}`).send(body);
    const host = target(dst, dport);
    if (!host) return;
    udpFlow(`${sport}>${dst}:${dport}`, () => {
      const s = dgram.createSocket('udp4');
      s.on('error', () => {});
      s.on('message', (m, from) => { if (from.address === host) udpOut(dst, dport, GUEST, sport, m); });
      return { send: m => s.send(m, dport, host), close: () => s.close() };
    }).send(body);
  }
  function dhcp(p) {
    if (p.length < 244 || p[0] !== 1) return;
    let type = 0;
    for (let i = 240; i < p.length && p[i] !== 255; i += p[i] ? 2 + p[i + 1] : 1) if (p[i] === 53) type = p[i + 2];
    if (type !== 1 && type !== 3) return;
    const r = Buffer.alloc(240);
    r[0] = 2; r[1] = 1; r[2] = 6; p.copy(r, 4, 4, 8); p.copy(r, 10, 10, 12);
    ip4(GUEST).copy(r, 16); ip4(GATEWAY).copy(r, 20); p.copy(r, 28, 28, 44); r.writeUInt32BE(0x63825363, 236);
    const option = (n, v) => Buffer.concat([Buffer.from([n, v.length]), v]);
    udpOut(GATEWAY, 67, '255.255.255.255', 68, Buffer.concat([r, option(53, Buffer.from([type === 1 ? 2 : 5])),
      option(54, ip4(GATEWAY)), option(51, u32(86400)), option(1, ip4('255.255.255.0')),
      option(3, ip4(GATEWAY)), option(6, ip4(DNS)), Buffer.from([255])]));
  }

  // ---- ping: Node has no ICMP sockets, so ask the system's ping and answer if it succeeds ----
  function icmpIn(dst, data) {
    if (data[0] !== 8) return;
    const reply = () => {
      const r = Buffer.from(data); r[0] = 0; r.writeUInt16BE(0, 2); r.writeUInt16BE(sum(r), 2);
      ipv4(dst, GUEST, 1, r);
    };
    if (dst === GATEWAY || dst === DNS) return reply();
    const host = target(dst);
    if (!host || pings >= 8) return;
    pings++;
    execFile('ping', ['-c', '1', '-W', '3', host], { timeout: 5000 }, error => { pings--; if (!error) reply(); });
  }

  function ipIn(p) {
    const size = (p[0] & 15) * 4, total = p.readUInt16BE(2);
    if (p[0] >> 4 !== 4 || total > p.length || total < size) return;
    const proto = p[9], dst = str(p.subarray(16, 20)), flagsOffset = p.readUInt16BE(6);
    let data = p.subarray(size, total);
    if (flagsOffset & 0x3fff) {                        // reassemble (large UDP datagrams)
      const key = `${p.readUInt16BE(4)}:${proto}:${dst}`, at = (flagsOffset & 0x1fff) * 8;
      const f = fragments.get(key) ?? { parts: new Map(), end: 0 };
      if (!f.parts.size) { if (fragments.size > 32) fragments.clear(); fragments.set(key, f); }
      f.parts.set(at, Buffer.from(data));
      if (!(flagsOffset & 0x2000)) f.end = at + data.length;
      let have = 0; while (f.parts.has(have)) have += f.parts.get(have).length;
      if (!f.end || have < f.end) return;
      data = Buffer.concat([...f.parts].sort((a, b) => a[0] - b[0]).map(x => x[1]));
      fragments.delete(key);
    }
    if (proto === 1) icmpIn(dst, data);
    else if (proto === 6) tcpIn(dst, data);
    else if (proto === 17) udpIn(dst, data);
  }

  // ---- forwarding from 127.0.0.1 on the host into the guest: "HOSTPORT:GUESTPORT" ----
  const listening = s => new Promise((resolve, reject) => { s.once('error', reject); s.once('listening', resolve); });
  for (const spec of tcp) {
    const [from, to] = spec.split(':').map(Number);
    const server = net.createServer({ allowHalfOpen: true }, socket => {
      const port = nextPort++ % 20000 + 40000, c = connection(`${to}>${GATEWAY}:${port}`, GATEWAY, port, to, socket, 'syn-sent');
      segment(c, SYN); c.nxt = (c.nxt + 1) >>> 0;
    });
    server.listen(from, '127.0.0.1'); await listening(server); servers.push(server);
  }
  for (const spec of udp) {
    const [from, to] = spec.split(':').map(Number), s = dgram.createSocket('udp4'), clients = new Map();
    s.on('message', (m, r) => {
      const id = `${r.address}:${r.port}`;
      if (!clients.has(id)) clients.set(id, nextPort++ % 20000 + 40000);
      const port = clients.get(id);
      udpFlow(`in:${port}`, () => ({ send: b => s.send(b, r.port, r.address), close: () => clients.delete(id) }));
      udpOut(GATEWAY, port, GUEST, to, m);
    });
    s.bind(from, '127.0.0.1'); await listening(s); servers.push(s);
  }

  return {
    send(data) {
      const f = Buffer.from(data);
      if (closed || f.length < 34) return;
      try {
        guestMac = f.subarray(6, 12);
        const type = f.readUInt16BE(12), p = f.subarray(14);
        if (type === 0x806 && p.length >= 28 && p.readUInt16BE(6) === 1) {
          const wanted = p.subarray(24, 28);
          if (str(wanted) !== GUEST && str(wanted).startsWith('10.0.2.'))
            frame(0x806, Buffer.concat([p.subarray(0, 6), u16(2), MAC, wanted, p.subarray(8, 18)]));
        } else if (type === 0x800) ipIn(p);
      } catch (e) { console.error('nat: bad frame:', e.message); }
    },
    async close() {
      closed = true;
      for (const c of [...conns.values()]) drop(c);
      for (const f of flows.values()) { clearTimeout(f.timer); f.close(); }
      for (const s of servers) s.close();
    },
  };
}
