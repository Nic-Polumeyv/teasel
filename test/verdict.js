// node test/verdict.js [SEED] [ROUNDS]: on the cases damaged, read and refused where Svelte reads and refuses, with the same tree
import { damage } from './damage.js';
import { CASES, differ, meant as listed, svelte } from './judge.js';
import { read } from '../src/index.js';

const damaged = damage(Number(process.argv[2] ?? 1)), rounds = Number(process.argv[3] ?? 60);
/** @type {Map<string, [number, string]>} */
const places = new Map();
/** @type {Map<string, [number, string]>} */
const kinds = new Map();
let n = 0, same = 0, neither = 0, place = 0, meant = 0, wrong = 0;
for (const one of CASES) for (let i = 0; i < rounds; i++) {
	const source = damaged(one), ours = read(source, { types: true });
	if (ours.error?.code === 'outside') continue;
	n++;
	let /** @type {any} */ theirs, /** @type {any} */ no, kind = '';
	try { theirs = svelte(source); } catch (error) { no = error; }
	if (ours.error !== null && no) { neither++; if (no.code === ours.error.code && no.position?.[0] === ours.error.start) place++; else if (process.env.PLACES) { const far = no.position ? ours.error.start - no.position[0] : 'none'; const k = `${ours.error.code}(${ours.error.value.slice(0, 22)}) for ${no.code}(${String(no.message).split('\n')[0].slice(0, 44)}) ${far === 0 ? 'same place' : far === 'none' ? 'no place' : far > 0 ? 'later' : 'sooner'}`, was = places.get(k); if (!was) places.set(k, [1, source]); else { was[0]++; if (source.length < was[1].length) was[1] = source; } } }
	else if (ours.error !== null) kind = `we refuse: ${ours.error.code} ${ours.error.value}`;
	else if (no) kind = `we read: ${no.code} ${String(no.message).split('\n')[0]}`;
	else { const found = differ(ours.root, theirs); if (found) kind = `tree: ${found}`; else same++; }
	if (!kind) continue;
	if (listed(kind, source)) { meant++; continue; }
	wrong++;
	kind = kind.replace(/\d+/g, 'N');
	const seen = kinds.get(kind);
	if (!seen) kinds.set(kind, [1, source]);
	else { seen[0]++; if (source.length < seen[1].length) seen[1] = source; }
}
if (process.env.PLACES) for (const [kind, [count, source]] of [...places].sort((a, b) => b[1][0] - a[1][0]).slice(0, 60)) console.log(`PLACE ${count} ${kind}  ${JSON.stringify(source).slice(0, 150)}`);
console.log(`verdict: ${n} damaged, ${same} the same tree, ${neither} refused by both (${place} with the same code and place), ${meant} differ as listed, ${wrong} wrong`);
for (const [kind, [count, source]] of [...kinds].sort((a, b) => b[1][0] - a[1][0]).slice(0, 20)) console.log(`  ${count} ${kind.slice(0, 120)}  ${JSON.stringify(source).replace(/[^\x20-\x7e]/g, (c) => `<U+${/** @type {number} */ (c.codePointAt(0)).toString(16)}>`).slice(0, 130)}`);
if (wrong) process.exitCode = 1;
