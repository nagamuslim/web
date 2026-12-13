// A second NIC (eth1) whose Ethernet frames go to a host-side passt process: TCP, UDP and ping, not only TCP.
// Shared by Node (node/passt.mjs, in process) and the browser (WebSocket to node/serve.mjs).
import { ethernetDevice, ethernetNetwork } from './runtime/dist/index.js';

export const HOST_NIC_MAC = [0x02, 0, 0, 0, 1, 1];   // extra-hostnet.cpio matches this address

/** send(frame): guest -> host. Feed host -> guest frames to receive(frame). */
export function hostNic(send) {
  const network = ethernetNetwork();
  const plugin = ethernetDevice(network, { macAddress: HOST_NIC_MAC });
  const port = network.addPort(frame => send(frame));
  return { plugin, receive: frame => port.send(frame).catch(() => {}) };
}
