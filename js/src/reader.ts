export const R = {
	src: '', end: 0, pos: 0,
	tk: 0, ts: 0, te: 0, nl: false, last: 0,
	name: 0, value: '',
	head: -1,
	ts_on: false, tools: false, recover: false,
	trying: 0,
	fault: null as Fault | null,
	/** Where the last parenthesized expression ended, and the first `{ a = 1 }` that only a pattern can hold. */
	group: -1, cover: -1,
	/** In an `{#each}`: the `as` that is the block's own, and the last one read as a cast, with its end. */
	stop: -1, cast: -1, cast_end: -1,
	has: 0,
	refs: new Int32Array(1 << 12), refn: 0,
	scopes: new Int32Array(1 << 10), scopen: 0, scope: 0,
	/** Whether the source has line breaks other than `\n`: a comment ends at them, though no line is counted. */
	odd_breaks: false,
	line: 0, lines: [0] as number[], close_from: 0, close_at: -1,
	comments: [] as Comment[],
	warnings: [] as Fault[],
	busy: false
};

export interface Fault { code: string; start: number; end: number; value: string }
export interface Position { line: number; column: number; character?: number }
export interface Comment { type: 'Line' | 'Block'; value: string; start: number; end: number; loc?: { start: Position; end: Position } }

export const FAULT = { toString: () => 'a fault' };

export function note(code: string, start: number, end = start, value = '') {
	if (R.trying === 0 && R.fault === null) R.fault = { code, start, end, value };
}
export function fault(code: string, start: number, end = start, value = ''): never {
	note(code, start, end, value);
	throw FAULT;
}
export function unexpected(at = R.ts): never {
	return at >= R.end ? fault('unexpected_eof', R.end) : fault('js_parse_error', at, at, 'Unexpected token');
}
export function outside(what: string): never {
	return fault('outside', R.ts, R.te, what);
}

const SOFT = 'abstract accessor as asserts async declare from get global infer is keyof module namespace of out override readonly satisfies set type unique';
const HARD = 'let static implements interface package private protected public yield await break case catch class const continue debugger default delete do else enum export extends false finally for function if import in instanceof new null return super switch this throw true try typeof var void while with';
const WORDS = ['', ...SOFT.split(' '), ...HARD.split(' ')];
const word = (text: string) => WORDS.indexOf(text);
export const LAST_SOFT = word('unique'), LAST_WORD = WORDS.length - 1;
export const AS = word('as'), ASYNC = word('async'), FROM = word('from'), KEYOF = word('keyof'), READONLY = word('readonly'), SATISFIES = word('satisfies'), TYPE = word('type'), UNIQUE = word('unique'), INFER = word('infer'), IS = word('is'), ASSERTS = word('asserts');
export const LET = word('let'), INTERFACE = word('interface'), AWAIT = word('await'), CONST = word('const'), DELETE = word('delete'), ELSE = word('else'), EXPORT = word('export'), EXTENDS = word('extends'), FALSE = word('false'), FUNCTION = word('function'), IF = word('if'), IMPORT = word('import'), IN = word('in'), INSTANCEOF = word('instanceof'), NEW = word('new'), NULL = word('null'), RETURN = word('return'), THIS = word('this'), TRUE = word('true'), TYPEOF = word('typeof'), VAR = word('var'), VOID = word('void');

export const EOF = 0, NAME = 100;
let kind = NAME + 1;
export const TEXT: string[] = [...WORDS];
const sign = (text: string) => { TEXT[kind] = text; return kind++; };
export const NUMBER = kind++, STRING = kind++, TEMPLATE = kind++;
export const LBRACE = sign('{'), RBRACE = sign('}'), LPAREN = sign('('), RPAREN = sign(')'), LBRACK = sign('['), RBRACK = sign(']'), SEMI = sign(';'), COMMA = sign(','), COLON = sign(':'), QUESTION = sign('?'), QDOT = sign('?.'), DOT = sign('.'), ELLIPSIS = sign('...'), ARROW = sign('=>');
export const EQ = sign('='), ADD_EQ = sign('+='), SUB_EQ = sign('-='), MUL_EQ = sign('*='), DIV_EQ = sign('/='), MOD_EQ = sign('%='), EXP_EQ = sign('**='), SHL_EQ = sign('<<='), SHR_EQ = sign('>>='), USHR_EQ = sign('>>>='), AND_EQ = sign('&='), OR_EQ = sign('|='), XOR_EQ = sign('^='), LAND_EQ = sign('&&='), LOR_EQ = sign('||='), NULLISH_EQ = sign('??=');
export const NULLISH = sign('??'), LOR = sign('||'), LAND = sign('&&'), OR = sign('|'), XOR = sign('^'), AND = sign('&'), EQ2 = sign('=='), NE2 = sign('!='), EQ3 = sign('==='), NE3 = sign('!=='), LT = sign('<'), GT = sign('>'), LE = sign('<='), GE = sign('>='), SHL = sign('<<'), SHR = sign('>>'), USHR = sign('>>>'), PLUS = sign('+'), MINUS = sign('-'), STAR = sign('*'), SLASH = sign('/'), MOD = sign('%'), EXP = sign('**'), BANG = sign('!'), TILDE = sign('~'), INC = sign('++'), DEC = sign('--');

export const PREC = new Uint8Array(256);
[[NULLISH, LOR], [LAND], [OR], [XOR], [AND], [EQ2, NE2, EQ3, NE3], [LT, GT, LE, GE, IN, INSTANCEOF, AS, SATISFIES], [SHL, SHR, USHR], [PLUS, MINUS], [STAR, SLASH, MOD], [EXP]].forEach((kinds, i) => kinds.forEach((k) => (PREC[k] = i + 1)));

const START = 1, PART = 2, DIGIT = 4, HEX = 8;
const CLASS = new Uint8Array(128);
const ONE = new Uint8Array(128);
for (let c = 0; c < 128; c++) {
	const char = String.fromCharCode(c);
	CLASS[c] = (/[a-z$_]/i.test(char) ? START | PART : 0) | (/\d/.test(char) ? PART | DIGIT : 0) | (/[\da-f]/i.test(char) ? HEX : 0);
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
export const loc = (start: number, end: number) => { const from = position(start); return { start: from, end: position(end) }; };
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

export const is_space = (c: number) => c === 32 || (c <= 13 && c >= 9) || (c >= 160 && space.test(String.fromCharCode(c)));
export const starts_word = (c: number) => (c < 128 ? (CLASS[c] & START) !== 0 : c > 127);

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
			if (src.slice(pos, stop).includes('\n')) R.nl = true;
			pos = stop + 2;
		} else if ((c === 11 || c === 12 || c > 127) && is_space(c)) { if (c === 0x2028 || c === 0x2029) R.nl = true; pos++; }
		else break;
	}
	R.ts = R.pos = pos;
	if (c > 127 || c === 92) return slow_word();
	const klass = CLASS[c];
	if (klass & START) {
		let p = pos + 1, h = c;
		while (p < end && (c = src.charCodeAt(p)) < 128 && CLASS[c] & PART) { h = (Math.imul(h, 31) + c) | 0; p++; }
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
	if (c === 64 || c === 35) { R.te = pos + 1; outside(src[pos]); }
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
export function number_at(start: number, end: number): number {
	let h = 0;
	for (let i = start; i < end; i++) h = (Math.imul(h, 31) + R.src.charCodeAt(i)) | 0;
	return number(start, end, h);
}
function slow_word() {
	const end = word_end(R.pos);
	if (R.src.charCodeAt(end === -1 ? R.pos : end) === 92) { R.te = R.pos + 1; outside('\\'); }
	if (end === -1) fault('js_parse_error', R.pos, R.pos, `Unexpected character '${String.fromCodePoint(R.src.codePointAt(R.pos)!)}'`);
	R.name = number_at(R.pos, end);
	R.tk = R.name <= LAST_WORD ? R.name : NAME;
	R.te = R.pos = end;
}

const whole_number = /0[xX][\da-fA-F]+|0[oO][0-7]+|0[bB][01]+|(?:(?:0|[1-9]\d*)(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/y;
function read_number(c: number) {
	let p = R.pos + 1;
	const src = R.src;
	if (c !== 46 && c !== 48) while (p < R.end && src.charCodeAt(p) >= 48 && src.charCodeAt(p) <= 57) p++;
	const d = p < R.end ? src.charCodeAt(p) : 0;
	if (c === 46 || d === 46 || (d < 128 ? CLASS[d] & PART : id_start.test(src[p]))) {
		whole_number.lastIndex = R.pos;
		const found = whole_number.exec(src);
		p = found ? R.pos + found[0].length : p;
		if (src[p] === '_' || src[p] === 'n') outside(src[p]);
		if (!found || (p < R.end && /[$_\d\p{ID_Start}]/u.test(String.fromCodePoint(src.codePointAt(p)!)))) fault('js_parse_error', p, p, 'Invalid number');
	}
	R.tk = NUMBER;
	R.te = R.pos = p;
}

function read_string(quote: number) {
	const src = R.src, end = R.end;
	let p = R.pos + 1, from = p, out = '';
	for (; ; p++) {
		const c = p < end ? src.charCodeAt(p) : 10;
		if (c === quote) break;
		if (c === 10 || c === 13) fault('js_parse_error', R.ts, R.ts, 'Unterminated string constant');
		if (c === 92) { out += src.slice(from, p); R.pos = p; out += escape(); from = R.pos; p = from - 1; }
	}
	R.value = out === '' ? src.slice(from, p) : out + src.slice(from, p);
	R.tk = STRING;
	R.te = R.pos = p + 1;
}
const SIMPLE: Record<string, string> = { n: '\n', r: '\r', t: '\t', b: '\b', v: '\v', f: '\f', '\n': '', '\u2028': '', '\u2029': '' };
const coded = /x([\da-fA-F]{2})|u(?:([\da-fA-F]{4})|\{([\da-fA-F]+)\})/y;
function escape(): string {
	const at = R.pos, char = R.src[at + 1] ?? '';
	if (at + 1 >= R.end) { R.pos = R.end; return ''; }
	if (char === 'x' || char === 'u') {
		coded.lastIndex = at + 1;
		const found = coded.exec(R.src);
		const code = found ? parseInt(found[1] ?? found[2] ?? found[3], 16) : -1;
		if (code < 0 || code > 0x10ffff) fault('js_parse_error', at, at, 'Bad character escape sequence');
		R.pos = at + 1 + found![0].length;
		return String.fromCodePoint(code);
	}
	if (char === '\r') { R.pos = at + (R.src[at + 2] === '\n' ? 3 : 2); return ''; }
	if (char >= '0' && char <= '9') {
		if (char !== '0' || /\d/.test(R.src[at + 2] ?? '')) fault('js_parse_error', at, at, 'Octal literal in strict mode');
		R.pos = at + 2;
		return '\0';
	}
	const whole = String.fromCodePoint(R.src.codePointAt(at + 1)!);
	R.pos = at + 1 + whole.length;
	return SIMPLE[char] ?? whole;
}
export function read_chunk(): { raw: string; cooked: string } {
	const src = R.src, start = R.pos;
	let from = start, out = '', p = start;
	for (; ; p++) {
		if (p >= R.end) fault('js_parse_error', start, start, 'Unterminated template');
		const c = src.charCodeAt(p);
		if (c === 96 || (c === 36 && src.charCodeAt(p + 1) === 123)) break;
		if (c === 92) { out += src.slice(from, p); R.pos = p; out += escape(); from = R.pos; p = from - 1; }
	}
	R.pos = p;
	const raw = src.slice(start, p), cooked = from === start ? raw : out + src.slice(from, p);
	return raw.includes('\r') ? { raw: raw.replace(/\r\n?/g, '\n'), cooked: cooked.replace(/\r\n?/g, '\n') } : { raw, cooked };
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

export interface Held { pos: number; tk: number; ts: number; te: number; nl: boolean; last: number; name: number; value: string; refn: number; scopen: number; scope: number; comments: number; group: number; cover: number; has: number }
export const hold = (): Held => ({ pos: R.pos, tk: R.tk, ts: R.ts, te: R.te, nl: R.nl, last: R.last, name: R.name, value: R.value, refn: R.refn, scopen: R.scopen, scope: R.scope, comments: R.comments.length, group: R.group, cover: R.cover, has: R.has });
export function put_back(h: Held) {
	R.pos = h.pos; R.tk = h.tk; R.ts = h.ts; R.te = h.te; R.nl = h.nl; R.last = h.last; R.name = h.name; R.value = h.value;
	R.refn = h.refn; R.scopen = h.scopen; R.scope = h.scope; R.comments.length = h.comments; R.group = h.group; R.cover = h.cover; R.has = h.has;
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
