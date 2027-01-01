/* torctl: supervisor + control API for webtor. The guest calls http://198.18.255.1/... which is answered here.
 * Restarts Tor when it stops working, downloads relays and GeoIP only when needed. Guest script: GET /torctl */
export const CONTROL_HOST = '198.18.255.1';
const GEOIP_URL = 'https://raw.githubusercontent.com/ipverse/country-ip-blocks/master/country/{cc}/ipv4-aggregated.txt';
const DAY = 864e5;

const SCRIPT = `#!/bin/sh
U=\${TORCTL_URL:-http://${CONTROL_HOST}}
get() { if command -v curl >/dev/null; then curl -sS "$U$1"; else wget -qO- "$U$1"; fi; }
post() { if command -v curl >/dev/null; then curl -sS -H 'X-Torctl: 1' --data-binary "$2" "$U$1"; else wget -qO- --header 'X-Torctl: 1' --post-data "$2" "$U$1"; fi; }
# some guest curl builds do not look in /etc/ssl/cert.pem by themselves
[ -f /etc/ssl/cert.pem ] && export CURL_CA_BUNDLE="\${CURL_CA_BUNDLE:-/etc/ssl/cert.pem}"
dl() { if command -v curl >/dev/null; then curl -sSf --compressed -m 600 -o "$2" "$1"; else wget -q -T 120 -O "$2" "$1"; fi; }
# large file: show a progress meter, ask for compression, give up on a stall and try again
big() {
  command -v curl >/dev/null || { wget -T 60 -O "$2" "$1"; return; }
  for try in 1 2 3; do
    curl -f --compressed --speed-limit 1000 --speed-time 45 -m 600 -o "$2" "$1" && return 0
    echo "try $try failed, using new circuits"; post /v1/newnym 1 >/dev/null; sleep 3
  done
  return 1
}
# join every file of a CollecTor folder whose name matches, 20 per connection
grab() {
  dl "$1/" "$3.list" || return 1
  names=$(grep -o "$2" "$3.list" | sort -u); total=0; for f in $names; do total=$((total + 1)); done
  [ $total -gt 0 ] || return 1
  : > "$3"; n=0; batch=''
  for f in $names; do
    batch="$batch $1/$f"; n=$((n + 1))
    if [ $((n % 20)) -eq 0 ] || [ $n -eq $total ]; then
      if command -v curl >/dev/null; then curl -sSf --compressed -m 300 $batch >> "$3" || return 1
      else for u in $batch; do wget -q -T 60 -O - "$u" >> "$3" || return 1; done; fi
      printf '\r  %s/%s files ' $n $total; batch=''
    fi
  done
  echo
}
# /mnt/host is a folder the page reads directly, so nothing has to cross the guest network
shared() { grep -q ' /mnt/host virtiofs ' /proc/mounts && mkdir -p /mnt/host/torctl 2>/dev/null; }
hand_over() {                  # consensus file [details file] [certs file]
  if shared && rm -f /mnt/host/torctl/* && cp "$1" /mnt/host/torctl/consensus \\
     && { [ -z "$2" ] || cp "$2" /mnt/host/torctl/details; } && { [ -z "$3" ] || cp "$3" /mnt/host/torctl/certs; }; then
    echo 'handed over through /mnt/host; checking signatures and loading...'
    post '/v1/load?from=host' 1; rm -f /mnt/host/torctl/*; return 0
  fi
  put consensus "$1" || return 1; [ -z "$2" ] || put details "$2" || return 1; [ -z "$3" ] || put certs "$3" || return 1
  echo 'checking signatures and loading...'; post /v1/load 1
}
# upload in 256 KB pieces: each has its own time limit and retry, and you can see it moving
send() { if command -v curl >/dev/null; then curl -sSf -m 60 -H 'X-Torctl: 1' -H 'Expect:' --data-binary "@$2" "$U$1" >/dev/null; else wget -q -T 60 -O /dev/null --header 'X-Torctl: 1' --post-file "$2" "$U$1"; fi; }
put() {
  size=262144; total=$(( ($(wc -c < "$2") + size - 1) / size )); i=0; piece=$(mktemp)
  while [ $i -lt $total ]; do
    dd if="$2" of="$piece" bs=$size skip=$i count=1 2>/dev/null
    printf '\\r  uploading %s: %s/%s ' "$1" $((i + 1)) $total
    send "/v1/upload/$1?part=$i&of=$total" "$piece" || send "/v1/upload/$1?part=$i&of=$total" "$piece" || { echo "failed at piece $((i + 1))"; rm -f "$piece"; return 1; }
    i=$((i + 1))
  done
  echo 'done'; rm -f "$piece"
}
case "$1" in
  status|log|torrc) get "/v1/$1" ;;
  exitnodes) get "/v1/exits?cc=$2" ;;
  set) post "/v1/set/$2" "$3" ;;
  newnym|refresh|restart) post "/v1/$1" 1 ;;
  upload)
    [ -f "$2" ] || { echo 'torctl upload <consensus-file> [details-file]'; exit 1; }
    hand_over "$2" "$3" '' ;;
  fetch)    # everything from CollecTor (Tor's public archive); the page checks the signatures
    b=\${TORCTL_COLLECTOR:-https://collector.torproject.org/recent/relay-descriptors}
    t=$(mktemp -d) || exit 1
    echo '1/3 relay index (about 3 MB)'
    d=$b/microdescs/consensus-microdesc
    dl "$d/" "$t/list" || { echo 'download failed'; rm -rf "$t"; exit 1; }
    f=$(grep -o '[0-9-]*-consensus-microdesc' "$t/list" | sort -u | tail -n 1)
    big "$d/$f" "$t/consensus" || { echo 'download failed, try again'; rm -rf "$t"; exit 1; }
    echo '2/3 signing certificates'
    grab "$b/certs" '[0-9A-F]\\{40\\}-[0-9-]*' "$t/certs" || { echo 'download failed'; rm -rf "$t"; exit 1; }
    echo '3/3 recent relay details (about 1 MB)'
    grab "$b/microdescs/micro" '[0-9-]*-micro-[0-9-]*' "$t/details" || { echo 'download failed'; rm -rf "$t"; exit 1; }
    hand_over "$t/consensus" "$t/details" "$t/certs"
    rm -rf "$t" ;;
  watch) while :; do get /v1/status; echo; sleep 3; done ;;
  edit) f=$(mktemp) && get /v1/torrc > "$f" && \${EDITOR:-vi} "$f" && post /v1/torrc "$(cat "$f")"; rm -f "$f" ;;
  *) echo 'torctl status | watch | restart | newnym | refresh | exitnodes [cc] | log | torrc | edit
torctl fetch                       (get the relay index with this guest, then load it)
torctl upload CONSENSUS [DETAILS]  (load files you already have)
torctl set exit id,sg/de/any   (groups tried left to right; "any" = no restriction)
torctl set ipv6 auto|prefer|only|off
torctl set ports 80,443,853' ;;
esac
`;


const lines = [];                                     // survives restarts
export const note = m => { lines.push(new Date().toISOString().slice(11, 19) + ' ' + m); if (lines.length > 1500) lines.shift(); };
const stats = {restarts: 0, reason: '-', since: 0};
let current = null;
let badRuns = 0;
let lastConsensus = 0;                                // size of the last complete consensus, for a percentage estimate                                      // restarts since a connection last worked, for backoff                                   // the live supervisor
const announce = (text, level) => globalThis.dispatchEvent?.(new CustomEvent('torctl-state', {detail: {text, level}}));
const uploads = {};
const sleep = ms => new Promise(r => setTimeout(r, ms));
const within = (promise, ms, what) => new Promise((ok, bad) => {
  const t = setTimeout(() => bad(new Error(what + ' timed out after ' + ms / 1000 + ' s')), ms);
  promise.then(v => { clearTimeout(t); ok(v); }, e => { clearTimeout(t); bad(e); });
});
const msg = e => String((e && e.message) || e);

/** 999 B, 1.0 KB, 3.1 MB ... : moves to the next unit once the number would need 4 digits */
export function size(n) {
  let i = 0;
  while (n >= 999.5 && i < 3) { n /= 1024; i++; }
  return (i && n < 99.95 ? n.toFixed(1) : Math.round(n)) + ' ' + ['B', 'KB', 'MB', 'GB'][i];
}
export function describe(raw, lastConsensus) {
  const [stage, ...rest] = String(raw).split('|'), [bytes, total, done, batches, retries] = rest.map(Number);
  let out = stage;
  if (stage === 'consensus') {
    const want = total || lastConsensus || 0, about = total ? '' : '~';
    out += want ? ` ${about}${Math.min(99, Math.floor(bytes * 100 / want))}%  ${size(bytes)} / ${about}${size(want)}` : ` ${size(bytes)} (total size not known)`;
  } else if (stage === 'relay-details' && batches) out += ` ${Math.floor(done * 100 / batches)}% (${done}/${batches} batches)  ${size(bytes)}`;
  return out + (retries ? `  retries: ${retries}` : '');
}

export const control = request => current ? current.handle(request) : Promise.resolve(new Response('starting\n', {status: 503}));

/** boot() resolves to a fresh webtor client. Returns an object with the same connect/request/close. */
export async function supervise(P, logUi, boot) {
  if (current) { current.close(); stats.restarts++; stats.reason = 'restarted by the page (Tor button)'; }
  const conf = {exit: '', ports: '80,443,853', ipv6: 'auto'};
  const log = m => { note(m); logUi(m); };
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
  if (saved) try { Object.assign(conf, parse(saved)); } catch (e) { note('saved torrc ignored: ' + msg(e)); }
  if (P.get('exit')) conf.exit = P.get('exit').toLowerCase().replace(/>/g, '/');
  if (P.get('exitports')) conf.ports = P.get('exitports');
  if (P.get('ipv6')) conf.ipv6 = P.get('ipv6');
  Object.assign(conf, parse(torrc()));                // a bad value stops startup instead of being ignored

  let lastDownload = 0, verified = false;
  let tor = null, state = 'starting', active = '-', dir = 'cached list', relays = 0, streak = 0, probeFails = 0;
  let closed = false, gen = 0, ready, timer, probing = false, refreshing = null, restarting = false;
  const progress = P.get('webtor') === 'webtor-fix' ? null : (await import(`./${P.get('webtor') || 'webtor-geo'}/webtor_wasm.js`)).directoryProgress;

  const geo = new Map();
  async function ranges(cc) {
    if (geo.has(cc)) return geo.get(cc);
    const url = (P.get('geoipurl') || GEOIP_URL).replace('{cc}', cc);
    const store = await globalThis.caches?.open('torctl').catch(() => null), hit = await store?.match(url);
    let text = hit && Date.now() - +hit.headers.get('x-at') < 7 * DAY ? await hit.text() : null;
    if (text === null) try {
      const r = await within(fetch(url), 30e3, 'GeoIP download');
      if (!r.ok) throw new Error('HTTP ' + r.status);
      text = await r.text();
      await store?.put(url, new Response(text, {headers: {'x-at': String(Date.now())}})).catch(() => {});
    } catch (e) {
      const old = await store?.match(url);
      if (!old) throw new Error('no GeoIP data for "' + cc + '": ' + msg(e));
      text = await old.text(); note('GeoIP ' + cc + ': using old copy (' + msg(e) + ')');
    }
    const pairs = [];
    for (const l of text.split('\n')) {
      const m = /^(\d+)\.(\d+)\.(\d+)\.(\d+)\/(\d+)\s*$/.exec(l); if (!m) continue;
      const base = ((+m[1] << 24) | (+m[2] << 16) | (+m[3] << 8) | +m[4]) >>> 0, size = 2 ** (32 - +m[5]);
      const lo = base - (base % size); pairs.push([lo, lo + size - 1]);
    }
    if (!pairs.length) throw new Error('empty GeoIP data for "' + cc + '"');
    pairs.sort((x, y) => x[0] - y[0]);
    const flat = pairs.flat(); geo.set(cc, flat); return flat;
  }
  const ipNum = s => s.split('.').reduce((n, b) => n * 256 + +b, 0);
  function inside(list, ip) {
    let lo = 0, hi = list.length / 2 - 1;
    while (lo <= hi) { const m = (lo + hi) >> 1; if (ip < list[2 * m]) hi = m - 1; else if (ip > list[2 * m + 1]) lo = m + 1; else return true; }
    return false;
  }
  const exits = async client => (await client.listExits()).split('\n').filter(Boolean).map(l => {
    const [nick, , ip, weight, web, v6] = l.split(' ');
    return {nick, ip, n: ipNum(ip), weight: +weight, web: web === '1', v6: v6 === '1'};
  });
  const groups = () => (conf.exit ? conf.exit.split('/') : ['any']).map(g => g.split(','));
  async function wantedRanges() {                      // union of every named country, or undefined
    const ccs = [...new Set(groups().flat())].filter(c => c !== 'any');
    return ccs.length ? Uint32Array.from((await Promise.all(ccs.map(ranges))).flat()) : undefined;
  }
  const supported = c => typeof c.setExitPreferences === 'function';

  async function apply(client) {
    if (!supported(client)) {
      if (conf.exit || conf.ipv6 !== 'auto') throw new Error('exit/ipv6 settings need webtor=webtor-geo');
      active = 'unsupported by this webtor build'; return;
    }
    const all = await exits(client), v6 = conf.ipv6 === 'prefer' || conf.ipv6 === 'only';
    let chosen, list;
    for (const ccs of groups()) {
      if (ccs.includes('any')) { if (all.some(e => v6 ? e.v6 : e.web)) { chosen = 'any'; break; } continue; }
      const parts = await Promise.all(ccs.map(ranges));
      if (all.some(e => (v6 ? e.v6 : e.web) && parts.some(p => inside(p, e.n)))) { chosen = ccs.join(','); list = Uint32Array.from(parts.flat()); break; }
    }
    if (!chosen) list = new Uint32Array(0);            // nothing matches: fail closed
    const pref = {auto: 'default', prefer: 'ipv6', only: 'ipv6only', off: 'ipv4'}[conf.ipv6];
    await within(client.setExitPreferences(list, Uint16Array.from(conf.ports.split(',').map(Number)), pref), 20e3, 'applying settings');
    active = chosen || 'none'; relays = await client.relayCount();
    note('exit group in use: ' + (chosen || 'NONE (no matching exit, connections are refused)'));
  }

  function refresh(why, supplied) {
    const client = tor, mine = gen;
    if (!client || !supported(client)) return Promise.resolve(false);
    return refreshing ||= (async () => {
      note('targeted directory download (' + why + ')'); dir = 'downloading';
      try {
        const wanted = await wantedRanges(), watch = setInterval(() => {
          try { const [stage, bytes] = progress().split('|'); if (stage === 'consensus') seen = +bytes; else if (seen) lastConsensus = seen; } catch {}
        }, 250);
        let seen = 0, n;
        try { n = await within(supplied ? client.loadDirectory(supplied.consensus, supplied.details, wanted, supplied.certs) : client.refreshConsensus(wanted), 600e3, 'directory download'); }
        finally { clearInterval(watch); }
        if (mine !== gen) return false;
        await apply(client); dir = 'targeted list loaded ' + new Date().toISOString().slice(11, 19) + ' UTC'; note('directory: ' + n + ' relays'); return true;
      } catch (e) { if (mine === gen) { dir = 'download failed (' + msg(e) + '), previous list kept'; note('directory failed: ' + msg(e)); } return false; }
      finally { if (mine === gen) refreshing = null; }
    })();
  }

  function discard(client) {                            // never wait for close(): it can block behind a dead stream
    if (client) within(client.close(), 3e3, 'close').catch(() => {});
  }
  async function start() {
    const mine = ++gen;
    for (let wait = 5e3; !closed && mine === gen; wait = Math.min(wait * 2, 12e4)) {
      let client = null;
      try {
        client = await within(boot(log), 120e3, 'bootstrap');
        if (closed || mine !== gen) { discard(client); return; }
        await apply(client);
        tor = client; state = 'up'; verified = false; lastDownload = 0; stats.since = Date.now(); streak = probeFails = 0; log('Tor client started'); announce('Tor: ready' + (stats.restarts ? ' (restarts: ' + stats.restarts + ')' : ''), 'ok');
        setTimeout(probe, 100);
        if (active === 'none') { lastDownload = Date.now(); if (!await refresh('no exit in the wanted country in the cached list')) probeFails = 1; }
        else if (P.get('refresh') === '1') refresh('refresh=1');
        return;
      } catch (e) {
        discard(client); stats.reason = 'bootstrap: ' + msg(e); log('Tor start failed: ' + msg(e) + ', retry in ' + wait / 1000 + ' s');
        await sleep(wait);
        if (!closed && mine === gen) stats.restarts++;
      }
    }
  }
  function restart(reason) {
    if (closed || restarting) return;
    restarting = true; stats.restarts++; stats.reason = reason; log('restarting Tor (#' + stats.restarts + '): ' + reason);
    announce('Tor: restarting #' + stats.restarts, 'warn');
    const old = tor; tor = null; state = 'restarting'; refreshing = null; dir = 'cached list';
    discard(old);
    const delay = reason === 'requested' ? 0 : Math.min(badRuns++ ? 5e3 * 2 ** (badRuns - 2) : 0, 12e4);
    if (delay) log('waiting ' + delay / 1000 + ' s before reconnecting');
    ready = sleep(delay).then(start).finally(() => { restarting = false; });
  }

  async function probe() {
    if (probing || !tor || restarting || (refreshing && active === 'none')) return;
    probing = true;
    if (active === 'none') {                            // wanted country not loaded: keep trying, restart if downloads fail
      try {
        if (Date.now() - lastDownload < (probeFails ? 0 : 6e5)) return;
        lastDownload = Date.now();
        if (await refresh('still no exit in the wanted country')) probeFails = 0;
        else if (++probeFails >= 2) restart('directory download keeps failing');
      } finally { probing = false; }
      return;
    }
    const client = tor, [host, port] = (P.get('probe') || '1.1.1.1:443').split(':');
    try {
      const s = await within(client.connect(host, +port), 30e3, 'health probe');
      s.close?.().catch?.(() => {}); probeFails = 0; streak = 0; verified = true; badRuns = 0;
    } catch (e) {
      if (client === tor) {
        probeFails++; note('health probe failed (' + probeFails + '): ' + msg(e));
        if (probeFails === 1) within(client.newIdentity?.() || Promise.resolve(), 10e3, 'new identity').catch(() => {});
        else if (!refreshing || probeFails >= 4) restart('no connection through Tor: ' + msg(e));
      }
    } finally { probing = false; }
  }
  const every = +(P.get('probesec') || 60);
  let ticks = 0;
  timer = setInterval(() => {                           // probe regularly, sooner when connections are failing
    ticks += 5;
    if (ticks >= every || streak >= 3 || probeFails) { ticks = 0; probe(); }
  }, 5000);

  async function live() {
    if (!tor) await within(ready, 60e3, 'waiting for Tor').catch(() => {});
    if (!tor) throw new Error('Tor is ' + state);
    return tor;
  }
  async function tracked(promise, what) {
    try { const v = await within(promise, 60e3, what); streak = 0; return v; }
    catch (e) { streak++; throw e; }
  }

  const text = (body, status = 200) => new Response(body.endsWith('\n') ? body : body + '\n', {status, headers: {'content-type': 'text/plain; charset=utf-8'}});
  const status = () => {
    let now = '';
    try { now = describe(progress(), lastConsensus); } catch {}
    return `tor: ${state === 'up' && !verified ? 'started, connection not confirmed yet' : state}${state === 'up' ? ' for ' + Math.round((Date.now() - stats.since) / 1000) + ' s' : ''}
restarts: ${stats.restarts}  (last reason: ${stats.reason})
failing connections in a row: ${streak}
relays loaded: ${relays}
wanted exit: ${conf.exit || 'any'}
exit group in use: ${active}
ipv6: ${conf.ipv6}  ports: ${conf.ports}
directory: ${dir}${refreshing ? '  [' + now + ']' : ''}`;
  };
  async function handle(request) {
    const url = new URL(request.url), path = url.pathname, post = request.method === 'POST';
    try {
      if (path === '/torctl') return text(SCRIPT);
      if (post && request.headers.get('x-torctl') !== '1') return text('missing X-Torctl header', 403);
      if (path === '/v1/log') return text(lines.join('\n') || '(empty)');
      if (path === '/v1/torrc' && !post) return text(torrc());
      if (path === '/v1/status') return text(status());
      if (path === '/v1/restart' && post) { restart('requested'); return text('restarting, see: torctl status'); }
      if (post && (path === '/v1/torrc' || path.startsWith('/v1/set/'))) {
        const body = (await request.text()).trim();
        const key = {'/v1/set/exit': 'ExitCountries', '/v1/set/ports': 'ExitPorts', '/v1/set/ipv6': 'IPv6'}[path];
        if (path !== '/v1/torrc' && (!key || body.includes('\n'))) return text('usage: torctl set exit|ipv6|ports VALUE', 400);
        const next = parse(key ? torrc() + key + ' ' + (body === 'any' ? '' : body) : body);
        const before = {...conf}; Object.assign(conf, next);
        try { if (tor) await apply(tor); } catch (e) { Object.assign(conf, before); throw e; }
        save('torctl.torrc', torrc());
        if (tor && active === 'none') { refresh('new country selected'); return text('saved; fetching relays for that country, see: torctl status'); }
        return text(tor ? 'ok, exit group in use: ' + active : 'saved, applies when Tor is up');
      }
      if (!tor || !supported(tor)) return text('Tor is ' + state + ' (or this webtor build has no control support)', 503);
      if (post && /^\/v1\/upload\/(consensus|details|certs)$/.test(path)) {
        const name = path.split('/').pop(), bytes = new Uint8Array(await request.arrayBuffer());
        const part = +(url.searchParams.get('part') || 0), of = +(url.searchParams.get('of') || 1);
        if (!bytes.length || !(of >= 1 && of <= 200 && part >= 0 && part < of)) return text('empty or bad piece', 400);
        if (part === 0 || uploads[name]?.length !== of) uploads[name] = new Array(of);
        uploads[name][part] = bytes;
        const got = uploads[name].filter(Boolean), total = got.reduce((n, b) => n + b.length, 0);
        if (total > 4e7) { delete uploads[name]; return text('too large', 400); }
        if (got.length === of) note('received ' + name + ': ' + size(total));
        return text('received ' + name + ' ' + (part + 1) + '/' + of + ', ' + size(total));
      }
      if (path === '/v1/load' && post) {
        if (url.searchParams.get('from') === 'host') {
          const share = globalThis.__share;
          if (!share) return text('this page has no shared folder', 400);
          for (const name of ['consensus', 'details', 'certs']) {
            delete uploads[name];
            try { uploads[name] = [share.readFile('torctl/' + name)]; note('read ' + name + ' from /mnt/host: ' + size(uploads[name][0].length)); } catch {}
          }
        }
        if (!uploads.consensus) return text('upload a consensus first', 400);
        if (refreshing) return text('a download is already running, try: torctl restart', 409);
        const join = pieces => {
          if (!pieces) return undefined;
          if (pieces.filter(Boolean).length !== pieces.length) throw new Error('upload incomplete, send it again');
          const all = new Uint8Array(pieces.reduce((n, b) => n + b.length, 0));
          pieces.reduce((at, b) => (all.set(b, at), at + b.length), 0);
          return new TextDecoder().decode(all);
        };
        const supplied = {consensus: join(uploads.consensus), details: join(uploads.details), certs: join(uploads.certs)};
        delete uploads.consensus; delete uploads.details; delete uploads.certs;
        const ok = await within(refresh('uploaded files', supplied), 100e3, 'loading').catch(() => null);
        return text(ok === null ? 'still loading, see: torctl status' : ok ? 'loaded and verified, ' + relays + ' relays, exit group in use: ' + active : dir, ok === false ? 400 : 200);
      }
      if (path === '/v1/newnym' && post) { await within(tor.newIdentity(), 20e3, 'new identity'); return text('ok, new circuits from now on'); }
      if (path === '/v1/refresh' && post) { refresh('requested'); return text('download started, see: torctl status'); }
      if (path === '/v1/exits') {
        const cc = (url.searchParams.get('cc') || '').toLowerCase();
        if (cc && !/^[a-z]{2}$/.test(cc)) return text('bad country code', 400);
        const list = cc ? await ranges(cc) : null;
        const found = (await exits(tor)).filter(e => !list || inside(list, e.n)).sort((x, y) => y.weight - x.weight);
        return text(found.length + ' exits in the loaded list\n' + found.slice(0, 40).map(e => `${e.nick.padEnd(20)} ${e.ip.padEnd(16)} weight ${e.weight}${e.web ? '' : ' no-web'}${e.v6 ? ' ipv6' : ''}`).join('\n'));
      }
      return text('unknown command', 404);
    } catch (e) { return text('error: ' + msg(e), 400); }
  }

  const facade = {
    handle,
    connect: async (host, port) => tracked((await live()).connect(host, port), 'connect'),
    request: async (...args) => tracked((await live()).request(...args), 'request'),
    close: async () => { if (closed) return; closed = true; gen++; clearInterval(timer); const old = tor; tor = null; state = 'closed'; discard(old); },
  };
  current = facade;
  ready = start();
  await within(ready, 90e3, 'first start').catch(() => {});   // keep retrying in the background
  return facade;
}
