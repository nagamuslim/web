import { register } from 'node:module';
import { readFile } from 'node:fs/promises';
import { lookup } from 'node:dns/promises';
import net_ from 'node:net';
import { once } from 'node:events';
import { Duplex } from 'node:stream';

register('./hooks.mjs', import.meta.url);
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
        const socket = net_.connect({ host, port, signal: session.signal });
        socket.on('error', () => {});
        await once(socket, 'connect');
        const s = Duplex.toWeb(socket);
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
    const server = net_.createServer(async socket => {
      socket.on('error', () => {});
      try {
        const c = await attachment.connect({ port: guestPort });
        const s = Duplex.toWeb(socket);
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
