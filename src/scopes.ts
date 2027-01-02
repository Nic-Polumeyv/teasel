import type { Node } from './tree.ts';
import { type Fault, names, R } from './reader.ts';

// A name where it is read or written or declared: [position, name, scope, flags]. The reader meets names in the order
// they stand in, so the log is sorted, and what a node uses is what lies between its start and its end.
export const READ = 1, WRITE = 2, DECLARES = 4, WAITS = 8;
/** The `a` of `$: a = b`, which declares it if nothing else does. */
export const IMPLIED = 1 << 7;
/** The `a` of `a.b = c`, which is read, and what it holds is changed. */
export const CHANGES = 1 << 8;
export const LETS = 1 << 4, CONSTS = 2 << 4, VARS = 3 << 4, FUNCTIONS = 4 << 4, PARAMS = 5 << 4, IMPORTS = 6 << 4, BLOCKS = 7 << 4;
// A scope: [parent, kind]. A parent's number is the lower. Every parenthesis opens one: if `=>` follows it is the
// arrow's, and if not it declares nothing and no lookup sees it.
// A body shares its names with what is around it: a function's parameters, or what a `catch` caught.
export const GROUP = 0, BLOCK = 1, FUNCTION_SCOPE = 2, MARKUP = 3, BODY = 4, CAUGHT = 5, CAUGHT_NAME = 6;

const grown = (rows: Int32Array) => { const more = new Int32Array(rows.length * 2); more.set(rows); return more; };

export function open(kind: number): number {
	const at = R.scopen * 2;
	if (at === R.scopes.length) R.scopes = grown(R.scopes);
	R.scopes[at] = R.scope;
	R.scopes[at + 1] = kind;
	R.owners[R.scopen] = null;
	return (R.scope = R.scopen++);
}
export function close(scope: number) { R.scope = R.scopes[scope * 2]; }
export function owns(scope: number, node: Node): Node { R.owners[scope] = node; return node; }

/** The name 0 is no name: an `await`, or an entry that turned out to be none. */
function log(position: number, name: number, scope: number, flags: number) {
	const at = R.refn;
	if (at === R.refs.length) R.refs = grown(R.refs);
	const refs = R.refs;
	refs[at] = position; refs[at + 1] = name; refs[at + 2] = scope; refs[at + 3] = flags;
	R.nodes[at >> 2] = R.givers[at >> 2] = null;
	R.refn = at + 4;
}
export const refer = (position: number, name: number) => log(position, name, R.scope, READ);
export const waits = (position: number) => log(position, 0, R.scope, WAITS);
export function declare(position: number, name: number, kind: number) {
	// a `var` belongs to its function, and the block it is written in goes along for `declared_twice`
	if (kind === VARS) log(position, name, function_of(R.scope), DECLARES | VARS | (R.scope << 8));
	else log(position, name, R.scope, DECLARES | kind);
}
function function_of(scope: number) {
	while (R.scopes[scope * 2 + 1] !== FUNCTION_SCOPE) scope = R.scopes[scope * 2];
	return scope;
}

export function find(position: number, refs = R.refs, n = R.refn): number {
	let low = 0, high = n >> 2;
	while (low < high) { const mid = (low + high) >> 1; if (refs[mid * 4] < position) low = mid + 1; else high = mid; }
	return low * 4;
}
export function becomes(position: number, flags: number, scope = -1) {
	const at = find(position);
	R.refs[at + 3] = flags;
	R.givers[at >> 2] = null;
	if (scope !== -1) R.refs[at + 2] = scope;
}

/** The node of the name that was logged last. */
export function stands(node: Node): Node {
	const at = R.refn - 4;
	if (at >= 0 && R.refs[at] === node.start && R.nodes[at >> 2] === null) R.nodes[at >> 2] = node;
	return node;
}
/** What the names declared or written between two places get their value from, if nothing in there gave them one. Parameters are left out: what owns their scope is their function. */
export function gives(from: number, to: number, node: Node): Node {
	const { refs, refn, givers } = R;
	for (let i = find(from); i < refn && refs[i] < to; i += 4) if (refs[i + 3] & (DECLARES | WRITE) && (refs[i + 3] & 0x70) !== PARAMS && givers[i >> 2] === null) givers[i >> 2] = node;
	return node;
}

const again = (start: number, value: string): Fault => ({ code: 'js_parse_error', start, end: start, value });
/** The first name declared where it already is. Markup's own are not looked at. */
export function declared_twice(): Fault | null {
	const { refs, refn, scopes } = R, all = names.length;
	const seen = new Map<number, number>(), LEXICAL = 1, VARIABLE = 2, PARAMETER = 4;
	for (let i = 0; i < refn; i += 4) {
		if ((refs[i + 3] & DECLARES) === 0) continue;
		const name = refs[i + 1], scope = refs[i + 2], kind = refs[i + 3] & 0x70, around = scopes[scope * 2 + 1];
		if (around === MARKUP || name === 0 || kind === BLOCKS) continue;
		const key = scope * all + name, was = seen.get(key) ?? 0;
		if (kind === PARAMS) {
			if (was & PARAMETER) return again(refs[i], 'Argument name clash');
			seen.set(key, was | PARAMETER);
		} else if (kind === VARS || (kind === FUNCTIONS && around === BODY && scopes[scopes[scope * 2] * 2 + 1] === FUNCTION_SCOPE)) {
			for (let s = kind === VARS ? refs[i + 3] >> 8 : scope; ; s = scopes[s * 2]) {
				const at = s * all + name, here = seen.get(at) ?? 0;
				if (here & LEXICAL && scopes[s * 2 + 1] !== CAUGHT_NAME) return again(refs[i], `Identifier '${names[name]}' has already been declared`);
				if (here & VARIABLE) break;
				seen.set(at, here | VARIABLE);
				if (s === scope) break;
			}
		} else {
			if (was !== 0 && (was & (LEXICAL | VARIABLE)) !== 0) return again(refs[i], `Identifier '${names[name]}' has already been declared`);
			if (around === BODY && (seen.get(scopes[scope * 2] * all + name) ?? 0) & (PARAMETER | LEXICAL)) return again(refs[i], `Identifier '${names[name]}' has already been declared`);
			seen.set(key, was | LEXICAL);
		}
	}
	return null;
}

function within(scope: number, outer: number): boolean {
	while (scope > outer) scope = R.scopes[scope * 2];
	return scope === outer;
}

/** For each entry, the entry that declares its name, or -1. Looking up through the parents took time by depth. */
export function resolve(): Int32Array {
	const { refs, refn, scopes, scopen } = R;
	const found = new Int32Array(refn >> 2).fill(-1);
	const first = new Int32Array(scopen).fill(-1), then = new Int32Array(refn >> 2);
	for (let i = refn - 4; i >= 0; i -= 4) {
		if ((refs[i + 3] & DECLARES) === 0) continue;
		then[i >> 2] = first[refs[i + 2]];
		first[refs[i + 2]] = i;
	}
	const now = new Int32Array(names.length).fill(-1), hidden = new Int32Array(refn >> 2);
	const inside = new Uint8Array(scopen), stack: number[] = [], path: number[] = [];
	const enter = (scope: number) => {
		inside[scope] = 1;
		stack.push(scope);
		for (let d = first[scope]; d !== -1; d = then[d >> 2]) {
			const was = (hidden[d >> 2] = now[refs[d + 1]]);
			if (was === -1 || refs[was + 2] !== scope) now[refs[d + 1]] = d;
		}
	};
	const leave = () => {
		const scope = stack.pop()!;
		inside[scope] = 0;
		for (let d = first[scope]; d !== -1; d = then[d >> 2]) path.push(d);
		while (path.length) { const d = path.pop()!; now[refs[d + 1]] = hidden[d >> 2]; }
	};
	let implied: Map<number, number> | null = null;
	enter(0);
	for (let i = 0; i < refn; i += 4) {
		const scope = refs[i + 2];
		if (refs[i + 1] === 0) continue;
		if (refs[i + 3] & DECLARES) { found[i >> 2] = i; continue; }
		if (stack[stack.length - 1] !== scope) {
			let s = scope;
			while (inside[s] === 0) { path.push(s); s = scopes[s * 2]; }
			while (stack[stack.length - 1] !== s) { const keep = path.splice(0); leave(); path.push(...keep); }
			while (path.length) enter(path.pop()!);
		}
		found[i >> 2] = now[refs[i + 1]];
		if (refs[i + 3] & IMPLIED && found[i >> 2] === -1) (implied ??= new Map()).has(refs[i + 1]) || implied.set(refs[i + 1], i);
	}
	// what a module script names is outside of what the instance implies
	if (implied !== null) for (let i = 0; i < refn; i += 4) if (found[i >> 2] === -1 && refs[i + 1] !== 0 && within(refs[i + 2], 1)) found[i >> 2] = implied.get(refs[i + 1]) ?? -1;
	return found;
}
