import type { Node } from './tree.ts';
import {
	after, AND, ARROW, AS, ASSERTS, ASYNC, attempt, AWAIT, BANG, COLON, COMMA, CONST, DEC, DELETE, DOT, ELLIPSIS, ELSE, EOF, EQ, EXP, EXPORT, EXTENDS, FALSE, fault, FROM, follows, FUNCTION, GT, type Held, hold, IF, IMPORT, IN, INC, INFER, INTERFACE, KEYOF,
	LAND, LAST_SOFT, LAST_WORD, LBRACE, LBRACK, LET, loc, LOR, LPAREN, LT, MINUS, NAME, names, NEW, next, NULL, NULLISH, NULLISH_EQ, NUMBER, OR, outside, PLUS, PREC, put_back, QDOT, QUESTION, R, RBRACE, RBRACK, read_chunk, READONLY, RETURN, RPAREN, SATISFIES, SEMI, starts_word, STRING, TEMPLATE,
	TEXT, THIS, TILDE, TRUE, TYPE, TYPEOF, unexpected, UNIQUE, VAR, VOID, widen
} from './reader.ts';
import { becomes, BLOCK, close, CONSTS, declare, DECLARES, FUNCTION_SCOPE, FUNCTIONS, GROUP, IMPORTS, LETS, open, PARAMS, READ, refer, VARS, waits, WRITE } from './scopes.ts';

const AWAITS = 1, IN_FUNCTION = 2, EACH = 4, MIDDLE = 8;
export const TOP = AWAITS, EACH_HEAD = AWAITS | EACH;
const KEPT = AWAITS | IN_FUNCTION;

export const HAS_AWAIT = 1, HAS_CALL = 2, HAS_MEMBER = 4, HAS_ASSIGNMENT = 8;

const NONE: Node = { type: '', start: 0, end: 0 };
const built = (type: string, start: number): Node => ({ type, start, end: R.last, loc: loc(start, R.last) });

const is_name = (kind: number) => kind === NAME || (kind > 0 && kind <= LAST_SOFT);
const is_word = (kind: number) => kind === NAME || (kind > 0 && kind <= LAST_WORD);
function eat(kind: number): boolean { if (R.tk !== kind) return false; next(); return true; }
function expect(kind: number) { if (R.tk === kind) next(); else unexpected(); }
function semicolon() { if (!eat(SEMI) && R.tk !== RBRACE && R.tk !== EOF && !R.nl) unexpected(); }

export const Identifier = (start: number, end: number, name: string): Node => ({ type: 'Identifier', start, end, loc: loc(start, end), name });
const Literal = (start: number, end: number, value: unknown): Node => ({ type: 'Literal', start, end, loc: loc(start, end), value, raw: R.src.slice(start, end) });
const Binary = (type: string, start: number, left: Node, operator: string, right: Node): Node => ({ type, start, end: R.last, loc: loc(start, R.last), left, operator, right });
const Property = (start: number, method: boolean, shorthand: boolean, computed: boolean, key: Node, value: Node): Node => ({ type: 'Property', start, end: R.last, loc: loc(start, R.last), method, shorthand, computed, key, value, kind: 'init' });
const Default = (start: number, left: Node, right: Node): Node => ({ type: 'AssignmentPattern', start, end: R.last, loc: loc(start, R.last), left, right });
const Wrapped = (type: string, start: number, argument: Node): Node => ({ type, start, end: R.last, loc: loc(start, R.last), argument });
const Func = (type: string, start: number, id: Node | null, is_async: boolean, params: Node[], body: Node, returns: Node | null): Node => {
	const node: Node = { type, start, end: R.last, loc: loc(start, R.last), id, expression: type[0] === 'A' && body.type !== 'BlockStatement', generator: false, async: is_async, params, body };
	if (returns !== null && returns !== NONE) node.returnType = returns;
	return node;
};

function word(): Node {
	if (!is_word(R.tk)) unexpected();
	const node = Identifier(R.ts, R.te, names[R.name]);
	next();
	return node;
}

export function expression(ctx: number): Node {
	const start = R.ts, first = assign(ctx);
	if (R.tk !== COMMA) return first;
	const expressions = [first];
	while (eat(COMMA)) expressions.push(assign(ctx));
	return { type: 'SequenceExpression', start, end: R.last, loc: loc(start, R.last), expressions };
}

export function assign(ctx: number): Node {
	const start = (R.head = R.ts), left = conditional(ctx), op = R.tk;
	if (op < EQ || op > NULLISH_EQ) return left;
	if (is_arrow(left)) return left;
	if (op === EQ) {
		if (R.group === R.last && !/^(Identifier|MemberExpression)$/.test(bare(left).type)) fault('js_parse_error', start, start, 'Parenthesized pattern');
		target(left, WRITE, -1);
	} else if (left.type === 'Identifier') becomes(left.start, READ | WRITE);
	else if (bare(left).type === 'Identifier') becomes(bare(left).start, READ | WRITE);
	else if (bare(left).type !== 'MemberExpression') fault('js_parse_error', start, start, 'Assigning to rvalue');
	R.has |= HAS_ASSIGNMENT;
	next();
	const right = assign(ctx);
	return Binary('AssignmentExpression', start, left, TEXT[op], right);
}

function target(node: Node, flags: number, scope: number): Node {
	if (scope !== -1 && casts.has(node)) fault('js_parse_error', casts.get(node)!, undefined, 'Binding rvalue');
	switch (node.type) {
		case 'TSAsExpression': case 'TSSatisfiesExpression': case 'TSNonNullExpression': if (scope === -1) { target(node.expression, flags, scope); return node; } break;
		case 'Identifier': becomes(node.start, flags, scope); return node;
		case 'MemberExpression': if (scope === -1) return node; break;
		case 'ArrayExpression': case 'ObjectExpression': {
			if (R.cover >= node.start) R.cover = -1;
			const array = node.type === 'ArrayExpression', items: (Node | null)[] = array ? node.elements : node.properties;
			node.type = array ? 'ArrayPattern' : 'ObjectPattern';
			for (let i = 0; i < items.length; i++) {
				const item = items[i];
				if (item === null) continue;
				if (item.type === 'SpreadElement' && i !== items.length - 1) fault('js_parse_error', item.end, item.end, 'Comma is not permitted after the rest element');
				if (item.type === 'SpreadElement' && commas.has(item)) fault('js_parse_error', commas.get(item)!, undefined, 'Comma is not permitted after the rest element');
				items[i] = target(item, flags, scope);
			}
			return node;
		}
		case 'ArrayPattern': case 'ObjectPattern':
			if (scope !== -1) for (const item of node.elements ?? node.properties) if (item !== null) target(item, flags, scope);
			return node;
		case 'Property': if (node.method) break; node.value = target(node.value, flags, scope); return node;
		case 'SpreadElement': node.type = 'RestElement'; node.argument = target(node.argument, flags, scope); return node;
		case 'RestElement': node.argument = target(node.argument, flags, scope); return node;
		case 'AssignmentPattern': target(node.left, flags, scope); return node;
		case 'AssignmentExpression':
			if (node.operator !== '=') break;
			return { type: 'AssignmentPattern', start: node.start, end: node.end, loc: node.loc, left: target(node.left, flags, scope), right: node.right };
	}
	return fault('js_parse_error', node.start, node.start, scope === -1 ? 'Assigning to rvalue' : 'Binding rvalue');
}

/** `(a?: T)` and `(a?)`: a mark after a parameter, not a question. */
function marks() { const c = after(); return c === 58 || c === 41 || c === 44; }

/** An arrow with no parentheses around it is all there is: no operator, call or question takes it. */
const is_arrow = (node: Node) => node.type === 'ArrowFunctionExpression' && R.group !== R.last;

function conditional(ctx: number): Node {
	const start = R.ts, test = binary(ctx, 0);
	if (R.tk !== QUESTION || is_arrow(test) || (R.ts_on && marks())) return test;
	next();
	const consequent = assign((ctx & KEPT) | MIDDLE);
	let alternate: Node;
	if (ahead !== null && ahead.colon === R.ts) {
		alternate = ahead.node;
		token_of(ahead.end);
		ahead = null;
	} else {
		expect(COLON);
		alternate = assign(ctx);
	}
	return { type: 'ConditionalExpression', start, end: R.last, loc: loc(start, R.last), test, consequent, alternate };
}

function binary(ctx: number, above: number): Node {
	const start = R.ts;
	let left = unary(ctx);
	if (is_arrow(left)) return left;
	for (;;) {
		if (R.tk === GT) widen();
		const op = R.tk, tight = PREC[op];
		if (tight <= above) return left;
		if (op === AS || op === SATISFIES) {
			if (!R.ts_on || R.nl) return left;
			const cast = cast_at(ctx, start, left);
			if (cast === null) return left;
			left = cast;
			continue;
		}
		next();
		const right = binary(ctx, op === EXP ? tight - 1 : tight);
		left = Binary(op === LAND || op === LOR || op === NULLISH ? 'LogicalExpression' : 'BinaryExpression', start, left, TEXT[op], right);
	}
}

/** Without types a cast is the expression in it. It can be written to, but it cannot be a parameter. */
let casts = new Map<Node, number>();
function cast(node: Node, start: number): Node { casts.set(node, start); return node; }
function bare(node: Node): Node {
	while (node.type === 'TSAsExpression' || node.type === 'TSSatisfiesExpression' || node.type === 'TSNonNullExpression') node = node.expression;
	return node;
}

function cast_at(ctx: number, start: number, expression: Node): Node | null {
	const at = R.ts, kind = R.tk, each = (ctx & EACH) !== 0 && kind === AS;
	if (at === R.stop) return null;
	const read = () => { next(); return type(); };
	const typeAnnotation = each ? attempt(read) : read();
	if (typeAnnotation === null) return null;
	forget_comments(at);
	if (each) { R.cast = at; R.cast_end = R.last; }
	if (!R.tools) return cast(expression, start);
	return { type: kind === AS ? 'TSAsExpression' : 'TSSatisfiesExpression', start, end: R.last, loc: loc(start, R.last), expression, typeAnnotation };
}

function unary(ctx: number): Node {
	const start = R.ts, op = R.tk;
	if (op === BANG || op === MINUS || op === PLUS || op === TILDE || op === TYPEOF || op === VOID || op === DELETE) {
		next();
		const argument = unary(ctx);
		if (R.tk === EXP) unexpected();
		return { type: 'UnaryExpression', start, end: R.last, loc: loc(start, R.last), operator: TEXT[op], prefix: true, argument };
	}
	if (op === INC || op === DEC) {
		next();
		return update(start, TEXT[op], true, unary(ctx));
	}
	if (op === AWAIT && ctx & AWAITS) {
		waits(start);
		R.has |= HAS_AWAIT;
		next();
		return Wrapped('AwaitExpression', start, unary(ctx));
	}
	const node = postfix(ctx, primary(ctx), start, true);
	if ((R.tk === INC || R.tk === DEC) && !R.nl) {
		const operator = TEXT[R.tk];
		next();
		return update(start, operator, false, node);
	}
	return node;
}
function update(start: number, operator: string, prefix: boolean, argument: Node): Node {
	const to = bare(argument);
	if (to.type === 'Identifier') becomes(to.start, READ | WRITE);
	else if (to.type !== 'MemberExpression') fault('js_parse_error', prefix ? to.start : start, undefined, 'Assigning to rvalue');
	R.has |= HAS_ASSIGNMENT;
	return { type: 'UpdateExpression', start, end: R.last, loc: loc(start, R.last), operator, prefix, argument };
}

function postfix(ctx: number, node: Node, start: number, calls: boolean): Node {
	if (is_arrow(node)) return node;
	let chained = false;
	for (;;) {
		const op = R.tk;
		let optional = false;
		if (op === DOT || op === QDOT) {
			if (op === QDOT) { if (!calls) unexpected(); optional = chained = true; }
			next();
			if (op === DOT || is_word(R.tk)) {
				node = Member(start, node, word(), false, optional);
				continue;
			}
			if (R.tk !== LPAREN && R.tk !== LBRACK && (R.tk !== LT || !R.ts_on)) unexpected();
		}
		if (R.tk === LBRACK) {
			next();
			const property = expression(ctx & KEPT);
			expect(RBRACK);
			node = Member(start, node, property, true, optional);
		} else if (R.tk === LPAREN && calls) node = Call(start, node, list(ctx, RPAREN), optional, null);
		else if (R.tk === LT && R.ts_on) {
			const types = type_arguments_here();
			if (types === null) { if (optional) unexpected(); break; }
			if (R.tk !== LPAREN || !calls) outside('f<T>');
			node = Call(start, node, list(ctx, RPAREN), optional, types);
		} else if (R.tk === TEMPLATE) {
			if (chained) unexpected();
			const quasi = template(ctx);
			node = { type: 'TaggedTemplateExpression', start, end: R.last, loc: loc(start, R.last), tag: node, quasi };
		} else if (R.tk === BANG && R.ts_on && !R.nl) {
			next();
			if (!R.tools) cast(node, start);
			else node = { type: 'TSNonNullExpression', start, end: R.last, loc: loc(start, R.last), expression: node };
		} else break;
	}
	return chained ? { type: 'ChainExpression', start, end: R.last, loc: loc(start, R.last), expression: node } : node;
}
function Member(start: number, object: Node, property: Node, computed: boolean, optional: boolean): Node {
	R.has |= HAS_MEMBER;
	return { type: 'MemberExpression', start, end: R.last, loc: loc(start, R.last), object, property, computed, optional };
}
function Call(start: number, callee: Node, args: Node[], optional: boolean, types: Node | null): Node {
	R.has |= HAS_CALL;
	const node: Node = { type: 'CallExpression', start, end: R.last, loc: loc(start, R.last), callee, arguments: args, optional };
	if (types !== null && types !== NONE) { node.typeArguments = types; node.optional = undefined; }
	return node;
}

/** Commas after a spread, which are fine until it turns out to be a pattern's rest. */
let commas = new Map<Node, number>();
function comma_after(item: Node) {
	if (item.type === 'SpreadElement') commas.set(item, R.ts);
	expect(COMMA);
}
function list(ctx: number, closing: number): any[] {
	const items: (Node | null)[] = [];
	next();
	while (R.tk !== closing) {
		if (R.tk === COMMA && closing === RBRACK) { next(); items.push(null); continue; }
		const item = R.tk === ELLIPSIS ? spread(ctx) : assign(ctx & KEPT);
		items.push(item);
		if (R.tk !== closing) comma_after(item);
	}
	next();
	return items;
}
function spread(ctx: number): Node {
	const start = R.ts;
	next();
	return Wrapped('SpreadElement', start, assign(ctx & KEPT));
}

function primary(ctx: number): Node {
	const start = R.ts, end = R.te, kind = R.tk, head = R.head === start;
	if (is_name(kind)) {
		const name = R.name;
		if (kind === ASYNC) {
			next();
			if (R.tk === FUNCTION && !R.nl) return func('FunctionExpression', start, true);
			if (head && is_name(R.tk) && !R.nl && after() === 61) return arrow_of_one(ctx, start, true);
			if (R.tk === LPAREN && !R.nl) return parenthesized(ctx, start, name);
		} else next();
		if (head && R.tk === ARROW && !R.nl) return arrow_from(ctx, start, name, end);
		refer(start, name);
		return Identifier(start, end, names[name]);
	}
	switch (kind) {
		case NUMBER: next(); return Literal(start, end, Number(R.src.slice(start, end)));
		case STRING: { const value = R.value; next(); return Literal(start, end, value); }
		case TRUE: case FALSE: next(); return Literal(start, end, kind === TRUE);
		case NULL: next(); return Literal(start, end, null);
		case THIS: next(); return { type: 'ThisExpression', start, end, loc: loc(start, end) };
		case TEMPLATE: return template(ctx);
		case LPAREN: return parenthesized(ctx, start, 0);
		case LBRACK: {
			const elements = list(ctx, RBRACK);
			return { type: 'ArrayExpression', start, end: R.last, loc: loc(start, R.last), elements };
		}
		case LBRACE: return object(ctx);
		case FUNCTION: return func('FunctionExpression', start, false);
		case NEW: return construct(ctx);
	}
	if (is_word(kind) && ![IN, EXTENDS, CONST, IF, ELSE, RETURN, VAR, EXPORT].includes(kind)) outside(TEXT[kind]);
	if (TEXT[kind] === '/' || TEXT[kind] === '/=' || kind === LT) outside(TEXT[kind]);
	return unexpected();
}

function construct(ctx: number): Node {
	const start = R.ts;
	next();
	if (R.tk === DOT) outside('new.target');
	const from = R.ts;
	let callee = R.tk === ASYNC ? (refer(from, R.name), word()) : primary(ctx);
	let types: Node | null = null;
	for (;;) {
		if (R.tk === LT && R.ts_on && (types = type_arguments_here()) !== null) break;
		if (R.tk !== DOT && R.tk !== LBRACK) break;
		const dot = R.tk === DOT;
		next();
		const property = dot ? word() : expression(ctx & KEPT);
		if (!dot) expect(RBRACK);
		callee = Member(from, callee, property, !dot, false);
	}
	if (R.tk === QDOT) unexpected();
	const args = R.tk === LPAREN ? list(ctx, RPAREN) : [];
	const node: Node = { type: 'NewExpression', start, end: R.last, loc: loc(start, R.last), callee, arguments: args };
	if (types !== null && types !== NONE) node.typeArguments = types;
	R.has |= HAS_CALL;
	return node;
}

function template(ctx: number): Node {
	const start = R.ts, quasis: Node[] = [], expressions: Node[] = [];
	for (;;) {
		const from = R.pos, value = read_chunk(), to = R.pos, tail = R.src.charCodeAt(to) === 96;
		quasis.push({ type: 'TemplateElement', start: from, end: to, loc: loc(from, to), value, tail });
		R.te = R.pos = to + (tail ? 1 : 2);
		next();
		if (tail) return { type: 'TemplateLiteral', start, end: R.last, loc: loc(start, R.last), expressions, quasis };
		expressions.push(expression(ctx & KEPT));
		if (R.tk !== RBRACE) unexpected();
	}
}

function key(ctx: number): { node: Node; computed: boolean; name: number } {
	if (R.tk === LBRACK) {
		next();
		const node = assign(ctx & KEPT);
		expect(RBRACK);
		return { node, computed: true, name: 0 };
	}
	if (R.tk === STRING || R.tk === NUMBER) return { node: primary(ctx), computed: false, name: 0 };
	const name = is_name(R.tk) ? R.name : 0;
	return { node: word(), computed: false, name };
}

function object(ctx: number): Node {
	const start = R.ts, properties: Node[] = [];
	next();
	while (R.tk !== RBRACE) {
		const item = R.tk === ELLIPSIS ? spread(ctx) : property(ctx);
		properties.push(item);
		if (R.tk !== RBRACE) comma_after(item);
	}
	next();
	return { type: 'ObjectExpression', start, end: R.last, loc: loc(start, R.last), properties };
}
function property(ctx: number): Node {
	const start = R.ts;
	if (is_word(R.tk) && /^(get|set|async)$/.test(names[R.name])) { const c = after(); if (c !== 58 && c !== 44 && c !== 125 && c !== 40 && c !== 61) outside(names[R.name]); }
	if (TEXT[R.tk] === '*') outside('*');
	const { node, computed, name } = key(ctx);
	if (R.tk === LPAREN || R.tk === LT) return Property(start, true, false, computed, node, func_rest('FunctionExpression', R.ts, null, false));
	if (eat(COLON)) return Property(start, false, false, computed, node, assign(ctx & KEPT));
	if (name === 0) unexpected();
	refer(start, name);
	let value = Identifier(start, node.end, node.name);
	if (R.tk === EQ) {
		if (R.cover === -1) R.cover = R.ts;
		next();
		value = Default(start, value, assign(ctx & KEPT));
	}
	return Property(start, false, true, false, node, value);
}

function parenthesized(ctx: number, start: number, called: number): Node {
	const callee = R.refn, head = R.head === start;
	if (called !== 0) refer(start, called);
	const scope = open(GROUP), items: Node[] = [];
	let must = -1, comma = -1;
	next();
	while (R.tk !== RPAREN) {
		if (R.tk === ELLIPSIS) {
			if (called !== 0) items.push(spread(ctx));
			else { if (must === -1) must = R.ts; items.push(rest(PARAMS)); }
		} else {
			let item = assign(ctx & KEPT);
			if (R.ts_on && (R.tk === COLON || R.tk === QUESTION)) {
				if (must === -1) must = R.ts;
				item = annotated(target(item, PARAM, scope));
				if (eat(EQ)) item = Default(item.start, item, assign(ctx & KEPT));
			}
			items.push(item);
		}
		comma = R.tk === COMMA ? R.ts : -1;
		if (comma !== -1 && items[items.length - 1].type === 'RestElement') fault('js_parse_error', comma, comma, 'Comma is not permitted after the rest element');
		if (R.tk !== RPAREN) expect(COMMA);
	}
	const to = R.te, from = R.ts;
	next();
	const forgo = () => { if (called !== 0) R.refs[callee + 1] = R.refs[callee + 3] = 0; };
	if (head && R.tk === ARROW && !R.nl) { forgo(); return arrow(ctx, start, scope, items, called !== 0, null); }
	if (head && R.tk === COLON && R.ts_on) {
		const node = returning(ctx, start, scope, items, called !== 0, must !== -1);
		if (node !== null) { forgo(); return node; }
	}
	close(scope);
	if (must !== -1) unexpected(must);
	if (called !== 0) return Call(start, Identifier(start, start + 5, 'async'), items, false, null);
	if (items.length === 0) unexpected(from);
	if (comma !== -1) unexpected(comma);
	R.group = to;
	if (items.length === 1) return items[0];
	const first = items[0].start, last = items[items.length - 1].end;
	return { type: 'SequenceExpression', start: first, end: last, loc: loc(first, last), expressions: items };
}
const PARAM = DECLARES | PARAMS;

let ahead: { colon: number; node: Node; end: Held } | null = null;
function token_of(h: Held) { R.pos = h.pos; R.tk = h.tk; R.ts = h.ts; R.te = h.te; R.nl = h.nl; R.last = h.last; R.name = h.name; R.value = h.value; }

/**
 * `(b): c => d`, where the colon can begin a return type. In the middle of `a ? (b) : c => d` it can be the
 * question's own, and only what follows the body tells: another colon, or none. The body is the same text either
 * way, so it is read once, in a scope of its own, and kept whichever it was. Null when the parenthesis is a group.
 */
function returning(ctx: number, start: number, scope: number, items: Node[], is_async: boolean, must: boolean): Node | null {
	if (tried.has(R.ts)) return null;
	const colon = hold(), outer = R.scopes[scope * 2];
	const returns = attempt(() => { const t = annotation(); if (R.tk !== ARROW || R.nl) unexpected(); return t; });
	if (returns === null) return null;
	if ((ctx & MIDDLE) === 0 || must) return arrow(ctx, start, scope, items, is_async, returns);
	const sign = R.ts, typed = hold();
	put_back(colon);
	const other = attempt(() => {
		next();
		R.scope = outer;
		const from = R.ts, mine = open(FUNCTION_SCOPE);
		let params: Node[];
		if (is_name(R.tk)) { declare(from, R.name, PARAMS); params = [word()]; }
		else params = parameters();
		if (R.ts !== sign) unexpected();
		return { from, mine, params };
	});
	if (other === null) {
		token_of(typed);
		R.scopes[scope * 2 + 1] = FUNCTION_SCOPE;
		const body = attempt(() => { const node = arrow_body(ctx, is_async); if (R.tk !== COLON) unexpected(); return node; });
		if (body === null) {
			R.scopes[scope * 2 + 1] = GROUP;
			put_back(colon);
			tried.add(colon.ts);
			return null;
		}
		return finish_arrow(start, scope, items, is_async, body, returns);
	}
	const logged = R.refn, body = arrow_body(ctx, is_async);
	if (R.tk === COLON) {
		// what was read as parameters was a type
		for (let i = colon.refn; i < logged; i += 4) R.refs[i + 1] = R.refs[i + 3] = 0;
		R.scopes[scope * 2 + 1] = FUNCTION_SCOPE;
		R.scopes[other.mine * 2] = scope;
		R.scopes[other.mine * 2 + 1] = GROUP;
		return finish_arrow(start, scope, items, is_async, body, returns);
	}
	ahead = { colon: colon.ts, node: Func('ArrowFunctionExpression', other.from, null, false, other.params, body, null), end: hold() };
	token_of(colon);
	R.scope = scope;
	return null;
}
function finish_arrow(start: number, scope: number, items: Node[], is_async: boolean, body: Node, returns: Node | null): Node {
	for (let i = 0; i < items.length; i++) items[i] = target(items[i], PARAM, scope);
	close(scope);
	return Func('ArrowFunctionExpression', start, null, is_async, items, body, returns);
}

function arrow(ctx: number, start: number, scope: number, items: Node[], is_async: boolean, returns: Node | null): Node {
	R.scopes[scope * 2 + 1] = FUNCTION_SCOPE;
	for (let i = 0; i < items.length; i++) items[i] = target(items[i], PARAM, scope);
	const body = arrow_body(ctx, is_async);
	close(scope);
	return Func('ArrowFunctionExpression', start, null, is_async, items, body, returns);
}
function arrow_from(ctx: number, start: number, name: number, end: number): Node {
	const scope = open(FUNCTION_SCOPE);
	declare(start, name, PARAMS);
	const param = Identifier(start, end, names[name]), body = arrow_body(ctx, false);
	close(scope);
	return Func('ArrowFunctionExpression', start, null, false, [param], body, null);
}
function arrow_of_one(ctx: number, start: number, is_async: boolean): Node {
	const scope = open(FUNCTION_SCOPE);
	declare(R.ts, R.name, PARAMS);
	const param = word();
	if (R.nl) unexpected();
	const body = arrow_body(ctx, is_async);
	close(scope);
	return Func('ArrowFunctionExpression', start, null, is_async, [param], body, null);
}
function arrow_body(ctx: number, is_async: boolean): Node {
	expect(ARROW);
	const has = R.has;
	const body = R.tk === LBRACE ? block((is_async ? AWAITS : 0) | IN_FUNCTION, true) : assign((ctx & (IN_FUNCTION | EACH | MIDDLE)) | (is_async ? AWAITS : 0));
	R.has = has;
	return body;
}

function func(type: string, start: number, is_async: boolean): Node {
	next();
	if (TEXT[R.tk] === '*') outside('function*');
	let id: Node | null = null;
	if (is_name(R.tk)) {
		if (type === 'FunctionDeclaration') declare(R.ts, R.name, FUNCTIONS);
		else {
			const own = open(FUNCTION_SCOPE);
			declare(R.ts, R.name, FUNCTIONS);
			id = word();
			const node = func_rest(type, start, id, is_async);
			close(own);
			return node;
		}
		id = word();
	} else if (type === 'FunctionDeclaration') unexpected();
	return func_rest(type, start, id, is_async);
}
function func_rest(type: string, start: number, id: Node | null, is_async: boolean): Node {
	if (R.tk === LT) outside('<T>()');
	const scope = open(FUNCTION_SCOPE), has = R.has;
	const params = parameters(), returns = R.ts_on && R.tk === COLON ? annotation() : null;
	if (R.tk !== LBRACE) unexpected();
	const body = block((is_async ? AWAITS : 0) | IN_FUNCTION, true);
	R.has = has;
	close(scope);
	return Func(type, start, id, is_async, params, body, returns);
}
function parameters(): Node[] {
	const params: Node[] = [];
	expect(LPAREN);
	while (R.tk !== RPAREN) {
		if (R.tk === ELLIPSIS) { params.push(rest(PARAMS)); if (R.tk !== RPAREN) unexpected(); break; }
		if (R.tk === THIS && R.ts_on) outside('this: T');
		params.push(with_default(annotated(binding(PARAMS))));
		if (R.tk !== RPAREN) expect(COMMA);
	}
	next();
	return params;
}

export function binding(kind: number): Node {
	const start = R.ts;
	if (is_name(R.tk)) { declare(start, R.name, kind); return word(); }
	if (R.tk === LBRACK) {
		const elements: (Node | null)[] = [];
		next();
		while (R.tk !== RBRACK) {
			if (eat(COMMA)) { elements.push(null); continue; }
			if (R.tk === ELLIPSIS) { elements.push(rest(kind)); if (R.tk !== RBRACK) unexpected(); break; }
			elements.push(with_default(binding(kind)));
			if (R.tk !== RBRACK) expect(COMMA);
		}
		next();
		return { type: 'ArrayPattern', start, end: R.last, loc: loc(start, R.last), elements };
	}
	if (R.tk !== LBRACE) unexpected();
	const properties: Node[] = [];
	next();
	while (R.tk !== RBRACE) {
		if (R.tk === ELLIPSIS) { properties.push(rest(kind)); if (R.tk !== RBRACE) unexpected(); break; }
		const from = R.ts, { node, computed, name } = key(AWAITS);
		if (eat(COLON)) properties.push(Property(from, false, false, computed, node, with_default(binding(kind))));
		else {
			if (name === 0) unexpected();
			declare(from, name, kind);
			properties.push(Property(from, false, true, false, node, with_default(Identifier(from, node.end, node.name))));
		}
		if (R.tk !== RBRACE) expect(COMMA);
	}
	next();
	return { type: 'ObjectPattern', start, end: R.last, loc: loc(start, R.last), properties };
}
function rest(kind: number): Node {
	const start = R.ts;
	next();
	const node = Wrapped('RestElement', start, binding(kind));
	return annotated(node);
}
const with_default = (left: Node): Node => (eat(EQ) ? Default(left.start, left, assign(AWAITS)) : left);

function annotated(node: Node): Node {
	if (!R.ts_on) return node;
	if (R.tk === QUESTION) {
		next();
		if (R.tools) node.optional = true;
		stretch(node);
	}
	if (R.tk === COLON) {
		const typed = annotation();
		if (R.tools) node.typeAnnotation = typed;
		stretch(node);
	}
	return node;
}
function stretch(node: Node) { node.end = R.last; node.loc = loc(node.start, R.last); }

/** Comments inside a type go with it. */
function forget_comments(from: number) {
	if (R.tools) return;
	const all = R.comments;
	let i = all.length;
	while (i > 0 && all[i - 1].start >= R.last) i--;
	const to = i;
	while (i > 0 && all[i - 1].start >= from) i--;
	if (i < to) all.splice(i, to - i);
}
function annotation(): Node {
	const start = R.ts, before = R.last;
	next();
	const typeAnnotation = returned();
	forget_comments(before);
	return R.tools ? { type: 'TSTypeAnnotation', start, end: R.last, loc: loc(start, R.last), typeAnnotation } : NONE;
}
export function annotation_of_context(): Node | undefined {
	if (!R.ts_on || R.tk !== COLON) return undefined;
	const start = R.last;
	next();
	const typeAnnotation = type();
	forget_comments(start);
	return R.tools ? { type: 'TSTypeAnnotation', start, end: R.last, typeAnnotation } : undefined;
}
function returned(): Node {
	if (R.tk === ASSERTS || ((is_name(R.tk) || R.tk === THIS) && /^is\b/.test(R.src.slice(R.pos, R.pos + 40).trimStart()))) outside('a is T');
	return type();
}

function type(): Node {
	if (R.tk === LPAREN && is_function_type()) return function_type();
	if (R.tk === NEW || R.tk === LT) outside('type ' + TEXT[R.tk]);
	const node = joined('TSUnionType', OR, () => joined('TSIntersectionType', AND, postfix_type));
	if (R.tk === EXTENDS && !R.nl && !heading) outside('T extends');
	return node;
}
function joined(kind: string, sign: number, read: () => Node): Node {
	const start = R.ts, leads = eat(sign), first = read();
	if (R.tk !== sign && !leads) return first;
	const types = [first];
	while (eat(sign)) types.push(read());
	return R.tools ? { ...built(kind, start), types } : NONE;
}
function postfix_type(): Node {
	const start = R.ts;
	if ((R.tk === KEYOF || R.tk === UNIQUE || R.tk === READONLY) && begins_type(after())) {
		const operator = TEXT[R.tk];
		next();
		const typeAnnotation = postfix_type();
		return R.tools ? { ...built('TSTypeOperator', start), operator, typeAnnotation } : NONE;
	}
	if (R.tk === INFER && begins_type(after())) outside('infer');
	let node = primary_type();
	while (R.tk === LBRACK && !R.nl) {
		next();
		if (eat(RBRACK)) { if (R.tools) node = { ...built('TSArrayType', start), elementType: node }; continue; }
		const indexType = type();
		expect(RBRACK);
		if (R.tools) node = { ...built('TSIndexedAccessType', start), objectType: node, indexType };
	}
	return node;
}
const begins_type = (c: number) => starts_word(c) || c === 40 || c === 91 || c === 123 || c === 34 || c === 39;

const KEYWORDS: Record<string, string> = { any: 'TSAnyKeyword', bigint: 'TSBigIntKeyword', boolean: 'TSBooleanKeyword', never: 'TSNeverKeyword', number: 'TSNumberKeyword', object: 'TSObjectKeyword', string: 'TSStringKeyword', symbol: 'TSSymbolKeyword', undefined: 'TSUndefinedKeyword', unknown: 'TSUnknownKeyword', __proto__: null! };
const has_keyword = new Set(Object.keys(KEYWORDS).filter((k) => k !== '__proto__'));

function primary_type(): Node {
	const start = R.ts, kind = R.tk;
	if (is_name(kind) || kind === CONST) {
		const text = names[R.name];
		if (has_keyword.has(text) && after() !== 46) { next(); return R.tools ? built(KEYWORDS[text], start) : NONE; }
		const typeName = entity();
		const args = R.tk === LT && !R.nl ? type_arguments() : null;
		if (!R.tools) return NONE;
		const node: Node = { ...built('TSTypeReference', start), typeName };
		if (args) node.typeArguments = args;
		return node;
	}
	switch (kind) {
		case STRING: case NUMBER: case TRUE: case FALSE: {
			const literal = R.tools ? primary(0) : (next(), NONE);
			return R.tools ? { ...built('TSLiteralType', start), literal } : NONE;
		}
		case NULL: case VOID: next(); return R.tools ? built(kind === NULL ? 'TSNullKeyword' : 'TSVoidKeyword', start) : NONE;
		case THIS: next(); return R.tools ? built('TSThisType', start) : NONE;
		case LPAREN: {
			next();
			const typeAnnotation = inside(type);
			expect(RPAREN);
			return R.tools ? { ...built('TSParenthesizedType', start), typeAnnotation } : NONE;
		}
		case LBRACE: { const list = inside(members); return R.tools ? { ...built('TSTypeLiteral', start), members: list } : NONE; }
		case LBRACK: {
			const elementTypes: Node[] = [];
			next();
			while (R.tk !== RBRACK) {
				if (R.tk === ELLIPSIS || (is_word(R.tk) && (after() === 58 || after() === 63))) outside('[a: T]');
				elementTypes.push(inside(type));
				if (R.tk === QUESTION) outside('[T?]');
				if (R.tk !== RBRACK) expect(COMMA);
			}
			next();
			return R.tools ? { ...built('TSTupleType', start), elementTypes } : NONE;
		}
		case TYPEOF: {
			next();
			if (R.tk === IMPORT) outside('typeof import');
			const exprName = entity();
			if (R.tk === LT && !R.nl) outside('typeof a<T>');
			return R.tools ? { ...built('TSTypeQuery', start), exprName } : NONE;
		}
		case IMPORT: case TEMPLATE: case MINUS: return outside('type ' + TEXT[kind]);
	}
	return unexpected();
}
let heading = false;
function inside<T>(read: () => T): T { const was = heading; heading = false; try { return read(); } finally { heading = was; } }

function entity(): Node {
	const start = R.ts;
	let node = R.tools ? word() : (is_word(R.tk) ? next() : unexpected(), NONE);
	while (eat(DOT)) {
		const right = word();
		if (R.tools) node = { ...built('TSQualifiedName', start), left: node, right };
	}
	return node;
}

// What a try found out is kept by position, so that no text is tried twice, however deep it is nested.
let tried = new Set<number>();
let functions = new Map<number, boolean>();
let opened: number[] = [];
export function reset_script() { tried = new Set(); functions = new Map(); opened = []; casts = new Map(); commas = new Map(); ahead = null; heading = dropped = false; }
export function park_script() {
	const held = { tried, functions, opened, casts, commas, ahead, heading, dropped };
	return () => { ({ tried, functions, opened, casts, commas, ahead, heading, dropped } = held); };
}

function type_arguments(): Node {
	const start = R.ts, params: Node[] = [];
	opened.push(start);
	next();
	while (R.tk !== GT) { params.push(inside(type)); if (R.tk !== GT) expect(COMMA); }
	if (params.length === 0) unexpected();
	next();
	opened.pop();
	return R.tools ? { ...built('TSTypeParameterInstantiation', start), params } : NONE;
}
function type_arguments_here(): Node | null {
	if (tried.has(R.ts)) return null;
	const depth = opened.length, start = R.ts;
	const types = attempt(() => {
		const found = type_arguments();
		if (R.tk === LPAREN || R.tk === TEMPLATE) return found;
		const k = R.tk;
		if (R.nl || k === EOF || k === RPAREN || k === RBRACK || k === RBRACE || k === COMMA || k === SEMI || k === COLON || k === DOT || k === QDOT || k === EQ || (PREC[k] !== 0 && k !== LT && k !== GT && k !== PLUS && k !== MINUS)) return found;
		return unexpected();
	});
	if (types === null) {
		for (let i = depth; i < opened.length; i++) tried.add(opened[i]);
		tried.add(start);
		opened.length = depth;
	} else forget_comments(start);
	return types;
}

function is_function_type(): boolean {
	const at = R.ts;
	let is = functions.get(at);
	if (is !== undefined) return is;
	const held = hold();
	is = attempt(() => {
		next();
		if (R.tk === RPAREN || R.tk === ELLIPSIS) return true;
		if (is_name(R.tk) || R.tk === THIS) next();
		else binding(PARAMS);
		if (R.tk === COLON || R.tk === COMMA || R.tk === QUESTION || R.tk === EQ) return true;
		return eat(RPAREN) && R.tk === ARROW;
	}) ?? false;
	put_back(held);
	functions.set(at, is);
	return is;
}

function function_type(): Node {
	const start = R.ts, logged = R.refn;
	const list = parameters(), arrow = R.ts;
	expect(ARROW);
	const typeAnnotation = returned();
	R.refn = logged;
	return R.tools ? { ...built('TSFunctionType', start), parameters: list, typeAnnotation: { type: 'TSTypeAnnotation', start: arrow, end: R.last, loc: loc(arrow, R.last), typeAnnotation } } : NONE;
}

function members(): Node[] {
	const list: Node[] = [];
	expect(LBRACE);
	while (R.tk !== RBRACE) {
		const start = R.ts;
		if (R.tk === LBRACK || R.tk === LPAREN || R.tk === LT || R.tk === NEW) outside('{ [a: T]: U }');
		if (is_word(R.tk) && /^(readonly|get|set)$/.test(names[R.name])) { const c = after(); if (starts_word(c) || c === 91 || c === 34 || c === 39) outside('{ readonly a }'); }
		const { node } = key(0), optional = eat(QUESTION);
		if (R.tk === LPAREN || R.tk === LT) outside('{ a(): T }');
		const typeAnnotation = R.tk === COLON ? annotation() : null;
		if (!eat(SEMI) && !eat(COMMA) && R.tk !== RBRACE && !R.nl) unexpected();
		if (!R.tools) continue;
		const member: Node = { ...built('TSPropertySignature', start), computed: false, key: node };
		if (optional) member.optional = true;
		if (typeAnnotation) member.typeAnnotation = typeAnnotation;
		list.push(member);
	}
	next();
	return list;
}

export function statements(ctx: number, body: Node[]) {
	let prologue = true;
	while (R.tk !== EOF) {
		const node = statement(ctx, true, prologue);
		prologue = node.directive !== undefined;
		body.push(node);
	}
}

/** A function's body is a block of its own too: its names are not seen from the parameters' defaults. */
function block(ctx: number, prologue: boolean): Node {
	const start = R.ts, scope = open(BLOCK), body: Node[] = [];
	expect(LBRACE);
	while (R.tk !== RBRACE) {
		if (R.tk === EOF) unexpected();
		const node = statement(ctx, false, prologue);
		prologue = node.directive !== undefined;
		body.push(node);
	}
	next();
	close(scope);
	return { type: 'BlockStatement', start, end: R.last, loc: loc(start, R.last), body };
}

function statement(ctx: number, top: boolean, prologue: boolean): Node {
	const start = R.ts, kind = R.tk;
	switch (kind) {
		case LBRACE: return block(ctx, false);
		case SEMI: next(); return { type: 'EmptyStatement', start, end: R.last, loc: loc(start, R.last) };
		case LET: case CONST: case VAR: return variables(ctx, kind);
		case FUNCTION: return func('FunctionDeclaration', start, false);
		case IF: {
			next();
			expect(LPAREN);
			const test = expression(ctx & KEPT);
			expect(RPAREN);
			const consequent = statement(ctx, false, false), alternate = eat(ELSE) ? statement(ctx, false, false) : null;
			return { type: 'IfStatement', start, end: R.last, loc: loc(start, R.last), test, consequent, alternate };
		}
		case RETURN: {
			if (!(ctx & IN_FUNCTION)) fault('js_parse_error', start, start, "'return' outside of function");
			next();
			const argument = R.tk === SEMI || R.tk === RBRACE || R.tk === EOF || R.nl ? null : expression(ctx & KEPT);
			semicolon();
			return Wrapped('ReturnStatement', start, argument as Node);
		}
		case IMPORT: if (after() !== 40 && after() !== 46) return top ? imports() : fault('js_parse_error', start, start, "'import' and 'export' may only appear at the top level"); break;
		case EXPORT: return top ? exports_(ctx) : fault('js_parse_error', start, start, "'import' and 'export' may only appear at the top level");
		case ASYNC: if (follows() === 102 && /^function\b/.test(R.src.slice(R.pos, R.pos + 40).trimStart())) { next(); return func('FunctionDeclaration', start, true); } break;
	}
	if (R.ts_on && is_word(kind)) {
		const c = follows();
		if ((kind === TYPE || kind === INTERFACE) && starts_word(c)) return kind === TYPE ? alias() : interface_();
		if (/^(declare|abstract|namespace|module|enum|global)$/.test(names[R.name]) && starts_word(c)) outside(names[R.name]);
	}
	if (is_word(kind) && !is_name(kind) && kind !== THIS && kind !== AWAIT && ![TYPEOF, VOID, DELETE, NEW, NULL, TRUE, FALSE, IMPORT].includes(kind)) { if (kind === ELSE || kind === IN || kind === EXTENDS) unexpected(); outside(TEXT[kind]); }
	const node = expression(ctx & KEPT);
	if (node.type === 'Identifier' && R.tk === COLON) outside('a:');
	settle();
	const plain = prologue && kind === STRING && node.type === 'Literal' && node.start === start && R.group !== R.last;
	semicolon();
	const found: Node = { type: 'ExpressionStatement', start, end: R.last, loc: loc(start, R.last), expression: node };
	if (plain) found.directive = node.raw.slice(1, -1);
	return found;
}
export function settle() { if (R.cover !== -1) { const at = R.cover; R.cover = -1; fault('js_parse_error', at, at, 'Shorthand property assignments are valid only in destructuring patterns'); } }

function variables(ctx: number, kind: number): Node {
	const start = R.ts, declarations: Node[] = [];
	next();
	do {
		const from = R.ts, id = binding(kind === LET ? LETS : kind === CONST ? CONSTS : VARS);
		if (R.tk === BANG) outside('let a!');
		if (R.tk === QUESTION) unexpected();
		annotated(id);
		const init = eat(EQ) ? assign(ctx & KEPT) : null;
		settle();
		if (init === null && (kind === CONST || id.type !== 'Identifier')) unexpected();
		declarations.push({ type: 'VariableDeclarator', start: from, end: R.last, loc: loc(from, R.last), id, init });
	} while (eat(COMMA));
	semicolon();
	return { type: 'VariableDeclaration', start, end: R.last, loc: loc(start, R.last), declarations, kind: TEXT[kind] };
}

/** In compile mode a statement that is only a type leaves its place, so that comments find the one they stand at. */
const erased = (start: number): Node => ({ type: 'EmptyStatement', start, end: R.last, loc: loc(start, R.last) });

function imports(): Node {
	const start = R.ts, specifiers: Node[] = [];
	let importKind = 'value';
	next();
	if (R.tk === STRING) return finish_import(start, importKind, specifiers, false);
	if (R.tk === TYPE && R.ts_on) {
		const c = after();
		if (c === 123 || c === 42 || (starts_word(c) && !/^\s*from\b/.test(R.src.slice(R.pos, R.pos + 40)))) { importKind = 'type'; next(); }
	}
	const logged = R.refn;
	if (is_name(R.tk)) {
		const from = R.ts;
		declare(from, R.name, IMPORTS);
		const local = word();
		specifiers.push({ type: 'ImportDefaultSpecifier', start: from, end: R.last, loc: loc(from, R.last), local });
		if (R.tk !== FROM) expect(COMMA);
	}
	if (TEXT[R.tk] === '*') {
		const from = R.ts;
		next();
		expect(AS);
		if (!is_name(R.tk)) unexpected();
		declare(R.ts, R.name, IMPORTS);
		const local = word();
		specifiers.push({ type: 'ImportNamespaceSpecifier', start: from, end: R.last, loc: loc(from, R.last), local });
	} else if (eat(LBRACE)) {
		while (R.tk !== RBRACE) {
			const from = R.ts;
			let kind = 'value';
			if (R.tk === TYPE && R.ts_on && starts_word(after())) { if (/^\s*as\b/.test(R.src.slice(R.pos, R.pos + 40))) outside('type as'); next(); kind = 'type'; }
			if (R.tk === STRING) outside('import { "a" as b }');
			const at = R.ts, name = R.name, plain = is_name(R.tk), imported = word();
			let local = imported;
			if (eat(AS)) {
				if (!is_name(R.tk)) unexpected();
				if (kind === 'value') declare(R.ts, R.name, IMPORTS);
				local = word();
			} else {
				if (!plain) unexpected(at);
				if (kind === 'value') declare(at, name, IMPORTS);
				local = Identifier(at, imported.end, imported.name);
			}
			if (kind === 'value' || R.tools) {
				const node: Node = { type: 'ImportSpecifier', start: from, end: R.last, loc: loc(from, R.last), imported, local };
				if (R.ts_on && R.tools) node.importKind = kind;
				specifiers.push(node);
			} else dropped = true;
			if (R.tk !== RBRACE) expect(COMMA);
		}
		next();
	}
	if (importKind === 'type') R.refn = logged;
	expect(FROM);
	return finish_import(start, importKind, specifiers, true);
}
let dropped = false;
function finish_import(start: number, importKind: string, specifiers: Node[], named: boolean): Node {
	if (R.tk !== STRING) unexpected();
	const gone = dropped;
	dropped = false;
	const source = primary(0);
	if (names[R.name] === 'with' && R.tk !== SEMI && R.tk !== EOF && !R.nl) outside('import with');
	semicolon();
	if (!R.tools && (importKind === 'type' || (named && gone && specifiers.length === 0))) return erased(start);
	const node: Node = { type: 'ImportDeclaration', start, end: R.last, loc: loc(start, R.last), specifiers, source, attributes: [] };
	if (R.ts_on && R.tools) { node.importKind = importKind; node.attributes = undefined; }
	return node;
}

function exports_(ctx: number): Node {
	const start = R.ts;
	next();
	const kind = R.tk;
	if (kind === LBRACE) {
		const specifiers: Node[] = [];
		next();
		while (R.tk !== RBRACE) {
			if (R.tk === TYPE && R.ts_on && starts_word(after())) outside('export { type a }');
			const from = R.ts, name = R.name, local = word();
			if (names[name] === 'default') outside('export { default }');
			refer(from, name);
			const exported = eat(AS) ? word() : Identifier(from, local.end, local.name);
			specifiers.push({ type: 'ExportSpecifier', start: from, end: R.last, loc: loc(from, R.last), local, exported });
			if (R.ts_on && R.tools) specifiers[specifiers.length - 1].exportKind = 'value';
			if (R.tk !== RBRACE) expect(COMMA);
		}
		next();
		if (R.tk === FROM) outside('export from');
		semicolon();
		return Exported(start, null, specifiers);
	}
	if (kind !== LET && kind !== CONST && kind !== VAR && kind !== FUNCTION && kind !== ASYNC) outside('export ' + (TEXT[kind] ?? names[R.name]));
	return Exported(start, statement(ctx, false, false), []);
}
function Exported(start: number, declaration: Node | null, specifiers: Node[]): Node {
	const node: Node = { type: 'ExportNamedDeclaration', start, end: R.last, loc: loc(start, R.last), declaration, specifiers, source: null, attributes: [] };
	if (R.ts_on && R.tools) { node.exportKind = 'value'; node.attributes = undefined; }
	return node;
}

function alias(): Node {
	const start = R.ts;
	next();
	const id = word();
	if (R.tk === LT) outside('type A<T>');
	expect(EQ);
	const typeAnnotation = type();
	semicolon();
	forget_comments(start);
	return R.tools ? { ...built('TSTypeAliasDeclaration', start), id, typeAnnotation } : erased(start);
}
function interface_(): Node {
	const start = R.ts;
	next();
	const id = word(), bases: Node[] = [];
	if (R.tk === LT) outside('interface A<T>');
	if (eat(EXTENDS)) {
		heading = true;
		do {
			const from = R.ts, expression = entity(), args = R.tk === LT ? type_arguments() : null;
			if (!R.tools) continue;
			const base: Node = { ...built('TSExpressionWithTypeArguments', from), expression };
			if (args) base.typeParameters = args;
			bases.push(base);
		} while (eat(COMMA));
		heading = false;
	}
	const from = R.ts, list = members();
	forget_comments(start);
	if (!R.tools) return erased(start);
	const body = { ...built('TSInterfaceBody', from), body: list };
	const node: Node = { ...built('TSInterfaceDeclaration', start), id, body };
	if (bases.length) node.extends = bases;
	return node;
}
