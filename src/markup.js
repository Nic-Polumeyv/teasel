/** @import { Level, Node, Position } from './types.js' */
import { CHILDREN } from './tree.js';
import { decode } from './entities.js';
import { AS, COMMA, comment_end, EOF, EQ, FAULT, fault, here, hold, is_space, line_end, loc, LPAREN, names, need, next, margin, note, number_at, put_back, R, RBRACE, RPAREN, skip, spaces, starts_word, TYPE, with_character, word_end } from './reader.js';
import { annotation_of_context, assign, bare, binding, changes, EACH_HEAD, expression, is_cast, markup_after, parameters, PARENTHESIZED, program, settle, start_of, statements, TOP, type_parameters, variables } from './script.js';
import { becomes, BLOCKS, declare, DECLARES, find, FUNCTION_SCOPE, FUNCTIONS, gives, MARKUP, open, owns, READ, refer, stands, WRITE } from './scopes.js';
import { read_options } from './options.js';
import { style } from './style.js';

/** @type {Level[]} */
let stack = [];
/**
 * Where each bracket closes, kept so that broken code is not searched twice.
 * @type {Map<number, number>}
 */
let brackets = new Map();
/** @type {{ tag: string; reason: string; depth: number } | null} */
let auto_closed = null;
/** @type {number[]} */
export let facts = [];
/** @type {Set<string>} */
let metas = new Set();
/** @type {((code: string, start: number, end: number, value: string) => void) | null} */
let warn = null;

export function reset_markup() {
	stack = []; brackets = new Map(); metas = new Set(); auto_closed = null; facts = []; warn = null;
}
/** @param {typeof warn} to */
export function warn_with(to) { warn = to; }
export function park_markup() {
	const held = { stack, brackets, metas, auto_closed, facts, warn };
	return () => { ({ stack, brackets, metas, auto_closed, facts, warn } = held); };
}

/**
 * @param {string} code
 * @param {number} start
 * @param {number} [end]
 * @param {string} [value]
 */
function soft(code, start, end = start, value = '') {
	note(code, start, end, value);
	if (!R.recover) throw FAULT;
}

function token() { R.te = R.pos; next(); }
/** @param {string} text */
function until(text) { const i = R.src.indexOf(text, R.pos); return i === -1 || i > R.end ? R.end : i; }

/** @param {Node} root */
export function template(root) {
	owns(R.scope, root.fragment);
	enter(root, root.fragment, R.scope, R.scope);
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
			R.scope = stack[stack.length - 1].own;
		}
	}
	if (stack.length > 1) {
		const { node } = stack[stack.length - 1];
		if (node.type === 'RegularElement') soft('element_unclosed', node.start, node.start + 1, node.name);
		else soft('block_unclosed', node.start, node.start + 1);
		while (stack.length > 1) leave(R.end);
	}
	const at = root.fragment.nodes.findIndex((/** @type {Node} */ node) => node.type === 'SvelteOptions');
	if (at !== -1) root.options = read_options(root.fragment.nodes.splice(at, 1)[0]);
}

/** @param {Node} root */
function item(root) {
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
/** @param {Node} node */
function append(node) { stack[stack.length - 1].into.push(node); }
/**
 * Without a scope given, a fragment has one of its own.
 * @param {Node} node
 * @param {Node} fragment
 * @param {number} outer
 * @param {number} [own]
 * @param {number} [slots]
 */
function enter(node, fragment, outer, own = -1, slots = outer) {
	if (own === -1) owns(own = open(MARKUP), fragment);
	const above = stack[stack.length - 1], { type } = node;
	const head = type === 'SvelteHead' || (type !== 'RegularElement' && type !== 'Component' && above?.head === true);
	const shadow = above?.shadow === true || (type === 'RegularElement' && node.attributes.some((/** @type {Node} */ a) => a.type === 'Attribute' && a.name === 'shadowrootmode'));
	stack.push({ node, into: fragment.nodes, outer, own, slots, head, shadow });
	R.scope = own;
}
/** @param {number} end */
function leave(end) { const { node, outer } = /** @type {Level} */ (stack.pop()); node.end = end; R.scope = outer; }
/** @type {() => Node} */
const Fragment = () => /** @type {Node} */ (/** @type {unknown} */ ({ type: 'Fragment', nodes: [] }));

/**
 * Where what opened at a place closes, or where its lines say it was left: then nothing closes it there.
 * @param {number} open
 * @returns {number}
 */
function closing(open) {
	const known = brackets.get(open);
	if (known !== undefined) return known;
	const { src, lines } = R, deep = margin(open), pending = [open];
	let edge = R.end;
	for (let line = R.line + 1; line < lines.length && lines[line] < R.end; line++) {
		const at = lines[line] + margin(lines[line]);
		if (at - lines[line] <= deep && !is_space(src.charCodeAt(at)) && !'})]'.includes(src[at] ?? ' ')) { edge = lines[line] - 1; break; }
	}
	let p = open + 1;
	for (; p < edge && pending.length; p++) {
		const c = src[p];
		if (c === '{') pending.push(p);
		else if (c === '}') brackets.set(/** @type {number} */ (pending.pop()), p);
		else if (c === '"' || c === "'" || c === '`') {
			let q = p + 1;
			while (q < edge && src[q] !== c && (c === '`' || src[q] !== '\n')) q += src[q] === '\\' ? 2 : 1;
			if (src[q] !== c) break;
			p = q;
		} else if (c === '/' && src[p + 1] === '/') { const q = line_end(p); if (q >= edge) break; p = q; }
		else if (c === '/' && src[p + 1] === '*') { const q = comment_end(p + 2); if (q >= edge) break; p = q + 1; }
	}
	// from the last one back, so that what one has looked through the next does not
	let seen = edge, end = edge;
	for (let i = pending.length - 1; i >= 0; i--) {
		let q = pending[i] + 1;
		const from = q;
		while (q < seen && src[q] !== '\n' && !(src[q] === '<' && (src[q + 1] === '/' || starts_word(src.charCodeAt(q + 1)))) && !(src[q] === '>' && src[q - 1] !== '=')) q++;
		if (q < seen) end = q;
		brackets.set(pending[i], end);
		seen = Math.min(seen, from);
	}
	return /** @type {number} */ (brackets.get(open));
}

/**
 * @param {number} open
 * @param {() => Node} read
 * @returns {Node}
 */
function guarded(open, read) {
	if (!R.recover) return read();
	const held = hold(), start = R.pos;
	try { return read(); } catch (error) {
		if (error !== FAULT) throw error;
		const end = closing(open);
		put_back(held);
		R.cover = R.stop = -1;
		left(end);
		return { type: 'Identifier', start: Math.min(start, end), end, name: '' };
	}
}
/**
 * `{#each a. as b}`: the word after the dot is the block's, once it is known that something is wrong.
 * @param {Node} node
 * @param {string[]} words
 * @returns {Node}
 */
function unfinished(node, words) {
	if (!R.recover || R.tk === RBRACE || node.type !== 'MemberExpression' || node.computed || !words.includes(node.property.name) || !is_space(R.src.charCodeAt(node.property.start - 1))) return node;
	note('expected_token', R.ts, R.ts, '}');
	R.pos = node.property.start;
	token();
	return { type: 'Identifier', start: node.start, end: R.ts - 1, name: '' };
}
/**
 * At the end of a tag that is broken: the brace, or as if nothing were after it.
 * @param {number} end
 */
function left(end) {
	R.refn = Math.min(R.refn, find(end));
	while (R.comments.length && R.comments[R.comments.length - 1].start >= end) R.comments.pop();
	R.pos = end;
	if (R.src[end] === '}') return token();
	R.ts = R.te = R.last = end;
	R.tk = EOF;
}
/**
 * The rest of a block's head. What cannot be read of it is not there, and the block is.
 * @param {number} start
 * @param {() => void} read
 */
function head(start, read) {
	try { read(); } catch (error) {
		if (error !== FAULT || !R.recover) throw error;
		left(closing(start));
	}
}
/** @param {number} open */
function closed(open) {
	if (R.tk !== RBRACE) {
		soft('expected_token', R.ts, R.ts, '}');
		const end = closing(open);
		R.pos = R.src[end] === '}' ? end + 1 : Math.max(end, R.last);
	} else R.pos = R.te;
}
/** Where the last of them began, before any parenthesis. */
let first = -1;
/**
 * @param {() => Node} read
 * @returns {Node}
 */
function whole(read) {
	const from = R.comments.length, had = R.has;
	R.has = 0;
	token();
	first = R.ts;
	const node = read();
	settle();
	attach(node, from);
	const has = R.has | (start_of(node) === first ? 0 : PARENTHESIZED);
	if (has !== 0) facts.push(bare(node).start, has);
	R.has = had;
	return node;
}
const whole_expression = () => whole(() => expression(TOP));

function tag() {
	const start = R.pos++;
	spaces();
	if (skip('#')) return block(start);
	if (skip(':')) return clause(start);
	if (skip('@')) return special(start);
	if (here('/') && !here('//') && !here('/*')) return end_block(start);
	const from = R.pos, word = /^(let|const|var|interface|enum|type)\b/.exec(R.src.slice(from, from + 10))?.[0];
	if (word !== undefined && word !== 'type') {
		if (word !== 'let' && word !== 'const') fault('declaration_tag_invalid_type', from, from + word.length);
		const logged = R.refn;
		const declaration = guarded(start, () => whole(() => {
			const node = variables(TOP, R.tk), /** @type {Set<number>} */ seen = new Set();
			for (let i = logged; i < R.refn; i += 4) {
				if (!(R.refs[i + 3] & DECLARES) || R.refs[i + 2] !== R.scope) continue;
				if (seen.has(R.refs[i + 1])) fault('js_parse_error', R.refs[i], undefined, `Identifier '${names[R.refs[i + 1]]}' has already been declared`);
				seen.add(R.refs[i + 1]);
			}
			return node;
		}));
		closed(start);
		if (declaration.type === 'Identifier') { const { end } = declaration; append({ type: 'DeclarationTag', start, end: R.pos, declaration: { type: 'VariableDeclaration', start: Math.min(from, end), end, kind: word, declarations: [{ type: 'VariableDeclarator', start: end, end, id: { type: 'Identifier', start: end, end, name: '' }, init: null }] } }); return; }
		append({ type: 'DeclarationTag', start, end: R.pos, declaration });
		return;
	}
	const node = guarded(start, () => whole(() => (word === undefined || !R.ts_on ? expression(TOP) : alias_or_expression())));
	closed(start);
	append({ type: 'ExpressionTag', start, end: R.pos, expression: node });
}
/** @returns {Node} */
function alias_or_expression() {
	const start = R.ts, c = R.src.slice(R.pos, line_end(R.pos)).trimStart().charCodeAt(0);
	if (R.tk !== TYPE || !starts_word(c)) return expression(TOP);
	statements(TOP, [], true);
	return fault('declaration_tag_invalid_type', start, R.last);
}

/** @param {number} start */
function special(start) {
	if (skip('html')) {
		require_space();
		const node = guarded(start, whole_expression);
		closed(start);
		append({ type: 'HtmlTag', start, end: R.pos, expression: node });
	} else if (skip('debug')) {
		const from = R.pos;
		/** @type {Node[]} */
		let identifiers = [];
		spaces();
		if (!skip('}')) {
			R.pos = from;
			const node = guarded(start, whole_expression);
			identifiers = node.type === 'SequenceExpression' ? node.expressions : [node];
			for (const one of identifiers) if (one.type !== 'Identifier' || is_cast(one)) soft('debug_tag_invalid_arguments', one.start);
			closed(start);
		}
		append({ type: 'DebugTag', start, end: R.pos, identifiers });
	} else if (skip('const')) {
		require_space();
		const id = context(BLOCKS, '=');
		if (R.tk !== EQ) fault('expected_token', R.ts, R.ts, '=');
		R.pos = R.te;
		spaces();
		const init = guarded(start, whole_expression), end = R.last;
		if (init.type === 'SequenceExpression' && init.start === first) soft('const_tag_invalid_expression', init.start, init.end);
		closed(start);
		const declarator = gives(id.start, id.end, { type: 'VariableDeclarator', start: id.start, end, id, init });
		append({ type: 'ConstTag', start, end: R.pos, declaration: { type: 'VariableDeclaration', start: start + 2, end: R.pos - 1, kind: 'const', declarations: [declarator] } });
	} else if (skip('render')) {
		require_space();
		const node = guarded(start, whole_expression);
		if (is_cast(node) || (node.type === 'ChainExpression' ? node.expression : node).type !== 'CallExpression') soft('render_tag_invalid_expression', node.start, node.end);
		closed(start);
		append({ type: 'RenderTag', start, end: R.pos, expression: node });
	} else fault('expected_tag', R.pos);
}

/** @returns {{ start: number; end: number; name: number } | null} */
function name_here() {
	const start = R.pos, end = word_end(start);
	if (end === -1) return null;
	const name = number_at(start, end);
	R.pos = end;
	if (RESERVED.has(names[name])) fault('unexpected_reserved_word', start, start, names[name]);
	return { start, end, name };
}
const RESERVED = new Set('arguments await break case catch class const continue debugger default delete do else enum eval export extends false finally for function if implements import in instanceof interface let new null package private protected public return static super switch this throw true try typeof var void while with yield'.split(' '));
/** @type {(at: { start: number; end: number; name: number }) => Node} */
const named = (at) => stands({ type: 'Identifier', name: names[at.name], start: at.start, end: at.end, loc: { start: with_character(at.start), end: with_character(at.end) } });

function require_space() {
	if (!is_space(R.src.charCodeAt(R.pos)) || R.pos >= R.end) fault('expected_whitespace', R.pos);
	spaces();
}

/**
 * Markup has no comments of its own: one that the script's reader passed on its way to the next token is a fault.
 * @param {string} wanted
 */
function no_comment(wanted) {
	const { comments, last } = R;
	let i = comments.length;
	while (i > 0 && comments[i - 1].start >= last) i--;
	if (i < comments.length) fault('expected_token', comments[i].start, comments[i].start, wanted);
}

/** @param {number} start */
function block(start) {
	const outer = R.scope;
	if (skip('if')) {
		require_space();
		/** @type {Node} */
		const node = { type: 'IfBlock', start, end: -1, elseif: false, test: guarded(start, whole_expression), consequent: Fragment(), alternate: null };
		closed(start);
		append(node);
		enter(node, node.consequent, outer);
	} else if (skip('each')) each(start);
	else if (skip('await')) {
		require_space();
		/** @type {Node} */
		const node = { type: 'AwaitBlock', start, end: -1, expression: unfinished(guarded(start, whole_expression), ['then', 'catch']), value: null, error: null, pending: null, then: null, catch: null };
		const which = R.src.startsWith('then', R.ts) ? 'then' : R.src.startsWith('catch', R.ts) ? 'catch' : 'pending';
		if (which !== 'pending') {
			const from = (R.pos = R.ts + which.length);
			spaces();
			if (!here('}')) R.pos = from;
			branch_head(start, node, which, outer);
			append(node);
			return enter(node, node[which], outer);
		}
		closed(start);
		node.pending = Fragment();
		append(node);
		enter(node, node.pending, outer);
	} else if (skip('key')) {
		require_space();
		/** @type {Node} */
		const node = { type: 'KeyBlock', start, end: -1, expression: guarded(start, whole_expression), fragment: Fragment() };
		closed(start);
		append(node);
		enter(node, node.fragment, outer);
	} else if (skip('snippet')) snippet(start);
	else fault('expected_block_type', R.pos);
}
/**
 * @param {number} start
 * @param {Node} node
 * @param {'then' | 'catch'} which
 * @param {number} outer
 */
function branch_head(start, node, which, outer) {
	R.scope = outer;
	const scope = open(MARKUP);
	if (!skip('}')) {
		require_space();
		head(start, () => {
			const pattern = context(BLOCKS, '}');
			node[which === 'then' ? 'value' : 'error'] = owns(scope, pattern);
			gives(pattern.start, pattern.end, node);
		});
		closed(start);
	}
	node[which] = Fragment();
}
/** @param {number} start */
function snippet(start) {
	require_space();
	const found = name_here(), outer = R.scope;
	if (found === null) soft('expected_identifier', R.pos);
	else declare(found.start, found.name, FUNCTIONS);
	const id = found === null ? { type: 'Identifier', start: R.pos, end: R.pos, name: '', loc: name_loc(R.pos, R.pos) } : named(found);
	const scope = open(FUNCTION_SCOPE);
	spaces();
	/** @type {string | undefined} */
	let typeParams;
	if (R.ts_on && here('<')) {
		const from = R.pos, logged = R.refn;
		token();
		type_parameters('const');
		R.refn = logged;
		typeParams = R.src.slice(from + 1, R.last - 1);
		R.pos = R.last;
		spaces();
	}
	const comments = R.comments.length, called = here('(');
	if (!called) soft('expected_token', R.pos, R.pos, '(');
	token();
	/** @type {Node[]} */
	let params = [];
	if (called) head(start, () => { params = parameters(); no_comment('}'); });
	else no_comment('}');
	for (const param of params) attach(param, comments);
	closed(start);
	/** @type {Node} */
	const node = { type: 'SnippetBlock', start, end: -1, expression: id, typeParams, parameters: params, body: Fragment() };
	append(gives(id.start, id.end, owns(scope, node)));
	enter(node, node.body, outer);
}
/** @param {number} start */
function each(start) {
	require_space();
	/** @type {Node} */
	const node = { type: 'EachBlock', start, end: -1, expression: null, body: Fragment(), context: null, index: undefined, key: undefined };
	const outer = R.scope;
	node.expression = unfinished(guarded(start, () => whole(each_expression)), ['as']);
	const scope = open(MARKUP);
	owns(scope, node);
	if (R.src.startsWith('as', R.ts) && R.tk !== EOF) head(start, () => {
		R.pos = R.ts + 2;
		require_space();
		const pattern = (node.context = context(BLOCKS, '}'));
		gives(pattern.start, pattern.end, node);
	});
	if (R.tk === COMMA) head(start, () => {
		R.pos = R.te;
		spaces();
		const index = name_here();
		if (index === null) fault('expected_identifier', R.pos);
		declare(/** @type {{ start: number; end: number; name: number; }} */ (index).start, /** @type {{ start: number; end: number; name: number; }} */ (index).name, BLOCKS);
		gives(/** @type {{ start: number; end: number; name: number; }} */ (index).start, /** @type {{ start: number; end: number; name: number; }} */ (index).end, node);
		node.index = names[/** @type {{ start: number; end: number; name: number; }} */ (index).name];
		token();
		no_comment('}');
	});
	if (R.tk === LPAREN) {
		R.pos = R.te;
		const open = R.pos, held = hold();
		try {
			node.key = whole_expression();
			if (R.tk !== RPAREN) fault('expected_token', R.ts, R.ts, ')');
			next();
			no_comment('}');
		} catch (error) {
			const end = closing(start), last = R.src.lastIndexOf(')', end);
			if (error !== FAULT || !R.recover || last < open) throw error;
			put_back(held);
			node.key = { type: 'Identifier', start: open, end: last, name: '' };
			R.pos = last + 1;
			token();
		}
	}
	closed(start);
	append(node);
	enter(node, node.body, outer, scope);
}

/**
 * * The expression before an `{#each}`'s `as`. With types on, `xs as x` reads as a cast too, and only the last `as`
 * is the block's. So it is read whole, and if the block's `as` went into it, once more up to there.
 * @returns {Node}
 */
function each_expression() {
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
		put_back(start);
		R.trying++;
		/** @type {Node | null} */
		let list = null;
		try { list = expression(EACH_HEAD); } catch (error) { if (error !== FAULT) throw error; } finally { R.trying--; }
		if (list !== null && R.tk === AS) return list;
		put_back(start);
		node = assign(EACH_HEAD);
	}
	return node;
}

/**
 * @param {number} kind
 * @param {string} wanted
 * @returns {Node}
 */
function context(kind, wanted) {
	const from = R.comments.length, c = R.src.charCodeAt(R.pos);
	if (c === 123 || c === 91) {
		token();
		const pattern = binding(kind), typed = annotation_of_context();
		no_comment(wanted);
		pattern.typeAnnotation = typed;
		if (typed !== undefined) pattern.end = typed.end;
		else if (R.ts_on && !R.tools) pattern.end = R.last;
		attach(pattern, from);
		return pattern;
	}
	const name = name_here();
	if (name === null) return fault('expected_pattern', R.pos);
	declare(name.start, name.name, kind);
	const node = named(name);
	token();
	node.typeAnnotation = annotation_of_context();
	no_comment(wanted);
	return node;
}

/** @param {number} start */
function clause(start) {
	const level = stack[stack.length - 1], { node } = level, from = R.pos - 1;
	if (node.type === 'AwaitBlock') {
		const which = skip('then') ? 'then' : skip('catch') ? 'catch' : fault('expected_token', from, from, '{:then ...} or {:catch ...}');
		if (node[which]) fault('block_duplicate_clause', from, from, `{:${which}}`);
		branch_head(start, node, which, level.outer);
		stack.pop();
		return enter(node, node[which], level.outer);
	}
	if (node.type !== 'IfBlock' && node.type !== 'EachBlock') return soft('block_invalid_continuation_placement', from);
	const is_if = node.type === 'IfBlock', field = is_if ? 'alternate' : 'fallback';
	if (!skip('else')) fault('expected_token', from, from, is_if ? '{:else} or {:else if}' : '{:else}');
	if (is_if && skip('if')) fault('block_invalid_elseif', from);
	if (node[field]) fault('block_duplicate_clause', from, from, '{:else}');
	spaces();
	node[field] = Fragment();
	stack.pop();
	R.scope = level.outer;
	enter(node, node[field], level.outer);
	if (is_if && skip('if')) {
		require_space();
		/** @type {Node} */
		const child = { type: 'IfBlock', start, end: -1, elseif: true, test: guarded(start, whole_expression), consequent: Fragment(), alternate: null };
		closed(start);
		append(child);
		enter(child, child.consequent, R.scope);
	} else need('}');
}

/** @type {Record<string, string>} */
const WORD = { IfBlock: 'if', EachBlock: 'each', KeyBlock: 'key', AwaitBlock: 'await', SnippetBlock: 'snippet' };
/** @param {number} start */
function end_block(start) {
	const from = R.pos++, top = stack.length - 1;
	let depth = top;
	const fits = () => depth > 0 && stack[depth].node.type in WORD && here(WORD[stack[depth].node.type]);
	if (!fits()) {
		const word = WORD[stack[top].node.type];
		if (top === 0 || word === undefined) soft('block_unexpected_close', from);
		else soft('expected_token', R.pos, R.pos, word);
		while (depth > 0 && !fits()) depth--;
		if (depth === 0) throw FAULT;
	}
	skip(WORD[stack[depth].node.type]);
	spaces();
	need('}');
	while (stack.length - 1 > depth) leave(start);
	while (stack[depth].node.elseif) { leave(R.pos); depth--; }
	leave(R.pos);
}

const VOID = new Set('area base br col command embed hr img input keygen link meta param source track wbr'.split(' '));
/** @type {(name: string) => boolean} */
const is_void = (name) => VOID.has(name) || (name.charCodeAt(0) === 33 && name.toLowerCase() === '!doctype');
/**
 * What an element's closing tag can be left out before.
 * @type {Record<string, string>}
 */
const CLOSED_BY = {
	li: 'li', dt: 'dt dd', dd: 'dt dd', rt: 'rt rp', rp: 'rt rp', optgroup: 'optgroup', option: 'option optgroup', thead: 'tbody tfoot', tbody: 'tbody tfoot', tfoot: 'tbody', tr: 'tr tbody', td: 'td th tr', th: 'td th tr',
	p: 'address article aside blockquote div dl fieldset footer form h1 h2 h3 h4 h5 h6 header hgroup hr main menu nav ol p pre section table ul'
};
const closed_by = new Map(Object.entries(CLOSED_BY).map(([name, list]) => [name, new Set(list.split(' '))]));
const element_name = /^(?:![a-zA-Z]+|[a-zA-Z][a-zA-Z0-9]*:[a-zA-Z][a-zA-Z0-9-]*[a-zA-Z0-9]|[a-zA-Z][a-zA-Z0-9]*(-[a-zA-Z0-9.\-_\u00B7\u00C0-\u00D6\u00D8-\u00F6\u00F8-\u037D\u037F-\u1FFF\u200C-\u200D\u203F-\u2040\u2070-\u218F\u2C00-\u2FEF\u3001-\uD7FF\uF900-\uFDCF\uFDF0-\uFFFD\u{10000}-\u{EFFFF}]*)?)$/u;
const component_name = /^(?:\p{Lu}[$\u200c\u200d\p{ID_Continue}.]*|\p{ID_Start}[$\u200c\u200d\p{ID_Continue}]*(?:\.[$\u200c\u200d\p{ID_Continue}]+)+)$/u;

/**
 * A name such as `div` or `h1`, which needs none of the questions asked of the others.
 * @param {string} name
 * @returns {boolean}
 */
function plain(name) {
	for (let i = 0; i < name.length; i++) { const c = name.charCodeAt(i); if (!(c >= 97 && c <= 122) && (i === 0 || c < 48 || c > 57)) return false; }
	return name !== '';
}
/**
 * @param {boolean} attribute
 * @returns {string}
 */
function tag_name(attribute) {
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
/** @type {(start: number, end: number) => { start: Position; end: Position; }} */
const name_loc = (start, end) => ({ start: with_character(start), end: with_character(end) });

/** @param {Node} root */
function element(root) {
	const start = R.pos++;
	if (skip('!--')) {
		if (R.pos >= R.end) fault('unexpected_eof', R.end);
		const from = R.pos, to = until('-->');
		R.pos = to;
		if (!skip('-->')) soft('expected_token', R.pos, R.pos, '-->');
		append({ type: 'Comment', start, end: R.pos, data: R.src.slice(from, to) });
		return;
	}
	if (skip('/')) return end_element(start);

	const from = R.pos, name = tag_name(false), to = R.pos;
	const html = plain(name), typing = R.recover && name.endsWith('.'), component = !html && (typing || component_name.test(name));
	const meta = html ? undefined : METAS.get(name);
	if (!html && meta === undefined && name.startsWith('svelte:')) fault('svelte_meta_invalid_tag', from, to, [...METAS.keys()].join());
	if (typing && !component_name.test(name)) note('tag_invalid_name', from, to);
	if (!html && !component && !element_name.test(name)) fault('tag_invalid_name', from, to);
	const above = stack[stack.length - 1];
	if (meta !== undefined && ONCE.has(name)) {
		if (metas.has(name)) soft('svelte_meta_duplicate', start, start, name);
		if (above.node.type !== 'Root') soft('svelte_meta_invalid_placement', start, start, name);
		metas.add(name);
	}
	const type = meta ?? (component ? 'Component' : name === 'title' && above.head ? 'TitleElement' : name === 'slot' && !above.shadow ? 'SlotElement' : 'RegularElement');
	/** @type {Node} */
	const node = { type, start, end: -1, name, name_loc: name_loc(from, to), attributes: [], fragment: { type: 'Fragment', nodes: [] } };
	spaces();

	const parent = above.node;
	if (parent.type === 'RegularElement' && closed_by.get(parent.name)?.has(name)) {
		warn?.('element_implicitly_closed', parent.start, parent.fragment.nodes[0]?.start ?? start, `<${name}> </${parent.name}>`);
		leave(start);
		auto_closed = { tag: parent.name, reason: name, depth: stack.length };
	}
	// one that stands as far out as what is still open was not meant to be in it
	if (R.recover && stack.length > 1 && (name === 'script' || name === 'style') && R.src.charCodeAt(start - 1) === 10 && margin(stack[1].node.start) === 0) while (stack.length > 1) leave(start);
	if (stack.length === 1 && (name === 'script' || name === 'style')) return name === 'script' ? script(root, start) : sheet(root, start);

	const level = stack[stack.length - 1], outer = R.scope, logged = R.refn, calls = COMPONENTS.has(type);
	if (type === 'Component') { const dot = name.indexOf('.'); refer(from, number_at(from, dot === -1 ? to : from + dot)); }
	const scope = open(MARKUP);
	owns(scope, node);
	if (calls) R.scope = outer;
	/** @type {Map<string, number> | null} */
	let seen = null;
	let slotted = false;
	for (let found; (found = attribute(scope)) !== null; spaces()) {
		const like = found.type === 'Attribute' || found.type === 'BindDirective' ? 1 : found.type === 'StyleDirective' ? 2 : found.type === 'ClassDirective' ? 4 : 0;
		if (like !== 0) {
			if (seen === null) seen = new Map();
			const was = seen.get(found.name) ?? 0;
			if (was & like) soft('attribute_duplicate', found.start, found.end);
			else if (found.name !== 'this') seen.set(found.name, was | like);
			if (found.type === 'Attribute' && found.name === 'slot' && found.value.length === 1 && found.value[0].type === 'Text') slotted = true;
		}
		node.attributes.push(found);
	}
	if (slotted) {
		if (calls) {
			for (let i = logged; i < R.refn; i += 4) if (R.refs[i + 2] === outer) R.refs[i + 2] = scope;
			for (let i = scope + 1; i < R.scopen; i++) if (R.scopes[i * 2] === outer) R.scopes[i * 2] = scope;
		}
		if (COMPONENTS.has(level.node.type)) R.scopes[scope * 2] = level.slots;
	}
	if (type === 'SvelteComponent' || type === 'SvelteElement') this_of(node);
	append(node);
	const alone = skip('/') || is_void(name), ended = skip('>');
	if (!ended) {
		soft('expected_token', R.pos, R.pos, '>');
		const p = R.pos;
		if (R.src[p - 2] === '{' && R.src[p - 1] === '/') R.pos -= 2;
		else if (R.src[p - 1] === '{' && '#@:'.includes(R.src[p] ?? ' ')) R.pos--;
		else spaces();
		if (R.pos <= start) R.pos = start + 1;
	}
	if (alone || !ended) node.end = R.pos;
	else if (name === 'textarea') {
		node.end = R.end;
		owns(open(MARKUP), node.fragment);
		node.fragment.nodes = sequence((c) => c === 60 && textarea_end() !== -1, 'inside <textarea>').parts;
		const close = textarea_end();
		node.end = R.pos = close === -1 ? R.end : close;
	} else if (name === 'script' || name === 'style') {
		const from = R.pos, close = `</${name}>`, to = until(close), raw = R.src.slice(from, to);
		node.fragment.nodes.push({ type: 'Text', start: from, end: to, raw, data: raw });
		R.pos = to;
		if (!skip(close)) soft('expected_token', R.pos, R.pos, close);
		node.end = R.pos;
	} else if (calls) return enter(node, node.fragment, outer, scope, slotted ? scope : outer);
	else return enter(node, node.fragment, outer);
	R.scope = outer;
}
const METAS = new Map([['svelte:head', 'SvelteHead'], ['svelte:options', 'SvelteOptions'], ['svelte:window', 'SvelteWindow'], ['svelte:document', 'SvelteDocument'], ['svelte:body', 'SvelteBody'], ['svelte:element', 'SvelteElement'], ['svelte:component', 'SvelteComponent'], ['svelte:self', 'SvelteSelf'], ['svelte:fragment', 'SvelteFragment'], ['svelte:boundary', 'SvelteBoundary']]);
const ONCE = new Set(['svelte:head', 'svelte:options', 'svelte:window', 'svelte:document', 'svelte:body']);
const COMPONENTS = new Set(['Component', 'SvelteComponent', 'SvelteSelf']);

/**
 * Past the `</textarea>` here, or -1.
 * @returns {number}
 */
function textarea_end() {
	if (R.src.slice(R.pos, R.pos + 10).toLowerCase() !== '</textarea') return -1;
	const c = R.src.charCodeAt(R.pos + 10), close = c === 62 ? R.pos + 10 : is_space(c) ? until('>') : R.end;
	return close >= R.end ? -1 : close + 1;
}
/** @param {Node} node */
function this_of(node) {
	const component = node.type === 'SvelteComponent', missing = component ? 'svelte_component_missing_this' : 'svelte_element_missing_this';
	const at = node.attributes.findIndex((/** @type {Node} */ a) => a.type === 'Attribute' && a.name === 'this');
	const field = component ? 'expression' : 'tag';
	if (at === -1) { soft(missing, node.start); node[field] = { type: 'Identifier', start: R.pos, end: R.pos, name: '' }; return; }
	const [{ value, start, end }] = node.attributes.splice(at, 1);
	// only the first part of `this="h{n}"` is in the tree, so only its names are in the log
	if (value.length > 1) for (let i = R.refn - 4; i >= 0 && R.refs[i] >= value[1].start; i -= 4) if (R.refs[i] < end) R.refs[i + 1] = R.refs[i + 3] = 0;
	const /** @type {Node} */ chunk = Array.isArray(value) ? value[0] : value, alone = value !== true && (!Array.isArray(value) || (value.length === 1 && chunk.type === 'ExpressionTag'));
	if (!alone) {
		if (component) soft('svelte_component_invalid_this', start);
		else if (value === true) soft(missing, start, end);
		else warn?.('svelte_element_invalid_this', start, end, '');
	}
	node[field] = value === true || chunk === undefined ? { type: 'Identifier', start: end, end, name: '' } : chunk.type === 'Text' ? { type: 'Literal', start: chunk.start, end: chunk.end, value: chunk.data, raw: `'${chunk.raw}'` } : chunk.expression;
}

/** @param {number} start */
function end_element(start) {
	const name = tag_name(false);
	spaces();
	need('>');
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
		leave(start);
	}
	leave(R.pos);
	if (auto_closed !== null && stack.length < auto_closed.depth) auto_closed = null;
}

/** @type {(start: number, end: number, name: string, name_loc: unknown, value: unknown) => Node} */
const Attribute = (start, end, name, name_loc, value) => ({ type: 'Attribute', start, end, name, name_loc, value });
/** @type {(start: number, end: number, expression: Node) => Node} */
const Tag = (start, end, expression) => ({ type: 'ExpressionTag', start, end, expression });
/** @type {(start: number, end: number) => Node} */
const Text = (start, end) => { const raw = R.src.slice(start, end); return { type: 'Text', start, end, raw, data: decode(raw, true) }; };

/**
 * @param {number} scope
 * @returns {Node | null}
 */
function attribute(scope) {
	while (here('//') || here('/*')) {
		const start = R.pos, line = R.src[start + 1] === '/', to = (R.pos += 2, until(line ? '\n' : '*/'));
		const value = R.src.slice(start + 2, to);
		R.pos = to;
		if (!line) skip('*/');
		R.comments.push({ type: line ? 'Line' : 'Block', start, end: R.pos, value, loc: name_loc(start, R.pos) });
		spaces();
	}
	const start = R.pos;
	if (skip('{')) {
		spaces();
		if (skip('@attach')) {
			require_space();
			const node = guarded(start, whole_expression);
			closed(start);
			return { type: 'AttachTag', start, end: R.pos, expression: node };
		}
		if (skip('...')) {
			const node = guarded(start, whole_expression);
			closed(start);
			return { type: 'SpreadAttribute', start, end: R.pos, expression: node };
		}
		const name = name_here();
		if (name === null) {
			const c = R.src[R.pos];
			if (R.recover && (c === '#' || c === '/' || c === '@' || c === ':')) return note('attribute_empty_shorthand', start), null;
			soft('attribute_empty_shorthand', start);
			if (c !== '}') throw FAULT;
		}
		if (name !== null) refer(name.start, name.name);
		const id = name === null ? { type: 'Identifier', name: '', start: R.pos, end: R.pos, loc: name_loc(R.pos, R.pos) } : named(name);
		spaces();
		need('}');
		return Attribute(start, R.pos, id.name, id.loc, Tag(id.start, id.end, id));
	}
	if (R.recover && here('<')) return null;
	const name = tag_name(true);
	if (name === '') return null;
	const to = R.pos;
	const colon = name.indexOf(':'), type = colon === -1 ? undefined : DIRECTIVES.get(name.slice(0, colon)), outer = R.scope;
	if (type === 'UseDirective' || type === 'AnimateDirective' || type === 'TransitionDirective') names_action(start + colon + 1, to);
	if (type === 'LetDirective') R.scope = scope;
	spaces();
	let /** @type {any} */ value = true, end = to;
	if (skip('=')) {
		spaces();
		if (here('/>')) { R.pos++; value = [{ type: 'Text', start: R.pos - 1, end: R.pos, raw: '/', data: '/' }]; }
		else value = attribute_value();
		end = R.pos;
	} else if (here('"') || here("'")) fault('expected_token', R.pos, R.pos, '=');
	if (type === undefined) return Attribute(start, end, name, name_loc(start, to), value);
	const node = directive(type, start, end, to, name, colon, value);
	R.scope = outer;
	return node;
}
const DIRECTIVES = new Map([['use', 'UseDirective'], ['animate', 'AnimateDirective'], ['bind', 'BindDirective'], ['class', 'ClassDirective'], ['style', 'StyleDirective'], ['on', 'OnDirective'], ['let', 'LetDirective'], ['in', 'TransitionDirective'], ['out', 'TransitionDirective'], ['transition', 'TransitionDirective']]);

/**
 * @param {number} start
 * @param {number} end
 */
function names_action(start, end) {
	const length = R.src.slice(start, end).search(/\?\.|\.|\||$/);
	if (length > 0) refer(start, number_at(start, start + length));
}
/**
 * @param {string} type
 * @param {number} start
 * @param {number} end
 * @param {number} to
 * @param {string} full
 * @param {number} colon
 * @param {any} value
 * @returns {Node}
 */
function directive(type, start, end, to, full, colon, value) {
	const [name, ...modifiers] = full.slice(colon + 1).split('|'), from = start + colon + 1, until = from + name.length;
	if (name === '') soft('directive_missing_name', start, from, full);
	const shorthand = value === true && name !== '';
	if (shorthand && (type === 'ClassDirective' || type === 'StyleDirective') && (word_end(from) !== until || (RESERVED.has(name) && name !== 'eval' && name !== 'arguments'))) soft('directive_invalid_shorthand', from, until);
	const base = { type, start, end, name, name_loc: name_loc(start, to) };
	if (type === 'StyleDirective') {
		if (shorthand) refer(from, number_at(from, until));
		return { ...base, modifiers, value };
	}
	/** @type {Node | undefined} */
	const chunk = value === true ? undefined : Array.isArray(value) ? value[0] : value;
	/** @type {Node | null} */
	let expression = null;
	if (chunk !== undefined) {
		if (value.length > 1 || chunk.type === 'Text') soft('directive_invalid_value', chunk.start);
		if (chunk.type !== 'Text') expression = chunk.expression;
	}
	if (type === 'LetDirective') {
		if (expression !== null) each_name(expression, (at) => becomes(at, DECLARES | BLOCKS));
		else if (shorthand) declare(start, number_at(from, until), BLOCKS);
	}
	if (expression === null && (type === 'BindDirective' || type === 'ClassDirective')) {
		expression = { type: 'Identifier', start: from, end, name };
		if (shorthand) { refer(from, number_at(from, until)); stands(expression); }
	}
	if (type === 'BindDirective' && (shorthand || chunk?.type === 'ExpressionTag')) { const to = bare(/** @type {Node} */ (expression)); if (to.type === 'Identifier' && to.name !== '') becomes(to.start, READ | WRITE); else changes(to); }
	/** @type {Node} */
	const node = { ...base, expression, modifiers };
	if (type === 'BindDirective' || type === 'LetDirective') gives(start, end, node);
	if (type === 'TransitionDirective') { node.intro = full[0] !== 'o'; node.outro = full[0] !== 'i'; }
	return node;
}
/**
 * @param {Node} node
 * @param {(at: number) => void} take
 */
function each_name(node, take) {
	if (node.type === 'Identifier') { if (node.name !== '') take(node.start); }
	else if (node.type === 'ObjectExpression') for (const one of node.properties) each_name(one.type === 'Property' ? one.value : one.argument, take);
	else if (node.type === 'ArrayExpression') for (const one of node.elements) if (one !== null) each_name(one, take);
}

/** @returns {Node | Node[]} */
function attribute_value() {
	const quote = skip("'") ? 39 : skip('"') ? 34 : 0, before = R.fault;
	if (quote !== 0 && R.src.charCodeAt(R.pos) === quote) { R.pos++; return [{ type: 'Text', start: R.pos - 1, end: R.pos - 1, raw: '', data: '' }]; }
	const end = R.end;
	if (quote !== 0 && R.recover) {
		const close = R.src.indexOf(String.fromCharCode(quote), R.pos), line = line_end(R.pos);
		// a quote that closes nowhere, or on a line where another opens, ends with its tag
		if (close === -1 || close >= R.end || (close > line && R.src[close - 1] === '=')) { const to = R.src.slice(R.pos, line).search(/\s*\/?>/); if (to !== -1) R.end = R.pos + to; }
	}
	try {
		const { parts, closed } = sequence((c) => (quote !== 0 ? c === quote : is_space(c) || c === 34 || c === 39 || c === 61 || c === 60 || c === 62 || c === 96 || (c === 47 && R.src.charCodeAt(R.pos + 1) === 62)), 'in attribute value');
		if (parts.length === 0 && quote === 0) { soft('expected_attribute_value', R.pos); return parts; }
		if (quote !== 0 && closed) R.pos++;
		return quote !== 0 || parts.length > 1 || parts[0].type === 'Text' ? parts : parts[0];
	} finally {
		R.end = end;
		// in `a={{b: 1} />` it is the brace that is missing, not an operand after `/`
		const found = R.fault;
		if (before === null && found?.code === 'js_parse_error' && R.src.slice(found.start - 1, found.start + 1) === '/>') R.fault = { code: 'expected_token', start: found.start, end: found.start, value: quote === 0 ? '}' : String.fromCharCode(quote) };
	}
}
/**
 * @param {(c: number) => boolean} done
 * @param {string} where
 * @returns {{ parts: Node[]; closed: boolean }}
 */
function sequence(done, where) {
	/** @type {Node[]} */
	const parts = [];
	let from = R.pos;
	while (R.pos < R.end) {
		const c = R.src.charCodeAt(R.pos);
		if (done(c)) { if (R.pos > from) parts.push(Text(from, R.pos)); return { parts, closed: true }; }
		if (c !== 123) { R.pos++; continue; }
		const start = R.pos++;
		if (here('#') || here('@')) fault(here('#') ? 'block_invalid_placement' : 'tag_invalid_placement', start, start, `${/** @type {RegExpExecArray} */ (/^[a-z]*/.exec(R.src.slice(start + 2, start + 40)))[0]} ${where}`);
		if (start > from) parts.push(Text(from, start));
		const node = guarded(start, whole_expression);
		closed(start);
		parts.push(Tag(start, R.pos, node));
		from = R.pos;
	}
	soft('unexpected_eof', R.end);
	return { parts, closed: false };
}

/** @returns {Node | null} */
function static_attribute() {
	const start = R.pos, name = tag_name(true), to = R.pos;
	if (name === '') return null;
	/** @type {unknown} */
	let value = true;
	if (skip('=')) {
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
	if (here('"') || here("'")) fault('expected_token', R.pos, R.pos, '=');
	return Attribute(start, R.pos, name, name_loc(start, to), value);
}

/** @returns {Node[]} */
function static_attributes() {
	const from = R.pos;
	try { return all_static(); } catch (error) {
		if (error !== FAULT || !R.recover) throw error;
		// what stands on the line is what there is of the tag
		const ended = R.src.slice(R.src.lastIndexOf('<', from - 1), from).includes('\n');
		const line = ended ? '' : /** @type {RegExpExecArray} */ (/^[^>\n]*/.exec(R.src.slice(from, R.end)))[0], found = line.matchAll(/([\w-]+)(?:=(["']?)([\w-]*)\2)?/g);
		R.pos = Math.min(R.end, from + line.length + (R.src[from + line.length] === '>' ? 1 : 0));
		if (/\bts\b/.test(line)) R.ts_on = true;
		return [...found].map(({ 0: { length }, 1: name, 2: quote, 3: text, index }) => {
			const start = from + index, to = start + name.length, at = to + 1 + quote?.length;
			return Attribute(start, start + length, name, name_loc(start, to), text === undefined ? true : [Text(at, at + text.length)]);
		});
	}
}
/** @returns {Node[]} */
function all_static() {
	const /** @type {Node[]} */ attributes = [], /** @type {Set<string>} */ seen = new Set();
	for (let found; (found = static_attribute()) !== null; spaces()) {
		if (seen.has(found.name)) fault('attribute_duplicate', found.start, found.end);
		if (found.name !== 'this') seen.add(found.name);
		attributes.push(found);
	}
	need('>');
	return attributes;
}
/**
 * The HTML comments right before a tag, which speak for all of it, the nearest first.
 * @param {Node} root
 * @param {number} start
 * @returns {Node[]}
 */
function comments_before(root, start) {
	const /** @type {Node[]} */ before = root.fragment.nodes, /** @type {Node[]} */ found = [];
	for (let i = before.length - 1, edge = start; i >= 0 && before[i].end === edge; i--) {
		edge = before[i].start;
		if (before[i].type === 'Comment') found.push(before[i]);
		else if (before[i].type !== 'Text' || before[i].data.trim()) break;
	}
	return found;
}
/**
 * @param {Node} root
 * @param {number} start
 */
function sheet(root, start) {
	const attributes = static_attributes(), node = style(start, attributes);
	node.content.comment = comments_before(root, start)[0] ?? null;
	if (root.css) soft('style_duplicate', start);
	else root.css = node;
}
/**
 * @param {Node} root
 * @param {number} start
 */
function script(root, start) {
	const attributes = static_attributes();
	const from = R.pos;
	let to = from;
	for (; ; to += 8) {
		to = R.src.indexOf('</script', to);
		if (to === -1 || to >= R.end) { soft('element_unclosed', R.end, R.end, 'script'); to = markup_after(from, start); break; }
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

	const end = R.end, scope = R.scope, /** @type {Node[]} */ body = [], comments = R.comments.length;
	/** @type {Node} */
	const content = { type: 'Program', start: from, end: to, loc: null, body, sourceType: 'module' };
	R.scope = where === 'module' ? 0 : 1;
	owns(R.scope, content);
	R.end = to;
	try { R.te = R.pos; program(TOP, body, start); } catch (error) {
		if (error !== FAULT || !R.recover) throw error;
		R.cover = R.stop = -1;
	}
	R.scope = scope;
	content.end = to = R.end;
	R.end = end;
	attach(content, comments);
	R.pos = to + /** @type {RegExpExecArray} */ (/^(<\/s(c(r(i(pt?)?)?)?)?\s*(>|(?=\n)|$))?/.exec(R.src.slice(to, end)))[0].length;
	content.loc = loc(start, R.pos);

	const leading = comments_before(root, start).reverse();
	if (R.tools && leading.length) content.leadingComments = leading.map(({ data, start, end }) => ({ type: 'Line', value: data, start, end }));
	const key = where === 'module' ? 'module' : 'instance';
	if (root[key]) fault('script_duplicate', start);
	root[key] = { type: 'Script', start, end: R.pos, context: where, content, attributes };
}

/**
 * Whether the first script that names a language names TypeScript. Types change how markup above it reads.
 * @param {string} src
 * @returns {boolean}
 */
export function speaks_typescript(src) {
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

/**
 * Only tools find comments on nodes: a comment has a place, so the compiler can look it up in the sorted list.
 * @param {Node} root
 * @param {number} from
 */
function attach(root, from) {
	if (!R.tools || R.comments.length === from) return;
	const queue = R.comments.slice(from).map(({ type, value, start, end }) => ({ type, value, start, end }));
	/** @type {(list: (Node | null)[] | undefined, node: Node) => boolean} */
	const last = (list, node) => list !== undefined && list[list.length - 1] === node;
	let i = 0, edge = -1, edge_start = 0;
	/** @type {(start: number, end: number) => boolean} */
	const only_trailing = (start, end) => {
		if (end !== edge) {
			edge = edge_start = end;
			while (edge_start > 0) { const c = R.src.charCodeAt(edge_start - 1); if (c !== 44 && c !== 41 && c !== 32 && c !== 9) break; edge_start--; }
		}
		return start >= edge_start;
	};
	/** @type {(node: Node, parent: Node | null) => void} */
	const visit = (node, parent) => {
		while (i < queue.length && queue[i].start < node.start) (node.leadingComments ??= []).push(queue[i++]);
		if (i >= queue.length) return;
		for (const field of CHILDREN[node.type] ?? []) {
			const child = node[field];
			if (Array.isArray(child)) { for (const one of child) if (one) visit(one, node); }
			else if (child && typeof child === 'object') visit(child, node);
		}
		if (i >= queue.length || (parent !== null && node.end === parent.end)) return;
		const type = parent?.type;
		if (((type === 'BlockStatement' || type === 'Program') && last(/** @type {Node} */ (parent).body, node)) || (type === 'ArrayExpression' && last(/** @type {Node} */ (parent).elements, node)) || (type === 'ObjectExpression' && last(/** @type {Node} */ (parent).properties, node))) {
			while (i < queue.length && queue[i].start < /** @type {Node} */ (parent).end) (node.trailingComments ??= []).push(queue[i++]);
		} else if (node.end <= queue[i].start && only_trailing(node.end, queue[i].start)) node.trailingComments = [queue[i++]];
	};
	visit(root, null);
	if (i < queue.length && (queue[i].start >= root.end || root.type === 'Program')) (root.trailingComments ??= []).push(...queue.slice(i));
}
