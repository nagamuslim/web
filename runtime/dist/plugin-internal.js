// SPDX-License-Identifier: MIT
import { machinePlugin, } from "./plugin.js";
import { VirtioBus } from "./virtio/bus.js";
function machine_plugin(input) {
    return machinePlugin in input ? input[machinePlugin]() : input;
}
export async function configure_machine(args, inputs, bootConsole = new ReadableStream()) {
    const configured_args = [...args];
    const devices = [];
    const setup = {
        bootConsole,
        args: {
            add(...next) {
                configured_args.push(...next);
            },
        },
        devices: {
            add(...next) {
                devices.push(...next);
            },
        },
    };
    const plugins = [];
    try {
        for (const input of inputs) {
            const plugin = machine_plugin(input);
            plugins.push(plugin);
            await plugin.configure(setup);
        }
    }
    catch (error) {
        await new VirtioBus(devices).close().catch(() => { });
        throw error;
    }
    return {
        args: configured_args,
        devices,
        plugins,
    };
}
export async function run_machine_booted(plugins, machine) {
    for (const plugin of plugins)
        await plugin.booted?.(machine);
}
