import { register } from 'node:module';
import { readFile } from 'node:fs/promises';
import { lookup } from 'node:dns/promises';
import net_ from 'node:net';
import { once } from 'node:events';

register('./hooks.mjs', import.meta.url);
// Minimal net.Socket -> web streams adapter. Duplex.toWeb() can throw an uncaught TypeError from inside Node
// (adapters.js: `controller.error(error)` after `controller = undefined`) when a socket errors during teardown,
// which kills the whole process.
function socketToWeb(socket) {
  const readable = new ReadableStream({
    start(c) {
      socket.on('data', (d) => {
        try { c.enqueue(new Uint8Array(d.buffer, d.byteOffset, d.byteLength)); if (c.desiredSize <= 0) socket.pause(); } catch {}
      });
      socket.on('end', () => { try { c.close(); } catch {} });
      socket.on('error', (e) => { try { c.error(e); } catch {} });
      socket.on('close', () => { try { c.close(); } catch {} });
    },
    pull() { socket.resume(); },
    cancel() { socket.destroy(); },
  }, { highWaterMark: 64 * 1024, size: (c) => c.byteLength });
  const writable = new WritableStream({
    write(chunk) { return new Promise((res, rej) => socket.write(chunk, (e) => (e ? rej(e) : res()))); },
    close() {
      if (socket.destroyed || socket.writableEnded) return;
      return new Promise((res) => { socket.once('close', res); socket.end(res); });
    },
    abort() { socket.destroy(); },
  });
  return { readable, writable };
}

export const { memoryShare } = await import('../share.js');

/**
 * Node boot(). net: 'none' (default) | 'host' (real TCP and DNS through this machine, NOT Tor)
 * dns: 'host' (default, this machine's resolver) | 'adguard' (guest does DNS-over-TLS to AdGuard itself)
 * allowLocal: let the guest reach this machine and private/LAN addresses (default false).
 * hostNet: true or { backend: 'auto'|'passt'|'js', tcp: ['2222:22'], udp: [] } adds a second NIC: TCP, UDP, ping.
 *   'js' is the built-in NAT (nat.mjs, no packages); with allowLocal false it also refuses LAN addresses, passt does not.
 *   It can reach the LAN even without allowLocal; allowLocal only controls access to this machine's loopback.
 * With a network, vm.forward(hostPort, guestPort) publishes a guest TCP port on 127.0.0.1.
 */
export async function boot(options = {}) {
  const core = await import('../lowland.js');
  let attachment;
  const network = async mode => {
    if (mode !== 'host') throw new Error(`unknown net mode: ${mode}`);
    const { createNetwork } = await import('../runtime/guest/index.js');
    const blocked = new net_.BlockList();
    for (const [ip, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
      ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16], ['224.0.0.0', 3]])
      blocked.addSubnet(ip, bits);
    const nw = createNetwork({
      resolveDns: async name => (await lookup(name, { family: 4, all: true })).map(a => a.address),
      async connectTcp(session) {
        let { hostname: host, port } = session.target;
        if (!options.allowLocal && blocked.check(host)) throw new Error(`blocked local address ${host}`);
        if (host === '192.0.2.1') host = '127.0.0.1';
        // allowHalfOpen: when the server finishes sending, keep our write side open until the guest closes.
        // Without it Node ends the socket as soon as the server's FIN arrives, the guest->host pipe is cancelled and
        // the guest gets an RST while the last part of the response is still being delivered (stop-and-wait).
        const socket = net_.connect({ host, port, signal: session.signal, allowHalfOpen: true });
        socket.on('error', () => {});
        await once(socket, 'connect');
        const s = socketToWeb(socket);
        await Promise.all([session.readable.pipeTo(s.writable), s.readable.pipeTo(session.writable)]);
      },
    });
    attachment = nw.attach({});
    const netcfg = { host: 'netcfg', adguard: 'netcfg-adguard' }[options.dns ?? 'host'];
    if (!netcfg) throw new Error(`unknown dns mode: ${options.dns}`);
    return { plugin: attachment, netcfg };
  };
  let hostNet, passt;
  if (options.hostNet) {
    const { hostNic } = await import('../hostnic.js');
    const { startHostLink } = await import('./hostlink.mjs');
    let nic1;
    passt = await startHostLink(f => nic1?.receive(f), { allowLocal: options.allowLocal, ...options.hostNet });
    nic1 = hostNet = hostNic(f => passt.send(f));
  }
  let vm;
  try { vm = await core.boot({ ...options, hostNet, read: url => readFile(url), network }); }
  catch (e) { await passt?.close(); throw e; }

  const servers = new Set();
  const forward = async (hostPort, guestPort) => {
    if (!attachment) throw new Error("forward() needs net: 'host'");
    const server = net_.createServer({ allowHalfOpen: true }, async socket => {
      socket.on('error', () => {});
      try {
        const c = await attachment.connect({ port: guestPort });
        const s = socketToWeb(socket);
        await Promise.all([s.readable.pipeTo(c.writable), c.readable.pipeTo(s.writable)]);
      } catch { socket.destroy(); }
    });
    server.listen(hostPort, '127.0.0.1');
    await once(server, 'listening');
    servers.add(server);
    return server.address().port;
  };
  const close = async () => { for (const s of servers) s.close(); await vm.close(); await passt?.close(); };
  return { ...vm, forward, close };
}
