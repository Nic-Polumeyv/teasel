use crate::interner::StrId;

macro_rules! codes {
	($($(#[$meta:meta])* $name:ident $(= $sentence:literal)?,)*) => {
		/// What went wrong, as the byte the engine reports; what each means is on its variant, with
		/// what its `args` hold. A code of Svelte's compiler stands alone. Any other is JavaScript's
		/// and has the sentence Svelte's `js_parse_error` carries for it, a `{}` where each of its
		/// arguments goes.
		#[derive(Clone, Copy, Debug, PartialEq, Eq)]
		#[non_exhaustive]
		#[repr(u8)]
		pub enum Code {
			$($(#[$meta])* $name,)*
		}

		impl Code {
			pub const ALL: &[Code] = &[$(Code::$name,)*];

			const TOLD: &[(&str, Option<&str>)] = &[$((
				{
					const NAME: [u8; snake(stringify!($name), &mut [])] = {
						let mut name = [0; snake(stringify!($name), &mut [])];
						snake(stringify!($name), &mut name);
						name
					};
					match std::str::from_utf8(&NAME) {
						Ok(name) => name,
						Err(_) => unreachable!(),
					}
				},
				codes!(@sentence $($sentence)?),
			),)*];

			/// The variant in snake case, which for one of Svelte's codes is Svelte's name for it.
			pub fn name(self) -> &'static str {
				Self::TOLD[self as usize].0
			}

			/// What `js_parse_error` says for a JavaScript code; none for one of Svelte's.
			pub fn sentence(self) -> Option<&'static str> {
				Self::TOLD[self as usize].1
			}

			pub(crate) fn is_limit(self) -> bool {
				matches!(self, Code::NestingDepth | Code::TreeSize)
			}
		}
	};
	(@sentence) => { None };
	(@sentence $sentence:literal) => { Some($sentence) };
}

// writes what `out` has room for, and says how long the whole is
const fn snake(camel: &str, out: &mut [u8]) -> usize {
	let (camel, mut len, mut i) = (camel.as_bytes(), 0, 0);
	while i < camel.len() {
		if camel[i].is_ascii_uppercase() && i > 0 {
			if len < out.len() {
				out[len] = b'_';
			}
			len += 1;
		}
		if len < out.len() {
			out[len] = camel[i].to_ascii_lowercase();
		}
		len += 1;
		i += 1;
	}
	len
}

codes! {
	/// A token the grammar does not allow here.
	UnexpectedToken = "Unexpected token",
	/// A token other than the one the grammar needs next; `args` names what was needed.
	Expected = "Expected {}",
	/// A token of a component other than the one needed next; `args` holds the token needed.
	ExpectedToken,
	/// Something other than an identifier where a component needs one.
	ExpectedIdentifier,
	/// Something other than an identifier or a destructuring pattern where a block declares a name.
	ExpectedPattern,
	/// No whitespace after a word of a block or tag that needs it.
	ExpectedWhitespace,
	/// A reserved word where a component declares or reads a name; `args` holds the word.
	UnexpectedReservedWord,
	/// The text ended while JavaScript still needed a token; `pos` is the end of what was parsed.
	UnexpectedEnd = "Unexpected end of input",
	/// A character no token starts with; `args` holds it.
	UnexpectedCharacter = "Unexpected character '{}'",
	/// A keyword where a name or expression is needed; `args` names it.
	UnexpectedKeyword = "Unexpected keyword '{}'",
	/// A reserved word used as a name; `args` names it.
	ReservedWord = "The keyword '{}' is reserved",
	/// A keyword spelled with an escape sequence; `args` names it.
	EscapeInKeyword = "Escape sequence in keyword {}",
	/// Nesting deeper than the engine's limit.
	NestingDepth = "Maximum nesting depth exceeded",
	/// A tree larger than the engine's limit.
	TreeSize = "Maximum tree size exceeded",
	/// TypeScript syntax in a parse without `typescript`.
	NotTypescript = "TypeScript syntax in JavaScript",
	/// A comment the text ends inside.
	UnterminatedComment = "Unterminated comment",
	/// A string the line or text ends inside.
	UnterminatedString = "Unterminated string constant",
	/// A template the text ends inside.
	UnterminatedTemplate = "Unterminated template",
	/// A regular expression the line or text ends inside.
	UnterminatedRegexp = "Unterminated regular expression",
	/// A group of a regular expression never closed.
	UnterminatedRegexpGroup = "Invalid regular expression: Unterminated group",
	/// A regular expression flag that does not exist.
	InvalidRegexpFlag = "Invalid regular expression flag",
	/// A regular expression flag given twice.
	DuplicateRegexpFlag = "Duplicate regular expression flag",
	/// A number that does not parse.
	InvalidNumber = "Invalid number",
	/// A radix prefix with no digits after it; `args` holds the radix.
	ExpectedNumberInRadix = "Expected number in radix {}",
	/// An identifier starting right after a number.
	IdentifierAfterNumber = "Identifier directly after number",
	/// A numeric separator before the first digit.
	NumericSeparatorFirst = "Numeric separator is not allowed at the first of digits",
	/// A numeric separator after the last digit.
	NumericSeparatorLast = "Numeric separator is not allowed at the last of digits",
	/// Two numeric separators in a row.
	NumericSeparatorDouble = "Numeric separator must be exactly one underscore",
	/// A numeric separator in a legacy octal number.
	NumericSeparatorLegacyOctal = "Numeric separator is not allowed in legacy octal numeric literals",
	/// An escape sequence that does not parse.
	BadCharacterEscape = "Bad character escape sequence",
	/// An escape sequence that does not parse, in a template with no tag.
	BadTemplateEscape = "Bad escape sequence in untagged template literal",
	/// A `\u` escape that does not parse.
	InvalidUnicodeEscape = "Invalid Unicode escape",
	/// A `\` in a name with no `u` after it.
	ExpectedUnicodeEscape = "Expecting Unicode escape sequence \\uXXXX",
	/// A `\u{…}` escape above the last code point.
	CodePointOutOfBounds = "Code point out of bounds",
	/// `with` in strict mode.
	StrictWith = "'with' in strict mode",
	/// `delete` of a name in strict mode.
	StrictDelete = "Deleting local variable in strict mode",
	/// `"use strict"` in a function whose parameters are not all plain names.
	StrictDirectiveNonSimpleParams = "Illegal 'use strict' directive in function with non-simple parameter list",
	/// A name strict mode does not allow to be declared or assigned; `args` names it.
	StrictBinding = "Binding or assigning to {} in strict mode",
	/// A legacy octal number or escape in strict mode.
	StrictOctal = "Octal literal in strict mode",
	/// A `\8` or `\9` escape in strict mode.
	StrictEscape = "Invalid escape sequence",
	/// `let` as the name of a `let`, `const`, `using` or class declaration.
	LetAsBinding = "let is disallowed as a lexically bound name",
	/// A name declared again where it cannot be; `args` names it.
	Redeclaration = "Identifier '{}' has already been declared",
	/// A label already in use; `args` names it.
	DuplicateLabel = "Label '{}' is already declared",
	/// A parameter name used twice where that is not allowed.
	DuplicateParameter = "Argument name clash",
	/// `__proto__` twice in an object literal.
	DuplicateProto = "Redefinition of __proto__ property",
	/// Two `default` clauses in a `switch`.
	DuplicateDefault = "Multiple default clauses",
	/// A name exported twice; `args` names it.
	DuplicateExport = "Duplicate export '{}'",
	/// An exported name that is not declared; `args` names it.
	UndefinedExport = "Export '{}' is not defined",
	/// An export of a string name with no `from`.
	StringExportWithoutFrom = "A string literal cannot be used as an exported binding without `from`",
	/// A lone surrogate in a string export name.
	LoneSurrogateInModuleName = "An export name cannot include a lone surrogate",
	/// An import attribute key given twice; `args` names it.
	DuplicateImportAttribute = "Duplicate attribute key '{}'",
	/// `import` or `export` with `sourceType` `script`.
	ImportExportInScript = "'import' and 'export' may appear only in a module",
	/// `import` or `export` below the top level.
	ImportExportNotTopLevel = "'import' and 'export' may only appear at the top level",
	/// `import.meta` outside a module.
	ImportMetaOutsideModule = "Cannot use 'import.meta' outside a module",
	/// `import.meta` spelled with an escape sequence.
	ImportMetaEscaped = "'import.meta' must not contain escaped characters",
	/// `import.` followed by something other than `meta`.
	InvalidImportMeta = "The only valid meta property for import is 'import.meta'",
	/// `new.` followed by something other than `target`.
	InvalidNewTarget = "The only valid meta property for new is 'new.target'",
	/// `new.target` spelled with an escape sequence.
	NewTargetEscaped = "'new.target' must not contain escaped characters",
	/// `new.target` outside a function or class static block.
	NewTargetOutsideFunction = "'new.target' can only be used in functions and class static block",
	/// A `break` or `continue` with no loop, switch or label to go to; `args` names the statement.
	Unsyntactic = "Unsyntactic {}",
	/// `return` outside a function.
	ReturnOutsideFunction = "'return' outside of function",
	/// A line break between `throw` and its expression.
	NewlineAfterThrow = "Illegal newline after throw",
	/// A `try` with neither `catch` nor `finally`.
	MissingCatchOrFinally = "Missing catch or finally clause",
	/// An initializer on the declaration of a `for-in` or `for-of`; `args` names the loop.
	ForInOfInitializer = "{} loop variable declaration may not have an initializer",
	/// A `for-of` whose left side starts with `let`.
	ForOfLet = "The left-hand side of a for-of loop may not start with 'let'",
	/// `await` as a name inside an async function.
	AwaitAsIdentifier = "Cannot use 'await' as identifier inside an async function",
	/// `await` outside an async function or module.
	AwaitOutsideAsync = "Cannot use keyword 'await' outside an async function",
	/// `await` in a parameter's default value.
	AwaitInDefaultValue = "Await expression cannot be a default value",
	/// `yield` as a name inside a generator.
	YieldAsIdentifier = "Cannot use 'yield' as identifier inside a generator",
	/// `yield` in a parameter's default value.
	YieldInDefaultValue = "Yield expression cannot be a default value",
	/// `await` or `arguments` in a class static block; `args` names it.
	InvalidInStaticBlock = "Cannot use {} in class static initialization block",
	/// `arguments` in a class field initializer.
	ArgumentsInFieldInitializer = "Cannot use 'arguments' in class field initializer",
	/// An assignment to something that cannot be assigned.
	InvalidAssignmentTarget = "Assigning to rvalue",
	/// A binding to something that cannot be bound.
	InvalidBindingTarget = "Binding rvalue",
	/// A member expression where a binding is needed.
	BindingMemberExpression = "Binding member expression",
	/// A parenthesized expression where a binding is needed.
	BindingParenthesized = "Binding parenthesized expression",
	/// An optional chain assigned to.
	OptionalChainAssignment = "Optional chaining cannot appear in left-hand side",
	/// An optional chain as the callee of `new`.
	OptionalChainInNew = "Optional chaining cannot appear in the callee of new expressions",
	/// An optional chain as the tag of a template.
	OptionalChainInTaggedTemplate = "Optional chaining cannot appear in the tag of tagged template expressions",
	/// `??` mixed with `||` or `&&` without parentheses.
	MixedCoalesce = "Logical expressions and coalesce expressions cannot be mixed. Wrap either by parentheses",
	/// A private name outside the left side of `in`.
	PrivateNameOutsideIn = "Private identifier can only be left side of binary expression",
	/// A private name no enclosing class declares; `args` names it.
	UndeclaredPrivateName = "Private field '{}' must be declared in an enclosing class",
	/// `delete` of a private name.
	DeletePrivate = "Private fields can not be deleted",
	/// `super` where neither a call nor a property follows.
	InvalidSuper = "Invalid use of 'super'",
	/// `super` outside a method.
	SuperOutsideMethod = "'super' keyword outside a method",
	/// `super()` outside the constructor of a derived class.
	SuperCallOutsideConstructor = "super() call outside constructor of a subclass",
	/// A comma after a rest element.
	CommaAfterRest = "Comma is not permitted after the rest element",
	/// A default value on a rest element.
	RestWithDefault = "Rest elements cannot have a default value",
	/// A getter or setter in an object pattern.
	AccessorInPattern = "Object pattern can't contain getter or setter",
	/// A shorthand `a = 1` in an object that is not a pattern.
	ShorthandAssignment = "Shorthand property assignments are valid only in destructuring patterns",
	/// A pattern declared without a value.
	PatternWithoutInitializer = "Complex binding patterns require an initialization value",
	/// A pattern in a `using` declaration; `args` names the declaration.
	UsingPattern = "'{}' declarations may not have binding patterns",
	/// A `using` declaration without a value; `args` names the declaration.
	UsingWithoutInitializer = "Missing initializer in {} declaration",
	/// A `using` declaration as the left side of a `for-in`; `args` names the declaration.
	UsingInForIn = "The left-hand side of a for-in loop may not be a {} declaration",
	/// A `using` declaration at the top level of a script or in a case clause; `args` names the declaration.
	UsingOutsideBlock = "A {} declaration at the top level of a script or in a case clause must be inside a block",
	/// An operator other than `=` giving a default value.
	InvalidDefaultOperator = "Only '=' operator can be used for specifying default value",
	/// A getter with parameters.
	GetterParams = "getter should have no params",
	/// A setter with other than one parameter.
	SetterParams = "setter should have exactly one param",
	/// A setter with a rest parameter.
	SetterRestParam = "Setter cannot use rest params",
	/// A constructor that is a generator.
	GeneratorConstructor = "Constructor can't be a generator",
	/// A constructor that is async.
	AsyncConstructor = "Constructor can't be an async method",
	/// A constructor that is a getter or setter.
	AccessorConstructor = "Constructor can't have get/set modifier",
	/// Two constructors in a class.
	DuplicateConstructor = "Duplicate constructor in the same class",
	/// A class field named `constructor`.
	ConstructorField = "Classes can't have a field named 'constructor'",
	/// A class element named `#constructor`.
	PrivateConstructor = "Classes can't have an element named '#constructor'",
	/// A static class element named `prototype`.
	StaticPrototype = "Classes can't have a static field named 'prototype'",
	/// An abstract method outside an abstract class.
	AbstractOutsideAbstractClass = "Abstract methods can only appear within an abstract class",
	/// An abstract method with a body; `args` names it.
	AbstractWithImplementation = "Method '{}' cannot have an implementation because it is marked abstract",
	/// An abstract property with a value; `args` names it.
	AbstractWithInitializer = "Property '{}' cannot have an initializer because it is marked abstract",
	/// Two accessibility modifiers on one element.
	DuplicateAccessibility = "Accessibility modifier already seen",
	/// A modifier given twice; `args` names it.
	DuplicateModifier = "Duplicate modifier: '{}'",
	/// Two modifiers that cannot go together; `args` names both.
	ConflictingModifiers = "'{}' modifier cannot be used with '{}' modifier",
	/// Two modifiers in the wrong order; `args` names the one that must come first, then the other.
	ModifierOrder = "'{}' modifier must precede '{}' modifier",
	/// `declare` on a method.
	DeclareOnMethod = "Class methods cannot have the 'declare' modifier",
	/// `readonly` on a method.
	ReadonlyOnMethod = "Class methods cannot have the 'readonly' modifier",
	/// `readonly` on other than a property or index signature.
	ReadonlyPlacement = "'readonly' modifier can only appear on a property declaration or index signature",
	/// `readonly` on a type other than an array or tuple.
	ReadonlyTypeOperand = "'readonly' type modifier is only permitted on array and tuple literal types",
	/// `override` in a class that extends nothing.
	OverrideWithoutExtends = "This member cannot have an 'override' modifier because its containing class does not extend another class",
	/// A modifier on an index signature; `args` names it.
	IndexSignatureModifier = "Index signatures cannot have the '{}' modifier",
	/// A modifier on a private element; `args` names it.
	PrivateModifier = "Private elements cannot have the '{}' modifier",
	/// A modifier on a static block.
	StaticBlockModifier = "Static class blocks cannot have any modifier",
	/// Type parameters on a getter or setter.
	AccessorTypeParameters = "An accessor cannot have type parameters",
	/// Type parameters on a constructor.
	ConstructorTypeParameters = "Type parameters cannot appear on a constructor declaration",
	/// A return type on a setter.
	SetterReturnType = "A 'set' accessor cannot have a return type annotation",
	/// A decorator on something other than a class or a class element, or split around `export`.
	DecoratorPlacement = "Decorators must be attached to a class or a class element, and must all precede 'export' or all follow it",
	/// A decorator on a constructor.
	DecoratorOnConstructor = "Decorators can't be used with a constructor. Did you mean '@dec class { ... }'?",
	/// A decorator on a method or accessor without a body.
	DecoratorWithoutBody = "A decorator can only decorate a method or accessor with a body",
	/// A decorator or modifier on a `this` parameter.
	ThisParameterModifiers = "Neither decorators nor modifiers may be applied to 'this' parameters",
	/// A parameter both optional and with a default value.
	OptionalWithInitializer = "Parameter cannot have question mark and initializer",
	/// A required parameter or tuple element after an optional one.
	RequiredAfterOptional = "A required parameter or element cannot follow an optional one",
	/// A rest parameter marked optional.
	OptionalRest = "A rest parameter cannot be optional",
	/// An optional parameter on a setter.
	SetterOptionalParameter = "A 'set' accessor cannot have an optional parameter",
	/// A default value on a setter's parameter.
	SetterParameterInitializer = "A 'set' accessor parameter cannot have an initializer",
	/// A return type on a constructor.
	ConstructorReturnType = "Type annotation cannot appear on a constructor declaration",
	/// A modifier on a constructor; `args` names it.
	ConstructorModifier = "'{}' modifier cannot appear on a constructor declaration",
	/// An index signature without a type.
	IndexSignatureType = "An index signature must have a type annotation",
	/// A type predicate outside a return type.
	PredicatePlacement = "A type predicate is only allowed in return type position for functions and methods",
	/// `infer` outside the `extends` clause of a conditional type.
	InferPlacement = "'infer' declarations are only permitted in the 'extends' clause of a conditional type",
	/// `as const` on other than a literal or a reference.
	ConstAssertionTarget = "A 'const' assertion can only be applied to references to enum members, or string, number, boolean, array, or object literals",
	/// A catch clause variable typed other than `any` or `unknown`.
	CatchClauseType = "Catch clause variable type annotation must be 'any' or 'unknown' if specified",
	/// `abstract` on other than a class, method or property.
	AbstractPlacement = "'abstract' modifier can only appear on a class, method, or property declaration",
	/// `export =` in a namespace.
	ExportAssignmentInNamespace = "An export assignment cannot be used in a namespace",
	/// A quoted module name on a module that is not ambient.
	QuotedModuleName = "Only ambient modules can use quoted names",
	/// A body in an ambient context.
	ImplementationInAmbient = "An implementation cannot be declared in ambient contexts",
	/// A value in an ambient context.
	InitializerInAmbient = "Initializers are not allowed in ambient contexts",
	/// An ambient `const` with a value other than a literal or enum member.
	AmbientConstInitializer = "A 'const' initializer in an ambient context must be a string or numeric literal or literal enum reference",
	/// `export declare` followed by other than a declaration.
	ExportDeclareWithoutDeclaration = "'export declare' must be followed by an ambient declaration",
	/// `interface` followed by other than a name.
	InterfaceWithoutName = "'interface' declarations must be followed by an identifier",
	/// A type declared again; `args` names it.
	TypeRedeclaration = "type '{}' has already been declared",
	/// `import type` on an import alias.
	ImportTypeAlias = "An import alias can not use 'import type'",
	/// A type import of other than a string.
	TypeImportArgument = "Argument in a type import must be a string literal",
	/// `import type` with both a default and named imports.
	TypeImportDefaultAndNamed = "A type-only import can specify a default import or named bindings, but not both",
	/// `type` on a name of an `import type` or `export type`.
	TypeModifierInTypeImport = "The 'type' modifier cannot be used on a name of an 'import type' or 'export type' statement",
	/// A type annotation after a default value.
	TypeAnnotationAfterDefault = "Type annotations must come before default assignments, e.g. instead of `age = 25: number` use `age: number = 25`",
	/// `<>` with no type arguments.
	EmptyTypeArguments = "Type argument list cannot be empty",
	/// `<>` with no type parameters.
	EmptyTypeParameters = "Type parameter list cannot be empty",
	/// A list that cannot be empty; `args` names it.
	EmptyList = "'{}' list cannot be empty",
	/// A modifier on a type member; `args` names it.
	TypeMemberModifier = "'{}' modifier cannot appear on a type member",
	/// A modifier on a type parameter where it cannot be; `args` names it.
	TypeParameterModifier = "'{}' modifier cannot appear on this type parameter",
	/// `const` as a type.
	InvalidConst = "Cannot find name 'const'",
	/// A tuple label that is not a plain name.
	TupleLabel = "Tuple members must be labeled with a simple identifier",
	/// An optional pattern parameter in an implementation.
	OptionalPatternParameter = "A binding pattern parameter cannot be optional in an implementation signature",
	/// A parameter property declared with a pattern or as a rest.
	ParameterPropertyPattern = "A parameter property may not be declared using a binding pattern",
	/// A default value anywhere in a parameter of a signature.
	SignatureParameterDefault = "Name in a signature must be an Identifier, ObjectPattern or ArrayPattern, instead got AssignmentPattern",
	/// A `!` definite assignment on a declaration with a value.
	DefiniteWithInitializer = "Declarations with initializers cannot also have definite assignment assertions",
	/// A generator in an ambient context.
	GeneratorInAmbient = "Generators are not allowed in an ambient context",
	/// An overload signature marked as a generator.
	GeneratorSignature = "An overload signature cannot be declared as a generator",
	/// `declare` inside an ambient context.
	DeclareInAmbient = "A 'declare' modifier cannot be used in an already ambient context",
	/// A statement in an ambient context.
	StatementInAmbient = "Statements are not allowed in ambient contexts",
	/// A `using` declaration in an ambient context; `args` names the declaration.
	UsingInAmbient = "'{}' declarations are not allowed in ambient contexts",
	/// A property access right after an instantiation expression.
	PropertyAfterInstantiation = "Invalid property access after an instantiation expression. You can either wrap the instantiation expression in parentheses, or delete the type arguments",
	/// `accessor` on other than a property.
	AccessorPlacement = "'accessor' modifier can only appear on a property declaration, and not with 'readonly' or 'declare'",
	/// A `)` in a regular expression with no group open.
	UnopenedRegexpGroup = "Invalid regular expression: Unmatched closing parenthesis",
	/// A `(?` in a regular expression that starts no group.
	InvalidRegexpGroup = "Invalid regular expression: Invalid group",
	/// A group name in a regular expression that is not a name, or a `\k` without one.
	InvalidRegexpGroupName = "Invalid regular expression: Invalid capture group name",
	/// A name given to two groups of a regular expression that can both match.
	DuplicateRegexpGroupName = "Invalid regular expression: Duplicate capture group name",
	/// A name or number in a regular expression that refers to a group it does not have.
	UndefinedRegexpGroup = "Invalid regular expression: Reference to a group that does not exist",
	/// A modifier given twice in a group of a regular expression.
	DuplicateRegexpModifier = "Invalid regular expression: Duplicate modifier",
	/// A quantifier in a regular expression with nothing to repeat.
	LoneRegexpQuantifier = "Invalid regular expression: Nothing to repeat",
	/// A `{n,m}` in a regular expression whose first number is the larger.
	RegexpQuantifierOrder = "Invalid regular expression: Numbers out of order in quantifier",
	/// A `{`, `}` or `]` that opens or closes nothing, in a regular expression with the `u` or `v` flag.
	LoneRegexpBracket = "Invalid regular expression: Lone quantifier brackets",
	/// An escape in a regular expression that does not parse, or that its flags do not allow.
	InvalidRegexpEscape = "Invalid regular expression: Invalid escape",
	/// A `\p` or `\P` in a regular expression that names no Unicode property or value its flags allow.
	InvalidRegexpProperty = "Invalid regular expression: Invalid property name",
	/// A range in a class of a regular expression whose first end is the larger.
	RegexpRangeOrder = "Invalid regular expression: Range out of order in character class",
	/// A class in a regular expression whose contents its flags do not allow.
	InvalidRegexpClass = "Invalid regular expression: Invalid character class",
	/// An attribute, a `class:`, a `style:` or a bound name an element already has.
	AttributeDuplicate,
	/// An attribute shorthand with no name in its braces.
	AttributeEmptyShorthand,
	/// A branch its block already has; `args` holds the branch.
	BlockDuplicateClause,
	/// A branch where no block that takes one is the innermost thing open.
	BlockInvalidContinuationPlacement,
	/// `{:elseif}` for `{:else if}`.
	BlockInvalidElseif,
	/// A block where only an expression can stand; `args` holds the block's word and the place.
	BlockInvalidPlacement,
	/// A block, a component or one of Svelte's own elements the text ends inside.
	BlockUnclosed,
	/// A block's close with no block to close.
	BlockUnexpectedClose,
	/// A `{@const}` that declares more than one name.
	ConstTagInvalidExpression,
	/// A declaration in a stylesheet with no value.
	CssEmptyDeclaration,
	/// Something other than an identifier where a stylesheet needs one.
	CssExpectedIdentifier,
	/// A combinator with no selector after it.
	CssSelectorInvalid,
	/// An argument of `{@debug}` that is not an identifier.
	DebugTagInvalidArguments,
	/// A declaration tag that is neither a `let` nor a `const` declaration.
	DeclarationTagInvalidType,
	/// A directive whose value is not one expression in braces.
	DirectiveInvalidValue,
	/// A directive with no name after its colon; `args` holds the attribute as written.
	DirectiveMissingName,
	/// A closing tag for an element that is not open; `args` holds its name.
	ElementInvalidClosingTag,
	/// A closing tag for an element another tag's open had already closed; `args` holds its name
	/// and the tag that closed it.
	ElementInvalidClosingTagAutoclosed,
	/// An element the text ends inside; `args` holds its name.
	ElementUnclosed,
	/// Nothing after an attribute's `=`.
	ExpectedAttributeValue,
	/// Something other than a block's word after `{#`.
	ExpectedBlockType,
	/// Something other than a tag's word after `{@`.
	ExpectedTag,
	/// A `{@render}` of something other than a call.
	RenderTagInvalidExpression,
	/// A second instance script, or a second module script.
	ScriptDuplicate,
	/// A script attribute that takes no value given one; `args` holds its name.
	ScriptInvalidAttributeValue,
	/// A script's `context` that is not `"module"`.
	ScriptInvalidContext,
	/// A script attribute Svelte keeps for itself; `args` holds its name.
	ScriptReservedAttribute,
	/// A second style element at the root.
	StyleDuplicate,
	/// A `svelte:component` whose `this` is not an expression.
	SvelteComponentInvalidThis,
	/// A `svelte:component` without `this`.
	SvelteComponentMissingThis,
	/// A `svelte:element` without `this`, or with one that has no value.
	SvelteElementMissingThis,
	/// One of Svelte's own root elements a second time; `args` holds its name.
	SvelteMetaDuplicate,
	/// One of Svelte's own root elements inside an element or a block; `args` holds its name.
	SvelteMetaInvalidPlacement,
	/// A `svelte:` name Svelte does not have; `args` holds the names it has, as a sentence lists them.
	SvelteMetaInvalidTag,
	/// A tag name that is neither an element's nor a component's.
	TagInvalidName,
	/// A tag where only an expression can stand; `args` holds the tag's word and the place.
	TagInvalidPlacement,
	/// A component's text ended inside a tag, a comment, a block's opening or a stylesheet.
	UnexpectedEof,
	/// A closing tag for an element that has none.
	VoidElementInvalidContent,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct SyntaxError {
	pub code: Code,
	/// What the code is about, as strings of the parse that recorded the error: a name, a token.
	pub args: [Option<StrId>; 2],
	/// Byte offset of the error, and of the end of the offending token when there is one.
	pub pos: u32,
	pub end: u32,
}

impl SyntaxError {
	pub fn new(pos: u32, code: Code) -> Self {
		Self {
			code,
			args: [None; 2],
			pos,
			end: pos,
		}
	}

	pub fn arg(mut self, arg: StrId) -> Self {
		let free = self
			.args
			.iter()
			.position(Option::is_none)
			.expect("two arguments at most");
		self.args[free] = Some(arg);
		self
	}

	pub fn to(mut self, end: u32) -> Self {
		self.end = end;
		self
	}

	/// The code's name, then each argument in quotes: `expected '}'`.
	#[cfg(test)]
	pub(crate) fn describe(&self, strings: &crate::interner::Interner) -> String {
		let mut out = self.code.name().to_string();
		for &arg in self.args.iter().flatten() {
			out.push_str(" '");
			out.push_str(strings.get(arg));
			out.push('\'');
		}
		out
	}
}
