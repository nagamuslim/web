/* Shared network layer for the systemd-wasm guest (used by terminal.html and index-dual.html).
 *
 *   guest port in fetchports (default 80) -> webtor.request(): plaintext HTTP/1 becomes HTTPS in the HOST (webtor does TLS)
 *   every other guest port                -> raw TCP stream over Tor (webtor.connect): the GUEST does its own TLS
 *   DNS                                   -> unique fake IPv4 per hostname, mapped back to the name in connectTcp
 *
 * URL parameters (P): bridge= fp= cache= (local testbed)  |  mode=ws|webrtc (real Snowflake, default ws)
 *                     webtor=<dir>   fetchports=80,...   hostmap=name=host,...
 */
import {createNetwork, hostFetchNetwork} from './runtime/guest/index.js';

const SNOWFLAKE_WS = 'wss://snowflake.torproject.net/';
const SNOWFLAKE_FP = '2B280B23E1107BB62ABFC40DDCC8824814F80A72';
const DEFAULT_CACHE = 'https://raw.githubusercontent.com/privacy-ethereum/webtor-rs/main/webtor/src/cached';

export async function startTor(P, log) {
  // webtor=<dir> picks the webtor build directory (default webtor-fix: patches 1-5 + 7, see patches/); put another build next to it to compare
  const dir = './' + (P.get('webtor') || 'webtor-fix').replace(/[^A-Za-z0-9._-]/g, '') + '/';
  const m = await import(dir + 'webtor_wasm.js');
  await m.default();
  window.WEBTOR_CACHE_BASE = P.get('cache') || DEFAULT_CACHE;
  m.setLogCallback((lvl, tgt, msg) => log('webtor ' + lvl + ': ' + msg));
  const mode = P.get('mode') || 'ws', bridge = P.get('bridge');
  let opts = bridge ? new m.TorClientOptions(bridge).withBridgeFingerprint(P.get('fp'))
    : mode === 'webrtc' ? m.TorClientOptions.snowflakeWebRtc()
    : new m.TorClientOptions(SNOWFLAKE_WS).withBridgeFingerprint(SNOWFLAKE_FP);
  // exit=de,nl  ipv6=prefer|only|off  exitports=80,443,853   (needs webtor=webtor-geo: patch 8)
  const exit = (P.get('exit') || '').toLowerCase().split(',').filter(Boolean);
  const ipv6 = P.get('ipv6'), ports = P.get('exitports');
  if (exit.length || ipv6 || ports) {
    // fail closed: an old build must not silently ignore a country restriction
    if (typeof opts.withExitRanges !== 'function') throw new Error('exit=/ipv6=/exitports= need webtor=webtor-geo');
    if (exit.length) {
      const parts = await Promise.all(exit.map(async cc => {
        if (!/^[a-z]{2}$/.test(cc)) throw new Error('bad country code: ' + cc);
        const r = await fetch(new URL('./geoip/' + cc + '.bin', import.meta.url));
        if (!r.ok) throw new Error('no GeoIP data for country ' + cc);
        return new Uint32Array(await r.arrayBuffer());
      }));
      const flat = new Uint32Array(parts.reduce((n, a) => n + a.length, 0));
      parts.reduce((at, a) => (flat.set(a, at), at + a.length), 0);
      opts = opts.withExitRanges(flat);   // builder methods consume the old object
    }
    if (ipv6) {
      const pref = {prefer: 'ipv6', only: 'ipv6only', off: 'ipv4'}[ipv6];
      if (!pref) throw new Error('ipv6= must be prefer, only or off');
      opts = opts.withIpPreference(pref);
    }
    // ports the chosen exit's policy must allow
    opts = opts.withExitPorts(Uint16Array.from((ports || '80,443,853').split(',').map(Number)));
  }
  log('webtor build ' + dir + ' backend ' + (bridge ? 'bridge ' + bridge : 'snowflake ' + mode));
  const client = await new m.TorClient(opts);
  log('Tor client ready');
  return client;
}

/** getTor: () => Promise<TorClient>; resolves once Tor is up (guest connections wait for it). */
export function makeNetwork(P, log, getTor) {
  const fetchPorts = new Set((P.has('fetchports') ? P.get('fetchports') : '80').split(',').filter(Boolean).map(Number));
  const hostmap = new Map((P.get('hostmap') || '').split(',').filter(Boolean).map(kv => { const i = kv.indexOf('='); return [kv.slice(0, i), kv.slice(i + 1)]; }));

  async function webtorFetch(request) {
    const tor = await getTor();
    const method = request.method.toUpperCase();
    const headers = Object.fromEntries(request.headers.entries());
    const body = (method === 'GET' || method === 'HEAD') ? null : new Uint8Array(await request.arrayBuffer());
    log('route FETCH ' + method + ' ' + request.url);
    let r;
    try { r = await tor.request(method, request.url, headers, body, 120000); }
    catch (e) { log('Tor request error ' + request.url + ': ' + (e && (e.message || JSON.stringify(e)) || e)); throw e; }
    const rh = r.headers || {}, hs = new Headers();
    if (rh instanceof Headers) rh.forEach((v, k) => hs.set(k, v));
    else if (Array.isArray(rh)) for (const [k, v] of rh) hs.set(k, v);
    else if (rh && typeof rh === 'object') for (const [k, v] of Object.entries(rh)) if (typeof v === 'string') hs.set(k, v);
    const loc = hs.get('location');
    if (loc && loc.startsWith('https://')) hs.set('location', 'http://' + loc.slice(8));
    const status = r.status, responseBody = (method === 'HEAD' || [204, 205, 304].includes(status)) ? null : r.body;
    try { r.free?.(); } catch {}
    return new Response(responseBody, {status, headers: hs});
  }
  const hf = hostFetchNetwork({fetch: webtorFetch});

  const allowPrivate = P.get('allowprivate') === '1';
  const isFakeIp = ip => ip.startsWith('198.18.') || ip.startsWith('198.19.');
  const isPrivateIp = ip => { const [a, b] = ip.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31)
        || (a === 192 && (b === 168 || b === 0)) || (a === 198 && (b === 18 || b === 19 || b === 51)) || (a === 203 && b === 0) ; };
  const ipByName = new Map(), nameByIp = new Map(); let nextIp = 2;
  function resolveDns(name) {
    let ip = ipByName.get(name);
    if (!ip) {
      while ((nextIp & 255) === 0 || (nextIp & 255) === 255) nextIp++;
      ip = '198.18.' + ((nextIp >> 8) & 255) + '.' + (nextIp & 255); nextIp++;
      ipByName.set(name, ip); nameByIp.set(ip, name);
    }
    return Promise.resolve([ip]);
  }

  async function rawConnect(session) {
    const {hostname: ip, port} = session.target;
    let name = nameByIp.get(ip);
    if (!name) {
      // Not one of our fake DNS answers: a literal IP destination (e.g. DNS-over-TLS to 1.1.1.1:853, curl https://1.1.1.1). Allowed for public
      // addresses only; private/reserved ranges are refused (the Tor exit would not reach them anyway) unless allowprivate=1 or hostmap maps them.
      if (isFakeIp(ip)) throw new Error('raw: no hostname known for ' + ip);
      if (!hostmap.has(ip) && !allowPrivate && isPrivateIp(ip)) { log('raw refused private/reserved address ' + ip + ':' + port); throw new Error('raw: private address'); }
      name = ip;
    }
    const tor = await getTor();
    if (typeof tor.connect !== 'function') { log('raw refused ' + name + ':' + port + ': this webtor build has no connect() (use a webtor build with raw connect(), e.g. the default webtor-fix)'); throw new Error('raw: no connect()'); }
    const host = hostmap.get(name) || name;
    log('route RAW ' + name + ':' + port + (host !== name ? ' -> ' + host : ''));
    const s = await tor.connect(host, port);   // before first guest I/O: a failure rejects the guest's connect()
    const rd = session.readable.getReader(), wr = session.writable.getWriter();
    let closed = false; const closeAll = () => { if (closed) return; closed = true; try { s.close(); } catch {} };
    session.signal.addEventListener('abort', closeAll, {once: true});
    // guest -> Tor. A guest FIN can't be forwarded as a half-close (JsTorStream only has close()), so keep reading.
    (async () => { try { for (;;) { const {value, done} = await rd.read(); if (done) break; await s.write(value); } }
                   catch (e) { log('raw up error ' + name + ':' + port + ': ' + e); closeAll(); } })();
    try {
      for (;;) { const x = await s.read(16384); if (!x || !x.length) break; await wr.write(x instanceof Uint8Array ? x : Uint8Array.from(x)); }
      await wr.close();
    } catch (e) { log('raw down error ' + name + ':' + port + ': ' + e); throw e; }
    finally { closeAll(); }
  }

  const connectTcp = session => fetchPorts.has(session.target.port) ? hf.connectTcp(session) : rawConnect(session);
  return {network: createNetwork({connectTcp, resolveDns}), fetchPorts};
}
