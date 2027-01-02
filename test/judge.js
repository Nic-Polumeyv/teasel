// node test/judge.js [DIR...]: the slice's own cases, then every component under the directories, against Svelte's parse
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parse as svelte_parse } from 'svelte/compiler';

/** @type {(source: string, loose?: boolean) => any} */
export const svelte = (source, loose = false) => svelte_parse(source, /** @type {any} */ ({ modern: true, loose }));

/** @type {(value: unknown) => any} */
const show = (value) => (value === undefined ? 'nothing' : typeof value === 'object' && value !== null ? ((/** @type {any} */ (value)).type ?? (Array.isArray(value) ? `list of ${value.length}` : 'object')) : typeof value === 'bigint' ? `${value}n` : JSON.stringify(value));

/**
 * The first place two trees differ, or null. A field that is undefined is a field that is not there.
 * @param {any} a
 * @param {any} b
 * @param {string} [path]
 * @returns {string | null}
 */
export function differ(a, b, path = '$') {
	if (a === b || (a !== a && b !== b)) return null;
	if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return `${path}: ${show(a)} for ${show(b)}`;
	if (a instanceof RegExp && b instanceof RegExp) return String(a) === String(b) ? null : `${path}: ${a} for ${b}`;
	if (Array.isArray(a) !== Array.isArray(b)) return `${path}: ${show(a)} for ${show(b)}`;
	if (Array.isArray(a) && a.length !== b.length) return `${path}: ${show(a)} for ${show(b)}`;
	if (a.type !== b.type) return `${path}: ${show(a.type)} for ${show(b.type)}`;
	for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
		const found = differ(a[key], b[key], `${path}.${key}`);
		if (found) return found;
	}
	return null;
}

/**
 * Where we differ and mean to, or do not go yet. The reason stands beside each.
 * @type {[RegExp, string][]}
 */
export const DIFFERENCES = [
	[/^tree: \S*\.loc\.(start|end)\.(line|column)/, 'lines end at \\n only, where acorn also ends them at \\r, U+2028 and U+2029; and `{#each a ?? b as c}` has the loc its end has'],
	[/^we refuse: expected_attribute_value/, 'a <script> attribute whose quote never closes'],
	[/^we refuse: js_parse_error (Unexpected token|Binding rvalue) {2}[^]*\([^()]*(:|\?\))/, 'Svelte reads `(a : T)` and `f(a?)`, which are Flow and not TypeScript'],
	[/^we (refuse|read): [^]* {2}[^]*(\bawait\b|: ?let\b)/, '`await` and `let` as names of types, which a module cannot have'],
	[/^we read: expected_token [^]* {2}[^]*#each (\(|[^]*\*\/\s*\})/, 'Svelte refuses `{#each (a as T)}` and `{#each a /* b */}` without a context'],
	[/^we read: js_parse_error Unexpected token[^]* {2}[^]*\basync\s+as\b/, 'Svelte refuses a name `async` before a cast'],
	[/^(we (read|refuse)|tree)[^]* {2}[^]*(>\s*(as|satisfies)\b|\btype (as|satisfies)\b)/, '`a<b> as c` casts and `type as = 1` declares, as TypeScript has it'],
	[/^(we refuse|tree): [^]* {2}[^]*>\s*(<|$|[);\]}])/, 'nothing can follow `a<b>` with another angle, as TypeScript has it'],
	[/^we read: js_parse_error Unexpected token[^]* {2}[^]*\?[^]*=>/, 'an arrow in the middle of a question, which TypeScript reads'],
	[/^tree: \S*\.id: null for nothing/, 'a class without a name that implements something'],
	[/^we read: js_parse_error Unexpected token[^]* {2}[^]*export default abstract class\b/, 'an abstract class exported by default needs no name'],
	[/^we read: js_parse_error Unexpected token[^]* {2}[^]*\b(declare|abstract|namespace|module)\s*;/, 'a name that is a word of TypeScript too, on its own'],
	[/^tree: [^]*abstract\n/, '`abstract` and a class on the next line are two statements'],
	[/^tree: \S*\.callee\.optional: nothing for true/, 'Svelte marks the `f` of `f?.<T>()` as optional too']
];
/** @type {(kind: string, source: string) => boolean} */
export const meant = (kind, source) => DIFFERENCES.some(([shape]) => shape.test(`${kind}  ${source}`));

/**
 * @param {string[]} dirs
 * @param {string} [ending]
 * @returns {string[]}
 */
export function components(dirs, ending = '.svelte') {
	/** @type {string[]} */
	const files = [];
	/** @type {(dir: string) => void} */
	const walk = (dir) => {
		for (const entry of readdirSync(dir, { withFileTypes: true })) {
			if (entry.name === 'node_modules' || entry.name[0] === '.' || entry.isSymbolicLink()) continue;
			const path = join(dir, entry.name);
			if (entry.isDirectory()) walk(path);
			else if (entry.name.endsWith(ending)) files.push(path);
		}
	};
	dirs.forEach(walk);
	return files;
}

/** TypeScript, each line a way of its own to get it wrong. */
export const TYPED = [
	'type A<T extends B = C, in out D> = T | D & E; class F<const in out G> {} function h<const I>() {}', 'type A = B extends infer C extends D ? C[] : never; type E = (F extends G ? H : I)["j"];', 'type A = { readonly [K in keyof T as `a${K}`]?: T[K] }; type B = { -readonly [K in T]-?: 1; }; type C = { [K in D] }',
	'type A = [a: B, c?: D, ...e: F[]]; type G = [H?, ...I]; type J = []', 'type A = typeof b.c<D>; type E = import("f").G<H>; type I = typeof import("j"); type K = -1 | 1n | `l${M}n` | true | null | void | this', 'type A = new <T>(a: T) => T; type B = abstract new () => C; type D = <T>(this: T, a?: T, ...b: T[]) => asserts a is T',
	'type A = { (a): B; new (c): D; e(): F; g?<H>(i: H): J; get k(): L; set k(m: L); readonly n: O; [p: string]: Q; readonly [r: number]: S, "t": U; 1: V; [w]: X; new: Y; get: Z }', 'type A = unique symbol; type B = readonly C[]; type D = keyof typeof e; type F = | G | H; type I = (J); type K = L.M.N',
	'interface A<T> extends B<T>, C.D { a: T }\ninterface E {}', 'function a(b: string): string;\nfunction a(b: number): number;\nfunction a(b: any) { return b; }', 'function a<T>(this: B, c?: T, d: T = e): c is T { return true; }', 'const a = <T,>(b: T): T => b; const c = async <T>(d: T) => d; const e = <T extends F>(g) => g;', 'a = <B>c; a = <B>(c); a = <B>(c).d(e); a = <const>["f"]',
	'f<T>(a); new A<T>(b); new A<T>; c<T>`d`; e = f<T>; g?.<T>(h); g?.i<T>(j); a<b>(c); a < b || c > d', 'let a!: B; let { c }: D = e, [f]: G = h; for (const i of j as K) ; for (const l in <M>n);', 'try {} catch (a: unknown) {}', '(a as B) = c; (d!).e = f; d! += 1; [g as H] = i; (<J>k) = l', 'a! + b!.c![d]!(); a as any as B; c satisfies D; e as const; if ((a as B) < c) d',
	'class A<T> extends B<T> implements C, D.E<F> { private a: string = "b"; static readonly c?: D; protected declare e: F; public static async *g<H>(i: H): J {} constructor(k: L); constructor(private m: N, readonly o = 1, public readonly p?: Q) { super(); } declare r; s!: T; [u: string]: V; static [w: number]: X; get y(): Z { return 1 } set y(a: Z) {} #b?: c; override d() {} }',
	'abstract class A { abstract a: B; abstract c(): D; protected abstract get e(): F; abstract accessor g: H; i?(): J; }', 'class A { accessor b = 1; static accessor c; readonly = 1; declare; abstract() {} static static; private?: string; override; public() {} }', 'export abstract class A {} export default abstract class B {}', 'class A extends (b as C)<D> {}', 'const a = class<T> implements B {};',
	'enum A { B, C = 1, "D" = B | C } const enum E { F } export enum G {} export const enum H {} declare enum I {} declare const enum J {}', 'namespace A { export const b = 1; } namespace C.D.E { type F = G } module H { } declare module "i" { export type J = K; export default J } declare module "l"; declare global { interface M {} }',
	'declare const a: B, c; declare let d; declare var e: F; declare function g(h: I): J; declare function k(): void\ndeclare class L { m: N; o(): P; constructor(q); static r: S } declare abstract class T {} declare type U = V; declare interface W {} declare namespace X { let y; }',
	'import type A from "b"; import type { C, D as E } from "f"; import type * as G from "h"; import { type I, type J as K, type as L, type as as M, type type as N, O } from "p"; import type from "q"; import { S } from "t"', 'import a = require("b"); import c = D.E; import type f = require("g"); export import h = I.J;', 'let A, B; export type { A, B as C }; export type { D } from "e"; let G; export { type F, type G as H, I }; export type * from "j"; export type * as K from "l"; let I',
	'export type A = B; export interface C {} export declare const d: E; export declare function f(): G; export namespace H {} export default interface I {}', 'export = a;', 'export as namespace a;', '@a @b.c(d) class E { @f g; @h() i() {} @j static k; l(@m n, @o() p: Q) {} } @r export class S {} export @t class U {}', 'type\nA = 1; var type = 2; type.a; type(b); declare(c); namespace.b; module.d; is; let as, from, of, global, infer, keyof',
	'a ? (b) : (c) => d; a ? (b): c => d : e; a ? (b, c?: D): E => f : g', '({ a<T>(b: T): T { return b }, async *c<D>() {}, get e(): F { return 1 }, set e(g: F) {} })', 'let a: (b: C) => D | E; let f: ((g) => H)[]; let i: (J); let k: ({ l }: M, [n]: O) => P; let q: () => asserts this; function r(): asserts s {} function t(): this is U {}', 'var a = b as C ? d : e; var f = g < h as I; (j as K)?.l', "let a = b<C>\nlet d = e<F>;", 'const a = async (b: C, d?: E): Promise<F> => {}; async<T>(g)', 'function a({ b, c }: { b: D, c?: E } = {}, [f]: G[] = []) {}', 'type A = B<C<D<E>>>; let f: G<H<I>>= j; let k = l as M<N<O>>;', 'let a = { b } satisfies C<D>; for (let i = 0 as number; i < (n as number); i++) ;', 'import("a", { with: { b: "c" } })', 'a = function <T>(b: T) {}; c = async function* <T>() {}; d = (@e.f<T>() class {}); g = @h class I<T> {}; declare function j(...k,): void; declare global\nl;', 'a<b>; c = d<e>, (f<g>).h; i = (j<k>)(l)'
];

/** What the slice reads, each line a way of its own to get it wrong. */
export const CASES = [
	'', 'hi', '  a\n b ', '<p>x</p>', '<p>a<b>c</b>d</p>\n', '<br><input disabled />', '<!-- c --><p></p>', 'a &amp; b &lt c',
	'<p class="x {a} y" b={a} {a} c d=1 e=\'2\' {...rest}>{a.b} hi</p>', '<Foo bar={1} /><foo.bar />', '<p // c\n a /* d */ b></p>',
	'{a}', '{ a }', '{a.b.c}', '{/* c */ a}', '{a /* c */}', '{/* c */ (a) /* d */}', '{(a)}', '{(a, b)}', '{a, b}',
	'{a + b * c - d}', '{a ?? b}', '{a || b && c}', '{a ** b ** c}', '{!a}', '{typeof a}', '{-a + +b}', '{a++ + --b}', '{a ? b : c}', '{a ? (b) : c}',
	'{a = 1}', '{a += 1}', '{[a, b] = c}', '{({ a, b: [c], ...d } = e)}', '{a.b = c[d]}',
	'{f(a, ...b)}', '{f?.(a)?.b}', '{a?.b.c}', '{a[b][0]}', '{new Foo(a)}', '{new Foo}', '{new a.b(c).d}', '{[1, , 2.5, "x\\n", null, true]}', '{{ a, b: 1, [c]: 2, "d": 3, ...e }}',
	'{() => 1}', '{a => a}', '{(a, b) => a + b}', '{async (a) => await a}', '{async a => a}', '{({ a }, [b] = [], ...c) => { return a; }}', '{(a = b) => ({ a })}', '{a => b => c}', '{async(a)}',
	'{#each xs as x}{x}{/each}', '{#each xs as x, i (x.id)}{i}{:else}none{/each}', '{#each xs as { a, b: [c] }, i}{a}{/each}', '{#each { length: 3 }, i}{i}{/each}', '{#each a, b as c}{c}{/each}',
	'{#each xs as x}{#each x as y}<p>{y}</p>{/each}{/each}',
	'<script>\n\t// c\n\tlet a = 1, b;\n\tconst f = (x) => x + a;\n\tf(b);\n</script>\n{f(a)}', '<script>\n\tfunction f(a, { b }) {\n\t\tif (a) return b;\n\t\telse { a++; }\n\t}\n\t/* d */\n</script>',
	'<script module>\n\timport a, { b as c } from "d";\n\timport * as e from "f";\n\texport const g = 1;\n</script>\n\n<script>let { h = 1, ...i } = $props();</script>',
	'<script lang="ts">\n\tlet a: number = 1;\n\tlet b: Foo<string>[] | null = x as any;\n\tlet c = (d: string, e?: { f: 1 }): void => {};\n\tlet g = $state<A | B>(h!);\n</script>',
	'<script lang="ts">\n\timport type { A } from "a";\n\timport { type B, c } from "b";\n\tinterface P extends A { a: string; b?: () => void }\n\ttype T = (A | B)["x"];\n</script>{#each xs as x}{x}{/each}',
	'{#each xs as any as x}{x}{/each}<script lang="ts">let xs;</script>', '{#each a ?? b as c, i (c)}{c}{/each}<script lang="ts"></script>', '{#each (a as any[]) as { b }}{b}{/each}<script lang="ts"></script>',
	'{#if a}b{/if}', '{#if a}b{:else if c}d{:else}e{/if}', '{#if (a)}{#if b}{/if}{:else if c}{/if}', '{#key a}<p>b</p>{/key}', '{#await a}b{:then c}{c}{:catch d}{d}{/await}', '{#await a then { b = c }}{b}{/await}', '{#await a catch}b{/await}', '{#await a}{:then}{/await}',
	'{#snippet a(b, { c } = d, ...e)}{b}{c}{e}{/snippet}{@render a(1)}{@render b?.(2)}', '<Foo>{#snippet a()}{/snippet}</Foo>', '{@html a}{@debug}{@debug a, b}{@debug (a)}', '{#each a as b}{@const c = b /* x */}{@const { d, e: [f] } = (c, b)}{c}{d}{f}{/each}', '{let a = $state(1)}{const b = a, c = 2;}{b}',
	'<div bind:a bind:b={c.d} class:e class:f={g} style:h style:i="j{k}" style:l|important={m} on:n on:o|once|capture={p} use:q use:r.s={t} in:u out:v|local transition:w|global={{ x: 1 }} animate:y></div>', '<p {@attach a} {@attach (b) => c} {...d} {e}></p>',
	'<Foo let:a let:b={c} let:d={{ e, f: [g] }}>{a}{c}{e}{g}</Foo>', '<Foo let:a {a}><p slot="b" let:c {a}>{a}{c}</p><Bar slot="d" let:e f={e}>{e}{a}</Bar></Foo>', '<p let:a title={a}>{a}</p>{a}', '<Foo.Bar a={Foo} /><foo:bar />',
	'<svelte:head><title>a {b}</title><meta></svelte:head><svelte:window on:a={b} bind:c /><svelte:body /><svelte:document />', '<svelte:element this={a} b>{c}</svelte:element><svelte:element this="d" />', '<svelte:component this={a} {b}>c</svelte:component><svelte:self /><svelte:fragment slot="a" let:b>{b}</svelte:fragment>', '<svelte:boundary onerror={a}>{#snippet failed(e)}{e}{/snippet}</svelte:boundary>',
	'<slot name="a" {b}>c</slot><template shadowrootmode="open"><slot></slot></template>', '<textarea>a &amp; {b} <p></textarea ><div><script>a < b</script><style>a{</style></div>', '<svelte:options runes={true} namespace="svg" css="injected" customElement={{ tag: "a-b", props: { c: { type: "Number", reflect: true, attribute: "d" } }, shadow: "none", extend: (e) => e }} />',
	'<!-- a -->\n<style lang="x">\n\ta > .b:not(.c) { d: e }\n</style>', '<p>a</p>\n<style>@media (a) { b { c: d; &:hover { e: f } } } /* g */</style>{h}', '<table><tr><td>a<td>b<tr><td>c</table><select><option>a<option>b</select>',
	'{#snippet a<T extends B, const U = C>(b: T, c?: U)}{b}{/snippet}{@render (a as any)?.(1)}<script lang="ts"></script>', '{let a: number = b as any}{@const c: D = e!}{#each a as { b }: C}{b}{/each}{#await a then b: C}{/await}<script lang="ts"></script>',
	'{a as any}{a!.b}{(a as B).c}<script lang="ts"></script>', '{a < b}{f<T>(a)}{a < b > c}<script lang="ts"></script>',
	...TYPED.map((one) => `<script lang="ts">${one}</script>`)
];

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
	const { parse, outside } = await import('../src/index.js');
	let same = 0, listed = 0, out = 0, refused = 0, wrong = 0;
	/** @type {Map<string, number>} */
	const why = new Map();
	/** @type {(name: string, source: string, inside: boolean) => void} */
	const look = (name, source, inside) => {
		let /** @type {any} */ theirs, /** @type {any} */ ours, /** @type {any} */ no, /** @type {any} */ nos;
		try { theirs = svelte(source); } catch (e) { no = e; }
		try { ours = parse(source, { types: true }); } catch (e) { nos = e; }
		if (nos && outside(nos) && !inside) { out++; why.set(nos.value, (why.get(nos.value) ?? 0) + 1); return; }
		const found = no && nos ? null : no ? `read, and Svelte says ${no.code} at ${no.position}` : nos ? `refused: ${nos.stack?.includes('Error:') ? nos.stack : `${nos.code} ${nos.value ?? ''} at ${nos.start}`}` : differ(ours, theirs);
		if (found && !no && !nos && meant(`tree: ${found}`, source)) listed++;
		else if (found) { if (++wrong <= 25) console.log(`${name}: ${found}`); }
		else if (no) refused++;
		else same++;
	};
	for (const source of CASES) look(JSON.stringify(source), source, true);
	console.log(`cases: ${same} of ${CASES.length} the same, ${listed} different as listed`);
	if (wrong) process.exitCode = 1;
	const dirs = process.argv.slice(2);
	if (dirs.length) {
		same = listed = out = refused = wrong = 0;
		const [part, parts] = (process.env.PART ?? '0/1').split('/').map(Number);
		for (const [i, file] of components(dirs).entries()) if (i % parts === part) look(file, readFileSync(file, 'utf8'), false);
		console.log(`components: ${same} the same, ${listed} different as listed, ${refused} refused by both, ${wrong} wrong, ${out} outside the slice`);
		console.log([...why].sort((a, b) => b[1] - a[1]).slice(0, 14).map(([what, n]) => `${what} ${n}`).join(', '));
		if (wrong) process.exitCode = 1;
	}
}
