//! Svelte: a component read by one walker, its markup, blocks and tags and the JavaScript
//! inside them in one tree; and CSS, a component's style element or a stylesheet on its own.

mod blocks;
mod css;
mod entities;
mod js;
mod markup;

use std::borrow::Cow;

use self::blocks::Open;
use self::entities::decode;
pub(crate) use self::js::typescript;
use self::markup::Once;
use crate::ast::{Ast, ElementType, List, NodeId, NodeKind};
use crate::error::{Code, SyntaxError};
use crate::interner::StrId;
use crate::parser::scan::{find, is_space};
use crate::parser::reader::Reader;
use crate::parser::{Options, Result};

/// How deep elements and blocks nest, as Svelte limits them.
const MAX_TEMPLATE_DEPTH: usize = 64;

/// Parses a Svelte component into `ast`: its tree with the JavaScript inside it, positions of the
/// whole source. Returns its root.
// inlined into its caller, a JavaScript parse ran 47 more instructions (measured on `parse_at`, which
// `parser::parse` has since replaced)
#[inline(never)]
pub(crate) fn parse_component(src: &str, options: Options, ast: &mut Ast) -> Result<NodeId> {
	let cut = src.trim_end_matches(is_space);
	let mut walker = Walker::new(cut, src.len() as u32, options, ast);
	let root = walker.run();
	walker.reader.close();
	root
}

/// The whole source as a CSS stylesheet; see `Walker::stylesheet`.
// out of line as `parse_component` is
#[inline(never)]
pub(crate) fn parse_stylesheet(src: &str, ast: &mut Ast) -> Result<NodeId> {
	let mut walker = Walker::new(src, src.len() as u32, Options::default(), ast);
	let root = walker.stylesheet();
	walker.reader.close();
	root
}

/// Buffers given back once used, for the next of their kind.
struct Pool<T>(Vec<Vec<T>>);

impl<T> Default for Pool<T> {
	fn default() -> Self {
		Pool(Vec::new())
	}
}

impl<T> Pool<T> {
	fn take(&mut self) -> Vec<T> {
		self.0.pop().unwrap_or_default()
	}

	fn give(&mut self, mut buffer: Vec<T>) {
		buffer.clear();
		self.0.push(buffer);
	}
}

/// What the walker is inside: the component, an element, or a block.
enum Frame {
	Root {
		nodes: Vec<NodeId>,
		instance: Option<NodeId>,
		module: Option<NodeId>,
		css: Option<NodeId>,
	},
	Element {
		start: u32,
		name: (u32, u32),
		name_id: StrId,
		ty: ElementType,
		attributes: Vec<NodeId>,
		/// What a `this` attribute gave, on `svelte:element` and `svelte:component`.
		this: Option<NodeId>,
		nodes: Vec<NodeId>,
		/// It carries `shadowrootmode`: a `slot` inside it is a plain element.
		shadow: bool,
		depth: usize,
	},
	Block(Open),
}

/// The cursor over a component's source, or a stylesheet's, and the tree it writes; what it is
/// inside, and what the element being read holds so far.
struct Walker<'a> {
	src: &'a str,
	/// The source's length before the whitespace that ends it was cut: where the root ends.
	full: u32,
	options: Options,
	/// The parser of the source, holding the tree.
	reader: Reader<'a>,
	at: u32,
	/// The JavaScript read last ended at one of its stops.
	stopped: bool,
	/// How many CSS blocks and pseudo-class argument lists are open.
	nesting: u32,
	frames: Vec<Frame>,
	/// The root elements read so far, each read once.
	once: Vec<ElementType>,
	/// Where the current tag's word starts, for `{@const}`, which leaves its keyword out.
	keyword: u32,
	/// The element the browser closed last, what closed it and how deep the stack was then.
	autoclosed: Option<(&'a str, &'a str, usize)>,
	nodes: Pool<NodeId>,
	/// The kinds and names the attributes of the element being read must not repeat.
	seen: Vec<(Once, StrId)>,
	/// Under recovery, where a `}`, `>` or `<` was last looked for among the attributes and where
	/// the first stood: from anywhere between, it is the same one.
	ahead: (u32, u32),
}

impl<'a> Walker<'a> {
	fn new(src: &'a str, full: u32, options: Options, ast: &'a mut Ast) -> Self {
		Walker {
			src,
			full,
			options,
			reader: Reader::open(src, options, ast),
			at: 0,
			stopped: false,
			nesting: 0,
			frames: vec![Frame::Root {
				nodes: Vec::new(),
				instance: None,
				module: None,
				css: None,
			}],
			once: Vec::new(),
			keyword: 0,
			autoclosed: None,
			nodes: Pool::default(),
			seen: Vec::new(),
			ahead: (u32::MAX, 0),
		}
	}

	// ── the cursor

	fn len(&self) -> u32 {
		self.src.len() as u32
	}

	fn rest(&self) -> &'a str {
		&self.src[self.at as usize..]
	}

	fn byte(&self) -> Option<u8> {
		self.src.as_bytes().get(self.at as usize).copied()
	}

	fn char(&self) -> Option<char> {
		self.rest().chars().next()
	}

	fn matches(&self, s: &str) -> bool {
		self.rest().starts_with(s)
	}

	fn eat(&mut self, s: &str) -> bool {
		if self.matches(s) {
			self.at += s.len() as u32;
			true
		} else {
			false
		}
	}

	fn expect(&mut self, s: &str) -> Result<()> {
		if self.eat(s) { Ok(()) } else { self.missing(s) }
	}

	// out of line: with it inside, `expect` was a call at each of its sites, 0.4% of a pass over sheer-ui
	#[cold]
	#[inline(never)]
	fn missing(&mut self, token: &str) -> Result<()> {
		self.report_at(self.at, self.at, Code::ExpectedToken, &[token])
	}

	/// The word that ends the tag being read, skipped to under recovery.
	fn skip_to(&mut self, end: &str) {
		if let Some(i) = self.rest().find(end) {
			self.at += (i + end.len()) as u32;
		} else {
			self.at = self.len();
		}
	}

	fn space(&mut self) {
		let bytes = self.src.as_bytes();
		let mut i = self.at as usize;
		// ASCII by its bytes, the rest by its characters
		while let Some(&b) = bytes.get(i) {
			if b < 0x80 {
				if !matches!(b, b' ' | b'\t'..=b'\r') {
					break;
				}
				i += 1;
			} else {
				let c = self.src[i..].chars().next().unwrap();
				if !is_space(c) {
					break;
				}
				i += c.len_utf8();
			}
		}
		self.at = i as u32;
	}

	// ── errors

	fn recovering(&self) -> bool {
		self.options.has(Options::ERROR_RECOVERY)
	}

	/// Under recovery reading goes on past an error; otherwise `error` ends the parse.
	fn report(&mut self, error: impl FnOnce(&mut Self) -> Box<SyntaxError>) -> Result<()> {
		if self.recovering() { Ok(()) } else { Err(error(self)) }
	}

	fn report_at(&mut self, pos: u32, end: u32, code: Code, args: &[&str]) -> Result<()> {
		self.report(|walker| walker.error(pos, end, code, args))
	}

	fn fail<T>(&mut self, pos: u32, end: u32, code: Code, args: &[&str]) -> Result<T> {
		Err(self.error(pos, end, code, args))
	}

	fn error(&mut self, pos: u32, end: u32, code: Code, args: &[&str]) -> Box<SyntaxError> {
		let mut error = SyntaxError::new(pos, code).to(end);
		for arg in args {
			error = error.arg(self.intern(arg));
		}
		Box::new(error)
	}

	// ── the tree

	fn ast(&mut self) -> &mut Ast {
		self.reader.ast()
	}

	fn tree(&self) -> &Ast {
		self.reader.tree()
	}

	fn intern(&mut self, s: &str) -> StrId {
		self.ast().strings.intern(s)
	}

	fn list(&mut self, nodes: &[NodeId]) -> List {
		self.ast().add_list_from(nodes.iter().map(|&id| Some(id)))
	}

	/// The nodes as a fragment: positioned for the walks that order nodes, though none are written,
	/// at the cursor when there are none. The buffer is given back.
	fn fragment(&mut self, nodes: Vec<NodeId>) -> NodeId {
		let list = self.list(&nodes);
		let (start, end) = match (nodes.first(), nodes.last()) {
			(Some(&first), Some(&last)) => (self.tree().node(first).start, self.tree().node(last).end),
			_ => (self.at, self.at),
		};
		self.nodes.give(nodes);
		self.ast().add(NodeKind::Fragment { nodes: list }, start, end)
	}

	/// A text node over `start..end`, its character references decoded as content's or as an
	/// attribute value's.
	fn text_chunk(&mut self, start: u32, end: u32, attribute: bool) -> NodeId {
		let raw = &self.src[start as usize..end as usize];
		let kind = match decode(raw, attribute) {
			Cow::Borrowed(_) => NodeKind::Text,
			Cow::Owned(data) => NodeKind::TextDecoded {
				data: self.intern(&data),
			},
		};
		self.ast().add(kind, start, end)
	}

	fn append(&mut self, node: NodeId) {
		match self.frames.last_mut().unwrap() {
			Frame::Root { nodes, .. } | Frame::Element { nodes, .. } | Frame::Block(Open { nodes, .. }) => {
				nodes.push(node)
			}
		}
	}

	// ── the component

	fn run(&mut self) -> Result<NodeId> {
		let len = self.len();
		while self.at < len {
			let before = self.at;
			let byte = self.src.as_bytes()[self.at as usize];
			let result = if byte == b'<' {
				self.element()
			} else if byte == b'{' {
				self.construct()
			} else {
				self.text();
				Ok(())
			};
			if let Err(error) = result {
				if error.code == Code::TemplateTooDeep {
					return Err(error);
				}
				self.report(|_| error)?;
				// whatever could not be read, something is
				if self.at == before {
					self.at += self.char().map_or(1, |c| c.len_utf8() as u32);
				}
			}
		}
		while self.frames.len() > 1 {
			// under recovery, what is open ends with the source
			self.pop_unclosed(len)?;
		}
		let Some(Frame::Root {
			nodes,
			instance,
			module,
			css,
		}) = self.frames.pop()
		else {
			unreachable!()
		};
		let fragment = self.fragment(nodes);
		let scripts = self.ast().add_list(&[module, instance]);
		let full = self.full;
		Ok(self.ast().add(NodeKind::Root { css, scripts, fragment }, 0, full))
	}

	/// Text in content, up to the `<` or the `{` that ends it.
	fn text(&mut self) {
		let start = self.at;
		self.at = find(self.src.as_bytes(), self.at as usize, *b"<{", false) as u32;
		let node = self.text_chunk(start, self.at, false);
		self.append(node);
	}

	/// The depth of what opens at `at` inside what is on top.
	fn depth_of_next(&mut self, at: u32) -> Result<usize> {
		let depth = match self.frames.last() {
			Some(Frame::Element { depth, .. } | Frame::Block(Open { depth, .. })) => depth + 1,
			_ => 1,
		};
		if depth > MAX_TEMPLATE_DEPTH {
			return self.fail(at, at, Code::TemplateTooDeep, &[&MAX_TEMPLATE_DEPTH.to_string()]);
		}
		Ok(depth)
	}

	/// Closes what is on top at `at` as unclosed: an `{:else if}` node stands unclosed for its
	/// block, which closes with it.
	#[cold]
	fn pop_unclosed(&mut self, at: u32) -> Result<()> {
		match self.frames.last().unwrap() {
			Frame::Element { start, name, ty, .. } => {
				let (start, name) = (*start, &self.src[name.0 as usize..name.1 as usize]);
				if *ty == ElementType::RegularElement {
					self.report_at(start, start + 1, Code::ElementUnclosed, &[name])?;
				} else {
					self.report_at(start, start + 1, Code::BlockUnclosed, &[])?;
				}
				self.close_top(at);
			}
			Frame::Block(open) => {
				let (start, elseif) = (open.unclosed(self.tree()), open.elseif);
				self.report_at(start, start + 1, Code::BlockUnclosed, &[])?;
				self.pop_block(at);
				if elseif {
					self.pop_block(at);
				}
			}
			Frame::Root { .. } => unreachable!(),
		}
		Ok(())
	}
}
