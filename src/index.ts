import type { Node } from './tree.ts';
import { type Comment, FAULT, type Fault, names, note, park_names, R, read_lines, reset_names, skip } from './reader.ts';
import { exported_names, park_script, program, reset_script, TOP } from './script.ts';
import { declared_twice, FUNCTION_SCOPE, MARKUP, open, owns, resolve } from './scopes.ts';
import { stylesheet } from './style.ts';
import { facts, park_markup, reset_markup, speaks_typescript, template } from './markup.ts';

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
interface ScriptOptions extends Options { typescript?: boolean }

export function read(source: string, options: Options = {}): Answer {
	return run(source, options, speaks_typescript, () => {
		const root: Node = { type: 'Root', css: null, js: [], start: 0, end: R.src.length, fragment: { type: 'Fragment', nodes: [] }, options: null, comments: R.comments, instance: undefined, module: undefined };
		R.end = R.src.trimEnd().length;
		// the module's names, the instance's inside them, and the template's inside those: markup can stand before both
		open(FUNCTION_SCOPE); open(FUNCTION_SCOPE); open(MARKUP);
		return [root, () => template(root)];
	});
}
/** A module of its own, such as `.svelte.js`. */
export function read_script(source: string, options: ScriptOptions = {}): Answer {
	return run(source, options, () => options.typescript === true, () => {
		const root: Node = { type: 'Program', start: 0, end: R.src.length, loc: undefined, body: [], sourceType: 'module' };
		owns(open(FUNCTION_SCOPE), root);
		return [root, () => {
			if (skip('#!')) { while (R.pos < R.end && !/[\n\r\u2028\u2029]/.test(R.src[R.pos])) R.pos++; R.comments.push({ type: 'Line', value: R.src.slice(2, R.pos), start: 0, end: R.pos }); }
			program(TOP, root.body);
		}];
	});
}

/** Recovering is a second reading: the first is strict, says what is wrong, and is all there is if nothing is. */
function run(source: string, options: Options, typed: (source: string) => boolean, begin: () => [Node, () => void]): Answer {
	const { recover, warn } = options;
	if (!recover) return once(source, options, null, typed, begin);
	const warnings: Parameters<NonNullable<typeof warn>>[] = [];
	const strict = once(source, { ...options, warn: (...one) => warnings.push(one) }, null, typed, begin);
	if (strict.broken) return once(source, options, strict.error, typed, begin);
	if (warn) for (const one of warnings) warn(...one);
	return strict;
}
function once(source: string, { types = false, loc = true, warn }: Options, known: Fault | null, typed: (source: string) => boolean, begin: () => [Node, () => void]): Answer & { broken: boolean } {
	const resume = R.busy ? [park_names(), park_script(), park_markup()] : null;
	R.busy = true;
	try {
		if (source.charCodeAt(0) === 0xfeff) source = source.slice(1);
		R.src = source;
		R.end = source.length;
		R.pos = R.te = R.refn = R.scopen = R.scope = R.trying = R.has = 0;
		R.group = R.cover = R.stop = R.cast = R.waited = -1;
		R.fault = known;
		R.feature = null;
		R.comments = [] as Comment[];
		R.nodes = []; R.givers = []; R.owners = [];
		R.ts_on = typed(source);
		R.tools = types;
		R.recover = known !== null;
		R.lines_on = loc;
		reset_names();
		reset_script();
		reset_markup(warn ?? null);
		read_lines();
		const [root, fill] = begin();
		let broken = false;
		try {
			fill();
		} catch (error) {
			broken = true;
			if (error instanceof RangeError) { R.trying = 0; note('nesting_depth', Math.min(R.pos, R.end)); }
			else if (error !== FAULT) throw error;
		}
		R.fault ??= declared_twice();
		const found = resolve();
		if (root.type === 'Program' && R.fault === null && !R.ts_on) {
			for (const at of exported_names) if (found[at >> 2] === -1) { note('js_parse_error', R.refs[at], undefined, `Export '${names[R.refs[at + 1]]}' is not defined`); break; }
		}
		R.nodes.length = R.givers.length = R.refn >> 2;
		R.owners.length = R.scopen;
		return { root, broken, error: R.fault, feature: R.feature, typescript: R.ts_on, refs: R.refs.slice(0, R.refn), found, scopes: R.scopes.slice(0, R.scopen * 2), names: names.slice(), nodes: R.nodes, givers: R.givers, owners: R.owners, facts };
	} finally {
		R.src = R.value = '';
		R.lines = [0];
		R.comments = [];
		R.nodes = []; R.givers = []; R.owners = [];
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
export function parse_css(source: string): Node {
	if (source.charCodeAt(0) === 0xfeff) source = source.slice(1);
	const resume = R.busy ? park_names() : null;
	R.src = source;
	R.end = source.length;
	R.pos = R.trying = R.close_from = 0;
	R.close_at = -1;
	R.fault = null;
	try { return stylesheet(); } catch (error) {
		if (error instanceof RangeError) throw { code: 'nesting_depth', start: R.pos, end: R.pos, value: '' };
		throw error === FAULT ? R.fault : error;
	} finally {
		R.src = '';
		R.fault = null;
		resume?.();
	}
}
export const outside = (error: any) => error?.code === 'outside';
