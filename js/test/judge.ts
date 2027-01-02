// node test/judge.ts [DIR...]: the slice's own cases, then every component under the directories, against Svelte's parse
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parse as svelte_parse } from 'svelte/compiler';

export const svelte = (source: string, loose = false): any => svelte_parse(source, { modern: true, loose } as any);

const show = (value: unknown) => (value === undefined ? 'nothing' : typeof value === 'object' && value !== null ? ((value as any).type ?? (Array.isArray(value) ? `list of ${value.length}` : 'object')) : typeof value === 'bigint' ? `${value}n` : JSON.stringify(value));

/** The first place two trees differ, or null. A field that is undefined is a field that is not there. */
export function differ(a: any, b: any, path = '$'): string | null {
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

/** Where we differ and mean to, or do not go yet. The reason stands beside each. */
export const DIFFERENCES: [RegExp, string][] = [
	[/^tree: \S*\.loc\.(start|end)\.(line|column)/, 'lines end at \\n only, where acorn also ends them at \\r, U+2028 and U+2029; and `{#each a ?? b as c}` has the loc its end has'],
	[/^we read: [^]*(already been declared|Argument name clash)/, 'stage 2: names declared twice'],
	[/^we refuse: expected_attribute_value/, 'a <script> attribute whose quote never closes'],
	[/^we refuse: js_parse_error (Unexpected token|Binding rvalue) {2}[^]*\([^()]*(:|\?\))/, 'Svelte reads `(a : T)` and `f(a?)`, which are Flow and not TypeScript'],
	[/^we (refuse|read): [^]* {2}[^]*(\bawait\b|: ?let\b)/, '`await` and `let` as names of types, which a module cannot have'],
	[/^we read: expected_token [^]* {2}[^]*#each \(/, 'Svelte refuses `{#each (a as T)}` without a context'],
	[/^we read: js_parse_error Unexpected token[^]* {2}[^]*\basync\s+as\b/, 'Svelte refuses a name `async` before a cast']
];
export const meant = (kind: string, source: string) => DIFFERENCES.some(([shape]) => shape.test(`${kind}  ${source}`));

export function components(dirs: string[]): string[] {
	const files: string[] = [];
	const walk = (dir: string) => {
		for (const entry of readdirSync(dir, { withFileTypes: true })) {
			if (entry.name === 'node_modules' || entry.name[0] === '.' || entry.isSymbolicLink()) continue;
			const path = join(dir, entry.name);
			if (entry.isDirectory()) walk(path);
			else if (entry.name.endsWith('.svelte')) files.push(path);
		}
	};
	dirs.forEach(walk);
	return files;
}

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
	'{a as any}{a!.b}{(a as B).c}<script lang="ts"></script>', '{a < b}{f<T>(a)}{a < b > c}<script lang="ts"></script>'
];

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
	const { parse, outside } = await import('../src/index.ts');
	let same = 0, listed = 0, out = 0, refused = 0, wrong = 0;
	const why = new Map<string, number>();
	const look = (name: string, source: string, inside: boolean) => {
		let theirs: any, ours: any, no: any, nos: any;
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
		for (const file of components(dirs)) look(file, readFileSync(file, 'utf8'), false);
		console.log(`components: ${same} the same, ${listed} different as listed, ${refused} refused by both, ${wrong} wrong, ${out} outside the slice`);
		console.log([...why].sort((a, b) => b[1] - a[1]).slice(0, 14).map(([what, n]) => `${what} ${n}`).join(', '));
		if (wrong) process.exitCode = 1;
	}
}
