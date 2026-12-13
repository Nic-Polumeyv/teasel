//! TypeScript's own conformance cases on TypeScript's terms: a case with a clean baseline parses,
//! a case whose baseline reports a grammar error (`TS1xxx`, less the ones only the checker can
//! see) does not; what TypeScript reports from its binder, a redeclaration say, the parser may
//! reject early as ECMAScript does. The repository is
//! checked out sparsely next to this file; without it the test is skipped:
//!
//!   git clone --depth 1 --filter=blob:none --sparse https://github.com/microsoft/TypeScript tests/TypeScript
//!   git -C tests/TypeScript sparse-checkout set --no-cone '/tsc/testdata/tests/cases/conformance/**' '/tsc/testdata/baselines/reference/conformance/*.errors.txt'
//!
//! A case with several files (`// @filename`) or a `.d.ts` file is left out.

use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use teasel::estree::parse;
use teasel::{Entry, Options};

/// Grammar diagnostics (`TS1xxx`) only the checker can see, or where ECMAScript decides otherwise.
const CHECKER: &[(&str, &str)] = &[
	(
		"1046",
		"top-level declarations of a .d.ts file: the file's kind, not its syntax",
	),
	("1058", "async return types"),
	("1064", "async return types"),
	("1320", "await operand types"),
	("1100", "strict mode set by compiler options, not by the source"),
	("1101", "strict mode set by compiler options, not by the source"),
	("1102", "strict mode set by compiler options, not by the source"),
	("1121", "strict mode set by compiler options, not by the source"),
	("1212", "strict mode set by compiler options, not by the source"),
	("1117", "duplicate object literal properties, allowed since ES2015"),
	("1118", "duplicate object literal accessors, allowed since ES2015"),
	("1166", "computed property names of literal type: a type"),
	("1169", "computed property names of literal type: a type"),
	("1170", "computed property names of literal type: a type"),
	(
		"1189",
		"an initializer in a for-in head: Annex B allows it in sloppy code",
	),
	("1202", "import assignments under an ES module target: an option"),
	("1203", "export assignments under an ES module target: an option"),
	(
		"1206",
		"decorator placements one dialect allows and the other refuses: the dialect is a compiler option",
	),
	("1207", "decorator signatures"),
	("1238", "decorator signatures"),
	("1239", "resolving a parameter decorator's call signature"),
	("1240", "decorator signatures"),
	("1241", "decorator signatures"),
	("1329", "decorator signatures"),
	("1268", "index signature parameter types"),
	("1345", "truthiness of void"),
	("17009", "super before this"),
	("17011", "super before this"),
	("1270", "decorator signatures"),
	("1360", "satisfies against a type"),
	("1288", "verbatimModuleSyntax: an option"),
	("1319", "a default export under a module kind: an option"),
	("1337", "index signature parameter types"),
	("1489", "a decimal with leading zeros: Annex B allows it in sloppy code"),
	("1344", "a label on a var statement: ECMAScript allows it"),
];

/// Cases decided by name: what the parser rejects on ECMAScript's rules, which TypeScript does
/// not apply, and what it does not read yet.
/// TypeScript drops checker grammar errors in a file with parse errors, so a baseline can miss one the parser reports.
const BY_NAME: &[(&str, &str)] = &[
	(
		"asyncWithVarShadowing_es6.ts",
		"a var may not redeclare a destructured catch parameter",
	),
	("topLevelVarHoistingCommonJS.ts", "with in a module"),
	(
		"esDecorators-decoratorExpression.2.ts",
		"a decorator expression is what the proposal allows",
	),
	("topLevelAwait.2.ts", "await as a name in a module"),
	(
		"functionWithUseStrictAndSimpleParameterList.ts",
		"'use strict' in a function with non-simple parameters",
	),
	(
		"exportNonInitializedVariablesSystem.ts",
		"no baseline for the module option",
	),
	(
		"exportNonInitializedVariablesUMD.ts",
		"no baseline for the module option",
	),
	(
		"parservoidInQualifiedName1.ts",
		"void in a qualified type name is not read yet",
	),
	(
		"ambientModuleDeclarationWithReservedIdentifierInDottedPath.ts",
		"declare in an ambient namespace, which the file's parse errors hide",
	),
	(
		"ambientModuleDeclarationWithReservedIdentifierInDottedPath2.ts",
		"declare in an ambient namespace, which the file's parse errors hide",
	),
	(
		"catchClauseWithTypeAnnotation.ts",
		"a catch type other than the any or unknown keyword, which TypeScript decides by the type it names",
	),
	(
		"importAttributes12.ts",
		"import attributes in an import type are not read yet",
	),
	(
		"classStaticBlock6.ts",
		"await as a name in a static block, which the file's parse errors hide",
	),
	(
		"topLevelAwaitErrors.12.ts",
		"await as a name in a namespace of a module",
	),
	("constEnum4.ts", "a declaration as the body of an if"),
	(
		"jsdocDisallowedInTypescript.ts",
		"a JSDoc type outside a comment, which the checker refuses",
	),
	(
		"asyncArrowFunction2_es2017.ts",
		"await as a name, which TypeScript allows in a script",
	),
	(
		"asyncArrowFunction2_es5.ts",
		"await as a name, which TypeScript allows in a script",
	),
	(
		"asyncArrowFunction2_es6.ts",
		"await as a name, which TypeScript allows in a script",
	),
	(
		"asyncArrowFunction4_es2017.ts",
		"await as a name, which TypeScript allows in a script",
	),
	(
		"asyncArrowFunction4_es5.ts",
		"await as a name, which TypeScript allows in a script",
	),
	(
		"asyncArrowFunction4_es6.ts",
		"await as a name, which TypeScript allows in a script",
	),
	(
		"asyncFunctionDeclaration11_es2017.ts",
		"await as a name, which TypeScript allows in a script",
	),
	(
		"asyncFunctionDeclaration11_es5.ts",
		"await as a name, which TypeScript allows in a script",
	),
	(
		"asyncFunctionDeclaration11_es6.ts",
		"await as a name, which TypeScript allows in a script",
	),
	(
		"asyncFunctionDeclaration2_es2017.ts",
		"await as a name, which TypeScript allows in a script",
	),
	(
		"asyncFunctionDeclaration2_es5.ts",
		"await as a name, which TypeScript allows in a script",
	),
	(
		"asyncFunctionDeclaration2_es6.ts",
		"await as a name, which TypeScript allows in a script",
	),
	(
		"asyncFunctionDeclaration4_es2017.ts",
		"await as a name, which TypeScript allows in a script",
	),
	(
		"asyncFunctionDeclaration4_es5.ts",
		"await as a name, which TypeScript allows in a script",
	),
	(
		"asyncFunctionDeclaration4_es6.ts",
		"await as a name, which TypeScript allows in a script",
	),
	(
		"asyncOrYieldAsBindingIdentifier1.ts",
		"await as a name, which TypeScript allows in a script",
	),
	(
		"classStaticBlock22.ts",
		"await as a name, which TypeScript allows in a script",
	),
	(
		"VariableDeclaration13_es6.ts",
		"let as a name, which TypeScript allows in a script",
	),
	(
		"topLevelAwaitNonModule.ts",
		"top-level await, which TypeScript refuses in a script",
	),
];

/// Cases whose error TypeScript reports on a later line than the parser.
const REPORTED_LATER: &[(&str, &str)] = &[
	(
		"disallowLineTerminatorBeforeArrow.ts",
		"reported at the parens a line break parts from their arrow",
	),
	("scannerS7.4_A2_T2.ts", "an unclosed comment reported where it opens"),
];

/// TypeScript's baselines number a case's lines after dropping its byte order mark, its option lines
/// and the empty lines before its code.
fn as_baselined(source: &str) -> String {
	let source = source.strip_prefix('\u{feff}').unwrap_or(source);
	let kept = source.split_inclusive('\n').filter(|line| !is_option(line));
	kept.skip_while(|line| *line == "\n" || *line == "\r\n").collect()
}

fn is_option(line: &str) -> bool {
	line.strip_prefix("//")
		.and_then(|rest| rest.trim_start().strip_prefix('@'))
		.and_then(|rest| rest.split_once(':'))
		.is_some_and(|(name, _)| {
			let name = name.trim_end();
			!name.is_empty() && name.chars().all(|c| c.is_alphanumeric() || c == '_')
		})
}

fn has_several_files(source: &str) -> bool {
	source.lines().any(|line| {
		line.trim_start()
			.strip_prefix("//")
			.is_some_and(|after| after.trim_start().to_ascii_lowercase().starts_with("@filename"))
	})
}

fn cases(root: &Path, out: &mut Vec<PathBuf>) {
	for entry in fs::read_dir(root).unwrap() {
		let path = entry.unwrap().path();
		if path.is_dir() {
			cases(&path, out);
		} else if path.extension().is_some_and(|e| e == "ts") {
			out.push(path);
		}
	}
}

/// The line of the error a failed answer reports, counted from 1 as TypeScript's baselines count.
fn error_line(source: &str, answer: &str) -> u32 {
	let at = answer.find("\"pos\":").unwrap() + 6;
	let pos: usize = answer[at..]
		.chars()
		.take_while(|c| c.is_ascii_digit())
		.collect::<String>()
		.parse()
		.unwrap();
	let (mut units, mut line, mut after_return) = (0, 1, false);
	for c in source.chars() {
		if units >= pos {
			break;
		}
		if matches!(c, '\r' | '\u{2028}' | '\u{2029}') || (c == '\n' && !after_return) {
			line += 1;
		}
		after_return = c == '\r';
		units += c.len_utf16();
	}
	line
}

#[test]
fn conformance() {
	let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/TypeScript/tsc/testdata");
	if !root.exists() {
		eprintln!("skipped: no tests/TypeScript");
		return;
	}
	let baselines = root.join("baselines/reference/conformance");
	// reading the directory once per case took 10 s
	let mut by_stem: HashMap<String, Vec<PathBuf>> = HashMap::new();
	for entry in fs::read_dir(&baselines).unwrap() {
		let path = entry.unwrap().path();
		let name = path.file_name().unwrap().to_str().unwrap();
		if let Some(base) = name.strip_suffix(".errors.txt") {
			let stem = base.split('(').next().unwrap().to_string();
			by_stem.entry(stem).or_default().push(path);
		}
	}
	let mut files = Vec::new();
	cases(&root.join("tests/cases/conformance"), &mut files);
	files.sort();
	let mut wrong = Vec::new();
	let mut counted = 0;
	let mut left_out = 0;
	for file in files {
		let source = String::from_utf8_lossy(&fs::read(&file).unwrap()).into_owned();
		let name = file.file_name().unwrap().to_str().unwrap();
		// a .d.ts file is ambient by its name, which the parser is not told
		if name.ends_with(".d.ts") || has_several_files(&source) || BY_NAME.iter().any(|(n, _)| *n == name) {
			left_out += 1;
			continue;
		}
		let source = as_baselined(&source);
		let stem = file.file_stem().unwrap().to_str().unwrap();
		let mut codes = Vec::new();
		let mut first_line = u32::MAX;
		for path in by_stem.get(stem).into_iter().flatten() {
			let text = fs::read_to_string(path).unwrap();
			for (i, _) in text.match_indices("error TS") {
				let code: String = text[i + 8..].chars().take_while(|c| c.is_ascii_digit()).collect();
				codes.push(code);
			}
			for line in text.lines() {
				if let Some((head, _)) = line.split_once("): error TS")
					&& let Some((reported, at)) = head.rsplit_once('(')
					&& reported == name
					&& let Some((line, _)) = at.split_once(',')
				{
					first_line = first_line.min(line.parse().unwrap());
				}
			}
		}
		let excused = |c: &String| CHECKER.iter().any(|(code, _)| code == c);
		let grammar_error = codes.iter().any(|c| c.starts_with('1') && c.len() == 4 && !excused(c));
		let answer = parse(&source, Entry::Program, 0, Options(Options::TYPESCRIPT));
		let failed = answer.starts_with("{\"node\":null");
		counted += 1;
		let later = REPORTED_LATER.iter().any(|(n, _)| *n == name);
		// TypeScript reports early errors from its binder and checker, redeclarations say
		if (failed && !later && error_line(&source, &answer) < first_line) || (!failed && grammar_error) {
			let what = if failed {
				answer[..answer.len().min(160)].to_owned()
			} else {
				format!(
					"parses, baseline says {}",
					codes
						.iter()
						.filter(|c| c.starts_with('1'))
						.cloned()
						.collect::<Vec<_>>()
						.join(",")
				)
			};
			wrong.push(format!("{}: {what}", file.strip_prefix(&root).unwrap().display()));
		}
	}
	eprintln!("{left_out} cases left out");
	eprintln!("{counted} cases");
	assert!(wrong.is_empty(), "{} disagree:\n{}", wrong.len(), wrong.join("\n"));
}
