import type { TREE } from './tree.js';

export interface Options {
	types?: boolean;
	/** Lines and columns on script nodes. Without them a place is its `start` and `end`. */
	loc?: boolean;
	/** Answer a tree whatever the source holds, beside the first error. */
	recover?: boolean;
	warn?: (code: string, start: number, end: number, value: string) => void;
}

export interface Answer {
	root: Node;
	error: Fault | null;
	typescript: boolean;
	/** The first TypeScript in it that a compiler cannot drop: enums, decorators and the like. */
	feature: Fault | null;
	/** Names as they stand in the source: [position, name, scope, flags], and for each the entry that declares it or -1. */
	refs: Int32Array; found: Int32Array; scopes: Int32Array; names: string[];
	/** For each name its node, or null if the tree has none, and the node a declared or written one gets its value from. */
	nodes: (Node | null)[]; givers: (Node | null)[];
	/** For each scope the node that opened it, or null for a parenthesis and a script that is not there. */
	owners: (Node | null)[];
	/** What the expressions of markup hold, functions not looked into: [position, bits], sorted. One that is not listed holds nothing. */
	facts: number[];
}

export interface ScriptOptions extends Options { typescript?: boolean }

/** `slots` is the scope of a component's children that name a slot, which its `let:` does not reach. */
export interface Level { node: Node; into: Node[]; outer: number; own: number; slots: number; head: boolean; shadow: boolean }

/** The private names a class declares, and those used in it: [name, position]. */
export interface Klass { names: Map<number, string>; used: number[] }

export interface Fault { code: string; start: number; end: number; value: string }

export interface Position { line: number; column: number; character?: number }

export interface Comment { type: 'Line' | 'Block'; value: string; start: number; end: number; loc?: { start: Position; end: Position } }

export interface Held { pos: number; tk: number; ts: number; te: number; nl: boolean; last: number; name: number; value: string; refn: number; scopen: number; scope: number; comments: number; group: number; cover: number; has: number; waited: number; labels: number; labels_from: number; klass: Klass | null; used: number; feature: Fault | null }

export type Kind = keyof typeof TREE;

export interface Node {
	type: string;
	start: number;
	end: number;
	[field: string]: any;
}
