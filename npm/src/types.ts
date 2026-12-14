import type { Expression, Identifier, Node, Position } from 'estree';
import type { CODES } from './codes.ts';
import type { SvelteNode } from './svelte.ts';

/** A scope, as one of `scopes` on the answer. */
export interface Scope {
	kind:
		| 'module'
		| 'script'
		| 'function'
		| 'function-name'
		| 'class'
		| 'block'
		| 'catch'
		| 'for'
		| 'switch'
		| 'static-block'
		| 'namespace'
		| 'enum'
		| 'fragment';
	/** The node that opens it; null for a function-name scope. */
	node: Node | SvelteNode | null;
	parent: Scope | null;
	/** An `await` or `for await` runs directly in it, no function around; only a program or fragment scope can say so. */
	topLevelAwait: boolean;
	/** The binding it declared last, each one's `previous` the one before: what `bindingOf` walks. Null when it declares none. */
	last: Binding | null;
}

/** A binding, as one of `bindings` on the answer: one an identifier declares, or the `arguments` a function reads. */
export type Binding = Declared | Arguments;

/** A binding an identifier declares. It is the reference that identifier makes, the first of its own: `referenceOf` answers with it, and its `binding` is itself. */
export interface Declared extends Reference {
	name: string;
	/**
	 * What declared it. `function-name` and `class-name` are the name a function expression or a class
	 * expression has inside itself, `const f = function g() {}` declaring `g`. `pattern` is a name a
	 * component's markup declares, the context of an `{#each}` say.
	 */
	kind:
		| 'var'
		| 'let'
		| 'const'
		| 'using'
		| 'await using'
		| 'function'
		| 'class'
		| 'param'
		| 'catch'
		| 'import'
		| 'function-name'
		| 'class-name'
		| 'enum'
		| 'enum-member'
		| 'namespace'
		| 'pattern';
	/** The identifier that declares it. */
	node: Identifier;
	/** The scope it is declared in. */
	scope: Scope;
	/** What declares it: the declarator, function, class, import specifier, catch clause or enum, as eslint-scope's definition node; null for a name a component's markup declares. */
	declaration: Node | null;
	binding: Declared;
	declares: true;
	/** The declaration binds a value: an initializer, a parameter, a function, a class, an import; not a bare `let x;`. */
	write: boolean;
	/** A reference writes it: an assignment, an update, or a declaration of it again that binds a value. */
	reassigned: boolean;
	/** A reference mutates it: a member of its value is assigned to, updated or deleted. */
	mutated: boolean;
	read: false;
	mutate: false;
	/** The initializer of a declarator, `1` in `let x = 1`; null otherwise, the iterated expression of a `for-of` and a parameter's default being on the tree. */
	writeExpr: Expression | null;
	/** The binding its scope declared before it; null for the first. */
	previous: Binding | null;
}

/** The `arguments` of a function that reads it: bound by the call, declared by no identifier. */
export interface Arguments {
	name: 'arguments';
	kind: 'arguments';
	scope: Scope;
	node: null;
	declaration: null;
	binding: Arguments;
	declares: true;
	write: true;
	reassigned: boolean;
	mutated: boolean;
	read: false;
	mutate: false;
	writeExpr: null;
	previous: Binding | null;
}

/** A piece of JavaScript a component holds, a script or an expression of its markup, as one of `roots` on its answer, with what the tables hold for it. */
export interface JsRoot {
	node: Node;
	/** The scope the piece sits in. */
	scope: Scope;
	/** The scopes opened inside it, the bindings declared and the references made there. */
	scopes: Scope[];
	bindings: Binding[];
	references: Reference[];
}

/** A reference, as one of `references` on the answer: an identifier using a name, or declaring it again. A binding is one too, the reference its declaring identifier makes. */
export interface Reference {
	node: Identifier;
	/** The scope the reference is made from. */
	scope: Scope;
	/** Null for a global. */
	binding: Binding | null;
	/** The identifier is assigned to, updated or bound by a destructuring assignment. */
	write: boolean;
	/** A member of the identifier's value is assigned to, updated or deleted. */
	mutate: boolean;
	/** The identifier's value is read: every reference but a declaration, a plain assignment's target or a destructuring one's; a compound assignment or an update reads and writes. */
	read: boolean;
	/** What a write assigns: the right side of the assignment, the iterated expression of a `for-in` or `for-of`, or what a declaration is initialized with, as eslint-scope's `writeExpr`; null for an update. */
	writeExpr: Expression | null;
	/** The identifier declares its binding: the binding itself for the first declaration, and a reference of its own for a name declared again, `var x` twice, which writes when a value is bound there. */
	declares: boolean;
}

/** A range of the source. */
export interface Span {
	start: number;
	end: number;
}

export interface Comment extends Span {
	type: 'Line' | 'Block';
	value: string;
}

/** A node erasure left in place, by type. */
export interface Kept extends Span {
	type: string;
}

/**
 * What a parse that cannot answer returns: no node, and its error in the form Svelte's compiler
 * raises it, so `e[error.code]({ start: error.pos, end: error.end }, ...error.args)` over
 * Svelte's errors does.
 */
export interface Failed {
	node: null;
	error: {
		/** Which of Svelte's errors it is; `js_parse_error` for every error in JavaScript or TypeScript, and for a tree past the parser's limits. */
		code: Code;
		/** What the error's message takes, in the order it takes them; for `js_parse_error`, the sentence that says what is wrong. */
		args: readonly string[];
		/** Where Svelte reports the error from; for `js_parse_error`, the start of the token the parser could not accept. */
		pos: number;
		/** Where Svelte reports the error to; for `js_parse_error`, `pos`. */
		end: number;
	};
	/** The line and column of `offset` in the text parsed, as on a parse that answers. */
	locate(offset: number): Position;
}

/** What a parse that can answer returns. */
export interface Parsed<T> {
	node: T;
	/**
	 * The line of `offset`, counting from 1, and its column, counting UTF-16 units from 0, in the
	 * text parsed. A line ends at `\n`, `\r\n`, a lone `\r`,
	 * U+2028 or U+2029. The first call finds where each line starts; each later call tries the line
	 * the call before found and the next one before it searches, so calls in source order cost
	 * least. It reads the answer it is called on. An offset that is not an integer from 0 to the
	 * text's length throws a `RangeError`.
	 */
	locate(offset: number): Position;
	/** Every comment read, in source order: the objects the nodes hold as `leadingComments`, `trailingComments` and `innerComments`. */
	comments: Comment[];
	/** What erasure left in place; with `erase`, for a component in TypeScript. */
	typescript?: Kept[];
	/** TypeScript type positions bind nothing. */
	scopes: Scope[];
	bindings: Binding[];
	references: Reference[];
	/** A Svelte component's pieces of JavaScript in the order a walk over the tree meets them. */
	roots: JsRoot[];
}

/** What a parse error names in `code`; what each means is at Error codes. */
export type Code = Extract<(typeof CODES)[number], readonly [string]>[0] | 'js_parse_error';

// ── the engine

/** An answer's views: each of the layout's `views` as long as its buffer's room, `undefined` for a table no parse filled yet, then the answer's words. */
export type Tree = readonly (Uint32Array | Float64Array | Uint8Array | undefined)[];

/** What parses: the addon or the WebAssembly module. */
export interface Engine {
	/** The tree's memory layout, the names of its views and the recipes, as JSON. */
	readonly layout: () => string;
	/** A source parsed whole as its option word says: a JavaScript module unless the word says CSS or Svelte; nothing of it is kept. The answer's views, the same array as the last parse gave as long as no view in it moved. */
	readonly parse: (source: string, word: number) => Tree;
}
