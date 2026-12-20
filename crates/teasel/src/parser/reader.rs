//! The reader: a source's parser, opened once, its cursor moved by every read of the source. The
//! engine reads a module with it, the Svelte walker each piece of JavaScript in a component. With
//! the host's stop tokens, the bracket counts they and recovery read, and recovery itself.

use super::checks::SCOPE_TOP;
use super::parse::{Ctx, Parser, Scratch};
use super::{ESCAPED, Kind, Lexer, Token};
use crate::ast::{Ast, Comment, List, NodeId, NodeKind};
use crate::error::{Code, SyntaxError};
use crate::parser::{Options, Result};

/// The parser's buffers, kept by the tree between parses.
#[derive(Default)]
pub struct Spare(pub Option<Box<Scratch>>);

impl std::fmt::Debug for Spare {
	fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
		f.write_str("Spare")
	}
}

/// What a read gives: its root, the offset after everything it consumed, and whether it ended at
/// one of the host's stops.
pub(crate) type Read<T> = (Result<T>, u32, bool);

/// A source's parser, reading JavaScript, or TypeScript when the options say so.
pub(crate) enum Reader<'a> {
	Js(Parser<'a, false>),
	Ts(Parser<'a, true>),
}

/// `$body` with `$parser` the reader's parser, whichever language it reads.
macro_rules! each {
	($reader:expr, $parser:ident => $body:expr) => {
		match $reader {
			Reader::Js($parser) => $body,
			Reader::Ts($parser) => $body,
		}
	};
}

impl<'a> Reader<'a> {
	/// A reader of `src` writing into `ast`, nothing read: the tree's comments and buffers are its
	/// own until it closes.
	pub(crate) fn open(src: &'a str, options: Options, ast: &'a mut Ast) -> Self {
		if options.has(Options::TYPESCRIPT) {
			Reader::Ts(Parser::open(src, options, ast))
		} else {
			Reader::Js(Parser::open(src, options, ast))
		}
	}

	pub(crate) fn close(self) {
		each!(self, parser => parser.close())
	}

	pub(crate) fn ast(&mut self) -> &mut Ast {
		each!(self, parser => parser.ast)
	}

	pub(crate) fn tree(&self) -> &Ast {
		each!(self, parser => parser.ast)
	}

	/// Where the last token read ends.
	pub(crate) fn last_end(&self) -> u32 {
		each!(self, parser => parser.prev_end)
	}

	/// The comments read so far.
	pub(crate) fn comments(&mut self) -> &mut Vec<Comment> {
		each!(self, parser => &mut parser.lexer.comments)
	}

	/// The text from `start` to `end` as a program: a module, or a script of a component, whose
	/// markup may declare what it exports.
	pub(crate) fn program(&mut self, start: u32, end: u32, script: bool) -> Result<NodeId> {
		each!(self, parser => parser.program(start, end, script))
	}

	/// The expression at `at`. It ends where its grammar does, or at one of `stop`, the host's
	/// tokens separated by spaces, read outside every bracket the expression opened where it could
	/// end (TypeScript may read one as its own, see `Parser::reads_stop`). `strict`: an error ends
	/// the read whatever the options say, as a read the host may take back needs.
	pub(crate) fn expression(&mut self, at: u32, stop: &'a str, strict: bool) -> Read<NodeId> {
		each!(self, parser => parser.read(at, stop, strict, Parser::expression_root, Parser::stand_in))
	}

	/// An assignment target at `at`, as `expression` reads one.
	pub(crate) fn pattern(&mut self, at: u32, stop: &'a str) -> Read<NodeId> {
		each!(self, parser => parser.read(at, stop, false, Parser::pattern_root, Parser::stand_in))
	}

	/// A statement at `at`, as `expression` reads one, up to the `}` that closes its tag.
	pub(crate) fn statement(&mut self, at: u32) -> Read<NodeId> {
		each!(self, parser => parser.read(at, "}", false, Parser::statement_root, Parser::stand_in))
	}

	/// A parenthesized parameter list at `at`, as `expression` reads one, up to the `}` that
	/// closes its block: its patterns.
	pub(crate) fn params(&mut self, at: u32) -> Read<List> {
		each!(self, parser => parser.read(at, "}", false, Parser::params_root, |_, _| List::EMPTY))
	}

	/// TypeScript's type parameters at `at`, as `expression` reads them; in JavaScript an error.
	pub(crate) fn type_parameters(&mut self, at: u32) -> Read<NodeId> {
		each!(self, parser => parser.read(at, "", false, Parser::type_parameters_root, Parser::stand_in))
	}
}

/// The bracket a kind opens, 1 to 3 (a template's `${` is a brace), or closes, 5 to 7.
static BRACKET: [u8; 256] = {
	let mut table = [0u8; 256];
	table[Kind::ParenL as usize] = 1;
	table[Kind::BracketL as usize] = 2;
	table[Kind::BraceL as usize] = 3;
	table[Kind::TemplateHead as usize] = 3;
	table[Kind::ParenR as usize] = 5;
	table[Kind::BracketR as usize] = 6;
	table[Kind::BraceR as usize] = 7;
	table
};

/// What the parser held when an error was met: under recovery the read goes on from there.
#[derive(Clone, Copy)]
pub(super) struct Met {
	tok: Token,
	prev_end: u32,
	yield_pos: u32,
	await_pos: u32,
	in_type: bool,
	brackets: Brackets,
	/// Where the lexer stood: after the token at the cursor, or inside a token it gave up on.
	lexed: u32,
}

impl Default for Met {
	fn default() -> Self {
		Met {
			tok: Token {
				start: 0,
				end: 0,
				kind: Kind::Eof,
				flags: 0,
			},
			prev_end: 0,
			yield_pos: 0,
			await_pos: 0,
			in_type: false,
			brackets: Brackets::default(),
			lexed: 0,
		}
	}
}

/// The bracket counts and what they say of the token at the cursor.
#[derive(Clone, Copy, Default)]
pub(super) struct Brackets {
	nest: u32,
	open: [u32; 3],
	unmatched: bool,
	stop_hit: bool,
}

impl Scratch {
	/// The tables of the host's stops, `stop` separated by spaces.
	#[inline(never)]
	fn stops(&mut self, stop: &str) {
		self.stop_ranges.clear();
		self.stop_firsts = [0; 4];
		self.stop_assertion = false;
		for word in stop.split_ascii_whitespace() {
			let range = stop.substr_range(word).unwrap();
			self.stop_ranges.push((range.start as u32, range.end as u32, word.starts_with(super::unicode::is_id_start)));
			let first = word.as_bytes()[0];
			self.stop_firsts[first as usize >> 6] |= 1 << (first & 63);
			self.stop_assertion |= word == "as" || word == "satisfies";
		}
	}
}

impl<'a, const TS: bool> Parser<'a, TS> {
	/// A parser of `src` writing into `ast`, nothing read.
	#[inline(never)]
	fn open(src: &'a str, options: Options, ast: &'a mut Ast) -> Self {
		let mut scratch = ast.spare.0.take().unwrap_or_default();
		// the stops of the parse before
		scratch.stops("");
		let mut lexer = Lexer::new(src, true);
		lexer.comments = std::mem::take(&mut ast.comments);
		lexer.at_sign = TS;
		let at = Token {
			start: 0,
			end: 0,
			kind: Kind::Eof,
			flags: 0,
		};
		Parser {
			src,
			lexer,
			tok: at,
			prev_end: 0,
			ast,
			scratch,
			arrow_at: u32::MAX,
			yield_pos: 0,
			await_pos: 0,
			bare_arrow: false,
			covering: false,
			lists_forgotten: false,
			ctx: Ctx {
				can_await: true,
				..Ctx::default()
			},
			depth: 0,
			error: false,
			err: None,
			err_at: 0,
			err_first: false,
			in_type: false,
			modifiers_ok: false,
			options,
			recover: false,
			speculating: 0,
			track: false,
			stops: "",
			nest: 0,
			open: [0; 3],
			unmatched: false,
			stop_hit: false,
			stop_word_at: None,
			forced_stop: None,
			tree_limit: 16 * src.len() + 256,
			liberal_at: u32::MAX,
			pattern_host: false,
			reads_program: false,
		}
	}

	/// The comments and the buffers back in the tree.
	fn close(self) {
		self.ast.comments = self.lexer.comments;
		self.ast.spare.0 = Some(self.scratch);
	}

	/// The text the parser reads, from the start of the source: more nodes than its limit is a read
	/// that stopped consuming input.
	fn narrow(&mut self, src: &'a str) {
		self.src = src;
		self.lexer.src = src;
		self.tree_limit = 16 * src.len() + 256;
	}

	/// The cursor at `at` and the first token read there, for a read of its own that ends at one of
	/// `stop`: nothing a read before left behind is kept.
	fn begin(&mut self, at: u32, stop: &'a str, recover: bool) {
		// a walker asks with a few short texts, the same one many times in a row
		if stop != self.stops {
			self.scratch.stops(stop);
			self.stops = stop;
		}
		self.lexer.start(at as usize);
		self.lexer.recover = recover;
		self.recover = recover;
		self.track = false;
		self.yield_pos = 0;
		self.await_pos = 0;
		self.bare_arrow = false;
		self.arrow_at = u32::MAX;
		self.covering = false;
		self.lists_forgotten = false;
		self.ctx = Ctx {
			can_await: true,
			..Ctx::default()
		};
		self.depth = 0;
		self.error = false;
		self.err = None;
		self.err_first = false;
		self.in_type = false;
		self.modifiers_ok = false;
		self.speculating = 0;
		self.set_brackets(Brackets::default());
		self.stop_word_at = None;
		self.forced_stop = None;
		self.liberal_at = u32::MAX;
		self.pattern_host = false;
		self.reads_program = false;
		self.scratch.items.clear();
		self.scratch.checks.clear();
		if TS {
			self.scratch.ts.clear();
		}
		let before = Token {
			start: at,
			end: at,
			kind: Kind::Eof,
			flags: 0,
		};
		self.tok = before;
		// read by a copy of the lexer of its own here, the WebAssembly module was 6.6 KB larger and
		// the add-on 5.6 KB (2026-12-13)
		self.bump(true);
		if recover || !(stop.is_empty() || stop == "}") {
			self.track = true;
			// the host's token first: nothing to read, which is the host's to report
			self.tracked(before, true);
		}
	}

	/// The error a failed strict read ends with.
	fn failure<T>(&mut self) -> Result<T> {
		if self.recover && self.error {
			// the cursor back where the error was met: what follows is skipped from there
			return Err(Box::new(self.caught()));
		}
		let error = self.take_error().expect("a failed read has its error");
		self.error = false;
		Err(Box::new(error))
	}

	/// Whether the read failed: the grammar met an error, the lexer did, or a keyword written
	/// with an escape was read as that keyword.
	fn read_failed(&self) -> bool {
		self.error
			|| self.lexer.error.is_some()
			|| self
				.lexer
				.escaped_keyword
				.is_some_and(|(start, _)| start < self.prev_end)
	}

	#[inline(never)]
	fn program(&mut self, start: u32, end: u32, script: bool) -> Result<NodeId> {
		let whole = self.src;
		self.narrow(&whole[..end as usize]);
		self.begin(start, "", self.options.has(Options::ERROR_RECOVERY));
		self.reads_program = true;
		let program = match self.program_from(start, script) {
			Some(program) => Ok(program),
			None => self.failure(),
		};
		self.narrow(whole);
		program
	}

	/// What `root` reads at `at`, in a scope of its own; under recovery, a read that failed is
	/// skipped and what `stand_in` makes at `at` takes its place.
	// inlined into each kind of read, the WebAssembly module was 4 KB larger (2026-12-13)
	#[inline(never)]
	fn read<T>(
		&mut self,
		at: u32,
		stop: &'a str,
		strict: bool,
		root: fn(&mut Self) -> T,
		stand_in: fn(&mut Self, u32) -> T,
	) -> Read<T> {
		self.begin(at, stop, !strict && self.options.has(Options::ERROR_RECOVERY));
		// counted and tested at each token like the other stops, a lone `}` took 2 to 4% of a
		// component's parse: every read's grammar ends at it, and only first is it the host's
		if !self.track && self.tok.kind == Kind::BraceR && !self.stops.is_empty() {
			self.stop_here();
		}
		self.enter_scope(SCOPE_TOP);
		let node = root(self);
		let read = match self.read_failed() {
			false => Ok(node),
			true => match self.failure() {
				Err(error) if self.recovering() => {
					self.skip_to_end();
					self.prev_end = self.prev_end.max(error.pos);
					Ok(stand_in(self, at))
				}
				failed => failed,
			},
		};
		let stopped = read.is_ok() && self.stopped();
		(read, self.consumed_end(), stopped)
	}

	/// An empty identifier from `at` over what a failed read consumed.
	fn stand_in(&mut self, at: u32) -> NodeId {
		let name = self.ast.strings.intern("");
		let end = self.consumed_end().max(at);
		self.ast.add(NodeKind::Identifier { name }, at, end)
	}

	fn expression_root(&mut self) -> NodeId {
		let first = self.tok.start;
		// only a word TypeScript reads too can make the read be read again
		let before = (TS && self.scratch.stop_assertion).then(|| self.snapshot());
		let mut root = self.sequence();
		if let (Some(at), Some(before)) = (self.stop_word_at.take(), before) {
			// a word both the host and TypeScript read is the host's at its last use
			self.restore(before);
			self.forced_stop = Some(at);
			root = self.sequence();
		}
		// a node's span starts at its first token unless parentheses stand around all of it. Marking
		// every node written in parentheses sent each to the decoder's interpreter: 5 to 7% of an
		// erasing parse of sheer-ui, 2% of a plain one (2026-12-13)
		if !self.read_failed() {
			let mut left = root;
			let mut around = self.ast.node(root).start > first;
			// erasing, the root is what its wrappers leave. A wrapper shares an edge with what it
			// wraps unless parentheses stand between them
			if TS && self.options.has(Options::ERASE) {
				while let Some(inner) = self.ast.wrapped(left) {
					let (outer, within) = (self.ast.node(left), self.ast.node(inner));
					around |= within.start > outer.start && within.end < outer.end;
					left = inner;
				}
			}
			if around {
				self.ast.set_parenthesized(left);
			}
		}
		root
	}

	fn statement_root(&mut self) -> NodeId {
		self.statement(0)
	}

	fn type_parameters_root(&mut self) -> NodeId {
		if TS {
			self.parse_type_parameters(super::ts::TypeParameterModifiers::Const)
		} else {
			self.raise(self.tok.start, Code::NotTypescript)
		}
	}

	/// An assignment target on its own: an identifier or a destructuring pattern, as it would
	/// appear on the left of `=`.
	fn pattern_root(&mut self) -> NodeId {
		self.pattern_host = true;
		let pattern = self.binding_atom(&mut super::checks::Bound::new(super::checks::Binding::None));
		if self.error {
			return pattern;
		}
		self.check_lval_pattern(pattern, super::checks::Binding::None);
		if TS && !self.error && self.tok.kind == Kind::Colon {
			let annotation = self.parse_type_annotation(true, None);
			if !self.error {
				self.ast.extras.entry(pattern).type_annotation = Some(annotation);
				self.ast.node_mut(pattern).end = self.ast.node(annotation).end;
			}
		}
		pattern
	}

	/// A parenthesized parameter list on its own, read as an arrow function's would be, in the
	/// enclosing scope.
	fn params_root(&mut self) -> List {
		self.pattern_host = true;
		let outer = (self.yield_pos, self.await_pos);
		// a binding follows: no regular expression starts there
		self.expect(Kind::ParenL, false);
		if self.error {
			return List::EMPTY;
		}
		let base = self.scratch.items.len();
		let mut bound = super::checks::Bound::new(super::checks::Binding::None);
		self.binding_items(Kind::ParenR, false, &mut bound);
		if self.error {
			self.scratch.items.truncate(base);
			return List::EMPTY;
		}
		self.check_arrow_head(outer, bound.this);
		self.enter_scope(super::checks::function_flags(false, false) | super::checks::SCOPE_ARROW);
		let list = self.list(base);
		self.check_params(list);
		list
	}

	// ── stops and brackets

	pub(super) fn brackets(&self) -> Brackets {
		Brackets {
			nest: self.nest,
			open: self.open,
			unmatched: self.unmatched,
			stop_hit: self.stop_hit,
		}
	}

	pub(super) fn set_brackets(&mut self, b: Brackets) {
		self.nest = b.nest;
		self.open = b.open;
		self.unmatched = b.unmatched;
		self.stop_hit = b.stop_hit;
	}

	/// The token at the cursor, just read after `prev`, counted: the bracket it opens or closes,
	/// whether it is one of the host's, and the read ended there when it is and `prev` ended an
	/// operand (`first`: nothing was read before it).
	pub(super) fn tracked(&mut self, prev: Token, first: bool) {
		// no word with an escape before it, the tree within its limit, and no host's stop
		// starts with the token's first byte: the brackets alone, as the slow path counts them
		if !first
			&& prev.flags & ESCAPED == 0
			&& self.ast.nodes.len() <= self.tree_limit
			&& (self.stops.is_empty() || self.tok.kind == Kind::Eof || !self.starts_a_stop(self.tok))
		{
			self.unmatched = false;
			self.stop_hit = false;
			match BRACKET[self.tok.kind as usize] {
				0 => {}
				b @ 1..=3 => self.open_bracket(b as usize - 1),
				b => {
					let kind = b as usize - 5;
					self.unmatched = self.open[kind] == 0;
					if !self.unmatched {
						self.open[kind] -= 1;
						self.nest -= 1;
					}
				}
			}
			return;
		}
		self.tracked_slow(prev, first);
	}

	#[inline(never)]
	fn tracked_slow(&mut self, prev: Token, first: bool) {
		// a keyword spelled with an escape, read as that keyword, is an error where it stood
		if self.recover
			&& prev.flags & ESCAPED != 0
			&& prev.kind.is_keyword()
			&& std::mem::replace(&mut self.liberal_at, u32::MAX) != prev.start
			&& !self.error
		{
			let (tok, prev_end) = (self.tok, self.prev_end);
			let escaped = |p: &mut Self| {
				let word = p.scratch.values.word(p.src, prev.start as usize, prev.end as usize);
				let arg = p.ast.strings.intern(word);
				SyntaxError::new(prev.start, Code::EscapeInKeyword).to(prev.end).arg(arg)
			};
			if !self.softly(escaped) {
				return;
			}
			(self.tok, self.prev_end) = (tok, prev_end);
		}
		self.unmatched = false;
		let t = self.tok;
		if self.ast.nodes.len() > self.tree_limit && !self.error {
			self.raise(t.start, Code::TreeSize);
			return;
		}
		if t.kind == Kind::Eof {
			self.stop_hit = false;
			return;
		}
		let closes = match t.kind {
			Kind::ParenR => Some(0),
			Kind::BracketR => Some(1),
			Kind::BraceR => Some(2),
			_ => None,
		};
		let outside = closes.map_or(self.nest == 0, |kind| self.open[kind] == 0);
		self.stop_hit = outside && !self.stops.is_empty() && self.starts_a_stop(t) && self.stops_at(t);
		match t.kind {
			Kind::ParenL => self.open_bracket(0),
			Kind::BracketL => self.open_bracket(1),
			Kind::BraceL | Kind::TemplateHead => self.open_bracket(2),
			_ => {}
		}
		if let Some(kind) = closes {
			self.unmatched = self.open[kind] == 0;
			if !self.unmatched {
				self.open[kind] -= 1;
				self.nest -= 1;
			}
		}
		// a word the host stops at is an identifier where the read starts, as it is to Svelte
		if ((first && t.kind != Kind::Ident) || self.ends_operand(prev)) && self.stop_hit && !(TS && self.reads_stop()) {
			self.stop_here();
		}
	}

	/// A template's chunk read after the `}` that closed its expression: one that ends in `${`
	/// opens a brace as the head did.
	pub(super) fn tracked_chunk(&mut self, chunk: Token) {
		if self.track && chunk.kind == Kind::TemplateMiddle {
			self.open_bracket(2);
		}
	}

	/// The token at the cursor is given back, the one before it at the cursor again: what it
	/// opened or closed is not.
	pub(super) fn untrack(&mut self) {
		if !self.track {
			return;
		}
		match self.tok.kind {
			Kind::ParenL => self.shut(0),
			Kind::BracketL => self.shut(1),
			Kind::BraceL | Kind::TemplateHead => self.shut(2),
			Kind::ParenR if !self.unmatched => self.open_bracket(0),
			Kind::BracketR if !self.unmatched => self.open_bracket(1),
			Kind::BraceR if !self.unmatched => self.open_bracket(2),
			_ => {}
		}
		self.unmatched = false;
		self.stop_hit = false;
	}

	fn open_bracket(&mut self, kind: usize) {
		self.open[kind] += 1;
		self.nest += 1;
	}

	fn shut(&mut self, kind: usize) {
		self.open[kind] -= 1;
		self.nest -= 1;
	}

	/// Whether an expression could end after `t`: it is an operand or closes one.
	fn ends_operand(&mut self, t: Token) -> bool {
		match t.kind {
			// a keyword written with an escape is that keyword here
			Kind::Ident if t.flags & ESCAPED != 0 => {
				let word = self.scratch.values.word(self.src, t.start as usize, t.end as usize);
				matches!(
					super::keyword_spelled(word.as_bytes()),
					Kind::Ident | Kind::This | Kind::Null | Kind::True | Kind::False | Kind::Super
				)
			}
			Kind::Ident | Kind::PrivateName | Kind::Number | Kind::BigInt | Kind::String | Kind::RegExp => true,
			Kind::ParenR | Kind::BracketR | Kind::BraceR | Kind::PlusPlus | Kind::MinusMinus => true,
			Kind::This | Kind::Null | Kind::True | Kind::False | Kind::Super => true,
			_ => false,
		}
	}

	/// Whether a stop starts with the byte `t` starts with: most tokens start with none.
	fn starts_a_stop(&self, t: Token) -> bool {
		let first = self.src.as_bytes()[t.start as usize];
		self.scratch.stop_firsts[first as usize >> 6] >> (first & 63) & 1 != 0
	}

	/// A word stop is the token's text; a punctuation stop is what the source continues with.
	#[inline(never)]
	fn stops_at(&self, t: Token) -> bool {
		let word = (t.kind == Kind::Ident || t.kind.is_keyword()) && t.flags & ESCAPED == 0;
		let literal = matches!(
			t.kind,
			Kind::Ident | Kind::PrivateName | Kind::Number | Kind::BigInt | Kind::String | Kind::RegExp
		) || t.kind.is_keyword();
		let text = &self.src[t.start as usize..t.end as usize];
		let rest = &self.src[t.start as usize..];
		self.scratch.stop_ranges.iter().any(|&(from, to, is_word)| {
			let stop = &self.stops[from as usize..to as usize];
			if is_word {
				word && text == stop
			} else {
				!literal && rest.starts_with(stop)
			}
		})
	}

	/// The token at the cursor was read again: whether it is the host's, as the counts stand.
	pub(super) fn restop(&mut self) {
		let t = self.tok;
		self.stop_hit =
			t.kind != Kind::Eof && self.nest == 0 && !self.stops.is_empty() && self.starts_a_stop(t) && self.stops_at(t);
	}

	/// Whether the token at the cursor, one of the host's stop tokens, is one TypeScript reads
	/// after an expression; it then decides where the host's syntax starts.
	pub(super) fn reads_stop(&self) -> bool {
		(self.is_word(b"as") || self.is_word(b"satisfies")) && self.forced_stop != Some(self.tok.start)
	}

	/// Ends the read when the token at the cursor is the host's.
	pub(super) fn stop_after_operand(&mut self) {
		if self.stop_hit && !(TS && self.reads_stop()) {
			self.stop_here();
		}
	}

	/// Ends the read at the token at the cursor: the host's own syntax starts there.
	pub(super) fn stop_here(&mut self) {
		let at = self.tok.start;
		self.lexer.rewind(at as usize);
		self.tok = Token {
			start: at,
			end: at,
			kind: Kind::Eof,
			flags: 0,
		};
	}

	/// Whether the read ended before the source did, at the host's own syntax.
	pub(crate) fn stopped(&self) -> bool {
		self.tok.kind == Kind::Eof && (self.tok.start as usize) < self.src.len()
	}

	/// The offset after the last token read, or after the comments that follow it before the
	/// next token: where a host embedding JavaScript resumes its own syntax.
	pub(crate) fn consumed_end(&self) -> u32 {
		match self.lexer.comments.last() {
			Some(comment) if comment.start >= self.prev_end => comment.end,
			_ => self.prev_end,
		}
	}

	// ── recovery

	pub(super) fn recovering(&self) -> bool {
		self.recover && self.speculating == 0
	}

	/// The cursor as it stands, kept for the recovery that will read on from it.
	pub(super) fn meet(&mut self) {
		self.scratch.met = Met {
			tok: self.tok,
			prev_end: self.prev_end,
			yield_pos: self.yield_pos,
			await_pos: self.await_pos,
			in_type: self.in_type,
			brackets: self.brackets(),
			lexed: self.lexer.pos() as u32,
		};
	}

	/// The error the read is unwinding from, taken: the cursor is back where it was met.
	fn caught(&mut self) -> SyntaxError {
		let error = self.err.take().expect("an error was met");
		self.error = false;
		self.err_first = false;
		let met = self.scratch.met;
		self.tok = met.tok;
		self.prev_end = met.prev_end;
		// what is read next starts where the lexer stood, and the token at the cursor ends there
		self.lexer.rewind(met.lexed as usize);
		if self.tok.kind != Kind::Eof {
			self.tok.end = met.lexed;
		}
		self.raw_backquote();
		(self.yield_pos, self.await_pos) = (met.yield_pos, met.await_pos);
		self.in_type = met.in_type;
		self.set_brackets(met.brackets);
		error
	}

	/// `error` ending as every error does: over the token at the cursor when it starts there.
	pub(super) fn ended(&self, error: SyntaxError) -> SyntaxError {
		let end = if error.pos == self.tok.start {
			self.tok_end()
		} else {
			error.pos
		};
		error.to(end)
	}

	pub(super) fn error_at(&self, pos: u32, code: Code) -> SyntaxError {
		self.ended(SyntaxError::new(pos, code))
	}

	pub(super) fn error_arg(&mut self, pos: u32, code: Code, arg: &str) -> SyntaxError {
		let arg = self.ast.strings.intern(arg);
		self.ended(SyntaxError::new(pos, code).arg(arg))
	}

	/// Whether the read goes on past an error, as it does under recovery. Otherwise `error` is
	/// the parse's, and the caller returns.
	pub(super) fn softly(&mut self, error: impl FnOnce(&mut Self) -> SyntaxError) -> bool {
		if self.error {
			return false;
		}
		if self.recovering() {
			return true;
		}
		let error = error(self);
		self.record(error);
		false
	}

	/// The template at the cursor, which the grammar does not take as one, is its backquote
	/// alone: a template is read only where the grammar reads one, and what stands in it is
	/// tokens otherwise.
	pub(super) fn raw_backquote(&mut self) {
		let t = self.tok;
		if !matches!(t.kind, Kind::Template | Kind::TemplateHead) || t.end == t.start + 1 {
			return;
		}
		if t.kind == Kind::TemplateHead && self.track && self.open[2] > 0 {
			self.shut(2);
		}
		self.lexer.rewind(t.start as usize + 1);
		self.tok = Token {
			start: t.start,
			end: t.start + 1,
			kind: Kind::Template,
			flags: t.flags & super::NEWLINE_BEFORE,
		};
	}

	/// A backquote read alone, where a template is read after all: the template from it.
	pub(super) fn whole_template(&mut self) {
		let t = self.tok;
		let mut token = self.lexer.again(t.start);
		token.flags |= t.flags & super::NEWLINE_BEFORE;
		self.tok = token;
		if token.kind == Kind::TemplateHead && self.track {
			self.open_bracket(2);
		}
	}

	/// What `fail` would raise, passed over under recovery: whether it was.
	pub(super) fn soft_unexpected(&mut self) -> bool {
		if self.error {
			return false;
		}
		if !self.recovering() {
			self.fail();
			return false;
		}
		self.raw_backquote();
		true
	}

	/// Where the grammar needs a token it does not have: under recovery an empty identifier of
	/// no width there.
	#[cold]
	#[inline(never)]
	pub(super) fn placeholder(&mut self) -> NodeId {
		if self.error {
			return NodeId::at(0);
		}
		if self.ast.nodes.len() > self.tree_limit {
			return self.raise(self.tok.start, Code::TreeSize);
		}
		if !self.soft_unexpected() {
			return NodeId::at(0);
		}
		let name = self.ast.strings.intern("");
		let at = self.tok.start;
		self.prev_end = at;
		self.ast.add(NodeKind::Identifier { name }, at, at)
	}

	/// An element of a list that consumed nothing under recovery would repeat forever: its token
	/// is skipped as unexpected. False when the read cannot go on.
	pub(super) fn ensure_progress(&mut self, at: u32) -> bool {
		if self.error {
			return false;
		}
		if self.recovering() && self.tok.start == at {
			if self.tok.kind == Kind::Eof {
				self.fail();
				return false;
			}
			self.soft_unexpected();
			self.bump(true);
		}
		!self.error
	}

	/// A statement of a list, under recovery: when it fails, what was read is skipped up to the
	/// next `;`, a line that starts with a keyword, or the bracket that closes the list.
	pub(super) fn statement_recovered(&mut self, place: u8) -> Option<NodeId> {
		if !self.recovering() {
			let statement = self.statement(place);
			return (!self.error).then_some(statement);
		}
		let mark = self.kept();
		let at = self.tok.start;
		let exported = self.scratch.checks.exports.len();
		let statement = self.statement(place);
		if !self.error {
			return Some(statement);
		}
		self.caught();
		self.unwind(mark);
		if place == 0 {
			self.scratch.checks.exports.truncate(exported);
		}
		let mut skipped = self.tok.start != at;
		loop {
			if matches!(self.tok.kind, Kind::Eof | Kind::BraceR) {
				break;
			}
			if self.tok.kind == Kind::Semi {
				self.bump(true);
				break;
			}
			if skipped && self.newline() && self.tok.kind.is_keyword() {
				break;
			}
			self.bump_raw();
			if self.error {
				break;
			}
			skipped = true;
		}
		None
	}

	/// The statements up to `close`, pushed, each recovered from when it fails.
	#[cold]
	#[inline(never)]
	pub(super) fn statements_recovering(&mut self, close: Kind, place: u8) {
		while self.tok.kind != close {
			if close == Kind::Eof && self.recovering() && self.unmatched {
				self.soft_unexpected();
				self.bump(true);
				continue;
			}
			let at = self.tok.start;
			if let Some(statement) = self.statement_recovered(place) {
				self.scratch.items.push(Some(statement));
			}
			if self.error || !self.ensure_progress(at) {
				return;
			}
		}
	}

	/// A program's body or a function's under recovery: the directive looked for ahead, then
	/// each statement recovered from.
	#[cold]
	#[inline(never)]
	pub(super) fn body_recovering(&mut self, close: Kind, place: u8, head: Option<super::stmt::Head>) {
		let base = self.scratch.items.len();
		if let Some(head) = head {
			let use_strict = !self.is_simple_param_list(head.params) && self.strict_directive();
			if self.error {
				return;
			}
			if use_strict {
				self.raise(head.start, Code::StrictDirectiveNonSimpleParams);
			} else {
				self.check_head(head);
			}
			if self.error {
				return;
			}
		}
		self.statements_recovering(close, place);
		if self.error {
			return;
		}
		self.adapt_directive_prologue(base);
	}

	/// Whether the body at the cursor opens with directives that hold `"use strict"`: read ahead
	/// and put back.
	fn strict_directive(&mut self) -> bool {
		if self.tok.kind != Kind::String {
			return false;
		}
		let snapshot = self.snapshot();
		self.speculating += 1;
		let mut found = false;
		while self.tok.kind == Kind::String {
			let (start, end) = (self.tok.start, self.tok.end);
			let statement = self.statement(1);
			if self.error {
				break;
			}
			let NodeKind::ExpressionStatement { expression, .. } = self.ast.node(statement).kind else {
				break;
			};
			let node = *self.ast.node(expression);
			if !matches!(node.kind, NodeKind::StringLiteral { .. }) || node.end != end {
				break;
			}
			// under recovery the string may be a lone quote, its range empty backwards
			if self.src.get(start as usize + 1..end as usize - 1) == Some("use strict") {
				found = true;
				break;
			}
		}
		self.speculating -= 1;
		self.restore(snapshot);
		found
	}

	/// The string statements a body opens with, from `base` of the scratch list, are directives.
	fn adapt_directive_prologue(&mut self, base: usize) {
		for i in base..self.scratch.items.len() {
			let statement = self.scratch.items[i].unwrap();
			let NodeKind::ExpressionStatement {
				expression,
				directive: None,
			} = self.ast.node(statement).kind
			else {
				break;
			};
			let bytes = self.src.as_bytes();
			let quoted = matches!(bytes.get(self.ast.node(statement).start as usize), Some(b'"' | b'\''));
			if !quoted || !matches!(self.ast.node(expression).kind, NodeKind::StringLiteral { .. }) {
				break;
			}
			let (start, end) = (self.ast.node(expression).start, self.ast.node(expression).end);
			// under recovery the string may end with the input, its quote never closed
			if end < start + 2 || bytes[end as usize - 1] != bytes[start as usize] {
				break;
			}
			let raw = &self.src[start as usize + 1..end as usize - 1];
			let directive = self.ast.strings.intern(raw);
			self.ast.node_mut(statement).kind = NodeKind::ExpressionStatement {
				expression,
				directive: Some(directive),
			};
		}
	}

	/// Skips to the end of the input, a stop token or a bracket nothing here opened.
	pub(super) fn skip_to_end(&mut self) {
		while self.tok.kind != Kind::Eof && !self.unmatched {
			self.bump_raw();
			if self.error {
				break;
			}
		}
	}
}
