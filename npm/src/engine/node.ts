// the source goes over as bytes because V8's encoder beat the host reading a string out 3.4x at 1 MB and 10x at 56 KB on Node 26.8.1 (2026-10-28)
import type { Engine, Tree } from '../types.ts';
import { load } from './addon.ts';
import { compile } from './wasm.ts';

const native = load();
const encoder = new TextEncoder();
let tree: Tree;
let scratch = new Uint8Array(1 << 16);

function bytes(text: string) {
	const size = text.length * 3;
	// a fresh buffer per parse cost a 1 MB source 566 µs against 264 in the kept one, which stops at 16 MiB so a huge source leaves nothing behind
	if (scratch.length < size && size <= 1 << 24) scratch = new Uint8Array(size);
	const room = size <= scratch.length ? scratch : new Uint8Array(size);
	const { written } = encoder.encodeInto(text, room);
	return room.subarray(0, written);
}

// the addon is one per process, this module one per evaluation: a module loaded again keeps views of its own
const parse = native?.open();

export const engine: Engine = native === undefined || parse === undefined ? compile() : {
	layout: native.layout,
	// a copy of the array the addon keeps and sets: whoever kept the last one sees that a view in it changed
	parse: (source, word) => (tree = parse(bytes(source), word)?.slice() ?? tree),
};
