//! The JavaScript inside a component: read by the parser into the walker's tree, at the cursor
//! or over a script's content, and the identifiers the walker reads itself.

use super::Walker;
use crate::ast::{List, NodeId, NodeKind};
use crate::error::{Code, SyntaxError};
use crate::parser::scan::{find, find_pair, is_space};
use crate::parser::unicode::{is_id_continue, is_id_start};
use crate::parser::Result;
use crate::parser::reader::Read;

/// Whether the component is TypeScript: a script tag says `lang="ts"`.
pub(crate) fn typescript(src: &str) -> bool {
	tag_carries(src, "script", &[("lang", Some("ts"))])
}

/// Where the tag ends: the first `>` outside quotes, or the end.
fn tag_end(after: &str) -> usize {
	let mut quote = None;
	for (i, c) in after.char_indices() {
		match quote {
			Some(q) if c == q => quote = None,
			Some(_) => {}
			None if c == '"' || c == '\'' => quote = Some(c),
			None if c == '>' => return i,
			None => {}
		}
	}
	after.len()
}

/// Whether a `<name` tag in `src`, outside HTML comments, carries one of `wanted`: an attribute,
/// with the text value it needs, if any.
pub(crate) fn tag_carries(src: &str, name: &str, wanted: &[(&str, Option<&str>)]) -> bool {
	if wanted.is_empty() {
		return false;
	}
	// stopping at every `<` took 1.22 ms a pass over Svelte's tests, the lexer's scan for `<` 0.64, this 0.52
	let (bytes, first) = (src.as_bytes(), name.as_bytes().first().copied());
	let mut at = 0;
	loop {
		at = match first {
			Some(first) => find_pair(bytes, at, b'<', [b'!', first]),
			None => find(bytes, at, *b"<", false),
		};
		if at >= src.len() {
			return false;
		}
		let rest = &src[at + 1..];
		if let Some(after) = rest.strip_prefix("!--") {
			let Some(j) = after.find("-->") else {
				return false;
			};
			at = src.len() - after.len() + j + 3;
			continue;
		}
		let Some(after) = rest.strip_prefix(name).filter(|after| after.starts_with(is_space)) else {
			at += 1;
			continue;
		};
		let tag_end = tag_end(after);
		let mut attributes = after[..tag_end].trim_start_matches(is_space);
		while !attributes.is_empty() {
			let name_len = attributes
				.find(|c: char| is_space(c) || c == '=' || c == '/')
				.unwrap_or(attributes.len());
			let name = &attributes[..name_len];
			attributes = attributes[name_len..].trim_start_matches(is_space);
			let mut value = None;
			if let Some(after) = attributes.strip_prefix('=') {
				let after = after.trim_start_matches(is_space);
				let (text, len) = match after.chars().next() {
					Some(q @ ('"' | '\'')) => {
						let close = after[1..].find(q).unwrap_or(after.len() - 1);
						(&after[1..1 + close], (1 + close + 1).min(after.len()))
					}
					_ => {
						let len = after.find(is_space).unwrap_or(after.len());
						(&after[..len], len)
					}
				};
				value = Some(text);
				attributes = after[len..].trim_start_matches(is_space);
			} else if name.is_empty() {
				let mut chars = attributes.chars();
				chars.next();
				attributes = chars.as_str();
			}
			if wanted
				.iter()
				.any(|&(attribute, wanted)| name == attribute && wanted.is_none_or(|w| value == Some(w)))
			{
				return true;
			}
		}
		at = src.len() - after.len() + tag_end;
	}
}

/// Whether a variable can be read by this name: `eval` and `arguments` can, though neither can be declared.
pub(crate) fn names_variable(name: &str) -> bool {
	let mut chars = name.chars();
	chars.next().is_some_and(is_id_start)
		&& chars.all(is_id_continue)
		&& (!reserved(name) && name != "await" || matches!(name, "eval" | "arguments"))
}

/// A word that cannot name a binding.
pub(crate) fn reserved(word: &str) -> bool {
	use crate::parser::word::{ARGUMENTS, ENUM, EVAL, KEYWORD, STRICT, flags};
	flags(word) & (KEYWORD | STRICT | ENUM | EVAL | ARGUMENTS) != 0
}

impl<'a> Walker<'a> {
	/// One expression read strictly, so that recovery cannot stand in for what is not one, and
	/// taken back unless `keep` says it ended where it should.
	pub(super) fn trial(&mut self, stop: &'static str, keep: impl FnOnce(&mut Self) -> bool) -> Option<NodeId> {
		let (start, comments, mark) = (self.at, self.reader.comments().len(), self.tree().mark());
		let read = self.reader.expression(start, stop, true);
		if let Ok(root) = self.moved(read)
			&& keep(self)
		{
			return Some(root);
		}
		self.at = start;
		self.reader.comments().truncate(comments);
		self.ast().truncate(mark);
		None
	}

	/// What the parser read at the cursor, which moves past it. JavaScript that fails at the end
	/// of the input ran into it, which Svelte says as `unexpected_eof`.
	fn moved<T>(&mut self, (read, end, stopped): Read<T>) -> Result<T> {
		self.stopped = stopped;
		let root = read.map_err(|error| {
			if error.pos == self.len() && error.code.sentence().is_some() {
				self.error(error.pos, error.pos, Code::UnexpectedEof, &[])
			} else {
				error
			}
		})?;
		self.at = end;
		Ok(root)
	}

	/// The expression at the cursor, or a pattern when `pattern` says so, up to one of `stop`.
	pub(super) fn js(&mut self, pattern: bool, stop: &'static str) -> Result<NodeId> {
		let read = if pattern {
			self.reader.pattern(self.at, stop)
		} else {
			self.reader.expression(self.at, stop, false)
		};
		self.moved(read)
	}

	pub(super) fn statement(&mut self) -> Result<NodeId> {
		let read = self.reader.statement(self.at);
		self.moved(read)
	}

	pub(super) fn params(&mut self) -> Result<List> {
		let read = self.reader.params(self.at);
		self.moved(read)
	}

	pub(super) fn type_parameters(&mut self) -> Result<NodeId> {
		let read = self.reader.type_parameters(self.at);
		self.moved(read)
	}

	/// The script from `start` to `end`.
	pub(super) fn program(&mut self, start: u32, end: u32) -> Result<NodeId> {
		self.reader.program(start, end, true)
	}

	/// An empty identifier standing where one could not be read.
	pub(super) fn placeholder(&mut self, start: u32, end: u32) -> NodeId {
		let name = self.intern("");
		self.ast().add(NodeKind::Identifier { name }, start, end)
	}

	/// An identifier the walker reads itself, as a node.
	pub(super) fn identifier(&mut self) -> Result<NodeId> {
		self.identifier_or(self.at, Code::ExpectedIdentifier)
	}

	/// An identifier, or `missing` at `at` when none stands at the cursor.
	pub(super) fn identifier_or(&mut self, at: u32, missing: Code) -> Result<NodeId> {
		let start = self.at;
		match self.char() {
			Some(c) if is_id_start(c) => self.at += c.len_utf8() as u32,
			_ => {
				// under recovery an empty identifier stands where one was expected
				self.report_at(at, at, missing, &[])?;
				return Ok(self.placeholder(start, start));
			}
		}
		while let Some(c) = self.char() {
			if !is_id_continue(c) {
				break;
			}
			self.at += c.len_utf8() as u32;
		}
		let end = self.at;
		let word = &self.src[start as usize..end as usize];
		if reserved(word) || word == "await" {
			self.report_at(start, start, Code::UnexpectedReservedWord, &[word])?;
		}
		let name = self.intern(word);
		Ok(self.ast().add(NodeKind::Identifier { name }, start, end))
	}

	/// The expression one reads in `{expression}`.
	pub(super) fn expression_of(&mut self, stop: &'static str) -> Result<NodeId> {
		self.js(false, stop)
	}

	/// An expression that is part of what a tag declares or names, a `{@const}`'s value or a `{@debug}`'s
	/// names, and not the expression of a tag, a block, an attribute or a directive, the ones Svelte
	/// asks about parentheses of: it carries no mark, as a `{const}`'s value, read as a statement, has none.
	pub(super) fn unmarked(&mut self, stop: &'static str) -> Result<NodeId> {
		let before = self.tree().nodes.len();
		let read = self.expression_of(stop);
		self.ast().parenthesized.truncate(before);
		read
	}

	pub(super) fn pattern(&mut self, stop: &'static str) -> Result<NodeId> {
		let start = self.at;
		self.js(true, stop).map_err(|error| self.pattern_error(start, error))
	}

	/// What Svelte says of what stands at `start` for a pattern, before any of its JavaScript is
	/// read: a reserved word, or something no pattern starts with.
	#[cold]
	fn pattern_error(&mut self, start: u32, error: Box<SyntaxError>) -> Box<SyntaxError> {
		let src = self.src;
		let rest = &src[start as usize..];
		match rest.chars().next() {
			Some(c) if is_id_start(c) => {
				let word = &rest[..rest.find(|c: char| !is_id_continue(c)).unwrap_or(rest.len())];
				if reserved(word) || word == "await" {
					return self.error(start, start, Code::UnexpectedReservedWord, &[word]);
				}
				error
			}
			Some('{' | '[') => error,
			_ => self.error(start, start, Code::ExpectedPattern, &[]),
		}
	}
}
