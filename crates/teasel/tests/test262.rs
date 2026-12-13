//! tc39/test262-parser-tests, every file read as a module: everything under pass and
//! pass-explicit parses, everything under fail and early does not. The suite reads a file as a
//! script unless its name says module, and `test262.scripts` lists the ones whose verdict that
//! decides, under what a module makes of each. The suite is cloned next to this file with
//! `git clone --depth 1 https://github.com/tc39/test262-parser-tests tests/test262-parser-tests`;
//! without it both tests are skipped.
//!
//! `test262.hashes` pins the whole answer for every file that parses, comments and scopes
//! included, so any change to a tree fails here naming the file; `UPDATE=1` rewrites the pins
//! once the change is meant.

use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use teasel::estree::parse;
use teasel::{Entry, Options, parse_at};

/// Where the suite predates the language: class fields (ES2022) and a catch parameter declared
/// again by the `var` of a for-of (Annex B.3.4).
const SUPERSEDED: &[&str] = &[
	"fail/98204d734f8c72b3.js",
	"fail/ef81b93cf9bdb4ec.js",
	"early/0f5f47108da5c34e.js",
];

/// The files whose verdict is the suite's only for a script.
fn scripts() -> HashSet<String> {
	let list = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/test262.scripts");
	fs::read_to_string(list)
		.unwrap()
		.lines()
		.filter(|line| !line.starts_with('#'))
		.map(str::to_owned)
		.collect()
}

fn suite() -> Option<PathBuf> {
	let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/test262-parser-tests");
	if root.exists() {
		Some(root)
	} else {
		eprintln!("skipped: no tests/test262-parser-tests");
		None
	}
}

/// The files of a directory of the suite, sorted, each with its source.
fn files(root: &Path, dir: &str) -> Vec<(String, String)> {
	let mut names: Vec<String> = fs::read_dir(root.join(dir))
		.unwrap()
		.map(|entry| entry.unwrap().file_name().into_string().unwrap())
		.collect();
	names.sort();
	names
		.into_iter()
		.map(|name| {
			let source = String::from_utf8_lossy(&fs::read(root.join(dir).join(&name)).unwrap()).into_owned();
			(format!("{dir}/{name}"), source)
		})
		.collect()
}

#[test]
fn verdicts() {
	let Some(root) = suite() else { return };
	let scripts = scripts();
	let mut wrong = Vec::new();
	for dir in ["pass", "pass-explicit", "fail", "early"] {
		for (path, source) in files(&root, dir) {
			let parses = parse_at(&source, 0, Entry::Program, Options(0), "").1.is_ok();
			let other = SUPERSEDED.contains(&path.as_str()) || scripts.contains(&path);
			if parses != dir.starts_with("pass") && !other {
				wrong.push(path);
			} else if parses == dir.starts_with("pass") && other {
				wrong.push(format!("{path} has the suite's verdict"));
			}
		}
	}
	assert!(wrong.is_empty(), "{}", wrong.join("\n"));
}

/// FNV-1a over the answer's bytes: no dependency, and a change anywhere in the tree shows.
fn hash(text: &str) -> u64 {
	text.bytes().fold(0xcbf29ce484222325u64, |h, b| {
		(h ^ u64::from(b)).wrapping_mul(0x100000001b3)
	})
}

#[test]
fn pinned_answers() {
	let Some(root) = suite() else { return };
	let pins = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/test262.hashes");
	let scripts = scripts();
	let mut lines = Vec::new();
	for dir in ["pass", "pass-explicit"] {
		for (path, source) in files(&root, dir) {
			if !scripts.contains(&path) {
				lines.push(format!(
					"{path} {:016x}",
					hash(&parse(&source, Entry::Program, 0, Options(0)))
				));
			}
		}
	}
	let now = lines.join("\n") + "\n";
	if std::env::var_os("UPDATE").is_some() {
		fs::write(&pins, &now).unwrap();
		return;
	}
	let pinned = fs::read_to_string(&pins).unwrap_or_else(|_| panic!("no {}: run with UPDATE=1", pins.display()));
	let changed: Vec<&str> = now
		.lines()
		.zip(pinned.lines().chain(std::iter::repeat("")))
		.filter(|(a, b)| a != b)
		.map(|(a, _)| a.split(' ').next().unwrap())
		.collect();
	assert!(
		changed.is_empty(),
		"answers changed for:\n{}\nrun with UPDATE=1 once the change is meant",
		changed.join("\n")
	);
}
