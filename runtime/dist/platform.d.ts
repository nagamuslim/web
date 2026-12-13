import { type Endpoint } from "./endpoint.ts";
export interface WorkerHandle {
    post(message: unknown, transfer?: Transferable[]): void;
    terminate(): Promise<void>;
}
export interface WorkerHandlers {
    on_message(message: unknown): void;
    on_error(error: Error): void;
}
interface Platform {
    load_wasm(url: URL): Promise<{
        bytes: Uint8Array<ArrayBuffer>;
        module: WebAssembly.Module;
    }>;
    spawn_worker(name: string, handlers: WorkerHandlers): WorkerHandle;
    worker_endpoint(): Endpoint;
    quit(): void;
}
export declare const platform: Platform;
export {};
