import type { Comment, Node, Program } from 'estree';
import { failed, PARENT, reader, REFERENCE, SCOPE, WORD } from './decode.ts';
import { CODES } from './codes.ts';
import type { Binding, Failed, Parsed, Reference, Scope } from './types.ts';
import { engine } from '#engine';
import { svelte as own } from './children.ts';
import type { Root, StyleSheet, SvelteNode } from './svelte.ts';

export type { Arguments, Binding, Code, Comment, Declared, Failed, JsRoot, Kept, Parsed, Reference, Scope, Span } from './types.ts';
export type * as AST from './svelte.ts';

// what the decoder hangs on a node, under keys JSON and enumeration skip
const slot = (node: object | null | undefined, key: symbol) => (node as Record<symbol, any> | null | undefined)?.[key];

/** The node `node` is a child of: for a comment, the node it is attached to, else the node that lists it; undefined for the root of an answer and for a comment no node holds. A literal's `regex` and a template element's `value` are not nodes and have none. */
export function parentOf(node: Node | SvelteNode | Comment | null | undefined): Node | SvelteNode | undefined {
	return slot(node, PARENT);
}
/** The scope `node` opens, when it opens one. */
export function scopeOf(node: Node | SvelteNode | null | undefined): Scope | undefined {
	return slot(node, SCOPE);
}
/** The reference an identifier makes, the binding itself for the identifier that declares it; a global's too, which no binding lists. Undefined when the identifier names no value, a property key say. */
export function referenceOf(node: Node | null | undefined): Reference | undefined {
	return slot(node, REFERENCE);
}
/** The binding of `answer` that `name` resolves to from `scope`: what the nearest scope that declares the name holds for it, the body's when a function's parameters and its body each declare it. Null for a global. It looks through the bindings at each scope: an identifier has `referenceOf`. */
export function bindingOf(answer: { bindings: Binding[] }, scope: Scope | null | undefined, name: string): Binding | null {
	const { bindings } = answer;
	for (let at = scope ?? null; at !== null; at = at.parent) {
		for (let i = bindings.length - 1; i >= 0; i--) if (bindings[i].scope === at && bindings[i].name === name) return bindings[i];
	}
	return null;
}

/** For every type of node a parse answers with, the fields that hold a node or a list of nodes: what a walk follows. */
export const children = own;
/** The fields TypeScript may add to a node of any type, holding nodes: annotations, type parameters and arguments, what a class implements, decorators. */
export { extras } from './children.ts';

const answer = reader(engine);

function read<T>(text: string, word: number): Parsed<T> | Failed {
	if (typeof text !== 'string') throw new TypeError('a parse takes a string');
	try {
		return answer(text, word) as Parsed<T> | Failed;
	} catch (thrown) {
		// a tree deeper than the caller's stack has room for overflowed the decoder, or the WebAssembly engine
		if (!(thrown instanceof RangeError)) throw thrown;
		return failed(CODES.find(([code]) => code === 'nesting_depth')!, [], 0, 0, text) as Failed;
	}
}

/** What `parse` takes. */
export interface Options {
	/**
	 * Hand back JavaScript for a component in TypeScript: annotations, type-only declarations and
	 * imports go, assertions give way to their expression, and what erasure cannot express (enums,
	 * namespaces with values, parameter properties, `export =`, `import =`) stays in the tree and
	 * is listed as `typescript` on the answer, as are the proposals JavaScript itself has:
	 * decorators and accessor fields (`AccessorProperty`). What goes is what TypeScript itself
	 * leaves out without `verbatimModuleSyntax`: an import or export left without a value name
	 * goes with the names; one written empty stays. A component in JavaScript is read as it is.
	 */
	erase?: boolean;
	/**
	 * Read on past syntax errors instead of failing at the first: a missing operand, name or
	 * pattern is an `Identifier` named `''` of no width where it was expected, and a statement, or
	 * an expression of the markup, that cannot be read is skipped to where it must end or to an
	 * unmatched closing bracket, an empty identifier standing for it. Placeholders are neither
	 * bindings nor references.
	 */
	errorRecovery?: boolean;
}

/**
 * A Svelte component, the whole of `text`: its `Root`, the markup's nodes and the JavaScript
 * inside them in one tree, its scripts read as modules, in TypeScript when a script tag says
 * `lang="ts"`. Positions are UTF-16 offsets. A lone surrogate in the text reaches the parser as
 * U+FFFD, the way `TextEncoder` encodes it, so string values, template cooked and raw text and
 * regex patterns carry U+FFFD there while spans and `locate` are right.
 */
export function parse(text: string, options: Options = {}): Parsed<Root> | Failed {
	let word = 0;
	for (const key in options) {
		if (key !== 'erase' && key !== 'errorRecovery') throw new TypeError(`${key} is not an option`);
		const value: unknown = options[key];
		if (value === true) word |= WORD[key];
		else if (value !== false && value !== undefined) throw new TypeError(`${key} must be true or false, not ${JSON.stringify(value)}`);
	}
	return read(text, word | WORD.svelte);
}

/** JavaScript, the whole of `text` as a module: its `Program`. */
export function parseModule(text: string): Omit<Parsed<Program>, 'roots' | 'typescript'> | Failed {
	return read(text, 0);
}

/** CSS, the whole of `text` as a stylesheet: a `StyleSheet` of rules and at-rules with its comments listed, without the attributes and `content` a style element's has. A stylesheet binds nothing. */
export function parseCss(text: string): Pick<Parsed<Omit<StyleSheet, 'attributes' | 'content'>>, 'node' | 'locate'> | Failed {
	return read(text, WORD.css);
}
