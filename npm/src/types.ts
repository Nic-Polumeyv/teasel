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
 * A syntax error, as `errors` lists it, in the form Svelte's compiler raises it: the code names
 * one of its errors and `args` are what that error's message takes. A parse that cannot answer
 * throws the first as a `SyntaxError` with these fields, its `message` the code then each
 * argument in quotes, `expected_token '}'`.
 */
export interface Recovered {
	/** Which of Svelte's errors it is; `js_parse_error` for every error in JavaScript or TypeScript, and for a tree past the parser's limits. */
	code: Code;
	/** What the error's message takes, in the order it takes them; for `js_parse_error`, the sentence that says what is wrong. */
	args: readonly string[];
	/** Where Svelte reports the error from; for `js_parse_error`, the start of the token the parser could not accept. */
	pos: number;
	/** Where Svelte reports the error to; for `js_parse_error`, `pos`. */
	end: number;
	/** 1-based line and 0-based column of `pos`; a thrown error for a tree too deep for the stack has neither. */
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

/** What a tree too deep for the decoder's stack is reported as, the engine's own limit having the same words. */
export const NESTING_DEPTH = 'Maximum nesting depth exceeded';

/**
 * Every code the engine can report, by the byte it reports. One of Svelte's compiler stands alone
 * and is what `code` names. Any other is JavaScript's and comes with the sentence `js_parse_error`
 * carries for it, a `{}` where each of its arguments goes.
 */
export const CODES = [
	['unexpected_token', 'Unexpected token'],
	['expected', 'Expected {}'],
	['expected_token'],
	['expected_identifier'],
	['expected_pattern'],
	['expected_whitespace'],
	['unexpected_reserved_word'],
	['unexpected_end', 'Unexpected end of input'],
	['unexpected_character', "Unexpected character '{}'"],
	['unexpected_keyword', "Unexpected keyword '{}'"],
	['reserved_word', "The keyword '{}' is reserved"],
	['escape_in_keyword', 'Escape sequence in keyword {}'],
	['nesting_depth', NESTING_DEPTH],
	['tree_size', 'Maximum tree size exceeded'],
	['not_typescript', 'TypeScript syntax in JavaScript'],
	['unterminated_comment', 'Unterminated comment'],
	['unterminated_string', 'Unterminated string constant'],
	['unterminated_template', 'Unterminated template'],
	['unterminated_regexp', 'Unterminated regular expression'],
	['unterminated_regexp_group', 'Invalid regular expression: Unterminated group'],
	['invalid_regexp_flag', 'Invalid regular expression flag'],
	['duplicate_regexp_flag', 'Duplicate regular expression flag'],
	['invalid_number', 'Invalid number'],
	['expected_number_in_radix', 'Expected number in radix {}'],
	['identifier_after_number', 'Identifier directly after number'],
	['numeric_separator_first', 'Numeric separator is not allowed at the first of digits'],
	['numeric_separator_last', 'Numeric separator is not allowed at the last of digits'],
	['numeric_separator_double', 'Numeric separator must be exactly one underscore'],
	['numeric_separator_legacy_octal', 'Numeric separator is not allowed in legacy octal numeric literals'],
	['bad_character_escape', 'Bad character escape sequence'],
	['bad_template_escape', 'Bad escape sequence in untagged template literal'],
	['invalid_unicode_escape', 'Invalid Unicode escape'],
	['expected_unicode_escape', 'Expecting Unicode escape sequence \\uXXXX'],
	['code_point_out_of_bounds', 'Code point out of bounds'],
	['strict_with', "'with' in strict mode"],
	['strict_delete', 'Deleting local variable in strict mode'],
	['strict_directive_non_simple_params', "Illegal 'use strict' directive in function with non-simple parameter list"],
	['strict_binding', 'Binding or assigning to {} in strict mode'],
	['strict_octal', 'Octal literal in strict mode'],
	['strict_escape', 'Invalid escape sequence'],
	['let_as_binding', 'let is disallowed as a lexically bound name'],
	['redeclaration', "Identifier '{}' has already been declared"],
	['duplicate_label', "Label '{}' is already declared"],
	['duplicate_parameter', 'Argument name clash'],
	['duplicate_proto', 'Redefinition of __proto__ property'],
	['duplicate_default', 'Multiple default clauses'],
	['duplicate_export', "Duplicate export '{}'"],
	['undefined_export', "Export '{}' is not defined"],
	['string_export_without_from', 'A string literal cannot be used as an exported binding without `from`'],
	['lone_surrogate_in_module_name', 'An export name cannot include a lone surrogate'],
	['duplicate_import_attribute', "Duplicate attribute key '{}'"],
	['import_export_in_script', "'import' and 'export' may appear only in a module"],
	['import_export_not_top_level', "'import' and 'export' may only appear at the top level"],
	['import_meta_outside_module', "Cannot use 'import.meta' outside a module"],
	['import_meta_escaped', "'import.meta' must not contain escaped characters"],
	['invalid_import_meta', "The only valid meta property for import is 'import.meta'"],
	['invalid_new_target', "The only valid meta property for new is 'new.target'"],
	['new_target_escaped', "'new.target' must not contain escaped characters"],
	['new_target_outside_function', "'new.target' can only be used in functions and class static block"],
	['unsyntactic', 'Unsyntactic {}'],
	['return_outside_function', "'return' outside of function"],
	['newline_after_throw', 'Illegal newline after throw'],
	['missing_catch_or_finally', 'Missing catch or finally clause'],
	['for_in_of_initializer', '{} loop variable declaration may not have an initializer'],
	['for_of_let', "The left-hand side of a for-of loop may not start with 'let'"],
	['await_as_identifier', "Cannot use 'await' as identifier inside an async function"],
	['await_outside_async', "Cannot use keyword 'await' outside an async function"],
	['await_in_default_value', 'Await expression cannot be a default value'],
	['yield_as_identifier', "Cannot use 'yield' as identifier inside a generator"],
	['yield_in_default_value', 'Yield expression cannot be a default value'],
	['invalid_in_static_block', 'Cannot use {} in class static initialization block'],
	['arguments_in_field_initializer', "Cannot use 'arguments' in class field initializer"],
	['invalid_assignment_target', 'Assigning to rvalue'],
	['invalid_binding_target', 'Binding rvalue'],
	['binding_member_expression', 'Binding member expression'],
	['binding_parenthesized', 'Binding parenthesized expression'],
	['optional_chain_assignment', 'Optional chaining cannot appear in left-hand side'],
	['optional_chain_in_new', 'Optional chaining cannot appear in the callee of new expressions'],
	['optional_chain_in_tagged_template', 'Optional chaining cannot appear in the tag of tagged template expressions'],
	['mixed_coalesce', 'Logical expressions and coalesce expressions cannot be mixed. Wrap either by parentheses'],
	['private_name_outside_in', 'Private identifier can only be left side of binary expression'],
	['undeclared_private_name', "Private field '{}' must be declared in an enclosing class"],
	['delete_private', 'Private fields can not be deleted'],
	['invalid_super', "Invalid use of 'super'"],
	['super_outside_method', "'super' keyword outside a method"],
	['super_call_outside_constructor', 'super() call outside constructor of a subclass'],
	['comma_after_rest', 'Comma is not permitted after the rest element'],
	['rest_with_default', 'Rest elements cannot have a default value'],
	['accessor_in_pattern', "Object pattern can't contain getter or setter"],
	['shorthand_assignment', 'Shorthand property assignments are valid only in destructuring patterns'],
	['pattern_without_initializer', 'Complex binding patterns require an initialization value'],
	['using_pattern', "'{}' declarations may not have binding patterns"],
	['using_without_initializer', 'Missing initializer in {} declaration'],
	['using_in_for_in', 'The left-hand side of a for-in loop may not be a {} declaration'],
	['using_outside_block', 'A {} declaration at the top level of a script or in a case clause must be inside a block'],
	['invalid_default_operator', "Only '=' operator can be used for specifying default value"],
	['getter_params', 'getter should have no params'],
	['setter_params', 'setter should have exactly one param'],
	['setter_rest_param', 'Setter cannot use rest params'],
	['generator_constructor', "Constructor can't be a generator"],
	['async_constructor', "Constructor can't be an async method"],
	['accessor_constructor', "Constructor can't have get/set modifier"],
	['duplicate_constructor', 'Duplicate constructor in the same class'],
	['constructor_field', "Classes can't have a field named 'constructor'"],
	['private_constructor', "Classes can't have an element named '#constructor'"],
	['static_prototype', "Classes can't have a static field named 'prototype'"],
	['abstract_outside_abstract_class', 'Abstract methods can only appear within an abstract class'],
	['abstract_with_implementation', "Method '{}' cannot have an implementation because it is marked abstract"],
	['abstract_with_initializer', "Property '{}' cannot have an initializer because it is marked abstract"],
	['duplicate_accessibility', 'Accessibility modifier already seen'],
	['duplicate_modifier', "Duplicate modifier: '{}'"],
	['conflicting_modifiers', "'{}' modifier cannot be used with '{}' modifier"],
	['modifier_order', "'{}' modifier must precede '{}' modifier"],
	['declare_on_method', "Class methods cannot have the 'declare' modifier"],
	['readonly_on_method', "Class methods cannot have the 'readonly' modifier"],
	['readonly_placement', "'readonly' modifier can only appear on a property declaration or index signature"],
	['readonly_type_operand', "'readonly' type modifier is only permitted on array and tuple literal types"],
	['override_without_extends', "This member cannot have an 'override' modifier because its containing class does not extend another class"],
	['index_signature_modifier', "Index signatures cannot have the '{}' modifier"],
	['private_modifier', "Private elements cannot have the '{}' modifier"],
	['static_block_modifier', 'Static class blocks cannot have any modifier'],
	['accessor_type_parameters', 'An accessor cannot have type parameters'],
	['constructor_type_parameters', 'Type parameters cannot appear on a constructor declaration'],
	['setter_return_type', "A 'set' accessor cannot have a return type annotation"],
	['decorator_placement', "Decorators must be attached to a class or a class element, and must all precede 'export' or all follow it"],
	['decorator_on_constructor', "Decorators can't be used with a constructor. Did you mean '@dec class { ... }'?"],
	['decorator_without_body', 'A decorator can only decorate a method or accessor with a body'],
	['this_parameter_modifiers', "Neither decorators nor modifiers may be applied to 'this' parameters"],
	['optional_with_initializer', 'Parameter cannot have question mark and initializer'],
	['required_after_optional', 'A required parameter or element cannot follow an optional one'],
	['optional_rest', 'A rest parameter cannot be optional'],
	['setter_optional_parameter', "A 'set' accessor cannot have an optional parameter"],
	['setter_parameter_initializer', "A 'set' accessor parameter cannot have an initializer"],
	['constructor_return_type', 'Type annotation cannot appear on a constructor declaration'],
	['constructor_modifier', "'{}' modifier cannot appear on a constructor declaration"],
	['index_signature_type', 'An index signature must have a type annotation'],
	['predicate_placement', 'A type predicate is only allowed in return type position for functions and methods'],
	['infer_placement', "'infer' declarations are only permitted in the 'extends' clause of a conditional type"],
	['const_assertion_target', "A 'const' assertion can only be applied to references to enum members, or string, number, boolean, array, or object literals"],
	['catch_clause_type', "Catch clause variable type annotation must be 'any' or 'unknown' if specified"],
	['abstract_placement', "'abstract' modifier can only appear on a class, method, or property declaration"],
	['export_assignment_in_namespace', 'An export assignment cannot be used in a namespace'],
	['quoted_module_name', 'Only ambient modules can use quoted names'],
	['implementation_in_ambient', 'An implementation cannot be declared in ambient contexts'],
	['initializer_in_ambient', 'Initializers are not allowed in ambient contexts'],
	['ambient_const_initializer', "A 'const' initializer in an ambient context must be a string or numeric literal or literal enum reference"],
	['export_declare_without_declaration', "'export declare' must be followed by an ambient declaration"],
	['interface_without_name', "'interface' declarations must be followed by an identifier"],
	['type_redeclaration', "type '{}' has already been declared"],
	['import_type_alias', "An import alias can not use 'import type'"],
	['type_import_argument', 'Argument in a type import must be a string literal'],
	['type_import_default_and_named', 'A type-only import can specify a default import or named bindings, but not both'],
	['type_modifier_in_type_import', "The 'type' modifier cannot be used on a name of an 'import type' or 'export type' statement"],
	['type_annotation_after_default', 'Type annotations must come before default assignments, e.g. instead of `age = 25: number` use `age: number = 25`'],
	['empty_type_arguments', 'Type argument list cannot be empty'],
	['empty_type_parameters', 'Type parameter list cannot be empty'],
	['empty_list', "'{}' list cannot be empty"],
	['type_member_modifier', "'{}' modifier cannot appear on a type member"],
	['type_parameter_modifier', "'{}' modifier cannot appear on this type parameter"],
	['invalid_const', "Cannot find name 'const'"],
	['tuple_label', 'Tuple members must be labeled with a simple identifier'],
	['optional_pattern_parameter', 'A binding pattern parameter cannot be optional in an implementation signature'],
	['parameter_property_pattern', 'A parameter property may not be declared using a binding pattern'],
	['signature_parameter_default', 'Name in a signature must be an Identifier, ObjectPattern or ArrayPattern, instead got AssignmentPattern'],
	['definite_with_initializer', 'Declarations with initializers cannot also have definite assignment assertions'],
	['generator_in_ambient', 'Generators are not allowed in an ambient context'],
	['generator_signature', 'An overload signature cannot be declared as a generator'],
	['declare_in_ambient', "A 'declare' modifier cannot be used in an already ambient context"],
	['statement_in_ambient', 'Statements are not allowed in ambient contexts'],
	['using_in_ambient', "'{}' declarations are not allowed in ambient contexts"],
	['property_after_instantiation', 'Invalid property access after an instantiation expression. You can either wrap the instantiation expression in parentheses, or delete the type arguments'],
	['accessor_placement', "'accessor' modifier can only appear on a property declaration, and not with 'readonly' or 'declare'"],
	['unopened_regexp_group', 'Invalid regular expression: Unmatched closing parenthesis'],
	['invalid_regexp_group', 'Invalid regular expression: Invalid group'],
	['invalid_regexp_group_name', 'Invalid regular expression: Invalid capture group name'],
	['duplicate_regexp_group_name', 'Invalid regular expression: Duplicate capture group name'],
	['undefined_regexp_group', 'Invalid regular expression: Reference to a group that does not exist'],
	['duplicate_regexp_modifier', 'Invalid regular expression: Duplicate modifier'],
	['lone_regexp_quantifier', 'Invalid regular expression: Nothing to repeat'],
	['regexp_quantifier_order', 'Invalid regular expression: Numbers out of order in quantifier'],
	['lone_regexp_bracket', 'Invalid regular expression: Lone quantifier brackets'],
	['invalid_regexp_escape', 'Invalid regular expression: Invalid escape'],
	['invalid_regexp_property', 'Invalid regular expression: Invalid property name'],
	['regexp_range_order', 'Invalid regular expression: Range out of order in character class'],
	['invalid_regexp_class', 'Invalid regular expression: Invalid character class'],
	['attribute_duplicate'],
	['attribute_empty_shorthand'],
	['block_duplicate_clause'],
	['block_invalid_continuation_placement'],
	['block_invalid_elseif'],
	['block_invalid_placement'],
	['block_unclosed'],
	['block_unexpected_close'],
	['const_tag_invalid_expression'],
	['css_empty_declaration'],
	['css_expected_identifier'],
	['css_selector_invalid'],
	['debug_tag_invalid_arguments'],
	['declaration_tag_invalid_type'],
	['directive_invalid_value'],
	['directive_missing_name'],
	['element_invalid_closing_tag'],
	['element_invalid_closing_tag_autoclosed'],
	['element_unclosed'],
	['expected_attribute_value'],
	['expected_block_type'],
	['expected_tag'],
	['render_tag_invalid_expression'],
	['script_duplicate'],
	['script_invalid_attribute_value'],
	['script_invalid_context'],
	['script_reserved_attribute'],
	['style_duplicate'],
	['svelte_component_invalid_this'],
	['svelte_component_missing_this'],
	['svelte_element_missing_this'],
	['svelte_meta_duplicate'],
	['svelte_meta_invalid_placement'],
	['svelte_meta_invalid_tag'],
	['tag_invalid_name'],
	['tag_invalid_placement'],
	['unexpected_eof'],
	['void_element_invalid_content'],
] as const;

/** What a parse error names in `code`; what each means is at Error codes. */
export type Code = Extract<(typeof CODES)[number], readonly [string]>[0] | 'js_parse_error';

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
