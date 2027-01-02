// node test/log.js [DIR...]: the name each entry of the log is found to mean, against the scopes Svelte builds by walking
import { readFileSync } from 'node:fs';
import { CASES, components } from './judge.js';
import { read } from '../src/index.js';
import { BLOCKS, DECLARES } from '../src/scopes.js';

const phases = new URL('../node_modules/svelte/src/compiler/phases/', import.meta.url);
const { parse } = await import(phases + '1-parse/index.js');
const { remove_typescript_nodes } = await import(phases + '1-parse/remove_typescript_nodes.js');
const { create_scopes, ScopeRoot } = await import(phases + 'scope.js');
const state = await import(new URL('../state.js', phases).href);

/** An `{#each}`'s index: Svelte makes its name up, without a place. */
const INDEX = -2;
let same = 0, wrong = 0, files = 0;
/** @type {(source: string, at: number) => string} */
const where = (source, at) => (at < 0 ? 'nothing' : `${at} (${source.slice(at, at + 12).split('\n')[0]})`);

/**
 * @param {string} name
 * @param {string} source
 */
function look(name, source) {
	const ours = read(source);
	if (ours.error !== null) return;
	state.reset({ warning: () => false, filename: name });
	const root = parse(source), scopes = new ScopeRoot(), empty = { type: 'Program', sourceType: 'module', start: -1, end: -1, body: [] };
	/** @type {Map<number, number>} */
	const theirs = new Map();
	/** @type {(scope: any) => number} */
	const depth = (scope) => { let n = 0; for (; scope; scope = scope.parent) n++; return n; };
	let /** @type {any} */ template_root, /** @type {any} */ module, /** @type {any} */ instance, /** @type {any} */ template;
	try {
		module = create_scopes(root.module ? remove_typescript_nodes(root.module.content) : empty, scopes, false, null);
		instance = create_scopes(root.instance ? remove_typescript_nodes(root.instance.content) : empty, scopes, true, module.scope);
		template_root = remove_typescript_nodes(root.fragment);
		template = create_scopes(template_root, scopes, false, instance.scope);
	} catch { return; }
	files++;
	// Svelte takes the two words of `import.meta` and the names of `export { a } from` for references
	/** @type {Set<number>} */
	const none = new Set();
	(function walk(/** @type {any} */ node) {
		if (typeof node !== 'object' || node === null) return;
		if (Array.isArray(node)) return node.forEach(walk);
		if (node.type === 'MetaProperty') none.add(node.meta.start).add(node.property.start);
		if (node.type === 'ExportNamedDeclaration' && node.source) for (const one of node.specifiers) none.add(one.local.start);
		for (const key in node) if (key !== 'metadata' && key !== 'loc') walk(node[key]);
	})([root.module, root.instance, template_root]);
	const /** @type {string[]} */ unplaced = [], /** @type {string[]} */ left = [], met = new Set();
	/** @type {any[]} */
	const scopes_of = [module, instance, template].flatMap((part) => [part.scope, ...part.scopes.values()]);
	// a component's own scopes are on its node and not in the map
	(function walk(/** @type {any} */ node) {
		if (typeof node !== 'object' || node === null) return;
		if (Array.isArray(node)) return node.forEach(walk);
		if (node.metadata?.scopes) scopes_of.push(...(/** @type {any[]} */ (Object.values(node.metadata.scopes))));
		for (const key in node) if (key !== 'metadata' && key !== 'loc') walk(node[key]);
	})(template_root);
	{
		// the innermost scope a name is noted in is the one it stands in
		for (const scope of [.../** @type {Set<any>} */ (new Set(scopes_of))].sort((a, b) => depth(b) - depth(a))) {
			for (const [name, list] of scope.references) for (const { node } of list) {
				const binding = scope.get(name);
				if (node.start === undefined && !met.has(node)) met.add(node), unplaced.push(`${name} ${binding ? (binding.node.start ?? INDEX) : -1}`);
				if (node.start >= 0 && !theirs.has(node.start)) theirs.set(node.start, binding ? (binding.node.start ?? INDEX) : -1);
			}
		}
	}
	const options = ours.root.options ?? { start: 0, end: 0 };
	// a name declared twice is one name, whichever of the two places stands for it
	/** @type {Map<number, number>} */
	const rows = new Map();
	for (let i = 0; i < ours.refs.length; i += 4) if (ours.refs[i + 3] & DECLARES) rows.set(ours.refs[i], i);
	for (let i = 0; i < ours.refs.length; i += 4) {
		// Svelte takes the options out before it looks for names
		if (ours.refs[i + 1] === 0 || ours.refs[i + 3] & DECLARES || (ours.refs[i] >= options.start && ours.refs[i] < options.end)) continue;
		const at = ours.refs[i], row = ours.found[i >> 2], mine = row === -1 ? -1 : ours.refs[row], yours = theirs.get(at);
		theirs.delete(at);
		const twin = row !== -1 && mine !== yours ? rows.get(/** @type {number} */ (yours)) : undefined;
		if (mine === yours || (twin !== undefined && ours.refs[twin + 1] === ours.refs[row + 1] && ours.refs[twin + 2] === ours.refs[row + 2]) || (yours === INDEX && row !== -1 && ours.refs[row + 3] === (DECLARES | BLOCKS) && ours.names[ours.refs[row + 1]] === ours.names[ours.refs[i + 1]])) same++;
		else if (yours === undefined) left.push(`${ours.names[ours.refs[i + 1]]} ${mine}`);
		else if (++wrong <= 20) console.log(`${name}: ${where(source, at)} is ${where(source, mine)}, and Svelte says ${yours === undefined ? 'it is no reference' : where(source, yours)}`);
	}
	unplaced.sort(); left.sort();
	if (String(unplaced) !== String(left)) { if (++wrong <= 20) console.log(`${name}: made-up references ${left} for ${unplaced}`); } else same += left.length;
	for (const [at, yours] of theirs) if (!rows.has(at) && !none.has(at) && ++wrong <= 20) console.log(`${name}: ${where(source, at)} is not in the log, and Svelte says ${where(source, yours)}`);
}
for (const source of CASES) if (!source.includes('export =')) look(JSON.stringify(source), source);
const [part, parts] = (process.env.PART ?? '0/1').split('/').map(Number);
for (const [i, file] of components(process.argv.slice(2)).entries()) if (i % parts === part) look(file, readFileSync(file, 'utf8'));
console.log(`log: ${files} components, ${same} names the same, ${wrong} wrong`);
if (wrong) process.exitCode = 1;
