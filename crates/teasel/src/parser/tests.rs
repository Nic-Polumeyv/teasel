use crate::ast::{Ast, NodeId, NodeKind};
use crate::parser::reader::{Read, Reader};

/// How many allocations the test binary made, for the bench.
pub(crate) static ALLOCATIONS: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);

pub(crate) struct Counting;

unsafe impl std::alloc::GlobalAlloc for Counting {
	unsafe fn alloc(&self, layout: std::alloc::Layout) -> *mut u8 {
		ALLOCATIONS.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
		unsafe { std::alloc::System.alloc(layout) }
	}
	unsafe fn dealloc(&self, ptr: *mut u8, layout: std::alloc::Layout) {
		unsafe { std::alloc::System.dealloc(ptr, layout) }
	}
}

use crate::{Code, Options, SyntaxError};

/// The options of a TypeScript parse: these, read as TypeScript.
pub(crate) fn typescript(options: Options) -> Options {
	options.with(Options::TYPESCRIPT)
}

/// An error with its arguments read from the strings of its parse.
#[derive(Debug)]
pub(crate) struct Failed {
	pub code: Code,
	/// The code and its arguments, `expected '}'`.
	pub text: String,
	pub pos: u32,
}

impl std::fmt::Display for Failed {
	fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
		write!(f, "{} ({})", self.text, self.pos)
	}
}

/// What a test reads: a piece of JavaScript as the Svelte walker asks for one, or a whole module.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Piece {
	Module,
	Expression,
	Pattern,
	Params,
	Statement,
	TypeParameters,
}

/// `piece` at `offset` of `src`, an expression or a pattern up to one of `stop`, read by the reader
/// the walker and the engine read with: the tree, and the roots with the offset after what the read
/// consumed.
pub(crate) fn read(piece: Piece, src: &str, offset: u32, options: Options, stop: &'static str) -> (Ast, Result<(Vec<NodeId>, u32), SyntaxError>) {
	let mut ast = Ast::sized(src.len());
	let mut reader = Reader::open(src, options, &mut ast);
	let fixed = match piece {
		Piece::Expression | Piece::Pattern => stop,
		Piece::Statement | Piece::Params => "}",
		Piece::TypeParameters | Piece::Module => "",
	};
	assert_eq!(stop, fixed, "{piece:?} is read up to {fixed:?}");
	let one = |(read, end, _): Read<NodeId>| (read.map(|root| vec![root]), end);
	let (roots, end) = match piece {
		Piece::Module => (reader.program(offset, src.len() as u32, false).map(|root| vec![root]), src.len() as u32),
		Piece::Expression => one(reader.expression(offset, stop, false)),
		Piece::Pattern => one(reader.pattern(offset, stop)),
		Piece::Statement => one(reader.statement(offset)),
		Piece::TypeParameters => one(reader.type_parameters(offset)),
		Piece::Params => {
			let (read, end, _) = reader.params(offset);
			(read.map(|list| reader.tree().list(list).iter().flatten().copied().collect()), end)
		}
	};
	reader.close();
	(ast, roots.map(|roots| (roots, end)).map_err(|error| *error))
}

/// The tree and roots of a read, or its error.
pub(crate) fn roots((ast, parsed): (Ast, Result<(Vec<NodeId>, u32), SyntaxError>)) -> Result<(Ast, Vec<NodeId>, u32), Failed> {
	match parsed {
		Ok((roots, end)) => Ok((ast, roots, end)),
		Err(e) => Err(Failed {
			code: e.code,
			text: e.describe(&ast.strings),
			pos: e.pos,
		}),
	}
}

/// The one root of a read.
pub(crate) fn one(parsed: (Ast, Result<(Vec<NodeId>, u32), SyntaxError>)) -> Result<(Ast, NodeId, u32), Failed> {
	roots(parsed).map(|(ast, roots, end)| (ast, roots[0], end))
}

fn at(piece: Piece, src: &str, offset: u32, options: Options, stop: &'static str) -> Result<(Ast, NodeId, u32), Failed> {
	one(read(piece, src, offset, options, stop))
}

fn params(src: &str, offset: u32, options: Options) -> Result<(Ast, Vec<NodeId>, u32), Failed> {
	roots(read(Piece::Params, src, offset, options, "}"))
}

fn program(src: &str, options: Options) -> Result<Ast, Failed> {
	one(read(Piece::Module, src, 0, options, "")).map(|(ast, _, _)| ast)
}

/// A whole source as a program, with its root.
fn whole(src: &str, options: Options) -> (Ast, NodeId) {
	let (ast, root, _) = one(read(Piece::Module, src, 0, options, "")).unwrap();
	(ast, root)
}

/// Renders a node as its Debug form with ids, strings and lists expanded inline, then what
/// `extras` renders of the node.
pub(crate) fn dump(ast: &Ast, id: NodeId, extras: &dyn Fn(&Ast, NodeId) -> String) -> String {
	let mut out = expand(ast, &format!("{:?}", ast.node(id).kind), extras);
	out.push_str(&extras(ast, id));
	out
}

/// Expands the ids inside a Debug rendering.
pub(crate) fn expand(ast: &Ast, text: &str, extras: &dyn Fn(&Ast, NodeId) -> String) -> String {
	let mut out = String::new();
	let mut rest = text;
	while let Some(i) = rest.find(['N', 'S', 'L']) {
		out.push_str(&rest[..i]);
		let tail = &rest[i..];
		if let Some(r) = tail.strip_prefix("NodeId(") {
			let end = r.find(')').unwrap();
			let child = NodeId::at(r[..end].parse().unwrap());
			out.push_str(&dump(ast, child, extras));
			rest = &r[end + 1..];
		} else if let Some(r) = tail.strip_prefix("NumberLiteral { value: ") {
			let end = r.find(" }").unwrap();
			let value = ast.numbers[r[..end].parse::<usize>().unwrap()];
			out.push_str(&format!("NumberLiteral {{ value: {value:?} }}"));
			rest = &r[end + 2..];
		} else if let Some(r) = tail.strip_prefix("StrId(") {
			let end = r.find(')').unwrap();
			let s = ast.str(crate::interner::StrId::at(r[..end].parse().unwrap()));
			out.push_str(&format!("{s:?}"));
			rest = &r[end + 1..];
		} else if let Some(r) = tail.strip_prefix("List { start: ") {
			let end = r.find(" }").unwrap();
			let (start, len) = r[..end].split_once(", len: ").unwrap();
			let list = crate::ast::List {
				start: start.parse().unwrap(),
				len: len.parse().unwrap(),
			};
			let items: Vec<String> = ast
				.list(list)
				.iter()
				.map(|c| c.map(|c| dump(ast, c, extras)).unwrap_or_else(|| "hole".into()))
				.collect();
			out.push('[');
			out.push_str(&items.join(", "));
			out.push(']');
			rest = &r[end + 2..];
		} else {
			out.push_str(&tail[..1]);
			rest = &tail[1..];
		}
	}
	out.push_str(rest);
	out
}

fn plain(_: &Ast, _: NodeId) -> String {
	String::new()
}

fn expr(src: &str) -> String {
	let (ast, id, _) = at(Piece::Expression, src, 0, Options::default(), "").unwrap_or_else(|e| panic!("{src}: {e}"));
	dump(&ast, id, &plain)
}

fn module_error(src: &str) -> String {
	match program(src, Options(0)) {
		Ok(_) => panic!("no error for {src:?}"),
		Err(e) => e.to_string(),
	}
}

/// A literal's facts are its own: used as an operand it keeps them, and no sibling clears them.
/// A binding's read keeps the error of a name it declared: an error met before the binding is known good stands, and so does a directive's.
#[test]
fn a_binding_keeps_its_name_error_until_it_is_one() {
	for (src, error) in [
		("function f(a, a) {}", "duplicate_parameter (14)"),
		("function f(a, [{ b: a }]) {}", "duplicate_parameter (20)"),
		("function f(a = function (b, b) {}, c) {}", "duplicate_parameter (28)"),
		("function f(a = 1, a) { 'use strict' }", "strict_directive_non_simple_params (0)"),
		("function f(a, a) @", "unexpected_character '@' (17)"),
		("let [a, a, +] = 1;", "unexpected_token (11)"),
		("let [a, a] = 1;", "redeclaration 'a' (8)"),
		("let { a, ...a } = 1;", "redeclaration 'a' (12)"),
		("const { eval } = 1;", "strict_binding 'eval' (8)"),
	] {
		assert_eq!(module_error(src), error, "{src}");
	}
	assert!(program("function f(a, b = function () { var a; }, c) {}", Options(0)).is_ok());
	assert!(program("(function a(a) {})", Options(0)).is_ok());
	assert!(program("function f(a, a): void;\nfunction f(a, b) {}", Options(Options::TYPESCRIPT)).is_ok());
}

#[test]
fn a_literal_keeps_its_facts() {
	assert_eq!(module_error("({a = 1}.b = 2);"), "shorthand_assignment (4)");
	assert_eq!(module_error("f({a = 1}.b = 2);"), "shorthand_assignment (5)");
	assert_eq!(module_error("for ({a = 1}.b of c);"), "shorthand_assignment (8)");
	assert_eq!(
		module_error("({__proto__: a, __proto__: b}.c = 1);"),
		"duplicate_proto (16)"
	);
	assert_eq!(module_error("[...r, a = 1] = b;"), "comma_after_rest (5)");
	// the first of the pending errors is the one reported, whichever element it came from
	assert_eq!(module_error("[...r, {a = 1}.b] = c;"), "comma_after_rest (5)");
	assert_eq!(module_error("x = [{c = 1}, {a = 1}.b];"), "shorthand_assignment (8)");
	assert_eq!(
		module_error("x = [{__proto__: 1, __proto__: 2, a = 1}];"),
		"duplicate_proto (20)"
	);
	assert_eq!(module_error("[(a = 1), b = 2] = c;"), "invalid_assignment_target (1)");
	assert_eq!(module_error("async (...r, a = 1) => 1;"), "comma_after_rest (11)");
	program(
		"({a = 1} = b); [{a = 1}] = b; for ({a = 1} of b);",
		Options(0),
	)
	.unwrap();
}

/// A list the closer reader decides is read right, and where it is unsure the parser tries.
#[test]
fn a_decided_list_is_read_right() {
	let module = Options(0);
	for src in [
		"f((a = b.default / 2, c = \"/\") => 1, \"x)\" + \"\");",
		"x = (a = b?.delete / 2, c = \"/\") => c; y = \")\" + \"\";",
		"f((a = b.class / 2, c) => c,\n  d);",
		"f((a = void /[)]/.b, c) => c, \")\");",
	] {
		program(src, module).unwrap_or_else(|e| panic!("{src:?}: {e}"));
		JS.recovered(src, 0, Piece::Module, module, "");
	}
	for src in [
		"f((a = b as void / 2, c = \"/\") => 1, \"x)\" + \"\");",
		"f((a = [1] as const / 2, c = \"/\") => 1, \"x)\" + \"\");",
		"f((a = b as A<B<C>> / 2, c = \"/\") => 1, \"x)\" + \"\");",
		"f((a = b.default! / 2, c = \"/\") => 1, \"x)\" + \"\");",
	] {
		program(src, typescript(module)).unwrap_or_else(|e| panic!("{src:?}: {e}"));
		TS.recovered(src, 0, Piece::Module, module, "");
	}
}

/// A read forgets the read before it: after any read on the same reader, as a component is
/// read, a read gives what it gives on a reader of its own.
#[test]
fn a_read_forgets_the_read_before() {
	let firsts = [
		"a as T<}", "a < b}", "(a, b}", "`x${a}", "`x${", "a => {", "<T>(a}", "yield}", "await a}", "async (a}", "/re}",
		"class { #p }}", "a ? b}", "{ a, b }}", "function* () { yield", "x: for (;;) break x}", "a satisfies}",
		"new.target}", "a\\u0062c}", "\"open}", "/* open", "@d class {}}", "let}", "[a, b] = c}", "(a: T)}", "<T,>(}",
		"a!}", "0x}", "#p in a}", "import.meta}", "super.x}", "a ?? b || c}", "<T>(a: }", "a < b > (c}", "(a: T) => }",
		"async <T>(}", "((((a}", "f(a, (b) => (c, {d: [e, }", "a ? (b) : c => }", "(a = yield, b = await) => }", "({a = 1})}",
	];
	let seconds = [
		"a >> b}", "a > b}", "(a) => a}", "<T>(a: T) => a}", "x = y}", "yield}", "await}", "/re/g}", "`t${a}`}",
		"a as T}", "b}", "{ a }}", "async () => await a}", "function* () { yield 1 }}",
		"class { #p = 1; m() { this.#p } }}", "x: 1}", "a +}", "(a,}", "a b}", "({a = 1})}", "(a, b) => }", "<T>(a) => }",
		"a as}", "yield = 1}", "(await) => a}", "f(...)}",
	];
	for bits in [0, Options::TYPESCRIPT, Options::ERROR_RECOVERY, Options::TYPESCRIPT | Options::ERROR_RECOVERY] {
		for (first, second) in firsts.iter().flat_map(|first| seconds.iter().map(move |second| (first, second))) {
			let src = format!("{first}{second}");
			let at = first.len() as u32;
			let answer = |before: Option<u8>| {
				let mut ast = Ast::sized(src.len());
				let mut reader = Reader::open(&src, Options(bits), &mut ast);
				match before {
					Some(0) => drop(reader.expression(0, "}", false)),
					Some(1) => drop(reader.expression(0, "}", true)),
					Some(2) => drop(reader.pattern(0, "}")),
					Some(3) => drop(reader.statement(0)),
					Some(4) => drop(reader.params(0)),
					Some(_) => drop(reader.type_parameters(0)),
					None => {}
				}
				let (read, end, stopped) = reader.expression(at, "}", false);
				reader.close();
				let read = match read {
					Ok(root) => Ok((ast.node(root).start, ast.node(root).end, dump(&ast, root, &|_, _| String::new()))),
					Err(error) => Err((error.code, error.pos, error.end)),
				};
				(read, end, stopped)
			};
			let alone = answer(None);
			for before in 0..6 {
				assert_eq!(answer(Some(before)), alone, "{first:?} read as {before}, then {second:?}, options {bits}");
			}
		}
	}
}

#[test]
fn consumed_end() {
	let options = Options(0);
	let end = |src: &str, offset: u32| at(Piece::Expression, src, offset, options, "").unwrap().2;
	assert_eq!(end("{a /* c */ }", 1), 10);
	assert_eq!(end("{(a) }", 1), 4);
	assert_eq!(end("{a} /* c */", 1), 2);
	assert_eq!(at(Piece::Statement, "{@const x = 1}", 2, options, "}").unwrap().2, 13);
	assert_eq!(params("{#snippet s(a) /* c */}", 11, options).unwrap().2, 22);
}

fn span(src: &str) -> (u32, u32) {
	let (ast, id, _) = at(Piece::Expression, src, 0, Options::default(), "").unwrap();
	(ast.node(id).start, ast.node(id).end)
}

#[test]
fn expression_ends_where_it_ends() {
	assert_eq!(span("a + b }"), (0, 5));
	assert_eq!(span("  x"), (2, 3));
	let (ast, id, _) = at(Piece::Expression, "{ a.b }", 2, Options::default(), "").unwrap();
	assert_eq!((ast.node(id).start, ast.node(id).end), (2, 5));
}

#[test]
fn the_crate_entry_reads_a_stylesheet() {
	let (_, parsed) = crate::parse("a { b: c }", crate::Options(crate::Options::CSS), None);
	assert!(parsed.is_ok());
}

#[test]
fn the_options_are_a_word_of_one_language() {
	assert_eq!(crate::engine::options(260.0), Ok(Options(Options::CSS | Options::ERROR_RECOVERY)));
	for word in [768.0, -1.0, 1.5, f64::NAN] {
		assert!(crate::engine::options(word).unwrap_err().contains(" is no option word"), "{word}");
	}
}

#[test]
fn the_session_writes_the_same_words_again() {
	use crate::Options;
	use crate::engine::parse;
	let options = Options(0);
	let source = "let x = /* a */ 1; function f(y) { return x + y; } // b";
	let words = || crate::engine::words(|words| words.to_vec());
	// a failed parse answers words too, flagged as such; its first one settles the error buffer
	parse("a +", options);
	let failed = words();
	assert_eq!((failed[0], failed[1] >> 31), (0, 1));
	parse(source, options);
	let first = words();
	parse("a + b", options);
	parse("a +", options);
	parse(source, options);
	assert_eq!(first, words());
}

#[test]
fn nesting_limits() {
	let (done, finished) = std::sync::mpsc::channel();
	let limits = std::thread::Builder::new()
		.stack_size(64 << 20)
		.spawn(move || {
			let deep = format!("{}1{}", "(".repeat(2000), ")".repeat(2000));
			assert_eq!(module_error(&deep).as_str(), "nesting_depth (499)");
			assert!(program(&format!("{}1{}", "(".repeat(400), ")".repeat(400)), Options::default()).is_ok());
			let chain = format!("x = 1{}", " + 1".repeat(9000));
			assert!(program(&chain, Options::default()).is_ok());
			let chain = format!("x = 1{}", " + 1".repeat(20000));
			assert_eq!(module_error(&chain).as_str(), "nesting_depth (40006)");
			// an arrow's parameters hold the depth an expression list's items do
			let arrows = format!("x = {}x{};", "(a = ".repeat(450), ") => a".repeat(450));
			assert_eq!(module_error(&arrows).as_str(), "nesting_depth (1665)");
			let typed = format!("x = {}x{};", "(a = ".repeat(450), "): T => a".repeat(450));
			let error = program(&typed, typescript(Options(0))).unwrap_err();
			assert_eq!((error.text.as_str(), error.pos), ("nesting_depth", 1665));
			let spine = format!("x = {}c{};", "a ? (b): T => ".repeat(334), " : d".repeat(334));
			let error = program(&spine, typescript(Options(0))).unwrap_err();
			assert_eq!((error.text.as_str(), error.pos), ("nesting_depth", 4656));
			// a heritage is an expression that may hold a class
			let heritage = format!("x = {}a{};", "class extends ".repeat(40_000), " {}".repeat(40_000));
			assert_eq!(module_error(&heritage).as_str(), "nesting_depth (13962)");
			let generic = |levels| format!("x = {}a;", "<T>(a) => ".repeat(levels));
			assert!(program(&generic(831), typescript(Options(0))).is_ok());
			let error = program(&generic(2000), typescript(Options(0))).unwrap_err();
			assert_eq!((error.text.as_str(), error.pos), ("nesting_depth", 9968));
			// a list the closer reader leaves undecided is tried once: without its outcome kept, every
			// enclosing failure tried it again, 2x per level, and 24 levels took 15 s
			let nest = format!(
				"x = {}1{};",
				"(a = function () {} / 1, b = ".repeat(28),
				") + 1".repeat(28)
			);
			assert!(program(&nest, Options::default()).is_ok());
			assert!(program(&nest, typescript(Options::default())).is_ok());
			done.send(()).unwrap();
		})
		.unwrap();
	// the spine above ran past ten minutes when a limit met in the type read ahead of a list was
	// taken for an arrow: each level read the levels under it again
	let waited = finished.recv_timeout(std::time::Duration::from_secs(20));
	assert_ne!(waited, Err(std::sync::mpsc::RecvTimeoutError::Timeout));
	limits.join().unwrap();
}

/// A chain is a loop of the parser, so chains in parentheses nest a tree deeper than the parser
/// recursed: the walks over it loop where the parser did, and the JSON writer stops at a count.
#[test]
fn deep_trees() {
	let mut deep = String::from("a /* c */");
	for _ in 0..5 {
		deep = format!("({deep}{})", ".b".repeat(9_000));
	}
	let source = format!("y; // y\nx = {deep};\nlet y = 1; // let\n");
	let walks = {
		let source = source.clone();
		// a level of recursion a link would take more than this
		std::thread::Builder::new().stack_size(1 << 20).spawn(move || {
			for recover in [0, Options::ERROR_RECOVERY] {
				let options = Options(recover);
				crate::engine::read(&source, options, |ast, roots, _, _| {
					assert!(roots.is_ok());
					let scopes = ast.scopes.as_ref().unwrap();
					let text = |r: &crate::scopes::Reference| &source[ast.node(r.node).start as usize..ast.node(r.node).end as usize];
					let names: Vec<_> = scopes.references.iter().map(|r| (text(r), r.binding.is_some())).collect();
					assert_eq!(names, [("y", true), ("x", false), ("a", false)]);
					let trailing = |comment: u32| ast.attached.owners().iter().any(|&n| ast.attached.get(n).unwrap().trailing.indices().any(|i| i == comment));
					assert!(trailing(0) && trailing(1) && trailing(2));
				});
			}
		})
	};
	walks.unwrap().join().unwrap();
	std::thread::Builder::new()
		.stack_size(64 << 20)
		.spawn(move || {
			let sentence = Code::NestingDepth.sentence().unwrap();
			let failed = format!(r#"{{"node":null,"error":{{"code":"js_parse_error","args":["{sentence}"],"pos":14,"end":14}}}}"#);
			assert_eq!(crate::estree::parse(&source, Options(0)), failed);
			// the facts of an erased wrapper whose child the count left out go on no other node
			let cut = format!("x = ((v = w as any){}){};", ".b".repeat(5_000), ".b".repeat(5_235));
			let bits = Options::TYPESCRIPT | Options::ERASE | Options::ERROR_RECOVERY;
			let recovered = crate::estree::parse(&cut, Options(bits));
			assert!(recovered.contains(r#""right":null}"#) && !recovered.contains(r#""writes":[1]"#));
		})
		.unwrap()
		.join()
		.unwrap();
}

#[test]
fn each_kind_of_read() {
	let options = Options(0);
	let (ast, id, _) = at(Piece::Pattern, "{#each items as {a, b = 1}, i}", 16, options, "").unwrap();
	assert_eq!(
		dump(&ast, id, &plain),
		r#"ObjectPattern { properties: [Property { key: Identifier { name: "a" }, value: Identifier { name: "a" }, kind: Init, computed: false, method: false, shorthand: true }, Property { key: Identifier { name: "b" }, value: AssignmentPattern { left: Identifier { name: "b" }, right: NumberLiteral { value: 1.0 } }, kind: Init, computed: false, method: false, shorthand: true }] }"#
	);
	assert_eq!(ast.node(id).end, 26);
	let (ast, id, _) = at(Piece::Pattern, "{#each items as item (item.id)}", 16, options, "").unwrap();
	assert_eq!(dump(&ast, id, &plain), r#"Identifier { name: "item" }"#);
	assert_eq!(ast.node(id).end, 20);
	assert!(at(Piece::Pattern, "{#each items as 1}", 16, options, "").is_err());

	let (ast, list, end) = params("{#snippet row(a, {b}, ...rest)}", 13, options).unwrap();
	let dumped: Vec<String> = list.iter().map(|p| dump(&ast, *p, &plain)).collect();
	assert_eq!(
		dumped,
		[
			r#"Identifier { name: "a" }"#,
			r#"ObjectPattern { properties: [Property { key: Identifier { name: "b" }, value: Identifier { name: "b" }, kind: Init, computed: false, method: false, shorthand: true }] }"#,
			r#"RestElement { argument: Identifier { name: "rest" } }"#
		]
	);
	assert_eq!(end, 30);
	assert_eq!(
		params("{#snippet row(a, a)}", 13, options).unwrap_err().text,
		"duplicate_parameter"
	);
	// Parameters are read as bindings, as an arrow's are.
	let params_error = |src: &str| {
		let e = params(src, 13, options).unwrap_err();
		(e.text, e.pos)
	};
	assert_eq!(params_error("{#snippet row(a.b)}"), ("unexpected_token".into(), 15));
	assert_eq!(params_error("{#snippet row((a))}"), ("unexpected_token".into(), 14));
	assert_eq!(
		params_error("{#snippet row(a = await x)}"),
		("await_in_default_value".into(), 18)
	);
	// The nesting limit must fail before the stack does, on wasm's 1 MB; debug frames are far
	// bigger, so the check gets a stack to match there.
	let stack = if cfg!(debug_assertions) { 16 << 20 } else { 1 << 20 };
	std::thread::Builder::new()
		.stack_size(stack)
		.spawn(move || {
			let deep = format!("({}a{})", "[".repeat(20_000), "]".repeat(20_000));
			assert_eq!(params(&deep, 0, options).unwrap_err().code, Code::NestingDepth);
			let news = format!("(a = {}a)", "new ".repeat(20_000));
			assert_eq!(params(&news, 0, options).unwrap_err().code, Code::NestingDepth);
		})
		.unwrap()
		.join()
		.unwrap();

	let (ast, id, _) = at(Piece::Statement, "{@const x = a + 1}", 2, options, "}").unwrap();
	assert_eq!(
		dump(&ast, id, &plain),
		r#"VariableDeclaration { declarations: [VariableDeclarator { id: Identifier { name: "x" }, init: Some(BinaryExpression { operator: Add, left: Identifier { name: "a" }, right: NumberLiteral { value: 1.0 } }) }], kind: Const }"#
	);
	assert_eq!(ast.node(id).end, 17);
}

/// A parse of one language, with the checks tests make of recovery.
struct Api {
	typescript: bool,
}

const JS: Api = Api { typescript: false };
const TS: Api = Api { typescript: true };

impl Api {
	fn run(
		&self,
		src: &str,
		offset: u32,
		piece: Piece,
		options: Options,
		stop: &'static str,
	) -> Result<(Ast, Vec<NodeId>, u32), Failed> {
		let options = if self.typescript { typescript(options) } else { options };
		roots(read(piece, src, offset, options, stop))
	}

	/// Parses under recovery and checks what the recovered tree promises: it never fails, its
	/// roots end within what was consumed, a parent contains its children and a placeholder
	/// under a root has no width.
	fn recovered(&self, src: &str, offset: u32, piece: Piece, options: Options, stop: &'static str) -> (Ast, Vec<NodeId>, u32) {
		let recovering = options.with(Options::ERROR_RECOVERY);
		let (ast, roots, end) = self
			.run(src, offset, piece, recovering, stop)
			.unwrap_or_else(|e| panic!("{src:?}: {e}"));
		let mut stack = roots.clone();
		let mut children = Vec::new();
		for &root in &roots {
			assert!(
				ast.node(root).end <= end,
				"{src:?}: root ends at {} after {end}",
				ast.node(root).end
			);
		}
		while let Some(id) = stack.pop() {
			let node = ast.node(id);
			assert!(
				node.start <= node.end && node.end as usize <= src.len(),
				"{src:?}: {:?} at {}..{}",
				node.kind,
				node.start,
				node.end
			);
			if let NodeKind::Identifier { name } = node.kind
				&& ast.str(name).is_empty()
				&& !roots.contains(&id)
			{
				assert_eq!(node.start, node.end, "{src:?}: a placeholder with width");
			}
			children.clear();
			ast.children(id, &mut children);
			for &child in &children {
				let c = ast.node(child);
				assert!(
					node.start <= c.start && c.end <= node.end,
					"{src:?}: {:?} at {}..{} outside {:?} at {}..{}",
					c.kind,
					c.start,
					c.end,
					node.kind,
					node.start,
					node.end
				);
			}
			stack.extend_from_slice(&children);
		}
		(ast, roots, end)
	}
}

#[test]
fn recovery() {
	let module = Options(0);
	let expr = |src: &str, stop: &'static str| {
		let (ast, roots, end) = JS.recovered(src, 1, Piece::Expression, module, stop);
		(dump(&ast, roots[0], &plain), end)
	};

	// a missing operand or name: a placeholder where the token was expected
	assert_eq!(
		expr("{x.}", "}"),
		(r#"MemberExpression { object: Identifier { name: "x" }, property: Identifier { name: "" }, computed: false, optional: false }"#.into(), 3)
	);
	// a stop word after `.` is a property name: the host's syntax cannot start there
	assert_eq!(
		expr("{obj. as item}", "as"),
		(r#"MemberExpression { object: Identifier { name: "obj" }, property: Identifier { name: "as" }, computed: false, optional: false }"#.into(), 8)
	);
	assert_eq!(
		expr("{a + }", "}"),
		(
			r#"BinaryExpression { operator: Add, left: Identifier { name: "a" }, right: Identifier { name: "" } }"#
				.into(),
			5,
		)
	);
	// a missing closer: the expression fails, a placeholder stands for it, the host's token kept
	assert_eq!(
		expr("{f(a, }", "}"),
		(r#"Identifier { name: "" }"#.into(), 6)
	);
	assert_eq!(
		expr("{[f(a, ]}", "}"),
		(r#"Identifier { name: "" }"#.into(), 8)
	);
	// nothing wrong: the strict tree
	assert_eq!(expr("{a + b}", "}"), (super::tests::expr("a + b"), 6));

	// the host's declaration tag: `let` is a declaration in strict code, its name a placeholder
	let (ast, roots, end) = JS.recovered("{let }", 1, Piece::Statement, module, "}");
	assert_eq!(
		dump(&ast, roots[0], &plain),
		r#"VariableDeclaration { declarations: [VariableDeclarator { id: Identifier { name: "" }, init: None }], kind: Let }"#
	);
	assert_eq!(end, 5);
	let (ast, roots, _) = JS.recovered("{const x}", 1, Piece::Statement, module, "}");
	assert_eq!(
		dump(&ast, roots[0], &plain),
		r#"VariableDeclaration { declarations: [VariableDeclarator { id: Identifier { name: "x" }, init: None }], kind: Const }"#
	);

	// unterminated tokens run to the end of their line or of the source
	let (ast, _, _) = JS.recovered("x = 'abc\ny = 1", 0, Piece::Module, module, "");
	assert_eq!(
		script_body(&ast),
		[
			r#"ExpressionStatement { expression: AssignmentExpression { operator: Assign, left: Identifier { name: "x" }, right: StringLiteral { value: "abc" } }, directive: None }"#,
			r#"ExpressionStatement { expression: AssignmentExpression { operator: Assign, left: Identifier { name: "y" }, right: NumberLiteral { value: 1.0 } }, directive: None }"#
		]
	);
	let (ast, _, _) = JS.recovered("f(`abc${x} ", 0, Piece::Module, module, "");
	assert!(script_body(&ast).is_empty());
	let (ast, _, _) = JS.recovered("/* c", 0, Piece::Module, module, "");
	assert_eq!(ast.comments.len(), 1);
	// a character no token starts, inside an arrow's parameters: the arrow is read around it
	let (ast, _, _) = JS.recovered("f((a, b = #) => a);", 0, Piece::Module, module, "");
	assert!(script_body(&ast)[0].contains("ArrowFunctionExpression"));

	// a statement missing its semicolon is kept; a statement that fails is skipped
	// to `;`, the closing brace or a keyword on a new line
	let (ast, _, _) = JS.recovered(
		"let x = ;\nfoo bar baz;\nlet y = (\nz = 1",
		0,
		Piece::Module,
		module,
		"",
	);
	assert_eq!(script_body(&ast).len(), 4);
	let (ast, _, _) = JS.recovered("f(;\nx = 1;\nlet y = )\nreturn", 0, Piece::Module, module, "");
	let body = script_body(&ast);
	assert_eq!(body.len(), 2);
	assert!(body[1].starts_with("VariableDeclaration"));
	// an unclosed body fails with the statement around it, which is skipped
	let (ast, _, _) = JS.recovered("class A { m() { if (x) { y", 0, Piece::Module, module, "");
	// a token no element starts, at the end: the body must not spin on it
	JS.recovered("class A {\n/", 0, Piece::Module, module, "");
	for src in ["namespace N {\n/", "interface I {\n/", "enum E {\n/"] {
		TS.recovered(src, 0, Piece::Module, module, "");
	}
	assert!(script_body(&ast).is_empty());
	// a closer nothing opened is skipped
	let (ast, _, _) = JS.recovered("x; ) y", 0, Piece::Module, module, "");
	assert_eq!(script_body(&ast).len(), 2);

	// reads: what follows the root is the host's, as in strict mode; a parameter list that fails is empty
	let (ast, roots, end) = JS.recovered("{a b}", 1, Piece::Expression, module, "}");
	assert_eq!(
		(dump(&ast, roots[0], &plain).as_str(), end),
		(r#"Identifier { name: "a" }"#, 2)
	);
	let (_, roots, end) = JS.recovered("(a, , b)", 0, Piece::Params, module, "}");
	assert_eq!((roots.len(), end), (3, 8));
	let (ast, roots, end) = JS.recovered("{#each xs as [a, }", 13, Piece::Pattern, module, "}");
	assert_eq!(dump(&ast, roots[0], &plain), r#"Identifier { name: "" }"#);
	assert_eq!(end, 17);

	// a placeholder is neither a binding nor a reference
	let (mut ast, roots, _) = JS.recovered("let = f(a, b)", 0, Piece::Module, module, "");
	crate::scopes::analyze(&mut ast, roots[0]);
	let scopes = ast.scopes.as_ref().unwrap();
	assert_eq!(scopes.bindings.len(), 0);
	assert_eq!(
		scopes
			.references
			.iter()
			.map(|r| ast.node(r.node).start)
			.collect::<Vec<_>>(),
		[6, 8, 11]
	);

	// a regular expression whose flags do not read is passed over as far as it was read
	{
		let (_, _, end) = JS.recovered("/a/g\\u{1}", 0, Piece::Expression, module, "");
		assert_eq!(end, 9);
	}

	// TypeScript: a speculation fails as in strict mode, so `g<A, B` is a sequence; a missing type
	// is a placeholder
	{
		let (_, _, end) = TS.recovered("{g<A, B }", 1, Piece::Expression, module, "}");
		assert_eq!(end, 7);
		let (ast, _, _) = TS.recovered("let x: = 1", 0, Piece::Module, module, "");
		assert_eq!(ast.node(ast.last()).end, 10);
	}
}

fn script_body(ast: &Ast) -> Vec<String> {
	let NodeKind::Program { body, .. } = ast.node(ast.last()).kind else {
		panic!()
	};
	ast.list(body).iter().map(|s| dump(ast, s.unwrap(), &plain)).collect()
}

/// Every prefix of every JavaScript and TypeScript file under `CORPUS_DIR`, as a program and as
/// an expression, parses under recovery with the invariants `Api::recovered` checks.
#[test]
#[ignore]
fn recovery_prefixes() {
	let Ok(root) = std::env::var("CORPUS_DIR") else {
		return;
	};
	let mut files = Vec::new();
	let mut dirs = vec![std::path::PathBuf::from(root)];
	while let Some(dir) = dirs.pop() {
		for entry in std::fs::read_dir(dir).unwrap().flatten() {
			let path = entry.path();
			let name = path.file_name().unwrap().to_string_lossy();
			if name == "node_modules" || name.starts_with('.') {
				continue;
			}
			if path.is_dir() {
				dirs.push(path);
			} else if name.ends_with(".js") || name.ends_with(".ts") {
				files.push(path);
			}
		}
	}
	files.sort();
	let module = Options(0);
	let mut prefixes = 0;
	let log = std::env::var("PREFIX_LOG").ok();
	for path in &files {
		let Ok(src) = std::fs::read_to_string(path) else {
			continue;
		};
		if let Some(log) = &log {
			std::fs::write(log, format!("{}\n", path.display())).unwrap();
		}
		let ts = path.to_string_lossy().ends_with(".ts");
		let step = (src.len() / 1000).max(1);
		let mut cut = 0;
		while cut <= src.len() {
			if src.is_char_boundary(cut) {
				let prefix = &src[..cut];
				let outcome = std::panic::catch_unwind(|| {
					for piece in [Piece::Module, Piece::Expression] {
						if ts {
							TS.recovered(prefix, 0, piece, module, "");
							continue;
						}
						JS.recovered(prefix, 0, piece, module, "");
					}
				});
				if outcome.is_err() {
					panic!("{}: prefix of {cut}", path.display());
				}
				prefixes += 1;
			}
			cut += step;
		}
	}
	eprintln!("{} files, {prefixes} prefixes", files.len());
}

#[test]
fn a_component_may_export_what_its_markup_declares() {
	assert!(program("export { nope };", Options(0)).is_err());
	let (_, root) = crate::parse("<script>export { nope };</script>", Options(Options::SVELTE), None);
	assert!(root.is_ok());
}

// TEASEL_BENCH=file cargo test --release phases -- --ignored --nocapture
#[test]
#[ignore]
fn phases() {
	use crate::Options;
	use crate::estree::Writer;
	use crate::parser::{Kind, Lexer};
	use crate::positions::Positions;
	let Ok(path) = std::env::var("TEASEL_BENCH") else {
		return;
	};
	let source = std::fs::read_to_string(path).unwrap();
	let options = crate::Options(0);
	for _ in 0..300 {
		let _ = whole(&source, options);
	}
	let best = |name: &str, f: &mut dyn FnMut()| {
		let mut m = f64::MAX;
		let mut allocations = 0;
		for _ in 0..300 {
			let before = ALLOCATIONS.load(std::sync::atomic::Ordering::Relaxed);
			let t = std::time::Instant::now();
			f();
			m = m.min(t.elapsed().as_secs_f64() * 1e6);
			allocations = ALLOCATIONS.load(std::sync::atomic::Ordering::Relaxed) - before;
		}
		eprintln!("{m:9.2} µs  {allocations:4} allocs  {name}");
	};
	let mut tokens = 0;
	let mut reached = 0;
	best("lex every token", &mut || {
		let mut lexer = Lexer::new(&source, true);
		lexer.start(0);
		tokens = 0;
		loop {
			let token = lexer.next(false);
			tokens += 1;
			if token.kind == Kind::Eof {
				break;
			}
		}
		reached = lexer.pos();
	});
	eprintln!("          {tokens} tokens, lexer reached {reached} of {}", source.len());
	best("parse", &mut || {
		let _ = whole(&source, options);
	});
	let mean = |name: &str, f: &mut dyn FnMut()| {
		let t = std::time::Instant::now();
		for _ in 0..300 {
			f();
		}
		eprintln!(
			"{:7.3} ms  {name} (mean of 300)",
			t.elapsed().as_secs_f64() * 1e3 / 300.0
		);
	};
	mean("parse", &mut || {
		let _ = whole(&source, options);
	});
	best("parse + attach comments", &mut || {
		let (mut ast, root) = whole(&source, options);
		crate::comments::attach(&mut ast, &source, root);
	});
	best("parse + scopes", &mut || {
		let (mut ast, root) = whole(&source, options);
		crate::scopes::analyze(&mut ast, root);
	});
	{
		let (mut ast, root) = whole(&source, options);
		crate::comments::attach(&mut ast, &source, root);
		crate::scopes::analyze(&mut ast, root);
		let s = ast.scopes.as_ref().unwrap();
		eprintln!(
			"scopes {} bindings {} references {} of_node {} of_identifier {}",
			s.scopes.len(),
			s.bindings.len(),
			s.references.len(),
			s.of_node.iter().count(),
			s.of_identifier.iter().count()
		);
	}
	let positions = Positions::new(&source);
	best("Positions::new", &mut || {
		let _ = Positions::new(&source);
	});
	let (mut ast, root) = whole(&source, options);
	crate::comments::attach(&mut ast, &source, root);
	best("whole parse: positions, parse, comments, scopes, encode, finish", &mut || {
		crate::engine::parse(&source, Options(0));
	});
	let document = format!(
		"<script>let items = [1,2,3];</script>\n{}",
		"{#each items as item}<p class=\"row\" onclick={() => f(item)}>{item + 1}</p>{/each}\n".repeat(200)
	);
	best("svelte: 200 each blocks", &mut || {
		crate::engine::parse(&document, Options(Options::SVELTE));
	});
	best("Json write", &mut || {
		let _ = Writer::new(&ast, &source, &positions, options)
			.answer(Ok(root));
	});
	eprintln!(
		"nodes {} lists {} strings {} comments {}",
		ast.nodes.len(),
		ast.lists.len(),
		ast.strings.len(),
		ast.comments.len()
	);
	eprintln!(
		"node {} bytes, token {} bytes",
		std::mem::size_of::<crate::ast::Node>(),
		std::mem::size_of::<crate::parser::Token>()
	);
}

// TEASEL_BENCH=file RUSTFLAGS="-C force-frame-pointers=yes" cargo test --profile profiling profile -- --ignored --nocapture
#[cfg(all(target_os = "linux", target_arch = "x86_64"))]
#[test]
#[ignore]
fn profile() {
	use std::collections::{HashMap, HashSet};
	let Ok(path) = std::env::var("TEASEL_BENCH") else {
		return;
	};
	let source = std::fs::read_to_string(path).unwrap();
	let options = crate::Options(0);
	let mut sink = 0usize;
	let (stacks, cut) = sample(|| {
		let (ast, _) = whole(&source, options);
		sink = sink.wrapping_add(ast.nodes.len());
	});
	if stacks.is_empty() {
		return eprintln!("no frame pointers: RUSTFLAGS=\"-C force-frame-pointers=yes\"");
	}

	let exe = std::env::current_exe().unwrap();
	let maps = std::fs::read_to_string("/proc/self/maps").unwrap();
	let mapped: Vec<(std::ops::Range<usize>, &str)> = maps
		.lines()
		.map(|line| {
			let mut fields = line.split_whitespace();
			let (start, end) = fields.next().unwrap().split_once('-').unwrap();
			let address = |hex| usize::from_str_radix(hex, 16).unwrap();
			(address(start)..address(end), fields.nth(4).unwrap_or(""))
		})
		.collect();
	let own = |(_, file): &&(std::ops::Range<usize>, &str)| *file == exe.to_str().unwrap();
	let own = mapped.iter().find(own).unwrap().0.start..mapped.iter().rfind(own).unwrap().0.end;
	let inside: HashSet<usize> = stacks
		.iter()
		.flatten()
		.copied()
		.filter(|address| own.contains(address))
		.collect();
	let named = std::process::Command::new("addr2line")
		.args(["-a", "-f", "-i", "-C", "-e"])
		.arg(&exe)
		.args(inside.iter().map(|address| format!("{:#x}", address - own.start)))
		.output()
		.unwrap();
	// per address, the functions inlined there with the line each stands on, innermost first; the last is the compiled one
	let mut chains: HashMap<usize, Vec<(String, String)>> = HashMap::new();
	let (mut address, mut function) = (0, None::<&str>);
	let named = String::from_utf8_lossy(&named.stdout);
	for line in named.lines() {
		if let Some(hex) = line.strip_prefix("0x") {
			address = usize::from_str_radix(hex, 16).unwrap() + own.start;
		} else if let Some(function) = function.take() {
			let line = line.split(" (discriminator").next().unwrap();
			chains
				.entry(address)
				.or_default()
				.push((function.to_string(), line.to_string()));
		} else {
			function = Some(line);
		}
	}
	if chains.values().flatten().all(|(function, _)| function == "??") {
		return eprintln!("no symbols: --profile profiling");
	}

	let compiled = |address: usize| match chains.get(&address) {
		Some(chain) => chain.last().unwrap().0.clone(),
		None => {
			let file = mapped
				.iter()
				.find(|(range, _)| range.contains(&address))
				.map_or("", |(_, file)| file);
			format!("[{}]", file.rsplit('/').next().unwrap())
		}
	};
	let mut functions: HashMap<String, (usize, usize)> = HashMap::new();
	let mut lines: HashMap<String, usize> = HashMap::new();
	for stack in &stacks {
		let function = compiled(stack[0]);
		let line = chains.get(&stack[0]).and_then(|chain| {
			chain.iter().find_map(|(function, line)| {
				let line = line.strip_prefix(concat!(env!("CARGO_MANIFEST_DIR"), "/src/"))?;
				(!line.ends_with(":?")).then(|| format!("{line}  {function}"))
			})
		});
		*lines.entry(line.unwrap_or_else(|| function.clone())).or_default() += 1;
		functions.entry(function.clone()).or_default().0 += 1;
		let mut seen = HashSet::from([function]);
		for address in &stack[1..] {
			if own.contains(address) {
				seen.insert(compiled(*address));
			}
		}
		for function in seen {
			functions.entry(function).or_default().1 += 1;
		}
	}
	eprintln!(
		"samples {}, {cut} of them without their callers, sink {sink}, token {} bytes, result {} bytes",
		stacks.len(),
		std::mem::size_of::<crate::parser::Token>(),
		std::mem::size_of::<std::result::Result<crate::parser::Token, Box<crate::error::SyntaxError>>>()
	);
	let share = |count: usize| count as f64 * 100.0 / stacks.len() as f64;
	let short = |name: &str| {
		name.replace("teasel::", "")
			.replace("core::", "")
			.replace("alloc::", "")
	};
	let mut rows: Vec<_> = functions.into_iter().collect();
	rows.sort_by_key(|row| std::cmp::Reverse(row.1.0));
	eprintln!("{:>6} {:>6}  function", "self%", "incl%");
	for (name, (own, incl)) in rows.iter().take(40) {
		eprintln!("{:6.1} {:6.1}  {}", share(*own), share(*incl), short(name));
	}
	let mut rows: Vec<_> = lines.into_iter().collect();
	rows.sort_by_key(|row| std::cmp::Reverse(row.1));
	eprintln!("{:>6}  line", "self%");
	for (name, own) in rows.iter().take(40) {
		eprintln!("{:6.1}  {}", share(*own), short(name));
	}
}

/// Samples the stack while `work` runs over and over: per sample the address that was running, then one
/// inside each caller, innermost first. Beside them, how many samples the walk could not follow up to here.
/// Nothing in a build without frame pointers.
#[cfg(all(target_os = "linux", target_arch = "x86_64"))]
fn sample(mut work: impl FnMut()) -> (Vec<Vec<usize>>, usize) {
	use std::sync::atomic::{AtomicPtr, AtomicUsize, Ordering::Relaxed};
	const SAMPLES: usize = 20_000;
	const DEPTH: usize = 512;
	static LOG: AtomicPtr<usize> = AtomicPtr::new(std::ptr::null_mut());
	static USED: AtomicUsize = AtomicUsize::new(0);
	static TAKEN: AtomicUsize = AtomicUsize::new(0);
	static TOP: AtomicUsize = AtomicUsize::new(0);
	static CUT: AtomicUsize = AtomicUsize::new(0);

	#[repr(C)]
	struct Action {
		handler: usize,
		mask: [u64; 16],
		flags: i32,
		restorer: usize,
	}
	#[repr(C)]
	struct Event {
		value: usize,
		signal: i32,
		notify: i32,
		thread: i32,
		rest: [i32; 11],
	}
	unsafe extern "C" {
		fn sigaction(signal: i32, action: *const Action, old: *mut Action) -> i32;
		fn timer_create(clock: i32, event: *mut Event, timer: *mut usize) -> i32;
		fn timer_settime(timer: usize, flags: i32, new: *const i64, old: *mut i64) -> i32;
		fn timer_delete(timer: usize) -> i32;
		fn gettid() -> i32;
	}
	// a parse that panics frees the log, and a tick after that would write into it
	struct Stop(usize);
	impl Drop for Stop {
		fn drop(&mut self) {
			unsafe { timer_delete(self.0) };
		}
	}

	extern "C" fn tick(_: i32, _: usize, context: *const usize) {
		let taken = TAKEN.load(Relaxed);
		if taken == SAMPLES {
			return;
		}
		// glibc's ucontext_t: the registers start at byte 40, and REG_RBP is 10, REG_RSP 15, REG_RIP 16
		let (mut frame, mut low, running) = unsafe { (*context.add(15), *context.add(20), *context.add(21)) };
		let (top, used) = (TOP.load(Relaxed), USED.load(Relaxed));
		let mut depth = 1;
		unsafe {
			let row = LOG.load(Relaxed).add(used);
			*row.add(1) = running;
			// on `push rbp`, on the `mov rbp, rsp` after it and on `ret`, RBP is the caller's frame: the walk
			// would start at the caller's caller, and the caller is only on the stack
			let code = running as *const u8;
			let caller = match *code {
				0xc3 => low,
				0x55 if *(code.add(1) as *const [u8; 3]) == [0x48, 0x89, 0xe5] => low,
				0x48 if *code.sub(1) == 0x55 && *(code.add(1) as *const [u8; 2]) == [0x89, 0xe5] => low + 8,
				_ => 0,
			};
			if caller != 0 {
				depth += 1;
				*row.add(depth) = (*(caller as *const usize)).wrapping_sub(1);
			}
			while depth < DEPTH && frame >= low && frame <= top - 16 && frame % 8 == 0 {
				depth += 1;
				*row.add(depth) = (*((frame + 8) as *const usize)).wrapping_sub(1);
				low = frame + 16;
				frame = *(frame as *const usize);
			}
			*row = depth;
		}
		if frame != top {
			CUT.store(CUT.load(Relaxed) + 1, Relaxed);
		}
		USED.store(used + depth + 1, Relaxed);
		TAKEN.store(taken + 1, Relaxed);
	}

	#[inline(never)]
	fn callee() -> usize {
		let frame: usize;
		unsafe { std::arch::asm!("mov {}, rbp", out(reg) frame) };
		frame
	}
	let frame: usize;
	unsafe { std::arch::asm!("mov {}, rbp", out(reg) frame) };
	// without frame pointers a callee leaves RBP as it found it
	if callee() >= frame {
		return (Vec::new(), 0);
	}
	let mut log = vec![0usize; SAMPLES * (DEPTH + 1)];
	LOG.store(log.as_mut_ptr(), Relaxed);
	TOP.store(frame, Relaxed);
	// SIGPROF with SA_SIGINFO | SA_RESTART, sent to this thread (SIGEV_THREAD_ID)
	let action = Action {
		handler: tick as *const () as usize,
		mask: [0; 16],
		flags: 0x1000_0004,
		restorer: 0,
	};
	let mut event = Event {
		value: 0,
		signal: 27,
		notify: 4,
		thread: unsafe { gettid() },
		rest: [0; 11],
	};
	let mut timer = 0;
	// CLOCK_MONOTONIC: a timer on a CPU-time clock, as ITIMER_PROF is, fires only on the kernel's tick, 250 a second here
	// an itimerspec, the interval then the first expiry, each in seconds and nanoseconds: 4,000 a second
	let every = [0i64, 250_000, 0, 250_000];
	unsafe {
		assert_eq!(sigaction(27, &action, std::ptr::null_mut()), 0);
		assert_eq!(timer_create(1, &mut event, &mut timer), 0);
	}
	let stop = Stop(timer);
	assert_eq!(
		unsafe { timer_settime(timer, 0, every.as_ptr(), std::ptr::null_mut()) },
		0
	);
	while TAKEN.load(Relaxed) < SAMPLES {
		work();
	}
	drop(stop);
	let mut stacks = Vec::with_capacity(SAMPLES);
	let mut at = 0;
	for _ in 0..SAMPLES {
		let depth = log[at];
		assert!(depth < DEPTH, "a stack deeper than {DEPTH} frames was cut off");
		stacks.push(log[at + 1..at + 1 + depth].to_vec());
		at += depth + 1;
	}
	(stacks, CUT.load(Relaxed))
}

/// One piece at a byte offset as JSON, no comments attached and no scopes.
fn written(source: &str, piece: Piece, offset: u32, options: Options) -> String {
	let positions = crate::positions::Positions::new(source);
	let (ast, parsed) = read(piece, source, offset, options, if piece == Piece::Statement { "}" } else { "" });
	crate::estree::Writer::new(&ast, source, &positions, options).answer(parsed.map(|(roots, _)| roots[0]))
}

/// The `node` of an answer, `{"node":{...},...}`; none for a failed parse.
fn node_of(answer: &str) -> Option<&str> {
	answer.strip_prefix("{\"node\":{")?;
	// the brace that closes it, strings passed over
	let bytes = answer.as_bytes();
	let (mut depth, mut i, mut quoted) = (0, 8, false);
	loop {
		match bytes[i] {
			b'\\' if quoted => i += 1,
			b'"' => quoted = !quoted,
			b'{' if !quoted => depth += 1,
			b'}' if !quoted => {
				depth -= 1;
				if depth == 0 {
					return Some(&answer[8..=i]);
				}
			}
			_ => {}
		}
		i += 1;
	}
}

/// The byte offset of a UTF-16 offset, which is how the answers count.
fn byte_at(source: &str, utf16: u32) -> u32 {
	let mut units = 0u32;
	for (i, c) in source.char_indices() {
		if units >= utf16 {
			return i as u32;
		}
		units += c.len_utf16() as u32;
	}
	source.len() as u32
}

// over every file of test262-parser-tests that parses
#[test]
fn a_read_gives_what_the_program_gave() {
	let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/test262-parser-tests");
	if !root.exists() {
		eprintln!("skipped: no tests/test262-parser-tests");
		return;
	}
	let mut differ = Vec::new();
	for dir in ["pass", "pass-explicit"] {
		let mut names: Vec<String> = std::fs::read_dir(root.join(dir))
			.unwrap()
			.map(|entry| entry.unwrap().file_name().into_string().unwrap())
			.collect();
		names.sort();
		for name in names {
			let source = String::from_utf8_lossy(&std::fs::read(root.join(dir).join(&name)).unwrap()).into_owned();
			let options = Options(0);
			let program = written(&source, Piece::Module, 0, options);
			if program.starts_with("{\"node\":null") {
				continue;
			}
			let mut at = 0u32;
			while (at as usize) < source.len() {
				let answer = written(&source, Piece::Statement, at, options);
				let Some(node) = node_of(&answer) else { break };
				// the next statement is read from where this one ends
				let from = node.find(",\"end\":").unwrap() + 7;
				let digits = node[from..].find(|c: char| !c.is_ascii_digit()).unwrap();
				let end: u32 = node[from..from + digits].parse().unwrap();
				// a directive is what a statement is in the prologue: the read cannot know that
				let prologue = &node[..node.len() - 1];
				if !program.contains(node) && !program.contains(&format!("{prologue},\"directive\":")) {
					differ.push(format!("{dir}/{name} at {at}: {}", node.chars().take(120).collect::<String>()));
				}
				let next = byte_at(&source, end);
				if next <= at {
					break;
				}
				at = next;
			}
		}
	}
	assert!(
		differ.is_empty(),
		"{} statements read differently:\n{}",
		differ.len(),
		differ.join("\n")
	);
}

#[test]
fn a_component_marks_a_markup_expression_written_in_parentheses() {
	let marks = |language, src: &str| {
		let json = crate::estree::parse(src, Options(language));
		assert!(!json.starts_with("{\"node\":null"), "{json}");
		json.matches("\"parenthesized\":true").count()
	};
	assert_eq!(marks(Options::SVELTE, "{(a, b)}"), 1);
	assert_eq!(marks(Options::SVELTE, "{((a))}"), 1);
	assert_eq!(marks(Options::SVELTE, "{(a) => a}{a + b}{(a) + b}{f((a))}{[(a)]}"), 0);
	assert_eq!(marks(Options::SVELTE, "<a b={(c, d)} bind:e={(f)}>{#if (g)}{/if}</a>"), 3);
	assert_eq!(marks(Options::SVELTE, "<script>(a).b; (x, y); c; ((d));</script>"), 0);
	assert_eq!(marks(Options::SVELTE, "{#if a}{@const x = (a)}{const y = (b)}{let z = (c)}{@debug (d)}{/if}"), 0);
	assert_eq!(marks(Options::SVELTE, "{#each (a) as { b = (c) } ((d))}{/each}{#snippet s(e = (f))}{/snippet}"), 2);
	assert_eq!(marks(Options::SVELTE, "<script lang=\"ts\"></script>{<T>(a)}{(<T>(a) => a)}"), 1);
	assert_eq!(marks(0, "(a).b; (x, y); c; ((d));"), 0);
	let ts = |markup: &str| format!("<script lang=\"ts\"></script>{markup}");
	let wrapped = "{(a) as T}{(b)!}{<T>(c)}{(d)<T>}{(e as T)}{((f, g) as T)}{(<T>h) as U}";
	assert_eq!(marks(Options::SVELTE | Options::ERASE, &ts(wrapped)), 7);
	assert_eq!(marks(Options::SVELTE, &ts(wrapped)), 2);
	let bare = "{a as T}{b!}{<T>c}{d<T>}{<T>(e).f}{(g).h as T}{f((i) as T)}";
	assert_eq!(marks(Options::SVELTE | Options::ERASE, &ts(bare)), 0);
}

#[test]
#[ignore]
fn alloc_probe() {
	let options = crate::Options(0);
	let count = |src: &str| {
		let _ = whole(src, options);
		let before = ALLOCATIONS.load(std::sync::atomic::Ordering::Relaxed);
		let _ = whole(src, options);
		ALLOCATIONS.load(std::sync::atomic::Ordering::Relaxed) - before
	};
	let base = count("");
	for (name, unit) in [
		("statement", "x;\n"),
		("function 0 params", "function f§() {}\n"),
		("function 2 params", "function f§(a, b) { return a + b; }\n"),
		("arrow", "x = (a, b) => a;\n"),
		("call 2 args", "f(a, b);\n"),
		("array", "x = [a, b];\n"),
		("object", "x = { a, b };\n"),
		("sequence", "x = (a, b);\n"),
		("regex", "x = /ab+c/g;\n"),
		("string", "x = 'abc';\n"),
		("template", "x = `a${b}c`;\n"),
		("var decl", "var a = 1, b = 2;\n"),
		("if block", "if (a) { b; } else { c; }\n"),
		("for", "for (let i = 0; i < n; i++) { f(i); }\n"),
		("class", "class A§ { m() {} }\n"),
		("comment", "// hi\nx;\n"),
		("block comment", "/* hi */ x;\n"),
		("new ident", "abcdefghij;\n"),
		("label+loop", "a: while (x) { break a; }\n"),
		("try", "try { a; } catch (e) { b; }\n"),
	] {
		let n = 100;
		let src: String = (0..n).map(|i| unit.replace('§', &i.to_string())).collect();
		let allocs = count(&src);
		eprintln!(
			"{:>7.2} allocs per unit  {name}",
			(allocs as f64 - base as f64) / n as f64
		);
	}
}

#[test]
#[ignore]
fn markup_alloc_probe() {
	let count = |src: &str| {
		let parse = || crate::engine::parse(src, crate::Options(crate::Options::SVELTE));
		parse();
		let before = ALLOCATIONS.load(std::sync::atomic::Ordering::Relaxed);
		parse();
		ALLOCATIONS.load(std::sync::atomic::Ordering::Relaxed) - before
	};
	let base = count("");
	for (name, unit) in [
		("text", "hello\n"),
		("element", "<p></p>\n"),
		("element attr", "<p class=\"row\"></p>\n"),
		("element attr unquoted", "<p class=row></p>\n"),
		("element attr bare", "<p hidden></p>\n"),
		("element attr expr", "<p class={x}></p>\n"),
		("element 2 attrs", "<p class=\"row\" id=\"x\"></p>\n"),
		("expression tag", "{item}\n"),
		("two expression tags", "{item}{item}\n"),
		("literal tag", "{1}\n"),
		("sum tag", "{a + b}\n"),
		("event attr", "<p onclick={f}></p>\n"),
		("each", "{#each items as item}{/each}\n"),
		("each keyed", "{#each items as item (item.id)}{/each}\n"),
		("if", "{#if a}{/if}\n"),
		("if else", "{#if a}{:else}{/if}\n"),
		("component", "<Foo bar={x} />\n"),
		("directive", "<p use:act={x}></p>\n"),
		("html comment", "<!-- c -->\n"),
		("snippet", "{#snippet s(a)}{/snippet}\n"),
	] {
		let n = 100;
		let src = unit.repeat(n);
		let allocs = count(&src);
		eprintln!(
			"{:>7.2} allocs per unit  {name}",
			(allocs as f64 - base as f64) / n as f64
		);
	}
}

#[test]
fn layout_sizes() {
	use std::mem::size_of;
	eprintln!(
		"Node {} NodeKind {} Option<NodeId> {} Token {} TokenKind {}",
		size_of::<crate::ast::Node>(),
		size_of::<crate::ast::NodeKind>(),
		size_of::<Option<NodeId>>(),
		size_of::<crate::parser::Token>(),
		size_of::<crate::parser::Kind>()
	);
	eprintln!(
		"Scope {} Binding {} Reference {} Comment {} Attached {} TokSnap {}",
		size_of::<crate::scopes::Scope>(),
		size_of::<crate::scopes::Binding>(),
		size_of::<crate::scopes::Reference>(),
		size_of::<crate::ast::Comment>(),
		size_of::<crate::ast::Attached>(),
		size_of::<super::ts::TokSnap>()
	);
}


