import type { MachinePluginInput } from "./plugin.ts";
export { bootConsole } from "./plugin.ts";
export type { Device } from "./virtio/device.ts";
export { blockDevice, type BlockStorage } from "./virtio/block.ts";
export { type Endpoint, serveDevice, serveDeviceError, workerDevice } from "./virtio/remote.ts";
export { type ConsoleDevice, consoleDevice } from "./virtio/console.ts";
export { entropyDevice } from "./virtio/entropy.ts";
export { type FS, type FSAttributes, type FSCreateContext, type FSDirectoryEntry, type FSDeviceOptions, FSError, type FSErrorCode, type FSSetAttributes, type FSStat, type FSTimestamp, fileSystemDevice, } from "./virtio/fs.ts";
export { type EthernetDevice, ethernetDevice, type EthernetDeviceOptions, type EthernetNetwork, ethernetNetwork, type EthernetPort, type MacAddress, } from "./virtio/net.ts";
export { type VsockConnection, type VsockDevice, vsockDevice } from "./virtio/vsock.ts";
type MaybePromise<T> = T | PromiseLike<T>;
/** The resources and boot configuration of a Linux machine. */
export interface BootMachineOptions {
    /** Virtual CPUs to boot, one Web Worker each. */
    cpus: number;
    /** Kernel command-line arguments, appended after `console=hvc0`. */
    args?: readonly string[];
    /** Plugins to configure in array order before the machine boots. */
    plugins?: readonly MachinePluginInput[];
    /** Initial ramdisk loaded into memory and passed to the kernel. */
    initcpio?: MaybePromise<ArrayBufferView>;
}
/**
 * A booted Linux machine: one shared WebAssembly memory, one Web Worker per
 * virtual CPU, and its virtio devices.
 */
export interface Machine extends Disposable, AsyncDisposable {
    /** The machine's physical memory. */
    readonly memory: WebAssembly.Memory;
    /** Settles when closed, rejecting if the machine failed unexpectedly. */
    readonly closed: Promise<void>;
    /** Idempotently shuts down the workers and owned devices. */
    close(): void;
}
export declare class MachinePanicError extends Error {
    constructor();
}
/**
 * Boots the packaged kernel and resolves once it is running: the devices
 * are live and the kernel is executing from then on. What runs next is up
 * to the initramfs and kernel command line.
 *
 * In a browser the page must be cross-origin isolated, because the
 * machine's memory is shared between workers.
 *
 * @example
 * ```ts
 * const machine = await bootMachine({
 *   cpus: navigator.hardwareConcurrency,
 *   initcpio: initramfs,
 *   plugins: [
 *     consoleDevice(input, output),
 *     entropyDevice(),
 *     blockDevice(disk),
 *   ],
 * });
 * ```
 */
export declare function bootMachine(options: BootMachineOptions): Promise<Machine>;
