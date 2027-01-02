import type { Node } from './tree.ts';
import { declared_twice } from './scopes.ts';

export const R = {
	src: '', end: 0, pos: 0,
	tk: 0, ts: 0, te: 0, nl: false, last: 0,
	name: 0, value: '',
	head: -1,
	ts_on: false, tools: false, recover: false, lines_on: true,
	trying: 0,
	/** A statement that could not be read is read again with this on: what is missing counts as there, and a block ends where its lines do. */
	mend: false, missed: -1, misses: 0,
	fault: null as Fault | null,
	/** Where the last parenthesized expression ended, and the first `{ a = 1 }` that only a pattern can hold. */
	group: -1, cover: -1,
	/** In an `{#each}`: the `as` that is the block's own, and the last one read as a cast, with its end. */
	stop: -1, cast: -1, cast_end: -1,
	has: 0,
	/** The first `await` or `yield` since the last parenthesis opened: an arrow's parameters cannot hold one. */
	waited: -1,
	/** [name, start of its statement, whether that is a loop], and where the function's own begin. */
	labels: [] as number[], labels_from: 0,
	klass: null as Klass | null,
	/** TypeScript that is more than types, which a compiler would have to turn into something. */
	feature: null as Fault | null,
	refs: new Int32Array(1 << 12), refn: 0,
	scopes: new Int32Array(1 << 10), scopen: 0, scope: 0,
	// these hold nodes, so each parse has its own
	nodes: [] as (Node | null)[], givers: [] as (Node | null)[], owners: [] as (Node | null)[],
	/** Whether the source has line breaks other than `\n`: a comment ends at them, though no line is counted. */
	odd_breaks: false,
	line: 0, lines: [0] as number[], close_from: 0, close_at: -1,
	comments: [] as Comment[],
	warnings: [] as Fault[],
	busy: false
};

/** The private names a class declares, and those used in it: [name, position]. */
export interface Klass { names: Map<number, string>; used: number[] }
export interface Fault { code: string; start: number; end: number; value: string }
export interface Position { line: number; column: number; character?: number }
export interface Comment { type: 'Line' | 'Block'; value: string; start: number; end: number; loc?: { start: Position; end: Position } }

export const FAULT = { toString: () => 'a fault' };

export function note(code: string, start: number, end = start, value = '') {
	if (R.trying !== 0 || R.fault !== null) return;
	// a name declared twice is told from the log, and it comes first if it stands first
	const twice = declared_twice();
	R.fault = twice !== null && twice.start < start ? twice : { code, start, end, value };
}
export function fault(code: string, start: number, end = start, value = ''): never {
	note(code, start, end, value);
	throw FAULT;
}
/** Comes back only while mending, as if nothing were wrong, and not for ever at one place. */
export function complain(code: string, start: number, end = start, value = '') {
	note(code, start, end, value);
	if (!R.mend || R.trying !== 0) throw FAULT;
	if (R.missed !== R.pos) { R.missed = R.pos; R.misses = 0; }
	if (++R.misses > 32) throw FAULT;
}
export function unexpected(at = R.ts): never {
	return at >= R.end ? fault('unexpected_eof', R.end) : fault('js_parse_error', at, at, 'Unexpected token');
}

const SOFT = 'abstract accessor arguments as asserts async declare eval from get global infer is keyof module namespace of out override readonly satisfies set type unique';
const HARD = 'let static implements interface package private protected public yield await break case catch class const continue debugger default delete do else enum export extends false finally for function if import in instanceof new null return super switch this throw true try typeof var void while with';
const WORDS = ['', ...SOFT.split(' '), ...HARD.split(' ')];
const word = (text: string) => WORDS.indexOf(text);
export const LAST_SOFT = word('unique'), LAST_WORD = WORDS.length - 1;
export const ARGUMENTS = word('arguments'), EVAL = word('eval'), GET = word('get'), OF = word('of'), SET = word('set'), AS = word('as'), ASYNC = word('async'), FROM = word('from'), KEYOF = word('keyof'), ABSTRACT = word('abstract'), DECLARE = word('declare'), ENUM = word('enum'), GLOBAL = word('global'), MODULE = word('module'), NAMESPACE = word('namespace'), OVERRIDE = word('override'), OUT = word('out'), IMPLEMENTS = word('implements'), HIDDEN = word('private'), PUBLIC = word('public'), PROTECTED = word('protected'), READONLY = word('readonly'), SATISFIES = word('satisfies'), TYPE = word('type'), UNIQUE = word('unique'), INFER = word('infer'), IS = word('is'), ASSERTS = word('asserts');
export const BREAK = word('break'), CASE = word('case'), CATCH = word('catch'), CLASS = word('class'), CONTINUE = word('continue'), DEBUGGER = word('debugger'), DEFAULT = word('default'), DO = word('do'), FINALLY = word('finally'), FOR = word('for'), STATIC = word('static'), SUPER = word('super'), SWITCH = word('switch'), THROW = word('throw'), TRY = word('try'), WHILE = word('while'), WITH = word('with'), YIELD = word('yield');
export const LET = word('let'), INTERFACE = word('interface'), AWAIT = word('await'), CONST = word('const'), DELETE = word('delete'), ELSE = word('else'), EXPORT = word('export'), EXTENDS = word('extends'), FALSE = word('false'), FUNCTION = word('function'), IF = word('if'), IMPORT = word('import'), IN = word('in'), INSTANCEOF = word('instanceof'), NEW = word('new'), NULL = word('null'), RETURN = word('return'), THIS = word('this'), TRUE = word('true'), TYPEOF = word('typeof'), VAR = word('var'), VOID = word('void');

/** `ESCAPED` is a keyword written with an escape: a property's name, and nothing else. */
export const EOF = 0, NAME = 100, ESCAPED = 101;
let kind = ESCAPED + 1;
export const TEXT: string[] = [...WORDS];
const sign = (text: string) => { TEXT[kind] = text; return kind++; };
export const NUMBER = kind++, STRING = kind++, TEMPLATE = kind++, PRIVATE = kind++, AT = kind++;
export const LBRACE = sign('{'), RBRACE = sign('}'), LPAREN = sign('('), RPAREN = sign(')'), LBRACK = sign('['), RBRACK = sign(']'), SEMI = sign(';'), COMMA = sign(','), COLON = sign(':'), QUESTION = sign('?'), QDOT = sign('?.'), DOT = sign('.'), ELLIPSIS = sign('...'), ARROW = sign('=>');
export const EQ = sign('='), ADD_EQ = sign('+='), SUB_EQ = sign('-='), MUL_EQ = sign('*='), DIV_EQ = sign('/='), MOD_EQ = sign('%='), EXP_EQ = sign('**='), SHL_EQ = sign('<<='), SHR_EQ = sign('>>='), USHR_EQ = sign('>>>='), AND_EQ = sign('&='), OR_EQ = sign('|='), XOR_EQ = sign('^='), LAND_EQ = sign('&&='), LOR_EQ = sign('||='), NULLISH_EQ = sign('??=');
export const NULLISH = sign('??'), LOR = sign('||'), LAND = sign('&&'), OR = sign('|'), XOR = sign('^'), AND = sign('&'), EQ2 = sign('=='), NE2 = sign('!='), EQ3 = sign('==='), NE3 = sign('!=='), LT = sign('<'), GT = sign('>'), LE = sign('<='), GE = sign('>='), SHL = sign('<<'), SHR = sign('>>'), USHR = sign('>>>'), PLUS = sign('+'), MINUS = sign('-'), STAR = sign('*'), SLASH = sign('/'), MOD = sign('%'), EXP = sign('**'), BANG = sign('!'), TILDE = sign('~'), INC = sign('++'), DEC = sign('--');

export const PREC = new Uint8Array(256);
[[NULLISH, LOR], [LAND], [OR], [XOR], [AND], [EQ2, NE2, EQ3, NE3], [LT, GT, LE, GE, IN, INSTANCEOF, AS, SATISFIES], [SHL, SHR, USHR], [PLUS, MINUS], [STAR, SLASH, MOD], [EXP]].forEach((kinds, i) => kinds.forEach((k) => (PREC[k] = i + 1)));

const START = 1, PART = 2, DIGIT = 4, HEX = 8;
const LETTERS = new Uint8Array(128);
const ONE = new Uint8Array(128);
for (let c = 0; c < 128; c++) {
	const char = String.fromCharCode(c);
	LETTERS[c] = (/[a-z$_]/i.test(char) ? START | PART : 0) | (/\d/.test(char) ? PART | DIGIT : 0) | (/[\da-f]/i.test(char) ? HEX : 0);
}
// `>` is read as itself here and widened where an operator can be: two of them can close two lists of types
for (const k of [LBRACE, RBRACE, LPAREN, RPAREN, LBRACK, RBRACK, SEMI, COMMA, COLON, TILDE, GT]) ONE[TEXT[k].charCodeAt(0)] = k;
ONE[96] = TEMPLATE;
const id_start = /[$_\p{ID_Start}]/u, id_part = /[$\u200c\u200d\p{ID_Continue}]/u, space = /\s/;

export const names: string[] = [];
const hashes: number[] = [];
let slots = new Int32Array(1 << 12);
const PROBES = 24;
/** Words whose hashes were made to collide, so that no input makes the table slow. */
let crowded: Map<string, number> | null = null;

function hash(text: string): number {
	let h = 0;
	for (let i = 0; i < text.length; i++) h = (Math.imul(h, 31) + text.charCodeAt(i)) | 0;
	return h ^ (h >>> 15);
}
function add(text: string, h: number, slot: number): number {
	const id = names.length;
	names.push(text);
	hashes.push(h);
	slots[slot] = id;
	if (id * 2 > slots.length) fill(slots.length * 2);
	return id;
}
function fill(size: number) {
	if (slots.length === size) slots.fill(0);
	else slots = new Int32Array(size);
	const mask = size - 1;
	for (let id = 1; id < names.length; id++) {
		let slot = hashes[id] & mask, n = 0;
		while (slots[slot] !== 0 && n++ < PROBES) slot = (slot + 1) & mask;
		if (n <= PROBES) slots[slot] = id;
		else (crowded ??= new Map()).set(names[id], id);
	}
}
for (const text of WORDS) { names.push(text); hashes.push(hash(text)); }
fill(slots.length);
const FRESH = slots.slice();
export function reset_names() {
	names.length = hashes.length = WORDS.length;
	crowded = null;
	if (slots.length === FRESH.length) slots.set(FRESH);
	else slots = FRESH.slice();
}
export function park_names() {
	const reader = { ...R }, words = names.slice(), numbers = hashes.slice(), table = slots, rest = crowded;
	R.refs = new Int32Array(1 << 12);
	R.scopes = new Int32Array(1 << 10);
	slots = FRESH.slice();
	return () => {
		Object.assign(R, reader);
		names.length = hashes.length = 0;
		for (const one of words) names.push(one);
		for (const one of numbers) hashes.push(one);
		slots = table;
		crowded = rest;
	};
}
function number(start: number, end: number, h: number): number {
	h ^= h >>> 15;
	const mask = slots.length - 1, n = end - start;
	let slot = h & mask;
	for (let probe = 0; probe <= PROBES; probe++, slot = (slot + 1) & mask) {
		const id = slots[slot];
		if (id === 0) return add(R.src.slice(start, end), h, slot);
		if (hashes[id] !== h) continue;
		const text = names[id];
		if (text.length !== n) continue;
		let i = 0;
		while (i < n && text.charCodeAt(i) === R.src.charCodeAt(start + i)) i++;
		if (i === n) return id;
	}
	const text = R.src.slice(start, end);
	crowded ??= new Map();
	let id = crowded.get(text);
	if (id === undefined) { id = names.length; names.push(text); hashes.push(h); crowded.set(text, id); }
	return id;
}

export function read_lines() {
	R.lines = [0];
	R.odd_breaks = /[\r\u2028\u2029]/.test(R.src);
	R.line = R.close_from = 0;
	R.close_at = -1;
	for (let i = R.src.indexOf('\n'); i !== -1; i = R.src.indexOf('\n', i + 1)) R.lines.push(i + 1);
}
export function position(at: number): Position {
	const lines = R.lines;
	let line = R.line;
	if (lines[line] > at || (line + 8 < lines.length && lines[line + 8] <= at)) {
		let low = 0, high = lines.length - 1;
		while (low < high) { const mid = (low + high + 1) >> 1; if (lines[mid] <= at) low = mid; else high = mid - 1; }
		line = low;
	}
	while (line + 1 < lines.length && lines[line + 1] <= at) line++;
	R.line = line;
	return { line: line + 1, column: at - lines[line] };
}
export const loc = (start: number, end: number): { start: Position; end: Position } | undefined => {
	if (!R.lines_on) return undefined;
	const from = position(start);
	return { start: from, end: position(end) };
};
export const with_character = (at: number): Position => { const p = position(at); return { line: p.line, column: p.column, character: at }; };

export function line_end(at: number): number {
	position(at);
	const after = R.lines[R.line + 1];
	return after === undefined ? R.src.length : after - 1;
}
/** The next close of a comment. Kept until it is passed, so that many openings without one cost one search. */
export function comment_end(at: number): number {
	if (at < R.close_from || at > R.close_at) {
		const found = R.src.indexOf('*/', at);
		R.close_from = at;
		R.close_at = found === -1 ? Infinity : found;
	}
	return R.close_at;
}

/** How far the line of a place is indented. */
export function margin(at: number): number {
	position(at);
	const from = R.lines[R.line], most = from + 400;
	let p = from, c = 0;
	while (p < most && ((c = R.src.charCodeAt(p)) === 32 || c === 9)) p++;
	return p - from;
}

export const is_space = (c: number) => c === 32 || (c <= 13 && c >= 9) || (c >= 160 && space.test(String.fromCharCode(c)));
export const here = (text: string) => R.src.startsWith(text, R.pos) && R.pos + text.length <= R.end;
export function skip(text: string): boolean { if (!here(text)) return false; R.pos += text.length; return true; }
export function need(text: string) { if (!skip(text)) fault('expected_token', R.pos, R.pos, text); }
export function spaces() { while (R.pos < R.end && is_space(R.src.charCodeAt(R.pos))) R.pos++; }
export const starts_word = (c: number) => (c < 128 ? (LETTERS[c] & START) !== 0 : c > 127);

function comment(type: 'Line' | 'Block', start: number, end: number) {
	let value = R.src.slice(start + 2, type === 'Line' ? end : end - 2);
	if (type === 'Block' && value.includes('\n')) {
		const a = R.src.lastIndexOf('\n', start - 1) + 1;
		let b = a;
		while (R.src[b] === ' ' || R.src[b] === '\t') b++;
		if (b > a) value = value.replace(new RegExp(`^${R.src.slice(a, b)}`, 'gm'), '');
	}
	R.comments.push({ type, value, start, end, loc: loc(start, end) });
}

export function next() {
	const src = R.src, end = R.end;
	let pos = R.pos, c = 0;
	R.last = R.te;
	R.nl = false;
	for (;;) {
		if (pos >= end) { R.ts = R.te = R.pos = end; R.tk = EOF; return; }
		c = src.charCodeAt(pos);
		if (c === 32 || c === 9) pos++;
		else if (c === 10 || c === 13) { R.nl = true; pos++; }
		else if (c === 47 && src.charCodeAt(pos + 1) === 47) {
			let stop = Math.min(line_end(pos), end);
			if (R.odd_breaks) for (let i = pos; i < stop; i++) { const b = src.charCodeAt(i); if (b === 13 || b === 0x2028 || b === 0x2029) stop = i; }
			comment('Line', pos, stop);
			pos = stop;
		} else if (c === 47 && src.charCodeAt(pos + 1) === 42) {
			const stop = comment_end(pos + 2);
			if (stop + 2 > end) fault('js_parse_error', pos, pos, 'Unterminated comment');
			comment('Block', pos, stop + 2);
			if (R.odd_breaks ? /[\n\r\u2028\u2029]/.test(src.slice(pos, stop)) : src.slice(pos, stop).includes('\n')) R.nl = true;
			pos = stop + 2;
		} else if ((c === 11 || c === 12 || c > 127) && is_space(c)) { if (c === 0x2028 || c === 0x2029) R.nl = true; pos++; }
		else break;
	}
	R.ts = R.pos = pos;
	if (c > 127 || c === 92) return slow_word();
	const klass = LETTERS[c];
	if (klass & START) {
		let p = pos + 1, h = c;
		while (p < end && (c = src.charCodeAt(p)) < 128 && LETTERS[c] & PART) { h = (Math.imul(h, 31) + c) | 0; p++; }
		if (p < end && (c > 127 || c === 92)) return slow_word();
		const id = number(pos, p, h);
		R.name = id;
		R.tk = id <= LAST_WORD ? id : NAME;
		R.te = R.pos = p;
		return;
	}
	const one = ONE[c];
	if (one !== 0) { R.tk = one; R.te = R.pos = pos + 1; return; }
	if (klass & DIGIT) return read_number(c);
	const d = src.charCodeAt(pos + 1), e = src.charCodeAt(pos + 2);
	switch (c) {
		case 34: case 39: return read_string(c);
		case 46: return d >= 48 && d <= 57 ? read_number(c) : d === 46 && e === 46 ? take(ELLIPSIS, 3) : take(DOT, 1);
		case 61: return d === 62 ? take(ARROW, 2) : d === 61 ? (e === 61 ? take(EQ3, 3) : take(EQ2, 2)) : take(EQ, 1);
		case 33: return d === 61 ? (e === 61 ? take(NE3, 3) : take(NE2, 2)) : take(BANG, 1);
		case 60: return d === 60 ? (e === 61 ? take(SHL_EQ, 3) : take(SHL, 2)) : d === 61 ? take(LE, 2) : take(LT, 1);
		case 43: return d === 43 ? take(INC, 2) : d === 61 ? take(ADD_EQ, 2) : take(PLUS, 1);
		case 45: return d === 45 ? take(DEC, 2) : d === 61 ? take(SUB_EQ, 2) : take(MINUS, 1);
		case 42: return d === 42 ? (e === 61 ? take(EXP_EQ, 3) : take(EXP, 2)) : d === 61 ? take(MUL_EQ, 2) : take(STAR, 1);
		case 47: return d === 61 ? take(DIV_EQ, 2) : take(SLASH, 1);
		case 37: return d === 61 ? take(MOD_EQ, 2) : take(MOD, 1);
		case 38: return d === 38 ? (e === 61 ? take(LAND_EQ, 3) : take(LAND, 2)) : d === 61 ? take(AND_EQ, 2) : take(AND, 1);
		case 124: return d === 124 ? (e === 61 ? take(LOR_EQ, 3) : take(LOR, 2)) : d === 61 ? take(OR_EQ, 2) : take(OR, 1);
		case 94: return d === 61 ? take(XOR_EQ, 2) : take(XOR, 1);
		case 63: return d === 63 ? (e === 61 ? take(NULLISH_EQ, 3) : take(NULLISH, 2)) : d === 46 && !(e >= 48 && e <= 57) ? take(QDOT, 2) : take(QUESTION, 1);
	}
	if (c === 35) {
		const d = pos + 1 < end ? src.charCodeAt(pos + 1) : 0;
		if (d !== 92 && !starts_word(d)) fault('js_parse_error', pos, pos, "Unexpected character '#'");
		R.name = spelled_word(pos + 1);
		R.tk = PRIVATE;
		return;
	}
	if (c === 64 && R.ts_on) return take(AT, 1);
	fault('js_parse_error', pos, pos, `Unexpected character '${src[pos]}'`);
}
function take(kind: number, length: number) { R.tk = kind; R.te = R.pos = R.ts + length; }

export function word_end(pos: number): number {
	const src = R.src, start = pos;
	while (pos < R.end) {
		const code = src.codePointAt(pos)!;
		if (!(pos === start ? id_start : id_part).test(String.fromCodePoint(code))) break;
		pos += code > 0xffff ? 2 : 1;
	}
	return pos === start ? -1 : pos;
}
/** The number of a word that does not stand in the source as it is spelled. */
function number_of(text: string): number {
	const src = R.src;
	R.src = text;
	try { return number_at(0, text.length); } finally { R.src = src; }
}
export function number_at(start: number, end: number): number {
	let h = 0;
	for (let i = start; i < end; i++) h = (Math.imul(h, 31) + R.src.charCodeAt(i)) | 0;
	return number(start, end, h);
}
/** A word with letters beyond ASCII or with escapes in it. */
function spelled_word(from: number): number {
	const src = R.src;
	let p = from, text = '', kept = from;
	for (;;) {
		const code = p < R.end ? src.codePointAt(p)! : 0;
		if (code === 92) {
			const at = p;
			coded.lastIndex = p + 1;
			const found = coded.exec(src), value = found === null || found[1] !== undefined ? -1 : parseInt(found[2] ?? found[3], 16);
			if (value < 0 || value > 0x10ffff || !(at === from ? id_start : id_part).test(String.fromCodePoint(value))) fault('js_parse_error', at, at, 'Invalid Unicode escape');
			text += src.slice(kept, p) + String.fromCodePoint(value);
			p = kept = p + 1 + found![0].length;
		} else if (code !== 0 && (p === from ? id_start : id_part).test(String.fromCodePoint(code))) p += code > 0xffff ? 2 : 1;
		else break;
	}
	if (p === from) fault('js_parse_error', p, p, `Unexpected character '${String.fromCodePoint(src.codePointAt(p)!)}'`);
	R.te = R.pos = p;
	return kept === from ? number_at(from, p) : number_of(text + src.slice(kept, p));
}
function slow_word() {
	R.name = spelled_word(R.pos);
	const plain = R.te - R.ts === names[R.name].length;
	R.tk = R.name > LAST_WORD ? NAME : plain ? R.name : R.name <= LAST_SOFT ? NAME : ESCAPED;
}

const whole_number = /0[xX][\da-fA-F]+(?:_[\da-fA-F]+)*n?|0[oO][0-7]+(?:_[0-7]+)*n?|0[bB][01]+(?:_[01]+)*n?|(?:0|[1-9]\d*(?:_\d+)*)n|(?:(?:0|[1-9]\d*(?:_\d+)*)(?:\.(?:\d+(?:_\d+)*)?)?|\.\d+(?:_\d+)*)(?:[eE][+-]?\d+(?:_\d+)*)?/y;
function read_number(c: number) {
	let p = R.pos + 1;
	const src = R.src;
	if (c !== 46 && c !== 48) while (p < R.end && src.charCodeAt(p) >= 48 && src.charCodeAt(p) <= 57) p++;
	const d = p < R.end ? src.charCodeAt(p) : 0;
	if (c === 46 || d === 46 || (d < 128 ? LETTERS[d] & PART || d === 92 : id_start.test(src[p]))) {
		whole_number.lastIndex = R.pos;
		const found = whole_number.exec(src);
		p = found ? R.pos + found[0].length : p;
		if (!found || (p < R.end && /[$_\d\\\p{ID_Start}]/u.test(String.fromCodePoint(src.codePointAt(p)!)))) fault('js_parse_error', p, p, 'Invalid number');
	}
	R.tk = NUMBER;
	R.te = R.pos = p;
}

/** The token that began as a division is a regular expression after all. */
export function read_regex(): { pattern: string; flags: string } {
	const src = R.src, start = R.ts;
	let p = start + 1;
	for (let inside = false; ; p++) {
		const c = p < R.end ? src.charCodeAt(p) : 10;
		if (c === 10 || c === 13 || c === 0x2028 || c === 0x2029) fault('js_parse_error', start, start, 'Unterminated regular expression');
		if (c === 92) { const d = src.charCodeAt(p + 1); if (d !== 10 && d !== 13 && d !== 0x2028 && d !== 0x2029) p++; }
		else if (c === 91) inside = true;
		else if (c === 93) inside = false;
		else if (c === 47 && !inside) break;
	}
	const pattern = src.slice(start + 1, p), from = ++p;
	while (p < R.end && (src.charCodeAt(p) < 128 ? LETTERS[src.charCodeAt(p)] & PART || src.charCodeAt(p) === 92 : id_part.test(src[p]))) p++;
	const flags = src.slice(from, p);
	if (!/^(?!.*(.).*\1)(?!.*u.*v|.*v.*u)[dgimsuvy]*$/.test(flags)) fault('js_parse_error', start, start, 'Invalid regular expression flag');
	R.te = R.pos = p;
	return { pattern, flags };
}
/** An engine that does not know all of the language cannot say what is wrong: its refusal counts for nothing. */
const knows_all = ['(?<a>x)|(?<a>y)', '(?i:a)'].every((one) => { try { new RegExp(one); new RegExp('[a--b]', 'v'); return true; } catch { return false; } });
export function regex(pattern: string, flags: string): RegExp | null {
	try { return new RegExp(pattern, flags); } catch (error: any) {
		if (knows_all) fault('js_parse_error', R.ts, R.ts, error.message);
		return null;
	}
}

function read_string(quote: number) {
	const src = R.src, end = R.end;
	let p = R.pos + 1, from = p, out = '';
	for (; ; p++) {
		const c = p < end ? src.charCodeAt(p) : 10;
		if (c === quote) break;
		if (c === 10 || c === 13) { complain('js_parse_error', R.ts, R.ts, 'Unterminated string constant'); break; }
		if (c === 92) { out += src.slice(from, p); R.pos = p; out += escape(); from = R.pos; p = from - 1; }
	}
	R.value = out === '' ? src.slice(from, p) : out + src.slice(from, p);
	R.tk = STRING;
	R.te = R.pos = Math.min(p + 1, src.charCodeAt(p) === quote ? end : p);
}
const SIMPLE: Record<string, string> = { n: '\n', r: '\r', t: '\t', b: '\b', v: '\v', f: '\f', '\n': '', '\u2028': '', '\u2029': '' };
const coded = /x([\da-fA-F]{2})|u(?:([\da-fA-F]{4})|\{([\da-fA-F]+)\})/y;
/** In a template under a tag a bad escape is no fault: null. */
function escape(tagged = false): string | null {
	const at = R.pos, char = R.src[at + 1] ?? '';
	if (at + 1 >= R.end) { R.pos = R.end; return ''; }
	if (char === 'x' || char === 'u') {
		coded.lastIndex = at + 1;
		const found = coded.exec(R.src);
		const code = found ? parseInt(found[1] ?? found[2] ?? found[3], 16) : -1;
		if (code < 0 || code > 0x10ffff) { if (tagged) { R.pos = at + 2; return null; } fault('js_parse_error', at, at, 'Bad character escape sequence'); }
		R.pos = at + 1 + found![0].length;
		return String.fromCodePoint(code);
	}
	if (char === '\r') { R.pos = at + (R.src[at + 2] === '\n' ? 3 : 2); return ''; }
	if (char >= '0' && char <= '9') {
		if (char !== '0' || /\d/.test(R.src[at + 2] ?? '')) { if (tagged) { R.pos = at + 2; return null; } fault('js_parse_error', at, at, 'Octal literal in strict mode'); }
		R.pos = at + 2;
		return '\0';
	}
	const whole = String.fromCodePoint(R.src.codePointAt(at + 1)!);
	R.pos = at + 1 + whole.length;
	return SIMPLE[char] ?? whole;
}
/** A template reads every line break as `\n`, but not one that is spelled as an escape. */
const breaks = (text: string) => (R.odd_breaks && text.includes('\r') ? text.replace(/\r\n?/g, '\n') : text);
export function read_chunk(tagged: boolean): { raw: string; cooked: string | null } {
	const src = R.src, start = R.pos;
	let from = start, out = '', p = start, bad = false;
	for (; ; p++) {
		if (p >= R.end) fault('js_parse_error', start, start, 'Unterminated template');
		const c = src.charCodeAt(p);
		if (c === 96 || (c === 36 && src.charCodeAt(p + 1) === 123)) break;
		if (c === 92) { out += breaks(src.slice(from, p)); R.pos = p; const one = escape(tagged); if (one === null) bad = true; else out += one; from = R.pos; p = from - 1; }
	}
	R.pos = p;
	const raw = breaks(src.slice(start, p));
	return { raw, cooked: bad ? null : from === start ? raw : out + breaks(src.slice(from, p)) };
}

export function widen() {
	const { src, ts } = R;
	let n = 1;
	while (n < 3 && src.charCodeAt(ts + n) === 62) n++;
	const assigns = src.charCodeAt(ts + n) === 61;
	take([GT, SHR, USHR, GE, SHR_EQ, USHR_EQ][n - 1 + (assigns ? 3 : 0)], n + (assigns ? 1 : 0));
}

export function after(): number {
	const src = R.src;
	let p = R.pos;
	while (p < R.end) {
		const c = src.charCodeAt(p);
		if (is_space(c)) p++;
		else if (c === 47 && (src.charCodeAt(p + 1) === 47 || src.charCodeAt(p + 1) === 42)) {
			p = src.charCodeAt(p + 1) === 47 ? line_end(p) : comment_end(p + 2) + 2;
		} else return c;
	}
	return 0;
}

export function follows(): number {
	let p = R.pos;
	while (R.src.charCodeAt(p) === 32 || R.src.charCodeAt(p) === 9) p++;
	const c = R.src.charCodeAt(p);
	return p >= R.end || c === 10 || c === 13 || c === 0x2028 || c === 0x2029 ? 0 : c === 47 ? after() : c;
}

export interface Held { pos: number; tk: number; ts: number; te: number; nl: boolean; last: number; name: number; value: string; refn: number; scopen: number; scope: number; comments: number; group: number; cover: number; has: number; waited: number; labels: number; labels_from: number; klass: Klass | null; used: number; feature: Fault | null }
export const hold = (): Held => ({ pos: R.pos, tk: R.tk, ts: R.ts, te: R.te, nl: R.nl, last: R.last, name: R.name, value: R.value, refn: R.refn, scopen: R.scopen, scope: R.scope, comments: R.comments.length, group: R.group, cover: R.cover, has: R.has, waited: R.waited, labels: R.labels.length, labels_from: R.labels_from, klass: R.klass, used: R.klass === null ? 0 : R.klass.used.length, feature: R.feature });
export function put_back(h: Held) {
	R.pos = h.pos; R.tk = h.tk; R.ts = h.ts; R.te = h.te; R.nl = h.nl; R.last = h.last; R.name = h.name; R.value = h.value;
	R.refn = h.refn; R.scopen = h.scopen; R.scope = h.scope; R.comments.length = h.comments; R.group = h.group; R.cover = h.cover; R.has = h.has;
	R.waited = h.waited; R.labels.length = h.labels; R.labels_from = h.labels_from; R.klass = h.klass; R.feature = h.feature;
	if (h.klass !== null) h.klass.used.length = h.used;
}
export function attempt<T>(read: () => T): T | null {
	const held = hold();
	R.trying++;
	try {
		return read();
	} catch (error) {
		if (error !== FAULT) throw error;
		put_back(held);
		return null;
	} finally {
		R.trying--;
	}
}
