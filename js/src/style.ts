import { comment_end, FAULT, fault, here, is_space, margin, need, note, R, skip, spaces } from './reader.ts';
import type { Node } from './tree.ts';

const MATCHER = /[~^$*|]?=/y, FLAGS = /[a-zA-Z]+/y, COMBINATOR = /\+|~|>|\|\|/y, PERCENTAGE = /\d+(\.\d+)?%/y;
// `2nof` is one token, so a space stands before `of`, but none has to follow it where a selector begins by itself
const NTH = /(even|odd|[+-]?(\d+|\d*[nN](\s*[+-]\s*\d+)?))((?=\s*[,)])|\s+of(\s+|(?=[.#[*:&])))/y;
const PROPERTY_END = /[\s:]/g, CODE = /\\([0-9a-fA-F]{1,6})(\r\n|\s)?/y;

let comments: Node[] = [];
/** How much was read again after a fault, which has to end. */
let spent = 0;

function match(pattern: RegExp): string | null {
	pattern.lastIndex = R.pos;
	const found = pattern.exec(R.src);
	return found === null || R.pos + found[0].length > R.end ? null : found[0];
}
function read(pattern: RegExp): string | null {
	const found = match(pattern);
	if (found !== null) R.pos += found.length;
	return found;
}

export function style(start: number, attributes: Node[]): Node {
	const from = R.pos, children: Node[] = [];
	comments = [];
	spent = 0;
	try { rules(children, true); } catch (error) {
		if (error !== FAULT || !R.recover) throw error;
		const close = R.src.indexOf('</style', from);
		R.pos = close === -1 ? R.end : close;
	}
	const to = R.pos, node: Node = { type: 'StyleSheet', start, end: to, attributes, children, comments, content: { start: from, end: to, styles: R.src.slice(from, to), comment: null } };
	comments = [];
	if (!here('</style')) {
		note('expected_token', R.pos, R.pos, '</style');
		if (R.recover) return node;
		throw FAULT;
	}
	skip('</style');
	read(/\s*>/y);
	node.end = R.pos;
	return node;
}
export function stylesheet(): Node {
	const children: Node[] = [];
	comments = [];
	try {
		rules(children, false);
		return { type: 'StyleSheetFile', start: 0, end: R.src.length, children, comments };
	} finally { comments = []; }
}

/** Whether the line here is indented no deeper than the one a block opened on, and so is outside of it. */
function left(open: number): boolean {
	const deep = margin(R.pos);
	return R.src.lastIndexOf('\n', R.pos - 1) >= open && R.src.slice(R.lines[R.line], R.pos).trim() === '' && deep <= margin(open);
}
/** One rule or declaration. When recovering, one that cannot be read is left out, and the next line indented no deeper goes on. */
function sound(into: Node[], read: () => Node) {
	if (!R.recover) { into.push(read()); return; }
	const start = R.pos, kept = comments.length;
	try { into.push(read()); } catch (error) {
		if (error !== FAULT) throw error;
		const stop = R.pos, deep = margin(start);
		comments.length = kept;
		if (spent > 4 * R.src.length) margin(Math.max(start, stop - 1));
		for (let line = R.line + 1; line < R.lines.length && R.lines[line] < R.end; line++) {
			const at = R.lines[line] + margin(R.lines[line]);
			if (at - R.lines[line] > deep || is_space(R.src.charCodeAt(at)) || (at - R.lines[line] === deep && R.src[at] === '}')) continue;
			if (stop > at) spent += stop - at;
			R.pos = at;
			return;
		}
		R.pos = R.end;
	}
}

function rules(into: Node[], inside: boolean) {
	for (;;) {
		blanks(true, true);
		if (R.pos >= R.end || (inside && here('</style'))) return;
		sound(into, () => (here('@') ? at_rule() : rule()));
	}
}
function at_rule(): Node {
	const start = R.pos++, name = identifier(), prelude = value(true);
	let body: Node | null = null;
	if (here('{')) body = block();
	else need(';');
	return { type: 'Atrule', start, end: R.pos, name, prelude, block: body };
}
function rule(): Node {
	const start = R.pos, prelude = selectors(false), body = block();
	return { type: 'Rule', start, end: R.pos, prelude, block: body };
}
function block(): Node {
	const start = R.pos, children: Node[] = [];
	need('{');
	while (R.pos < R.end) {
		blanks(true, false);
		if (here('}')) break;
		if (R.recover && R.fault !== null && left(start)) break;
		sound(children, () => (here('@') ? at_rule() : holds_rule() ? rule() : declaration()));
	}
	if (!skip('}')) { note('expected_token', R.pos, R.pos, '}'); if (!R.recover) throw FAULT; }
	return { type: 'Block', start, end: R.pos, children };
}
function holds_rule(): boolean {
	const start = R.pos;
	value(false);
	const is = here('{');
	R.pos = start;
	return is;
}
function declaration(): Node {
	const start = R.pos;
	PROPERTY_END.lastIndex = start;
	const found = PROPERTY_END.exec(R.src);
	R.pos = found === null || found.index > R.end ? R.end : found.index;
	const property = R.src.slice(start, R.pos);
	spaces();
	skip(':');
	const colon = R.pos;
	spaces();
	const text = value(true);
	if (text === '' && !property.startsWith('--')) fault('css_empty_declaration', start, colon);
	const end = R.pos;
	if (!here('}')) need(';');
	return { type: 'Declaration', start, end, property, value: text };
}

/** The text to `;`, `{` or `}` without its comments, each of which says where in it it stood. */
function value(keep: boolean): string {
	const src = R.src, first = comments.length;
	let out = '', from = R.pos, p = from, url = false, quote = 0;
	for (; p < R.end; p++) {
		const c = src.charCodeAt(p);
		if (c === 92) p++;
		else if (c === quote) quote = 0;
		else if (c === 41) url = false;
		else if (quote === 0 && (c === 34 || c === 39)) quote = c;
		else if (c === 40 && (p - from > 2 ? src.slice(p - 3, p) : (out + src.slice(from, p)).slice(-3)).toLowerCase() === 'url') url = true;
		else if (url || quote !== 0) continue;
		else if (c === 59 || c === 123 || c === 125) {
			R.pos = p;
			out += src.slice(from, p);
			if (comments.length > first) {
				const blank = out.length - out.trimStart().length;
				for (let i = first; i < comments.length; i++) comments[i].position = Math.max(0, comments[i].position - blank);
			}
			return out.trim();
		} else if (c === 47 && src.charCodeAt(p + 1) === 42) {
			out += src.slice(from, p);
			R.pos = p;
			const found = comment();
			if (keep) { found.position = out.length; comments.push(found); }
			from = R.pos;
			p = from - 1;
		}
	}
	R.pos = R.end;
	return fault('unexpected_eof', R.end);
}
function comment(): Node {
	const start = R.pos, from = start + 2, to = comment_end(from);
	if (from >= R.end) fault('unexpected_eof', R.end);
	if (to + 2 > R.end) fault('expected_token', R.end, R.end, '*/');
	R.pos = to + 2;
	return { type: 'CSSComment', start, end: R.pos, value: R.src.slice(from, to) };
}
function blanks(keep: boolean, top: boolean) {
	for (spaces(); ; spaces()) {
		if (here('/*')) { const found = comment(); if (keep) comments.push(found); }
		else if (!top || (!skip('<!--') && !skip('-->'))) return;
	}
}

const ends = (nested: boolean) => here(nested ? ')' : '{');

function selectors(nested: boolean): Node {
	const children: Node[] = [];
	blanks(true, false);
	const start = R.pos;
	while (R.pos < R.end) {
		children.push(selector(nested));
		const end = R.pos;
		blanks(true, false);
		if (ends(nested)) return { type: 'SelectorList', start, end, children };
		need(',');
		blanks(true, false);
	}
	return fault('unexpected_eof', R.end);
}
const Relative = (combinator: Node | null, start: number): Node => ({ type: 'RelativeSelector', start, end: -1, combinator, selectors: [] });
function selector(nested: boolean): Node {
	const start = R.pos, children: Node[] = [];
	let relative = Relative(null, start);
	while (R.pos < R.end) {
		const one = simple(nested);
		if (one !== null) relative.selectors.push(one);
		const end = R.pos;
		blanks(false, false);
		if (here(',') || ends(nested)) {
			R.pos = relative.end = end;
			children.push(relative);
			return { type: 'ComplexSelector', start, end, children };
		}
		R.pos = end;
		const combinator = combined();
		if (combinator === null) continue;
		if (relative.selectors.length > 0) { relative.end = end; children.push(relative); }
		relative = Relative(combinator, combinator.start);
		spaces();
		if (here(',') || ends(nested)) fault('css_selector_invalid', R.pos);
	}
	return fault('unexpected_eof', R.end);
}
function simple(nested: boolean): Node | null {
	const start = R.pos;
	if (skip('&')) return { type: 'NestingSelector', start, end: R.pos, name: '&' };
	if (skip('*')) return typed(start, '*');
	if (skip('#')) { const name = identifier(); return { type: 'IdSelector', start, end: R.pos, name }; }
	if (skip('.')) { const name = identifier(); return { type: 'ClassSelector', start, end: R.pos, name }; }
	if (skip('::')) {
		const name = identifier(), args = arguments_(), node: Node = { type: 'PseudoElementSelector', start, end: R.pos, name };
		if (args !== null) node.args = args;
		return node;
	}
	if (skip(':')) { const name = identifier(), args = arguments_(); return { type: 'PseudoClassSelector', start, end: R.pos, name, args }; }
	if (skip('[')) return attribute(start);
	// before the combinators, or the `+` of `+2n-1` would be one
	const nth = nested ? read(NTH) : null;
	if (nth !== null) return { type: 'Nth', start, end: R.pos, value: nth };
	const percentage = read(PERCENTAGE);
	if (percentage !== null) return { type: 'Percentage', start, end: R.pos, value: percentage };
	return match(COMBINATOR) === null ? typed(start, identifier()) : null;
}
function typed(start: number, name: string): Node {
	if (!skip('|')) return { type: 'TypeSelector', start, end: R.pos, name };
	const local = skip('*') ? '*' : identifier();
	return { type: 'TypeSelector', start, end: R.pos, name: local, namespace: name };
}
function arguments_(): Node | null {
	if (!skip('(')) return null;
	const list = selectors(true);
	need(')');
	return list;
}
function attribute(start: number): Node {
	spaces();
	const name = identifier();
	spaces();
	const matcher = read(MATCHER);
	let text: string | null = null;
	if (matcher !== null) { spaces(); text = attribute_value(); }
	spaces();
	const flags = read(FLAGS);
	spaces();
	need(']');
	return { type: 'AttributeSelector', start, end: R.pos, name, matcher, value: text, flags };
}
function attribute_value(): string {
	const quote = skip('"') ? 34 : skip("'") ? 39 : 0, from = R.pos;
	for (let p = from; p < R.end; p++) {
		const c = R.src.charCodeAt(p);
		if (c === 92) p++;
		else if (quote !== 0 ? c === quote : c === 93 || is_space(c)) {
			R.pos = quote !== 0 ? p + 1 : p;
			return R.src.slice(from, p).trim();
		}
	}
	return fault('unexpected_eof', R.end);
}
function combined(): Node | null {
	const from = R.pos;
	spaces();
	const start = R.pos, name = read(COMBINATOR);
	if (name !== null) return { type: 'Combinator', start, end: R.pos, name };
	return start === from ? null : { type: 'Combinator', start: from, end: start, name: ' ' };
}

const in_name = (c: number) => c >= 160 || (c >= 97 && c <= 122) || (c >= 65 && c <= 90) || (c >= 48 && c <= 57) || c === 45 || c === 95;
function identifier(): string {
	const start = R.pos, src = R.src;
	const first = src.charCodeAt(start + (src.charCodeAt(start) === 45 ? 1 : 0));
	if (first >= 48 && first <= 57) fault('css_expected_identifier', start);
	let out = '', from = start, p = start;
	while (p < R.end) {
		const c = src.charCodeAt(p);
		if (in_name(c)) { p++; continue; }
		if (c !== 92) break;
		out += src.slice(from, p);
		R.pos = p;
		CODE.lastIndex = p;
		const found = CODE.exec(src);
		if (found !== null) {
			const code = parseInt(found[1], 16);
			out += code === 92 ? '\\\\' : code === 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff) ? '\ufffd' : String.fromCodePoint(code);
			p += found[0].length;
		} else { out += src.slice(p, p + 2); p += 2; }
		from = p;
	}
	if (p === start) fault('css_expected_identifier', start);
	R.pos = Math.min(p, R.end);
	return from === start ? src.slice(start, p) : out + src.slice(from, p);
}
