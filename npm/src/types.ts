import type { Expression, Identifier, Node, Position } from 'estree';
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
		| 'with'
		| 'namespace'
		| 'enum'
		| 'fragment';
	/** The node that opens it; null for a function-name scope. */
	node: Node | SvelteNode | null;
	parent: Scope | null;
	/** An `await` or `for await` runs directly in it, no function around; only a program or fragment scope can say so. */
	topLevelAwait: boolean;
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
	read: false;
	mutate: false;
	/** The initializer of a declarator, `1` in `let x = 1`; null otherwise, the iterated expression of a `for-of` and a parameter's default being on the tree. */
	writeExpr: Expression | null;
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
	read: false;
	mutate: false;
	writeExpr: null;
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
 * A syntax error, as `errors` lists it. A parse that cannot answer throws the first as a
 * `SyntaxError` with these fields, its `message` the code then each argument in quotes,
 * `expected '}'`.
 */
export interface Recovered {
	/** What went wrong, for a caller to branch on; what each code means is at Error codes. In a component's markup and styles it is the code Svelte's compiler has for the error. */
	code: Code;
	/** What the error is about, a name or a token, when the code takes any; for one of Svelte's codes, what its message takes, in that order. */
	args: readonly string[];
	/** The start of the token the parser could not accept; for `unexpected_eof`, the end of what was parsed; for one of Svelte's codes, the start Svelte reports. */
	pos: number;
	/** The end of that token, or `pos` when the cause is elsewhere, an earlier declaration say; for one of Svelte's codes, the end Svelte reports. */
	end: number;
	/** 1-based line and 0-based column of `pos`; a thrown `nesting_depth` for a tree too deep for the stack has neither. */
	line: number;
	column: number;
}

/** What a parse returns: the node, and what the options add; a key is there exactly when its option is on. */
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
	/** Every comment read, in source order; with `comments`. */
	comments?: Comment[];
	/** What erasure left in place; with `typescript: 'erase'`. */
	typescript?: Kept[];
	/** The errors recovered from, in source order; with `errorRecovery`. */
	errors?: Recovered[];
	/** With `scopes`. */
	scopes?: Scope[];
	bindings?: Binding[];
	references?: Reference[];
	/** With `scopes`, for a Svelte component: its pieces of JavaScript in the order a walk over the tree meets them. */
	roots?: JsRoot[];
}

/** Every code the engine can report, by the byte it reports: what a parse error names in `code`. */
export const CODES = [
	'unexpected_token',
	'expected',
	'expected_token',
	'expected_identifier',
	'expected_pattern',
	'expected_whitespace',
	'unexpected_reserved_word',
	'unexpected_eof',
	'unexpected_character',
	'unexpected_keyword',
	'reserved_word',
	'escape_in_keyword',
	'nesting_depth',
	'tree_size',
	'not_typescript',
	'unterminated_comment',
	'unterminated_string',
	'unterminated_template',
	'unterminated_regexp',
	'unterminated_regexp_group',
	'invalid_regexp_flag',
	'duplicate_regexp_flag',
	'invalid_number',
	'expected_number_in_radix',
	'identifier_after_number',
	'numeric_separator_first',
	'numeric_separator_last',
	'numeric_separator_double',
	'numeric_separator_legacy_octal',
	'bad_character_escape',
	'bad_template_escape',
	'invalid_unicode_escape',
	'expected_unicode_escape',
	'code_point_out_of_bounds',
	'strict_with',
	'strict_delete',
	'strict_directive_non_simple_params',
	'strict_binding',
	'strict_octal',
	'strict_escape',
	'let_as_binding',
	'redeclaration',
	'duplicate_label',
	'duplicate_parameter',
	'duplicate_proto',
	'duplicate_default',
	'duplicate_export',
	'undefined_export',
	'string_export_without_from',
	'lone_surrogate_in_module_name',
	'duplicate_import_attribute',
	'import_export_in_script',
	'import_export_not_top_level',
	'import_meta_outside_module',
	'import_meta_escaped',
	'invalid_import_meta',
	'invalid_new_target',
	'new_target_escaped',
	'new_target_outside_function',
	'unsyntactic',
	'return_outside_function',
	'newline_after_throw',
	'missing_catch_or_finally',
	'for_in_of_initializer',
	'for_of_let',
	'await_as_identifier',
	'await_outside_async',
	'await_in_default_value',
	'yield_as_identifier',
	'yield_in_default_value',
	'invalid_in_static_block',
	'arguments_in_field_initializer',
	'invalid_assignment_target',
	'invalid_binding_target',
	'binding_member_expression',
	'binding_parenthesized',
	'optional_chain_assignment',
	'optional_chain_in_new',
	'optional_chain_in_tagged_template',
	'mixed_coalesce',
	'private_name_outside_in',
	'undeclared_private_name',
	'delete_private',
	'invalid_super',
	'super_outside_method',
	'super_call_outside_constructor',
	'comma_after_rest',
	'rest_with_default',
	'accessor_in_pattern',
	'shorthand_assignment',
	'pattern_without_initializer',
	'using_pattern',
	'using_without_initializer',
	'using_in_for_in',
	'using_outside_block',
	'invalid_default_operator',
	'getter_params',
	'setter_params',
	'setter_rest_param',
	'generator_constructor',
	'async_constructor',
	'accessor_constructor',
	'duplicate_constructor',
	'constructor_field',
	'private_constructor',
	'static_prototype',
	'abstract_outside_abstract_class',
	'abstract_with_implementation',
	'abstract_with_initializer',
	'duplicate_accessibility',
	'duplicate_modifier',
	'conflicting_modifiers',
	'modifier_order',
	'declare_on_method',
	'readonly_on_method',
	'readonly_placement',
	'readonly_type_operand',
	'override_without_extends',
	'index_signature_modifier',
	'private_modifier',
	'static_block_modifier',
	'accessor_type_parameters',
	'constructor_type_parameters',
	'setter_return_type',
	'decorator_placement',
	'decorator_on_constructor',
	'decorator_without_body',
	'this_parameter_modifiers',
	'optional_with_initializer',
	'required_after_optional',
	'optional_rest',
	'setter_optional_parameter',
	'setter_parameter_initializer',
	'constructor_return_type',
	'constructor_modifier',
	'index_signature_type',
	'predicate_placement',
	'infer_placement',
	'const_assertion_target',
	'catch_clause_type',
	'abstract_placement',
	'export_assignment_in_namespace',
	'quoted_module_name',
	'implementation_in_ambient',
	'initializer_in_ambient',
	'ambient_const_initializer',
	'export_declare_without_declaration',
	'interface_without_name',
	'type_redeclaration',
	'import_type_alias',
	'type_import_argument',
	'type_import_default_and_named',
	'type_modifier_in_type_import',
	'type_annotation_after_default',
	'empty_type_arguments',
	'empty_type_parameters',
	'empty_list',
	'type_member_modifier',
	'type_parameter_modifier',
	'invalid_const',
	'tuple_label',
	'optional_pattern_parameter',
	'parameter_property_pattern',
	'signature_parameter_default',
	'definite_with_initializer',
	'generator_in_ambient',
	'generator_signature',
	'declare_in_ambient',
	'statement_in_ambient',
	'using_in_ambient',
	'property_after_instantiation',
	'accessor_placement',
	'unopened_regexp_group',
	'invalid_regexp_group',
	'invalid_regexp_group_name',
	'duplicate_regexp_group_name',
	'undefined_regexp_group',
	'duplicate_regexp_modifier',
	'lone_regexp_quantifier',
	'regexp_quantifier_order',
	'lone_regexp_bracket',
	'invalid_regexp_escape',
	'invalid_regexp_property',
	'regexp_range_order',
	'invalid_regexp_class',
	'attribute_duplicate',
	'attribute_empty_shorthand',
	'block_duplicate_clause',
	'block_invalid_continuation_placement',
	'block_invalid_elseif',
	'block_invalid_placement',
	'block_unclosed',
	'block_unexpected_close',
	'const_tag_invalid_expression',
	'css_empty_declaration',
	'css_expected_identifier',
	'css_selector_invalid',
	'debug_tag_invalid_arguments',
	'declaration_tag_invalid_type',
	'directive_invalid_value',
	'directive_missing_name',
	'element_invalid_closing_tag',
	'element_invalid_closing_tag_autoclosed',
	'element_unclosed',
	'expected_attribute_value',
	'expected_block_type',
	'expected_tag',
	'render_tag_invalid_expression',
	'script_duplicate',
	'script_invalid_attribute_value',
	'script_invalid_context',
	'script_reserved_attribute',
	'style_duplicate',
	'svelte_component_invalid_this',
	'svelte_component_missing_this',
	'svelte_element_missing_this',
	'svelte_meta_duplicate',
	'svelte_meta_invalid_placement',
	'svelte_meta_invalid_tag',
	'tag_invalid_name',
	'tag_invalid_placement',
	'void_element_invalid_content',
] as const;

/** What a parse error names in `code`; what each means is at Error codes. */
export type Code = (typeof CODES)[number];

// ── the engine

/** Whether the tree is the TypeScript one, then each view of the layout's `views`, as long as its buffer's room; `undefined` for a table no parse filled yet. */
export type Tree = readonly (Uint32Array | Float64Array | Uint8Array | number | undefined)[];

/** What parses, as the reader sees it. */
export interface Views {
	/** The tree's memory layout, the names of its views and the recipes, as JSON. */
	readonly layout: () => string;
	/** The views of the last parse's tree, JavaScript's or TypeScript's; `moved` when a buffer of it has since this reader last took them. The same array as long as no view in it changed, `moved` aside. */
	readonly tree: (typescript: boolean, moved: boolean) => Tree;
}

/** What parses: the addon or the WebAssembly module. */
export interface Engine extends Views {
	/** A source parsed whole by its option word as a language, 0 JavaScript, 1 CSS, 2 Svelte; nothing of it is kept. The answer is its words. */
	readonly parse: (source: string, flags: number, language: number) => Uint32Array;
}
