// node test/style.ts [DIR...]: every stylesheet and every <style> under the directories, and each one damaged, against Svelte's parseCss
import { readFileSync } from 'node:fs';
import { parseCss } from 'svelte/compiler';
import { damage } from './damage.ts';
import { components, differ } from './judge.ts';
import { parse_css } from '../src/index.ts';

const CASES = [
	'', 'a{}', 'a { color: red }', 'a, b > c + d ~ e || f g { x: 1; y: 2; }', '.a.b#c::before:hover{x:y}', ':is(.a, #b):not(c) { x: y }', ':nth-child(2n + 1 of .a), :nth-child(even), :nth-child(-n+3), :nth-child( 2n+1 ) {}',
	'[a], [a=b], [a="b c" i], [ a ~= \'x\' ] {}', '*|a, svg|*, *|* {}', '@media (min-width: 1px) { a { x: y } }', '@import "a";', '@font-face { src: url(a;b{}) }', '@keyframes x { from { a: b } 50.5% { a: c } to {} }',
	'a { b { c: d } & e { f: g } &:hover {} > h {} }', '/* x */ a /* y */ { /* z */ b: /* c */ d /* e */ e; /* f */ }', '<!-- a {} -->', 'a { --x: ; --y:{a:b}; }', 'a { b: "}" }', '\\31 a, .a\\:b, .\\0000e9x {}', 'a{b:c;}}', 'a { : }', 'a {', 'a { b }', '> {}', '.1a {}', 'a:global(.b) :global { c {} }', '::part(a), ::slotted(a b) {}', 'a { b/* c */: d }', 'é, 日本 {}'
];
/** Svelte leaves what its compiler notes on the tree it hands out. */
const bare = (node: any): any => (Array.isArray(node) ? node.map(bare) : typeof node === 'object' && node !== null ? Object.fromEntries(Object.entries(node).filter(([key]) => key !== 'metadata').map(([key, value]) => [key, bare(value)])) : node);
let same = 0, refused = 0, place = 0, wrong = 0;
function look(source: string) {
	let ours: any, theirs: any, no: any, nos: any;
	try { theirs = parseCss(source); } catch (error) { no = error; }
	try { ours = parse_css(source); } catch (error) { nos = error; }
	if (no && nos && nos.code === no.code) { refused++; if (no.position[0] === nos.start && no.position[1] === nos.end) place++; return; }
	const found = no || nos ? `${nos ? (nos.code ?? nos.stack) : 'read'} for ${no ? no.code : 'read'}` : differ(ours, bare(theirs));
	if (found === null) same++;
	else if (++wrong <= 15) console.log(`${JSON.stringify(source.slice(0, 200))}: ${found}`);
}
const sheets: string[] = [...CASES], dirs = process.argv.slice(2);
for (const file of components(dirs)) for (const [, text] of readFileSync(file, 'utf8').matchAll(/<style[^>]*>([^]*?)<\/style/g)) sheets.push(text);
for (const file of components(dirs, '.css')) sheets.push(readFileSync(file, 'utf8'));
const [part, parts] = (process.env.PART ?? '0/1').split('/').map(Number), damaged = damage(3 + part);
sheets.forEach((sheet, n) => { if (n % parts !== part) return; look(sheet); if (sheet.length < 20000) for (let i = 0; i < (dirs.length ? 12 : 300); i++) look(damaged(sheet)); });
console.log(`style: ${sheets.length} sheets, ${same} read the same, ${refused} refused by both (${place} at the same place), ${wrong} wrong`);
if (wrong) process.exitCode = 1;
