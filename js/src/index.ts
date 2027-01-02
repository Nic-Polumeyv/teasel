import type { Node } from './tree.ts';
import { type Comment, FAULT, type Fault, names, note, park_names, R, read_lines, reset_names } from './reader.ts';
import { park_script, reset_script } from './script.ts';
import { FUNCTION_SCOPE, open, resolve } from './scopes.ts';
import { expressions, park_markup, reset_markup, speaks_typescript, template } from './markup.ts';

export interface Options {
	types?: boolean;
	/** Answer a tree whatever the source holds, beside the first error. */
	recover?: boolean;
	warn?: (code: string, start: number, end: number, value: string) => void;
}
export interface Answer {
	root: Node;
	error: Fault | null;
	/** Names as they stand in the source: [position, name, scope, flags], and for each the entry that declares it or -1. */
	refs: Int32Array; found: Int32Array; scopes: Int32Array; names: string[];
	expressions: number[];
}

export function read(source: string, { types = false, recover = false, warn }: Options = {}): Answer {
	const resume = R.busy ? [park_names(), park_script(), park_markup()] : null;
	R.busy = true;
	try {
		if (source.charCodeAt(0) === 0xfeff) source = source.slice(1);
		R.src = source;
		R.end = source.trimEnd().length;
		R.pos = R.te = R.refn = R.scopen = R.scope = R.trying = R.has = 0;
		R.group = R.cover = R.stop = R.cast = -1;
		R.fault = null;
		R.comments = [] as Comment[];
		R.ts_on = speaks_typescript(source);
		R.tools = types;
		R.recover = recover;
		reset_names();
		reset_script();
		reset_markup(warn ?? null);
		read_lines();
		const root: Node = { type: 'Root', css: null, js: [], start: 0, end: source.length, fragment: { type: 'Fragment', nodes: [] }, options: null, comments: R.comments, instance: undefined, module: undefined };
		// the module's names, the instance's inside them, and the template's inside those: markup can stand before both
		open(FUNCTION_SCOPE); open(FUNCTION_SCOPE); open(FUNCTION_SCOPE);
		try {
			template(root);
		} catch (error) {
			if (error instanceof RangeError) { R.trying = 0; note('nesting_depth', Math.min(R.pos, R.end)); }
			else if (error !== FAULT) throw error;
		}
		return { root, error: R.fault, refs: R.refs.slice(0, R.refn), found: resolve(), scopes: R.scopes.slice(0, R.scopen * 2), names: names.slice(), expressions };
	} finally {
		R.src = R.value = '';
		R.lines = [0];
		R.comments = [];
		R.fault = null;
		R.busy = false;
		if (R.refs.length > 1 << 16) R.refs = new Int32Array(1 << 12);
		reset_names(); reset_script(); reset_markup();
		resume?.forEach((put_back) => put_back());
	}
}

export function parse(source: string, options: Options = {}): Node {
	const { root, error } = read(source, options);
	if (error !== null && !options.recover) throw error;
	return root;
}
export const outside = (error: any) => error?.code === 'outside';
