/* tslint:disable */
/* eslint-disable */

export class JsCircuitStatus {
  private constructor();
  free(): void;
  [Symbol.dispose](): void;
  readonly is_healthy: boolean;
  readonly ready_circuits: number;
  readonly total_circuits: number;
  readonly failed_circuits: number;
  readonly creating_circuits: number;
  readonly has_ready_circuits: boolean;
}

export class JsHttpResponse {
  private constructor();
  free(): void;
  [Symbol.dispose](): void;
  json(): any;
  text(): string;
  readonly url: string;
  readonly body: Uint8Array;
  readonly status: number;
  readonly headers: any;
}

export class JsTorStream {
  private constructor();
  free(): void;
  [Symbol.dispose](): void;
  /**
   * Resolves to a Uint8Array with 1..=max bytes. An EMPTY array means the remote closed the stream (EOF).
   */
  read(max: number): Promise<any>;
  /**
   * Half-closes our side of the stream.
   */
  close(): Promise<any>;
  /**
   * Writes all bytes and flushes.
   */
  write(data: Uint8Array): Promise<any>;
  readonly host: string;
  readonly port: number;
}

export class TorClient {
  free(): void;
  [Symbol.dispose](): void;
  close_rust(): Promise<void>;
  fetch_rust(url: string): Promise<JsHttpResponse>;
  static fetch_one_time_rust(snowflake_url: string, url: string, connection_timeout?: bigint | null, circuit_timeout?: bigint | null): Promise<JsHttpResponse>;
  update_circuit_rust(deadline_ms: bigint): Promise<void>;
  wait_for_circuit_rust(): Promise<void>;
  get_circuit_status_string_rust(): Promise<string>;
  static create(options: TorClientOptions): Promise<TorClient>;
  post_rust(url: string, body: Uint8Array): Promise<JsHttpResponse>;
  /**
   * Check if the client has been aborted.
   */
  isAborted(): boolean;
  /**
   * One line per exit: "nickname fingerprint ipv4 weight ports80_443 ipv6_443"
   */
  listExits(): Promise<any>;
  relayCount(): Promise<any>;
  newIdentity(): Promise<any>;
  /**
   * Make a one-time fetch request (static method)
   */
  static fetchOneTime(snowflake_url: string, url: string, connection_timeout?: number | null, circuit_timeout?: number | null): Promise<any>;
  /**
   * Load a relay list the user provides. The consensus signatures are verified.
   */
  loadDirectory(consensus?: string | null, details?: string | null, wanted?: Uint32Array | null, certs?: string | null): Promise<any>;
  updateCircuit(deadline_ms: number): Promise<any>;
  /**
   * Wait for circuit to be ready
   */
  waitForCircuit(): Promise<any>;
  refreshConsensus(wanted?: Uint32Array | null): Promise<any>;
  /**
   * Get circuit relay information
   */
  getCircuitRelays(): Promise<any>;
  /**
   * Get circuit status
   */
  getCircuitStatus(): Promise<any>;
  /**
   * Update the circuit
   * ranges: flat [start,end,...] or undefined for any country
   */
  setExitPreferences(ranges: Uint32Array | null | undefined, ports: Uint16Array, ip_preference: string): Promise<any>;
  /**
   * Get circuit status string
   */
  getCircuitStatusString(): Promise<any>;
  constructor(options: TorClientOptions);
  /**
   * Make a POST request through Tor
   */
  post(url: string, body: Uint8Array): Promise<any>;
  /**
   * Abort all in-flight operations.
   *
   * This cancels long-running operations like circuit creation and HTTP requests.
   * Operations will reject with a "CANCELLED" error code.
   * Unlike `close()`, this does not clean up resources - the client can still be used.
   */
  abort(): void;
  /**
   * Close the Tor client
   */
  close(): Promise<any>;
  /**
   * Make a fetch (GET) request through Tor
   */
  fetch(url: string): Promise<any>;
  /**
   * Open a raw TCP stream through Tor (no TLS, no HTTP). Resolves to a `JsTorStream`.
   * Tor carries TCP only: there is no UDP and no ICMP. Exit relays may refuse some ports.
   */
  connect(host: string, port: number): Promise<any>;
  /**
   * Make a generic HTTP request with full control over method, headers, body, and timeout
   */
  request(method: string, url: string, headers: any, body?: Uint8Array | null, timeout_ms?: number | null): Promise<any>;
  /**
   * Make a POST request with JSON body and Content-Type header (convenience for JSON-RPC)
   */
  postJson(url: string, json_body: string): Promise<any>;
}

export class TorClientOptions {
  free(): void;
  [Symbol.dispose](): void;
  withExitPorts(ports: Uint16Array): TorClientOptions;
  /**
   * Create options for Snowflake bridge via WebRTC (more censorship resistant)
   */
  static snowflakeWebRtc(): TorClientOptions;
  /**
   * Country targeting: flat [start, end, start, end, ...] IPv4 ranges (inclusive)
   */
  withExitRanges(flat: Uint32Array): TorClientOptions;
  /**
   * "ipv4" | "default" | "ipv6" | "ipv6only"
   */
  withIpPreference(preference: string): TorClientOptions;
  withCircuitTimeout(timeout: number): TorClientOptions;
  withBridgeFingerprint(fingerprint: string): TorClientOptions;
  withConnectionTimeout(timeout: number): TorClientOptions;
  withCreateCircuitEarly(create_early: boolean): TorClientOptions;
  /**
   * "fingerprint,..." replaces the built-in authorities (testing only)
   */
  withDirectoryAuthorities(list: string): TorClientOptions;
  withCircuitUpdateAdvance(advance: number): TorClientOptions;
  withCircuitUpdateInterval(interval?: number | null): TorClientOptions;
  /**
   * Create options for Snowflake bridge (default)
   */
  constructor(snowflake_url: string);
  /**
   * Create options for WebTunnel bridge
   */
  static webtunnel(url: string, fingerprint: string): TorClientOptions;
}

/**
 * "stage|bytes|total|done|batches|retries" of the current directory download
 */
export function directoryProgress(): string;

/**
 * Get version information for display in UI
 */
export function getVersionInfo(): any;

/**
 * Initialize the WASM module
 */
export function init(): void;

/**
 * Enable or disable debug-level logging
 */
export function setDebugEnabled(enabled: boolean): void;

/**
 * Set the log callback function for receiving tracing logs in JavaScript
 */
export function setLogCallback(callback: Function): void;

/**
 * Test function for WASM
 */
export function test_wasm(): string;

export type InitInput = RequestInfo | URL | Response | BufferSource | WebAssembly.Module;

export interface InitOutput {
  readonly memory: WebAssembly.Memory;
  readonly __wbg_jscircuitstatus_free: (a: number, b: number) => void;
  readonly __wbg_jshttpresponse_free: (a: number, b: number) => void;
  readonly __wbg_jstorstream_free: (a: number, b: number) => void;
  readonly __wbg_torclient_free: (a: number, b: number) => void;
  readonly __wbg_torclientoptions_free: (a: number, b: number) => void;
  readonly directoryProgress: () => [number, number];
  readonly getVersionInfo: () => any;
  readonly init: () => [number, number];
  readonly jscircuitstatus_creating_circuits: (a: number) => number;
  readonly jscircuitstatus_failed_circuits: (a: number) => number;
  readonly jscircuitstatus_has_ready_circuits: (a: number) => number;
  readonly jscircuitstatus_is_healthy: (a: number) => number;
  readonly jscircuitstatus_ready_circuits: (a: number) => number;
  readonly jscircuitstatus_total_circuits: (a: number) => number;
  readonly jshttpresponse_body: (a: number) => [number, number];
  readonly jshttpresponse_headers: (a: number) => any;
  readonly jshttpresponse_json: (a: number) => [number, number, number];
  readonly jshttpresponse_status: (a: number) => number;
  readonly jshttpresponse_text: (a: number) => [number, number, number, number];
  readonly jshttpresponse_url: (a: number) => [number, number];
  readonly jstorstream_close: (a: number) => any;
  readonly jstorstream_host: (a: number) => [number, number];
  readonly jstorstream_port: (a: number) => number;
  readonly jstorstream_read: (a: number, b: number) => any;
  readonly jstorstream_write: (a: number, b: number, c: number) => any;
  readonly setDebugEnabled: (a: number) => void;
  readonly setLogCallback: (a: any) => void;
  readonly test_wasm: () => [number, number];
  readonly torclient_abort: (a: number) => void;
  readonly torclient_close: (a: number) => any;
  readonly torclient_close_rust: (a: number) => any;
  readonly torclient_connect: (a: number, b: number, c: number, d: number) => any;
  readonly torclient_create: (a: number) => any;
  readonly torclient_fetch: (a: number, b: number, c: number) => any;
  readonly torclient_fetchOneTime: (a: number, b: number, c: number, d: number, e: number, f: number) => any;
  readonly torclient_fetch_one_time_rust: (a: number, b: number, c: number, d: number, e: number, f: bigint, g: number, h: bigint) => any;
  readonly torclient_fetch_rust: (a: number, b: number, c: number) => any;
  readonly torclient_getCircuitRelays: (a: number) => any;
  readonly torclient_getCircuitStatus: (a: number) => any;
  readonly torclient_getCircuitStatusString: (a: number) => any;
  readonly torclient_get_circuit_status_string_rust: (a: number) => any;
  readonly torclient_isAborted: (a: number) => number;
  readonly torclient_listExits: (a: number) => any;
  readonly torclient_loadDirectory: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number, i: number) => any;
  readonly torclient_new: (a: number) => any;
  readonly torclient_newIdentity: (a: number) => any;
  readonly torclient_post: (a: number, b: number, c: number, d: number, e: number) => any;
  readonly torclient_postJson: (a: number, b: number, c: number, d: number, e: number) => any;
  readonly torclient_post_rust: (a: number, b: number, c: number, d: number, e: number) => any;
  readonly torclient_refreshConsensus: (a: number, b: number, c: number) => any;
  readonly torclient_relayCount: (a: number) => any;
  readonly torclient_request: (a: number, b: number, c: number, d: number, e: number, f: any, g: number, h: number, i: number) => any;
  readonly torclient_setExitPreferences: (a: number, b: number, c: number, d: number, e: number, f: number, g: number) => any;
  readonly torclient_updateCircuit: (a: number, b: number) => any;
  readonly torclient_update_circuit_rust: (a: number, b: bigint) => any;
  readonly torclient_waitForCircuit: (a: number) => any;
  readonly torclient_wait_for_circuit_rust: (a: number) => any;
  readonly torclientoptions_new: (a: number, b: number) => number;
  readonly torclientoptions_snowflakeWebRtc: () => number;
  readonly torclientoptions_webtunnel: (a: number, b: number, c: number, d: number) => number;
  readonly torclientoptions_withBridgeFingerprint: (a: number, b: number, c: number) => number;
  readonly torclientoptions_withCircuitTimeout: (a: number, b: number) => number;
  readonly torclientoptions_withCircuitUpdateAdvance: (a: number, b: number) => number;
  readonly torclientoptions_withCircuitUpdateInterval: (a: number, b: number) => number;
  readonly torclientoptions_withConnectionTimeout: (a: number, b: number) => number;
  readonly torclientoptions_withCreateCircuitEarly: (a: number, b: number) => number;
  readonly torclientoptions_withDirectoryAuthorities: (a: number, b: number, c: number) => number;
  readonly torclientoptions_withExitPorts: (a: number, b: number, c: number) => number;
  readonly torclientoptions_withExitRanges: (a: number, b: number, c: number) => number;
  readonly torclientoptions_withIpPreference: (a: number, b: number, c: number) => number;
  readonly wasm_bindgen_80b03e8a24ca9755___convert__closures_____invoke______: (a: number, b: number) => void;
  readonly wasm_bindgen_80b03e8a24ca9755___closure__destroy___dyn_core_6a51abefd5362b2___ops__function__FnMut_____Output_______: (a: number, b: number) => void;
  readonly wasm_bindgen_80b03e8a24ca9755___convert__closures_____invoke___web_sys_37d5df9f953e2381___features__gen_CloseEvent__CloseEvent_____: (a: number, b: number, c: any) => void;
  readonly wasm_bindgen_80b03e8a24ca9755___closure__destroy___dyn_core_6a51abefd5362b2___ops__function__FnMut__web_sys_37d5df9f953e2381___features__gen_CloseEvent__CloseEvent____Output_______: (a: number, b: number) => void;
  readonly wasm_bindgen_80b03e8a24ca9755___convert__closures_____invoke___wasm_bindgen_80b03e8a24ca9755___JsValue_____: (a: number, b: number, c: any) => void;
  readonly wasm_bindgen_80b03e8a24ca9755___closure__destroy___dyn_core_6a51abefd5362b2___ops__function__FnMut__wasm_bindgen_80b03e8a24ca9755___JsValue____Output_______: (a: number, b: number) => void;
  readonly wasm_bindgen_80b03e8a24ca9755___convert__closures_____invoke___wasm_bindgen_80b03e8a24ca9755___JsValue__wasm_bindgen_80b03e8a24ca9755___JsValue_____: (a: number, b: number, c: any, d: any) => void;
  readonly __wbindgen_malloc: (a: number, b: number) => number;
  readonly __wbindgen_realloc: (a: number, b: number, c: number, d: number) => number;
  readonly __wbindgen_exn_store: (a: number) => void;
  readonly __externref_table_alloc: () => number;
  readonly __wbindgen_externrefs: WebAssembly.Table;
  readonly __externref_drop_slice: (a: number, b: number) => void;
  readonly __wbindgen_free: (a: number, b: number, c: number) => void;
  readonly __externref_table_dealloc: (a: number) => void;
  readonly __wbindgen_start: () => void;
}

export type SyncInitInput = BufferSource | WebAssembly.Module;

/**
* Instantiates the given `module`, which can either be bytes or
* a precompiled `WebAssembly.Module`.
*
* @param {{ module: SyncInitInput }} module - Passing `SyncInitInput` directly is deprecated.
*
* @returns {InitOutput}
*/
export function initSync(module: { module: SyncInitInput } | SyncInitInput): InitOutput;

/**
* If `module_or_path` is {RequestInfo} or {URL}, makes a request and
* for everything else, calls `WebAssembly.instantiate` directly.
*
* @param {{ module_or_path: InitInput | Promise<InitInput> }} module_or_path - Passing `InitInput` directly is deprecated.
*
* @returns {Promise<InitOutput>}
*/
export default function __wbg_init (module_or_path?: { module_or_path: InitInput | Promise<InitInput> } | InitInput | Promise<InitInput>): Promise<InitOutput>;
