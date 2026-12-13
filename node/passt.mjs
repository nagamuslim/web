// Run passt (Linux only: apt install passt) and exchange Ethernet frames with it.
// passt socket format: each frame is prefixed by its length, 4 bytes big-endian.
import { spawn } from 'node:child_process';
import { chown, mkdtemp, rm } from 'node:fs/promises';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// DHCP offers the guest this machine's resolvers. A loopback resolver (127.x) is only usable with allowLocal.
/** allowLocal: the gateway 10.0.2.2 reaches this machine's loopback. tcp/udp: forward "HOSTPORT:GUESTPORT" from 127.0.0.1. */
export async function startPasst(onFrame, { allowLocal = false, tcp = [], udp = [] } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'passt-'));
  const path = join(dir, 'sock');
  // started by root, passt drops to "nobody", which must still be able to write in this directory
  if (process.getuid() === 0) await chown(dir, 65534, 65534);
  const args = ['-f', '-1', '-q', '-s', path, '-a', '10.0.2.15', '-n', '24', '-g', '10.0.2.2'];
  if (!allowLocal) args.push('--no-map-gw');
  for (const p of tcp) args.push('-t', `127.0.0.1/${p}`);
  for (const p of udp) args.push('-u', `127.0.0.1/${p}`);
  const child = spawn('passt', args, { stdio: ['ignore', 'ignore', 'pipe'] });
  let errors = '', failure;
  child.stderr.on('data', d => { errors = (errors + d).slice(-2000); });
  child.on('error', e => { failure = e; });
  const stop = async () => { child.kill(); await rm(dir, { recursive: true, force: true }); };

  let socket;
  for (let i = 0; !socket; i++) {
    socket = await new Promise(resolve => {
      const s = connect(path, () => resolve(s));
      s.once('error', () => resolve(null));
    });
    if (socket) break;
    if (failure || child.exitCode !== null || i > 100) {
      await stop();
      throw new Error(`passt did not start: ${failure?.message ?? errors.trim()}`);
    }
    await new Promise(r => setTimeout(r, 50));
  }

  let buffer = Buffer.alloc(0);
  socket.on('data', data => {
    buffer = buffer.length ? Buffer.concat([buffer, data]) : data;
    while (buffer.length >= 4) {
      const end = 4 + buffer.readUInt32BE(0);
      if (buffer.length < end) break;
      onFrame(new Uint8Array(buffer.subarray(4, end)));   // a copy
      buffer = buffer.subarray(end);
    }
  });
  socket.on('error', () => {});
  return {
    send(frame) {
      if (socket.destroyed || socket.writableLength > 1 << 20) return;   // drop, as a full link would
      const head = Buffer.alloc(4);
      head.writeUInt32BE(frame.length);
      socket.write(Buffer.concat([head, frame]));
    },
    async close() { socket.destroy(); await stop(); },
  };
}
