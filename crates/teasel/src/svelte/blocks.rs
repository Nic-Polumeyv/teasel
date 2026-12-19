//! What starts with `{`: the markers, the blocks with their branches and bodies, and the tags.

use super::{Frame, Walker};
use crate::ast::{Ast, List, NodeId, NodeKind, VariableKind};
use crate::error::{Code, SyntaxError};
use crate::parser::scan::is_space;
use crate::parser::unicode::{is_id_continue, is_id_start};
use crate::parser::{Options, Result};

/// A construct that starts with `{`.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub(super) enum Construct {
	If,
	Each,
	Await,
	Key,
	Snippet,
	Html,
	Debug,
	Const,
	Render,
	Attach,
	Spread,
	Declaration,
	Expression,
}

impl Construct {
	pub(super) fn block(self) -> Option<Block> {
		Some(match self {
			Construct::If => Block::If,
			Construct::Each => Block::Each,
			Construct::Await => Block::Await,
			Construct::Key => Block::Key,
			Construct::Snippet => Block::Snippet,
			_ => return None,
		})
	}

	/// Whether it stands in content; the others stand among attributes.
	pub(super) fn in_content(self) -> bool {
		!matches!(self, Construct::Attach | Construct::Spread)
	}
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub(super) enum Which {
	Open,
	Branch(u8),
	Close,
}

/// A marker after its `{`: its parts, and whether whitespace must follow it.
struct Piece {
	construct: Construct,
	which: Which,
	parts: &'static [&'static str],
	space: bool,
}

const fn piece(construct: Construct, which: Which, parts: &'static [&'static str], space: bool) -> Piece {
	Piece {
		construct,
		which,
		parts,
		space,
	}
}

/// Every marker of more than its `{`, in the order they are tried.
static PIECES: [Piece; 20] = [
	piece(Construct::If, Which::Open, &["#if"], true),
	piece(Construct::If, Which::Branch(0), &[":else", "if"], true),
	piece(Construct::If, Which::Branch(1), &[":else"], false),
	piece(Construct::If, Which::Close, &["/if"], false),
	piece(Construct::Each, Which::Open, &["#each"], true),
	piece(Construct::Each, Which::Branch(0), &[":else"], false),
	piece(Construct::Each, Which::Close, &["/each"], false),
	piece(Construct::Await, Which::Open, &["#await"], true),
	piece(Construct::Await, Which::Branch(0), &[":then"], false),
	piece(Construct::Await, Which::Branch(1), &[":catch"], false),
	piece(Construct::Await, Which::Close, &["/await"], false),
	piece(Construct::Key, Which::Open, &["#key"], true),
	piece(Construct::Key, Which::Close, &["/key"], false),
	piece(Construct::Snippet, Which::Open, &["#snippet"], true),
	piece(Construct::Snippet, Which::Close, &["/snippet"], false),
	piece(Construct::Html, Which::Open, &["@html"], true),
	piece(Construct::Debug, Which::Open, &["@debug"], false),
	piece(Construct::Const, Which::Open, &["@const"], true),
	piece(Construct::Render, Which::Open, &["@render"], true),
	piece(Construct::Attach, Which::Open, &["@attach"], true),
];

static SPREAD: Piece = piece(Construct::Spread, Which::Open, &["..."], false);

/// The pieces whose second part starts with `byte`, in written order.
fn pieces_after(byte: u8) -> impl Iterator<Item = &'static Piece> {
	PIECES
		.iter()
		.chain(std::iter::once(&SPREAD))
		.filter(move |piece| piece.parts[0].as_bytes()[0] == byte)
}

/// A whole marker at the cursor: its construct, which piece, and where its last part's word starts.
#[derive(Clone, Copy)]
pub(super) struct Mark {
	pub(super) construct: Construct,
	pub(super) which: Which,
	pub(super) word: u32,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub(super) enum Block {
	If,
	Each,
	Await,
	Key,
	Snippet,
}

// the slots a block's parts wait in while it is read
const TEST: usize = 0;
const CONSEQUENT: usize = 1;
const BRANCHES: usize = 2;
const ALTERNATE: usize = 3;
const EXPRESSION: usize = 0;
const CONTEXT: usize = 1;
const INDEX: usize = 2;
const KEY: usize = 3;
const BODY: usize = 4;
const FALLBACK: usize = 5;
const VALUE: usize = 1;
const THEN: usize = 2;
const ERROR: usize = 3;
const CATCH: usize = 4;
const PENDING: usize = 5;
const TYPE_PARAMS: usize = 1;
const PARAMETERS: usize = 2;
const FRAGMENT_OF_SNIPPET: usize = 3;
const FRAGMENT_OF_KEY: usize = 1;
/// No body is being filled.
const NONE: usize = usize::MAX;

impl Block {
	pub(super) fn construct(self) -> Construct {
		match self {
			Block::If => Construct::If,
			Block::Each => Construct::Each,
			Block::Await => Construct::Await,
			Block::Key => Construct::Key,
			Block::Snippet => Construct::Snippet,
		}
	}

	/// The word that opens it and closes it.
	fn word(self) -> &'static str {
		match self {
			Block::If => "if",
			Block::Each => "each",
			Block::Await => "await",
			Block::Key => "key",
			Block::Snippet => "snippet",
		}
	}
}

/// What a slot of a block holds until its node is written.
#[derive(Clone, Copy)]
enum Slot {
	Node(NodeId),
	Nodes(List),
	Slice(u32, u32),
}

/// A block being read, or the `{:else if}` node being read under its if block.
pub(super) struct Open {
	pub(super) start: u32,
	pub(super) block: Block,
	pub(super) elseif: bool,
	slots: [Option<Slot>; 6],
	/// The slot `nodes` will fill: a body, or `branches` while `{:else if}` nodes come.
	body: usize,
	pub(super) nodes: Vec<NodeId>,
	/// How many bodies it has opened.
	bodies: u8,
}

impl Open {
	/// The slot holds the `{:else if}` nodes, not a fragment.
	fn listing(&self) -> bool {
		self.block == Block::If && !self.elseif && self.body == BRANCHES
	}

	fn set(&mut self, slot: usize, value: Slot) {
		self.slots[slot].get_or_insert(value);
	}

	/// Whether the block has read the branch whose body is `body`.
	fn branched(&self, body: usize) -> bool {
		self.body == body || self.slots[body].is_some()
	}

	/// Where Svelte finds the block unclosed: an if block past its `{:else if}` nodes at the last
	/// of them, each being to Svelte an if block inside the one before.
	pub(super) fn unclosed(&self, tree: &Ast) -> u32 {
		match self.slots[BRANCHES] {
			Some(Slot::Nodes(branches)) if self.block == Block::If && branches.len > 0 => {
				tree.node(tree.nth(branches, branches.len - 1).unwrap()).start
			}
			_ => self.start,
		}
	}
}

impl<'a> Walker<'a> {
	// ── markers

	/// A word of Svelte's, followed by nothing that continues an identifier.
	fn word(&self, s: &str) -> bool {
		self.matches(s) && !self.rest()[s.len()..].starts_with(is_id_continue)
	}

	fn require_space(&mut self) -> Result<()> {
		match self.char() {
			Some(c) if is_space(c) => {
				self.space();
				Ok(())
			}
			_ => self.fail(self.at, self.at, Code::ExpectedWhitespace, &[]),
		}
	}

	/// Whitespace and comments from `i` on: what may stand between a marker's parts.
	pub(super) fn trivia(&self, mut i: usize) -> usize {
		let len = self.src.len();
		loop {
			let rest = &self.src[i..];
			i += rest.len() - rest.trim_start_matches(is_space).len();
			let rest = &self.src[i..];
			if let Some(comment) = rest.strip_prefix("/*") {
				match comment.find("*/") {
					Some(n) => i += n + 4,
					None => return len,
				}
			} else if rest.starts_with("//") {
				i += rest.find('\n').unwrap_or(rest.len());
			} else {
				return i;
			}
		}
	}

	/// How `piece`'s marker stands at the `{` that ends at `end`, `after` past the trivia after
	/// it: whole, `Ok((end, word))` with `word` where its last part's word starts; or stopped,
	/// `Err(reached)`. A stopped marker reached into a part only once it read a part before it
	/// whole, or the punctuation the part starts with. The last part of a marker that whitespace
	/// must follow may run into a word: the missing whitespace is reported then.
	fn marker_after(&self, end: usize, after: usize, piece: &Piece) -> std::result::Result<(u32, u32), u32> {
		let src = self.src;
		let runs_on = |part: &str, i: usize, last: bool| {
			!(last && piece.space) && part.ends_with(is_id_continue) && src[i..].starts_with(is_id_continue)
		};
		let mut i = end;
		for (n, part) in piece.parts.iter().enumerate() {
			let from = if n == 0 { after } else { self.trivia(i) };
			let common = src.as_bytes()[from..]
				.iter()
				.zip(part.bytes())
				.take_while(|(a, b)| **a == *b)
				.count();
			let last = n + 1 == piece.parts.len();
			if common < part.len() || runs_on(part, from + common, last) {
				let sign = part.len() - part.trim_start_matches(|c| !is_id_continue(c)).len();
				let into = common > 0 && (n > 0 || (sign > 0 && common >= sign));
				return Err(if into { (from + common) as u32 } else { i as u32 });
			}
			i = from + part.len();
			if last {
				let word = from + part.find(is_id_start).unwrap_or(0);
				return Ok((i as u32, word as u32));
			}
		}
		unreachable!()
	}

	/// The whole markers at the `{` at `at` that end furthest, into `marks` in written order;
	/// where they end, and how far a marker that stopped read.
	pub(super) fn scan(&self, at: u32, marks: &mut Vec<Mark>) -> (u32, u32) {
		marks.clear();
		let end = at as usize + 1;
		let (mut whole, mut reached) = (end as u32, end as u32);
		for construct in [Construct::Declaration, Construct::Expression] {
			marks.push(Mark {
				construct,
				which: Which::Open,
				word: at,
			});
		}
		let after = self.trivia(end);
		if let Some(&byte) = self.src.as_bytes().get(after)
			&& matches!(byte, b'#' | b':' | b'/' | b'@' | b'.')
		{
			for piece in pieces_after(byte) {
				match self.marker_after(end, after, piece) {
					Ok((end, word)) => {
						if end > whole {
							whole = end;
							marks.clear();
						}
						if end == whole {
							marks.push(Mark {
								construct: piece.construct,
								which: piece.which,
								word,
							});
						}
					}
					Err(end) => reached = reached.max(end),
				}
			}
		}
		(whole, reached)
	}

	fn innermost_block(&self) -> Option<Block> {
		match self.frames.last() {
			Some(Frame::Block(open)) => Some(open.block),
			_ => None,
		}
	}

	/// How deep the innermost open `block` stands below the top frame; MAX when none is open.
	fn depth(&self, block: Block) -> usize {
		self.frames
			.iter()
			.rev()
			.position(|frame| matches!(frame, Frame::Block(open) if open.block == block))
			.unwrap_or(usize::MAX)
	}

	/// A construct at the cursor, in content: the branch of the block it is in, a close, or the
	/// first open whose form starts there; a marker that stopped further than every whole one is
	/// an error.
	pub(super) fn construct(&mut self) -> Result<()> {
		let start = self.at;
		let mut marks = Vec::new();
		let (whole, reached) = self.scan(start, &mut marks);
		if reached > whole {
			return self.stopped(start, reached);
		}
		let inner = self.innermost_block();
		let (mut branch, mut close, mut misplaced, mut misplaced_branch) = (None, None, None, false);
		for mark in &marks {
			match mark.which {
				Which::Branch(i) if inner.is_some() && mark.construct.block() == inner => {
					branch.get_or_insert((mark.construct, i, mark.word));
				}
				Which::Branch(_) => misplaced_branch = true,
				Which::Close => {
					let block = mark.construct.block().unwrap();
					let depth = self.depth(block);
					if close.is_none_or(|(_, _, known)| depth < known) {
						close = Some((block, mark.word, depth));
					}
				}
				Which::Open if mark.construct.in_content() => {}
				Which::Open => {
					misplaced.get_or_insert((mark.construct, mark.word));
				}
			}
		}
		if let Some((construct, i, word)) = branch {
			self.at = whole;
			return self.branch(construct.block().unwrap(), i, start, word);
		}
		if let Some((block, word, _)) = close {
			self.at = whole;
			return self.close_block(block, start, word);
		}
		// the opens in written order: the first whose form starts here, unless it declines
		for mark in &marks {
			if mark.which != Which::Open || !mark.construct.in_content() || !self.claims(mark.construct, whole) {
				continue;
			}
			self.at = whole;
			self.keyword = mark.word;
			if self.open(mark.construct, start)? {
				return Ok(());
			}
		}
		if misplaced_branch {
			return self.misplaced_branch(start);
		}
		if let Some((construct, word)) = misplaced {
			self.at = whole;
			self.keyword = word;
			// read all the same: under recovery what it holds is in the answer
			let _ = self.tag(construct, start);
			return Err(self.marker_error(start));
		}
		self.fail(start, start + 1, Code::UnexpectedToken, &[])
	}

	/// Whether the open form of `construct` can start at `at`: a declaration starts with its keyword.
	fn claims(&mut self, construct: Construct, at: u32) -> bool {
		if construct != Construct::Declaration {
			return true;
		}
		let back = self.at;
		self.at = at;
		self.space();
		let claims = ["let", "const", "type", "var", "interface", "enum"]
			.into_iter()
			.any(|word| self.word(word));
		self.at = back;
		claims
	}

	/// A marker stopped further than every whole one: under recovery, reading goes on past its
	/// `}` when a piece that may stand here read that far, or a close did.
	#[cold]
	fn stopped(&mut self, start: u32, reached: u32) -> Result<()> {
		let inner = self.innermost_block();
		let (mut stands, mut close, mut branch) = (false, false, false);
		let end = start as usize + 1;
		let after = self.trivia(end);
		for piece in PIECES.iter().chain(std::iter::once(&SPREAD)) {
			if self.marker_after(end, after, piece) != Err(reached) {
				continue;
			}
			match piece.which {
				Which::Open => stands |= piece.construct.in_content(),
				Which::Branch(_) => {
					branch = true;
					stands |= inner.is_some() && piece.construct.block() == inner;
				}
				Which::Close => close = true,
			}
		}
		if !stands && !close && branch {
			return self.misplaced_branch(start);
		}
		if !stands && !close {
			return Err(self.marker_error(start));
		}
		self.report(|walker| walker.marker_error(start))?;
		self.skip_to("}");
		Ok(())
	}

	/// A branch where its block is not the one open.
	fn misplaced_branch(&mut self, start: u32) -> Result<()> {
		if self.innermost_block().is_some() {
			return Err(self.marker_error(start));
		}
		self.report(|walker| walker.marker_error(start))?;
		self.skip_to("}");
		Ok(())
	}

	/// The innermost block's frame, which stands under its `{:else if}` node when one is open,
	/// and whether one is.
	#[inline]
	fn branching(&self) -> (Option<&Open>, bool) {
		let listed = matches!(self.frames.last(), Some(Frame::Block(Open { elseif: true, .. })));
		match self.frames.get(self.frames.len() - 1 - listed as usize) {
			Some(Frame::Block(open)) => (Some(open), listed),
			_ => (None, listed),
		}
	}

	/// What Svelte says of the `{` at `start`, which starts no marker that reads whole where it
	/// stands: it goes by the sign after the `{`, then by the innermost block, a word at a time.
	#[cold]
	fn marker_error(&mut self, start: u32) -> Box<SyntaxError> {
		let src = self.src;
		let sign = self.trivia(start as usize + 1);
		let rest = src.get(sign + 1..).unwrap_or("");
		// where reading stands once `word` and the whitespace after it are read
		let past = |word: &str| {
			let tail = &rest[word.len()..];
			(src.len() - tail.trim_start_matches(is_space).len()) as u32
		};
		let inner = self.innermost_block();
		let branched = |body: usize| self.branching().0.is_some_and(|open| open.branched(body));
		let (sign, after) = (sign as u32, sign as u32 + 1);
		let (code, at, args): (Code, u32, &[&str]) = match src.as_bytes().get(sign as usize) {
			Some(b'#') => (Code::ExpectedBlockType, after, &[]),
			Some(b':') => match inner {
				Some(Block::If) if !rest.starts_with("else") => (Code::ExpectedToken, sign, &["{:else} or {:else if}"]),
				Some(Block::If) if rest[4..].starts_with("if") => (Code::BlockInvalidElseif, sign, &[]),
				Some(Block::Each) if !rest.starts_with("else") => (Code::ExpectedToken, sign, &["{:else}"]),
				Some(block @ (Block::If | Block::Each)) => {
					if branched(if block == Block::If { ALTERNATE } else { FALLBACK }) {
						(Code::BlockDuplicateClause, sign, &["{:else}"])
					} else {
						(Code::ExpectedToken, past("else"), &["}"])
					}
				}
				Some(Block::Await) => match [("then", THEN), ("catch", CATCH)]
					.into_iter()
					.find(|(word, _)| rest.starts_with(word))
				{
					None => (Code::ExpectedToken, sign, &["{:then ...} or {:catch ...}"]),
					Some(("then", body)) if branched(body) => (Code::BlockDuplicateClause, sign, &["{:then}"]),
					Some((_, body)) if branched(body) => (Code::BlockDuplicateClause, sign, &["{:catch}"]),
					Some((word, _)) => (Code::ExpectedWhitespace, after + word.len() as u32, &[]),
				},
				_ => (Code::BlockInvalidContinuationPlacement, sign, &[]),
			},
			Some(b'/') => match inner {
				Some(block) if rest.starts_with(block.word()) => (Code::ExpectedToken, past(block.word()), &["}"]),
				Some(block) => (Code::ExpectedToken, after, &[block.word()]),
				None => (Code::BlockUnexpectedClose, sign, &[]),
			},
			// `{@debug}` alone takes no whitespace, and Svelte reads `{@debugx}` as a debug of `x`
			Some(b'@') if rest.starts_with("debug") => (Code::ExpectedWhitespace, after + 5, &[]),
			Some(b'@') => (Code::ExpectedTag, after, &[]),
			_ => (Code::UnexpectedToken, sign, &[]),
		};
		self.error(at, at, code, args)
	}

	// ── tags

	/// A tag after its marker: its node.
	pub(super) fn tag(&mut self, construct: Construct, start: u32) -> Result<NodeId> {
		if !matches!(construct, Construct::Debug | Construct::Spread | Construct::Expression) {
			self.require_space()?;
		}
		self.space();
		let kind = match construct {
			Construct::Debug => NodeKind::DebugTag {
				identifiers: self.debugged()?,
			},
			Construct::Const => NodeKind::ConstTag {
				declaration: self.constant()?,
			},
			_ => {
				let expression = self.expression_of("}")?;
				match construct {
					Construct::Html => NodeKind::HtmlTag { expression },
					Construct::Render => {
						let called = match self.tree().node(expression).kind {
							NodeKind::CallExpression { .. } => true,
							NodeKind::ChainExpression { expression } => {
								matches!(self.tree().node(expression).kind, NodeKind::CallExpression { .. })
							}
							_ => false,
						};
						if !called {
							let node = *self.tree().node(expression);
							self.report_at(node.start, node.end, Code::RenderTagInvalidExpression, &[])?;
						}
						NodeKind::RenderTag { expression }
					}
					Construct::Attach => NodeKind::AttachTag { expression },
					Construct::Spread => NodeKind::SpreadAttribute { expression },
					_ => NodeKind::ExpressionTag { expression },
				}
			}
		};
		self.space();
		self.expect("}")?;
		let end = self.at;
		Ok(self.ast().add(kind, start, end))
	}

	/// The identifiers of a `{@debug}`: the parts of one expression, as Svelte reads them.
	fn debugged(&mut self) -> Result<List> {
		if self.matches("}") {
			return Ok(self.list(&[]));
		}
		let expression = self.unmarked("}")?;
		let identifiers = match self.tree().node(expression).kind {
			NodeKind::SequenceExpression { expressions } => expressions,
			_ => self.list(&[expression]),
		};
		for i in 0..identifiers.len {
			let part = *self.tree().node(self.tree().nth(identifiers, i).unwrap());
			if !matches!(part.kind, NodeKind::Identifier { .. }) {
				self.report_at(part.start, part.start, Code::DebugTagInvalidArguments, &[])?;
			}
		}
		Ok(identifiers)
	}

	/// `pattern = expression` of a `{@const}`, as the declaration it spells without its keyword.
	fn constant(&mut self) -> Result<NodeId> {
		let id = self.pattern("=")?;
		let id_start = self.tree().node(id).start;
		self.space();
		self.expect("=")?;
		self.space();
		let init_at = self.at;
		let init = self.unmarked("")?;
		let init_node = *self.tree().node(init);
		let declarator_end = self.before_trivia(init_node.end);
		if matches!(init_node.kind, NodeKind::SequenceExpression { .. })
			&& !self.src[init_at as usize..init_node.start as usize].contains('(')
		{
			return self.fail(init_node.start, init_node.end, Code::ConstTagInvalidExpression, &[]);
		}
		self.space();
		let end = self.at;
		let declarator = self.ast().add(
			NodeKind::VariableDeclarator { id, init: Some(init) },
			id_start,
			declarator_end,
		);
		let declarations = self.list(&[declarator]);
		let keyword = self.keyword;
		Ok(self.ast().add(
			NodeKind::VariableDeclaration {
				declarations,
				kind: VariableKind::Const,
			},
			keyword,
			end,
		))
	}

	/// The cursor moved back over the whitespace and comments behind it, to `floor` at most.
	fn before_trivia(&mut self, floor: u32) -> u32 {
		let mut end = self.at;
		let comments = self.reader.comments();
		let mut i = comments.len();
		while end > floor {
			while i > 0 && comments[i - 1].end > end {
				i -= 1;
			}
			if i > 0 && comments[i - 1].end == end && comments[i - 1].start >= floor {
				end = comments[i - 1].start;
			} else if let Some(c) = self.src[..end as usize].chars().next_back().filter(|&c| is_space(c)) {
				end -= c.len_utf8() as u32;
			} else {
				break;
			}
		}
		end
	}

	/// Under recovery, a head whose expression took the word after it for a property, `{#each a. as
	/// b}`: Svelte reads the pattern after the word, up to `stop`, an empty identifier standing for
	/// the expression.
	fn read_as_property(&mut self, expression: NodeId, word: &str, stop: &'static str) -> Result<Option<(NodeId, NodeId)>> {
		if !self.recovering() || self.matches("}") || !self.src[..self.at as usize].ends_with(word) {
			return Ok(None);
		}
		let (start, end) = (self.tree().node(expression).start, self.at - word.len() as u32);
		let pattern = self.pattern(stop)?;
		Ok(Some((self.placeholder(start, end), pattern)))
	}

	/// The pattern at the cursor, after a word of a block's that ended at `word`: whitespace
	/// parts the two.
	fn pattern_after(&mut self, word: u32, stop: &'static str) -> Result<NodeId> {
		if self.at == word {
			self.report_at(word, word, Code::ExpectedWhitespace, &[])?;
		}
		self.pattern(stop)
	}

	/// Whitespace after a word that takes a pattern, and then none: an error to Svelte, unless
	/// `head`, the word is in an `{#await}` head and the head ends there.
	#[cold]
	#[inline(never)]
	fn no_pattern(&mut self, head: bool) -> Result<()> {
		if head && self.matches("}") {
			return Ok(());
		}
		self.report_at(self.at, self.at, Code::ExpectedPattern, &[])
	}

	/// What stands at the cursor where a block's head or a branch should end: `pattern`, a word
	/// that takes a pattern runs straight into something else; `pending`, the head of an
	/// `{#await}` read no `then` or `catch`, which Svelte takes a word that starts with one for.
	#[cold]
	fn branch_end_error(&mut self, pattern: bool, pending: bool) -> Box<SyntaxError> {
		let at = self.at;
		if pattern {
			return self.error(at, at, Code::ExpectedWhitespace, &[]);
		}
		if pending && let Some(word) = ["then", "catch"].into_iter().find(|word| self.matches(word)) {
			let at = at + word.len() as u32;
			return self.error(at, at, Code::ExpectedWhitespace, &[]);
		}
		self.error(at, at, Code::ExpectedToken, &["}"])
	}

	/// What Svelte says of a snippet's parameters that do not read: it wants their parenthesis
	/// before it reads what is in them.
	#[cold]
	fn parameters_error(&mut self, error: Box<SyntaxError>) -> Box<SyntaxError> {
		if self.byte() != Some(b'(') {
			return self.error(self.at, self.at, Code::ExpectedToken, &["("]);
		}
		error
	}

	/// A declaration after its `{`: a `let` or `const` declaration, or, when `type` reads as an
	/// expression, nothing, for the expression tag.
	fn declaration_tag(&mut self, start: u32) -> Result<bool> {
		self.space();
		if let Some(word) = ["var", "interface", "enum"].into_iter().find(|w| self.word(w)) {
			let at = self.at;
			return self.fail(at, at + word.len() as u32, Code::DeclarationTagInvalidType, &[]);
		}
		let at = self.at;
		let comments = self.reader.comments().len();
		let statement = self.statement()?;
		let kind = self.tree().node(statement).kind;
		match kind {
			NodeKind::VariableDeclaration {
				kind: VariableKind::Let | VariableKind::Const,
				..
			} => {
				self.space();
				self.expect("}")?;
				let end = self.at;
				let node = self
					.ast()
					.add(NodeKind::DeclarationTag { declaration: statement }, start, end);
				self.append(node);
				Ok(true)
			}
			// `{type}` is an expression after all
			NodeKind::ExpressionStatement { .. } => {
				self.at = at;
				self.reader.comments().truncate(comments);
				Ok(false)
			}
			_ => {
				let node = *self.tree().node(statement);
				self.fail(node.start, node.end, Code::DeclarationTagInvalidType, &[])
			}
		}
	}

	// ── blocks

	/// A construct's open after its marker: a tag, or a block, whose body opens. False when the
	/// construct declined what stands there.
	fn open(&mut self, construct: Construct, start: u32) -> Result<bool> {
		let Some(block) = construct.block() else {
			if construct == Construct::Declaration {
				return self.declaration_tag(start);
			}
			let node = self.tag(construct, start)?;
			self.append(node);
			return Ok(true);
		};
		self.require_space()?;
		let mut open = Open {
			start,
			block,
			elseif: false,
			slots: [None; 6],
			body: NONE,
			nodes: Vec::new(),
			bodies: 1,
		};
		self.space();
		let body = match block {
			Block::If => {
				let test = self.expression_of("}")?;
				open.set(TEST, Slot::Node(test));
				self.space();
				self.expect("}")?;
				CONSEQUENT
			}
			Block::Each => {
				let expression = match self.trial("as", |walker| walker.stopped) {
					Some(expression) => expression,
					None => match self.trial("as ,", |walker| walker.stopped) {
						Some(expression) => expression,
						None => self.expression_of("as , }")?,
					},
				};
				open.set(EXPRESSION, Slot::Node(expression));
				self.space();
				if let Some((expression, context)) = self.read_as_property(expression, " as ", ", ( }")? {
					open.slots[EXPRESSION] = Some(Slot::Node(expression));
					open.set(CONTEXT, Slot::Node(context));
				} else if self.matches("as") {
					self.at += 2;
					let word = self.at;
					self.space();
					let context = self.pattern_after(word, ", ( }")?;
					open.set(CONTEXT, Slot::Node(context));
				}
				self.space();
				if self.matches(",") {
					self.space();
					self.at += 1;
					self.space();
					let index = self.identifier()?;
					open.set(INDEX, Slot::Node(index));
				}
				self.space();
				if self.matches("(") {
					self.space();
					self.at += 1;
					self.space();
					let key = self.expression_of(")")?;
					open.set(KEY, Slot::Node(key));
					self.space();
					if !self.matches(")") {
						let at = self.at;
						return self.fail(at, at, Code::ExpectedToken, &[")"]);
					}
					self.at += 1;
				}
				self.space();
				self.expect("}")?;
				BODY
			}
			Block::Await => {
				let expression = self.expression_of("then catch }")?;
				open.set(EXPRESSION, Slot::Node(expression));
				self.space();
				let (slot, mut first) = if self.word("then") {
					(VALUE, THEN)
				} else if self.word("catch") {
					(ERROR, CATCH)
				} else {
					(NONE, PENDING)
				};
				if slot != NONE {
					self.space();
					self.at += if slot == VALUE { 4 } else { 5 };
					let word = self.at;
					self.space();
					if self.char().is_some_and(|c| is_id_start(c) || c == '[' || c == '{') {
						let pattern = self.pattern_after(word, "}")?;
						open.set(slot, Slot::Node(pattern));
					} else if self.at != word {
						self.no_pattern(true)?;
					}
				}
				self.space();
				if slot == NONE {
					for (word, slot, body) in [(" then ", VALUE, THEN), (" catch ", ERROR, CATCH)] {
						if let Some((expression, pattern)) = self.read_as_property(expression, word, "}")? {
							open.slots[EXPRESSION] = Some(Slot::Node(expression));
							open.set(slot, Slot::Node(pattern));
							first = body;
						}
					}
				}
				if !self.eat("}") {
					let pattern = slot != NONE && open.slots[slot].is_none();
					self.report(|walker| walker.branch_end_error(pattern, slot == NONE))?;
				}
				first
			}
			Block::Key => {
				let expression = self.expression_of("}")?;
				open.set(EXPRESSION, Slot::Node(expression));
				self.space();
				self.expect("}")?;
				FRAGMENT_OF_KEY
			}
			Block::Snippet => {
				let name = self.identifier()?;
				open.set(EXPRESSION, Slot::Node(name));
				self.space();
				if self.matches("<") {
					if !self.options.has(Options::TYPESCRIPT) {
						self.report_at(self.at, self.at, Code::ExpectedToken, &["("])?;
					}
					self.space();
					let parameters = self.type_parameters()?;
					let node = *self.tree().node(parameters);
					// under recovery the list can end before its `>`, or hold nothing
					let start = node.start + 1;
					let closed = node.end > start && self.src.as_bytes()[node.end as usize - 1] == b'>';
					open.set(
						TYPE_PARAMS,
						Slot::Slice(start, if closed { node.end - 1 } else { node.end.max(start) }),
					);
				}
				self.space();
				let parameters = match self.params() {
					Ok(parameters) => parameters,
					Err(error) => return Err(self.parameters_error(error)),
				};
				open.set(PARAMETERS, Slot::Nodes(parameters));
				self.space();
				self.expect("}")?;
				FRAGMENT_OF_SNIPPET
			}
		};
		self.within_depth(start)?;
		open.body = body;
		open.nodes = self.nodes.take();
		self.frames.push(Frame::Block(open));
		Ok(true)
	}

	fn branch(&mut self, block: Block, i: u8, start: u32, word: u32) -> Result<()> {
		let piece = PIECES
			.iter()
			.find(|piece| piece.construct == block.construct() && piece.which == Which::Branch(i))
			.unwrap();
		let elseif = block == Block::If && i == 0;
		let (Some(frame), listed) = self.branching() else {
			unreachable!()
		};
		let (slot, body) = match (block, i) {
			(Block::If, 0) => (TEST, CONSEQUENT),
			(Block::If, _) => (NONE, ALTERNATE),
			(Block::Each, _) => (NONE, FALLBACK),
			(Block::Await, 0) => (VALUE, THEN),
			_ => (ERROR, CATCH),
		};
		// a branch read once adds a scope to its block's: `{:else if}` after `{:else}`
		let duplicate = if elseif { frame.bodies > 1 } else { frame.branched(body) };
		if duplicate {
			return Err(self.marker_error(start));
		}
		// the head is read, and a node too deep refused, before anything closes: a branch that
		// cannot open leaves what follows it in the body still open
		if piece.space {
			self.require_space()?;
		}
		self.keyword = word;
		let mut read = None;
		if elseif {
			self.space();
			read = Some(self.expression_of("}")?);
		} else if slot != NONE {
			let word = self.at;
			self.space();
			if self.char().is_some_and(|c| is_id_start(c) || c == '[' || c == '{') {
				read = Some(self.pattern_after(word, "}")?);
			} else if self.at != word {
				self.no_pattern(false)?;
			}
		}
		self.space();
		if !self.eat("}") {
			let pattern = slot != NONE && read.is_none();
			self.report(|walker| walker.branch_end_error(pattern, false))?;
		}
		if elseif && !listed {
			self.within_depth(start)?;
		}
		if listed {
			self.pop_block(start);
		}
		if elseif {
			if !listed {
				self.finish_body(BRANCHES);
			}
			let mut open = Open {
				start,
				block,
				elseif: true,
				slots: [None; 6],
				body,
				nodes: self.nodes.take(),
				bodies: 1,
			};
			open.set(TEST, Slot::Node(read.unwrap()));
			self.frames.push(Frame::Block(open));
			return Ok(());
		}
		self.finish_body(body);
		let Some(Frame::Block(frame)) = self.frames.last_mut() else {
			unreachable!()
		};
		if let Some(pattern) = read {
			frame.set(slot, Slot::Node(pattern));
		}
		frame.bodies += 1;
		Ok(())
	}

	/// Files the open body of the block on top, a fragment or the list of `branches`, and starts `next`.
	fn finish_body(&mut self, next: usize) {
		let empty = self.nodes.take();
		let Some(Frame::Block(open)) = self.frames.last_mut() else {
			unreachable!()
		};
		let listing = open.listing();
		let field = std::mem::replace(&mut open.body, next);
		let nodes = std::mem::replace(&mut open.nodes, empty);
		let children = if listing {
			let list = self.list(&nodes);
			self.nodes.give(nodes);
			Slot::Nodes(list)
		} else {
			Slot::Node(self.fragment(nodes))
		};
		let Some(Frame::Block(open)) = self.frames.last_mut() else {
			unreachable!()
		};
		open.set(field, children);
	}

	fn close_block(&mut self, block: Block, start: u32, word: u32) -> Result<()> {
		let ours = |frame: &Frame| matches!(frame, Frame::Block(open) if open.block == block);
		let closes = self.frames.last().is_some_and(ours) || (self.recovering() && self.frames.iter().any(ours));
		// what does not close is refused before its `}` is asked for, which recovery still reads
		if closes || self.recovering() {
			self.space();
			self.expect("}")?;
		}
		let end = self.at;
		if !closes {
			return match self.frames.last() {
				// the block that is open wanted its own close here
				Some(Frame::Block(open)) => {
					let wanted = open.block.word();
					self.report_at(word, word, Code::ExpectedToken, &[wanted])
				}
				_ => self.report_at(word - 1, word - 1, Code::BlockUnexpectedClose, &[]),
			};
		}
		while !self.frames.last().is_some_and(ours) {
			self.pop_unclosed(start)?;
		}
		// an `{:else if}` node ends where the close starts, its block after it
		if matches!(self.frames.last(), Some(Frame::Block(Open { elseif: true, .. }))) {
			self.pop_block(start);
		}
		self.pop_block(end);
		Ok(())
	}

	/// Closes the block on top at `end`: an `{:else if}` node goes into its block's `branches`,
	/// a block's node into the content around it.
	pub(super) fn pop_block(&mut self, end: u32) {
		self.finish_body(NONE);
		let Some(Frame::Block(mut open)) = self.frames.pop() else {
			unreachable!()
		};
		let node = |slot: usize| match open.slots[slot] {
			Some(Slot::Node(id)) => Some(id),
			_ => None,
		};
		let kind = match open.block {
			Block::If if open.elseif => NodeKind::ElseIf {
				test: node(TEST).unwrap(),
				consequent: node(CONSEQUENT).unwrap(),
			},
			Block::If => NodeKind::IfBlock {
				test: node(TEST).unwrap(),
				consequent: node(CONSEQUENT).unwrap(),
				branches: match open.slots[BRANCHES] {
					Some(Slot::Nodes(branches)) => branches,
					_ => List::EMPTY,
				},
				alternate: node(ALTERNATE),
			},
			Block::Each => NodeKind::EachBlock {
				expression: node(EXPRESSION).unwrap(),
				parts: self
					.ast()
					.add_list(&[node(CONTEXT), node(INDEX), node(KEY), node(FALLBACK)]),
				body: node(BODY).unwrap(),
			},
			Block::Await => NodeKind::AwaitBlock {
				expression: node(EXPRESSION).unwrap(),
				parts: self
					.ast()
					.add_list(&[node(VALUE), node(THEN), node(ERROR), node(CATCH), node(PENDING)]),
			},
			Block::Key => NodeKind::KeyBlock {
				expression: node(EXPRESSION).unwrap(),
				fragment: node(FRAGMENT_OF_KEY).unwrap(),
			},
			Block::Snippet => NodeKind::SnippetBlock {
				expression: node(EXPRESSION).unwrap(),
				type_params: match open.slots[TYPE_PARAMS] {
					Some(Slot::Slice(start, end)) => Some(self.ast().slice(start, end)),
					_ => None,
				},
				parameters: match open.slots[PARAMETERS] {
					Some(Slot::Nodes(parameters)) => parameters,
					_ => List::EMPTY,
				},
				fragment: node(FRAGMENT_OF_SNIPPET).unwrap(),
			},
		};
		let node = self.ast().add(kind, open.start, end);
		self.nodes.give(std::mem::take(&mut open.nodes));
		self.append(node);
	}
}
