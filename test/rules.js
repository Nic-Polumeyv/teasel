// node test/rules.js [DIR...]: what must hold for any text, so the inputs are the cases cut, doubled, swapped and nested
/** @import { Answer } from '../src/types.js' */
import { readFileSync } from 'node:fs';
import { CASES, components, differ } from './judge.js';
import { damage } from './damage.js';
import { read } from '../src/index.js';

let wrong = 0;
/** @type {(rule: string, source: string, what: string) => void} */
const say = (rule, source, what) => { if (++wrong <= 30) console.log(`${rule}: ${JSON.stringify(source.length > 160 ? source.slice(0, 160) + '…' : source)}\n    ${what}`); };

// ---------- types out of a tree, by Svelte's own walk ----------
const phases = new URL('../node_modules/svelte/src/compiler/phases/', import.meta.url);
const state = await import(new URL('../state.js', phases).href);
const { remove_typescript_nodes } = await import(phases + '1-parse/remove_typescript_nodes.js');
/**
 * The tree without its types, or the feature that stops it.
 * @param {string} source
 * @param {any} root
 * @param {boolean} typescript
 * @returns {{ root: any; feature: string }}
 */
function strip(source, root, typescript) {
	const copy = structuredClone(root);
	state.reset({ warning: () => false, filename: 'a.svelte' });
	state.set_source(source);
	try {
		if (typescript) {
			for (const part of ['fragment', 'instance', 'module']) if (copy[part]) copy[part] = remove_typescript_nodes(copy[part]);
			if (copy.options) copy.options.attributes = copy.options.attributes.map(remove_typescript_nodes);
		}
	} catch (/** @type {any} */ error) {
		if (error.code !== 'typescript_invalid_feature') throw error;
		return { root: copy, feature: error.message };
	}
	return { root: even(copy), feature: '' };
}
/**
 * What the walk makes up has no place, and what it takes off is missing in one tree and undefined in the other.
 * @param {any} node
 * @returns {any}
 */
function even(node) {
	if (typeof node !== 'object' || node === null || node instanceof RegExp) return node;
	if (Array.isArray(node)) return node.map(even);
	if (node.type === 'EmptyStatement') return { type: 'EmptyStatement' };
	/** @type {any} */
	const out = {};
	for (const key in node) if (key !== 'importKind' && key !== 'exportKind') out[key] = even(node[key]);
	if (/^(Import|ExportNamed|ExportAll)Declaration$/.test(node.type)) out.attributes ??= [];
	if (node.type === 'CallExpression') out.optional ??= false;
	// with TypeScript what comes after the source has another name
	if (node.type === 'ImportExpression') { out.options = out.arguments?.[0] ?? out.options ?? null; delete out.arguments; }
	return out;
}
/** @type {(node: any) => any} */
const without_comments = (node) => {
	if (typeof node !== 'object' || node === null || node instanceof RegExp) return node;
	if (Array.isArray(node)) return node.map(without_comments);
	/** @type {any} */
	const out = {};
	for (const key in node) if (key !== 'leadingComments' && key !== 'trailingComments' && !(key === 'loc' && nowhere)) out[key] = without_comments(node[key]);
	return out;
};
let nowhere = false;
/** @type {(e: Answer['error']) => string} */
const spelled = (e) => (e === null ? 'nothing' : `${e.code} ${e.value} at ${e.start}`);

/**
 * @param {any} node
 * @param {number} from
 * @param {number} to
 * @returns {string | null}
 */
function spans(node, from, to) {
	if (typeof node !== 'object' || node === null) return null;
	if (Array.isArray(node)) { for (const one of node) { const bad = spans(one, from, to); if (bad) return bad; } return null; }
	const placed = typeof node.start === 'number' && typeof node.type === 'string';
	if (placed && !(node.start >= 0 && node.end >= node.start && node.end <= to)) return `${node.type} is ${node.start} to ${node.end} in a source of ${to}`;
	for (const key in node) { if (key === 'loc' || key === 'name_loc' || key === 'comments' || /Comments$/.test(key)) continue; const bad = spans(node[key], from, to); if (bad) return bad; }
	return null;
}

/** @param {string} source */
function check(source) {
	let /** @type {Answer} */ strict, /** @type {Answer} */ loose, /** @type {Answer} */ lean, /** @type {Answer} */ lean_loose;
	try {
		strict = read(source, { types: true });
		loose = read(source, { types: true, recover: true });
		lean = read(source);
		lean_loose = read(source, { recover: true });
	} catch (/** @type {any} */ error) { return say('a crash', source, error.stack?.split('\n').slice(0, 4).join(' ') ?? String(error)); }
	if (spelled(strict.error) !== spelled(loose.error)) return say('strict and recovery', source, `${spelled(strict.error)}, and recovering ${spelled(loose.error)}`);
	if (spelled(strict.error) !== spelled(lean.error)) return say('types built or not', source, `${spelled(strict.error)}, and without types ${spelled(lean.error)}`);
	if (strict.error !== null && !(strict.error.start >= 0 && strict.error.end <= source.length)) return say('an error has a place', source, spelled(strict.error));
	const bad = spans(loose.root, 0, source.length);
	if (bad) return say('a node has a place', source, bad);
	for (let i = 4; i < loose.refs.length; i += 4) if (loose.refs[i] < loose.refs[i - 4]) return say('the log is in order', source, `entry ${i / 4}`);
	if (strict.error !== null) return;
	const same = differ(loose.root, strict.root);
	if (same) return say('strict and recovery', source, same);
	/** @type {{ root: any; feature: string }} */
	let bare;
	// it cannot walk `namespace a.b {}`
	try { bare = strip(source, strict.root, strict.typescript); } catch (/** @type {any} */ error) { if (/map is not a function/.test(error.message)) return; return say('a crash', source, `in Svelte: ${error.message}`); }
	for (const { feature } of [strict, lean]) if ((bare.feature === '') !== (feature === null)) return say('features are found', source, `${feature?.value} for ${bare.feature.split('\n')[0]}`);
	if (bare.feature !== '') return;
	// it goes past what is exported by default
	if (strict.typescript && /export\s*default/.test(source)) return;
	const types = differ(even(lean.root), without_comments(bare.root));
	if (types) return say('types built or not', source, types);
	nowhere = true;
	const unplaced = differ(without_comments(read(source, { loc: false }).root), without_comments(lean.root));
	nowhere = false;
	if (unplaced) return say('lines or none', source, unplaced);
	const leaner = differ(lean_loose.root, lean.root);
	if (leaner) return say('strict and recovery, without types', source, leaner);
	for (const key of /** @type {const} */ (['refs', 'found', 'scopes', 'facts'])) if (String(strict[key]) !== String(lean[key])) return say('types built or not', source, `${key} differ`);
}

// ---------- time ----------
/** @type {(s: string) => string} */
const inside = (s) => `<script lang="ts"></script>{${s}}`;
/** @type {(s: string) => string} */
const script = (s) => `<script lang="ts">${s}</script>`;
/** @type {(f: (s: string) => string, n: number) => string} */
const nested = (f, n) => { let s = 'x'; while (n--) s = f(s); return s; };
/** @type {Record<string, (n: number) => string>} */
const DEEP = {
	'((x))': (n) => inside(nested((s) => `(${s})`, n)), '[[x]]': (n) => inside(nested((s) => `[${s}]`, n)), '({a:x})': (n) => inside(nested((s) => `({a:${s}})`, n)), 'f(x)': (n) => inside(nested((s) => `f(${s})`, n)), '`${x}`': (n) => inside(nested((s) => '`${' + s + '}`', n)),
	'a?(x):b': (n) => inside(nested((s) => `a?(${s}):b`, n)), 'a?(b):c=>(x)': (n) => inside(nested((s) => `a?(b):c=>(${s})`, n)), 'a?(b):c=>x:d': (n) => inside(nested((s) => `a?(b):c=>(${s}):d`, n)), 'a?(b):(c)=>d=>(x)': (n) => inside(nested((s) => `a?(b):(c)=>d=>(${s})`, n)), 'a?(b:T):R=>x:c': (n) => inside(nested((s) => `a?(b:T):R=>(${s}):c`, n)),
	'(a=x)=>1': (n) => inside(nested((s) => `(a=${s})=>1`, n)), '[x]=1': (n) => inside(nested((s) => `[a=${s}]=1`, n)), 'async(x)': (n) => inside(nested((s) => `async(${s})`, n)), 'f<T>(x)': (n) => inside(nested((s) => `f<T>(${s})`, n)), 'a<b(x)': (n) => inside(nested((s) => `a<b(${s})`, n)), 'a<a<a': (n) => inside('a<'.repeat(n) + 'x'),
	'((T))': (n) => script(`let a:${'('.repeat(n)}T${')'.repeat(n)}`), '(a:T)=>U': (n) => script(`let a:${nested((s) => `(a:${s})=>T`, n)}`), '({a=x as T})=>U': (n) => script(`let a:${nested((s) => `({a=x as ${s}})=>T`, n)}`), 'A<A<T>>': (n) => script(`let a:${nested((s) => `A<${s}>`, n)}`),
	'a=>{x}': (n) => script(nested((s) => `a=>{${s}}`, n)), 'if(a){x}': (n) => script(nested((s) => `if(a){${s}}`, n))
};
/** @type {Record<string, (n: number) => string>} */
const LONG = {
	'<p>': (n) => '<p><b>'.repeat(n), '</p>': (n) => '<b>' + '</p>'.repeat(n), '{': (n) => '{'.repeat(n), '{a b': (n) => '{a b '.repeat(n), '{"': (n) => '{"'.repeat(n), '{#each': (n) => '{#each a as b}'.repeat(n), '{/each}': (n) => '{/each}'.repeat(n), '<!--': (n) => '<!--'.repeat(n), '<a ': (n) => '<a '.repeat(n), '<a {': (n) => '<a {'.repeat(n), '<script': (n) => '<script '.repeat(n), '<script lang': (n) => '<script lang='.repeat(n), '&': (n) => '&am'.repeat(n), '/* a */': (n) => '{' + '/* a */'.repeat(n) + 'a}', '{// ': (n) => '{// '.repeat(n), '{\'': (n) => "{'a".repeat(n), '<p //': (n) => '<p // a '.repeat(n), '/* ': (n) => '{/* '.repeat(n), 'a/b': (n) => `{${'a '.repeat(n)}}`,
	...Object.fromEntries(['f(', 'f(() => {', 'let a = [', 'let {', 'let a = {', "a('", 'a `', 'a `${', 'class A {', 'if (a) {', 'switch (a) {', 'case 1:', '/*', '@', ') }', 'let a: {', 'type A<', '</scrip', '<p>', '#if'].flatMap((line) => [[`${line}⏎`, (/** @type {number} */ n) => `<script lang="ts">\n${`${line}\n`.repeat(n >> 2)}@</script>`], [`${line}⏎ deeper`, (/** @type {number} */ n) => `<script lang="ts">\n${Array.from({ length: n >> 2 }, (_, i) => ' '.repeat(i % 60) + line).join('\n')}\n@</script>`]])),
	...Object.fromEntries(['a {', 'a', '@media (', 'a:', '/*', '}'].map((line) => [`css ${line}⏎`, (/** @type {number} */ n) => `<style>\n${`${line}\n`.repeat(n >> 2)}@</style>`])),
	'wide lines': (n) => `<script>\n${`${' '.repeat(300)}f(\n`.repeat(n >> 5)}@</script>`,
	'names': (n) => `<script>let ${Array.from({ length: n }, (_, i) => 'n' + i).join(',')}</script>`, 'colliding names': (n) => `<script>let ${Array.from({ length: n }, (_, i) => 'x'.repeat(10) + i.toString(2).padStart(15, '0').replace(/0/g, 'Aa').replace(/1/g, 'BB')).join(',')}</script>`, 'a.b.c': (n) => `{a${'.b'.repeat(n)}}`, 'a+b+c': (n) => `{a${'+b'.repeat(n)}}`
};
// Read over once more at each level, so the time is the depth times the length. Nobody nests these.
const SLOW = new Set(['a?(b):(c)=>d=>(x)', '({a=x as T})=>U']);
/**
 * @param {string} name
 * @param {(n: number) => string} make
 * @param {number[]} sizes
 */
function grows(name, make, sizes) {
	for (const recover of [false, true]) {
		const times = sizes.map((n) => { const source = make(n); let best = Infinity; for (let i = 0; i < 9; i++) { const t = performance.now(); read(source, { types: true, recover }); best = Math.min(best, performance.now() - t); } return best; });
		// four times the input: 4 is linear, 16 is its square. Needs --max-semi-space-size=128, or it times the collector
		if (times[1] > 8 && times[1] > times[0] * (SLOW.has(name) ? 30 : 10)) say('linear time', name, `${sizes.join(' and ')}${recover ? ', recovering' : ''}: ${times.map((t) => t.toFixed(1)).join(' and ')} ms`);
	}
}

const t0 = performance.now(), damaged = damage(7);
for (const source of CASES) check(source);
const rounds = Number(process.env.ROUNDS ?? 300);
let tried = 0, read_ = 0;
for (const source of CASES) for (let i = 0; i < rounds; i++) { const text = damaged(source); check(text); tried++; if (read(text).error === null) read_++; }
const [part, parts] = (process.env.PART ?? '0/1').split('/').map(Number);
for (const [i, file] of components(process.argv.slice(2)).entries()) {
	if (i % parts !== part) continue;
	 const source = readFileSync(file, 'utf8'); check(source); tried++; if (source.length < 20000) for (let i = 0; i < 3; i++) { check(damaged(source)); tried++; } }
console.log(`rules: ${tried} damaged or real inputs (${read_} damaged ones still valid), ${wrong} breaks, ${((performance.now() - t0) / 1000).toFixed(1)} s`);

for (const name in DEEP) { try { read(DEEP[name](20), { types: true }); grows(name, DEEP[name], SLOW.has(name) ? [30, 120] : [60, 240]); } catch (/** @type {any} */ e) { say('a crash', name, String(e.stack).slice(0, 200)); } }
for (const name in LONG) grows(name, LONG[name], [8000, 32000]);
for (const name in DEEP) for (const recover of [false, true]) { const { error } = read(DEEP[name](100000), { types: true, recover }); if (error === null && !name.startsWith('a<a')) say('too deep is an error', name, 'read'); else if (error && error.code !== 'nesting_depth' && error.code !== 'outside') say('too deep is an error', name, spelled(error)); }

// ---------- a parse inside a parse, and nothing kept ----------
{
	const outer = '<script lang="ts">let n: number = 1;</script><ul><li>{n}<li>{(a) => a + n}</ul>{#each n as q (q)}{q}{/each}';
	const plain = read(outer, { types: true });
	let calls = 0;
	const held = read(outer, { types: true, warn: () => { calls++; read('<script>let other = (z) => z;</script>{other}{#each other as o}{o}{/each}', { recover: true }); read('{broken', {}); } });
	const found = differ(held.root, plain.root) ?? (String(held.refs) === String(plain.refs) && String(held.found) === String(plain.found) && String(held.names) === String(plain.names) ? null : 'the log');
	if (calls === 0 || found) say('a parse inside a parse', outer, `${calls} calls, ${found}`);
	const { R } = await import('../src/reader.js');
	if (R.src !== '' || R.comments.length || R.lines.length !== 1 || R.value !== '' || R.fault !== null || R.busy) say('nothing is kept', '', JSON.stringify(R).slice(0, 200));
}
// A place kept from one text means something in the next only if something stands there too.
{
	const before = ['type A = 1;', 'interface A {}', 'declare let a;', 'function a(): void;', 'import type a from "a";', 'import { type a } from "a";', 'export type { a };', 'enum A {}', 'namespace A {}', '(a): b => c;', 'a ? (b) : c => d;', '(a, b) => c;', '<T>a;', 'a!;', '[a] = b;', '{a} ;', 'label: for (;;) break label;', 'class A { #a; b() { this.#a } }'];
	const after = ['export let n = 1;', 'export default 1;', 'export default class {}', 'export { };', 'export function f() {}', 'let n = (a) => 1;', 'f(a, b);', '(a);', '[a] = b;', 'n: for (;;) {}', 'class B { c = 1 }'];
	/** @type {(code: string, typed: boolean, place: number) => string} */
	const at = (code, typed, place) => `<script${typed ? ' lang="ts"' : ''}>`.padEnd(place) + code + '</script>';
	for (const typed of [false, true]) for (const next of after) {
		const source = at(next, typed, 30);
		read(' ');
		const alone = JSON.stringify(read(source).root);
		for (const first of before) for (let place = 18; place < 45; place++) {
			read(at(first, true, place));
			const found = JSON.stringify(read(source).root);
			if (found !== alone) { say('nothing is kept', source, `after ${at(first, true, place)} it reads ${found.slice(0, 200)}`); break; }
		}
	}
}
console.log(wrong ? `${wrong} breaks` : 'every rule holds');
if (wrong) process.exitCode = 1;
