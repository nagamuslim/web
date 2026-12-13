// Picks what is behind eth1: passt if it can start (Linux), else the pure-Node NAT in nat.mjs.
import { startNat } from './nat.mjs';
import { startPasst } from './passt.mjs';

/** backend: 'auto' (default), 'passt' or 'js'. */
export async function startHostLink(onFrame, { backend = 'auto', ...options } = {}) {
  if (backend === 'js') return startNat(onFrame, options);
  try { return await startPasst(onFrame, options); }
  catch (e) {
    if (backend === 'passt') throw e;
    console.error('eth1: passt is not available, using the built-in Node NAT');
    return startNat(onFrame, options);
  }
}
