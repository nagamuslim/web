// Shared core for browser and Node. Browser: import { boot } from './lowland.js'
// The page must be cross-origin isolated and needs the import map shown in example-web.html.
import { bootMachine, bootConsole, consoleDevice, entropyDevice, blockDevice, fileSystemDevice } from './runtime/dist/index.js';

const here = new URL('./', import.meta.url);
const fetchBytes = async url => {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  return new Uint8Array(await r.arrayBuffer());
};

async function browserNetwork(mode, torParams) {
  const { createNetwork, hostFetchNetwork } = await import('./runtime/guest/index.js');
  if (mode === 'fetch') return { plugin: createNetwork(hostFetchNetwork({ fetch: r => fetch(r) })).attach({}), netcfg: 'netcfg' };
  if (mode === 'tor') {
    const { startTor, makeNetwork } = await import('./dual-net.js');
    const params = new URLSearchParams(torParams);   // e.g. { bridge, fp, cache, hostmap }; empty = public Snowflake
    const tor = startTor(params, () => {});
    tor.catch(() => {});
    return { plugin: makeNetwork(params, () => {}, () => tor).network.attach({}), netcfg: 'netcfg-adguard' };
  }
  throw new Error(`unknown net mode: ${mode}`);
}

/**
 * Boot the guest.
 *   net (browser): 'none' (default), 'fetch' (guest http:// only, CORS applies) or 'tor'.
 *   onData(bytes): shell terminal output. onKernel(bytes): kernel log.
 *   overlays: extra initramfs file names next to lowland.js, appended after the built-in ones (e.g. ['extra-testfixtures.cpio.xz']).
 */
export async function boot({ cpus = Math.min(4, globalThis.navigator?.hardwareConcurrency ?? 1), net = 'none',
  disks = [], share, hostNet, read = fetchBytes, network = browserNetwork, tor, overlays = [],
  onData = () => {}, onKernel = () => {}, timeoutMs = 120000 } = {}) {
  const nic = net === 'none' ? null : await network(net, tor);
  const extra = [...(nic ? [nic.netcfg] : []), 'repo', 'repo-nagamuslim', 'pyshim', ...(hostNet ? ['hostnet', ...(nic ? [] : ['hostnet-dns'])] : [])];
  const names = ['initramfs-systemd3.cpio.xz', ...extra.map(n => `extra-${n}.cpio`), ...overlays];
  const parts = await Promise.all(names.map(n => read(new URL(n, here))));
  const pad4 = n => (n + 3) & ~3;
  const initcpio = new Uint8Array(parts.reduce((a, p) => a + pad4(p.length), 0));
  parts.reduce((off, p) => (initcpio.set(p, off), off + pad4(p.length)), 0);

  let input, text = '';
  const waiters = new Set();
  const decoder = new TextDecoder(), encoder = new TextEncoder();
  const stdin = new ReadableStream({ start(c) { input = c; } });
  const stdout = new WritableStream({ write(chunk) {
    onData(chunk);
    text = (text + decoder.decode(chunk, { stream: true })).slice(-1_000_000);
    for (const w of waiters) w.check();
  } });
  const sink = () => new WritableStream({ write: onKernel });

  const plugins = [bootConsole(sink()), consoleDevice(null, sink())];
  const shell = consoleDevice(stdin, stdout);
  plugins.push(shell, entropyDevice());
  if (nic) plugins.push(nic.plugin);
  if (hostNet) plugins.push(hostNet.plugin);          // after nic, so it is eth1 (eth0 when net is 'none')
  // disks: Uint8Array (kept in memory, writes land in your array) or a BlockStorage { capacity, read, write? }
  for (const d of disks) plugins.push(blockDevice(d instanceof Uint8Array ? {
    capacity: d.byteLength,
    read(off, to) { const s = d.subarray(off, off + to.byteLength); to.set(s); return s.byteLength; },
    write(off, from) { d.set(from, off); return from.byteLength; },
    flush() {},
  } : d));

  if (share) plugins.push(fileSystemDevice(share.fs, { tag: 'host', cache: false }));

  const machine = await bootMachine({ cpus, initcpio, plugins,
    args: ['systemd.log_level=warning', 'systemd.show_status=0'] });

  const waitFor = (regex, ms) => new Promise((resolve, reject) => {
    const done = (fn, v) => { clearTimeout(timer); waiters.delete(w); fn(v); };
    const w = { check() { const m = text.match(regex); if (m) done(resolve, m); } };
    const timer = setTimeout(() => done(reject, new Error(`timeout after ${ms} ms waiting for ${regex}`)), ms);
    waiters.add(w);
    machine.closed.then(() => done(reject, new Error('machine stopped')), e => done(reject, e));
    w.check();
  });
  const write = data => input.enqueue(typeof data === 'string' ? encoder.encode(data) : new Uint8Array(data));

  let seq = 0, queue = Promise.resolve(), broken = false, quiet = false;
  /** Run a shell command; resolves { code, output }. stdout and stderr are merged by the tty. */
  function exec(command, { timeoutMs: ms = 60000 } = {}) {
    const run = async () => {
      if (broken) throw new Error('shell is unusable after an earlier exec failure; boot a new machine');
      try {
        if (!quiet) { write("stty -echo; PS1=''; PS2=''; echo __R''DY__\n"); await waitFor(/__RDY__\r?\n/, ms); quiet = true; }
        const id = ++seq; text = '';
        const b64 = btoa(Array.from(encoder.encode(command), c => String.fromCharCode(c)).join(''));
        write("__c=''\n");
        for (let i = 0; i < b64.length; i += 1000) write(`__c="\${__c}"${b64.slice(i, i + 1000)}\n`);
        write(`echo __B''${id}__; eval "$(echo $__c | base64 -d)" </dev/null; echo __E''${id}_$?__\n`);
        const m = await waitFor(new RegExp(`__B${id}__\\r?\\n([\\s\\S]*?)__E${id}_(\\d+)__`), ms);
        return { code: Number(m[2]), output: m[1].replace(/\r\n/g, '\n') };
      } catch (e) { broken = true; throw e; }
    };
    const result = queue.then(run);
    queue = result.catch(() => {});
    return result;
  }

  try { await waitFor(/SD#/, timeoutMs); }
  catch (e) { machine.close(); throw e; }

  return { exec, write, nic, resize: (c, r) => shell.resize(c, r), closed: machine.closed,
    async close() { machine.close(); await machine.closed.catch(() => {}); } };
}
