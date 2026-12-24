/* torctl: control API for webtor, called from the guest as http://198.18.255.1/... (answered here, never leaves the page).
 * Exit fallback, automatic full-directory refresh, automatic GeoIP update. Guest script: GET /torctl */
export const CONTROL_HOST = '198.18.255.1';
const GEOIP_URL = 'https://gitlab.torproject.org/tpo/core/tor/-/raw/main/src/config/geoip';
const DAY = 864e5;

const SCRIPT = `#!/bin/sh
U=\${TORCTL_URL:-http://${CONTROL_HOST}}
get() { if command -v curl >/dev/null; then curl -sS "$U$1"; else wget -qO- "$U$1"; fi; }
post() { if command -v curl >/dev/null; then curl -sS -H 'X-Torctl: 1' --data-binary "$2" "$U$1"; else wget -qO- --header 'X-Torctl: 1' --post-data "$2" "$U$1"; fi; }
case "$1" in
  status|countries|log|torrc) get "/v1/$1" ;;
  exitnodes) get "/v1/exits?cc=$2" ;;
  set) post "/v1/set/$2" "$3" ;;
  newnym|refresh) post "/v1/$1" 1 ;;
  geoip) post /v1/geoip 1 ;;
  edit) f=$(mktemp) && get /v1/torrc > "$f" && \${EDITOR:-vi} "$f" && post /v1/torrc "$(cat "$f")"; rm -f "$f" ;;
  *) echo 'torctl status | countries | exitnodes [cc] | newnym | refresh | geoip | log | torrc | edit
torctl set exit id,sg/de/any   (groups tried left to right; "any" = no restriction)
torctl set ipv6 auto|prefer|only|off
torctl set ports 80,443,853' ;;
esac
`;

export function createController(P, log) {
  const lines = [], conf = {exit: '', ports: '80,443,853', ipv6: 'auto'};
  const note = m => { lines.push(new Date().toISOString().slice(11, 19) + ' ' + m); if (lines.length > 300) lines.shift(); };
  const state = {tor: null, active: '(starting)', refresh: 'waiting', relays: 0, geoip: 'bundled files', applied: null};
  let live = null;                                   // Map cc -> [start,end,...] from a downloaded geoip file
  const files = new Map();

  const load = k => { try { return localStorage.getItem(k); } catch { return null; } };
  const save = (k, v) => { try { localStorage.setItem(k, v); } catch {} };
  const torrc = () => `# groups tried left to right, e.g. id,sg/de/any . Empty = any country\nExitCountries ${conf.exit}\nExitPorts ${conf.ports}\n# auto | prefer | only | off\nIPv6 ${conf.ipv6}\n`;

  function parse(text) {
    const next = {exit: '', ports: '80,443,853', ipv6: 'auto'};
    for (const raw of text.split('\n')) {
      const l = raw.trim(); if (!l || l.startsWith('#')) continue;
      const [key, ...rest] = l.split(/\s+/), v = rest.join('').toLowerCase();
      if (key === 'ExitCountries') next.exit = v.replace(/>/g, '/').replace(/[{}]/g, '');
      else if (key === 'ExitPorts') next.ports = v;
      else if (key === 'IPv6') next.ipv6 = v;
      else throw new Error('unknown option: ' + key);
    }
    if (next.exit && !/^([a-z]{2}|any)([,/]([a-z]{2}|any))*$/.test(next.exit)) throw new Error('bad ExitCountries: ' + next.exit);
    if (!/^\d+(,\d+)*$/.test(next.ports) || next.ports.split(',').some(p => +p < 1 || +p > 65535)) throw new Error('bad ExitPorts');
    if (!['auto', 'prefer', 'only', 'off'].includes(next.ipv6)) throw new Error('bad IPv6 value');
    return next;
  }

  const saved = load('torctl.torrc');
  if (saved) try { Object.assign(conf, parse(saved)); } catch (e) { note('saved torrc ignored: ' + e.message); }
  // URL parameters win over the saved file
  if (P.get('exit')) conf.exit = P.get('exit').toLowerCase().replace(/>/g, '/');
  if (P.get('exitports')) conf.ports = P.get('exitports');
  if (P.get('ipv6')) conf.ipv6 = P.get('ipv6');
  Object.assign(conf, parse(torrc()));               // validate; a bad value stops startup instead of being ignored

  async function ranges(cc) {
    if (live) return live.get(cc) || [];
    if (!files.has(cc)) {
      const r = await fetch(new URL('./geoip/' + cc + '.bin', import.meta.url));
      if (r.status === 404) files.set(cc, []);
      else if (!r.ok) throw new Error('GeoIP fetch failed: ' + r.status);
      else files.set(cc, Array.from(new Uint32Array(await r.arrayBuffer())));
    }
    return files.get(cc);
  }
  const ipNum = s => s.split('.').reduce((n, b) => n * 256 + +b, 0);
  function inside(list, ip) {                        // list is sorted, non-overlapping pairs
    let lo = 0, hi = list.length / 2 - 1;
    while (lo <= hi) { const m = (lo + hi) >> 1; if (ip < list[2 * m]) hi = m - 1; else if (ip > list[2 * m + 1]) lo = m + 1; else return true; }
    return false;
  }
  async function exits() {
    return (await state.tor.listExits()).split('\n').filter(Boolean).map(l => {
      const [nick, fp, ip, weight, web, v6] = l.split(' ');
      return {nick, fp, ip, n: ipNum(ip), weight: +weight, web: web === '1', v6: v6 === '1'};
    });
  }

  let queue = Promise.resolve();
  const apply = () => (queue = queue.catch(() => {}).then(applyNow));   // one at a time
  async function applyNow() {
    const all = await exits(), needV6 = conf.ipv6 === 'prefer' || conf.ipv6 === 'only';
    let chosen, list;                                // list undefined = any country
    for (const group of conf.exit ? conf.exit.split('/') : ['any']) {
      const ccs = group.split(',');
      if (ccs.includes('any')) { if (all.some(e => needV6 ? e.v6 : e.web)) { chosen = 'any'; break; } continue; }
      const parts = await Promise.all(ccs.map(ranges));
      if (all.some(e => (needV6 ? e.v6 : e.web) && parts.some(p => inside(p, e.n)))) {
        chosen = group; list = new Uint32Array(parts.reduce((n, p) => n + p.length, 0));
        const pairs = []; for (const p of parts) for (let i = 0; i < p.length; i += 2) pairs.push([p[i], p[i + 1]]);
        list.set(pairs.flat()); break;
      }
    }
    if (!chosen) list = new Uint32Array(0);          // nothing matches: fail closed
    const pref = {auto: 'default', prefer: 'ipv6', only: 'ipv6only', off: 'ipv4'}[conf.ipv6];
    const key = [chosen, conf.ports, pref, list ? list.length + ':' + list[0] : ''].join('|');
    if (key !== state.applied) {
      await state.tor.setExitPreferences(list, Uint16Array.from(conf.ports.split(',').map(Number)), pref);
      state.applied = key; note('exit group in use: ' + (chosen || 'NONE (no matching exit, connections are refused)'));
    }
    state.active = chosen || 'none';
    state.relays = await state.tor.relayCount();
  }

  async function updateGeoip(force) {
    const url = P.get('geoipurl') || GEOIP_URL, store = await globalThis.caches?.open('torctl').catch(() => null);
    let text, hit = await store?.match(url);
    if (hit && !force && Date.now() - +hit.headers.get('x-at') < 30 * DAY) text = await hit.text();
    else {
      const r = await state.tor.request('GET', url, {}, null, 300000);
      if (r.status !== 200) throw new Error('HTTP ' + r.status);
      text = new TextDecoder().decode(r.body);
    }
    const next = new Map(); let n = 0;
    for (const l of text.split('\n')) {
      const m = /^(\d+),(\d+),([A-Z]{2})\s*$/.exec(l); if (!m) continue;
      const cc = m[3].toLowerCase(); if (!next.has(cc)) next.set(cc, []);
      next.get(cc).push(+m[1], +m[2]); n++;
    }
    if (n < 10000) throw new Error('not a geoip file (' + n + ' ranges)');
    live = next; state.geoip = n + ' ranges downloaded'; state.applied = null;
    if (!hit || force) await store?.put(url, new Response(text, {headers: {'x-at': String(Date.now())}})).catch(() => {});
  }

  let refreshing = null;
  function refresh() {
    return refreshing ||= (async () => {
      state.refresh = 'downloading full directory';
      try {
        const n = await state.tor.refreshConsensus();
        state.refresh = 'full directory loaded ' + new Date().toISOString().slice(11, 19) + ' UTC'; note('directory refreshed: ' + n + ' relays');
        await apply(); return true;
      } catch (e) { state.refresh = 'failed, will retry (still using previous list)'; note('refresh failed: ' + (e.message || e)); return false; }
      finally { refreshing = null; }
    })();
  }

  let ready;
  /** Call once with the new client. Resolves when guest connections may start. */
  function attach(tor) {
    if (typeof tor.setExitPreferences !== 'function') {
      if (conf.exit || conf.ipv6 !== 'auto') throw new Error('exit/ipv6 settings need webtor=webtor-geo');
      state.active = 'unsupported by this webtor build'; return ready = Promise.resolve();
    }
    state.tor = tor;
    ready = (async () => {
      await apply();
      const first = (async () => {                    // background loop: full list, then hourly
        for (let wait = 30e3; P.get('refresh') !== '0'; ) {
          const ok = await refresh();
          if (ok) break;
          await new Promise(r => setTimeout(r, wait)); wait = Math.min(wait * 2, 6e5);
        }
      })();
      first.then(async () => {
        if (P.get('refresh') !== '0') setInterval(refresh, 36e5);
        if (P.get('geoipupdate') !== '0') try { await updateGeoip(false); await apply(); note('geoip updated'); }
        catch (e) { note('geoip update failed, using bundled files: ' + (e.message || e)); }
      });
      // wanted country not in the cached list: give the full list a chance before letting connections fail
      if (state.active === 'none') await Promise.race([first, new Promise(r => setTimeout(r, 90e3))]);
    })();
    return ready;
  }

  const text = (body, status = 200) => new Response(body.endsWith('\n') ? body : body + '\n', {status, headers: {'content-type': 'text/plain; charset=utf-8'}});
  async function handle(request) {
    const url = new URL(request.url), path = url.pathname, post = request.method === 'POST';
    try {
      if (path === '/torctl') return text(SCRIPT);
      if (post && request.headers.get('x-torctl') !== '1') return text('missing X-Torctl header', 403);
      if (path === '/v1/log') return text(lines.join('\n') || '(empty)');
      if (path === '/v1/torrc' && !post) return text(torrc());
      if (path === '/v1/status') return text(`tor: ${state.tor ? 'up' : 'starting'}\nrelays loaded: ${state.relays}\nwanted exit: ${conf.exit || 'any'}\nexit group in use: ${state.active}\nipv6: ${conf.ipv6}  ports: ${conf.ports}\ndirectory: ${state.refresh}\ngeoip: ${state.geoip}`);
      if (post && (path === '/v1/torrc' || path.startsWith('/v1/set/'))) {
        const body = (await request.text()).trim();
        const key = {'/v1/set/exit': 'ExitCountries', '/v1/set/ports': 'ExitPorts', '/v1/set/ipv6': 'IPv6'}[path];
        if (path !== '/v1/torrc' && (!key || body.includes('\n'))) return text('usage: torctl set exit|ipv6|ports VALUE', 400);
        // for "set", a later line overrides the earlier one
        const next = parse(key ? torrc() + key + ' ' + (body === 'any' ? '' : body) : body);
        if (!state.tor) return text('Tor is not ready yet', 503);
        Object.assign(conf, next); save('torctl.torrc', torrc()); await apply();
        return text('ok, exit group in use: ' + state.active);
      }
      if (!state.tor) return text('Tor is not ready yet (or this webtor build has no control support)', 503);
      if (path === '/v1/newnym' && post) { await state.tor.newIdentity(); return text('ok, new circuits from now on'); }
      if (path === '/v1/refresh' && post) { refresh(); return text('refresh started, see: torctl status'); }
      if (path === '/v1/geoip' && post) { await updateGeoip(true); await apply(); return text('ok, ' + state.geoip); }
      if (path === '/v1/exits') {
        const cc = (url.searchParams.get('cc') || '').toLowerCase();
        if (cc && !/^[a-z]{2}$/.test(cc)) return text('bad country code', 400);
        const list = cc ? await ranges(cc) : null;
        const found = (await exits()).filter(e => !list || inside(list, e.n)).sort((a, b) => b.weight - a.weight);
        return text(found.length + ' exits\n' + found.slice(0, 40).map(e => `${e.nick.padEnd(20)} ${e.ip.padEnd(16)} weight ${e.weight}${e.web ? '' : ' no-web'}${e.v6 ? ' ipv6' : ''}`).join('\n'));
      }
      if (path === '/v1/countries') {
        let codes = live ? [...live.keys()] : null;
        if (!codes) { const r = await fetch(new URL('./geoip/index.txt', import.meta.url)); if (!r.ok) throw new Error('geoip/index.txt missing'); codes = (await r.text()).split(/\s+/).filter(Boolean); }
        const all = await exits(), out = [];
        for (const cc of codes) { const l = await ranges(cc), n = all.filter(e => e.web && inside(l, e.n)).length; if (n) out.push([cc, n]); }
        return text(out.sort((a, b) => b[1] - a[1]).map(([c, n]) => c + ' ' + n).join('\n') || '(none)');
      }
      return text('unknown command', 404);
    } catch (e) { return text('error: ' + (e && e.message || e), 400); }
  }
  return {attach, handle, note, whenReady: () => ready};
}
