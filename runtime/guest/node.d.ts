import { type FS, type FSAttributes, type FSCreateContext, type FSDirectoryEntry, type FSSetAttributes, type FSStat } from "@lowland/kernel";
import { type FileHandle } from "node:fs/promises";
declare class Node {
    parts: string[];
    attached: boolean;
    constructor(parts: string[]);
}
declare class Handle {
    readonly file: FileHandle | undefined;
    constructor(file?: FileHandle);
}
export interface NodeFSOptions {
    /** Reject all operations which could modify the shared directory. */
    readOnly?: boolean;
}
/**
 * A virtio-fs backend rooted at a host `node:fs` directory.
 *
 * Symbolic links are returned without following their final targets; the guest
 * kernel resolves them inside the guest namespace. Path and symlink escapes are
 * rejected when the host directory is stable.
 *
 * Use an application-owned directory. This is not a sandbox against another
 * host process concurrently restructuring the shared tree: standard Node APIs
 * cannot resolve every operation beneath a trusted directory descriptor.
 */
export declare class NodeFS implements FS<Node, Handle> {
    #private;
    readonly root: Node;
    readonly readOnly: boolean;
    constructor(root: string, options?: NodeFSOptions);
    lookup(parent: Node, name: string): Promise<Node | undefined>;
    getattr(node: Node, handle?: Handle): Promise<FSAttributes>;
    readlink(node: Node): Promise<string>;
    symlink(parent: Node, name: string, target: string, _context: FSCreateContext): Promise<Node>;
    setattr(node: Node, changes: FSSetAttributes, handle?: Handle): Promise<FSAttributes>;
    open(node: Node, flags: number): Promise<Handle>;
    create(parent: Node, name: string, flags: number, context: FSCreateContext): Promise<{
        node: Node;
        handle: Handle;
    }>;
    read(_node: Node, handle: Handle, offset: bigint, length: number): Promise<Uint8Array<ArrayBuffer>>;
    write(_node: Node, handle: Handle, offset: bigint, data: Uint8Array): Promise<number>;
    flush(_node: Node, handle: Handle): Promise<void>;
    fsync(_node: Node, handle: Handle, dataOnly: boolean): Promise<void>;
    release(_node: Node, handle: Handle): Promise<void>;
    opendir(node: Node): Promise<Handle>;
    readdir(node: Node, _handle: Handle): Promise<FSDirectoryEntry<Node>[]>;
    mkdir(parent: Node, name: string, context: FSCreateContext): Promise<Node>;
    unlink(parent: Node, name: string): Promise<void>;
    rmdir(parent: Node, name: string): Promise<void>;
    rename(oldParent: Node, oldName: string, newParent: Node, newName: string): Promise<void>;
    access(node: Node, mask: number): Promise<void>;
    statfs(_node: Node): Promise<FSStat>;
}
export {};
