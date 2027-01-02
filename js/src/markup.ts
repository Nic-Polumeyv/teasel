import type { Node } from './tree.ts';
import { CHILDREN } from './tree.ts';
import { decode } from './entities.ts';
import { AS, COMMA, comment_end, line_end, EOF, FAULT, fault, hold, is_space, loc, LPAREN, names, next, note, number_at, outside, put_back, R, RBRACE, RPAREN, with_character, word_end } from './reader.ts';
import { annotation_of_context, assign, binding, EACH_HEAD, expression, settle, statements, TOP } from './script.ts';
import { BLOCK, BLOCKS, declare, open, refer } from './scopes.ts';

interface Level { node: Node; into: Node[]; scope: number }
let stack: Level[] = [];
/** Where each bracket closes, kept so that broken code is not searched twice. */
let brackets = new Map<number, number>();
let auto_closed: { tag: string; reason: string; depth: number } | null = null;
export let expressions: number[] = [];
let warn: ((code: string, start: number, end: number, value: string) => void) | null = null;

export function reset_markup(on_warning: typeof warn = null) {
	stack = []; brackets = new Map(); auto_closed = null; expressions = []; warn = on_warning;
}
export function park_markup() {
	const held = { stack, brackets, auto_closed, expressions, warn };
	return () => { ({ stack, brackets, auto_closed, expressions, warn } = held); };
}

function soft(code: string, start: number, end = start, value = '') {
	note(code, start, end, value);
	if (!R.recover) throw FAULT;
}

const at = (text: string) => R.src.startsWith(text, R.pos) && R.pos + text.length <= R.end;
function eat(text: string) { if (!at(text)) return false; R.pos += text.length; return true; }
function spaces() { while (R.pos < R.end && is_space(R.src.charCodeAt(R.pos))) R.pos++; }
function token() { R.te = R.pos; next(); }
function until(text: string) { const i = R.src.indexOf(text, R.pos); return i === -1 || i > R.end ? R.end : i; }

export function template(root: Node) {
	const level: Level = { node: root, into: root.fragment.nodes, scope: R.scope };
	stack.push(level);
	while (R.pos < R.end) {
		const start = R.pos;
		if (!R.recover) item(root);
		else {
			const end = R.end;
			try { item(root); } catch (error) {
				if (error !== FAULT) throw error;
				R.end = end;
				R.cover = R.stop = -1;
				if (R.pos <= start) R.pos = start + 1;
			}
			R.scope = scope_here();
		}
	}
	if (stack.length > 1) {
		const { node } = stack[stack.length - 1];
		if (node.type === 'RegularElement') soft('element_unclosed', node.start, node.start + 1, node.name);
		else soft('block_unclosed', node.start, node.start + 1);
		while (stack.length > 1) stack.pop()!.node.end = R.end;
	}
}
const scope_here = () => { const { node, scope } = stack[stack.length - 1]; return node.type === 'EachBlock' && inner.has(node) ? inner.get(node)! : scope; };
let inner = new WeakMap<Node, number>();

function item(root: Node) {
	const c = R.src.charCodeAt(R.pos);
	if (c === 60) element(root);
	else if (c === 123) tag();
	else {
		const start = R.pos;
		let p = start + 1;
		for (; p < R.end; p++) { const d = R.src.charCodeAt(p); if (d === 60 || d === 123) break; }
		R.pos = p;
		const raw = R.src.slice(start, p);
		append({ type: 'Text', start, end: p, raw, data: decode(raw, false) });
	}
}
function append(node: Node) { stack[stack.length - 1].into.push(node); }
function enter(node: Node, into: Node[]) { stack.push({ node, into, scope: R.scope }); }
function leave(end: number) { stack.pop()!.node.end = end; }

function closing(open: number): number {
	const known = brackets.get(open);
	if (known !== undefined) return known;
	const src = R.src, pending = [open];
	let p = open + 1;
	for (; p < R.end && pending.length; p++) {
		const c = src[p];
		if (c === '{') pending.push(p);
		else if (c === '}') brackets.set(pending.pop()!, p);
		else if (c === '"' || c === "'" || c === '`') {
			let q = p + 1;
			while (q < R.end && src[q] !== c && (c === '`' || src[q] !== '\n')) q += src[q] === '\\' ? 2 : 1;
			if (src[q] !== c) break;
			p = q;
		} else if (c === '/' && src[p + 1] === '/') { const q = line_end(p); if (q >= R.end) break; p = q; }
		else if (c === '/' && src[p + 1] === '*') { const q = comment_end(p + 2); if (q >= R.end) break; p = q + 1; }
	}
	for (const unclosed of pending) brackets.set(unclosed, -1);
	return brackets.get(open)!;
}

function guarded(open: number, read: () => Node): Node {
	if (!R.recover) return read();
	const held = hold(), start = R.pos;
	try { return read(); } catch (error) {
		if (error !== FAULT) throw error;
		const end = closing(open);
		if (end === -1) throw error;
		put_back(held);
		R.cover = R.stop = -1;
		R.pos = end;
		token();
		return { type: 'Identifier', start, end, name: '' };
	}
}
function closed(open: number) {
	if (R.tk !== RBRACE) {
		if (R.tk === EOF) soft('unexpected_eof', R.end);
		else soft('expected_token', R.ts, R.ts, '}');
		const end = closing(open);
		R.pos = end === -1 ? R.ts : end + 1;
	} else R.pos = R.te;
}
function whole(read: () => Node): Node {
	const from = R.comments.length, has = R.has;
	R.has = 0;
	token();
	const node = read();
	settle();
	attach(node, from);
	expressions.push(node.start, R.has);
	R.has = has;
	return node;
}
const whole_expression = () => whole(() => expression(TOP));

function tag() {
	const start = R.pos++;
	spaces();
	const c = R.src[R.pos];
	if (c === '#') return block(start);
	if (c === ':') return clause();
	if (c === '@') { R.ts = R.pos; outside('{@'); }
	if (c === '/' && R.src[R.pos + 1] !== '/' && R.src[R.pos + 1] !== '*') return end_block(start);
	const word = R.src.slice(R.pos, R.pos + 10);
	if (/^(let|const|var|interface|enum)\b/.test(word) || (/^type\b/.test(word) && /^type\s+[\w$]/.test(R.src.slice(R.pos, R.pos + 20)))) { R.ts = R.pos; outside('{let'); }
	const node = guarded(start, whole_expression);
	closed(start);
	append({ type: 'ExpressionTag', start, end: R.pos, expression: node });
}

function name_here(): { start: number; end: number; name: number } | null {
	const start = R.pos, end = word_end(start);
	if (end === -1) return null;
	const name = number_at(start, end);
	R.pos = end;
	if (RESERVED.has(names[name])) fault('unexpected_reserved_word', start, start, names[name]);
	return { start, end, name };
}
const RESERVED = new Set('arguments await break case catch class const continue debugger default delete do else enum eval export extends false finally for function if implements import in instanceof interface let new null package private protected public return static super switch this throw true try typeof var void while with yield'.split(' '));
const named = (at: { start: number; end: number; name: number }): Node => ({ type: 'Identifier', name: names[at.name], start: at.start, end: at.end, loc: { start: with_character(at.start), end: with_character(at.end) } });

function require_space() {
	if (!is_space(R.src.charCodeAt(R.pos)) || R.pos >= R.end) fault('expected_whitespace', R.pos);
	spaces();
}

function block(start: number) {
	R.pos++;
	const word = /^[a-z]*/.exec(R.src.slice(R.pos, R.pos + 12))![0];
	if (word !== 'each') {
		if (/^(if|await|key|snippet)/.test(word)) { R.ts = R.pos; outside('{#' + word); }
		if (!word.startsWith('each')) fault('expected_block_type', R.pos);
	}
	R.pos += 4;
	require_space();
	const node: Node = { type: 'EachBlock', start, end: -1, expression: null, body: { type: 'Fragment', nodes: [] }, context: null, index: undefined, key: undefined };
	const outer = R.scope;
	node.expression = guarded(start, () => whole(each_expression));
	const scope = open(BLOCK);
	if (R.tk === AS) {
		if (!is_space(R.src.charCodeAt(R.te))) fault('expected_whitespace', R.te);
		R.pos = R.te;
		spaces();
		node.context = context();
	}
	if (R.tk === COMMA) {
		R.pos = R.te;
		spaces();
		const index = name_here();
		if (index === null) fault('expected_identifier', R.pos);
		declare(index!.start, index!.name, BLOCKS);
		node.index = names[index!.name];
		token();
	}
	if (R.tk === LPAREN) {
		R.pos = R.te;
		node.key = whole_expression();
		if (R.tk !== RPAREN) fault('expected_token', R.ts, R.ts, ')');
		next();
	}
	closed(start);
	append(node);
	R.scope = outer;
	enter(node, node.body.nodes);
	inner.set(node, scope);
	R.scope = scope;
}

/**
 * The expression before an `{#each}`'s `as`. With types on, `xs as x` reads as a cast too, and only the last `as`
 * is the block's. So it is read whole, and if the block's `as` went into it, once more up to there.
 */
function each_expression(): Node {
	const start = hold();
	R.stop = R.cast = -1;
	let node = assign(EACH_HEAD);
	if (R.ts_on && R.tk !== AS && R.cast !== -1 && R.cast_end === R.last) {
		put_back(start);
		R.stop = R.cast;
		node = assign(EACH_HEAD);
		R.stop = -1;
	} else if (!R.ts_on && R.tk === COMMA) {
		// `{#each a, b as c}` is a sequence, `{#each a, i}` an index
		const first = hold();
		put_back(start);
		R.trying++;
		let list: Node | null = null;
		try { list = expression(EACH_HEAD); } catch (error) { if (error !== FAULT) throw error; } finally { R.trying--; }
		if (list !== null && R.tk === AS) return list;
		R.refn = first.refn;
		put_back(first);
	}
	return node;
}

function context(): Node {
	const from = R.comments.length, c = R.src.charCodeAt(R.pos);
	if (c === 123 || c === 91) {
		token();
		const pattern = binding(BLOCKS);
		const typed = annotation_of_context();
		pattern.typeAnnotation = typed;
		if (typed !== undefined) pattern.end = typed.end;
		else if (R.ts_on && !R.tools) pattern.end = R.last;
		attach(pattern, from);
		return pattern;
	}
	const name = name_here();
	if (name === null) return fault('expected_pattern', R.pos);
	declare(name.start, name.name, BLOCKS);
	const node = named(name);
	token();
	node.typeAnnotation = annotation_of_context();
	return node;
}

function clause() {
	const { node } = stack[stack.length - 1], from = R.pos++;
	if (node.type !== 'EachBlock') return soft('block_invalid_continuation_placement', from);
	if (!eat('else')) fault('expected_token', from, from, '{:else}');
	if (node.fallback) fault('block_duplicate_clause', from, from, '{:else}');
	spaces();
	if (!eat('}')) fault('expected_token', R.pos, R.pos, '}');
	node.fallback = { type: 'Fragment', nodes: [] };
	const { scope } = stack.pop()!;
	R.scope = scope;
	inner.delete(node);
	enter(node, node.fallback.nodes);
}

function end_block(start: number) {
	const from = R.pos++;
	let depth = stack.length - 1;
	if (R.recover) while (depth > 0 && stack[depth].node.type !== 'EachBlock') depth--;
	if (depth === 0 || stack[depth].node.type !== 'EachBlock') fault('block_unexpected_close', from);
	if (depth !== stack.length - 1) note('block_unexpected_close', from);
	if (!eat('each')) fault('expected_token', R.pos, R.pos, 'each');
	spaces();
	if (!eat('}')) fault('expected_token', R.pos, R.pos, '}');
	while (stack.length - 1 > depth) leave(start);
	R.scope = stack[depth].scope;
	leave(R.pos);
}

const VOID = new Set('area base br col command embed hr img input keygen link meta param source track wbr'.split(' '));
const is_void = (name: string) => VOID.has(name) || name.toLowerCase() === '!doctype';
/** What an element's closing tag can be left out before. */
const CLOSED_BY: Record<string, string> = {
	li: 'li', dt: 'dt dd', dd: 'dt dd', rt: 'rt rp', rp: 'rt rp', optgroup: 'optgroup', option: 'option optgroup', thead: 'tbody tfoot', tbody: 'tbody tfoot', tfoot: 'tbody', tr: 'tr tbody', td: 'td th tr', th: 'td th tr',
	p: 'address article aside blockquote div dl fieldset footer form h1 h2 h3 h4 h5 h6 header hgroup hr main menu nav ol p pre section table ul'
};
const closed_by = new Map(Object.entries(CLOSED_BY).map(([name, list]) => [name, new Set(list.split(' '))]));
const element_name = /^(?:![a-zA-Z]+|[a-zA-Z][a-zA-Z0-9]*:[a-zA-Z][a-zA-Z0-9-]*[a-zA-Z0-9]|[a-zA-Z][a-zA-Z0-9]*(-[a-zA-Z0-9.\-_\u00B7\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u037D\u037F-\u1FFF\u200C-\u200D\u203F-\u2040\u2070-\u218F\u2C00-\u2FEF\u3001-\uD7FF\uF900-\uFDCF\uFDF0-\uFFFD\u{10000}-\u{EFFFF}]*)?)$/u;
const component_name = /^(?:\p{Lu}[$\u200c\u200d\p{ID_Continue}.]*|\p{ID_Start}[$\u200c\u200d\p{ID_Continue}]*(?:\.[$\u200c\u200d\p{ID_Continue}]+)+)$/u;

function tag_name(attribute: boolean): string {
	const start = R.pos;
	if (start >= R.end) soft('unexpected_eof', R.end);
	let p = start;
	for (; p < R.end; p++) {
		const c = R.src.charCodeAt(p);
		if (c === 47 || c === 62 || is_space(c) || (attribute && (c === 34 || c === 39 || c === 61))) break;
	}
	R.pos = p;
	return R.src.slice(start, p);
}
const name_loc = (start: number, end: number) => ({ start: with_character(start), end: with_character(end) });

function element(root: Node) {
	const start = R.pos++;
	if (eat('!--')) {
		if (R.pos >= R.end) fault('unexpected_eof', R.end);
		const from = R.pos, to = until('-->');
		R.pos = to;
		if (!eat('-->')) soft('expected_token', R.pos, R.pos, '-->');
		append({ type: 'Comment', start, end: R.pos, data: R.src.slice(from, to) });
		return;
	}
	if (eat('/')) return end_element(start);

	const from = R.pos, name = tag_name(false), to = R.pos;
	const typing = R.recover && name.endsWith('.'), component = typing || component_name.test(name);
	if (name.startsWith('svelte:')) { R.ts = from; outside('<svelte:'); }
	if (typing && !component_name.test(name)) note('tag_invalid_name', from, to);
	if (!component && !element_name.test(name)) fault('tag_invalid_name', from, to);
	if (name === 'slot' || name === 'title' || name === 'textarea' || name === 'style' || (name === 'script' && stack.length > 1)) { R.ts = from; outside(`<${name}>`); }
	const node: Node = { type: component ? 'Component' : 'RegularElement', start, end: -1, name, name_loc: name_loc(from, to), attributes: [], fragment: { type: 'Fragment', nodes: [] } };
	spaces();

	const parent = stack[stack.length - 1].node;
	if (parent.type === 'RegularElement' && closed_by.get(parent.name)?.has(name)) {
		warn?.('element_implicitly_closed', parent.start, parent.fragment.nodes[0]?.start ?? start, `<${name}> </${parent.name}>`);
		leave(start);
		auto_closed = { tag: parent.name, reason: name, depth: stack.length };
	}
	if (name === 'script') return script(root, start);

	const seen = new Set<string>();
	for (let found; (found = attribute()) !== null; spaces()) {
		if (found.type === 'Attribute') {
			if (seen.has(found.name)) soft('attribute_duplicate', found.start, found.end);
			else if (found.name !== 'this') seen.add(found.name);
		}
		node.attributes.push(found);
	}
	append(node);
	const alone = eat('/') || is_void(name), ended = eat('>');
	if (!ended) {
		soft('expected_token', R.pos, R.pos, '>');
		const last = node.attributes[node.attributes.length - 1], p = R.pos;
		if (last?.type === 'Attribute' && last.name === '<') { R.pos = last.start; node.attributes.pop(); }
		else if (R.src[p - 2] === '{' && R.src[p - 1] === '/') R.pos -= 2;
		else if (R.src[p - 1] === '{' && '#@:'.includes(R.src[p] ?? ' ')) R.pos--;
		else spaces();
		if (R.pos <= start) R.pos = start + 1;
	}
	if (alone || !ended) node.end = R.pos;
	else enter(node, node.fragment.nodes);
}

function end_element(start: number) {
	const name = tag_name(false);
	spaces();
	if (!eat('>')) fault('expected_token', R.pos, R.pos, '>');
	if (is_void(name)) fault('void_element_invalid_content', start);
	let depth = stack.length - 1;
	while (depth > 0 && stack[depth].node.name !== name && (R.recover || stack[depth].node.type === 'RegularElement')) depth--;
	if (depth === 0 || stack[depth].node.name !== name) {
		if (auto_closed?.tag === name) fault('element_invalid_closing_tag_autoclosed', start, start, name);
		fault('element_invalid_closing_tag', start, start, name);
	}
	while (stack.length - 1 > depth) {
		const { node } = stack[stack.length - 1];
		if (node.type !== 'RegularElement') note('element_invalid_closing_tag', start, start, name);
		else if (auto_closed?.tag !== name) warn?.('element_implicitly_closed', node.start, node.fragment.nodes[0]?.start ?? start, `</${name}> </${node.name}>`);
		R.scope = stack[stack.length - 1].scope;
		leave(start);
	}
	leave(R.pos);
	if (auto_closed !== null && stack.length < auto_closed.depth) auto_closed = null;
}

const Attribute = (start: number, end: number, name: string, name_loc: unknown, value: unknown): Node => ({ type: 'Attribute', start, end, name, name_loc, value });
const Tag = (start: number, end: number, expression: Node): Node => ({ type: 'ExpressionTag', start, end, expression });
const Text = (start: number, end: number): Node => { const raw = R.src.slice(start, end); return { type: 'Text', start, end, raw, data: decode(raw, true) }; };

function attribute(): Node | null {
	while (at('//') || at('/*')) {
		const start = R.pos, line = R.src[start + 1] === '/', to = (R.pos += 2, until(line ? '\n' : '*/'));
		const value = R.src.slice(start + 2, to);
		R.pos = to;
		if (!line) eat('*/');
		R.comments.push({ type: line ? 'Line' : 'Block', start, end: R.pos, value, loc: name_loc(start, R.pos) });
		spaces();
	}
	const start = R.pos;
	if (eat('{')) {
		spaces();
		if (at('@')) { R.ts = R.pos; outside('{@'); }
		if (eat('...')) {
			const node = guarded(start, whole_expression);
			closed(start);
			return { type: 'SpreadAttribute', start, end: R.pos, expression: node };
		}
		const name = name_here();
		if (name === null) {
			const c = R.src[R.pos];
			if (R.recover && (c === '#' || c === '/' || c === ':')) return note('attribute_empty_shorthand', start), null;
			soft('attribute_empty_shorthand', start);
			if (c !== '}') throw FAULT;
		}
		const id = name === null ? { type: 'Identifier', name: '', start: R.pos, end: R.pos, loc: name_loc(R.pos, R.pos) } : named(name);
		if (name !== null) { refer(name.start, name.name); expressions.push(name.start, 0); }
		spaces();
		if (!eat('}')) fault('expected_token', R.pos, R.pos, '}');
		return Attribute(start, R.pos, id.name, id.loc, Tag(id.start, id.end, id));
	}
	const name = tag_name(true);
	if (name === '') return null;
	const to = R.pos;
	if (/^(use|animate|bind|class|style|on|let|in|out|transition):/.test(name)) { R.ts = start; outside(name.slice(0, name.indexOf(':') + 1)); }
	spaces();
	let value: unknown = true, end = to;
	if (eat('=')) {
		spaces();
		if (at('/>')) { R.pos++; value = [{ type: 'Text', start: R.pos - 1, end: R.pos, raw: '/', data: '/' }]; }
		else value = attribute_value();
		end = R.pos;
	} else if (at('"') || at("'")) fault('expected_token', R.pos, R.pos, '=');
	return Attribute(start, end, name, name_loc(start, to), value);
}

function attribute_value(): Node | Node[] {
	const quote = eat("'") ? 39 : eat('"') ? 34 : 0;
	if (quote !== 0 && R.src.charCodeAt(R.pos) === quote) { R.pos++; return [{ type: 'Text', start: R.pos - 1, end: R.pos - 1, raw: '', data: '' }]; }
	const parts: Node[] = [];
	let from = R.pos, open_end = false;
	const flush = (to: number) => { if (to > from) parts.push(Text(from, to)); };
	for (;;) {
		if (R.pos >= R.end) { soft('unexpected_eof', R.end); open_end = true; break; }
		const c = R.src.charCodeAt(R.pos);
		if (quote !== 0 ? c === quote : is_space(c) || c === 34 || c === 39 || c === 61 || c === 60 || c === 62 || c === 96 || (c === 47 && R.src.charCodeAt(R.pos + 1) === 62)) { flush(R.pos); break; }
		if (c !== 123) { R.pos++; continue; }
		const start = R.pos++;
		if (at('#') || at('@')) fault(at('#') ? 'block_invalid_placement' : 'tag_invalid_placement', start, start, 'in attribute value');
		flush(start);
		const node = guarded(start, whole_expression);
		closed(start);
		parts.push(Tag(start, R.pos, node));
		from = R.pos;
	}
	if (parts.length === 0 && quote === 0) { soft('expected_attribute_value', R.pos); return parts; }
	if (quote !== 0 && !open_end) R.pos++;
	return quote !== 0 || parts.length > 1 || parts[0].type === 'Text' ? parts : parts[0];
}

function static_attribute(): Node | null {
	const start = R.pos, name = tag_name(true), to = R.pos;
	if (name === '') return null;
	let value: unknown = true;
	if (eat('=')) {
		spaces();
		const c = R.src[R.pos], quoted = c === '"' || c === "'";
		let p = R.pos + (quoted ? 1 : 0);
		const from = p;
		if (quoted) { p = R.src.indexOf(c, p); if (p === -1 || p >= R.end) fault('expected_attribute_value', R.pos); }
		else while (p < R.end && R.src[p] !== '>' && !is_space(R.src.charCodeAt(p))) p++;
		if (p === from && !quoted) fault('expected_attribute_value', R.pos);
		value = [Text(from, p)];
		R.pos = p + (quoted ? 1 : 0);
	}
	if (at('"') || at("'")) fault('expected_token', R.pos, R.pos, '=');
	return Attribute(start, R.pos, name, name_loc(start, to), value);
}

function script(root: Node, start: number) {
	const attributes: Node[] = [], seen = new Set<string>();
	for (let found; (found = static_attribute()) !== null; spaces()) {
		if (seen.has(found.name)) fault('attribute_duplicate', found.start, found.end);
		seen.add(found.name);
		attributes.push(found);
	}
	if (!eat('>')) fault('expected_token', R.pos, R.pos, '>');
	const from = R.pos;
	let to = from;
	for (; ; to += 8) {
		to = R.src.indexOf('</script', to);
		if (to === -1 || to >= R.end) fault('element_unclosed', R.end, R.end, 'script');
		let p = to + 8;
		while (is_space(R.src.charCodeAt(p))) p++;
		if (R.src[p] === '>') break;
	}
	let where = 'default';
	for (const { name, value, start, end } of attributes) {
		if (['server', 'client', 'worker', 'test', 'default'].includes(name)) fault('script_reserved_attribute', start, end, name);
		if (!['context', 'generics', 'lang', 'module'].includes(name)) warn?.('script_unknown_attribute', start, end, '');
		if (name === 'module') { if (value !== true) fault('script_invalid_attribute_value', start, end, name); where = 'module'; }
		if (name === 'context') { if (value === true || value[0].data !== 'module') fault('script_invalid_context', start, end); where = 'module'; }
	}

	const end = R.end, scope = R.scope, body: Node[] = [], comments = R.comments.length;
	const program: Node = { type: 'Program', start: from, end: to, loc: null, body, sourceType: 'module' };
	R.scope = where === 'module' ? 0 : 1;
	R.end = to;
	try { token(); statements(TOP, body); } catch (error) {
		if (error !== FAULT || !R.recover) throw error;
		R.cover = R.stop = -1;
	}
	R.scope = scope;
	R.end = end;
	attach(program, comments);
	R.pos = R.src.indexOf('>', to) + 1;
	program.loc = loc(start, R.pos);

	const before = root.fragment.nodes, leading: Node[] = [];
	for (let i = before.length - 1, edge = start; i >= 0 && before[i].end === edge; i--) {
		edge = before[i].start;
		if (before[i].type === 'Comment') leading.unshift({ type: 'Line', value: before[i].data, start: before[i].start, end: before[i].end });
		else if (before[i].type !== 'Text' || before[i].data.trim()) break;
	}
	if (leading.length) program.leadingComments = leading;
	const key = where === 'module' ? 'module' : 'instance';
	if (root[key]) fault('script_duplicate', start);
	root[key] = { type: 'Script', start, end: R.pos, context: where, content: program, attributes };
}

/** Whether the first script that names a language names TypeScript. Types change how markup above it reads. */
export function speaks_typescript(src: string): boolean {
	let closes = true;
	for (let i = 0; (i = src.indexOf('<', i)) !== -1; i++) {
		if (closes && src.startsWith('<!--', i)) { const end = src.indexOf('-->', i + 4); closes = end !== -1; if (closes) i = end; continue; }
		if (!src.startsWith('<script', i) || !is_space(src.charCodeAt(i + 7))) continue;
		let p = i + 8, quote = '', from = p;
		for (; p < src.length; p++) {
			const c = src[p];
			if (quote) { if (c === quote) quote = ''; }
			else if (c === '>') break;
			else if ((c === '"' || c === "'") && src[p - 1] === '=') quote = c;
		}
		const tag = src.slice(from, p), found = /^lang=(["']?)([^"' >]+)\1/.exec(tag.slice(Math.max(0, tag.lastIndexOf('lang='))));
		if (found) return found[2] === 'ts';
		i = Math.min(p, src.length);
	}
	return false;
}

function attach(root: Node, from: number) {
	if (R.comments.length === from) return;
	const queue = R.comments.slice(from).map(({ type, value, start, end }) => ({ type, value, start, end }));
	const last = (list: (Node | null)[] | undefined, node: Node) => list !== undefined && list[list.length - 1] === node;
	let i = 0, edge = -1, edge_start = 0;
	const only_trailing = (start: number, end: number) => {
		if (end !== edge) {
			edge = edge_start = end;
			while (edge_start > 0) { const c = R.src.charCodeAt(edge_start - 1); if (c !== 44 && c !== 41 && c !== 32 && c !== 9) break; edge_start--; }
		}
		return start >= edge_start;
	};
	const visit = (node: Node, parent: Node | null) => {
		while (i < queue.length && queue[i].start < node.start) (node.leadingComments ??= []).push(queue[i++]);
		if (i >= queue.length) return;
		for (const field of CHILDREN[node.type] ?? []) {
			const child = node[field];
			if (Array.isArray(child)) { for (const one of child) if (one) visit(one, node); }
			else if (child && typeof child === 'object') visit(child, node);
		}
		if (i >= queue.length || (parent !== null && node.end === parent.end)) return;
		const type = parent?.type;
		if (((type === 'BlockStatement' || type === 'Program') && last(parent!.body, node)) || (type === 'ArrayExpression' && last(parent!.elements, node)) || (type === 'ObjectExpression' && last(parent!.properties, node))) {
			while (i < queue.length && queue[i].start < parent!.end) (node.trailingComments ??= []).push(queue[i++]);
		} else if (node.end <= queue[i].start && only_trailing(node.end, queue[i].start)) node.trailingComments = [queue[i++]];
	};
	visit(root, null);
	if (i < queue.length && (queue[i].start >= root.end || root.type === 'Program')) (root.trailingComments ??= []).push(...queue.slice(i));
}
