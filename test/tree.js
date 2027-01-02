// node test/tree.js [DIR...]: Svelte's own trees hold to tree.ts, and the judge sees every error planted in one
/** @import { Kind } from '../src/types.js' */
import { readFileSync } from 'node:fs';
import { TREE } from '../src/tree.js';
import { CASES, components, differ, svelte } from './judge.js';

const FREE = new Set(['type', 'start', 'end', 'loc', 'leadingComments', 'trailingComments']);
const fields = Object.fromEntries(Object.entries(TREE).map(([kind, text]) => [kind, new Map(text.split(' ').filter(Boolean).map((f) => [f.replace(/[?*]/g, ''), f]))]));
let trees = 0, nodes = 0, missed = 0, planted = 0;
/** @type {Set<string>} */
const broken = new Set();

/** @param {any} node */
function hold(node) {
	if (typeof node !== 'object' || node === null || node instanceof RegExp) return;
	if (Array.isArray(node)) return node.forEach(hold);
	const known = typeof node.type === 'string' && (node.type === 'Fragment' || 'start' in node) ? fields[/** @type {Kind} */ (node.type)] : undefined;
	if (known) {
		nodes++;
		for (const key of Object.keys(node)) {
			if (FREE.has(key) || node[key] === undefined) continue;
			const mark = known.get(key);
			if (!mark) broken.add(`${node.type}.${key} is not in the table`);
			else if (!mark.endsWith('*') && key !== 'name_loc' && (Array.isArray(node[key]) ? node[key].some((n) => n?.type && 'start' in n) : node[key]?.type && 'start' in node[key])) broken.add(`${node.type}.${key} holds nodes`);
		}
		for (const [key, mark] of known) if (!mark.includes('?') && !(key in node)) broken.add(`${node.type}.${key} is missing`);
	} else if (typeof node.type === 'string' && 'start' in node) broken.add(`${node.type} is not in the table`);
	for (const key of Object.keys(node)) if (key !== 'loc' && key !== 'name_loc') hold(node[key]);
}

/** @param {string} source */
function plant(source) {
	/** @type {[any, string][]} */
	const sites = [];
	const right = svelte(source), wrong = svelte(source);
	if (differ(right, wrong)) { missed++; return; }
	(function walk(/** @type {any} */ node) {
		if (typeof node !== 'object' || node === null) return;
		for (const key of Object.keys(node)) { sites.push([node, key]); walk(node[key]); }
	})(wrong);
	for (const [node, key] of sites) {
		const was = node[key];
		if (was === undefined) continue;
		const errors = [was === null ? 0 : null, typeof was === 'number' ? was + 1 : typeof was === 'string' ? was + 'x' : typeof was === 'boolean' ? !was : Array.isArray(was) ? [...was, null] : { ...was, extra: 1 }];
		for (const error of errors) {
			node[key] = error;
			planted++;
			if (!differ(wrong, right)) missed++;
			node[key] = was;
		}
	}
}

/** @type {(source: string) => void} */
const judge = (source) => { let tree; try { tree = svelte(source); } catch { return; } trees++; hold(tree); };
for (const source of CASES) { judge(source); plant(source); }
for (const file of components(process.argv.slice(2))) judge(readFileSync(file, 'utf8'));
console.log(`tree: ${trees} trees, ${nodes} nodes, ${broken.size} breaks; judge: ${planted} errors planted, ${missed} missed`);
for (const line of broken) console.log('  ' + line);
if (broken.size || missed) process.exitCode = 1;
