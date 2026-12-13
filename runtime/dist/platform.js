// SPDX-License-Identifier: MIT
// The seam between web APIs (browsers) and node builtins (node, deno).
// Selected at runtime by the presence of process.getBuiltinModule, so bundlers
// only ever see the web path and never try to resolve node builtins.
import { listen_endpoint, post_endpoint } from "./endpoint.js";
import { assert } from "./util.js";
function worker_handle(endpoint, terminate, handlers) {
    const stop_listening = listen_endpoint(endpoint, {
        message: handlers.on_message,
        error: handlers.on_error,
    });
    return {
        post: (message, transfer) => post_endpoint(endpoint, message, transfer),
        terminate: async () => {
            stop_listening();
            await terminate();
        },
    };
}
const web = {
    async load_wasm(url) {
        const response = await fetch(url);
        // native code caching is only supported with the *Streaming functions, so use it:
        const module = await WebAssembly.compileStreaming(response.clone());
        const bytes = new Uint8Array(await response.arrayBuffer());
        return { bytes, module };
    },
    spawn_worker(name, handlers) {
        const worker = new Worker(new URL("./worker.js", import.meta.url), {
            type: "module",
            name,
        });
        return worker_handle(worker, () => worker.terminate(), handlers);
    },
    worker_endpoint() {
        return self;
    },
    quit() {
        self.close();
    },
};
function node(getBuiltinModule, process) {
    const { readFile } = getBuiltinModule("node:fs/promises");
    const { Worker, parentPort } = getBuiltinModule("node:worker_threads");
    return {
        async load_wasm(url) {
            const bytes = await readFile(url);
            return { bytes, module: await WebAssembly.compile(bytes) };
        },
        spawn_worker(name, handlers) {
            const worker = new Worker(new URL("./worker.js", import.meta.url), {
                name,
            });
            return worker_handle(worker, () => worker.terminate(), handlers);
        },
        worker_endpoint() {
            assert(parentPort, "not in a worker");
            return parentPort;
        },
        quit() {
            process.exit(0);
        },
    };
}
const process = globalThis.process;
const getBuiltinModule = process?.getBuiltinModule;
export const platform = getBuiltinModule && process ? node(getBuiltinModule, process) : web;
