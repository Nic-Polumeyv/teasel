import { CHILDREN, type Node } from './tree.ts';
import {
	ABSTRACT, after, AND, ARGUMENTS, ARROW, AS, ASSERTS, ASYNC, AT, attempt, AWAIT, BANG, BREAK, CASE, CATCH, CLASS, COLON, COMMA, complain, CONST, CONTINUE, DEBUGGER, DEC, DECLARE, DEFAULT, DELETE, DIV_EQ, DO, DOT, ELLIPSIS, ELSE, ENUM, EOF,
	EQ, ESCAPED, EVAL, EXP, EXPORT, EXTENDS, FALSE, FAULT, fault, FINALLY, follows, FOR, FROM, FUNCTION, GET, GLOBAL, GT, type Held, HIDDEN, hold, IF, IMPLEMENTS, IMPORT, IN, INC, INFER, INSTANCEOF, INTERFACE, IS, is_space, KEYOF, type Klass, LAND,
	LAST_SOFT, LAST_WORD, LBRACE, LBRACK, LET, loc, LOR, LPAREN, LT, margin, MINUS, MODULE, NAME, names, NAMESPACE, NEW, next, NULL, NULLISH, NULLISH_EQ, NUMBER, OF, OR, OUT, OVERRIDE, PLUS, position, PREC, PRIVATE, PROTECTED, PUBLIC, put_back, QDOT,
	QUESTION, R, RBRACE, RBRACK, read_chunk, READONLY, read_regex, regex, RETURN, RPAREN, SATISFIES, SEMI, SET, SLASH, STAR, starts_word, STATIC, STRING, SUPER, SWITCH, TEMPLATE, TEXT, THIS, THROW, TILDE, TRUE, TRY, TYPE, TYPEOF, unexpected,
	UNIQUE, VAR, VOID, WHILE, widen, WITH, YIELD
} from './reader.ts';
import {
	becomes, BLOCK, BODY, CAUGHT, CAUGHT_NAME, CHANGES, close, CONSTS, declare, DECLARES, find, FUNCTION_SCOPE, FUNCTIONS, gives, GROUP, IMPLIED, IMPORTS, LETS, MARKUP, open, owns, PARAMS, READ, refer, stands, VARS, waits, WRITE
} from './scopes.ts';

const AWAITS = 1, IN_FUNCTION = 2, EACH = 4, MIDDLE = 8, NO_IN = 16, YIELDS = 32, SUPERS = 64, SUPER_CALLS = 128, TARGETS = 256, FIELD = 512, BREAKS = 1024, CONTINUES = 2048, ONE = 4096, AMBIENT = 8192, HERITAGE = 16384;
export const TOP = AWAITS, EACH_HEAD = AWAITS | EACH;
const ARROWS = SUPERS | SUPER_CALLS | TARGETS | FIELD, KEPT = AWAITS | IN_FUNCTION | YIELDS | ARROWS;

export const HAS_AWAIT = 1, HAS_CALL = 2, HAS_MEMBER = 4, HAS_ASSIGNMENT = 8, PARENTHESIZED = 16, HAS_SPREAD = 32;

const NONE: Node = { type: '', start: 0, end: 0 };
const built = (type: string, start: number): Node => ({ type, start, end: R.last, loc: loc(start, R.last) });

const is_name = (kind: number) => kind === NAME || (kind > 0 && kind <= LAST_SOFT);
const is_word = (kind: number) => kind === NAME || kind === ESCAPED || (kind > 0 && kind <= LAST_WORD);
function eat(kind: number): boolean { if (R.tk !== kind) return false; next(); return true; }
function expect(kind: number) { if (R.tk === kind) next(); else missing(); }
function semicolon() { if (!eat(SEMI) && R.tk !== RBRACE && R.tk !== EOF && !R.nl) missing(); }
function missing() { if (R.ts >= R.end) complain('unexpected_eof', R.end); else complain('js_parse_error', R.ts, R.ts, 'Unexpected token'); }
/** Past the comma after an item. While mending, a list with its items on lines goes on at the next line that begins one. */
function another(start: number): boolean {
	if (eat(COMMA)) return true;
	missing();
	const deep = margin(start);
	if (R.src.slice(R.lines[R.line], start).trim() !== '') return false;
	if (!R.nl || R.ts <= start || margin(R.ts) > deep) resume(start);
	return R.nl && R.tk !== EOF && margin(R.ts) === deep;
}
/** What stands for a name or an expression that is not there yet. */
function hole(): Node { missing(); return Identifier(R.last, R.last, ''); }

export const Identifier = (start: number, end: number, name: string): Node => stands({ type: 'Identifier', start, end, loc: loc(start, end), name });
const Literal = (start: number, end: number, value: unknown): Node => ({ type: 'Literal', start, end, loc: loc(start, end), value, raw: R.src.slice(start, end) });
const Binary = (type: string, start: number, left: Node, operator: string, right: Node): Node => ({ type, start, end: R.last, loc: loc(start, R.last), left, operator, right });
const Property = (start: number, method: boolean, shorthand: boolean, computed: boolean, key: Node, value: Node, kind = 'init'): Node => ({ type: 'Property', start, end: R.last, loc: loc(start, R.last), method, shorthand, computed, key, value, kind });
const Default = (start: number, left: Node, right: Node): Node => ({ type: 'AssignmentPattern', start, end: R.last, loc: loc(start, R.last), left, right });
const Wrapped = (type: string, start: number, argument: Node): Node => ({ type, start, end: R.last, loc: loc(start, R.last), argument });
const Func = (type: string, start: number, id: Node | null, is_async: boolean, params: Node[], body: Node, returns: Node | null, generator = false): Node => {
	const node: Node = { type, start, end: R.last, loc: loc(start, R.last), id, expression: type[0] === 'A' && body.type !== 'BlockStatement', generator, async: is_async, params, body };
	if (returns !== null && returns !== NONE) node.returnType = returns;
	return node;
};

function word(): Node {
	if (!is_word(R.tk)) return hole();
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
	const start = (R.head = R.ts);
	if (R.tk === YIELD && ctx & YIELDS) return yielded(ctx);
	const left = conditional(ctx), op = R.tk;
	if (op < EQ || op > NULLISH_EQ) return left;
	if (is_arrow(left)) return left;
	if (op === EQ) {
		target(left, WRITE, -1);
	} else if (bare(left).type === 'Identifier') target(bare(left), READ | WRITE, -1);
	else if (bare(left).type === 'MemberExpression') changes(left);
	else complain('js_parse_error', start, start, 'Assigning to rvalue');
	R.has |= HAS_ASSIGNMENT;
	next();
	const right = assign(ctx);
	return gives(left.start, left.end, Binary('AssignmentExpression', start, left, TEXT[op], right));
}
/** `a.b.c = d` changes what `a` holds. */
export function changes(node: Node) {
	const plain = (node: Node): Node => (node.type === 'TSInstantiationExpression' ? plain(node.expression) : bare(node) === node ? node : plain(bare(node)));
	for (node = plain(node); node.type === 'MemberExpression';) node = plain(node.object);
	if (node.type !== 'Identifier' || node.name === '') return;
	const at = find(node.start);
	if (at < R.refn && R.refs[at] === node.start) R.refs[at + 3] |= CHANGES;
}
const ENDS = new Set([RPAREN, RBRACK, RBRACE, COLON, COMMA, SEMI, EOF, QUESTION, IN, INSTANCEOF, DOT, QDOT, ARROW]);
function yielded(ctx: number): Node {
	const start = R.ts;
	if (R.waited === -1) R.waited = start;
	next();
	const delegate = !R.nl && eat(STAR), ends = R.nl && !delegate ? true : ENDS.has(R.tk) || (R.tk >= EQ && R.tk <= STAR && R.tk !== PLUS && R.tk !== MINUS && R.tk !== LT && R.tk !== DIV_EQ);
	const argument = !delegate && ends ? null : assign(ctx);
	return { type: 'YieldExpression', start, end: R.last, loc: loc(start, R.last), delegate, argument };
}

/** Expressions that stood in parentheses, where a pattern cannot. */
let grouped = new Map<Node, number>();

function target(node: Node, flags: number, scope: number): Node {
	if (scope !== -1 ? grouped.has(node) : node.type !== 'Identifier' && node.type !== 'MemberExpression' && grouped.has(node)) complain('js_parse_error', grouped.get(node)!, undefined, 'Parenthesized pattern');
	if (scope !== -1 && casts.has(node)) complain('js_parse_error', casts.get(node)!, undefined, 'Binding rvalue');
	if (fixed.has(node)) complain('js_parse_error', start_of(node), undefined, 'Assigning to rvalue');
	switch (node.type) {
		case 'TSAsExpression': case 'TSSatisfiesExpression': case 'TSNonNullExpression': case 'TSTypeAssertion': if (scope === -1) { target(node.expression, flags, scope); return node; } break;
		case 'Identifier':
			if (node.name === 'eval' || node.name === 'arguments') complain('js_parse_error', node.start, undefined, `${scope === -1 ? 'Assigning to' : 'Binding'} ${node.name} in strict mode`);
			becomes(node.start, flags, scope);
			return node;
		case 'MemberExpression': if (scope === -1) { changes(node); return node; } break;
		case 'ArrayExpression': case 'ObjectExpression': {
			if (R.cover >= node.start) R.cover = -1;
			const array = node.type === 'ArrayExpression', items: (Node | null)[] = array ? node.elements : node.properties;
			node.type = array ? 'ArrayPattern' : 'ObjectPattern';
			for (let i = 0; i < items.length; i++) {
				const item = items[i];
				if (item === null) continue;
				if (item.type === 'SpreadElement' && i !== items.length - 1) complain('js_parse_error', item.end, item.end, 'Comma is not permitted after the rest element');
				if (item.type === 'SpreadElement' && commas.has(item)) complain('js_parse_error', commas.get(item)!, undefined, 'Comma is not permitted after the rest element');
				items[i] = target(item, flags, scope);
			}
			return node;
		}
		case 'ArrayPattern': case 'ObjectPattern':
			if (scope !== -1) for (const item of node.elements ?? node.properties) if (item !== null) target(item, flags, scope);
			return node;
		case 'Property':
			if (node.kind !== 'init') complain('js_parse_error', node.key.start, undefined, "Object pattern can't contain getter or setter");
			if (node.method) complain('js_parse_error', node.value.start, undefined, scope === -1 ? 'Assigning to rvalue' : 'Binding rvalue');
			node.value = target(node.value, flags, scope); return node;
		case 'SpreadElement': node.type = 'RestElement'; node.argument = target(node.argument, flags, scope); return node;
		case 'RestElement': node.argument = target(node.argument, flags, scope); return node;
		case 'AssignmentPattern': target(node.left, flags, scope); return node;
		case 'AssignmentExpression':
			if (node.operator !== '=') break;
			return { type: 'AssignmentPattern', start: node.start, end: node.end, loc: node.loc, left: target(node.left, flags, scope), right: node.right };
	}
	complain('js_parse_error', node.start, node.start, scope === -1 ? 'Assigning to rvalue' : 'Binding rvalue');
	return node;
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
		if (tight <= above || (op === IN && ctx & NO_IN)) return left;
		if (op === AS || op === SATISFIES) {
			if (!R.ts_on || R.nl) return left;
			const cast = cast_at(ctx, start, left);
			if (cast === null) return left;
			left = cast;
			continue;
		}
		next();
		const right = binary(ctx, op === EXP ? tight - 1 : op === NULLISH ? PREC[LAND] : tight);
		if (right.type === 'PrivateIdentifier') complain('js_parse_error', right.start, undefined, 'Private identifier can only be left side of binary expression');
		left = Binary(op === LAND || op === LOR || op === NULLISH ? 'LogicalExpression' : 'BinaryExpression', start, left, TEXT[op], right);
		if (op === NULLISH ? R.tk === LOR || R.tk === LAND : (op === LOR || op === LAND) && R.tk === NULLISH) complain('js_parse_error', R.ts, undefined, 'Logical expressions and coalesce expressions cannot be mixed');
	}
}

/** Without types a cast is the expression in it. It can be written to, but it cannot be a parameter. */
let casts = new Map<Node, number>();
/** What `a<b>` leaves when types are not built. It cannot be assigned to. */
let fixed = new Set<Node>();
export const start_of = (node: Node) => casts.get(node) ?? node.start;
function cast(node: Node, start: number): Node { casts.set(node, start); return node; }
export const is_cast = (node: Node) => bare(node) !== node || casts.has(node);
export function bare(node: Node): Node {
	while (node.type === 'TSAsExpression' || node.type === 'TSSatisfiesExpression' || node.type === 'TSNonNullExpression' || node.type === 'TSTypeAssertion') node = node.expression;
	return node;
}

function cast_at(ctx: number, start: number, expression: Node): Node | null {
	const at = R.ts, kind = R.tk, each = (ctx & EACH) !== 0 && kind === AS;
	if (at === R.stop) return null;
	const read = () => { next(); return type(); };
	const typeAnnotation = each ? attempt(read) : read();
	if (typeAnnotation === null) return null;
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
		if (op === DELETE) {
			const of = bare(argument);
			if (of.type === 'Identifier') complain('js_parse_error', start, undefined, 'Deleting local variable in strict mode');
			if ((of.type === 'ChainExpression' ? of.expression : of).property?.type === 'PrivateIdentifier') complain('js_parse_error', start, undefined, 'Private fields can not be deleted');
		}
		return { type: 'UnaryExpression', start, end: R.last, loc: loc(start, R.last), operator: TEXT[op], prefix: true, argument };
	}
	if (op === INC || op === DEC) {
		next();
		return update(start, TEXT[op], true, unary(ctx));
	}
	if (op === AWAIT && ctx & AWAITS) {
		waits(start);
		R.has |= HAS_AWAIT;
		if (R.waited === -1) R.waited = start;
		next();
		const node = Wrapped('AwaitExpression', start, unary(ctx));
		if (R.tk === EXP) unexpected();
		return node;
	}
	if (op === PRIVATE) {
		if (ctx & NO_IN || R.klass === null) unexpected();
		const node = private_name();
		if (R.tk !== IN) unexpected();
		return node;
	}
	if (op === LT && R.ts_on) return angled(ctx, start);
	return updated(start, postfix(ctx, primary(ctx), start, true));
}
function updated(start: number, node: Node): Node {
	if ((R.tk === INC || R.tk === DEC) && !R.nl) {
		const operator = TEXT[R.tk];
		next();
		return update(start, operator, false, node);
	}
	return node;
}
/**
 * `<T>x` is a cast and `<T>(x) => y` an arrow, and what stands in the parentheses can be both. It is read once,
 * and only what the angles hold is read again.
 */
function angled(ctx: number, start: number): Node {
	const arrows = R.head === start, held = hold();
	const params = arrows ? attempt(() => { const list = type_parameters('const'); if (R.tk !== LPAREN) unexpected(); return list; }) : null;
	let node: Node | null = null, from = 0, end: Held | null = null;
	if (params !== null) {
		from = R.head = R.ts;
		node = parenthesized(ctx, from, 0);
		if (is_arrow(node)) return generic(start, node, params);
		end = hold();
		token_of(held);
	}
	const comments = R.comments.length;
	next();
	const typeAnnotation = inside(type);
	if (R.tk !== GT) unexpected();
	if (end === null) { next(); from = R.head = R.ts; node = unary(ctx); }
	else {
		R.comments.length = comments;
		token_of(end);
		node = updated(from, postfix(ctx, node!, from, true));
	}
	return R.tools ? { ...built('TSTypeAssertion', start), typeAnnotation, expression: node } : cast(node!, start);
}
function generic(start: number, node: Node, params: Node): Node {
	node.start = start;
	node.loc = loc(start, node.end);
	if (R.tools) node.typeParameters = params;
	return node;
}
function update(start: number, operator: string, prefix: boolean, argument: Node): Node {
	const to = bare(argument);
	if (to.type === 'Identifier') target(to, READ | WRITE, -1);
	else if (to.type === 'MemberExpression') changes(to);
	else complain('js_parse_error', prefix ? to.start : start, undefined, 'Assigning to rvalue');
	R.has |= HAS_ASSIGNMENT;
	return gives(to.start, to.end, { type: 'UpdateExpression', start, end: R.last, loc: loc(start, R.last), operator, prefix, argument });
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
			if (op === DOT || is_word(R.tk) || R.tk === PRIVATE) {
				if (R.tk === PRIVATE && node.type === 'Super') unexpected();
				node = Member(start, node, R.tk === PRIVATE ? private_name() : word(), false, optional);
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
			const types = type_arguments_here(ctx);
			if (types === null) { if (optional) unexpected(); break; }
			if (R.tk === LPAREN && calls) node = Call(start, node, list(ctx, RPAREN), optional, types, chained);
			else if (R.tk === TEMPLATE) {
				const quasi = template(ctx, true);
				node = { type: 'TaggedTemplateExpression', start, end: R.last, loc: loc(start, R.last), tag: node, quasi };
				if (R.tools) node.typeArguments = types;
			} else if (R.tk === DOT) complain('js_parse_error', R.ts, undefined, 'An instantiation expression cannot be followed by a property access.');
			else if (!R.tools) { cast(node, start); fixed.add(node); }
			else node = { ...built('TSInstantiationExpression', start), expression: node, typeArguments: types };
		} else if (R.tk === TEMPLATE) {
			if (chained) unexpected();
			const quasi = template(ctx, true);
			node = { type: 'TaggedTemplateExpression', start, end: R.last, loc: loc(start, R.last), tag: node, quasi };
		} else if (R.tk === BANG && R.ts_on && !R.nl) {
			next();
			if (!R.tools) cast(node, start);
			else node = { type: 'TSNonNullExpression', start, end: R.last, loc: loc(start, R.last), expression: node };
		} else break;
	}
	return chained ? { type: 'ChainExpression', start, end: R.last, loc: loc(start, R.last), expression: node } : node;
}
function private_name(): Node {
	const start = R.ts, end = R.te, name = R.name;
	if (R.klass === null) complain('js_parse_error', start, start, `Private field '#${names[name]}' must be declared in an enclosing class`);
	else R.klass.used.push(name, start);
	next();
	return { type: 'PrivateIdentifier', start, end, loc: loc(start, end), name: names[name] };
}
function Member(start: number, object: Node, property: Node, computed: boolean, optional: boolean): Node {
	R.has |= HAS_MEMBER;
	return { type: 'MemberExpression', start, end: R.last, loc: loc(start, R.last), object, property, computed, optional };
}
function Call(start: number, callee: Node, args: Node[], optional: boolean, types: Node | null, chained = false): Node {
	R.has |= HAS_CALL;
	const node: Node = { type: 'CallExpression', start, end: R.last, loc: loc(start, R.last), callee, arguments: args, optional };
	if (types !== null && types !== NONE) { node.typeArguments = types; if (!chained) node.optional = undefined; }
	return node;
}

/** Commas after a spread, which are fine until it turns out to be a pattern's rest. */
let commas = new Map<Node, number>();
function comma_after(item: Node): boolean {
	if (item.type === 'SpreadElement') commas.set(item, R.ts);
	return another(item.start);
}
function list(ctx: number, closing: number): any[] {
	const items: (Node | null)[] = [];
	next();
	while (R.tk !== closing) {
		if (R.tk === COMMA && closing === RBRACK) { next(); items.push(null); continue; }
		const item = R.tk === ELLIPSIS ? spread(ctx) : assign(ctx & KEPT);
		items.push(item);
		if (R.tk !== closing && !comma_after(item)) break;
	}
	expect(closing);
	return items;
}
function spread(ctx: number): Node {
	const start = R.ts;
	next();
	const argument = assign(ctx & KEPT);
	R.has |= HAS_SPREAD;
	return Wrapped('SpreadElement', start, argument);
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
			if (R.tk === LT && head && R.ts_on && !tried.has(start)) {
				const node = attempt(() => {
					const params = type_parameters('const');
					if (R.tk !== LPAREN) unexpected();
					const arrow = parenthesized(ctx, start, name);
					if (!is_arrow(arrow)) unexpected();
					return generic(start, arrow, params);
				});
				if (node !== null) return node;
				tried.add(start);
			}
		} else next();
		if (head && R.tk === ARROW && !R.nl) return arrow_from(ctx, start, name, end);
		if (name === ARGUMENTS && ctx & FIELD) complain('js_parse_error', start, undefined, "Cannot use 'arguments' in class field initializer");
		refer(start, name);
		return Identifier(start, end, names[name]);
	}
	switch (kind) {
		case NUMBER: {
			const digits = R.src.slice(start, end).replaceAll('_', ''), big = digits.endsWith('n');
			next();
			const node = Literal(start, end, big ? BigInt(digits.slice(0, -1)) : Number(digits));
			if (big) node.bigint = String(node.value);
			return node;
		}
		case SLASH: case DIV_EQ: {
			const { pattern, flags } = read_regex(), value = regex(pattern, flags), to = R.te;
			next();
			const node = Literal(start, to, value);
			node.regex = { pattern, flags };
			return node;
		}
		case CLASS: return class_('ClassExpression', start, ctx, true);
		case AT: { const decorators = decorators_here(ctx); if (R.tk !== CLASS) unexpected(); return class_('ClassExpression', start, ctx, true, false, decorators); }
		case SUPER:
			if (!(ctx & SUPERS)) complain('js_parse_error', start, undefined, "'super' keyword outside a method");
			next();
			if (R.tk === LPAREN ? !(ctx & SUPER_CALLS) : false) complain('js_parse_error', start, undefined, 'super() call outside constructor of a subclass');
			if (R.tk !== LPAREN && R.tk !== DOT && R.tk !== LBRACK) unexpected();
			return { type: 'Super', start, end, loc: loc(start, end) };
		case IMPORT: return imported_(ctx);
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
	if (kind === AWAIT) complain('js_parse_error', start, undefined, "Cannot use keyword 'await' outside an async function");
	if (kind >= LET && kind <= YIELD) complain('js_parse_error', start, undefined, `The keyword '${TEXT[kind]}' is reserved`);
	return hole();
}

function construct(ctx: number): Node {
	const start = R.ts;
	next();
	if (R.tk === DOT) {
		next();
		if (!is_word(R.tk) || names[R.name] !== 'target' || R.te - R.ts !== 6) unexpected();
		if (!(ctx & TARGETS)) complain('js_parse_error', start, undefined, "'new.target' can only be used in functions and class static block");
		const property = word();
		return { type: 'MetaProperty', start, end: R.last, loc: loc(start, R.last), meta: Identifier(start, start + 3, 'new'), property };
	}
	const from = R.ts;
	if (R.tk === IMPORT && after() !== 46) unexpected();
	let callee = R.tk === ASYNC ? (refer(from, R.name), word()) : primary(ctx);
	let types: Node | null = null;
	for (;;) {
		if (R.tk === LT && R.ts_on && (types = type_arguments_here(ctx)) !== null) break;
		if (R.tk === TEMPLATE) {
			const quasi = template(ctx, true);
			callee = { type: 'TaggedTemplateExpression', start: from, end: R.last, loc: loc(from, R.last), tag: callee, quasi };
			continue;
		}
		if (R.tk !== DOT && R.tk !== LBRACK) break;
		const dot = R.tk === DOT;
		next();
		const property = dot ? (R.tk === PRIVATE && callee.type !== 'Super' ? private_name() : word()) : expression(ctx & KEPT);
		if (!dot) expect(RBRACK);
		callee = Member(from, callee, property, !dot, false);
	}
	if (callee.type === 'Super') complain('js_parse_error', start, undefined, "Invalid use of 'super'");
	if (R.tk === QDOT) unexpected();
	const args = R.tk === LPAREN ? list(ctx, RPAREN) : [];
	const node: Node = { type: 'NewExpression', start, end: R.last, loc: loc(start, R.last), callee, arguments: args };
	if (types !== null && types !== NONE) node.typeArguments = types;
	return node;
}

function imported_(ctx: number): Node {
	const start = R.ts;
	next();
	if (eat(DOT)) {
		if (!is_word(R.tk) || names[R.name] !== 'meta' || R.te - R.ts !== 4) unexpected();
		const property = word();
		return { type: 'MetaProperty', start, end: R.last, loc: loc(start, R.last), meta: Identifier(start, start + 6, 'import'), property };
	}
	expect(LPAREN);
	const source = assign(ctx & KEPT);
	let options: Node | null = null;
	if (eat(COMMA) && R.tk !== RPAREN) { options = assign(ctx & KEPT); eat(COMMA); }
	expect(RPAREN);
	const node: Node = { type: 'ImportExpression', start, end: R.last, loc: loc(start, R.last), source, options };
	if (R.ts_on && R.tools) { node.options = undefined; if (options) node.arguments = [options]; }
	return node;
}

function template(ctx: number, tagged = false, read = () => expression(ctx & KEPT)): Node {
	if (tagged) R.has |= HAS_CALL;
	const start = R.ts, quasis: Node[] = [], expressions: Node[] = [];
	for (;;) {
		const from = R.pos, value = read_chunk(tagged), to = R.pos, tail = R.src.charCodeAt(to) === 96;
		quasis.push({ type: 'TemplateElement', start: from, end: to, loc: loc(from, to), value, tail });
		R.te = R.pos = to + (tail ? 1 : 2);
		next();
		if (tail) return { type: 'TemplateLiteral', start, end: R.last, loc: loc(start, R.last), expressions, quasis };
		expressions.push(read());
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
	let proto = false;
	next();
	while (R.tk !== RBRACE) {
		const from = R.ts, item = R.tk === ELLIPSIS ? spread(ctx) : property(ctx);
		properties.push(item);
		if (item.type === 'Property' && !item.shorthand && !item.method && !item.computed && item.kind === 'init' && (item.key.name ?? item.key.value) === '__proto__') {
			if (proto && R.cover === -1) R.cover = from;
			proto = true;
		}
		if (R.tk !== RBRACE && !comma_after(item)) break;
	}
	expect(RBRACE);
	return { type: 'ObjectExpression', start, end: R.last, loc: loc(start, R.last), properties };
}
/** What can follow `get`, `set`, `async` or `static` when it says something of the member and is not its name. */
const names_member = (c: number) => starts_word(c) || c === 34 || c === 39 || c === 91 || c === 35 || c === 46 || (c >= 48 && c <= 57) || c === 92;
function property(ctx: number): Node {
	const start = R.ts;
	let is_async = false, generator = false;
	if ((R.tk === GET || R.tk === SET) && names_member(after())) {
		const kind = TEXT[R.tk];
		next();
		const { node, computed } = key(ctx);
		return Property(start, false, false, computed, node, accessor(kind, SUPERS), kind);
	}
	if (R.tk === ASYNC) { const c = follows(); if (names_member(c) || c === 42) { is_async = true; next(); } }
	if (eat(STAR)) generator = true;
	const { node, computed, name } = key(ctx);
	if (R.tk === LPAREN || R.tk === LT) return Property(start, true, false, computed, node, func_rest('FunctionExpression', R.ts, null, is_async, generator, SUPERS));
	if (is_async || generator) unexpected();
	if (eat(COLON)) return Property(start, false, false, computed, node, assign(ctx & KEPT));
	if (name === 0) missing();
	if (name === ARGUMENTS && ctx & FIELD) complain('js_parse_error', start, undefined, "Cannot use 'arguments' in class field initializer");
	if (name !== 0) refer(start, name);
	let value = Identifier(start, node.end, node.name ?? '');
	if (R.tk === EQ) {
		if (R.cover === -1) R.cover = R.ts;
		next();
		value = Default(start, value, assign(ctx & KEPT));
	}
	return Property(start, false, true, false, node, value);
}

function accessor(kind: string, extra: number): Node {
	return accesses(kind, func_rest('FunctionExpression', R.ts, null, false, false, extra));
}
function accesses(kind: string, value: Node): Node {
	const params: Node[] = value.params;
	if (kind === 'get' ? params.length !== 0 : params.length !== 1) complain('js_parse_error', value.start, undefined, kind === 'get' ? 'getter should have no params' : 'setter should have exactly one param');
	if (kind === 'set' && params[0]?.type === 'RestElement') complain('js_parse_error', params[0].start, undefined, 'Setter cannot use rest params');
	return value;
}

function parenthesized(ctx: number, start: number, called: number): Node {
	const { waited, has } = R, node = in_parentheses(ctx, start, called);
	if (waited !== -1) R.waited = waited;
	// its parameters' defaults are its own
	if (node.type === 'ArrowFunctionExpression' && node.start === start) R.has = has;
	return node;
}
function in_parentheses(ctx: number, start: number, called: number): Node {
	R.waited = -1;
	const callee = R.refn, head = R.head === start;
	if (called !== 0) refer(start, called);
	const scope = open(GROUP), items: Node[] = [];
	let must = -1, comma = -1;
	next();
	const inner = R.ts;
	while (R.tk !== RPAREN) {
		if (R.tk === ELLIPSIS) {
			if (called !== 0) {
				let item = spread(ctx);
				if (R.ts_on && R.tk === COLON) {
					// the public tree ends it before its type, unlike the one of an arrow without `async`
					const { end, loc } = item;
					if (must === -1) must = R.ts;
					item = annotated(target(item, PARAM, scope));
					item.end = end;
					item.loc = loc;
				}
				items.push(item);
			}
			else { if (must === -1) must = R.ts; items.push(rest(PARAMS, ctx & KEPT)); }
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
		if (comma !== -1 && items[items.length - 1].type === 'RestElement') complain('js_parse_error', comma, comma, 'Comma is not permitted after the rest element');
		if (R.tk !== RPAREN && !another(items[items.length - 1].start)) break;
	}
	const to = R.te, from = R.ts, last = R.last;
	expect(RPAREN);
	const forgo = () => { if (called !== 0) R.refs[callee + 1] = R.refs[callee + 3] = 0; };
	if (head && R.tk === ARROW && !R.nl) { forgo(); return arrow(ctx, start, scope, items, called !== 0, null); }
	if (head && R.tk === COLON && R.ts_on) {
		const node = returning(ctx, start, scope, items, called !== 0, must !== -1);
		if (node !== null) { forgo(); return node; }
	}
	close(scope);
	if (must !== -1) unexpected(must);
	if (called !== 0) return Call(start, (R.nodes[callee >> 2] = Identifier(start, start + 5, 'async')), items, false, null);
	if (items.length === 0) { if (!R.mend || R.trying !== 0) unexpected(from); return Identifier(last, last, ''); }
	if (comma !== -1) unexpected(comma);
	R.group = to;
	if (items.length === 1) {
		const type = items[0].type;
		if (type === 'Identifier' || type === 'ObjectExpression' || type === 'ArrayExpression' || type === 'AssignmentExpression') grouped.set(items[0], start);
		return items[0];
	}
	return { type: 'SequenceExpression', start: inner, end: last, loc: loc(inner, last), expressions: items };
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
		if (is_name(R.tk)) { bind(from, R.name, PARAMS); params = [word()]; }
		else params = parameters(ctx & ARROWS);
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
	ahead = { colon: colon.ts, node: owns(other.mine, Func('ArrowFunctionExpression', other.from, null, false, other.params, body, null)), end: hold() };
	token_of(colon);
	R.scope = scope;
	return null;
}
function finish_arrow(start: number, scope: number, items: Node[], is_async: boolean, body: Node, returns: Node | null): Node {
	for (let i = 0; i < items.length; i++) items[i] = target(items[i], PARAM, scope);
	close(scope);
	simple(start, items, body);
	return owns(scope, Func('ArrowFunctionExpression', start, null, is_async, items, body, returns));
}

function arrow(ctx: number, start: number, scope: number, items: Node[], is_async: boolean, returns: Node | null): Node {
	R.scopes[scope * 2 + 1] = FUNCTION_SCOPE;
	if (R.waited !== -1) complain('js_parse_error', R.waited, undefined, 'Await or yield expression cannot be a default value');
	for (let i = 0; i < items.length; i++) items[i] = target(items[i], PARAM, scope);
	const body = arrow_body(ctx, is_async);
	close(scope);
	simple(start, items, body);
	return owns(scope, Func('ArrowFunctionExpression', start, null, is_async, items, body, returns));
}
function arrow_from(ctx: number, start: number, name: number, end: number): Node {
	const scope = open(FUNCTION_SCOPE);
	bind(start, name, PARAMS);
	const param = Identifier(start, end, names[name]), body = arrow_body(ctx, false);
	close(scope);
	return owns(scope, Func('ArrowFunctionExpression', start, null, false, [param], body, null));
}
function arrow_of_one(ctx: number, start: number, is_async: boolean): Node {
	const scope = open(FUNCTION_SCOPE);
	bind(R.ts, R.name, PARAMS);
	const param = word();
	if (R.nl) unexpected();
	const body = arrow_body(ctx, is_async);
	close(scope);
	return owns(scope, Func('ArrowFunctionExpression', start, null, is_async, [param], body, null));
}
function arrow_body(ctx: number, is_async: boolean): Node {
	expect(ARROW);
	const has = R.has, waited = R.waited, awaits = is_async ? AWAITS : 0;
	const body = R.tk === LBRACE ? body_of(awaits | IN_FUNCTION | (ctx & ARROWS)) : assign((ctx & (IN_FUNCTION | EACH | MIDDLE | NO_IN | ARROWS)) | awaits);
	R.has = has;
	R.waited = waited;
	return body;
}
/** A function's own labels are all it can name. */
function body_of(ctx: number): Node {
	const from = R.labels_from;
	R.labels_from = R.labels.length;
	const body = block(ctx, true, BODY);
	R.labels_from = from;
	return body;
}
/** Only simple parameters go with `'use strict'`. */
function simple(start: number, params: Node[], body: Node) {
	if (body.type !== 'BlockStatement' || params.every((param) => param.type === 'Identifier')) return;
	for (const node of body.body) {
		if (node.directive === undefined) return;
		if (node.directive === 'use strict') complain('js_parse_error', start, undefined, "Illegal 'use strict' directive in function with non-simple parameter list");
	}
}
function bind(position: number, name: number, kind: number) {
	if (name === ARGUMENTS || name === EVAL) complain('js_parse_error', position, undefined, `Binding ${names[name]} in strict mode`);
	declare(position, name, kind);
}

function func(type: string, start: number, is_async: boolean, named = true, ambient = 0): Node {
	const logged = R.refn;
	next();
	const generator = eat(STAR);
	let id: Node | null = null;
	if (is_name(R.tk)) {
		if (type === 'FunctionDeclaration') bind(R.ts, R.name, FUNCTIONS);
		else {
			const own = open(FUNCTION_SCOPE);
			bind(R.ts, R.name, FUNCTIONS);
			id = word();
			const node = func_rest(type, start, id, is_async, generator, 0);
			close(own);
			return gives(id.start, id.end, owns(own, node));
		}
		id = word();
	} else if ((R.tk !== LPAREN && !(R.ts_on && R.tk === LT)) || (type === 'FunctionDeclaration' && named)) unexpected();
	const node = func_rest(type, start, id, is_async, generator, ambient, type === 'FunctionDeclaration' ? 'TSDeclareFunction' : '');
	if (node.type !== 'TSDeclareFunction') return id === null ? node : gives(id.start, id.end, node);
	// only the signature with a body declares the name
	R.refn = logged;
	return only_types(start, node);
}
/** `bodiless`: what a signature on its own is, where there can be one. */
function func_rest(type: string, start: number, id: Node | null, is_async: boolean, generator: boolean, extra: number, bodiless = '', modifiers = false): Node {
	// a method begins at its parenthesis
	const at = R.ts, typed = R.tk === LT && R.ts_on ? type_parameters('const') : null, from = at === start ? R.ts : start;
	const scope = open(FUNCTION_SCOPE), has = R.has, waited = R.waited;
	const params = parameters(extra | TARGETS, modifiers), returns = R.ts_on && R.tk === COLON ? annotation() : null;
	let node: Node;
	if (R.tk !== LBRACE && bodiless !== '' && R.ts_on && (R.tk === SEMI || R.tk === RBRACE || R.tk === EOF || R.nl)) {
		eat(SEMI);
		node = Func(bodiless, from, id, is_async, params, NONE, returns, generator);
		node.body = undefined;
	} else {
		if (extra & AMBIENT) complain('js_parse_error', start, undefined, 'An implementation cannot be declared in ambient contexts.');
		const body = body_of((is_async ? AWAITS : 0) | (generator ? YIELDS : 0) | IN_FUNCTION | TARGETS | extra);
		simple(start, params, body);
		node = Func(type, from, id, is_async, params, body, returns, generator);
	}
	R.has = has;
	R.waited = waited;
	close(scope);
	if (node.type === type) owns(scope, node);
	if (typed !== null && R.tools) node.typeParameters = typed;
	return node;
}
const ACCESS = (kind: number) => kind === PUBLIC || kind === PROTECTED || kind === HIDDEN;
export function parameters(ctx = 0, modifiers = false): Node[] {
	const params: Node[] = [];
	expect(LPAREN);
	while (R.tk !== RPAREN) {
		const decorators = R.tk === AT ? decorators_here(ctx) : null, start = R.ts;
		if (R.tk === ELLIPSIS) {
			const node = rest(PARAMS, ctx);
			if (decorators && R.tools) node.decorators = decorators;
			params.push(node);
			if (ctx & AMBIENT) eat(COMMA);
			if (R.tk !== RPAREN) unexpected();
			break;
		}
		if (R.tk === THIS && R.ts_on) {
			next();
			const node = annotated(Identifier(start, R.last, 'this'));
			if (R.tools || params.length > 0) params.push(node);
		} else {
			let accessibility = '', readonly = false, override = false;
			while (modifiers && R.ts_on && (ACCESS(R.tk) || R.tk === READONLY || R.tk === OVERRIDE) && begins_pattern(follows())) {
				if (ACCESS(R.tk)) { if (accessibility) unexpected(); accessibility = TEXT[R.tk]; }
				else if (R.tk === READONLY) readonly = true;
				else override = true;
				next();
			}
			const from = R.ts, node = with_default(annotated(binding(PARAMS, ctx), (ctx & AMBIENT) !== 0), ctx);
			if (decorators && R.tools) node.decorators = decorators;
			if (!accessibility && !readonly && !override) params.push(node);
			else {
				if (bare_pattern(node)) complain('js_parse_error', from, undefined, 'A parameter property may not be declared using a binding pattern.');
				if ((accessibility || readonly) && modifiers) feature(start, R.last, 'accessibility modifiers on constructor parameters');
				if (!R.tools) params.push(node);
				else {
					if (node.type === 'AssignmentPattern' && !node.left.typeAnnotation && !node.left.optional) again_from(start, node);
					const property: Node = { ...built('TSParameterProperty', start), parameter: node };
					if (accessibility) property.accessibility = accessibility;
					if (readonly) property.readonly = true;
					if (override) property.override = true;
					params.push(property);
				}
			}
		}
		if (R.tk !== RPAREN && !another(start)) break;
	}
	expect(RPAREN);
	return params;
}
const begins_pattern = (c: number) => starts_word(c) || c === 91 || c === 123;
const bare_pattern = (node: Node) => node.type !== 'Identifier' && node.type !== 'AssignmentPattern';

function feature(start: number, end: number, what: string) { R.feature ??= { code: 'typescript_invalid_feature', start, end, value: what }; }

function decorators_here(ctx: number): Node[] {
	const found: Node[] = [];
	while (R.tk === AT) {
		const start = R.ts;
		next();
		const from = R.ts;
		let expression: Node;
		if (R.tk === LPAREN) { next(); expression = assign(ctx & KEPT); expect(RPAREN); }
		else {
			if (!is_name(R.tk)) unexpected();
			refer(from, R.name);
			expression = word();
			const plain = (node: Node) => { node.optional = undefined; return node; };
			while (eat(DOT)) expression = plain(Member(from, expression, R.tk === PRIVATE ? private_name() : word(), false, false));
			const types = R.tk === LT ? type_arguments() : null;
			if (R.tk === LPAREN) expression = plain(Call(from, expression, list(ctx, RPAREN), false, types));
			else if (types !== null) unexpected();
		}
		feature(start, R.last, 'decorators (related TSC proposal is not stage 4 yet)');
		found.push({ ...built('Decorator', start), expression });
	}
	return found;
}
export function binding(kind: number, ctx = TOP): Node {
	const start = R.ts;
	if (is_name(R.tk)) { bind(start, R.name, kind); return word(); }
	if (R.tk === LBRACK) {
		const elements: (Node | null)[] = [];
		next();
		while (R.tk !== RBRACK) {
			if (eat(COMMA)) { elements.push(null); continue; }
			if (R.tk === ELLIPSIS) { elements.push(rest(kind, ctx)); if (R.tk !== RBRACK) unexpected(); break; }
			const from = R.ts;
			elements.push(with_default(binding(kind, ctx), ctx));
			if (R.tk !== RBRACK && !another(from)) break;
		}
		expect(RBRACK);
		return { type: 'ArrayPattern', start, end: R.last, loc: loc(start, R.last), elements };
	}
	if (R.tk !== LBRACE) return hole();
	const properties: Node[] = [];
	next();
	while (R.tk !== RBRACE) {
		if (R.tk === ELLIPSIS) { properties.push(rest(kind, ctx)); if (R.tk !== RBRACE) unexpected(); break; }
		const from = R.ts, { node, computed, name } = key(ctx);
		if (eat(COLON)) properties.push(Property(from, false, false, computed, node, with_default(binding(kind, ctx), ctx)));
		else {
			if (name === 0) missing();
			else bind(from, name, kind);
			properties.push(Property(from, false, true, false, node, with_default(Identifier(from, node.end, node.name ?? ''), ctx)));
		}
		if (R.tk !== RBRACE && !another(from)) break;
	}
	expect(RBRACE);
	return { type: 'ObjectPattern', start, end: R.last, loc: loc(start, R.last), properties };
}
function rest(kind: number, ctx: number): Node {
	const start = R.ts;
	next();
	const node = Wrapped('RestElement', start, binding(kind, ctx));
	return annotated(node);
}
const with_default = (left: Node, ctx: number): Node => (eat(EQ) ? Default(left.start, left, assign(ctx)) : left);

function annotated(node: Node, ambient = false): Node {
	if (!R.ts_on) return node;
	if (R.tk === QUESTION) {
		if (node.type !== 'Identifier' && !ambient && R.scopes[R.scope * 2 + 1] === FUNCTION_SCOPE) complain('js_parse_error', node.start, undefined, 'A binding pattern parameter cannot be optional in an implementation signature.');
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

function annotation(): Node {
	const start = R.ts;
	next();
	const typeAnnotation = returned();
	return R.tools ? { type: 'TSTypeAnnotation', start, end: R.last, loc: loc(start, R.last), typeAnnotation } : NONE;
}
export function annotation_of_context(): Node | undefined {
	if (!R.ts_on || R.tk !== COLON) return undefined;
	const start = R.last;
	next();
	const typeAnnotation = type();
	return R.tools ? { type: 'TSTypeAnnotation', start, end: R.last, typeAnnotation } : undefined;
}
function returned(): Node {
	const start = R.ts, asserts = R.tk === ASSERTS && /^[ \t]+(?!is\b)[\p{ID_Start}$_]/u.test(R.src.slice(R.pos, R.pos + 40));
	if (asserts) next();
	if ((is_name(R.tk) || R.tk === THIS) && (asserts || is_follows())) {
		const from = R.ts, to = R.te, self = R.tk === THIS, name = names[R.name];
		next();
		let typeAnnotation: Node | null = null;
		if (R.tk === IS && !R.nl) {
			next();
			const at = R.ts, annotated = type();
			typeAnnotation = R.tools ? { ...built('TSTypeAnnotation', at), typeAnnotation: annotated } : NONE;
		}
		const parameterName = self ? { type: 'TSThisType', start: from, end: to, loc: loc(from, to) } : Identifier(from, to, name);
		return R.tools ? { ...built('TSTypePredicate', start), parameterName, typeAnnotation, asserts } : NONE;
	}
	return type();
}
const is_follows = () => follows() === 105 && /^(\s|\/\*[^]*?\*\/)*is(?![\w$])/.test(R.src.slice(R.pos, R.pos + 200));

/** In what a type extends, `?` is the outer question's. */
let unasked = false;
function inside<T>(read: () => T, flag = false): T { const was = unasked; unasked = flag; try { return read(); } finally { unasked = was; } }

function type(): Node {
	const start = R.ts, checkType = plain_type();
	if (unasked || R.nl || R.tk !== EXTENDS) return checkType;
	next();
	const extendsType = inside(plain_type, true);
	expect(QUESTION);
	const trueType = inside(type);
	expect(COLON);
	const falseType = inside(type);
	return R.tools ? { ...built('TSConditionalType', start), checkType, extendsType, trueType, falseType } : NONE;
}
function plain_type(): Node {
	const start = R.ts;
	if (R.tk === LT || (R.tk === LPAREN && is_function_type())) return signature('TSFunctionType', start, ARROW);
	if (R.tk === NEW || (R.tk === ABSTRACT && /^\s+new\b/.test(R.src.slice(R.pos, R.pos + 40)))) {
		const abstract = eat(ABSTRACT);
		next();
		const node = signature('TSConstructorType', start, ARROW);
		if (R.tools) node.abstract = abstract;
		return node;
	}
	return joined('TSUnionType', OR, () => joined('TSIntersectionType', AND, postfix_type));
}
/** Parameters and what comes back, in an arrow's place or a member's. Their names are in no scope. */
function signature(kind: string, start: number, sign: number, takes = -1): Node {
	const typed = R.tk === LT ? type_parameters('const') : undefined;
	const logged = R.refn, before = R.scopen, scope = open(MARKUP);
	const from = R.ts, list = parameters();
	if (takes !== -1 && list.length !== takes) complain('js_parse_error', from, undefined, takes === 0 ? 'getter should have no params' : 'setter should have exactly one param');
	for (const one of list) if (one.type === 'AssignmentPattern') complain('js_parse_error', one.start, undefined, 'A parameter initializer is only allowed in a function or constructor implementation.');
	let typeAnnotation: Node | undefined;
	if (R.tk === sign || sign === ARROW) {
		const from = R.ts;
		expect(sign);
		const back = inside(returned);
		typeAnnotation = R.tools ? { ...built('TSTypeAnnotation', from), typeAnnotation: back } : NONE;
	}
	close(scope);
	R.refn = logged;
	R.scopen = before;
	return R.tools ? { ...built(kind, start), typeParameters: typed, parameters: list, typeAnnotation } : NONE;
}
function joined(kind: string, sign: number, read: () => Node): Node {
	const start = R.ts, leads = eat(sign), first = read();
	if (R.tk !== sign && !leads) return first;
	const types = [first];
	while (eat(sign)) types.push(read());
	return R.tools ? { ...built(kind, start), types } : NONE;
}
/** Whether the last type read is an array or a tuple, the two that can be `readonly`. */
let indexed = false;
function postfix_type(): Node {
	const start = R.ts;
	if (R.tk === KEYOF || R.tk === UNIQUE || R.tk === READONLY) {
		const operator = TEXT[R.tk];
		next();
		const typeAnnotation = postfix_type();
		if (operator === 'readonly' && !indexed) complain('js_parse_error', start, undefined, "'readonly' type modifier is only permitted on array and tuple literal types.");
		indexed = false;
		return R.tools ? { ...built('TSTypeOperator', start), operator, typeAnnotation } : NONE;
	}
	if (R.tk === INFER) return inferred(start);
	const tuple = R.tk === LBRACK;
	let node = inside(primary_type), last = tuple;
	while (R.tk === LBRACK && !R.nl) {
		next();
		last = R.tk === RBRACK;
		if (eat(RBRACK)) { node = R.tools ? { ...built('TSArrayType', start), elementType: node } : NONE; continue; }
		const indexType = inside(type);
		expect(RBRACK);
		if (R.tools) node = { ...built('TSIndexedAccessType', start), objectType: node, indexType };
	}
	indexed = last;
	return node;
}
function inferred(start: number): Node {
	next();
	const from = R.ts;
	if (!is_name(R.tk)) unexpected();
	const name = names[R.name];
	next();
	let constraint: Node | null = null;
	if (R.tk === EXTENDS && !tried.has(R.ts)) {
		const at = R.ts;
		constraint = attempt(() => { next(); const found = inside(type, true); if (!unasked && R.tk === QUESTION) unexpected(); return found; });
		if (constraint === null) tried.add(at);
	}
	if (!R.tools) return NONE;
	const typeParameter: Node = { ...built('TSTypeParameter', from), name };
	if (constraint) typeParameter.constraint = constraint;
	return { ...built('TSInferType', start), typeParameter };
}

const KEYWORDS: Record<string, string> = { any: 'TSAnyKeyword', bigint: 'TSBigIntKeyword', boolean: 'TSBooleanKeyword', never: 'TSNeverKeyword', number: 'TSNumberKeyword', object: 'TSObjectKeyword', string: 'TSStringKeyword', symbol: 'TSSymbolKeyword', undefined: 'TSUndefinedKeyword', unknown: 'TSUnknownKeyword' };
const has_keyword = new Set(Object.keys(KEYWORDS));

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
		case MINUS: if (after() < 46 || after() > 57) unexpected();
		case STRING: case NUMBER: case TRUE: case FALSE: {
			const literal = kind === MINUS ? unary(0) : primary(0);
			return R.tools ? { ...built('TSLiteralType', start), literal } : NONE;
		}
		case TEMPLATE: {
			const literal = template(0, false, type);
			return R.tools ? { ...built('TSLiteralType', start), literal } : NONE;
		}
		case NULL: case VOID: next(); return R.tools ? built(kind === NULL ? 'TSNullKeyword' : 'TSVoidKeyword', start) : NONE;
		case THIS: next(); return R.tools ? built('TSThisType', start) : NONE;
		case LPAREN: {
			next();
			const typeAnnotation = type();
			expect(RPAREN);
			return R.tools ? { ...built('TSParenthesizedType', start), typeAnnotation } : NONE;
		}
		case LBRACE: { if (is_mapped()) return mapped(start); const list = members(); return R.tools ? { ...built('TSTypeLiteral', start), members: list } : NONE; }
		case LBRACK: {
			const elementTypes: Node[] = [];
			let some = false;
			next();
			while (R.tk !== RBRACK) {
				const at = R.ts;
				elementTypes.push(tuple_element());
				if (some && element === NEEDED) complain('js_parse_error', at, undefined, 'A required element cannot follow an optional element.');
				some ||= element === OPTIONAL;
			 if (R.tk !== RBRACK && !another(at)) break; }
			expect(RBRACK);
			return R.tools ? { ...built('TSTupleType', start), elementTypes } : NONE;
		}
		case IMPORT: return import_type();
		case TYPEOF: {
			next();
			const exprName = R.tk === IMPORT ? import_type() : entity();
			const args = R.tk === LT && !R.nl ? type_arguments() : null;
			if (!R.tools) return NONE;
			const node: Node = { ...built('TSTypeQuery', start), exprName };
			if (args) node.typeArguments = args;
			return node;
		}
	}
	const typeName = hole();
	return R.tools ? { ...built('TSTypeReference', typeName.start), typeName } : NONE;
}
function import_type(): Node {
	const start = R.ts;
	next();
	expect(LPAREN);
	if (R.tk !== STRING) unexpected();
	const argument = primary(0);
	expect(RPAREN);
	const qualifier = eat(DOT) ? entity() : null, args = R.tk === LT ? type_arguments() : null;
	if (!R.tools) return NONE;
	const node: Node = { ...built('TSImportType', start), argument };
	if (qualifier) node.qualifier = qualifier;
	if (args) node.typeArguments = args;
	return node;
}
/** What the last element of a tuple was. */
const NEEDED = 0, OPTIONAL = 1, REST = 2;
let element = NEEDED;
function tuple_element(): Node {
	const start = R.ts, rest = eat(ELLIPSIS), from = R.ts;
	let node: Node;
	const c = is_word(R.tk) ? after() : 0;
	if (c === 58 || (c === 63 && /^(\s|\/\*[^]*?\*\/)*\?(\s|\/\*[^]*?\*\/)*:/.test(R.src.slice(R.pos, R.pos + 200)))) {
		const label = word(), optional = eat(QUESTION);
		expect(COLON);
		const elementType = type();
		element = optional ? OPTIONAL : NEEDED;
		node = R.tools ? { ...built('TSNamedTupleMember', from), label, optional, elementType } : NONE;
	} else {
		node = type();
		element = R.tk === QUESTION ? OPTIONAL : NEEDED;
		if (eat(QUESTION)) node = R.tools ? { ...built('TSOptionalType', from), typeAnnotation: node } : NONE;
	}
	if (rest) element = REST;
	return rest && R.tools ? { ...built('TSRestType', start), typeAnnotation: node } : node;
}
function peek<T>(look: () => T): T | null { const held = hold(), found = attempt(look); put_back(held); return found; }
const is_mapped = () => {
	const c = after();
	if (c !== 91 && c !== 43 && c !== 45 && c !== 114) return false;
	return peek(() => {
		next();
		if (R.tk === PLUS || R.tk === MINUS) { next(); return R.tk === READONLY; }
		if (R.tk === READONLY) next();
		if (!eat(LBRACK) || !is_name(R.tk)) return false;
		next();
		return R.tk === IN;
	}) === true;
};
function mapped(start: number): Node {
	const marked = (kind: number): string | boolean | undefined => {
		if (R.tk === PLUS || R.tk === MINUS) { const sign = TEXT[R.tk]; next(); expect(kind); return sign; }
		return eat(kind) ? true : undefined;
	};
	next();
	const readonly = marked(READONLY);
	expect(LBRACK);
	const from = R.ts, name = names[R.name];
	next();
	expect(IN);
	const constraint = type(), typeParameter = R.tools ? { ...built('TSTypeParameter', from), name, constraint } : NONE;
	const nameType = eat(AS) ? type() : null;
	expect(RBRACK);
	const optional = marked(QUESTION), typeAnnotation = eat(COLON) ? type() : undefined;
	semicolon();
	expect(RBRACE);
	return R.tools ? { ...built('TSMappedType', start), readonly, typeParameter, nameType, optional, typeAnnotation } : NONE;
}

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
export function reset_script() { tried = new Set(); functions = new Map(); opened = []; casts = new Map(); fixed = new Set(); commas = new Map(); grouped = new Map(); ahead = null; unasked = false; typed_at = -1; exported_names = []; }
export function park_script() {
	const held = { tried, functions, opened, casts, fixed, commas, grouped, ahead, unasked, typed_at, exported, exported_names };
	return () => { ({ tried, functions, opened, casts, fixed, commas, grouped, ahead, unasked, typed_at, exported, exported_names } = held); };
}

const after_type = (start: number) => R.tk === GT && R.ts > start;
/** `marks`: the words that can stand before a name here, which are for a class, a function or a type. */
export function type_parameters(marked = ''): Node {
	const start = R.ts, params: Node[] = [];
	let trailing = -1;
	next();
	if (after_type(start)) unexpected();
	while (R.tk !== GT) {
		const from = R.ts, marks: Node = {} as Node;
		while ((R.tk === CONST || R.tk === IN || R.tk === OUT) && starts_word(after())) { if (!marked.includes(TEXT[R.tk]) || marks[TEXT[R.tk]]) unexpected(); marks[TEXT[R.tk]] = true; next(); }
		if (!is_name(R.tk)) unexpected();
		const name = names[R.name];
		next();
		const constraint = eat(EXTENDS) ? inside(type) : undefined, standard = eat(EQ) ? inside(type) : undefined;
		if (R.tools) {
			const node: Node = { ...built('TSTypeParameter', from), name, ...marks };
			if (constraint) node.constraint = constraint;
			if (standard) node.default = standard;
			params.push(node);
		}
		if (R.tk !== GT) { trailing = R.ts; expect(COMMA); if (R.tk !== GT) trailing = -1; }
	}
	next();
	if (!R.tools) return NONE;
	const node: Node = { ...built('TSTypeParameterDeclaration', start), params };
	if (trailing !== -1) node.extra = { trailingComma: trailing };
	return node;
}
function type_arguments(): Node {
	const start = R.ts, params: Node[] = [];
	opened.push(start);
	next();
	while (R.tk !== GT) { const from = R.ts; params.push(inside(type)); if (R.tk !== GT && !another(from)) break; }
	if (params.length === 0) unexpected();
	expect(GT);
	opened.pop();
	return R.tools ? { ...built('TSTypeParameterInstantiation', start), params } : NONE;
}
/** In `class A extends B<T> {` a brace follows the types. */
function type_arguments_here(ctx: number): Node | null {
	if (tried.has(R.ts)) return null;
	const depth = opened.length, start = R.ts;
	const types = attempt(() => {
		const found = type_arguments(), c = R.src.charCodeAt(R.last);
		// `a<b>=c` and `a<b>>c` compare and shift
		if (c === 61 || c === 62) unexpected();
		if (R.tk === LPAREN || R.tk === TEMPLATE || (ctx & HERITAGE && (R.tk === LBRACE || R.tk === IMPLEMENTS))) return found;
		const k = R.tk;
		if (R.nl || k === EOF || k === RPAREN || k === RBRACK || k === RBRACE || k === COMMA || k === SEMI || k === COLON || k === QUESTION || k === DOT || k === QDOT || k === EQ || (PREC[k] !== 0 && k !== LT && (k !== GT || R.src.charCodeAt(R.te) === 61 || R.src.charCodeAt(R.te) === 62) && k !== PLUS && k !== MINUS)) return found;
		return unexpected();
	});
	if (types === null) {
		for (let i = depth; i < opened.length; i++) tried.add(opened[i]);
		tried.add(start);
		opened.length = depth;
	}
	return types;
}

function is_function_type(): boolean {
	const at = R.ts;
	let is = functions.get(at);
	if (is !== undefined) return is;
	const held = hold();
	is = attempt(() => {
		open(MARKUP);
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

/** `[a: T]`, which a computed name cannot be told from before the colon. */
const is_index = () => R.tk === LBRACK && starts_word(after()) && peek(() => { next(); if (!is_name(R.tk)) return false; next(); return R.tk === COLON; }) === true;
function index_signature(start: number): Node {
	next();
	const from = R.ts, name = names[R.name];
	next();
	const typed = annotation(), parameter = Identifier(from, R.last, name);
	expect(RBRACK);
	const typeAnnotation = R.tk === COLON ? annotation() : undefined;
	separator();
	if (!R.tools) return NONE;
	parameter.typeAnnotation = typed;
	return { ...built('TSIndexSignature', start), parameters: [parameter], typeAnnotation };
}
function separator() { if (!eat(SEMI) && !eat(COMMA) && R.tk !== RBRACE && !R.nl) missing(); }
/** With what ends the member. */
function member_signature(kind: string, start: number, takes = -1): Node {
	const node = signature(kind, start, COLON, takes);
	separator();
	if (R.tools) { node.end = R.last; node.loc = loc(start, R.last); }
	return node;
}

function members(): Node[] {
	const list: Node[] = [];
	braced(() => { const node = type_member(); if (R.tools) list.push(node); });
	return list;
}
function type_member(): Node {
	const start = R.ts;
	if (R.tk === LPAREN || R.tk === LT) return member_signature('TSCallSignatureDeclaration', start);
	if (R.tk === NEW && (after() === 40 || after() === 60)) { next(); return member_signature('TSConstructSignatureDeclaration', start); }
	let readonly = false, kind = '';
	if (R.tk === READONLY && names_member(follows())) { readonly = true; next(); }
	if (is_index()) { const node = index_signature(start); if (readonly && R.tools) node.readonly = true; return node; }
	if ((R.tk === GET || R.tk === SET) && names_member(follows())) { kind = TEXT[R.tk]; next(); }
	const fresh = R.tk === NEW, logged = R.refn, { node: name, computed } = key(0), optional = eat(QUESTION);
	R.refn = logged;
	let node: Node;
	if (R.tk === LPAREN || R.tk === LT) {
		if (readonly) complain('js_parse_error', start, undefined, "'readonly' modifier can only appear on a property declaration or index signature.");
		node = member_signature('TSMethodSignature', start, kind === 'get' ? 0 : kind === 'set' ? 1 : -1);
		if (!R.tools) return NONE;
		node.kind = kind || 'method';
	} else {
		const typeAnnotation = R.tk === COLON ? annotation() : undefined;
		separator();
		if (!R.tools) return NONE;
		node = { ...built('TSPropertySignature', start), typeAnnotation };
		if (kind) node.kind = kind;
	}
	node.key = name;
	if (!fresh) node.computed = computed;
	if (optional) node.optional = true;
	if (readonly) node.readonly = true;
	return node;
}

/** What a program exports, and the names it says so of: [entry of the log]. */
let exported = new Map<string, number>();
export let exported_names: number[] = [];

/** Leaves what began at `start` and goes on at the first line after it that is indented no deeper and begins something. */
function resume(start: number) {
	const stop = R.pos, deep = margin(start), { lines, src } = R;
	// reading the same text over and over has to end
	position(spent > 4 * src.length ? Math.max(start, stop - 1) : start);
	for (let line = R.line + 1; line < lines.length && lines[line] < R.end; line++) {
		const from = lines[line];
		let at = from;
		while (at < R.end && is_space(src.charCodeAt(at)) && src.charCodeAt(at) !== 10) at++;
		if (at >= R.end || src.charCodeAt(at) === 10 || at - from > deep || (at - from === deep && GOES_ON.test(src.slice(at, at + 8)))) continue;
		if (stop > at) spent += stop - at;
		move(from - 1, at);
		try { next(); return; } catch (error) { if (error !== FAULT) throw error; }
	}
	move(R.end, R.end);
	next();
}
const GOES_ON = /^([)\]}.,?:=;&|+*%<>-]|(else|catch|finally)\b)/;
function move(to: number, at: number) {
	R.refn = Math.min(R.refn, find(at));
	while (R.comments.length && R.comments[R.comments.length - 1].start >= at) R.comments.pop();
	R.pos = R.te = to;
}
let spent = 0, began = 0, tagged = -1;
function mend(from: number) {
	R.mend = true;
	if (tagged !== -1) R.end = markup_after(from, tagged);
}
/** Where the lines look like markup again. A script that is not closed ends there. */
export function markup_after(from: number, tag: number): number {
	const deep = margin(tag), { lines, src } = R;
	position(from);
	for (let line = R.line + 1; line < lines.length && lines[line] < R.end; line++) {
		const at = lines[line] + margin(lines[line]);
		if (at - lines[line] <= deep && at < R.end && MARKUP_LINE.test(src.slice(at, at + 9))) return at;
	}
	return R.end;
}
const MARKUP_LINE = /^(<[a-z!/]|\{[#@/])/i;
/** One of a list of statements or members. While mending, one that cannot be read is left out. */
function sound<T>(read: () => T): T | null {
	if (!R.mend) return read();
	const start = R.ts, { scope, labels, labels_from, klass, waited } = R, count = labels.length, around = began;
	began = start;
	try {
		const found = read();
		if (R.ts !== start) return found;
		throw FAULT;
	} catch (error) {
		if (error !== FAULT || R.trying !== 0) throw error;
		R.scope = scope; labels.length = count; R.labels_from = labels_from; R.klass = klass; R.waited = waited;
		R.cover = R.group = -1;
		resume(start);
		return null;
	} finally { began = around; }
}
/** All that stands between two braces. Where one of them is missing, the lines say what is inside. */
function braced(each: () => void) {
	const at = R.ts, edge = R.mend ? margin(at) : 0, outer = R.mend ? Math.min(edge, margin(began)) : 0;
	if (R.tk !== LBRACE) return missing();
	next();
	for (;;) {
		if (R.mend && R.nl && R.tk !== EOF) {
			const here = margin(R.ts);
			if (R.tk === RBRACE || R.tk === CASE || R.tk === DEFAULT ? here < outer : here <= outer) return missing();
			if (R.tk === RBRACE && here > edge) { resume(R.ts); continue; }
		}
		if (R.tk === RBRACE) return next();
		if (R.tk === EOF) return missing();
		sound(each);
	}
}

/** All of a program. The first statement with a fault is read twice: once as it stands, and once to make the best of it. */
export function program(ctx: number, body: Node[], tag = -1) {
	R.mend = false;
	spent = began = 0;
	tagged = tag;
	try { next(); } catch (error) {
		if (error !== FAULT || !R.recover) throw error;
		mend(R.ts = R.pos);
		resume(R.ts);
	}
	try { statements(ctx, body); } finally {
		if (R.mend) body.forEach(straighten);
		R.mend = false;
	}
}
/** What stands for nothing ends where the last token did, which is before it starts. */
function straighten(node: Node) {
	if (node.end < node.start) { node.start = node.end; node.loc = loc(node.end, node.end); }
	for (const field of CHILDREN[node.type] ?? []) {
		const child = node[field];
		if (Array.isArray(child)) { for (const one of child) if (one) straighten(one); }
		else if (child && typeof child === 'object') straighten(child);
	}
}
export function statements(ctx: number, body: Node[], one = false) {
	let prologue = true;
	R.labels.length = R.labels_from = 0;
	R.klass = null;
	R.waited = -1;
	exported = new Map();
	exported_names.length = 0;
	while (R.tk !== EOF) {
		let node: Node | null;
		if (one || !R.recover) node = statement(ctx, true, prologue);
		else if (R.mend) node = sound(() => statement(ctx, true, prologue));
		else {
			const held = hold();
			try { node = statement(ctx, true, prologue); } catch (error) {
				if (error !== FAULT) throw error;
				put_back(held);
				mend(R.ts);
				R.cover = R.group = typed_at = -1;
				continue;
			}
		}
		if (node === null) continue;
		prologue = node.directive !== undefined;
		body.push(node);
		if (one) return;
	}
}

/** A function's body is a block of its own too: its names are not seen from the parameters' defaults. */
function block(ctx: number, prologue: boolean, kind = BLOCK): Node {
	const start = R.ts, scope = open(kind), body: Node[] = [];
	listed(ctx, prologue, body);
	close(scope);
	return owns(scope, { type: 'BlockStatement', start, end: R.last, loc: loc(start, R.last), body });
}
function listed(ctx: number, prologue: boolean, body: Node[]) {
	braced(() => {
		const node = statement(ctx, false, prologue);
		prologue = node.directive !== undefined;
		body.push(node);
	});
}

function grouped_test(ctx: number): Node {
	expect(LPAREN);
	const test = expression(ctx & KEPT);
	expect(RPAREN);
	return test;
}

/** `ctx & ONE`: the statement is all of a branch or of a loop's body, which cannot declare anything. */
function statement(ctx: number, top: boolean, prologue: boolean): Node {
	const start = R.ts, kind = R.tk, one = (ctx & ONE) !== 0;
	ctx &= ~ONE;
	switch (kind) {
		case LBRACE: return block(ctx, false);
		case SEMI: next(); return { type: 'EmptyStatement', start, end: R.last, loc: loc(start, R.last) };
		case CONST: if (R.ts_on && after() === 101 && peek(() => { next(); return R.tk === ENUM; })) { next(); return enum_(ctx, start, true); }
		case LET: if (one) unexpected(); return variables(ctx, kind);
		case VAR: return variables(ctx, kind);
		case FUNCTION: if (one) unexpected(); return func('FunctionDeclaration', start, false, true, ctx & AMBIENT);
		case CLASS: if (one) unexpected(); return class_('ClassDeclaration', start, ctx, true);
		case IF: {
			next();
			const test = grouped_test(ctx);
			const consequent = statement(ctx | ONE, false, false), alternate = eat(ELSE) ? statement(ctx | ONE, false, false) : null;
			return { type: 'IfStatement', start, end: R.last, loc: loc(start, R.last), test, consequent, alternate };
		}
		case FOR: return loop(ctx);
		case WHILE: {
			next();
			const test = grouped_test(ctx), body = statement(ctx | BREAKS | CONTINUES | ONE, false, false);
			return { type: 'WhileStatement', start, end: R.last, loc: loc(start, R.last), test, body };
		}
		case DO: {
			next();
			const body = statement(ctx | BREAKS | CONTINUES | ONE, false, false);
			expect(WHILE);
			const test = grouped_test(ctx);
			eat(SEMI);
			return { type: 'DoWhileStatement', start, end: R.last, loc: loc(start, R.last), body, test };
		}
		case BREAK: case CONTINUE: return jump(ctx, kind);
		case SWITCH: return switch_(ctx);
		case TRY: return try_(ctx);
		case THROW: {
			next();
			if (R.nl) complain('js_parse_error', R.last, undefined, 'Illegal newline after throw');
			const argument = expression(ctx & KEPT);
			semicolon();
			return Wrapped('ThrowStatement', start, argument);
		}
		case DEBUGGER: next(); semicolon(); return { type: 'DebuggerStatement', start, end: R.last, loc: loc(start, R.last) };
		case WITH: return fault('js_parse_error', start, undefined, "'with' in strict mode");
		case RETURN: {
			if (!(ctx & IN_FUNCTION)) complain('js_parse_error', start, start, "'return' outside of function");
			next();
			const argument = R.tk === SEMI || R.tk === RBRACE || R.tk === EOF || R.nl ? null : expression(ctx & KEPT);
			semicolon();
			return Wrapped('ReturnStatement', start, argument as Node);
		}
		case IMPORT: if (after() !== 40 && after() !== 46) return top ? imports() : fault('js_parse_error', start, start, "'import' and 'export' may only appear at the top level"); break;
		case EXPORT: return top ? exports_(ctx) : fault('js_parse_error', start, start, "'import' and 'export' may only appear at the top level");
		case ASYNC: if (function_follows()) { if (one) unexpected(); next(); return func('FunctionDeclaration', start, true, true, ctx & AMBIENT); } break;
	}
	if (R.ts_on) {
		const node = kind === AT ? decorated(ctx, top) : is_word(kind) ? typed_statement(ctx, top) : null;
		if (node !== null) return node;
	}
	const node = expression(ctx & KEPT);
	if (R.tk === COLON && node.type === 'Identifier' && !casts.has(node) && R.group !== R.last && is_name(kind)) return labeled(ctx, node, top);
	settle();
	const plain = prologue && kind === STRING && node.type === 'Literal' && node.start === start && R.group !== R.last;
	semicolon();
	const found: Node = { type: 'ExpressionStatement', start, end: R.last, loc: loc(start, R.last), expression: node };
	if (plain) found.directive = node.raw.slice(1, -1);
	return found;
}
const function_follows = () => follows() === 102 && /^function(?![$\w\\])/.test(R.src.slice(R.pos, R.pos + 400).replace(/^(\s|\/\*[^]*?\*\/)+/, ''));

/** The names a pattern gives something to. */
export function each_name(pattern: Node | null, found: (at: number, name: string) => void) {
	switch (pattern?.type) {
		case 'Identifier': return found(pattern.start, pattern.name);
		case 'ArrayPattern': for (const one of pattern.elements) each_name(one, found); return;
		case 'ObjectPattern': for (const one of pattern.properties) each_name(one.type === 'Property' ? one.value : one, found); return;
		case 'AssignmentPattern': return each_name(pattern.left, found);
		case 'RestElement': return each_name(pattern.argument, found);
	}
}

function labeled(ctx: number, label: Node, top: boolean): Node {
	const { start, name } = label, { labels } = R, entry = find(start), id = R.refs[entry + 1];
	R.refs[entry + 1] = R.refs[entry + 3] = 0;
	for (let i = R.labels_from; i < labels.length; i += 3) if (labels[i] === id) complain('js_parse_error', start, undefined, `Label '${name}' is already declared`);
	next();
	const is_loop = R.tk === FOR || R.tk === WHILE || R.tk === DO ? 1 : 0, at = labels.length;
	for (let i = at - 3; i >= R.labels_from && labels[i + 1] === start; i -= 3) { labels[i + 1] = R.ts; labels[i + 2] = is_loop; }
	labels.push(id, R.ts, is_loop);
	// 1 is the scope of an instance's script
	const reactive = top && name === '$' && R.scope === 1, scope = reactive ? open(BLOCK) : -1;
	const body = statement(ctx | ONE, false, false);
	if (reactive) close(scope);
	labels.length = at;
	if (reactive && body.expression?.type === 'AssignmentExpression') each_name(body.expression.left, (from, to) => { if (to[0] !== '$') R.refs[find(from) + 3] |= IMPLIED; });
	const node: Node = { type: 'LabeledStatement', start, end: R.last, loc: loc(start, R.last), body, label };
	return reactive ? owns(scope, node) : node;
}
function jump(ctx: number, kind: number): Node {
	const start = R.ts, { labels } = R;
	next();
	let label: Node | null = null, known = (ctx & (kind === BREAK ? BREAKS : CONTINUES)) !== 0;
	if (R.tk !== SEMI && R.tk !== RBRACE && R.tk !== EOF && !R.nl) {
		if (!is_name(R.tk)) unexpected();
		known = false;
		for (let i = R.labels_from; i < labels.length; i += 3) if (labels[i] === R.name && (kind === BREAK || labels[i + 2] === 1)) known = true;
		label = word();
	}
	semicolon();
	if (!known) complain('js_parse_error', start, undefined, `Unsyntactic ${TEXT[kind]}`);
	return { type: kind === BREAK ? 'BreakStatement' : 'ContinueStatement', start, end: R.last, loc: loc(start, R.last), label };
}

function loop(ctx: number): Node {
	const start = R.ts, scope = open(BLOCK), inner = ctx | BREAKS | CONTINUES | ONE;
	next();
	const at = R.tk === AWAIT && ctx & AWAITS ? R.ts : -1;
	if (at !== -1) { waits(at); R.has |= HAS_AWAIT; next(); }
	expect(LPAREN);
	const from = R.ts, kind = R.tk;
	let init: Node | null = null;
	if (kind === LET || kind === CONST || kind === VAR) init = variables(ctx, kind, true);
	else if (kind !== SEMI) init = expression((ctx & KEPT) | NO_IN);
	if (init !== null && (R.tk === OF || R.tk === IN) && (init.type !== 'VariableDeclaration' || init.declarations.length === 1)) {
		const of = R.tk === OF;
		if (at !== -1 && !of) unexpected(at);
		if (init.type !== 'VariableDeclaration') {
			if (of && at === -1 && kind === ASYNC && init.type === 'Identifier' && init.start === from) unexpected();
			init = target(init, WRITE, -1);
			settle();
		} else if (init.declarations[0].init !== null) complain('js_parse_error', from, undefined, 'for-in or for-of loop variable declaration may not have an initializer');
		next();
		const right = of ? assign(ctx & KEPT) : expression(ctx & KEPT);
		expect(RPAREN);
		const body = statement(inner, false, false);
		close(scope);
		const node: Node = { type: of ? 'ForOfStatement' : 'ForInStatement', start, end: R.last, loc: loc(start, R.last) };
		if (of) node.await = at !== -1;
		node.left = init; node.right = right; node.body = body;
		return gives(init.start, init.end, owns(scope, node));
	}
	settle();
	if (at !== -1) unexpected(at);
	expect(SEMI);
	const test = R.tk === SEMI ? null : expression(ctx & KEPT);
	expect(SEMI);
	const update = R.tk === RPAREN ? null : expression(ctx & KEPT);
	expect(RPAREN);
	const body = statement(inner, false, false);
	close(scope);
	return owns(scope, { type: 'ForStatement', start, end: R.last, loc: loc(start, R.last), init, test, update, body });
}
function switch_(ctx: number): Node {
	const start = R.ts, cases: Node[] = [];
	next();
	const discriminant = grouped_test(ctx), scope = open(BLOCK);
	let standard = false;
	braced(() => {
		const from = R.ts, consequent: Node[] = [];
		let test: Node | null = null;
		if (eat(CASE)) test = expression(ctx & KEPT);
		else {
			expect(DEFAULT);
			if (standard) complain('js_parse_error', from, undefined, 'Multiple default clauses');
			standard = true;
		}
		expect(COLON);
		while (R.tk !== CASE && R.tk !== DEFAULT && R.tk !== RBRACE && !(R.mend && (R.tk === EOF || (R.nl && margin(R.ts) < margin(from))))) {
			if (R.tk === EOF) unexpected();
			const node = sound(() => statement(ctx | BREAKS, false, false));
			if (node !== null) consequent.push(node);
		}
		cases.push({ type: 'SwitchCase', start: from, end: R.last, loc: loc(from, R.last), consequent, test });
	});
	close(scope);
	return owns(scope, { type: 'SwitchStatement', start, end: R.last, loc: loc(start, R.last), discriminant, cases });
}
function try_(ctx: number): Node {
	const start = R.ts;
	next();
	const tries = block(ctx, false);
	let handler: Node | null = null;
	if (R.tk === CATCH) {
		const from = R.ts;
		next();
		let param: Node | null = null, scope = -1;
		if (eat(LPAREN)) {
			scope = open(is_name(R.tk) ? CAUGHT_NAME : CAUGHT);
			param = annotated(binding(LETS, ctx & KEPT));
			expect(RPAREN);
		}
		const body = block(ctx, false, scope === -1 ? BLOCK : BODY);
		if (scope !== -1) close(scope);
		handler = { type: 'CatchClause', start: from, end: R.last, loc: loc(from, R.last), param, body };
		if (param !== null) gives(param.start, param.end, owns(scope, handler));
	}
	const finalizer = eat(FINALLY) ? block(ctx, false) : null;
	if (handler === null && finalizer === null) complain('js_parse_error', start, undefined, 'Missing catch or finally clause');
	return { type: 'TryStatement', start, end: R.last, loc: loc(start, R.last), block: tries, handler, finalizer };
}

function class_(type: string, start: number, ctx: number, named: boolean, abstract = false, decorators: Node[] | null = null): Node {
	if (decorators !== null) start = decorators[0].start;
	next();
	const own = type === 'ClassExpression' ? open(BLOCK) : -1;
	let id: Node | null = null;
	if (is_name(R.tk)) { bind(R.ts, R.name, LETS); id = word(); }
	else if (own === -1 && named) unexpected();
	const typed = R.tk === LT && R.ts_on ? type_parameters('const in out') : null;
	let superClass: Node | null = null, superTypeParameters: Node | null = null;
	if (eat(EXTENDS)) {
		const from = R.ts;
		superClass = postfix((ctx & KEPT) | HERITAGE, primary(ctx & KEPT), from, true);
		if (superClass.type === 'TSInstantiationExpression') { superTypeParameters = superClass.typeArguments; superClass = superClass.expression as Node; }
		casts.delete(superClass);
	}
	const bases = R.ts_on && eat(IMPLEMENTS) ? heritage_list() : null;
	const around = R.klass, klass: Klass = (R.klass = { names: new Map(), used: [] });
	const from = R.ts, list: Node[] = [];
	let constructor = false;
	braced(() => {
		if (eat(SEMI)) return;
		const marks = R.tk === AT ? decorators_here(ctx) : null, node = class_member(ctx, superClass !== null, abstract);
		if (node === null) return;
		if (marks !== null && R.tools) { node.decorators = marks; node.start = marks[0].start; node.loc = loc(node.start, node.end); }
		if (node.kind === 'constructor' && node.value.type === 'FunctionExpression') {
			if (constructor) complain('js_parse_error', node.start, undefined, 'Duplicate constructor in the same class');
			constructor = true;
		}
		list.push(node);
	});
	const body: Node = { type: 'ClassBody', start: from, end: R.last, loc: loc(from, R.last), body: list };
	R.klass = around;
	for (let i = 0; i < klass.used.length; i += 2) {
		const name = klass.used[i], at = klass.used[i + 1];
		if (klass.names.has(name)) continue;
		if (around === null) complain('js_parse_error', at, undefined, `Private field '#${names[name]}' must be declared in an enclosing class`);
		else around.used.push(name, at);
	}
	if (own !== -1) close(own);
	const node: Node = { type, start, end: R.last, loc: loc(start, R.last), id, superClass, body };
	if (own !== -1) owns(own, node);
	if (id !== null) gives(id.start, id.end, node);
	if (!R.tools) return node;
	if (typed) node.typeParameters = typed;
	if (superTypeParameters) node.superTypeParameters = superTypeParameters;
	if (bases) node.implements = bases;
	if (abstract) node.abstract = true;
	if (decorators) node.decorators = decorators;
	return node;
}
/** Of two modifiers the one that has to come first, and then those that cannot stand together. */
const ORDER = ['access override', 'access static', 'access readonly', 'access accessor', 'static readonly', 'static override', 'override readonly', 'abstract override'];
const APART = ['accessor readonly', 'accessor override', 'declare override', 'static abstract'];
const MODIFIERS = new Set(['abstract', 'accessor', 'declare', 'override', 'private', 'protected', 'public', 'readonly', 'static']);

/** Null for a member that is only a type, when types are not built. */
function class_member(ctx: number, derived: boolean, abstract_class: boolean): Node | null {
	const start = R.ts, logged = R.refn, marks: Record<string, string | boolean> = {};
	let fixed = false, is_async = false, generator = false, kind = 'method', marked = false;
	while (is_word(R.tk) && R.tk !== ESCAPED && (R.ts_on ? MODIFIERS.has(names[R.name]) : R.tk === STATIC && !fixed)) {
		const word = names[R.name], c = R.ts_on ? follows() : after();
		if (R.tk === STATIC && after() === 123) {
			if (marked || fixed) unexpected();
			next();
			return static_block(start);
		}
		if (!names_member(c) && c !== 42) break;
		const access = ACCESS(R.tk), key = access ? 'accessibility' : word, sort = access ? 'access' : word;
		if (key in marks || (word === 'static' && fixed)) complain('js_parse_error', R.ts, undefined, `Duplicate modifier: '${word}'.`);
		for (const other of Object.keys(marks).map((one) => (one === 'accessibility' ? 'access' : one)).concat(fixed ? 'static' : [])) {
			if (ORDER.includes(`${sort} ${other}`) || APART.includes(`${sort} ${other}`) || APART.includes(`${other} ${sort}`)) complain('js_parse_error', R.ts, undefined, `'${word}' modifier cannot be used with or after '${other}'.`);
		}
		if (word === 'static') fixed = true;
		else { marks[key] = access ? word : true; marked = true; }
		next();
	}
	const { abstract, accessor: field_accessor, declare: declared, override, readonly, accessibility } = marks, refuse = (at: number, what: string) => fault('js_parse_error', at, undefined, what);
	if (R.ts_on && is_index()) {
		if (abstract || accessibility || declared || override) refuse(start, 'Index signatures cannot have this modifier.');
		const node = index_signature(start);
		if (!R.tools) return null;
		if (fixed) node.static = true;
		return Object.assign(node, marks);
	}
	if (abstract && !abstract_class) refuse(start, 'Abstract methods can only appear within an abstract class.');
	if (override && !derived) refuse(start, "This member cannot have an 'override' modifier because its containing class does not extend another class.");
	const begins = (c: number, star: boolean) => names_member(c) || (star && c === 42);
	if (R.tk === ASYNC && begins(follows(), true)) { is_async = true; next(); }
	if (eat(STAR)) generator = true;
	else if (!is_async && (R.tk === GET || R.tk === SET) && begins(after(), false)) { kind = TEXT[R.tk]; next(); }
	let key_node: Node, computed = false, hidden = -1;
	if (R.tk === PRIVATE) {
		hidden = R.name;
		if (names[hidden] === 'constructor') refuse(R.ts, "Classes can't have an element named '#constructor'");
		if (abstract || accessibility) refuse(start, 'Private elements cannot have this modifier.');
		key_node = { type: 'PrivateIdentifier', start: R.ts, end: R.te, loc: loc(R.ts, R.te), name: names[hidden] };
		next();
	} else ({ node: key_node, computed } = key(ctx & KEPT));
	const called = computed || hidden !== -1 ? '' : key_node.type === 'Identifier' ? key_node.name : key_node.value;
	const optional = R.ts_on && eat(QUESTION), shape = { static: fixed, computed, key: key_node };
	const dress = (node: Node) => { if (R.tools) { Object.assign(node, marks); if (optional) node.optional = true; } return node; };
	if (!(R.tk === LPAREN || (R.ts_on && R.tk === LT) || kind !== 'method' || is_async || generator)) {
		if (called === 'constructor' || (fixed && called === 'prototype')) refuse(key_node.start, `Classes can't have a ${fixed ? 'static ' : ''}field named '${called}'`);
		const definite = R.ts_on && !optional && eat(BANG), typeAnnotation = R.ts_on && R.tk === COLON ? annotation() : null;
		if (hidden !== -1) hides(hidden, key_node.start, 'true');
		if (R.tk === EQ && (abstract || (ctx & AMBIENT && !(readonly && typeAnnotation === null)))) refuse(R.ts, 'This field cannot have an initializer.');
		const waited = R.waited, has = R.has, value = eat(EQ) ? assign(SUPERS | TARGETS | FIELD) : null;
		R.waited = waited; R.has = has;
		semicolon();
		if (field_accessor) feature(start, R.last, 'accessor fields (related TSC proposal is not stage 4 yet)');
		if (declared || abstract) { R.refn = logged; if (!R.tools) return null; }
		const node = dress({ type: 'PropertyDefinition', start, end: R.last, loc: loc(start, R.last), ...shape, value });
		if (!R.tools) return node;
		if (typeAnnotation) node.typeAnnotation = typeAnnotation;
		if (definite) node.definite = true;
		return node;
	}
	if (readonly || declared) refuse(start, 'Class methods cannot have this modifier.');
	const constructs = !fixed && called === 'constructor';
	if (constructs) {
		if (kind !== 'method' || generator || is_async) refuse(key_node.start, "Constructor can't be a getter, a setter, a generator or async");
		kind = 'constructor';
	} else if (fixed && called === 'prototype') refuse(key_node.start, 'Classes may not have a static property named prototype');
	const typed = R.tk === LT ? R.ts : -1;
	if (typed !== -1 && constructs) refuse(typed, 'Type parameters cannot appear on a constructor declaration.');
	const extra = SUPERS | (constructs && derived ? SUPER_CALLS : 0) | (ctx & AMBIENT);
	const value = func_rest('FunctionExpression', R.ts, null, is_async, generator, extra, 'TSDeclareMethod', constructs);
	if (kind === 'get' || kind === 'set') accesses(kind, value);
	const body = value.type === 'FunctionExpression';
	if (abstract && body) refuse(start, 'An abstract method cannot have an implementation.');
	if (!body) R.refn = logged;
	else if (hidden !== -1) hides(hidden, key_node.start, kind === 'get' || kind === 'set' ? (fixed ? 's' : 'i') + kind : 'true');
	if (!body && !R.tools) return null;
	const node = dress({ type: 'MethodDefinition', start, end: R.last, loc: loc(start, R.last), ...shape, kind, value });
	if (value.typeParameters) { node.typeParameters = value.typeParameters; delete value.typeParameters; }
	return node;
}
/** One private name is one member, but for a getter and a setter that are both static or both not. */
function hides(name: number, at: number, kind: string) {
	const all = R.klass!.names, was = all.get(name);
	if (was === undefined) all.set(name, kind);
	else if (was !== 'true' && kind !== 'true' && was[0] === kind[0] && was !== kind) all.set(name, 'true');
	else fault('js_parse_error', at, undefined, `Identifier '#${names[name]}' has already been declared`);
}
function static_block(start: number): Node {
	const scope = open(FUNCTION_SCOPE), from = R.labels_from, body: Node[] = [];
	R.labels_from = R.labels.length;
	listed(SUPERS | TARGETS | FIELD, false, body);
	R.labels_from = from;
	close(scope);
	return owns(scope, { type: 'StaticBlock', start, end: R.last, loc: loc(start, R.last), body });
}

export function settle() { if (R.cover !== -1) { const at = R.cover; R.cover = -1; fault('js_parse_error', at, at, R.src[at] === '=' ? 'Shorthand property assignments are valid only in destructuring patterns' : 'Redefinition of __proto__ property'); } }

/** In the head of a loop nothing ends the declaration, and it may be what `of` or `in` is asked of. */
export function variables(ctx: number, kind: number, head = false): Node {
	const start = R.ts, declarations: Node[] = [];
	next();
	do {
		const from = R.ts, id = binding(kind === LET ? LETS : kind === CONST ? CONSTS : VARS, ctx & KEPT);
		const definite = R.ts_on && R.tk === BANG && id.type === 'Identifier';
		if (definite) next();
		if (R.tk === QUESTION) unexpected();
		const named = id.end;
		annotated(id);
		const init = eat(EQ) ? assign((ctx & KEPT) | (head ? NO_IN : 0)) : null;
		if (ctx & AMBIENT && init !== null && (kind !== CONST || id.end !== named)) complain('js_parse_error', init.start, undefined, 'Initializers are not allowed in ambient contexts.');
		settle();
		const taken = head && (R.tk === OF || R.tk === IN);
		if (!taken && init === null && !(ctx & AMBIENT) && (kind === CONST || id.type !== 'Identifier')) missing();
		const node: Node = { type: 'VariableDeclarator', start: from, end: R.last, loc: loc(from, R.last), id, init };
		if (definite && R.tools) node.definite = true;
		declarations.push(gives(from, id.end, node));
	} while (eat(COMMA));
	if (!head) semicolon();
	return { type: 'VariableDeclaration', start, end: R.last, loc: loc(start, R.last), declarations, kind: TEXT[kind] };
}

/** In compile mode a statement that is only a type leaves its place, so that comments find the one they stand at. */
const erased = (start: number): Node => ({ type: 'EmptyStatement', start, end: R.last, loc: loc(start, R.last) });

function imports(): Node {
	const start = R.ts, specifiers: Node[] = [];
	let importKind = 'value';
	next();
	if (R.tk === STRING) return finish_import(start, importKind, specifiers, false);
	if (R.ts_on && is_name(R.tk) && (after() === 61 || (R.tk === TYPE && peek(() => { next(); return is_name(R.tk) && after() === 61; })))) {
		if (after() !== 61) { importKind = 'type'; next(); }
		return import_equals(start, importKind, false);
	}
	if (R.tk === TYPE && R.ts_on) {
		const c = after();
		if (c === 123 || c === 42 || (starts_word(c) && !/^\s*from\b/.test(R.src.slice(R.pos, R.pos + 40)))) { importKind = 'type'; next(); }
	}
	const logged = R.refn;
	let gone = false;
	if (is_name(R.tk)) {
		const from = R.ts;
		bind(from, R.name, IMPORTS);
		const local = word();
		specifiers.push({ type: 'ImportDefaultSpecifier', start: from, end: R.last, loc: loc(from, R.last), local });
		if (R.tk !== FROM) { expect(COMMA); if (R.tk !== STAR && R.tk !== LBRACE) unexpected(); }
	}
	if (R.tk === STAR) {
		const from = R.ts;
		next();
		expect(AS);
		if (!is_name(R.tk)) unexpected();
		bind(R.ts, R.name, IMPORTS);
		const local = word();
		specifiers.push({ type: 'ImportNamespaceSpecifier', start: from, end: R.last, loc: loc(from, R.last), local });
	} else if (eat(LBRACE)) {
		while (R.tk !== RBRACE) {
			const from = R.ts;
			let kind = 'value';
			if (only_a_type()) { if (importKind === 'type') unexpected(); next(); kind = 'type'; }
			const at = R.ts, name = R.name, plain = is_name(R.tk), imported = module_name();
			let local = imported;
			if (eat(AS)) {
				if (!is_name(R.tk)) unexpected();
				if (kind === 'value') bind(R.ts, R.name, IMPORTS);
				local = word();
			} else {
				if (!plain) unexpected(at);
				if (kind === 'value') bind(at, name, IMPORTS);
				local = Identifier(at, imported.end, imported.name);
			}
			if (kind === 'value' || R.tools) {
				const node: Node = { type: 'ImportSpecifier', start: from, end: R.last, loc: loc(from, R.last), imported, local };
				if (R.ts_on && R.tools) node.importKind = kind;
				specifiers.push(node);
			} else gone = true;
			if (R.tk !== RBRACE && !another(at)) break;
		}
		expect(RBRACE);
	}
	if (importKind === 'type') {
		R.refn = logged;
		if (specifiers.length > 1 && specifiers[0].type === 'ImportDefaultSpecifier') complain('js_parse_error', start, undefined, 'A type-only import can specify a default import or named bindings, but not both.');
	}
	expect(FROM);
	return finish_import(start, importKind, specifiers, gone);
}
/** `gone`: types were named, and with none of them built the import can be empty. */
function finish_import(start: number, importKind: string, specifiers: Node[], gone: boolean): Node {
	if (R.tk !== STRING) unexpected();
	const source = primary(0);
	const attributes = import_attributes();
	semicolon();
	if (!R.tools && (importKind === 'type' || (gone && specifiers.length === 0))) return erased(start);
	const node: Node = { type: 'ImportDeclaration', start, end: R.last, loc: loc(start, R.last), specifiers, source, attributes };
	gives(start, R.last, node);
	if (R.ts_on && R.tools) { node.importKind = importKind; if (attributes.length === 0) node.attributes = undefined; }
	return node;
}

/** At `type` in a list of names: whether it says something of the next name, or is one. */
function only_a_type(): boolean {
	if (R.tk !== TYPE || !R.ts_on) return false;
	const c = after();
	if (c !== 97) return starts_word(c) || c === 34 || c === 39;
	return peek(() => {
		next();
		if (R.tk !== AS) return true;
		next();
		if (R.tk !== AS) return !is_word(R.tk);
		next();
		return is_word(R.tk);
	}) === true;
}
function import_equals(start: number, importKind: string, isExport: boolean): Node {
	if (!is_name(R.tk)) unexpected();
	bind(R.ts, R.name, IMPORTS);
	const id = word();
	expect(EQ);
	const from = R.ts;
	let moduleReference: Node;
	if (names[R.name] === 'require' && is_name(R.tk) && after() === 40) {
		next(); next();
		if (R.tk !== STRING) unexpected();
		const expression = primary(0);
		expect(RPAREN);
		moduleReference = { ...built('TSExternalModuleReference', from), expression };
	} else {
		if (importKind === 'type') unexpected();
		moduleReference = word();
		while (eat(DOT)) { const left = moduleReference, right = word(); moduleReference = { ...built('TSQualifiedName', from), left, right }; }
	}
	semicolon();
	return gives(id.start, id.end, { ...built('TSImportEqualsDeclaration', start), importKind, isExport, id, moduleReference });
}

function module_name(): Node {
	if (R.tk !== STRING) return word();
	const node = primary(0);
	if (/\p{Surrogate}/u.test(node.value)) complain('js_parse_error', node.start, undefined, 'An export name cannot include a lone surrogate');
	return node;
}
function import_attributes(): Node[] {
	const list: Node[] = [], seen = new Set<string>();
	if (!eat(WITH)) return list;
	expect(LBRACE);
	while (R.tk !== RBRACE) {
		const start = R.ts, key = R.tk === STRING ? primary(0) : word(), name = key.name ?? key.value;
		expect(COLON);
		if (R.tk !== STRING) unexpected();
		const value = primary(0);
		if (seen.has(name)) complain('js_parse_error', start, undefined, `Duplicate attribute key '${name}'`);
		seen.add(name);
		list.push({ type: 'ImportAttribute', start, end: R.last, loc: loc(start, R.last), key, value });
		if (R.tk !== RBRACE && !another(start)) break;
	}
	expect(RBRACE);
	return list;
}
function exports_name(name: string, at: number) {
	if (exported.has(name)) complain('js_parse_error', at, undefined, `Duplicate export '${name}'`);
	exported.set(name, at);
}

function exports_(ctx: number, decorators: Node[] | null = null): Node {
	const start = R.ts;
	next();
	let exportKind = 'value';
	if (R.ts_on) {
		if (R.tk === AT) decorators = decorators_here(ctx);
		if (decorators !== null && !(R.tk === CLASS || R.tk === ABSTRACT || (R.tk === DEFAULT && (after() === 99 || after() === 97)))) unexpected();
		if (R.tk === IMPORT) { next(); const typed = R.tk === TYPE && after() !== 61; if (typed) next(); return import_equals(start, typed ? 'type' : 'value', true); }
		if (eat(EQ)) { const value = expression(ctx & KEPT); semicolon(); return { ...built('TSExportAssignment', start), expression: value }; }
		if (eat(AS)) { expect(NAMESPACE); const id = word(); semicolon(); return { ...built('TSNamespaceExportDeclaration', start), id }; }
		if (R.tk === TYPE && (after() === 123 || after() === 42)) { exportKind = 'type'; next(); }
	}
	const kind = R.tk, kept = R.refn;
	if (kind === STAR) {
		next();
		let name: Node | null = null;
		if (eat(AS)) { name = module_name(); if (exportKind === 'value') exports_name(name.name ?? name.value, name.start); }
		expect(FROM);
		if (R.tk !== STRING) unexpected();
		const source = primary(0), attributes = import_attributes();
		semicolon();
		if (exportKind === 'type' && !R.tools) return only_types(start, NONE);
		const node: Node = { type: 'ExportAllDeclaration', start, end: R.last, loc: loc(start, R.last), exported: name, source, attributes };
		if (R.ts_on && R.tools) { node.exportKind = exportKind; if (attributes.length === 0) node.attributes = undefined; }
		return node;
	}
	if (kind === DEFAULT) {
		exports_name('default', R.ts);
		next();
		const from = R.ts;
		let declaration: Node;
		if (R.ts_on && R.tk === ABSTRACT && follows() === 99) { next(); if (R.tk !== CLASS) unexpected(); declaration = class_('ClassDeclaration', from, ctx, false, true, decorators); }
		else if (R.ts_on && R.tk === INTERFACE && starts_word(follows())) declaration = interface_(from);
		else if (R.tk === FUNCTION) declaration = func('FunctionDeclaration', from, false, false);
		else if (R.tk === ASYNC && function_follows()) { next(); declaration = func('FunctionDeclaration', from, true, false); }
		else if (R.tk === CLASS) declaration = class_('ClassDeclaration', from, ctx, false, false, decorators);
		else { declaration = assign(ctx & KEPT); settle(); semicolon(); }
		const node: Node = { type: 'ExportDefaultDeclaration', start, end: R.last, loc: loc(start, R.last), declaration };
		if (typed_at === from) { exported.delete('default'); if (!R.tools) return only_types(start, NONE); }
		if (R.ts_on && R.tools) node.exportKind = 'value';
		return node;
	}
	if (kind === LBRACE) {
		const specifiers: Node[] = [], logged = R.refn, locals: number[] = [];
		let wrong = -1, gone = false;
		next();
		while (R.tk !== RBRACE) {
			const from = R.ts, typed = only_a_type();
			if (typed) { if (exportKind === 'type') unexpected(); next(); }
			const at = R.ts, name = R.name, usable = is_name(R.tk), local = module_name(), types = typed || exportKind === 'type';
			if (types) gone = true;
			else if (usable) { locals.push(R.refn); refer(at, name); stands(local); } else if (wrong === -1) wrong = at;
			const named = eat(AS) ? module_name() : local.type === 'Literal' ? local : Identifier(at, local.end, local.name);
			if (!types) exports_name(named.name ?? named.value, named.start);
			if (!types || R.tools) specifiers.push({ type: 'ExportSpecifier', start: from, end: R.last, loc: loc(from, R.last), local, exported: named });
			if (R.ts_on && R.tools) specifiers[specifiers.length - 1].exportKind = typed ? 'type' : 'value';
			if (R.tk !== RBRACE && !another(at)) break;
		}
		expect(RBRACE);
		if (eat(FROM)) {
			if (R.tk !== STRING) unexpected();
			R.refn = logged;
			const source = primary(0), attributes = import_attributes();
			semicolon();
			if (gone && !R.tools && specifiers.length === 0) return only_types(start, NONE);
			return Exported(start, null, specifiers, source, attributes, exportKind);
		}
		if (wrong !== -1) unexpected(wrong);
		exported_names.push(...locals);
		semicolon();
		if (R.ts_on && !R.tools && specifiers.length === 0) return only_types(start, NONE);
		return Exported(start, null, specifiers, null, [], exportKind);
	}
	const scope = R.scope, from = R.ts;
	let declaration: Node | null = null;
	if (kind === CLASS) declaration = class_('ClassDeclaration', from, ctx, true, false, decorators);
	else if (R.ts_on && is_word(kind)) declaration = typed_statement(ctx, false, decorators);
	if (declaration === null) {
		if (kind !== LET && kind !== CONST && kind !== VAR && kind !== FUNCTION && !(kind === ASYNC && function_follows())) unexpected();
		declaration = statement(ctx, false, false);
	}
	if (typed_at === from) {
		if (!R.tools) return only_types(start, NONE);
		if (declaration.type === 'TSInterfaceDeclaration' || declaration.type === 'TSTypeAliasDeclaration' || declaration.declare) exportKind = 'type';
		return only_types(start, Exported(start, declaration, [], null, [], exportKind));
	}
	for (let i = kept; i < R.refn; i += 4) if (R.refs[i + 3] & DECLARES && R.refs[i + 2] === scope && (R.refs[i + 3] >> 8 === 0 || R.refs[i + 3] >> 8 === scope)) exports_name(names[R.refs[i + 1]], R.refs[i]);
	return Exported(start, declaration, []);
}
function Exported(start: number, declaration: Node | null, specifiers: Node[], source: Node | null = null, attributes: Node[] = [], exportKind = 'value'): Node {
	const node: Node = { type: 'ExportNamedDeclaration', start, end: R.last, loc: loc(start, R.last), declaration, specifiers, source, attributes };
	if (R.ts_on && R.tools) { node.exportKind = exportKind; if (attributes.length === 0) node.attributes = undefined; }
	return node;
}

/** Where the last statement that is only types began. In compile mode it leaves its place. */
let typed_at = -1;
function only_types(start: number, node: Node): Node {
	typed_at = start;
	return R.tools ? node : erased(start);
}
function again_from(start: number, node: Node): Node {
	node.start = start;
	node.loc = loc(start, node.end);
	return node;
}

/** A statement that TypeScript adds, or null. Each begins with a word that is a name elsewhere. */
function typed_statement(ctx: number, top: boolean, decorators: Node[] | null = null): Node | null {
	const start = R.ts, c = follows(), word_next = starts_word(c);
	switch (R.tk) {
		case TYPE: return word_next && !/^\s*(in|instanceof)\b/.test(R.src.slice(R.pos, R.pos + 40)) ? alias() : null;
		case INTERFACE: return word_next ? interface_(start) : null;
		case ENUM: return enum_(ctx, start, false);
		case ABSTRACT:
			if (c !== 99 && c !== 105) return null;
			next();
			if (R.tk === INTERFACE) { const node = interface_(start); if (R.tools) node.abstract = true; return node; }
			if (R.tk !== CLASS) unexpected();
			return class_('ClassDeclaration', start, ctx, true, true, decorators);
		case NAMESPACE: case MODULE: {
			if (!word_next && !(R.tk === MODULE && (c === 34 || c === 39))) return null;
			next();
			return namespace(ctx, start);
		}
		case GLOBAL: return c === 123 || ctx & AMBIENT ? namespace(ctx, start) : null;
		case DECLARE: {
			if (!word_next) return null;
			const logged = R.refn;
			next();
			if (!is_word(R.tk) || R.tk === DECLARE) unexpected();
			let node = typed_statement(ctx | AMBIENT, top);
			if (node === null) {
				if (![LET, CONST, VAR, FUNCTION, CLASS, ASYNC].includes(R.tk)) unexpected();
				node = statement(ctx | AMBIENT, false, false);
			}
			// its names are somebody else's to define
			R.refn = logged;
			if (R.tools) { again_from(start, node); node.declare = true; }
			return only_types(start, node);
		}
	}
	return null;
}
function decorated(ctx: number, top: boolean): Node {
	const list = decorators_here(ctx), start = list[0].start;
	if (R.tk === EXPORT && top) return exports_(ctx, list);
	const abstract = eat(ABSTRACT);
	if (R.tk !== CLASS) unexpected();
	return class_('ClassDeclaration', start, ctx, true, abstract, list);
}
function enum_(ctx: number, start: number, constant: boolean): Node {
	const logged = R.refn, list: Node[] = [];
	next();
	if (!is_name(R.tk)) unexpected();
	const id = word();
	expect(LBRACE);
	while (R.tk !== RBRACE) {
		const from = R.ts, name = R.tk === STRING ? primary(0) : word(), initializer = eat(EQ) ? assign(ctx & KEPT) : null;
		const member: Node = { ...built('TSEnumMember', from), id: name };
		if (initializer) member.initializer = initializer;
		list.push(member);
		if (R.tk !== RBRACE && !another(from)) break;
	}
	expect(RBRACE);
	R.refn = logged;
	feature(start, R.last, 'enums');
	const node: Node = { ...built('TSEnumDeclaration', start), id, members: list };
	if (constant) node.const = true;
	return only_types(start, node);
}
function namespace(ctx: number, start: number): Node {
	const logged = R.refn, global = R.tk === GLOBAL;
	if (R.tk !== STRING && !is_name(R.tk)) unexpected();
	const id = R.tk === STRING ? primary(0) : word();
	let body: Node | undefined, value = false;
	if (id.type !== 'Literal' && !global && R.tk === DOT) { next(); body = namespace(ctx, R.ts); }
	else if ((id.type === 'Literal' || global) && R.tk !== LBRACE) semicolon();
	else {
		const from = R.ts, scope = open(FUNCTION_SCOPE), list: Node[] = [], around = exported;
		exported = new Map();
		braced(() => {
			const node = statement(ctx & (KEPT | AMBIENT), true, false);
			if (typed_at !== node.start) value = true;
			list.push(node);
		});
		close(scope);
		exported = around;
		body = { ...built('TSModuleBlock', from), body: list };
	}
	R.refn = logged;
	if (value) feature(start, R.last, 'namespaces with non-type nodes');
	const node: Node = { ...built('TSModuleDeclaration', start), id };
	if (body) node.body = body;
	if (global) node.global = true;
	return only_types(start, node);
}

function alias(): Node {
	const start = R.ts;
	next();
	if (!is_name(R.tk)) unexpected();
	const id = word(), typed = R.tk === LT ? type_parameters('in out') : null;
	expect(EQ);
	const typeAnnotation = type();
	semicolon();
	const node: Node = { ...built('TSTypeAliasDeclaration', start), id, typeAnnotation };
	if (typed && R.tools) node.typeParameters = typed;
	return only_types(start, node);
}
function heritage_list(): Node[] {
	const list: Node[] = [];
	do {
		const from = R.ts, expression = entity(), args = R.tk === LT ? type_arguments() : null;
		if (!R.tools) continue;
		const base: Node = { ...built('TSExpressionWithTypeArguments', from), expression };
		if (args) base.typeParameters = args;
		list.push(base);
	} while (eat(COMMA));
	return list;
}
function interface_(start: number): Node {
	next();
	if (!is_name(R.tk)) unexpected();
	const id = word(), typed = R.tk === LT ? type_parameters('in out') : null, bases = eat(EXTENDS) ? heritage_list() : null;
	const from = R.ts, list = members(), body = { ...built('TSInterfaceBody', from), body: list };
	const node: Node = { ...built('TSInterfaceDeclaration', start), id, body };
	if (typed) node.typeParameters = typed;
	if (bases) node.extends = bases;
	return only_types(start, node);
}
