// node test/typing.js [DIR...]: code as it stands while someone types, and how much of the rest of the tree is still there
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { CASES, components, differ, svelte } from './judge.js';
import { read } from '../src/index.js';

/** Broken markup that Svelte's own loose mode reads, which editors already depend on. */
const LOOSE = [
	'{#if true}\n\t{let }\n\t{const x = }\n\t{let x = a / }\n{/if}', '{const a = 1 /* a */}', '{#if }\n{:else if }\n{:else }\n{/if}', '{#each }\n{/each}', '{#snippet }\n{/snippet}', '{#snippet foo}\n{/snippet}',
	'<div {}></div>\n<div foo={}></div>', "<div foo={a.}></div><div foo={'hi}'.}></div>", '<Component onclick={() => x.} /><input bind:value={a.} />', 'asd{a.}asd\n{foo[bar.]}', '{#if x.}{/if}', '{#each array as item (item.)}{/each}', '{#each array as item (f(item.))}{/each}', '{#each obj. as item}{/each}', '{#each  obj.  as item}{/each}', '{#await x.}{/await}', '{#await x. then y}{/await}', '{#await x.y. catch y}{/await}', '{#key x.}{/key}{@html x.}{@const a = x.}',
	'<div>\n\t<Comp foo={bar}\n</div>\n\n<div>\n\t<span foo={bar}\n</div>', '{#if foo}\n\t<Comp foo={bar}\n{/if}', '{#if foo}\n\t<Comp foo={bar}\n\t{#if bar}\n\t\t{bar}\n\t{/if}\n{/if}\n\n<div foo={bar}', '<div>\n\t<Comp>\n</div>', '<div>\n\t<span\n</div>', '<div>\n\t<Comp.\n</div>\n\n<div>\n\t<comp.\n</div>', '{#if foo}\n\t<div>\n{/if}', '<div>\n<p>hi</p>\n\n<open-ended'
];

/** @typedef {[name: string, from: number, to: number, text: string]} Edit */
/** @type {[string, string][]} */
const TYPED = [['{', '{'], ['<', '<'], ['<C', '<Comp'], ['{#if', '{#if '], ['{}', '{}'], ['a.', 'a.'], ['(', '('], ['"', '"'], ['let', 'let '], ['const', 'const x = '], ['if', 'if (']];

/**
 * One of each kind of edit, at places a seed picks.
 * @param {string} source
 * @param {(n: number) => number} random
 * @returns {Edit[]}
 */
export function edits(source, random) {
	const /** @type {Edit[]} */ all = [], words = [...source.matchAll(/[\w$]+/g)], marks = [...source.matchAll(/[)}\]>"'`]|<\/\w+>|\{\/\w+\}/g)], lines = [...source.matchAll(/\S.*$/gm)];
	const pick = /** @template T @returns {T | undefined} */ (/** @type {T[]} */ list) => list[random(list.length || 1)];
	const line = pick(lines), word = pick(words), mark = pick(marks), at = pick(words), into = pick(lines);
	if (line) { const from = line.index + 1 + random(line[0].length); all.push(['half a line', from, line.index + line[0].length, '']); }
	if (word) { const end = word.index + word[0].length; all.push(['a dot', end, end, '.']); }
	if (mark) all.push(['no closing', mark.index, mark.index + mark[0].length, '']);
	if (at) all.push(['no name', at.index, at.index + at[0].length, '']);
	if (into) { const [, text] = /** @type {[string, string]} */ (pick(TYPED)); all.push(['a new line', into.index, into.index, text + '\n']); }
	return all;
}
/** @type {(node: any, shift: number) => string} */
const key = (node, shift) => `${node.type} ${node.start + shift} ${node.end + shift}`;
/**
 * @param {any} root
 * @param {(node: any) => void} each
 */
function nodes(root, each) {
	/** @type {(node: any) => void} */
	const visit = (node) => {
		if (typeof node !== 'object' || node === null) return;
		if (Array.isArray(node)) return node.forEach(visit);
		if (typeof node.type === 'string' && typeof node.start === 'number' && node.type !== 'Text') each(node);
		for (const name in node) if (name !== 'loc' && name !== 'name_loc' && name !== 'comments' && !name.endsWith('Comments')) visit(node[name]);
	};
	visit(root);
}
/**
 * How many nodes the edit does not touch, and how many of those a tree still has.
 * @param {any} before
 * @param {any} after
 * @param {Edit} options
 * @returns {[number, number]}
 */
export function kept(before, after, [, from, to, text]) {
	/** @type {Set<string>} */
	const has = new Set();
	if (after) nodes(after, (node) => has.add(key(node, 0)));
	let all = 0, still = 0;
	nodes(before, (node) => {
		const shift = node.end < from ? 0 : node.start > to ? text.length - (to - from) : null;
		if (shift === null) return;
		all++;
		if (has.has(key(node, shift))) still++;
	});
	return [all, still];
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
	let unlike = 0;
	for (const source of LOOSE) {
		const found = differ(read(source, { types: true, recover: true }).root, svelte(source, true));
		if (found) { unlike++; console.log(`${JSON.stringify(source)}: ${found}`); }
	}
	if (!process.env.RAW) console.log(`loose: ${LOOSE.length - unlike} of ${LOOSE.length} the same as Svelte`);
	if (unlike) process.exitCode = 1;
	let agree = 0, given = 0, more = 0, fewer = 0;
	let seed = 11;
	/** @type {(n: number) => number} */
	const random = (n) => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return (seed >>> 8) % n; };
	const [part, parts] = (process.env.PART ?? '0/1').split('/').map(Number), dirs = process.argv.slice(2), rounds = Number(process.env.ROUNDS ?? (dirs.length ? 1 : 20)), worst = process.env.WORST ? Number(process.env.WORST) : 0;
	const sources = dirs.length ? components(dirs).filter((_, i) => i % parts === part).map((f) => readFileSync(f, 'utf8')) : CASES;
	const /** @type {Map<string, number[]>} */ sums = new Map(), /** @type {[number, string][]} */ bad = [];
	for (const source of sources) {
		const whole = read(source, { types: true });
		if (whole.error) continue;
		for (let i = 0; i < rounds; i++) for (const edit of edits(source, random)) {
			const [name, from, to, text] = edit, broken = source.slice(0, from) + text + source.slice(to);
			const ours = read(broken, { types: true, recover: true });
			if (!ours.error) continue;
			/** @type {any} */
			let theirs = null;
			try { theirs = svelte(broken, true); } catch {}
			const [all, mine] = kept(whole.root, ours.root, edit), [, other] = kept(whole.root, theirs, edit);
			if (theirs && mine > other) more++; else if (mine < other) fewer++;
			if (!all) continue;
			const before = source.slice(0, from), where = before.lastIndexOf('<script') > before.lastIndexOf('</script') ? 'script' : before.lastIndexOf('<style') > before.lastIndexOf('</style') ? 'style' : 'markup';
			const row = sums.get(`${where}, ${name}`) ?? [0, 0, 0, 0];
			row[0]++; row[1] += mine / all; row[2] += other / all; if (theirs) { row[3]++; given++; const found = differ(ours.root, theirs); if (!found) agree++; else if (process.env.UNLIKE) console.log(`${found}   …${broken.slice(Math.max(0, from - 60), from)}⟦${text}⟧${broken.slice(from + text.length, from + 50)}…`.replace(/\n/g, '⏎')); }
			sums.set(`${where}, ${name}`, row);
			if (worst) bad.push([(mine - all) , `${mine}/${all} ${where}, ${name}: …${broken.slice(Math.max(0, from - 50), from)}⟦${text}⟧${broken.slice(from + text.length, from + 40)}…`.replace(/\n/g, '⏎')]);
		}
	}
	if (process.env.RAW) console.log(JSON.stringify([...sums]));
	else for (const [name, [n, mine, other, trees]] of [...sums].sort()) console.log(`${name.padEnd(22)} ${String(n).padStart(6)} broken   kept ${(100 * mine / n).toFixed(1)}%   Svelte ${(100 * other / n).toFixed(1)}%, a tree for ${(100 * trees / n).toFixed(0)}%`);
	if (!process.env.RAW) console.log(`where Svelte has a tree: ${agree} of ${given} the same, more of the rest kept in ${more}, less in ${fewer}`);
	for (const [, what] of bad.sort((a, b) => a[0] - b[0]).slice(0, worst)) console.log(what);
}
