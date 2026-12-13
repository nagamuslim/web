// In-memory folder shared live between JS and the guest (virtio-fs).
//   const share = memoryShare(); const vm = await boot({ share });
//   guest: mount -t virtiofs host /mnt
import { FSError } from './runtime/dist/index.js';

export function memoryShare() {
  const dir = (mode = 0o777) => ({ mode: 0o040000 | mode, kids: new Map(), uid: 0, gid: 0 });
  const file = (mode = 0o666) => ({ mode: 0o100000 | mode, buf: new Uint8Array(0), size: 0, uid: 0, gid: 0 });
  const root = dir();
  const resize = (n, size) => {
    if (size > n.buf.length) { const b = new Uint8Array(Math.max(size, n.buf.length * 2)); b.set(n.buf.subarray(0, n.size)); n.buf = b; }
    else if (size < n.size) n.buf.fill(0, size, n.size);
    n.size = size;
  };
  const attr = n => ({ mode: n.mode, size: BigInt(n.size ?? 0), uid: n.uid, gid: n.gid, nlink: 1 });
  const get = (p, name) => { const n = p.kids.get(name); if (!n) throw new FSError('ENOENT'); return n; };
  const add = (p, name, n, ctx) => { if (p.kids.has(name)) throw new FSError('EEXIST'); n.uid = ctx.uid; n.gid = ctx.gid; p.kids.set(name, n); return n; };
  const fs = {
    root,
    lookup: (p, name) => p.kids.get(name),
    getattr: attr,
    setattr(n, a) {
      if (a.mode !== undefined) n.mode = (n.mode & 0o170000) | (a.mode & 0o7777);
      if (a.uid !== undefined) n.uid = a.uid;
      if (a.gid !== undefined) n.gid = a.gid;
      if (a.size !== undefined) resize(n, Number(a.size));
      return attr(n);
    },
    mkdir: (p, name, c) => add(p, name, dir(c.mode & 0o7777), c),
    create: (p, name, _f, c) => { const node = add(p, name, file(c.mode & 0o7777), c); return { node, handle: node }; },
    unlink: (p, name) => { get(p, name); p.kids.delete(name); },
    rmdir: (p, name) => { if (get(p, name).kids.size) throw new FSError('ENOTEMPTY'); p.kids.delete(name); },
    rename(a, an, b, bn) { const n = get(a, an); a.kids.delete(an); b.kids.set(bn, n); },
    open: n => n,
    read: (n, _h, off, len) => n.buf.slice(Number(off), Math.min(n.size, Number(off) + len)),
    write(n, _h, off, data) { const o = Number(off); resize(n, Math.max(n.size, o + data.length)); n.buf.set(data, o); return data.length; },
    flush() {}, fsync() {}, release() {},
    opendir: n => n,
    readdir: n => [...n.kids].map(([name, node]) => ({ name, node })),
    releasedir() {},
  };
  // JS side. Paths are relative to the shared folder; parents are created on write.
  const parts = p => p.split('/').filter(x => x && x !== '.' && x !== '..');
  const find = p => parts(p).reduce((n, x) => n?.kids?.get(x), root);
  return {
    fs,
    writeFile(path, data) {
      const names = parts(path), name = names.pop();
      const parent = names.reduce((d, x) => d.kids.get(x) ?? (d.kids.set(x, dir()), d.kids.get(x)), root);
      const n = file();
      n.buf = new Uint8Array(data); n.size = n.buf.length;
      parent.kids.set(name, n);
    },
    readFile(path) { const n = find(path); if (!n?.buf) throw new Error(`no such file: ${path}`); return n.buf.slice(0, n.size); },
    files(node = root, base = '') {
      return [...node.kids].flatMap(([k, n]) => n.kids ? this.files(n, base + k + '/') : n.buf ? [base + k] : []);
    },
    list(path = '') { return [...(find(path)?.kids?.keys() ?? [])]; },
  };
}
