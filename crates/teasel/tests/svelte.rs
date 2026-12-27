//! Svelte's tests. A component for each construct under `tests/hosts/svelte`, its answer pinned
//! beside it as `NAME.json`: the tree with comments and scopes, the error when it has one; a name
//! says what else is on: `erase`, or `recover` for `errorRecovery`. Svelte's own tests, every
//! `.svelte` file under `packages/svelte/tests` of the repository cloned next to this file as in
//! ci.yml, the whole answer of each under three option sets, its error included, pinned as a hash in
//! `svelte.hashes`; without the clone that test is skipped. Then the rules a component is read by,
//! one construct at a time. `UPDATE=1` rewrites the pins once a change is meant.

mod common;

use std::fs;
use std::path::{Path, PathBuf};
use teasel::Code;
use teasel::Options;

/// A component as JSON.
fn svelte(source: &str, flags: u32) -> String {
	teasel::estree::parse(source, Options(flags | Options::SVELTE))
}

// ── the pins

#[test]
fn components() {
	let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/hosts/svelte");
	let mut wrong = Vec::new();
	for file in common::inputs(&dir) {
		let stem = file.file_stem().unwrap().to_str().unwrap();
		let source = fs::read_to_string(&file).unwrap();
		let mut flags = 0;
		for (word, bit) in [("erase", Options::ERASE), ("recover", Options::ERROR_RECOVERY)] {
			if stem.contains(word) {
				flags |= bit;
			}
		}
		let answer = common::pretty(&svelte(&source, flags));
		if !common::pinned(&file.with_extension("json"), &answer) {
			wrong.push(format!("svelte/{stem}"));
		}
	}
	assert!(
		wrong.is_empty(),
		"answers changed for:\n{}\nrun with UPDATE=1 once the change is meant",
		wrong.join("\n")
	);
}

/// Every prefix of every component, strict and recovering: unfinished input is an answer or an
/// error, never a panic.
#[test]
fn every_prefix_answers() {
	let root = Path::new(env!("CARGO_MANIFEST_DIR"));
	for file in common::inputs(&root.join("tests/hosts/svelte")) {
		let source = fs::read_to_string(&file).unwrap();
		for (end, _) in source.char_indices().chain([(source.len(), ' ')]) {
			for recover in [false, true] {
				let recovery = if recover { Options::ERROR_RECOVERY } else { 0 };
				svelte(&source[..end], recovery);
			}
		}
	}
}

/// The files under `dir`, by their path from it, sorted.
fn files(root: &Path, dir: &Path, out: &mut Vec<(String, PathBuf)>) {
	let mut entries: Vec<_> = fs::read_dir(dir).unwrap().map(|e| e.unwrap().path()).collect();
	entries.sort();
	for path in entries {
		if path.is_dir() {
			files(root, &path, out);
		} else if path.extension().is_some_and(|e| e == "svelte") {
			let name = path.strip_prefix(root).unwrap().to_str().unwrap().replace('\\', "/");
			out.push((name, path));
		}
	}
}

/// FNV-1a over the answers' bytes: no dependency, and a change anywhere in a tree shows.
fn hash(texts: &[String]) -> u64 {
	texts
		.iter()
		.flat_map(|text| text.bytes().chain([0]))
		.fold(0xcbf29ce484222325u64, |h, b| {
			(h ^ u64::from(b)).wrapping_mul(0x100000001b3)
		})
}

#[test]
fn svelte_tests() {
	let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/svelte/packages/svelte/tests");
	if !root.exists() {
		eprintln!("skipped: no tests/svelte");
		return;
	}
	let sets = [0, Options::ERROR_RECOVERY, Options::ERASE];
	let mut list = Vec::new();
	files(&root, &root, &mut list);
	let mut lines = Vec::new();
	for (name, path) in list {
		let source = String::from_utf8_lossy(&fs::read(&path).unwrap()).into_owned();
		let answers: Vec<String> = sets.iter().map(|&bits| svelte(&source, bits)).collect();
		lines.push(format!("{name} {:016x}", hash(&answers)));
	}
	let pins = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/svelte.hashes");
	let now = lines.join("\n") + "\n";
	if !common::pinned(&pins, &now) {
		let pinned = fs::read_to_string(&pins).unwrap_or_default();
		let changed: Vec<&str> = now
			.lines()
			.zip(pinned.lines().chain(std::iter::repeat("")))
			.filter(|(a, b)| a != b)
			.map(|(a, _)| a.split(' ').next().unwrap())
			.collect();
		panic!(
			"answers changed for:\n{}\nrun with UPDATE=1 once the change is meant",
			changed.join("\n")
		);
	}
}

// ── the command line

#[test]
fn batch_headers() {
	use std::io::Write;
	use std::process::{Command, Stdio};
	let batch = |input: &str| {
		let mut child = Command::new(env!("CARGO_BIN_EXE_teasel"))
			.arg("--batch")
			.stdin(Stdio::piped())
			.stdout(Stdio::piped())
			.stderr(Stdio::piped())
			.spawn()
			.unwrap();
		child.stdin.take().unwrap().write_all(input.as_bytes()).unwrap();
		let output = child.wait_with_output().unwrap();
		let text = |bytes: Vec<u8>| String::from_utf8(bytes).unwrap();
		(
			output.status.success(),
			text(output.stdout).lines().count(),
			text(output.stderr),
		)
	};
	let (ok, answers, _) = batch("0 2\na;256 5\na { }512 7\n<a></a>");
	assert!(ok && answers == 3);
	for (input, error) in [
		("0 2\na;0 2 5\na;", "malformed header"),
		("0 2\na;768 2\na;", "768 is no option word"),
	] {
		let (ok, answers, stderr) = batch(input);
		assert!(!ok && answers == 1 && stderr.contains(error), "{input}: {stderr}");
	}
}

// ── what a component is read by

/// The unfinished and odd inputs the audit found panicking.
#[test]
fn unfinished_input() {
	let parse = |source: &str, recover: bool| {
		let recovery = if recover { Options::ERROR_RECOVERY } else { 0 };
		svelte(source, recovery)
	};
	assert!(parse("<a x=\"", true).contains("\"type\":\"Root\""));
	let comment = parse("<a /*xx", true);
	assert!(comment.contains("\"value\":\"xx\""), "{comment}");
	assert!(parse("<script>\"</script>", true).contains("\"type\":\"Root\""));
	for source in ["<script / ></script>", "<script / é></script>"] {
		assert!(parse(source, true).contains("\"type\":\"Root\""));
	}
	// JavaScript that fails on its first token
	let first = parse("<a on:x={)}/>", false);
	assert!(first.contains("\"node\":null"), "{first}");
	assert!(
		first.contains(&format!(r#""code":"js_parse_error","values":{{"message":"{}"}}"#, Code::UnexpectedToken.sentence().unwrap())),
		"{first}"
	);
	let elements = format!("{}x{}", "<a>".repeat(40_000), "</a>".repeat(40_000));
	let blocks = format!("{}{}", "{#if a}".repeat(40_000), "{/if}".repeat(40_000));
	for (deep, at) in [(elements, 64 * 3), (blocks, 64 * 7)] {
		for recover in [false, true] {
			let answer = parse(&deep, recover);
			let error = format!(
				r#""code":"{}","values":{{"limit":"64"}},"pos":{at},"end":{at}}}"#,
				Code::TemplateTooDeep.name()
			);
			assert!(answer.contains(&error), "{answer}");
		}
	}
}

/// An element or a block is counted once its opening is read, and one that holds nothing never is.
#[test]
fn a_template_nests_as_deep_as_svelte_takes() {
	let too_deep = |source: &str| svelte(source, 0).contains(&Code::TemplateTooDeep.name());
	let inside = |inner: &str| format!("{}{inner}{}", "<div>".repeat(64), "</div>".repeat(64));
	for fits in ["x", "<br>", "<A/>", "<textarea>x</textarea>", "<script>x</script>", "{@html x}"] {
		assert!(!too_deep(&inside(fits)), "{fits}");
	}
	for more in ["<p></p>", "{#if a}{/if}", "{#key a}{/key}", "{#snippet s()}{/snippet}"] {
		assert!(too_deep(&inside(more)), "{more}");
	}
	let branches = |count: usize| format!("{{#if a}}{}{{:else}}x{{/if}}", "{:else if b}".repeat(count));
	assert!(!too_deep(&branches(63)));
	assert!(too_deep(&branches(64)));
	// each branch of a chain is one level under the last, and so is what its `{:else}` holds
	for open in ["", "{:else}"] {
		let source = format!("{{#if a}}{}{open}{}{}{{/if}}", "{:else if b}".repeat(60), "<i>".repeat(4), "</i>".repeat(4));
		assert!(too_deep(&source), "{source}");
		assert!(!too_deep(&source.replacen("<i>", "", 1).replacen("</i>", "", 1)), "{source}");
	}
	assert!(!too_deep(&format!("{}<i></i>", branches(63))));
}

/// A `class:` or `style:` without a value reads the variable of its name.
#[test]
fn a_shorthand_directive_reads_a_variable() {
	for name in ["café", "𐊧", "a\u{200c}", "_2", "$x", "eval", "arguments"] {
		for directive in ["class", "style"] {
			let answer = svelte(&format!("<div {directive}:{name}></div>"), 0);
			assert!(answer.contains(r#""type":"Root""#), "{directive}:{name}: {answer}");
		}
	}
	for source in ["<div class:a-b={x} style:--c={x} />", "<div use:a-b />"] {
		assert!(svelte(source, 0).contains(r#""type":"Root""#), "{source}");
	}
	assert!(svelte("<div class:a-b />", Options::ERROR_RECOVERY).contains(r#""name":"a-b""#));
}

/// A script, a style sheet and raw text end at the first closing tag, wherever the scan's eight
/// bytes fall: a root script or style at `</script` or `</style`, whitespace and `>`, as Svelte
/// reads it.
#[test]
fn raw_text_ends_at_its_closing_tag() {
	let parse = |source: &str| svelte(source, 0);
	let unclosed = format!(r#""code":"{}","values":{{"name":"script"}}"#, Code::ElementUnclosed.name());
	let unended = format!(r#""code":"{}","values":{{"token":"</script>"}}"#, Code::ExpectedToken.name());
	for pad in 0..9 {
		let pad = " ".repeat(pad);
		for body in [
			"a<b",
			"1<<2",
			"\"é\"<1",
			"\"</div>\"",
			"\"</scripts>\"",
			"\"</script\"",
			"a</1/",
		] {
			for closer in ["</script>", "</script \t\n>"] {
				let answer = parse(&format!("<script>{pad}{body}{closer}"));
				let end = 8 + pad.len() + body.encode_utf16().count();
				assert!(
					answer.contains(&format!(r#""content":{{"type":"Program","start":8,"end":{end},"#)),
					"{pad}{body}{closer}: {answer}"
				);
			}
		}
		for body in [
			"a<b",
			"a <",
			"a</",
			"a</scrip",
			"a</script",
			"a</script x",
			"a</scripts>",
			"a</SCRIPT>",
			"a</script x>",
		] {
			let answer = parse(&format!("<script>{pad}{body}"));
			assert!(answer.contains(&unclosed), "{pad}{body}: {answer}");
		}
		for closer in ["</style>", "</style \t\n>"] {
			let answer = parse(&format!("<style>{pad}a{{}}{closer}"));
			assert!(
				answer.contains(&format!(r#""styles":"{pad}a{{}}","#)),
				"{pad}{closer}: {answer}"
			);
		}
		for closer in ["", "</style", "</style x", "</styles>", "</STYLE>", "</style x>", "</style/>"] {
			let answer = parse(&format!("<style>{pad}a{{}}{closer}"));
			assert!(answer.contains("\"node\":null"), "{pad}{closer}: {answer}");
		}
		// a `<` that opens no `</`, the closing tag right after it among them
		for body in ["a<b", "<<", "é<</x>", "</scripts>", "</script", "<", "a<<", "</<"] {
			for closer in ["</script>", "</SCRIPT x>"] {
				let source = format!("<div><script>{pad}{body}{closer}</div>");
				let answer = parse(&source);
				assert!(
					answer.contains(&format!(r#""raw":"{pad}{body}","#)),
					"{source}: {answer}"
				);
			}
			let answer = parse(&format!("<div><script>{pad}{body}"));
			assert!(answer.contains(&unended), "{pad}{body}: {answer}");
		}
	}
}

// each of Svelte's codes on an input that raises it: the code, its arguments and its range are
// what Svelte's own parser answers the input with
#[test]
fn a_component_error_is_sveltes() {
	for (source, code, args, pos, end) in [
		("<div a a>", Code::AttributeDuplicate, "", 7, 8),
		("{#await p}{:then(a)}{/await}", Code::ExpectedWhitespace, "", 16, 16),
		("{#await p then(a)}{/await}", Code::ExpectedWhitespace, "", 14, 14),
		("{#each xs asitem}{/each}", Code::ExpectedWhitespace, "", 12, 12),
		("{#await p}{:then }{/await}", Code::ExpectedPattern, "", 17, 17),
		("{#await p then (a)}{/await}", Code::ExpectedPattern, "", 15, 15),
		("{#snippet eval()}{/snippet}", Code::UnexpectedReservedWord, r#""word":"eval""#, 10, 10),
		("{#each a as b, eval}{/each}", Code::UnexpectedReservedWord, r#""word":"eval""#, 15, 15),
		("<div {arguments}></div>", Code::UnexpectedReservedWord, r#""word":"arguments""#, 6, 6),
		("<div {}>", Code::AttributeEmptyShorthand, "", 5, 5),
		("{#if x}{:else}{:else}{/if}", Code::BlockDuplicateClause, r#""name":"{:else}""#, 15, 15),
		("{:else}", Code::BlockInvalidContinuationPlacement, "", 1, 1),
		("{#if x}{:elseif y}{/if}", Code::BlockInvalidElseif, "", 8, 8),
		(r#"<div a="{#if x}">"#, Code::BlockInvalidPlacement, r#""name":"if","location":"in attribute value""#, 8, 8),
		("{#if x}", Code::BlockUnclosed, "", 0, 1),
		("{#if x}{:else if y}{:else}", Code::BlockUnclosed, "", 7, 8),
		("<Comp>", Code::BlockUnclosed, "", 0, 1),
		("{/if}", Code::BlockUnexpectedClose, "", 1, 1),
		("{@const a = 1, b = 2}", Code::ConstTagInvalidExpression, "", 12, 20),
		("<style>a{color:}</style>", Code::CssEmptyDeclaration, "", 9, 15),
		("<style>.{}</style>", Code::CssExpectedIdentifier, "", 8, 8),
		("<style>a > {}</style>", Code::CssSelectorInvalid, "", 11, 11),
		("{@debug a, 1}", Code::DebugTagInvalidArguments, "", 11, 11),
		("{var x = 1}", Code::DeclarationTagInvalidType, "", 1, 4),
		("<div class:a-b />", Code::DirectiveInvalidShorthand, "", 11, 14),
		("<div class:a:b />", Code::DirectiveInvalidShorthand, "", 11, 14),
		("<div class:await />", Code::DirectiveInvalidShorthand, "", 11, 16),
		("<div style:1a />", Code::DirectiveInvalidShorthand, "", 11, 13),
		("<div style:font-size|important />", Code::DirectiveInvalidShorthand, "", 11, 20),
		(r#"<div bind:value="x">"#, Code::DirectiveInvalidValue, "", 17, 17),
		("<div class:|x>", Code::DirectiveMissingName, r#""type":"class:|x""#, 5, 11),
		("</div>", Code::ElementInvalidClosingTag, r#""name":"div""#, 0, 0),
		("<p><pre></p>", Code::ElementInvalidClosingTagAutoclosed, r#""name":"p","reason":"pre""#, 8, 8),
		("<div>", Code::ElementUnclosed, r#""name":"div""#, 0, 1),
		("<script>let a", Code::ElementUnclosed, r#""name":"script""#, 13, 13),
		("<div a=>", Code::ExpectedAttributeValue, "", 7, 7),
		("{#foo}", Code::ExpectedBlockType, "", 2, 2),
		("{#snippet }", Code::ExpectedIdentifier, "", 10, 10),
		("{#each x as 1}{/each}", Code::ExpectedPattern, "", 12, 12),
		("{@foo}", Code::ExpectedTag, "", 2, 2),
		("{a", Code::ExpectedToken, r#""token":"}""#, 2, 2),
		("{#if x}{/each}", Code::ExpectedToken, r#""token":"if""#, 9, 9),
		("{#if x}{:then}{/if}", Code::ExpectedToken, r#""token":"{:else} or {:else if}""#, 8, 8),
		("<div a={b />", Code::ExpectedToken, r#""token":"}""#, 11, 11),
		("{#if}", Code::ExpectedWhitespace, "", 4, 4),
		("{#each x as[a]}{/each}", Code::ExpectedWhitespace, "", 11, 11),
		("{#await x then{a}}{/await}", Code::ExpectedWhitespace, "", 14, 14),
		("{@render x.y}", Code::RenderTagInvalidExpression, "", 9, 12),
		("<script></script><script></script>", Code::ScriptDuplicate, "", 17, 17),
		("<script module=x></script>", Code::ScriptInvalidAttributeValue, r#""name":"module""#, 8, 16),
		("<script context></script>", Code::ScriptInvalidContext, "", 8, 15),
		("<script server></script>", Code::ScriptReservedAttribute, r#""name":"server""#, 8, 14),
		("<style></style><style></style>", Code::StyleDuplicate, "", 15, 15),
		(r#"<svelte:component this="x"/>"#, Code::SvelteComponentInvalidThis, "", 18, 18),
		("<svelte:component/>", Code::SvelteComponentMissingThis, "", 0, 0),
		("<svelte:element/>", Code::SvelteElementMissingThis, "", 0, 0),
		("<svelte:element this/>", Code::SvelteElementMissingThis, "", 16, 20),
		("<svelte:window/><svelte:window/>", Code::SvelteMetaDuplicate, r#""name":"svelte:window""#, 16, 16),
		("<div><svelte:window/></div>", Code::SvelteMetaInvalidPlacement, r#""name":"svelte:window""#, 5, 5),
		(
			"<svelte:foo/>",
			Code::SvelteMetaInvalidTag,
			r#""list":"svelte:head, svelte:options, svelte:window, svelte:document, svelte:body, svelte:element, svelte:component, svelte:self, svelte:fragment or svelte:boundary""#,
			1,
			11,
		),
		("<yes[no]/>", Code::TagInvalidName, "", 1, 8),
		("<a:b/>", Code::TagInvalidName, "", 1, 4),
		(r#"<div a="{@html x}">"#, Code::TagInvalidPlacement, r#""name":"html","location":"in attribute value""#, 8, 8),
		("<script>", Code::UnexpectedEof, "", 8, 8),
		("{let x = a /", Code::UnexpectedEof, "", 12, 12),
		("<div {if}>", Code::UnexpectedReservedWord, r#""word":"if""#, 6, 6),
		("</br>", Code::VoidElementInvalidContent, "", 0, 0),
	] {
		let answer = svelte(source, 0);
		assert!(
			answer.contains(&format!(
				r#""code":"{}","values":{{{args}}},"pos":{pos},"end":{end}}}"#,
				code.name()
			)),
			"{source}: {answer}"
		);
	}
}

// a branch in a block that has none is refused at its colon
#[test]
fn a_block_without_branches_takes_none() {
	let answer = svelte("{#key items}x{:else}y{/key}", 0);
	assert!(
		answer.contains(&format!(
			r#""code":"{}","values":{{}},"pos":14,"#,
			Code::BlockInvalidContinuationPlacement.name()
		)),
		"{answer}"
	);
}

// a marker read halfway is another word, unless it read a part whole or the punctuation a part
// starts with: `{.5}` and `{email}` are expressions, `{#eac a}` a misspelled block
#[test]
fn a_marker_read_halfway_is_another_word() {
	let parse = |text: &str| svelte(text, 0);
	for text in [
		"{.5}",
		"<a b={.5}></a>",
		"{email}",
		"{elsewhere}",
		"{#each a as b}{email}{:else}{e}{/each}",
	] {
		let answer = parse(text);
		assert!(!answer.contains("error"), "{text}: {answer}");
	}
	for (text, code, args) in [
		("{#eac a}", Code::ExpectedBlockType, ""),
		("{#each a as b}{/eac}", Code::ExpectedToken, r#""token":"each""#),
		("{/eachx}", Code::BlockUnexpectedClose, ""),
		("{#eachx a}", Code::ExpectedWhitespace, ""),
	] {
		let answer = parse(text);
		assert!(
			answer.contains(&format!(r#""code":"{}","values":{{{args}}}"#, code.name())),
			"{text}: {answer}"
		);
	}
}

// an expression stands in an element's text, a block does not
#[test]
fn markers_stand_where_they_may() {
	let answer = svelte("<textarea>a {x}</textarea>", 0);
	assert!(
		!answer.contains("error") && answer.contains("\"type\":\"ExpressionTag\""),
		"{answer}"
	);
	let answer = svelte("<textarea>{#if a}b{/if}</textarea>", 0);
	assert!(
		answer.contains(&format!(
			r#""code":"{}","values":{{"name":"if","location":"inside <textarea>"}}"#,
			Code::BlockInvalidPlacement.name()
		)),
		"{answer}"
	);
}

// a tag under `svelte:` needs a rule of its own; under any other prefix it reads as any other
#[test]
fn a_reserved_prefix_needs_a_rule() {
	let parse = |text: &str| svelte(text, 0);
	let answer = parse("<x:foo></x:foo>");
	assert!(answer.contains("\"type\":\"RegularElement\""), "{answer}");
	let answer = parse("<svelte:head></svelte:head><y:foo></y:foo>");
	assert!(
		answer.contains("\"type\":\"SvelteHead\"") && answer.contains("\"type\":\"RegularElement\""),
		"{answer}"
	);
	let answer = parse("<svelte:foo></svelte:foo>");
	assert!(
		answer.contains(&format!(r#""code":"{}","values":{{"list":"svelte:head, "#, Code::SvelteMetaInvalidTag.name())),
		"{answer}"
	);
}

// a slot is Svelte's but inside an element with `shadowrootmode`
#[test]
fn a_slot_in_a_shadow_root_is_an_element() {
	let answer = svelte(
		"<div data-x><slot/></div><div shadowrootmode><slot/></div>",
		0,
	);
	assert_eq!(answer.matches("\"type\":\"SlotElement\"").count(), 1, "{answer}");
	assert!(
		answer.find("\"type\":\"SlotElement\"").unwrap() < answer.find("shadowrootmode").unwrap(),
		"{answer}"
	);
}

// `svelte:element` reads `this` from the first chunk of a value of several, as Svelte still does;
// `svelte:component` takes an expression alone
#[test]
fn the_first_chunk_of_this_names_a_dynamic_element() {
	let tag = |source: &str| {
		let answer = svelte(source, 0);
		let at = answer.find("\"tag\":{").unwrap_or_else(|| panic!("{answer}")) + 6;
		answer[at..at + answer[at..].find('}').unwrap() + 1].to_string()
	};
	assert_eq!(
		tag("<svelte:element this=\"h{n}\" />"),
		r#"{"type":"Literal","start":22,"end":23,"root":0,"value":"h","raw":"'h'"}"#
	);
	assert_eq!(
		tag("<svelte:element this=\"&amp;{n}\" />"),
		r#"{"type":"Literal","start":22,"end":27,"root":0,"value":"&","raw":"'&'"}"#
	);
	// the raw is the value as a JavaScript string, where Svelte main quotes the source text
	for (this, value, raw) in [
		("div", "div", "'div'"),
		("a'b", "a'b", r"'a\\'b'"),
		("a\\b", r"a\\b", r"'a\\\\b'"),
		("a&#10;b", r"a\nb", r"'a\\nb'"),
		("a&#x2028;b", "a\u{2028}b", r"'a\\u2028b'"),
	] {
		let answer = tag(&format!("<svelte:element this=\"{this}\" />"));
		assert!(answer.contains(&format!(r#""value":"{value}","raw":"{raw}""#)), "{this}: {answer}");
	}
	assert_eq!(
		tag("<svelte:element this=\"{a}{b}\" />"),
		r#"{"type":"Identifier","start":23,"end":24,"reference":0,"root":0,"name":"a"}"#
	);
	// the parts left out are in no scope and referenced by nothing
	let scoped = svelte(
		"<script>let a, b;</script><svelte:element this=\"{a}{b}\" />",
		0,
	);
	assert!(
		scoped.contains("\"binding\":0,") && !scoped.contains("\"binding\":1,"),
		"{scoped}"
	);
	// but they are read: an error in one is the component's, and recovery keeps the tag
	let broken = "<svelte:element this=\"h{b +}\" />";
	assert!(svelte(broken, 0).starts_with("{\"node\":null,"));
	let recovered = svelte(broken, Options::ERROR_RECOVERY);
	assert!(
		recovered.contains(r#""tag":{"type":"Literal","start":22,"end":23,"root":0,"value":"h","raw":"'h'"}"#),
		"{recovered}"
	);
	for source in [
		"<svelte:element this />",
		"<svelte:component this=\"a{b}\" />",
		"<svelte:component this=\"{a}{b}\" />",
	] {
		let answer = svelte(source, 0);
		assert!(answer.starts_with("{\"node\":null,"), "{source}: {answer}");
	}
}

// a field a block's head did not read is null, or absent where Svelte leaves it out
#[test]
fn an_unread_field_is_null_or_absent() {
	let answer = svelte("{#each xs}{/each}", 0);
	assert!(
		answer.contains("\"context\":null")
			&& !answer.contains("\"index\"")
			&& !answer.contains("\"key\"")
			&& !answer.contains("\"fallback\""),
		"{answer}"
	);
}

// Svelte's own rules: void elements, where a tag may stand, what a directive says, what may not repeat
#[test]
fn svelte_rules() {
	let parse = |text: &str| svelte(text, 0);
	let code =
		|answer: &str, code: Code, args: &str| answer.contains(&format!(r#""code":"{}","values":{{{args}}}"#, code.name()));
	let answer = parse("<br><!DOCTYPE html><div></div>");
	assert!(
		!answer.contains("\"code\"") && answer.matches("\"type\":\"RegularElement\"").count() == 3,
		"{answer}"
	);
	assert!(code(&parse("<div {@html x}></div>"), Code::AttributeEmptyShorthand, ""));
	assert!(parse("<div {@attach x}></div>").contains("\"type\":\"AttachTag\""));
	let answer = parse("<a in:fade out:fly transition:t/>");
	assert!(
		answer.contains(r#""name":"fade","expression":null,"modifiers":[],"intro":true,"outro":false"#)
			&& answer.contains(r#""name":"fly","expression":null,"modifiers":[],"intro":false,"outro":true"#)
			&& answer.contains(r#""name":"t","expression":null,"modifiers":[],"intro":true,"outro":true"#),
		"{answer}"
	);
	assert!(code(&parse("<a bind:x={a} bind:x={b}/>"), Code::AttributeDuplicate, ""));
	assert!(code(&parse("<a class:x class:x/>"), Code::AttributeDuplicate, ""));
	assert!(!parse("<a on:x on:x/>").contains("\"code\""));
	let answer = parse("<svelte:head><title>a</title></svelte:head><title>b</title>");
	assert!(
		answer.matches("\"type\":\"TitleElement\"").count() == 1 && answer.contains("\"type\":\"SvelteHead\""),
		"{answer}"
	);
	assert!(code(
		&parse("<svelte:window/><svelte:window/>"),
		Code::SvelteMetaDuplicate,
		"\"name\":\"svelte:window\""
	));
	assert!(code(
		&parse("<div><svelte:window/></div>"),
		Code::SvelteMetaInvalidPlacement,
		"\"name\":\"svelte:window\""
	));
}

// a repeating branch's node ends where the next branch or the close starts; after a branch read
// once it is a duplicate; what it leaves open at the end is its block
#[test]
fn a_repeating_branch_is_listed() {
	let parse = |source: &str, recover: bool| {
		let recovery = if recover { Options::ERROR_RECOVERY } else { 0 };
		svelte(source, recovery)
	};
	let answer = parse("{#if a}1{:else if b}2{:else if c}3{:else}4{/if}", false);
	assert!(
		answer.contains(r#""branches":[{"type":"ElseIf","start":8,"end":21,"#)
			&& answer.contains(r#"{"type":"ElseIf","start":21,"end":34,"#)
			&& answer.contains(r#"}],"alternate":{"type":"Fragment""#),
		"{answer}"
	);
	let answer = parse("{#if a}1{:else if b}{#if c}2{:else if d}3{/if}4{:else}5{/if}", false);
	assert!(
		!answer.contains("\"code\"") && answer.matches("\"type\":\"ElseIf\"").count() == 2,
		"{answer}"
	);
	for source in [
		"{#if a}1{:else}2{:else if b}3{/if}",
		"{#if a}1{:else if b}2{:else}3{:else}4{/if}",
	] {
		let answer = parse(source, false);
		assert!(
			answer.contains(&format!(
				r#""code":"{}","values":{{"name":"{{:else}}"}}"#,
				Code::BlockDuplicateClause.name()
			)),
			"{answer}"
		);
	}
	let answer = parse("{#if a}1{:else if b}2", true);
	assert!(
		answer.contains(r#""branches":[{"type":"ElseIf","start":8,"end":21,"#),
		"{answer}"
	);
	// a head that cannot be read leaves what follows it in the body still open
	let answer = parse("{#if a}x{:else if(b)}y{/if}", true);
	assert!(
		answer.contains("(b)}y") && answer.contains("\"branches\":[]"),
		"{answer}"
	);
	let answer = parse("{#if a}x{:else if b}y{:else if}z{:else}w{/if}", true);
	assert!(
		answer.contains("}z")
			&& answer.matches("\"type\":\"ElseIf\"").count() == 1
			&& answer.contains("\"data\":\"w\""),
		"{answer}"
	);
}

// a block's node has one shape whatever its component opened: a field where the first piece reading
// it stands, a body after the fields of its scope, a list where its branch stands
#[test]
fn a_block_has_one_shape() {
	let parse = |source: &str| svelte(source, 0);
	let ordered = |answer: &str, keys: &[&str]| {
		let at = |key: &str| {
			answer
				.find(&format!("\"{key}\":"))
				.unwrap_or_else(|| panic!("{key}: {answer}"))
		};
		keys.windows(2).all(|pair| at(pair[0]) < at(pair[1]))
	};
	for source in ["{#if a}1{/if}", "{#if a}1{:else}2{/if}", "{#if a}1{:else if b}2{/if}"] {
		let answer = parse(source);
		assert!(
			ordered(&answer, &["test", "consequent", "branches", "alternate"]),
			"{answer}"
		);
	}
	for source in [
		"{#await p}{/await}",
		"{#await p then v}{/await}",
		"{#await p catch e}{/await}",
		"{#await p}1{:then v}2{/await}",
		"{#await p}1{:then}2{:catch e}3{/await}",
		"{#await p}{:catch}{/await}",
	] {
		let answer = parse(source);
		assert!(
			ordered(&answer, &["expression", "value", "then", "error", "catch", "pending"]),
			"{answer}"
		);
	}
	// what `value` declares is seen in `then`, before which it stands, and not in `pending`
	let answer = parse("{#await p}{v}{:then v}{v}{/await}");
	assert_eq!(answer.matches("\"binding\":0").count(), 1, "{answer}");
	assert_eq!(answer.matches("\"binding\":null").count(), 2, "{answer}");
	for source in ["{#each xs as x}1{/each}", "{#each xs as x, i (k)}1{:else}2{/each}"] {
		let answer = parse(source);
		assert!(ordered(&answer, &["expression", "context", "body"]), "{answer}");
	}
}

// a numeric character reference is the character Svelte decodes it to, in text and in an
// attribute: NUL, a surrogate and what is past Unicode are U+FFFD
#[test]
fn a_numeric_reference_decodes_as_sveltes() {
	for (reference, character) in [
		("&#x1F600;", "\u{1f600}"),
		("&#x10FFFF;", "\u{10ffff}"),
		("&#x110000;", "\u{fffd}"),
		("&#99999999999;", "\u{fffd}"),
		("&#0;", "\u{fffd}"),
		("&#xD800;", "\u{fffd}"),
		("&#xDFFF;", "\u{fffd}"),
		("&#x80;", "\u{20ac}"),
		("&#x81;", "\u{81}"),
	] {
		let answer = svelte(&format!("<p>{reference}</p><p title=\"{reference}\"></p>"), 0);
		assert_eq!(
			answer.matches(&format!(r#""data":"{character}""#)).count(),
			2,
			"{reference}: {answer}"
		);
	}
}

// `<!--` and `-->` are tokens a sheet skips at its top and nowhere else; an `<an+b>` takes either
// sign and either case of `n`; `url(` opens a function whatever its case
#[test]
fn a_sheet_reads_as_sveltes() {
	for (source, wanted) in [
		(
			"<style><!--a{color:red}-->b{color:blue}</style>",
			&[r#""type":"Rule","start":11,"end":23,"#, r#""type":"Rule","start":26,"end":39,"#][..],
		),
		(
			"<style>a{color:red}-->b{color:blue}</style>",
			&[r#""type":"Rule","start":7,"end":19,"#, r#""type":"Rule","start":22,"end":35,"#],
		),
		("<style><!--a{color:red}</style>", &[r#""type":"Rule","start":11,"end":23,"#]),
		("<style>a{<!--color:red}</style>", &[r#""property":"<!--color","value":"red""#]),
		("<style>p{background:URL(a;b)}</style>", &[r#""value":"URL(a;b)""#]),
		("<style>p{background:Url(a}b)}</style>", &[r#""value":"Url(a}b)""#]),
	] {
		let answer = svelte(source, 0);
		for wanted in wanted {
			assert!(answer.contains(wanted), "{source}: {answer}");
		}
	}
	for nth in ["-1", "2N", "-2N+3", "N", "-n", "+N", "-n-1", "-N + 2"] {
		let answer = svelte(&format!("<style>p:nth-child({nth}){{}}</style>"), 0);
		let end = 19 + nth.len();
		assert!(
			answer.contains(&format!(r#""type":"Nth","start":19,"end":{end},"value":"{nth}"}}"#)),
			"{nth}: {answer}"
		);
	}
	let answer = svelte("<style>p:nth-child(EVEN){}</style>", 0);
	assert!(answer.contains(r#""type":"TypeSelector","start":19,"end":23,"name":"EVEN""#), "{answer}");
}

// a name the markup declares twice is the compiler's to refuse, in its analysis: the parse answers
// with the tree, the second declaration a reference to the first binding
#[test]
fn a_name_declared_twice_in_the_markup_parses() {
	for (source, name) in [
		("{#each a as x, x}{/each}", "x"),
		("{#each a as [x, x]}{/each}", "x"),
		("{@const a = 1}{@const a = 2}", "a"),
		("{#if c}{@const [a, a] = b}{/if}", "a"),
		("{#await p then [x, x]}{/await}", "x"),
		("<A let:x let:x></A>", "x"),
		("{#each a as x}{@const x = 1}{/each}", "x"),
		("{#snippet f()}{/snippet}{#snippet f()}{/snippet}", "f"),
	] {
		let answer = svelte(source, 0);
		assert_eq!(answer.matches(&format!(r#"{{"name":"{name}","kind":"#)).count(), 1, "{source}: {answer}");
	}
	// what JavaScript itself refuses still is
	for source in ["{#snippet f(a, a)}{/snippet}", "<script>let a; let a;</script>"] {
		assert!(svelte(source, 0).starts_with("{\"node\":null,"), "{source}");
	}
}

// under recovery a head whose expression took `as`, `then` or `catch` for a property reads the
// pattern after the word, an empty identifier standing for the expression
#[test]
fn a_word_read_as_a_property_still_heads_its_block() {
	for (source, expression, pattern) in [
		("{#each obj. as item}{item}{/each}", (7, 11), r#""context":{"type":"Identifier","start":15,"end":19,"declares":0,"#),
		("{#await obj. then v}{v}{/await}", (8, 12), r#""value":{"type":"Identifier","start":18,"end":19,"declares":0,"#),
		("{#await obj. catch e}{e}{/await}", (8, 12), r#""error":{"type":"Identifier","start":19,"end":20,"declares":0,"#),
	] {
		let answer = svelte(source, Options::ERROR_RECOVERY);
		let (start, end) = expression;
		assert!(
			answer.contains(&format!(r#""expression":{{"type":"Identifier","start":{start},"end":{end},"root":0,"name":""}}"#))
				&& answer.contains(pattern)
				&& answer.contains(r#""reference":0,"#),
			"{source}: {answer}"
		);
	}
}

// a head that parses reads the same under recovery, and only a word the expression took for its
// own is read again as the head's; no node of a recovered head ends before it starts
#[test]
fn a_recovered_head_reads_as_a_parsed_one() {
	for (source, parts) in [
		(
			"{#each as as o}{/each}",
			[r#""expression":{"type":"Identifier","start":7,"end":9,"#, r#""context":{"type":"Identifier","start":13,"end":14,"#],
		),
		(
			"{#each x + as as o}{/each}",
			[r#""expression":{"type":"BinaryExpression","start":7,"end":13,"#, r#""context":{"type":"Identifier","start":17,"end":18,"#],
		),
		(
			"{#await then o}{/await}",
			[r#""expression":{"type":"Identifier","start":8,"end":8,"#, r#""value":{"type":"Identifier","start":13,"end":14,"#],
		),
	] {
		let answer = svelte(source, Options::ERROR_RECOVERY);
		for part in parts {
			assert!(answer.contains(part), "{source}: {part}: {answer}");
		}
	}
	for source in [
		"{#each as as o}{/each}",
		"{#each a. as item, i (item.id)}{/each}",
		"{#each a. as}{/each}",
		"{#each as}{/each}",
		"{#each x as}{/each}",
		"{#await then o}{/await}",
		"{#await  then o}{/await}",
		"{#await catch e}{/await}",
		"{#await a. then v}{/await}",
		"{#await a. catch}{/await}",
	] {
		let answer = svelte(source, Options::ERROR_RECOVERY);
		let mut rest = answer.as_str();
		while let Some(at) = rest.find(r#""start":"#) {
			rest = &rest[at + 8..];
			let start: u32 = rest[..rest.find(',').unwrap()].parse().unwrap();
			if let Some(end) = rest.find(r#","end":"#).filter(|&end| !rest[..end].contains('{')) {
				let after = &rest[end + 7..];
				let end: u32 = after[..after.find([',', '}']).unwrap()].parse().unwrap();
				assert!(start <= end, "{source}: a node at {start} ends at {end}: {answer}");
			}
		}
	}
}

// and an each head goes on after that pattern as any does, to its index and key
#[test]
fn a_recovered_each_head_keeps_its_index_and_key() {
	let answer = svelte("{#each a. as item, i (item.id)}{/each}", Options::ERROR_RECOVERY);
	for part in [
		r#""context":{"type":"Identifier","start":13,"end":17,"#,
		r#""index":{"type":"Identifier","start":19,"end":20,"#,
		r#""key":{"type":"MemberExpression","start":22,"end":29,"#,
		r#""body":{"type":"Fragment","scope":3,"nodes":[]}"#,
	] {
		assert!(answer.contains(part), "{part}: {answer}");
	}
}

// a `{@const}`'s declarator ends where its value does, and the comments after the value trail it
#[test]
fn a_const_declarator_ends_with_its_value() {
	for (source, end) in [
		("{@const b = 1 /* c */}", 13),
		("{@const b = 1 // c\n}", 13),
		("{@const b = (1) /* c */ }", 15),
		("{@const b = (1) /* c */ // d\n\n}", 15),
	] {
		let answer = svelte(source, 0);
		assert!(
			answer.contains(&format!(r#""type":"VariableDeclarator","start":8,"end":{end},"defines":[0],"id":"#))
				&& answer.contains(r#""type":"Literal","start":"#)
				&& answer.contains(r#","trailingComments":[{"type":""#)
				&& !answer.contains(r#""defines":[0],"trailingComments""#),
			"{source}: {answer}"
		);
	}
	// a value that fails ends where recovery stopped reading it
	let answer = svelte("{@const b = 1 + }", Options::ERROR_RECOVERY);
	assert!(answer.contains(r#""type":"VariableDeclarator","start":8,"end":16,"#), "{answer}");
}

// Svelte reads a snippet's type parameters only in TypeScript, and JavaScript that runs into the
// end of the input is an unexpected end to it
#[test]
fn a_head_fails_as_sveltes() {
	for (source, code, args, pos) in [
		("{#snippet foo<T>(x)}{/snippet}", Code::ExpectedToken, r#""token":"(""#, 13),
		("{#snippet f a}{/snippet}", Code::ExpectedToken, r#""token":"(""#, 12),
		("{#snippet f(a}{/snippet}", Code::UnexpectedToken, "", 13),
		("{#snippet f(a", Code::UnexpectedEof, "", 13),
		("{#each a as {b", Code::UnexpectedEof, "", 14),
		("{#if a +", Code::UnexpectedEof, "", 8),
		("{@const a =", Code::UnexpectedEof, "", 11),
		("{@html a +", Code::UnexpectedEof, "", 10),
		("{a /* c", Code::UnterminatedComment, "", 3),
	] {
		let answer = svelte(source, 0);
		let (name, args) = match code.sentence() {
			Some(sentence) => ("js_parse_error".to_string(), format!("\"message\":\"{sentence}\"")),
			None => (code.name(), args.to_string()),
		};
		assert!(
			answer.contains(&format!(r#""code":"{name}","values":{{{args}}},"pos":{pos},"end":{pos}}}"#)),
			"{source}: {answer}"
		);
	}
}

// an ambient class erases with its decorators, which never run
#[test]
fn erasing_takes_an_ambient_class_with_its_decorators() {
	for source in ["<script lang=\"ts\">@d declare class A {}</script>", "<script lang=\"ts\">export @d declare class A {}</script>"] {
		let answer = svelte(source, Options::ERASE);
		assert!(
			answer.contains(r#""typescript":[]"#) && !answer.contains("ClassDeclaration") && !answer.contains(r#""error":{"#),
			"{source}: {answer}"
		);
	}
}

// erasing keeps a member a decorator runs on, declared or abstract, and lists the decorator
#[test]
fn erasing_keeps_what_a_decorator_runs_on() {
	for (source, decorator) in [
		("<script lang=\"ts\">class M { @log declare name: string; }</script>", (28, 32)),
		("<script lang=\"ts\">abstract class M { @log abstract name: string; }</script>", (37, 41)),
	] {
		let answer = svelte(source, Options::ERASE);
		let (start, end) = decorator;
		assert!(
			answer.contains(r#""type":"PropertyDefinition","#)
				&& answer.contains(&format!(r#""typescript":[{{"type":"Decorator","start":{start},"end":{end}}}]"#)),
			"{source}: {answer}"
		);
	}
	let answer = svelte(
		"<script lang=\"ts\">abstract class M { abstract name: string; declare x: number; [k: string]: any; m(): void; m() {} }</script>",
		Options::ERASE,
	);
	assert!(
		answer.matches(r#""type":"MethodDefinition""#).count() == 1 && !answer.contains("PropertyDefinition"),
		"{answer}"
	);
}

// a word a block stops at names what the block reads first, as Svelte reads it
#[test]
fn a_stop_word_first_is_an_identifier() {
	for (source, expression) in [
		("{#each as}{/each}", 7),
		("{#each as as x}{/each}", 7),
		("{#each as, i}{/each}", 7),
		("{#await then}{/await}", 8),
		("{#await then then x}{/await}", 8),
	] {
		let answer = svelte(source, 0);
		let end = expression + if source.contains("then") { 4 } else { 2 };
		assert!(
			answer.contains(&format!(r#""expression":{{"type":"Identifier","start":{expression},"end":{end},"#)),
			"{source}: {answer}"
		);
	}
	let answer = svelte("{#await catch}{/await}", 0);
	assert!(answer.contains(r#""pos":8,"#), "{answer}");
}

// TypeScript in a component without `lang="ts"`: the error says so, as Svelte's does, when the
// component read as TypeScript parses and holds TypeScript
#[test]
fn typescript_without_lang_says_so() {
	let hint = |said: &str| Code::ForgotLang.sentence().unwrap().replace("{}", said).replace('"', "\\\"");
	for (source, said, pos) in [
		("{x as r}", "Unexpected token", 3),
		("{a!}", "Unexpected token", 2),
		("{#each a as b:g}{/each}", "Unexpected token", 13),
		("{@const a:u=1}", "Unexpected token", 9),
		("<div e={a as t}></div>", "Unexpected token", 10),
		("<script>let x: number;</script>", "Unexpected token", 13),
		("<script>enum E { A }</script>", "The keyword 'enum' is reserved", 8),
	] {
		let answer = svelte(source, 0);
		assert!(
			answer.contains(&format!(r#""code":"js_parse_error","values":{{"message":"{}"}},"pos":{pos},"#, hint(said))),
			"{source}: {answer}"
		);
	}
	// no hint where TypeScript reads it without a TypeScript node, or not at all, or under recovery
	for (source, flags) in [
		("{#snippet f(x?)}{/snippet}", 0),
		("<script>class A { private x = 1 }</script>", 0),
		("{a +}", 0),
		("{x as r}", Options::ERROR_RECOVERY),
	] {
		let answer = svelte(source, flags);
		assert!(!answer.contains("lang="), "{source}: {answer}");
	}
}

// a pattern in the markup reads as a binding, its errors Svelte's: a keyword where a name goes,
// an array element marked optional; and `**` after a unary expression is the operator's error
#[test]
fn markup_patterns_fail_as_sveltes() {
	let ts = "<script lang=\"ts\"></script>";
	for (source, said, pos) in [
		("{#each cases as [case]}{/each}".to_string(), "Unexpected keyword 'case'", 17),
		("{#each a as {x: case}}{/each}".to_string(), "Unexpected keyword 'case'", 16),
		("{#each a as [this]}{/each}".to_string(), "Unexpected keyword 'this'", 13),
		("{@const [case] = a}".to_string(), "Unexpected keyword 'case'", 9),
		("{#each a as [a = case]}{/each}".to_string(), "Unexpected token", 17),
		(format!("{ts}{{#each xs as [x?]}}{{/each}}"), "A binding element cannot be optional", 41),
		(format!("{ts}{{#snippet f([x?])}}{{/snippet}}"), "A binding element cannot be optional", 40),
		("{-a**b}".to_string(), "Unexpected token", 3),
		("{typeof a ** b}".to_string(), "Unexpected token", 10),
	] {
		let answer = svelte(&source, 0);
		assert!(
			answer.contains(&format!(r#""code":"js_parse_error","values":{{"message":"{said}"}},"pos":{pos},"#)),
			"{source}: {answer}"
		);
	}
	// a script's pattern keeps JavaScript's error
	let answer = svelte("<script lang=\"ts\">let [x?] = a;</script>", 0);
	assert!(answer.contains(r#""values":{"message":"Unexpected token"},"pos":24,"#), "{answer}");
}

// under recovery an attribute whose value is still to be typed keeps its element, the value an
// empty list and the attribute ending at its name, and a `{` among the attributes that nothing
// closes is skipped
#[test]
fn a_half_typed_attribute_keeps_its_element() {
	for (source, attribute) in [
		("<div class=", r#"{"type":"Attribute","start":5,"end":10,"name":"class","value":[]}"#),
		("<p><div class=</p>", r#"{"type":"Attribute","start":8,"end":13,"name":"class","value":[]}"#),
		("<div class= >x</div>", r#"{"type":"Attribute","start":5,"end":10,"name":"class","value":[]}"#),
		("<Comp prop=", r#"{"type":"Attribute","start":6,"end":10,"name":"prop","value":[]}"#),
		("<div style:color=", r#"{"type":"StyleDirective","start":5,"end":16,"name":"color","value":[],"#),
		("<div bind:value=", r#"{"type":"BindDirective","start":5,"end":15,"name":"value","expression":{"type":"Identifier","start":10,"end":15,"#),
		("<div {", r#""attributes":[],"#),
		("<div { >x</div>", r#""attributes":[],"#),
		("<div {\n<p>x</p>", r#""attributes":[],"#),
		("<div {}>x</div>", r#""attributes":[{"type":"Attribute","start":5,"end":7,"name":"","#),
	] {
		let answer = svelte(source, Options::ERROR_RECOVERY);
		assert!(answer.contains(attribute), "{source}: {answer}");
	}
	for source in ["<div class=", "<div {", "<div {}>x</div>"] {
		assert!(svelte(source, 0).contains(r#""error":{"#), "{source}");
	}
	let many = format!("<div {}", "{ ".repeat(100_000));
	assert!(svelte(&many, Options::ERROR_RECOVERY).contains(r#""attributes":[],"#));
	// each `{` looking to the end of the source for its `}` took 0.3 s at 20,000
	for each in ["{a ", "{1 "] {
		let many = format!("<div {}", each.repeat(100_000));
		let started = std::time::Instant::now();
		svelte(&many, Options::ERROR_RECOVERY);
		assert!(started.elapsed().as_secs_f64() < 1.0, "{each}: {:?}", started.elapsed());
	}
}

// every `<` in the markup opens a tag, which needs a name Svelte takes: an element's, or a
// component's, which starts with a capital or is a path of names in any script
#[test]
fn every_angle_bracket_opens_a_tag() {
	for (source, pos, end) in [
		("a < b", 3, 3),
		("<>x", 1, 1),
		("<1>", 1, 2),
		("< Foo />", 1, 1),
		("<\tdiv>", 1, 1),
		("<_a />", 1, 3),
		("<$x />", 1, 3),
		("<$a.b />", 1, 5),
		("<é />", 1, 2),
		("<?php ?>", 1, 5),
		("<p>1 <2</p>", 6, 8),
		("{a}<{b}", 4, 7),
		("<<", 1, 2),
		// uppercase in Rust, but no capital letter (`Lu`) to Unicode 18.0.0, Rust 1.100's
		("<Ⓐ />", 1, 2),
		("<Ⅰ />", 1, 2),
		("<🄰 />", 1, 3),
	] {
		let answer = svelte(source, 0);
		assert!(
			answer.contains(&format!(
				r#""code":"{}","values":{{}},"pos":{pos},"end":{end}}}"#,
				Code::TagInvalidName.name()
			)),
			"{source}: {answer}"
		);
	}
	for (source, name) in [("<É />", "É"), ("<Ωmega />", "Ωmega"), ("<é.b />", "é.b"), ("<É>x</É>", "É")] {
		let answer = svelte(source, 0);
		assert!(answer.contains(&format!(r#""type":"Component","start":0,"#)) && answer.contains(&format!(r#""name":"{name}""#)), "{source}: {answer}");
	}
}

// under recovery a `<` no name follows is passed over, and a tag right behind it is read
#[test]
fn a_stray_angle_bracket_leaves_the_next_tag() {
	for (source, element, sibling) in [
		("<div><</div><p>x</p>", (0, 12), Some((12, 20))),
		("<div>a<</div><p>x</p>", (0, 13), Some((13, 21))),
		("<div><1</div><p>x</p>", (0, 13), Some((13, 21))),
	] {
		let answer = svelte(source, Options::ERROR_RECOVERY);
		let (start, end) = element;
		assert!(
			answer.contains(&format!(r#""nodes":[{{"type":"RegularElement","start":{start},"end":{end},"name":"div""#)),
			"{source}: {answer}"
		);
		if let Some((start, end)) = sibling {
			assert!(
				answer.contains(&format!(r#"]}}}},{{"type":"RegularElement","start":{start},"end":{end},"name":"p""#)),
				"{source}: {answer}"
			);
		}
	}
}

// `**` after a unary expression: a script's recovery reads on to what follows, a tag's stands in
// for the whole of its expression, as Svelte's does
#[test]
fn exponent_after_a_unary_expression_recovers() {
	let answer = svelte("<script>let a = 1, b = 2; x = -a ** b; c</script>", Options::ERROR_RECOVERY);
	for name in [r#""start":36,"end":37,"#, r#""start":39,"end":40,"#] {
		assert!(answer.contains(&format!(r#"{{"type":"Identifier",{name}"#)), "{name}: {answer}");
	}
	let answer = svelte("{-a**b}", Options::ERROR_RECOVERY);
	assert!(answer.contains(r#""expression":{"type":"Identifier","start":1,"end":6,"#), "{answer}");
	let answer = svelte("<script>let x = -a ** b;</script>", 0);
	assert!(answer.contains(r#""pos":19,"#), "{answer}");
}

// a markup pattern's optional element is its own error, and an element of a pattern in its default
// or key is the script grammar's
#[test]
fn only_a_markup_patterns_own_elements_are_not_optional() {
	let ts = "<script lang=\"ts\"></script>";
	for (source, said, pos) in [
		("{#each x as [a = function(){ let [b?] = c }]}{/each}", "Unexpected token", 62),
		("{#each x as {a = function(){ let [b?] = c }}}{/each}", "Unexpected token", 62),
		("{#each x as {[function(){ let [b?] = c }()]: a}}{/each}", "Unexpected token", 59),
		("{#each x as [[a?]]}{/each}", "A binding element cannot be optional", 41),
		("{#each x as [{a}?]}{/each}", "A binding element cannot be optional", 40),
		("{#snippet f(a = function([b?]){})}{/snippet}", "Unexpected token", 54),
		("{#each x as [a = function([b?]){}]}{/each}", "Unexpected token", 55),
		("{#snippet f(a: ([b?]) => void)}{/snippet}", "Unexpected token", 49),
		("{#snippet f(@d(function([b?]){}) a)}{/snippet}", "Unexpected token", 53),
	] {
		let answer = svelte(&format!("{ts}{source}"), 0);
		assert!(answer.contains(&format!(r#""values":{{"message":"{said}"}},"pos":{pos},"#)), "{source}: {answer}");
	}
}

// a root style that `</style` does not close with `>` leaves it to the markup, which reads a
// closing tag that closes nothing, as Svelte 5.47 did
#[test]
fn a_root_style_closes_at_its_closing_tag() {
	for (source, code, args, pos) in [
		("<style>a{}</style x>", Code::ExpectedToken, r#""token":">""#, 18),
		("<style>a{}</style/>", Code::ExpectedToken, r#""token":">""#, 17),
		("<style>a{}</styles>", Code::ElementInvalidClosingTag, r#""name":"styles""#, 10),
	] {
		let answer = svelte(source, 0);
		assert!(
			answer.contains(&format!(r#""code":"{}","values":{{{args}}},"pos":{pos},"#, code.name())),
			"{source}: {answer}"
		);
	}
}

// ── speed

// cargo test --release --test svelte component_phases -- --ignored --nocapture; TEASEL_SVELTE_BENCH=file adds a component of its own
#[test]
#[ignore]
fn component_phases() {
	let mut documents = vec![(
		"200 each blocks".to_string(),
		format!(
			"<script>let items = [1,2,3];</script>\n{}",
			"{#each items as item}<p class=\"row\">{item + 1}</p>{/each}\n".repeat(200)
		),
	)];
	if let Ok(path) = std::env::var("TEASEL_SVELTE_BENCH") {
		documents.push((path.clone(), fs::read_to_string(path).unwrap()));
	}
	for (name, source) in &documents {
		let mut best = f64::MAX;
		for _ in 0..300 {
			let t = std::time::Instant::now();
			teasel::engine::parse(source, Options(Options::SVELTE));
			best = best.min(t.elapsed().as_secs_f64() * 1e6);
		}
		eprintln!("{best:9.2} µs  {name}");
	}
}
