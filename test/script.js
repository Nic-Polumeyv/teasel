// node test/script.js [DIR...]: modules against acorn. The conformance suite (test/test262-parser-tests, or $TEST262) if it is there, then every .js file
// under the directories, as they are and damaged
/** @import { Answer } from '../src/types.js' */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as acorn from 'acorn';
import { tsPlugin } from '@sveltejs/acorn-typescript';
import { damage } from './damage.js';
import { components, differ, TYPED } from './judge.js';
import { read_script } from '../src/index.js';

const [part, parts] = (process.env.PART ?? '0/1').split('/').map(Number), rounds = Number(process.env.ROUNDS ?? 2);
const suite = process.env.TEST262 ?? fileURLToPath(new URL('./test262-parser-tests', import.meta.url));

/**
 * Where we differ and mean to.
 * @type {[RegExp, string][]}
 */
const DIFFERENCES = [
	[/^tree: \S*\.loc\.(start|end)\.(line|column)/, 'lines end at \\n only, where acorn also ends them at \\r, U+2028 and U+2029'],
	[/^we refuse: js_parse_error Unexpected character '\P{ID_Start}'/u, 'what is a letter is the engine\'s to say, and acorn has a table of its own'],
	[/^a case is refused: Export /, 'an exported name that is only a type is not looked up yet'],
	[/^we read: Export '.*' is not defined/, 'an exported name that is only a type is not looked up yet'],
	[/^tree: \S*\.callee\.optional: nothing for true/, 'the plugin marks the `f` of `f?.<T>()` as optional too'],
	[/^we read: Identifier '.*' has already been declared  [^]*\b(declare|enum|namespace)\b/, 'the names of what is only declared are in no scope'],
	[/^we read: Unexpected token  [^]*export default abstract class\s*(\{|<|extends|implements)/, 'an abstract class exported by default needs no name'],
	[/^we refuse: (js_parse_error|unexpected_eof)[^]*  [^]*<\w+,?>\s*($|[)\]};,])/, 'the plugin reads `<T>` with nothing after it as an expression'],
	[/^we read: Unexpected token  [^]*\b(declare|abstract|namespace|module)\s*;/, 'a name that is a word of TypeScript too, on its own'],
	[/^we read: Unexpected token  [^]*\basync\s+as\b/, 'the plugin refuses a name `async` before a cast'],
	[/^we refuse: js_parse_error Unexpected token  [^]*[=:|&]\s*(export|class|default|function|return|if|for|const|let|var)\b/, 'the plugin takes reserved words for names of types'],
	[/^we refuse: js_parse_error Duplicate export/, 'the plugin does not look for names exported twice'],
	[/^(we (read|refuse)|tree)[^]*  [^]*(>\s*(as|satisfies)\b|\btype (as|satisfies)\b)/, '`a<b> as c` casts and `type as = 1` declares, as TypeScript has it'],
	[/^we refuse: [^]*  [^]*>\s*(<|$|[);\]}])/, 'nothing can follow `a<b>` with another angle, as TypeScript has it'],
	[/^we refuse: js_parse_error Binding rvalue  [^]*\(<\w+>\w+\) =>/, 'the plugin takes a cast for a parameter'],
	[/^we read: Unexpected token  [^]*\?[^]*=>[^]*:[^]*=>/, '`a ? (b) => (c) : d => e`, which TypeScript reads'],
	[/^we read: (type|interface|enum)? ?'.*' has already been declared/, 'types declared twice: for the type checker, since nothing is left of them'],
	[/^we (read|refuse): .*'?await'?/, '`await` as the name of a type or a namespace, which a module cannot have']
];
/** @type {Map<string, [number, string, string]>} */
const kinds = new Map();
let same = 0, neither = 0, place = 0, meant = 0, wrong = 0, outside = 0;

const typescript = acorn.Parser.extend(/** @type {any} */ (tsPlugin()));
/**
 * @param {string} name
 * @param {string} source
 * @param {boolean} [typed]
 */
function look(name, source, typed = false) {
	let /** @type {Answer} */ ours, /** @type {any} */ theirs, /** @type {any} */ no, kind = '';
	try { ours = read_script(source, { types: true, typescript: typed }); } catch (/** @type {any} */ error) { ours = /** @type {Answer} */ ({ error: { code: 'CRASH', start: 0, end: 0, value: error.stack.split('\n').slice(0, 3).join(' ') } }); }
	if (ours.error?.code === 'outside') { outside++; return; }
	try { theirs = (typed ? typescript : acorn.Parser).parse(source, { ecmaVersion: 16, sourceType: 'module', locations: true }); } catch (error) { no = error; }
	const { error } = ours;
	if (error?.code === 'CRASH') kind = `CRASH ${error.value}`;
	else if (error !== null && no) {
		neither++;
		if (no.pos === error.start) place++;
		else if (process.env.PLACES) kind = `place: ${error.value || error.code} ${error.start < no.pos ? 'before' : 'after'} ${no.message.replace(/ \(\d.*/, '')}`;
	} else if (error !== null) kind = `we refuse: ${error.code} ${error.value}`;
	else if (no) kind = `we read: ${no.message.replace(/ \(\d.*/, '')}`;
	else { delete ours.root.loc; delete theirs.loc; const found = differ(ours.root, theirs); if (found) kind = `tree: ${found}`; else same++; }
	if (name === 'case' && no) kind = `a case is refused: ${no.message}`;
	if (!kind) return;
	// teasel's own fixtures say in their name whether TypeScript refuses them
	if (/\/fixtures\/ts\//.test(name) && !name.startsWith('damaged') && /\/error-[^/]*$/.test(name) === (error !== null) && error?.code !== 'CRASH') { meant++; return; }
	if (DIFFERENCES.some(([shape]) => shape.test(`${kind}  ${source}`))) { meant++; return; }
	if (!kind.startsWith('place')) wrong++;
	kind = kind.replace(/\d+/g, 'N').replace(/'[^']*'/, 'X');
	const seen = kinds.get(kind);
	if (!seen) kinds.set(kind, [1, source, name]);
	else { seen[0]++; if (source.length < seen[1].length) { seen[1] = source; seen[2] = name; } }
}
/** @type {(what: string) => void} */
const report = (what) => {
	console.log(`${what}: ${same} the same tree, ${neither} refused by both (${place} at the same place), ${meant} differ as listed, ${wrong} wrong${outside ? `, ${outside} outside the grammar so far` : ''}`);
	for (const [kind, [count, source, name]] of [...kinds].sort((a, b) => b[1][0] - a[1][0]).slice(0, Number(process.env.SHOW ?? 25))) console.log(`  ${count} ${kind.slice(0, 170)}  ${JSON.stringify(source.length > 130 ? `${source.slice(0, 130)}…` : source)} ${name}`);
	if (wrong) process.exitCode = 1;
	kinds.clear();
	same = neither = place = meant = wrong = outside = 0;
};

export const SCRIPTS = [
	'for (let i = 0, n = a; i < n; i++) b(i);', 'for (;;) {}', 'for (const a of b) c; for (var d in e) f;', 'for ([a, { b }] of c); for (a.b in c);', 'for await (const a of b) {}', 'while (a) { if (b) break; else continue; }', 'do a(); while (b) c', 'a: b: for (;;) { continue a; } c: { break c; }',
	'switch (a) { case 1: case b: c(); break; default: let d; }', 'try { a } catch { b }', 'try { a } catch (b) { var b } finally { c }', 'try { a } catch ({ b, c: [d] }) { let e; }', 'throw a;', 'debugger', 'a\n++b\n;[c]',
	'class A extends b.c { #d = 1; static e; f() { return super.f() + this.#d; } get g() { return 1 } set g(h) {} static async *[i]() { yield* j; } constructor() { super(); } "k" = () => arguments_; static { this.l = #d in m; } }', 'const A = class B { static = 1; get; set; async; async a() {} static static() {} *b() {} 1() {} }', '(class { static get a() {} static set a(b) {} get #c() {} set #c(d) {} })',
	'function* a() { const b = yield; yield b; yield* c; yield\nd }', 'async function* a() { for await (const b of c()) yield await b; }', 'function a(b, { c } = {}, [d, ...e], ...f) { "use strict_"; return new.target; }', '({ get a() { return 1 }, set a(b) {}, async c() {}, *d() {}, async *e() {}, get: 1, set, async, [f]: 2, "g"() {}, 1: 3, async get() {}, get "h"() {} })',
	'/a[/\\]]b/gi.test(c) / d / e', 'a = b / c; d = /e/u', '/(?<a>b)|(?<a>c)/v', '1n + 0xffn + 1_000 + .5e1_0 + 0b11 + 0o17', "import('a'); import('b', { with: { c: 'd' } }); import.meta.url", 'new (a())(); new a.b`c`; new a`b`(c)', 'a`b${c}\\u{z}`', "'\\u{1F600}\\x41\\\n\\0'",
	'export * from "a"; export * as b from "c"; export { d as default, e as "f" } from "g"; export { "h" as i } from "j" with { type: "json" }', 'let a; export { a, a as b }; export default a;', 'export default function () {}', 'export default class {}', 'export default async function a() {} a()', 'export default (a, b)', 'export class a {} export function b() {} export const { c, d: [e] } = f;', 'import a, * as b from "c"; import "d"; import { default as e, "f" as g } from "h" with { type: "json" };',
	'(a, b) => {}; async () => { await a }; async (a) => a; a => ({}).b', '`a${`b${c}`}d`', 'a?.[b]?.(c).d; class e { #b; f = a?.#b }', '(a ?? b) || c; a ?? (b && c)', 'a = b = c; [a, b.c, ...d] = e; ({ a, b: c.d = 1, ...e } = f); [(a), (b.c)] = d', 'x = { __proto__: a, ["__proto__"]: b, __proto__() {} }', '\\u0061bc + ünï + 𠮷', 'if (a) ; else b', 'var a, a; function b() {} { function b() {} } function c() { var d; function d() {} function d() {} }', 'var { a = 1, ...b } = c', 'async\nfunction a() {}', 'of = of.from, get.set, let_', '(a ** b) ** -c, (-a) ** b', 'a < !--b', 'void 0, typeof a, delete a.b', 'in_ in a instanceof b', '#!/usr/bin/env node\na',
	'let a; { let a; var b; } let c; for (let c;;) { let c; }', 'function a(b) { { let b; } }', "'use strict'; 'b\\n'; a"
];
if (part === 0) {
	for (const one of TYPED) look('case', one, true);
	report('typed cases');
	{ const break_ = damage(Number(process.env.SEED ?? 1) + 50); for (const one of TYPED) for (let i = 0; i < 60 * rounds; i++) look('damaged case', break_(one), true); report('damaged typed cases'); }
	for (const one of SCRIPTS) look('case', one);
	report('cases');
	const break_ = damage(Number(process.env.SEED ?? 1));
	for (const one of SCRIPTS) for (let i = 0; i < 60 * rounds; i++) look('damaged case', break_(one));
	report('damaged cases');
}
if (existsSync(suite)) {
	for (const dir of ['pass', 'pass-explicit', 'fail', 'early']) {
		for (const [i, file] of readdirSync(join(suite, dir)).entries()) if (i % parts === part) look(`${dir}/${file}`, readFileSync(join(suite, dir, file), 'utf8'));
		report(`test262 ${dir}`);
	}
} else console.log('test262: not here');
for (const ending of ['.js', '.ts']) {
	const files = components(process.argv.slice(2), ending).filter((_, i) => i % parts === part), typed = ending === '.ts';
	if (files.length === 0) continue;
	const break_ = damage(part + 7);
	for (const file of files) look(file, readFileSync(file, 'utf8'), typed);
	report(`${ending} files`);
	for (const file of files) { const source = readFileSync(file, 'utf8'); if (source.length < 20000) for (let i = 0; i < rounds; i++) look(`damaged ${file}`, break_(source), typed); }
	report(`damaged ${ending} files`);
}
