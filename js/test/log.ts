// node test/log.ts [DIR...]: the name each entry of the log is found to mean, against the scopes Svelte builds by walking
import { readFileSync } from 'node:fs';
import { CASES, components } from './judge.ts';
import { read } from '../src/index.ts';
import { BLOCKS, DECLARES } from '../src/scopes.ts';

const phases = new URL('../node_modules/svelte/src/compiler/phases/', import.meta.url);
const { parse } = await import(phases + '1-parse/index.js');
const { remove_typescript_nodes } = await import(phases + '1-parse/remove_typescript_nodes.js');
const { create_scopes, ScopeRoot } = await import(phases + 'scope.js');
const state = await import(new URL('../state.js', phases).href);

/** An `{#each}`'s index: Svelte makes its name up, without a place. */
const INDEX = -2;
let same = 0, wrong = 0, files = 0;
const where = (source: string, at: number) => (at < 0 ? 'nothing' : `${at} (${source.slice(at, at + 12).split('\n')[0]})`);

function look(name: string, source: string) {
	const ours = read(source);
	if (ours.error !== null) return;
	state.reset({ warning: () => false, filename: name });
	const root = parse(source), scopes = new ScopeRoot(), empty = { type: 'Program', sourceType: 'module', start: -1, end: -1, body: [] };
	const theirs = new Map<number, number>();
	let module: any, instance: any, template: any;
	try {
		module = create_scopes(root.module ? remove_typescript_nodes(root.module.content) : empty, scopes, false, null);
		instance = create_scopes(root.instance ? remove_typescript_nodes(root.instance.content) : empty, scopes, true, module.scope);
		template = create_scopes(remove_typescript_nodes(root.fragment), scopes, false, instance.scope);
	} catch { return; }
	files++;
	for (const part of [module, instance, template]) {
		for (const scope of new Set<any>([part.scope, ...part.scopes.values()])) {
			for (const [name, list] of scope.references) for (const { node } of list) {
				const binding = scope.get(name);
				if (node.start >= 0 && !theirs.has(node.start)) theirs.set(node.start, binding ? (binding.node.start ?? INDEX) : -1);
			}
		}
	}
	// a name declared twice is one name, whichever of the two places stands for it
	const rows = new Map<number, number>();
	for (let i = 0; i < ours.refs.length; i += 4) if (ours.refs[i + 3] & DECLARES) rows.set(ours.refs[i], i);
	for (let i = 0; i < ours.refs.length; i += 4) {
		if (ours.refs[i + 1] === 0 || ours.refs[i + 3] & DECLARES) continue;
		const at = ours.refs[i], row = ours.found[i >> 2], mine = row === -1 ? -1 : ours.refs[row], yours = theirs.get(at);
		theirs.delete(at);
		const twin = row !== -1 && mine !== yours ? rows.get(yours!) : undefined;
		if (mine === yours || (twin !== undefined && ours.refs[twin + 1] === ours.refs[row + 1] && ours.refs[twin + 2] === ours.refs[row + 2]) || (yours === INDEX && row !== -1 && ours.refs[row + 3] === (DECLARES | BLOCKS) && ours.names[ours.refs[row + 1]] === ours.names[ours.refs[i + 1]])) same++;
		else if (++wrong <= 20) console.log(`${name}: ${where(source, at)} is ${where(source, mine)}, and Svelte says ${yours === undefined ? 'it is no reference' : where(source, yours)}`);
	}
	for (const [at, yours] of theirs) if (!rows.has(at) && ++wrong <= 20) console.log(`${name}: ${where(source, at)} is not in the log, and Svelte says ${where(source, yours)}`);
}
for (const source of CASES) look(JSON.stringify(source), source);
for (const file of components(process.argv.slice(2))) look(file, readFileSync(file, 'utf8'));
console.log(`log: ${files} components, ${same} names the same, ${wrong} wrong`);
if (wrong) process.exitCode = 1;
