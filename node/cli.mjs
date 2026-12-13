#!/usr/bin/env node
// systemd-wasm [--net] [--host-nic [--nic-backend=auto|passt|js]] [--allow-local] [--cpus=N] [--kernel] [-c "command"]     Interactive exit: Ctrl-]
import { parseArgs } from 'node:util';
import { boot } from './index.mjs';

const { values: v } = parseArgs({ options: {
  net: { type: 'boolean' }, 'host-nic': { type: 'boolean' }, 'nic-backend': { type: 'string' }, 'allow-local': { type: 'boolean' }, cpus: { type: 'string' }, kernel: { type: 'boolean' },
  command: { type: 'string', short: 'c' } } });
// Known guest noise (about 10 per boot, also seen in browsers); shown with --kernel.
if (!v.kernel) {
  const write = process.stderr.write.bind(process.stderr);
  process.stderr.write = (chunk, ...rest) =>
    String(chunk).startsWith('error running user module: RangeError: WebAssembly.Table.get()') ? true : write(chunk, ...rest);
}
const interactive = v.command === undefined;
const vm = await boot({
  net: v.net ? 'host' : 'none',
  hostNet: v['host-nic'] && { backend: v['nic-backend'] ?? 'auto' },
  allowLocal: v['allow-local'],
  ...(v.cpus && { cpus: Number(v.cpus) }),
  onData: interactive ? b => process.stdout.write(b) : undefined,
  onKernel: v.kernel ? b => process.stderr.write(b) : undefined,
});

if (!interactive) {
  const r = await vm.exec(`(\n${v.command}\n)`)   // subshell, so `exit N` works;
  await vm.close();
  process.stdout.write(r.output, () => process.exit(r.code));
} else {
  const tty = process.stdin.isTTY;
  if (tty) {
    process.stdin.setRawMode(true);
    const size = () => vm.resize(process.stdout.columns, process.stdout.rows);
    process.stdout.on('resize', size); size();
  }
  const quit = async code => { if (tty) process.stdin.setRawMode(false); await vm.close(); process.exit(code); };
  process.stdin.on('data', d => (d.includes(0x1d) ? quit(0) : vm.write(d)));
  vm.write('\n');
  vm.closed.then(() => quit(0), e => { console.error(e.message); quit(1); });
}
