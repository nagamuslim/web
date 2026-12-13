import type { Machine } from "./index.ts";
import { type MachinePlugin, type MachinePluginInput } from "./plugin.ts";
import type { Device } from "./virtio/device.ts";
export interface ConfiguredMachine {
    readonly args: readonly string[];
    readonly devices: readonly Device[];
    readonly plugins: readonly MachinePlugin[];
}
export declare function configure_machine(args: readonly string[], inputs: readonly MachinePluginInput[], bootConsole?: ReadableStream<Uint8Array>): Promise<ConfiguredMachine>;
export declare function run_machine_booted(plugins: readonly MachinePlugin[], machine: Machine): Promise<void>;
