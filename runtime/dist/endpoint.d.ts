interface EventEndpoint {
    postMessage(message: unknown, transfer?: Transferable[]): void;
    addEventListener(type: "message", listener: (event: MessageEvent) => void): void;
    addEventListener(type: "messageerror", listener: (event: MessageEvent) => void): void;
    addEventListener(type: "error", listener: (event: ErrorEvent) => void): void;
    removeEventListener(type: "message", listener: (event: MessageEvent) => void): void;
    removeEventListener(type: "messageerror", listener: (event: MessageEvent) => void): void;
    removeEventListener(type: "error", listener: (event: ErrorEvent) => void): void;
    start?(): void;
}
export interface EmitterEndpoint {
    postMessage(message: unknown): void;
    on(type: "message", listener: (message: unknown) => void): void;
    on(type: "messageerror", listener: (error: Error) => void): void;
    on(type: "error", listener: (error: Error) => void): void;
    off(type: "message", listener: (message: unknown) => void): void;
    off(type: "messageerror", listener: (error: Error) => void): void;
    off(type: "error", listener: (error: Error) => void): void;
    start?(): void;
}
/** A browser Worker, MessagePort, or Node worker used for bidirectional messages. */
export type Endpoint = EventEndpoint | EmitterEndpoint;
export {};
