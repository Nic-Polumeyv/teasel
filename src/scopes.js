/** @import { Fault, Node } from './types.js' */
import { names, R } from './reader.js';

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

/** @type {(rows: Int32Array) => Int32Array<ArrayBuffer>} */
const grown = (rows) => { const more = new Int32Array(rows.length * 2); more.set(rows); return more; };

/**
 * @param {number} kind
 * @returns {number}
 */
export function open(kind) {
	const at = R.scopen * 2;
	if (at === R.scopes.length) R.scopes = grown(R.scopes);
	R.scopes[at] = R.scope;
	R.scopes[at + 1] = kind;
	R.owners[R.scopen] = null;
	return (R.scope = R.scopen++);
}
/** @param {number} scope */
export function close(scope) { R.scope = R.scopes[scope * 2]; }
/**
 * @param {number} scope
 * @param {Node} node
 * @returns {Node}
 */
export function owns(scope, node) { R.owners[scope] = node; return node; }

/**
 * The name 0 is no name: an `await`, or an entry that turned out to be none.
 * @param {number} position
 * @param {number} name
 * @param {number} scope
 * @param {number} flags
 */
function log(position, name, scope, flags) {
	const at = R.refn;
	if (at === R.refs.length) R.refs = grown(R.refs);
	const refs = R.refs;
	refs[at] = position; refs[at + 1] = name; refs[at + 2] = scope; refs[at + 3] = flags;
	R.nodes[at >> 2] = R.givers[at >> 2] = null;
	R.refn = at + 4;
}
/** @type {(position: number, name: number) => void} */
export const refer = (position, name) => log(position, name, R.scope, READ);
/** @type {(position: number) => void} */
export const waits = (position) => log(position, 0, R.scope, WAITS);
/**
 * @param {number} position
 * @param {number} name
 * @param {number} kind
 */
export function declare(position, name, kind) {
	// a `var` belongs to its function, and the block it is written in goes along for `declared_twice`
	if (kind === VARS) log(position, name, function_of(R.scope), DECLARES | VARS | (R.scope << 8));
	else log(position, name, R.scope, DECLARES | kind);
}
/** @param {number} scope */
function function_of(scope) {
	while (R.scopes[scope * 2 + 1] !== FUNCTION_SCOPE) scope = R.scopes[scope * 2];
	return scope;
}

/**
 * @param {number} position
 * @param {Int32Array<ArrayBuffer>} [refs]
 * @param {number} [n]
 * @returns {number}
 */
export function find(position, refs = R.refs, n = R.refn) {
	// what is looked for is mostly near the end, so the steps back from there double
	let low = 0, high = n >> 2;
	for (let step = 1; step < high; step *= 2) { if (refs[(high - step) * 4] < position) { low = high - step + 1; break; } high -= step; }
	while (low < high) { const mid = (low + high) >> 1; if (refs[mid * 4] < position) low = mid + 1; else high = mid; }
	return low * 4;
}
/**
 * @param {number} position
 * @param {number} flags
 * @param {number} [scope]
 */
export function becomes(position, flags, scope = -1) {
	const at = find(position);
	R.refs[at + 3] = flags;
	R.givers[at >> 2] = null;
	if (scope !== -1) R.refs[at + 2] = scope;
}

/**
 * The node of the name that was logged last.
 * @param {Node} node
 * @returns {Node}
 */
export function stands(node) {
	const at = R.refn - 4;
	if (at >= 0 && R.refs[at] === node.start && R.nodes[at >> 2] === null) R.nodes[at >> 2] = node;
	return node;
}
/**
 * What the names declared or written between two places get their value from, if nothing in there gave them one. Parameters are left out: what owns their scope is their function.
 * @param {number} from
 * @param {number} to
 * @param {Node} node
 * @returns {Node}
 */
export function gives(from, to, node) {
	const { refs, refn, givers } = R;
	for (let i = find(from); i < refn && refs[i] < to; i += 4) if (refs[i + 3] & (DECLARES | WRITE) && (refs[i + 3] & 0x70) !== PARAMS && givers[i >> 2] === null) givers[i >> 2] = node;
	return node;
}

/** @type {(start: number, value: string) => Fault} */
const again = (start, value) => ({ code: 'js_parse_error', start, end: start, value });
/** Kept between parses, as it holds numbers alone and each use of it ends before the next. */
let scratch = new Int32Array(1 << 12);
/** @type {(size: number) => Int32Array} */
const room = (size) => (size <= scratch.length ? scratch : size > 1 << 18 ? new Int32Array(size) : (scratch = new Int32Array(size * 2)));

/**
 * Scopes are numbered as they open. If each declaration of a name stands in a later scope than the one before it, no two
 * share one, and that is so for nearly every file. A body counts as the scope it shares its names with.
 * @returns {boolean}
 */
function all_apart() {
	const { refs, refn, scopes } = R, last = room(names.length), CROSSES = 0x7fffffff;
	last.fill(0, 0, names.length);
	for (let i = 0; i < refn; i += 4) {
		const flags = refs[i + 3], name = refs[i + 1];
		if ((flags & DECLARES) === 0 || name === 0) continue;
		const own = refs[i + 2], block = (flags & 0x70) === VARS ? flags >> 8 : own, scope = scopes[block * 2 + 1] === BODY ? scopes[block * 2] : block, was = last[name];
		// a `var` in a block meets what the blocks around it declare
		const crosses = scope !== own && block !== own;
		if (was !== 0 && (crosses || scope < was)) return false;
		last[name] = crosses ? CROSSES : scope + 1;
	}
	return true;
}
/**
 * The first name declared where it already is. Markup's own are not looked at.
 * @returns {Fault | null}
 */
export function declared_twice() {
	if (all_apart()) return null;
	const { refs, refn, scopes } = R, all = names.length;
	const /** @type {Map<number, number>} */ seen = new Map(), LEXICAL = 1, VARIABLE = 2, PARAMETER = 4;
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

/**
 * @param {number} scope
 * @param {number} outer
 * @returns {boolean}
 */
function within(scope, outer) {
	while (scope > outer) scope = R.scopes[scope * 2];
	return scope === outer;
}

/**
 * For each entry, the entry that declares its name, or -1. Looking up through the parents took time by depth.
 * @returns {Int32Array}
 */
export function resolve() {
	const { refs, refn, scopes, scopen } = R;
	const found = new Int32Array(refn >> 2).fill(-1);
	// one piece of scratch: what each scope declares first, each declaration's next, what it hid, and what each name means now
	const SECOND = -2, count = refn >> 2, THEN = scopen, HIDDEN = THEN + count, NOW = HIDDEN + count, work = room(NOW + names.length);
	work.fill(-1, 0, scopen); work.fill(-1, NOW, NOW + names.length);
	for (let i = refn - 4; i >= 0; i -= 4) {
		if ((refs[i + 3] & DECLARES) === 0) continue;
		work[THEN + (i >> 2)] = work[refs[i + 2]];
		work[refs[i + 2]] = i;
	}
	const inside = new Uint8Array(scopen), /** @type {number[]} */ stack = [], /** @type {number[]} */ path = [];
	/** @type {(scope: number) => void} */
	const enter = (scope) => {
		inside[scope] = 1;
		stack.push(scope);
		for (let d = work[scope]; d !== -1; d = work[THEN + (d >> 2)]) {
			const at = NOW + refs[d + 1], was = work[at], first = was === -1 || refs[was + 2] !== scope;
			work[HIDDEN + (d >> 2)] = first ? was : SECOND;
			if (first) work[at] = d;
		}
	};
	const leave = () => {
		const scope = /** @type {number} */ (stack.pop());
		inside[scope] = 0;
		for (let d = work[scope]; d !== -1; d = work[THEN + (d >> 2)]) if (work[HIDDEN + (d >> 2)] !== SECOND) work[NOW + refs[d + 1]] = work[HIDDEN + (d >> 2)];
	};
	/** @type {Map<number, number> | null} */
	let implied = null;
	enter(0);
	for (let i = 0; i < refn; i += 4) {
		const scope = refs[i + 2];
		if (refs[i + 1] === 0) continue;
		if (refs[i + 3] & DECLARES) { found[i >> 2] = i; continue; }
		if (stack[stack.length - 1] !== scope) {
			let s = scope;
			while (inside[s] === 0) { path.push(s); s = scopes[s * 2]; }
			while (stack[stack.length - 1] !== s) leave();
			while (path.length) enter(/** @type {number} */ (path.pop()));
		}
		found[i >> 2] = work[NOW + refs[i + 1]];
		if (refs[i + 3] & IMPLIED && found[i >> 2] === -1) (implied ??= new Map()).has(refs[i + 1]) || implied.set(refs[i + 1], i);
	}
	// what a module script names is outside of what the instance implies
	if (implied !== null) for (let i = 0; i < refn; i += 4) if (found[i >> 2] === -1 && refs[i + 1] !== 0 && within(refs[i + 2], 1)) found[i >> 2] = implied.get(refs[i + 1]) ?? -1;
	return found;
}
