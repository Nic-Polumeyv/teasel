// node test/scopes.js [DIR...]: Svelte's scopes made from the answer, with no walk, against the ones Svelte makes by walking
/** @import { Answer, Node } from '../src/types.js' */
import { readFileSync } from 'node:fs';
import { CASES, components } from './judge.js';
import { read } from '../src/index.js';
import { BLOCKS, BODY, CHANGES, CONSTS, DECLARES, FUNCTIONS, IMPLIED, IMPORTS, LETS, PARAMS, VARS, WAITS, WRITE } from '../src/scopes.js';
import { HAS_ASSIGNMENT, HAS_AWAIT, HAS_CALL, HAS_MEMBER, HAS_SPREAD, PARENTHESIZED } from '../src/script.js';

const compiler = new URL('../node_modules/svelte/src/compiler/', import.meta.url).href;
const { parse } = await import(compiler + 'phases/1-parse/index.js');
const { remove_typescript_nodes } = await import(compiler + 'phases/1-parse/remove_typescript_nodes.js');
const { create_scopes, Scope, ScopeRoot } = await import(compiler + 'phases/scope.js');
const { determine_slot } = await import(compiler + 'utils/slot.js');
const state = await import(compiler + 'state.js');

const COMPONENTS = new Set(['Component', 'SvelteComponent', 'SvelteSelf']);
/** Elements whose names Svelte keeps apart from those around them. */
const ELEMENTS = new Set(['RegularElement', 'SlotElement', 'SvelteElement', 'SvelteFragment']);
const FUNCTION = new Set(['ArrowFunctionExpression', 'FunctionExpression', 'FunctionDeclaration']);
/** @type {Record<number, string>} */
const KINDS = { [LETS]: 'let', [CONSTS]: 'const', [VARS]: 'var', [FUNCTIONS]: 'function', [IMPORTS]: 'import' };

/** @typedef {{ parts: any[]; scopes: Map<any, any>; slots: Map<any, Record<string, any>>; waits: boolean[] }} Made */

/**
 * One loop over the scopes, and two over the names.
 * @param {Answer} options
 * @returns {Made}
 */
function make({ root, refs, scopes: tree, names, nodes, givers, owners }) {
	const all = new ScopeRoot(), module = new Scope(all, null, false), instance = new Scope(all, module, false), template = new Scope(all, instance, false);
	const /** @type {any[]} */ made = [module, instance], /** @type {Map<any, any>} */ scopes = new Map(), /** @type {Map<any, Record<string, any>>} */ slots = new Map(), /** @type {Map<any, any>} */ placed = new Map(), /** @type {Map<number, any>} */ below = new Map();
	// Svelte takes the options out before it looks for names
	const optional = root.options;
	/** @type {(fragment: Node, element: Node | null) => boolean} */
	const transparent = (fragment, element) => element !== null && !element.type.endsWith('Block') && !fragment.nodes.some((/** @type {Node} */ one) => one.type === 'DeclarationTag');
	for (let s = 2; s < owners.length; s++) {
		const node = owners[s], up = tree[s * 2], outer = made[up], around = owners[up];
		/** @type {(scope: any) => void} */
		const set = (scope) => { made[s] = scope; if (!(optional && (/** @type {Node} */ (node).type === 'Fragment' ? around?.type === 'SvelteOptions' : /** @type {Node} */ (node).start >= optional.start && /** @type {Node} */ (node).end <= optional.end))) scopes.set(node, scope); };
		if (s === 2) set(template.child(false));
		else if (node === null || node === around) made[s] = outer;
		else if (node.type === 'Fragment') {
			// what `{:then pattern}` declares is the fragment's too
			const branch = around !== null && /Pattern|Identifier/.test(around.type);
			set((branch ? made[tree[up * 2]] : outer).child(transparent(node, around?.fragment === node ? around : null)));
			if (branch) below.set(up, made[s]);
		} else if (COMPONENTS.has(node.type)) {
			const base = placed.get(node) ?? outer, /** @type {Record<string, any>} */ own = { default: base.child() };
			slots.set(node, own);
			made[s] = determine_slot(node) ? base : own.default;
			for (const child of node.fragment.nodes) { const slot = determine_slot(child); if (slot !== null) placed.set(child, (own[slot] = base.child())); }
		} else if (ELEMENTS.has(node.type)) set((placed.get(node) ?? outer).child());
		else if ('fragment' in node) made[s] = placed.get(node) ?? outer;
		else if (node.type === 'BlockStatement') set(outer.child(tree[s * 2 + 1] !== BODY || around?.type === 'CatchClause'));
		else if (FUNCTION.has(node.type) || /^(For|Switch)|CatchClause/.test(node.type)) set(outer.child(true));
		else if (node.type === 'ClassExpression') made[s] = outer;
		else set(outer.child());
	}
	const /** @type {boolean[]} */ waits = [], parts = [module, instance, template], [module_at, instance_at] = [root.module?.content, root.instance?.content];
	/** @type {(at: number, program?: Node) => boolean} */
	const inside = (at, program) => program !== undefined && at >= program.start && at < program.end;
	/** @type {(at: number) => 1 | 0 | 2} */
	const part_of = (at) => (inside(at, module_at) ? 0 : inside(at, instance_at) ? 1 : 2);
	/** @type {(i: number) => any} */
	const name_of = (i) => nodes[i >> 2] ?? { type: 'Identifier', name: names[refs[i + 1]] };
	/** @type {(i: number) => any} */
	const where = (i) => made[refs[i + 3] & DECLARES && (refs[i + 3] & 0x70) === VARS ? refs[i + 3] >> 8 : refs[i + 2]];
	for (let part = 0; part < 3; part++) {
		/** @type {number[]} */
		const rows = [];
		for (let i = 0; i < refs.length; i += 4) if (part_of(refs[i]) === part && !inside(refs[i], root.options ?? undefined)) rows.push(i);
		waits[part] = false;
		for (const i of rows) {
			const flags = refs[i + 3], scope = where(i), node = name_of(i), giver = givers[i >> 2];
			if (refs[i + 1] === 0) {
				let s = refs[i + 2];
				if (flags & WAITS) { while (s > 2 && !FUNCTION.has(owners[s]?.type ?? '')) s = tree[s * 2]; waits[part] ||= s <= 2; }
				continue;
			}
			if (!(flags & DECLARES)) continue;
			const kind = flags & 0x70, owner = owners[refs[i + 2]];
			if (kind === PARAMS) {
				if (/** @type {Node} */ (owner).type === 'SnippetBlock') scope.declare(node, 'snippet', 'let');
				else { const last = /** @type {Node} */ (owner).params.at(-1); scope.declare(node, 'normal', last.type === 'RestElement' && node.start >= last.start ? 'rest_param' : 'param'); }
			} else if (/** @type {Node} */ (giver).type === 'VariableDeclarator') {
				const plain = /** @type {Node} */ (giver).id.type === 'Identifier', binding = scope.declare(node, kind === BLOCKS ? 'template' : 'normal', KINDS[kind] ?? 'const', plain ? /** @type {Node} */ (giver).init : null);
				if (!plain && /** @type {Node} */ (giver).init) binding.touches.push({ value: /** @type {Node} */ (giver).init, scope });
				binding.metadata = { is_template_declaration: true };
				const list = scope.declarators.get(giver);
				if (list === undefined) scope.declarators.set(giver, [binding]); else list.push(binding);
			} else if (/** @type {Node} */ (giver).type === 'LetDirective') {
				const id = /** @type {Node} */ (giver).expression ? node : { ...node, start: /** @type {Node} */ (giver).start, end: /** @type {Node} */ (giver).end }, binding = scope.declare(id, 'template', 'const'), list = scope.declarators.get(giver);
				if (list === undefined) scope.declarators.set(giver, [binding]); else list.push(binding);
			} else if (/** @type {Node} */ (giver).type === 'EachBlock') {
				if (nodes[i >> 2] === null) scope.declare(node, /** @type {Node} */ (giver).key && (/** @type {Node} */ (giver).key.type !== 'Identifier' || /** @type {Node} */ (giver).key.name !== /** @type {Node} */ (giver).index) ? 'template' : 'static', 'const', giver);
				else scope.declare(node, 'each', 'const').metadata = { inside_rest: in_rest(/** @type {Node} */ (giver).context, node.start) };
			} else if (/** @type {Node} */ (giver).type === 'AwaitBlock') { below.get(refs[i + 2]).declare(node, 'template', 'const'); scope.declare(node, 'normal', 'const'); }
			// Svelte does not know `import a = require('a')`
			else if (/** @type {Node} */ (giver).type !== 'ClassExpression' && /** @type {Node} */ (giver).type !== 'TSImportEqualsDeclaration') scope.declare(node, 'normal', KINDS[kind], /** @type {Node} */ (giver).type === 'FunctionExpression' || /** @type {Node} */ (giver).type === 'CatchClause' ? null : giver);
		}
		if (part === 2) for (const owner of new Set(owners)) if (owner?.type === 'EachBlock') all.unique('$$index');
		for (const i of rows) if (refs[i + 3] & IMPLIED && !(refs[i + 3] & DECLARES) && instance.get(names[refs[i + 1]]) === null) instance.declare(name_of(i), 'legacy_reactive', 'let');
		const path = paths(part === 2 ? root.fragment : part === 1 ? instance_at : module_at);
		for (const i of rows) {
			const flags = refs[i + 3], kind = flags & DECLARES ? flags & 0x70 : 0, giver = givers[i >> 2];
			if (refs[i + 1] === 0 || kind === IMPORTS || (giver?.type === 'EachBlock' && nodes[i >> 2] === null)) continue;
			// a function's own name is looked up from inside of it
			const scope = kind === FUNCTIONS ? scopes.get(giver) : where(i);
			if (kind === BLOCKS && /** @type {Node} */ (giver).type === 'LetDirective') { const id = scope.declarators.get(giver).find((/** @type {any} */ one) => one.node.name === names[refs[i + 1]]).node; scope.reference(id, path.around(refs[i], /** @type {Node} */ (giver))); }
			else scope.reference(name_of(i), path.to(nodes[i >> 2], refs[i]));
		}
		for (const i of rows) {
			const flags = refs[i + 3], scope = where(i), giver = givers[i >> 2], node = nodes[i >> 2];
			if (flags & DECLARES || refs[i + 1] === 0 || !(flags & (WRITE | CHANGES))) continue;
			const binding = scope.get(names[refs[i + 1]]);
			if (binding === null || binding.node === node) continue;
			if (flags & CHANGES) { binding.mutated = true; continue; }
			const value = /** @type {Node} */ (giver).type === 'AssignmentExpression' ? /** @type {Node} */ (giver).right : /** @type {Node} */ (giver).type === 'UpdateExpression' ? /** @type {Node} */ (giver).argument : /** @type {Node} */ (giver).type === 'BindDirective' ? /** @type {Node} */ (giver).expression : /** @type {Node} */ (giver).await && part > 0 && scope.function_depth === 1 ? { type: 'Identifier', name: '$$value' } : null;
			if (value !== null) { binding.reassigned = true; binding.touches.push({ value, scope: /** @type {Node} */ (giver).type === 'ForOfStatement' ? made[tree[refs[i + 2] * 2]] : scope }); }
		}
	}
	// the parameters and what the body declares end up in the same function
	for (const owner of owners) if (owner?.type === 'SnippetBlock') for (const name of scopes.get(owner.body)?.declarations.keys() ?? []) if (scopes.get(owner).declarations.has(name)) throw { code: 'declaration_duplicate' };
	return { parts, scopes, slots, waits };
}
/** @type {(node: any, take: (child: any) => void) => void} */
const each_child = (node, take) => {
	for (const key in node) {
		if (key === 'metadata' || key === 'loc' || key === 'name_loc' || key === 'parent') continue;
		const value = node[key];
		if (Array.isArray(value)) { for (const one of value) if (typeof one?.type === 'string') take(one); } else if (typeof value?.type === 'string') take(value);
	}
};
/**
 * @param {Node} pattern
 * @param {number} at
 * @returns {boolean}
 */
function in_rest(pattern, at) {
	let found = false;
	(function look(/** @type {any} */ node, /** @type {boolean} */ rest) { if (node.type === 'Identifier') found ||= rest && node.start === at; each_child(node, (one) => look(one, rest || node.type === 'RestElement')); })(pattern, false);
	return found;
}
/**
 * The nodes around a name: by the name's own node, and for a name that has none by its place.
 * @param {any} root
 */
function paths(root) {
	/** @type {Map<any, any[]>} */
	const all = new Map();
	if (root) (function walk(/** @type {any} */ node, /** @type {any[]} */ path, /** @type {boolean} */ unseen) { all.set(node, path); const inner = unseen ? path : [...path, node]; each_child(node, (one) => walk(one, inner, (one === node.body && node.type === 'EachBlock') || (one === node.fragment && COMPONENTS.has(node.type)))); })(root, [], false);
	return {
		/** @returns {any[]} */ to(/** @type {any} */ node, /** @type {number} */ at) {
			if (node !== null) { const path = all.get(node); if (path === undefined) throw new Error(`the node of ${node.name} at ${at} is not in the tree`); return path; }
			let inner = root;
			for (let next = root; next; ) { inner = next; next = undefined; each_child(inner, (one) => { const list = one.type === 'Fragment' ? one.nodes : [one]; if (list.some((/** @type {any} */ n) => n.start <= at && at < n.end)) next = one; }); }
			return inner.type === 'StyleDirective' ? [.../** @type {any[]} */ (all.get(inner)), inner] : /** @type {any[]} */ (all.get(inner));
		},
		around: (/** @type {number} */ _, /** @type {any} */ node) => [/** @type {any[]} */ (all.get(node)).at(-1), node]
	};
}

/**
 * A fragment has no place, so it goes by what it is of.
 * @type {WeakMap<any, string>}
 */
const titles = new WeakMap();
/** @param {any} root */
function title(root) { if (root) (function walk(/** @type {any} */ node) { for (const field of ['fragment', 'body', 'consequent', 'alternate', 'fallback', 'pending', 'then', 'catch']) if (node[field]?.type === 'Fragment') titles.set(node[field], `${node.type}${node.start}.${field}`); each_child(node, walk); })(root); }
/** @type {(node: any) => string} */
const key = (node) => (node === null || node === undefined ? 'none' : titles.get(node) ?? `${node.type}${node.start ?? ''}${node.type === 'Identifier' ? node.name : ''}`);
/**
 * All there is to know of the scopes, as lines.
 * @param {Made} options
 * @param {Set<number>} none
 * @returns {string[]}
 */
function lines({ parts, scopes, slots, waits }, none) {
	const /** @type {Map<any, string>} */ ids = new Map(), /** @type {string[]} */ out = [];
	parts.forEach((scope, i) => ids.set(scope, ['module', 'instance', 'template'][i]));
	// one that holds no names is as good as none
	for (const [node, scope] of scopes) if (!(node.type === 'Fragment' && node.nodes.every((/** @type {any} */ one) => one.type === 'Text' || one.type === 'Comment')) && !ids.has(scope)) ids.set(scope, titles.get(node) ?? `${key(node)}-${node.end}`);
	for (const [node, own] of slots) for (const name in own) if (!ids.has(own[name])) ids.set(own[name], `${key(node)} ${name}`);
	// Svelte has what a `switch` is of inside the scope of its cases, where `let` would hide it
	/** @type {Map<any, any>} */
	const heads = new Map();
	for (const [node, scope] of scopes) if (node.type === 'SwitchStatement') heads.set(scope, node.discriminant);
	const id = (/** @type {any} */ scope) => (scope === null ? 'nothing' : ids.get(scope) ?? 'a scope of nobody'), refs = (/** @type {any[]} */ list, /** @type {any} */ scope) => [...new Set(list.filter((one) => !none.has(one.node.start) && !(heads.get(scope)?.start <= one.node.start && one.node.start < heads.get(scope).end)).map((one) => `${key(one.node)}<${one.path.map(key).join('<')}`))].sort().join(', ');
	for (const [scope, name] of ids) {
		out.push(`${name}: in ${id(scope.parent)}, depth ${scope.function_depth}`);
		for (const [called, b] of scope.declarations) out.push(`${name}: ${called} is ${key(b.node)} ${b.kind} ${b.declaration_kind} from ${key(b.initial)}${b.reassigned ? ' reassigned' : ''}${b.mutated ? ' mutated' : ''} ${JSON.stringify(b.metadata)} touched ${b.touches.map((/** @type {any} */ one) => `${key(one.value)} in ${id(one.scope)}`)} used ${refs(b.references, null)}`);
		for (const [called, list] of scope.references) { const used = refs(list, scope); if (used !== '') out.push(`${name}: ${called} used ${used}`); }
		for (const [node, list] of scope.declarators) if (list.length > 0) out.push(`${name}: ${key(node)} declares ${list.map((/** @type {any} */ b) => b.node.name)}`);
	}
	out.push(`waits ${waits}`);
	return out.sort();
}

/**
 * Where we differ and mean to.
 * @type {[RegExp, string][]}
 */
const DIFFERENCES = [
	[/^AwaitBlock\d+\.(then|catch): [^]* used (Identifier[A-Z]\w*<|$)/, 'Svelte looks up the `Foo` of `{:then Foo}<Foo />` before it declares it, and takes it for a global']
];
let same = 0, wrong = 0, refused = 0, facts = 0, listed = 0;
/** @type {(name: string, what: string) => void} */
const complain = (name, what) => { if (++wrong <= 12) console.log(`${name.slice(0, 200)}\n    ${what.slice(0, 700)}`); };
/**
 * @param {string} name
 * @param {string} source
 */
function look(name, source) {
	const ours = read(source, { loc: false });
	if (ours.error !== null) return;
	state.reset({ warning: () => false, filename: name });
	const empty = { type: 'Program', sourceType: 'module', start: -1, end: -1, body: [] };
	const all = new ScopeRoot(), /** @type {Made} */ made = { parts: [], scopes: new Map(), slots: new Map(), waits: [] };
	let /** @type {any} */ root, /** @type {string | null} */ code = null, /** @type {Made | null} */ mine = null, /** @type {string | null} */ my_code = null;
	try {
		root = parse(source);
		/** @type {any} */
		let parent = null;
		for (const [i, part] of [root.module?.content ?? empty, root.instance?.content ?? empty, root.fragment].entries()) {
			const clean = part === empty ? empty : remove_typescript_nodes(part), { scope, scopes, has_await } = create_scopes(clean, all, i === 1, parent);
			parent = scope;
			made.parts.push(scope); made.waits.push(has_await);
			for (const [node, one] of scopes) if (node !== clean || i === 2) made.scopes.set(node, one);
			(function walk(/** @type {any} */ node) { if (node.metadata?.scopes) made.slots.set(node, node.metadata.scopes); each_child(node, walk); })(clean);
			if (i === 0) root.module = clean; else if (i === 1) root.instance = clean; else root.fragment = clean;
		}
	} catch (/** @type {any} */ error) { code = error.code ?? String(error); }
	if (ours.feature !== null) my_code = ours.feature.code;
	else try { mine = make(ours); } catch (/** @type {any} */ error) { my_code = error.code ?? String(error.stack); }
	if (code !== null || my_code !== null) { if (code === my_code) refused++; else complain(name, `we say ${my_code} and Svelte ${code}`); return; }
	// Svelte takes the two words of `import.meta` and the names of `export { a } from` for references
	/** @type {Set<number>} */
	const none = new Set();
	(function walk(/** @type {any} */ node) {
		if (node.type === 'MetaProperty') none.add(node.meta.start).add(node.property.start);
		if (node.type === 'ExportNamedDeclaration' && node.source) for (const one of node.specifiers) none.add(one.local.start);
		each_child(node, walk);
	})({ type: 'Root', a: root.module, b: root.instance, c: root.fragment });
	title(ours.root.fragment); title(root.fragment);
	const a = lines(/** @type {Made} */ (mine), none), b = lines(made, none);
	const at = a.findIndex((one, i) => one !== b[i]);
	if (at === -1 && a.length === b.length) same += a.length;
	else {
		const [x, y] = [a[at] ?? 'ends', b[at === -1 ? a.length : at] ?? 'ends'];
		if (DIFFERENCES.some(([one]) => one.test(x) && one.test(y))) { listed++; return; }
		let from = 0;
		while (from < x.length && x[from] === y[from]) from++;
		complain(name, `${x.slice(0, 60)} … ours ${x.slice(Math.max(0, from - 30), from + 200)}\n        Svelte ${y.slice(0, 60)} … ${y.slice(Math.max(0, from - 30), from + 200)}`);
	}
	look_at_facts(name, source, ours);
}
/**
 * What an expression in markup holds, counted by walking it, against the bits of the read.
 * @param {string} name
 * @param {string} source
 * @param {Answer} options
 */
function look_at_facts(name, source, { root, facts: list }) {
	/** @type {Map<number, number>} */
	const bits = new Map();
	for (let i = 0; i < list.length; i += 2) { if (i > 0 && list[i] <= list[i - 2]) complain(name, `facts out of order at ${list[i]}`); bits.set(list[i], list[i + 1]); }
	/** @type {(node: any, key?: boolean) => void} */
	const check = (node, key = false) => {
		let has = 0;
		(function walk(/** @type {any} */ one) {
			if (FUNCTION.has(one.type)) return;
			if (one.type === 'AwaitExpression') has |= HAS_AWAIT;
			if (one.type === 'CallExpression' || one.type === 'TaggedTemplateExpression') has |= HAS_CALL;
			if (one.type === 'MemberExpression') has |= HAS_MEMBER;
			if (one.type === 'SpreadElement' || one.type === 'RestElement') has |= HAS_SPREAD;
			if (one.type === 'AssignmentExpression' || one.type === 'UpdateExpression') has |= HAS_ASSIGNMENT;
			each_child(one, walk);
		})(node);
		let p = node.start - 1;
		for (;;) {
			const comment = root.comments.find((/** @type {any} */ one) => one.end === p + 1);
			if (comment) p = comment.start - 1; else if (/\s/.test(source[p])) p--; else break;
		}
		if (source[p] === '(' && !key) has |= PARENTHESIZED;
		const got = (bits.get(node.start) ?? 0) & (key ? ~PARENTHESIZED : -1);
		facts++;
		if (got !== has) complain(name, `the facts of \`${source.slice(node.start, node.end)}\` are ${got} for ${has}`);
	};
	(function walk(/** @type {any} */ node) {
		if (/^(ExpressionTag|HtmlTag|RenderTag|AttachTag|SpreadAttribute|AwaitBlock|KeyBlock|EachBlock)$/.test(node.type)) check(node.expression);
		if (node.type === 'IfBlock') check(node.test);
		if (node.type === 'EachBlock' && node.key) check(node.key, true);
		if (node.type === 'ConstTag') check(node.declaration.declarations[0].init);
		each_child(node, walk);
	})(root.fragment);
}
const MORE = [
	'<A let:B><B slot="x" let:c>{c}</B><p slot="y" let:d>{d}{B}</p>{B}</A>', '<script>let a, b; $: c = a; $: ({ d, e: [f] } = b); $: a = 1; $: $s = 2;</script>{c}{d}{f}',
	'<script>let a = {}, b; [a.b, b] = [1, 2]; a.c.d++; for (b of a) {} for (const x of a) { var y = x } ({ b = (a = 3) } = a);</script><input bind:value={a.b}><input bind:value={b}><input bind:b>',
	'{#await p then { a, b: [c = a] }}{a}{c}{:catch e}{e}{/await}{#each xs as { a, ...rest }, i (a.id)}{a}{rest}{i}{/each}{#each xs as x, i (i)}{x}{/each}',
	'<script>const f = function g(a, { b } = a, ...c) { return g(a, b, c) }; function h() { { var v = 1 } return v } class K { static { var k = 1; } x = () => k } const L = class M { y = M }; try {} catch ({ m }) { m }</script>',
	'{#snippet s(a, { b })}{@const c = a + b}{let d = c}{d}{/snippet}{@render s(1, { b: 2 })}<svelte:element this={s}>{let z = 1}{z}</svelte:element><svelte:head><title>{s}</title></svelte:head>',
	'<p onclick={(a, b)}>{/* ( */ a, b}{(a), b}{(a.b(), await c)}{a = 1}{() => a.b()}</p><div use:a.b transition:c|local style:d style:e={f} class:g class:h={i} on:j={k}></div>',
	'<script>for await (const a of b) {} async () => { await c }</script>{await d}', '<script>let a; for await (a of b) {} switch (a) { case 1: let c = a; } l: for (;;) { const d = a; }</script>'
];
for (const source of [...CASES, ...MORE]) if (!source.includes('export =')) look(JSON.stringify(source), source);
const [part, parts] = (process.env.PART ?? '0/1').split('/').map(Number);
for (const [i, file] of components(process.argv.slice(2)).entries()) if (i % parts === part) look(file, readFileSync(file, 'utf8'));
console.log(`scopes: ${same} lines the same, ${refused} refused by both, ${facts} expressions' facts, ${listed} differ as listed, ${wrong} wrong`);
if (wrong) process.exitCode = 1;
