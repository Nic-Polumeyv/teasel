//! Elements and attributes: tags as HTML closes them, Svelte's own elements and components,
//! directives, and attribute values with the expressions in them.

use super::blocks::{Mark, Which};
use super::js::{names_variable, reserved};
use super::{Frame, Walker};
use crate::ast::{CommentKind, DirectiveType, ElementType, List, NodeId, NodeKind};
use crate::error::{Code, SyntaxError};
use crate::interner::StrId;
use crate::parser::scan::{find_pair, is_space};
use crate::parser::unicode::{is_id_continue, is_id_start};
use crate::parser::Result;

/// Whether the browser closes `current` when `next` opens inside it.
pub(crate) fn closes(current: &str, next: &str) -> bool {
	match current {
		"li" => next == "li",
		"dt" | "dd" => matches!(next, "dt" | "dd"),
		"p" => {
			matches!(
				next,
				"address"
					| "article" | "aside"
					| "blockquote" | "div"
					| "dl" | "fieldset"
					| "footer" | "form"
					| "h1" | "h2" | "h3"
					| "h4" | "h5" | "h6"
					| "header" | "hgroup"
					| "hr" | "main" | "menu"
					| "nav" | "ol" | "p"
					| "pre" | "section"
					| "table" | "ul"
			)
		}
		"rt" | "rp" => matches!(next, "rt" | "rp"),
		"optgroup" => next == "optgroup",
		"option" => matches!(next, "option" | "optgroup"),
		"thead" | "tbody" => matches!(next, "tbody" | "tfoot"),
		"tfoot" => next == "tbody",
		"tr" => matches!(next, "tr" | "tbody"),
		"td" | "th" => matches!(next, "td" | "th" | "tr"),
		_ => false,
	}
}

/// A valid element name: a doctype, a namespaced name, or a tag name as HTML spells one.
pub(crate) fn valid_name(name: &str) -> bool {
	let mut chars = name.chars();
	let Some(first) = chars.next() else { return false };
	if first == '!' {
		return name.len() > 1 && chars.all(|c| c.is_ascii_alphabetic());
	}
	if !first.is_ascii_alphabetic() {
		return false;
	}
	if let Some((prefix, rest)) = name.split_once(':') {
		return prefix.chars().all(|c| c.is_ascii_alphanumeric())
			&& rest.len() > 1
			&& rest.starts_with(|c: char| c.is_ascii_alphabetic())
			&& rest.ends_with(|c: char| c.is_ascii_alphanumeric())
			&& rest.chars().all(|c| c.is_ascii_alphanumeric() || c == '-');
	}
	let mut seen_dash = false;
	for c in chars {
		if c == '-' {
			seen_dash = true;
		} else if !c.is_ascii_alphanumeric()
			&& !(seen_dash && (c == '.' || c == '_' || c == '\u{b7}' || c as u32 >= 0xc0))
		{
			return false;
		}
	}
	true
}

/// The length of a `</name>` closer at the start of `rest`, in any case, attributes and all.
pub(crate) fn closing_tag(rest: &str, name: &str) -> Option<usize> {
	let head = 2 + name.len();
	let start = rest.get(..head)?;
	if !start.starts_with("</") || !start[2..].eq_ignore_ascii_case(name) {
		return None;
	}
	let tail = &rest[head..];
	if tail.starts_with('>') {
		return Some(head + 1);
	}
	if !tail.starts_with(is_space) {
		return None;
	}
	tail.find('>').map(|i| head + i + 1)
}

/// The length of a root script's or style's closer at the start of `rest`, as Svelte reads it:
/// `</name` in lowercase, whitespace, `>`.
pub(super) fn root_closer(rest: &str, name: &str) -> Option<usize> {
	let after = rest.strip_prefix("</")?.strip_prefix(name)?;
	let spaces = after.len() - after.trim_start_matches(is_space).len();
	after[spaces..].starts_with('>').then_some(2 + name.len() + spaces + 1)
}

/// What reading an attribute gives: its node, and the kind and name it must not repeat on the
/// element, when it has such a name.
pub(crate) type Attribute = (NodeId, Option<(Once, StrId)>);

/// What an element holds once of a name: an attribute, a class directive or a style directive.
#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum Once {
	Attribute,
	Class,
	Style,
}

/// An attribute's value as written: none, one tag, or text and tags.
#[derive(Clone, Copy)]
enum Held {
	Flag,
	Tag(NodeId),
	Chunks(List),
}

/// A directive by the name before its `:`.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Directive {
	Bind,
	On,
	Use,
	Class,
	Style,
	Transition,
	In,
	Out,
	Animate,
	Let,
}

impl Directive {
	fn of(name: &str) -> Option<Directive> {
		Some(match name {
			"bind" => Directive::Bind,
			"on" => Directive::On,
			"use" => Directive::Use,
			"class" => Directive::Class,
			"style" => Directive::Style,
			"transition" => Directive::Transition,
			"in" => Directive::In,
			"out" => Directive::Out,
			"animate" => Directive::Animate,
			"let" => Directive::Let,
			_ => return None,
		})
	}

	/// The type of a directive that is neither `style:` nor a transition.
	fn ty(self) -> DirectiveType {
		match self {
			Directive::Bind => DirectiveType::Bind,
			Directive::On => DirectiveType::On,
			Directive::Use => DirectiveType::Use,
			Directive::Class => DirectiveType::Class,
			Directive::Animate => DirectiveType::Animate,
			Directive::Let => DirectiveType::Let,
			_ => unreachable!(),
		}
	}

	/// Without a value, the argument names the expression: `bind:value`.
	fn named(self) -> bool {
		matches!(self, Directive::Bind | Directive::Class | Directive::Let)
	}

	fn flags(self) -> Option<(bool, bool)> {
		match self {
			Directive::Transition => Some((true, true)),
			Directive::In => Some((true, false)),
			Directive::Out => Some((false, true)),
			_ => None,
		}
	}
}

/// An element by its name: its type, and what its rule says of it.
struct Rule {
	ty: ElementType,
	/// Only at the root, and once.
	root: bool,
	/// A `title` is its own type only inside `svelte:head`.
	title: bool,
	/// A `slot` is its own type only outside an element with `shadowrootmode`.
	slot: bool,
	raw: bool,
	rcdata: bool,
}

const fn rule(ty: ElementType) -> Rule {
	Rule {
		ty,
		root: false,
		title: false,
		slot: false,
		raw: false,
		rcdata: false,
	}
}

/// The `svelte:` names `own_rule` has, in the order Svelte's message lists them.
const META: [&str; 10] = [
	"svelte:head",
	"svelte:options",
	"svelte:window",
	"svelte:document",
	"svelte:body",
	"svelte:element",
	"svelte:component",
	"svelte:self",
	"svelte:fragment",
	"svelte:boundary",
];

/// The rule of a tag's own name.
fn own_rule(name: &str) -> Option<Rule> {
	Some(match name {
		"svelte:element" => rule(ElementType::SvelteElement),
		"svelte:component" => rule(ElementType::SvelteComponent),
		"svelte:self" => rule(ElementType::SvelteSelf),
		"svelte:window" => Rule {
			root: true,
			..rule(ElementType::SvelteWindow)
		},
		"svelte:document" => Rule {
			root: true,
			..rule(ElementType::SvelteDocument)
		},
		"svelte:body" => Rule {
			root: true,
			..rule(ElementType::SvelteBody)
		},
		"svelte:head" => Rule {
			root: true,
			..rule(ElementType::SvelteHead)
		},
		"svelte:options" => Rule {
			root: true,
			..rule(ElementType::SvelteOptions)
		},
		"svelte:fragment" => rule(ElementType::SvelteFragment),
		"svelte:boundary" => rule(ElementType::SvelteBoundary),
		"title" => Rule {
			title: true,
			..rule(ElementType::TitleElement)
		},
		"slot" => Rule {
			slot: true,
			..rule(ElementType::SlotElement)
		},
		"textarea" => Rule {
			rcdata: true,
			..rule(ElementType::RegularElement)
		},
		"script" | "style" => Rule {
			raw: true,
			..rule(ElementType::RegularElement)
		},
		_ => return None,
	})
}

/// `text` as a single-quoted JavaScript string: Svelte main quotes the source text, which for
/// `this="a'b"` prints a syntax error and for `this="a&amp;b"` a string other than the value.
fn quoted(text: &str) -> String {
	let mut out = String::with_capacity(text.len() + 2);
	out.push('\'');
	for c in text.chars() {
		match c {
			'\'' | '\\' => {
				out.push('\\');
				out.push(c);
			}
			'\n' => out.push_str("\\n"),
			'\r' => out.push_str("\\r"),
			'\u{2028}' => out.push_str("\\u2028"),
			'\u{2029}' => out.push_str("\\u2029"),
			_ => out.push(c),
		}
	}
	out.push('\'');
	out
}

/// A capital letter, Unicode's `Lu`, which Svelte takes a component's name to start with: Rust's
/// uppercase is those and Other_Uppercase, these ranges in PropList-18.0.0, the Unicode of the
/// pinned Rust 1.100.
fn capital(c: char) -> bool {
	c.is_uppercase()
		&& !matches!(c, '\u{2160}'..='\u{216F}' | '\u{24B6}'..='\u{24CF}' | '\u{1F130}'..='\u{1F149}' | '\u{1F150}'..='\u{1F169}' | '\u{1F170}'..='\u{1F189}')
}

/// A component name: capitalized, or a dotted path of identifiers.
fn component_name(name: &str) -> bool {
	let mut chars = name.chars();
	let Some(first) = chars.next() else { return false };
	if capital(first) {
		return chars.all(|c| is_id_continue(c) || c == '.');
	}
	// Unicode's start of a name, which JavaScript's `$` and `_` are not
	if !is_id_start(first) || first == '$' || first == '_' || !name.contains('.') {
		return false;
	}
	let mut parts = name.split('.');
	parts.next().is_some_and(|part| part.chars().all(is_id_continue))
		&& parts.all(|part| !part.is_empty() && part.chars().all(is_id_continue))
}

fn is_void(name: &str) -> bool {
	name.starts_with('!')
		|| matches!(
			name,
			"area"
				| "base" | "br"
				| "col" | "command"
				| "embed" | "hr"
				| "img" | "input"
				| "keygen" | "link"
				| "meta" | "param"
				| "source" | "track"
				| "wbr"
		)
}

/// Where a run of text and expressions ends.
#[derive(Clone, Copy)]
enum Done<'n> {
	Quote(char),
	Bare,
	Closing(&'n str),
}

impl Done<'_> {
	/// What ends an attribute's value that an expression in it runs into: Svelte names it when
	/// `/>` stands where the expression should have closed.
	fn end(self) -> Option<&'static str> {
		match self {
			Done::Quote('"') => Some("\""),
			Done::Quote(_) => Some("'"),
			Done::Bare => Some("}"),
			Done::Closing(_) => None,
		}
	}
}

impl<'a> Walker<'a> {
	/// A plain attribute's name and value.
	fn attribute_of(&self, id: NodeId) -> Option<(StrId, Held)> {
		match self.tree().node(id).kind {
			NodeKind::Attribute { name, value } => Some((name, Held::Chunks(value))),
			NodeKind::AttributeTag { name, value } => Some((name, Held::Tag(value))),
			NodeKind::AttributeFlag { name } => Some((name, Held::Flag)),
			_ => None,
		}
	}

	fn attribute_node(&mut self, name: StrId, value: Held, start: u32, end: u32) -> NodeId {
		let kind = match value {
			Held::Flag => NodeKind::AttributeFlag { name },
			Held::Tag(value) => NodeKind::AttributeTag { name, value },
			Held::Chunks(value) => NodeKind::Attribute { name, value },
		};
		self.ast().add(kind, start, end)
	}

	pub(super) fn attribute_named(&self, id: NodeId, name: &str) -> bool {
		self.attribute_of(id)
			.is_some_and(|(held, _)| self.tree().str(held) == name)
	}

	/// The one chunk of an attribute's value, when it has one.
	pub(super) fn attribute_chunk(&self, id: NodeId) -> Option<NodeId> {
		match self.attribute_of(id)?.1 {
			Held::Tag(tag) => Some(tag),
			Held::Chunks(list) => match self.tree().list(list) {
				[Some(chunk)] => Some(*chunk),
				_ => None,
			},
			Held::Flag => None,
		}
	}

	/// The text of `name="text"`.
	pub(super) fn attribute_text(&self, id: NodeId) -> Option<&str> {
		let Held::Chunks(_) = self.attribute_of(id)?.1 else {
			return None;
		};
		self.text_data(self.attribute_chunk(id)?)
	}

	/// Where the first closing tag of `name` that `closer` reads starts and where it ends, from the
	/// cursor; the length twice when there is none.
	pub(super) fn closing(&self, name: &str, closer: fn(&str, &str) -> Option<usize>) -> (u32, u32) {
		let bytes = self.src.as_bytes();
		let mut at = self.at as usize;
		// found by `str::find`, a pass over Svelte's tests took 1% longer
		loop {
			at = find_pair(bytes, at, b'<', *b"/");
			if at >= bytes.len() {
				return (self.len(), self.len());
			}
			if let Some(len) = closer(&self.src[at..], name) {
				return (at as u32, (at + len) as u32);
			}
			at += 1;
		}
	}

	pub(super) fn tag_name(&mut self, attribute: bool) -> Result<&'a str> {
		let start = self.at;
		if start >= self.len() {
			if attribute && self.recovering() {
				return Ok("");
			}
			return self.fail(self.len(), self.len(), Code::UnexpectedEof, &[]);
		}
		let bytes = self.src.as_bytes();
		let mut i = start as usize;
		// ASCII by its bytes, the rest by its characters
		while let Some(&b) = bytes.get(i) {
			if b < 0x80 {
				if matches!(b, b' ' | b'\t'..=b'\r' | b'/' | b'>') || (attribute && matches!(b, b'"' | b'\'' | b'=')) {
					break;
				}
				i += 1;
			} else {
				let c = self.src[i..].chars().next().unwrap();
				if is_space(c) {
					break;
				}
				i += c.len_utf8();
			}
		}
		self.at = i as u32;
		Ok(&self.src[start as usize..i])
	}

	/// A quoted or bare text value after `=`, as one text chunk.
	fn text_value(&mut self) -> Result<List> {
		let value_start = self.at;
		let quote = self.char().filter(|c| matches!(c, '"' | '\''));
		let (raw_start, raw_end) = match quote {
			Some(q) => {
				self.at += 1;
				let Some(len) = self.rest().find(q) else {
					return self.fail(value_start, value_start, Code::ExpectedAttributeValue, &[]);
				};
				let raw = (self.at, self.at + len as u32);
				self.at += len as u32 + 1;
				raw
			}
			None => {
				let len = self
					.rest()
					.find(|c: char| c == '>' || is_space(c))
					.unwrap_or(self.rest().len());
				if len == 0 {
					return self.fail(value_start, value_start, Code::ExpectedAttributeValue, &[]);
				}
				self.at += len as u32;
				(value_start, self.at)
			}
		};
		let text = self.text_chunk(raw_start, raw_end, true);
		Ok(self.list(&[text]))
	}

	/// `name`, `name=value` or `name="text"`: a plain attribute, as a script tag or a verbatim
	/// element takes them.
	pub(super) fn static_attribute(&mut self) -> Result<Option<Attribute>> {
		let start = self.at;
		let name = self.tag_name(true)?;
		if name.is_empty() {
			return Ok(None);
		}
		let mut value = Held::Flag;
		if self.eat("=") {
			self.space();
			value = Held::Chunks(self.text_value()?);
		}
		if self.char().is_some_and(|c| c == '"' || c == '\'') {
			return self.fail(self.at, self.at, Code::ExpectedToken, &["="]);
		}
		let name_id = self.intern(name);
		let end = self.at;
		let node = self.attribute_node(name_id, value, start, end);
		Ok(Some((node, Some((Once::Attribute, name_id)))))
	}

	pub(super) fn comment_between_attributes(&mut self) -> bool {
		let start = self.at;
		let (kind, len) = if self.matches("//") {
			(CommentKind::Line, self.rest().find('\n').unwrap_or(self.rest().len()))
		} else if self.matches("/*") {
			match self.rest()[2..].find("*/") {
				Some(i) => (CommentKind::Block, i + 4),
				None => (CommentKind::Unclosed, self.rest().len()),
			}
		} else {
			return false;
		};
		self.at += len as u32;
		let end = self.at;
		self.reader.comments().push(crate::ast::Comment { kind, start, end });
		true
	}

	// ── elements

	/// Whether the nearest element around the cursor, past blocks and meta elements, is `svelte:head`.
	fn inside_head(&self) -> bool {
		for frame in self.frames.iter().rev() {
			if let Frame::Element { name: span, ty, .. } = frame {
				if &self.src[span.0 as usize..span.1 as usize] == "svelte:head" {
					return true;
				}
				if *ty == ElementType::RegularElement || *ty == ElementType::Component {
					return false;
				}
			}
		}
		false
	}

	pub(super) fn element(&mut self) -> Result<()> {
		let start = self.at;
		self.at += 1;
		if self.eat("!--") {
			let Some(len) = self.rest().find("-->") else {
				let len = self.len();
				if self.at == len {
					return self.fail(len, len, Code::UnexpectedEof, &[]);
				}
				return self.fail(len, len, Code::ExpectedToken, &["-->"]);
			};
			self.at += len as u32 + 3;
			let end = self.at;
			let node = self.ast().add(NodeKind::MarkupComment, start, end);
			self.append(node);
			return Ok(());
		}
		if self.eat("/") {
			let name = self.tag_name(false)?;
			self.space();
			self.expect(">")?;
			// a void element is never open
			let open = match self.frames.last() {
				Some(Frame::Element { name: span, .. }) => &self.src[span.0 as usize..span.1 as usize] == name,
				_ => false,
			};
			if !open && is_void(name) {
				return self.report_at(start, start, Code::VoidElementInvalidContent, &[]);
			}
			return self.close_element(start, name);
		}
		let name = self.tag_name(false)?;
		let name_span = (start + 1, self.at);
		let own = own_rule(name);
		if own.is_none() && name.starts_with("svelte:") {
			let (last, rest) = META.split_last().unwrap();
			let names = format!("{} or {last}", rest.join(", "));
			return self.fail(name_span.0, name_span.1, Code::SvelteMetaInvalidTag, &[&names]);
		}
		let typing = self.recovering() && name.ends_with('.') && component_name(&format!("{name}_"));
		let rule = match own {
			Some(rule) => rule,
			None if component_name(name) => rule(ElementType::Component),
			None if valid_name(name) => rule(ElementType::RegularElement),
			None if typing => rule(ElementType::Component),
			None => {
				// under recovery the read goes on after the `<`, which a tag that follows may close on
				self.at = start;
				return self.fail(name_span.0, name_span.1, Code::TagInvalidName, &[]);
			}
		};
		if rule.root {
			if self.once.contains(&rule.ty) {
				self.report_at(start, start, Code::SvelteMetaDuplicate, &[name])?;
			} else {
				self.once.push(rule.ty);
			}
			if self.frames.len() > 1 {
				self.report_at(start, start, Code::SvelteMetaInvalidPlacement, &[name])?;
			}
		}
		let plain = ElementType::RegularElement;
		let mut ty = rule.ty;
		if rule.title && !self.inside_head() {
			ty = plain;
		}
		if rule.slot
			&& self
				.frames
				.iter()
				.any(|frame| matches!(frame, Frame::Element { shadow: true, .. }))
		{
			ty = plain;
		}
		self.space();
		// the browser closes the open element when this one cannot sit inside it
		if let Some(Frame::Element {
			name: parent,
			ty: parent_ty,
			..
		}) = self.frames.last()
		{
			let src = self.src;
			let parent_name = &src[parent.0 as usize..parent.1 as usize];
			if *parent_ty == plain && closes(parent_name, name) {
				self.close_top(start);
				self.autoclosed = Some((parent_name, name, self.frames.len()));
			}
		}
		let at_root = self.frames.len() == 1;
		let script = name == "script" && at_root;
		let style = name == "style" && at_root;
		let mut attributes = self.nodes.take();
		let mut seen = std::mem::take(&mut self.seen);
		seen.clear();
		let mut shadow = false;
		loop {
			let attribute = if script || style {
				self.static_attribute()?
			} else {
				self.attribute()?
			};
			let Some((node, key)) = attribute else { break };
			if let Some((kind, key)) = key {
				let text = self.tree().strings.get(key);
				if kind == Once::Attribute && ty == plain && text == "shadowrootmode" {
					shadow = true;
				}
				let this = text == "this";
				if seen.contains(&(kind, key)) {
					let (at, end) = (self.tree().node(node).start, self.tree().node(node).end);
					self.report_at(at, end, Code::AttributeDuplicate, &[])?;
				}
				if !this {
					seen.push((kind, key));
				}
			}
			attributes.push(node);
			self.space();
		}
		self.seen = seen;
		let mut this = None;
		// the field `this` fills takes text as a string on `svelte:element` alone
		let text = match rule.ty {
			ElementType::SvelteElement => Some(true),
			ElementType::SvelteComponent => Some(false),
			_ => None,
		};
		if let Some(text) = text {
			let position = attributes.iter().position(|&id| self.attribute_named(id, "this"));
			let value = match position {
				None => {
					let missing = if text {
						Code::SvelteElementMissingThis
					} else {
						Code::SvelteComponentMissingThis
					};
					self.report_at(start, start, missing, &[])?;
					self.placeholder(name_span.1, name_span.1)
				}
				Some(position) => {
					let id = attributes.remove(position);
					// `svelte:element` takes the first chunk of a value of several, as Svelte does
					let chunk = match self.attribute_of(id).map(|held| held.1) {
						Some(Held::Chunks(list)) if text => self.tree().list(list).first().copied().flatten(),
						_ => self.attribute_chunk(id),
					};
					let chunk = chunk.map(|chunk| *self.tree().node(chunk));
					match chunk.map(|node| (node.kind, node)) {
						Some((NodeKind::ExpressionTag { expression }, _)) => expression,
						Some((NodeKind::Text | NodeKind::TextDecoded { .. }, node)) if text => {
							let text = &self.src[node.start as usize..node.end as usize];
							let value = match node.kind {
								NodeKind::TextDecoded { data } => data,
								_ => self.intern(text),
							};
							let raw = quoted(self.tree().strings.get(value));
							let raw = self.intern(&raw);
							self.ast().add(NodeKind::TagLiteral { value, raw }, node.start, node.end)
						}
						_ => {
							let node = *self.tree().node(id);
							if text {
								self.report_at(node.start, node.end, Code::SvelteElementMissingThis, &[])?;
							} else {
								self.report_at(node.start, node.start, Code::SvelteComponentInvalidThis, &[])?;
							}
							self.placeholder(node.start, node.end)
						}
					}
				}
			};
			this = Some(value);
		}
		if script {
			return self.script(start, name, attributes);
		}
		if style {
			self.expect(">")?;
			let node = self.style_sheet(start, attributes)?;
			let Some(Frame::Root { css, .. }) = self.frames.first_mut() else {
				unreachable!()
			};
			if css.is_none() {
				*css = Some(node);
				return Ok(());
			}
			return self.report_at(start, start, Code::StyleDuplicate, &[]);
		}
		let self_closing = self.eat("/") || is_void(name);
		let unclosed = !self.eat(">");
		if unclosed {
			let at = self.at;
			self.report_at(at, at, Code::ExpectedToken, &[">"])?;
		}
		let name_id = self.intern(name);
		if self_closing || unclosed {
			let end = self.at;
			let nodes = self.nodes.take();
			self.element_node(ty, (start, end), name_id, this, attributes, nodes);
			return Ok(());
		}
		if rule.rcdata {
			let nodes = self.sequence(Done::Closing(name), "inside <textarea>", false)?;
			if let Some(len) = closing_tag(self.rest(), name) {
				self.at += len as u32;
			}
			let end = self.at;
			self.element_node(ty, (start, end), name_id, this, attributes, nodes);
			return Ok(());
		}
		if rule.raw {
			let content_start = self.at;
			let (close, end) = self.closing(name, closing_tag);
			self.at = end;
			let node = self.ast().add(NodeKind::Text, content_start, close);
			if close == self.len() {
				let len = self.len();
				self.report_at(len, len, Code::ExpectedToken, &[&format!("</{name}>")])?;
			}
			let mut nodes = self.nodes.take();
			nodes.push(node);
			self.element_node(ty, (start, end), name_id, this, attributes, nodes);
			return Ok(());
		}
		let nodes = self.nodes.take();
		let depth = self.depth_of_next(start)?;
		self.frames.push(Frame::Element {
			start,
			name: name_span,
			name_id,
			ty,
			attributes,
			this,
			nodes,
			shadow,
			depth,
		});
		Ok(())
	}

	/// A script at the root, after its attributes: the instance's or the module's.
	fn script(&mut self, start: u32, name: &str, attributes: Vec<NodeId>) -> Result<()> {
		self.expect(">")?;
		let content_start = self.at;
		let (close, end) = self.closing(name, root_closer);
		if close == self.len() {
			let len = self.len();
			if content_start == len {
				self.report_at(len, len, Code::UnexpectedEof, &[])?;
			} else {
				self.report_at(len, len, Code::ElementUnclosed, &[name])?;
			}
		}
		let program = self.program(content_start, close)?;
		self.at = end;
		let mut module = false;
		for &id in &attributes {
			let Some((attribute, value)) = self.attribute_of(id) else {
				continue;
			};
			let wrong = match self.tree().str(attribute) {
				"context" if self.attribute_text(id) != Some("module") => Code::ScriptInvalidContext,
				"module" if !matches!(value, Held::Flag) => Code::ScriptInvalidAttributeValue,
				"context" | "module" => {
					module = true;
					continue;
				}
				// by its first letter first: by name alone, every `lang` was compared with `test`, a call
				name if matches!(name.as_bytes().first(), Some(b's' | b'c' | b'w' | b't' | b'd'))
					&& matches!(name, "server" | "client" | "worker" | "test" | "default") =>
				{
					Code::ScriptReservedAttribute
				}
				_ => continue,
			};
			let (node, name) = (*self.tree().node(id), self.tree().str(attribute).to_string());
			let args: &[&str] = if wrong == Code::ScriptInvalidContext { &[] } else { &[&name] };
			self.report_at(node.start, node.end, wrong, args)?;
		}
		let list = self.list(&attributes);
		self.nodes.give(attributes);
		let end = self.at;
		let node = self.ast().add(
			NodeKind::Script {
				content: program,
				attributes: list,
				module,
			},
			start,
			end,
		);
		let Some(Frame::Root {
			instance,
			module: module_slot,
			..
		}) = self.frames.first_mut()
		else {
			unreachable!()
		};
		let slot = if module { module_slot } else { instance };
		if slot.is_none() {
			*slot = Some(node);
			return Ok(());
		}
		self.report_at(start, start, Code::ScriptDuplicate, &[])
	}

	fn element_node(
		&mut self,
		ty: ElementType,
		(start, end): (u32, u32),
		name: StrId,
		this: Option<NodeId>,
		attributes: Vec<NodeId>,
		nodes: Vec<NodeId>,
	) {
		let list = self.list(&attributes);
		self.nodes.give(attributes);
		let fragment = self.fragment(nodes);
		let kind = match (ty, this) {
			(ElementType::SvelteElement, Some(tag)) => NodeKind::SvelteElement {
				name,
				tag,
				attributes: list,
				fragment,
			},
			(ElementType::SvelteComponent, Some(expression)) => NodeKind::SvelteComponent {
				name,
				expression,
				attributes: list,
				fragment,
			},
			_ => NodeKind::Element {
				name,
				attributes: list,
				fragment,
				ty,
			},
		};
		let node = self.ast().add(kind, start, end);
		self.append(node);
	}

	/// Closes the element on top of the stack at `end`.
	pub(super) fn close_top(&mut self, end: u32) {
		let Some(Frame::Element {
			start,
			name_id,
			ty,
			attributes,
			this,
			nodes,
			..
		}) = self.frames.pop()
		else {
			unreachable!()
		};
		self.element_node(ty, (start, end), name_id, this, attributes, nodes);
	}

	fn close_element(&mut self, start: u32, name: &str) -> Result<()> {
		if let Some((_, _, depth)) = self.autoclosed
			&& self.frames.len() < depth
		{
			self.autoclosed = None;
		}
		let autoclosed = self.autoclosed;
		let unopened = |w: &mut Self| match autoclosed {
			Some((closed, by, _)) if closed == name => {
				w.error(start, start, Code::ElementInvalidClosingTagAutoclosed, &[name, by])
			}
			_ => w.error(start, start, Code::ElementInvalidClosingTag, &[name]),
		};
		// under recovery a closing tag that closes nothing is skipped, and one that closes an
		// element further out closes what is open inside it
		let opens = |w: &Self| {
			w.frames.iter().any(
				|frame| matches!(frame, Frame::Element { name: span, .. } if &w.src[span.0 as usize..span.1 as usize] == name),
			)
		};
		if self.recovering() && !opens(self) {
			return Ok(());
		}
		loop {
			match self.frames.last() {
				Some(Frame::Element { name: span, ty, .. }) => {
					let open = &self.src[span.0 as usize..span.1 as usize];
					if open == name {
						let end = self.at;
						self.close_top(end);
						return Ok(());
					}
					if *ty != ElementType::RegularElement {
						self.report(unopened)?;
					}
					// the browser closes it here
					self.close_top(start);
				}
				Some(Frame::Block(_)) if self.recovering() => self.pop_unclosed(start)?,
				_ => return Err(unopened(self)),
			}
		}
	}

	// ── attributes

	/// A text's `data`: its source, or what its character references decode to.
	fn text_data(&self, id: NodeId) -> Option<&str> {
		let node = self.tree().node(id);
		match node.kind {
			NodeKind::Text => Some(&self.src[node.start as usize..node.end as usize]),
			NodeKind::TextDecoded { data } => Some(self.tree().str(data)),
			_ => None,
		}
	}

	/// The text of a value between two of its tags, when there is any.
	fn flush_text(&mut self, from: u32, to: u32, chunks: &mut Vec<NodeId>) {
		if to > from {
			let text = self.text_chunk(from, to, true);
			chunks.push(text);
		}
	}

	/// The expression node of a chunk written as one, `{expression}`.
	fn chunk_expression(&self, chunk: NodeId) -> Option<NodeId> {
		match self.tree().node(chunk).kind {
			NodeKind::ExpressionTag { expression } => Some(expression),
			_ => None,
		}
	}

	/// One attribute: a plain one, a shorthand, a spread, an attachment or a directive.
	fn attribute(&mut self) -> Result<Option<Attribute>> {
		while self.comment_between_attributes() {
			self.space();
		}
		let start = self.at;
		if self.byte() == Some(b'{') {
			return self.among_attributes(start);
		}
		let name = self.tag_name(true)?;
		if name.is_empty() || (self.recovering() && name.starts_with('<')) {
			self.at = start;
			return Ok(None);
		}
		let name_end = self.at;
		// a directive: its kind, its argument's text and start, and its modifiers
		let directive = match name.split_once(':') {
			Some((head, rest)) => match Directive::of(head) {
				Some(kind) => {
					let len = rest.find('|').unwrap_or(rest.len());
					let arg_start = start + head.len() as u32 + 1;
					// Svelte reads the value before it misses the name; under recovery the value is not read
					if len == 0 && self.recovering() {
						return self.fail(start, arg_start, Code::DirectiveMissingName, &[name]);
					}
					Some((kind, &rest[..len], arg_start, &rest[len..]))
				}
				None => None,
			},
			None => None,
		};
		let mut end = name_end;
		self.space();
		let has_value = self.eat("=");
		if !has_value && self.char().is_some_and(|c| c == '"' || c == '\'') {
			let at = self.at;
			return self.fail(at, at, Code::ExpectedToken, &["="]);
		}
		if has_value {
			self.space();
		}
		let Some((kind, arg, arg_start, modifiers)) = directive else {
			let value = if has_value {
				self.plain_value(false)?
			} else {
				Held::Flag
			};
			if has_value && !self.untyped(value) {
				end = self.at;
			}
			let name_id = self.intern(name);
			let node = self.attribute_node(name_id, value, start, end);
			return Ok(Some((node, Some((Once::Attribute, name_id)))));
		};
		let value = if has_value {
			self.plain_value(kind == Directive::Let && !arg.is_empty())?
		} else {
			Held::Flag
		};
		if has_value && !self.untyped(value) {
			end = self.at;
		}
		if arg.is_empty() {
			return self.fail(start, arg_start, Code::DirectiveMissingName, &[name]);
		}
		if matches!(value, Held::Flag)
			&& matches!(kind, Directive::Class | Directive::Style)
			&& !self.recovering()
			&& !names_variable(arg)
		{
			let arg_end = arg_start + arg.len() as u32;
			return self.fail(arg_start, arg_end, Code::DirectiveInvalidShorthand, &[]);
		}
		let name = self.intern(arg);
		// a directive other than `style:` holds the one expression of its value
		let mut expression = None;
		if kind != Directive::Style {
			expression = match value {
				Held::Tag(tag) => self.chunk_expression(tag),
				Held::Chunks(list) => {
					let chunks = self.tree().list(list);
					let (first, alone) = (chunks.first().copied().flatten(), chunks.len() == 1);
					match first.map(|chunk| (chunk, self.chunk_expression(chunk).filter(|_| alone))) {
						Some((_, Some(expression))) => Some(expression),
						Some((chunk, None)) => {
							let node = *self.tree().node(chunk);
							return self.fail(node.start, node.start, Code::DirectiveInvalidValue, &[]);
						}
						None => None,
					}
				}
				Held::Flag => None,
			};
			if expression.is_none() && kind.named() {
				expression = Some(self.ast().add(NodeKind::Identifier { name }, arg_start, end));
			}
		}
		let from = self.ast().modifiers.len() as u32;
		let mut count = 0;
		for modifier in modifiers.split('|').filter(|m| !m.is_empty()) {
			let id = self.intern(modifier);
			self.ast().modifiers.push(id);
			count += 1;
		}
		let modifiers = [from, count];
		let directive = match (kind, kind.flags()) {
			(Directive::Style, _) => match value {
				Held::Flag => NodeKind::StyleDirectiveFlag { name, modifiers },
				Held::Tag(value) => NodeKind::StyleDirectiveTag { name, value, modifiers },
				Held::Chunks(value) => NodeKind::StyleDirective { name, value, modifiers },
			},
			(_, Some((intro, outro))) => NodeKind::TransitionDirective {
				name,
				expression,
				modifiers,
				intro,
				outro,
			},
			_ => NodeKind::Directive {
				name,
				expression,
				modifiers,
				ty: kind.ty(),
			},
		};
		let node = self.ast().add(directive, start, end);
		let key = match kind {
			Directive::Class => Some((Once::Class, name)),
			Directive::Style => Some((Once::Style, name)),
			Directive::Bind => Some((Once::Attribute, name)),
			_ => None,
		};
		Ok(Some((node, key)))
	}

	/// Under recovery, whether an attribute's value is still to be typed: such an attribute ends at
	/// its name, a printer reading a directive as its shorthand.
	fn untyped(&self, value: Held) -> bool {
		self.recovering() && matches!(value, Held::Chunks(list) if self.tree().list(list).is_empty())
	}

	/// An attribute value: text with expressions, or one expression on its own; a slash right
	/// before `>` is the value, `<a href=/>`.
	fn plain_value(&mut self, pattern: bool) -> Result<Held> {
		if self.matches("/>") {
			let slash = self.at;
			self.at += 1;
			let text = self.text_chunk(slash, slash + 1, true);
			let list = self.list(&[text]);
			return Ok(Held::Chunks(list));
		}
		let quote = self.char().filter(|c| matches!(c, '"' | '\''));
		if let Some(q) = quote {
			self.at += 1;
			if self.char() == Some(q) {
				let at = self.at;
				self.at += 1;
				let text = self.text_chunk(at, at, true);
				let list = self.list(&[text]);
				return Ok(Held::Chunks(list));
			}
		}
		let done = match quote {
			Some(q) => Done::Quote(q),
			None => Done::Bare,
		};
		let chunks = self.sequence(done, "in attribute value", pattern)?;
		if chunks.is_empty() && quote.is_none() {
			let at = self.at;
			// under recovery a value still to be typed is an empty list, which a printer reads as `""`
			self.report_at(at, at, Code::ExpectedAttributeValue, &[])?;
		}
		if quote.is_some() && self.char() == quote {
			self.at += 1;
		}
		let value = if quote.is_some() || chunks.len() != 1 || self.text_data(chunks[0]).is_some() {
			Held::Chunks(self.list(&chunks))
		} else {
			Held::Tag(chunks[0])
		};
		self.nodes.give(chunks);
		Ok(value)
	}

	/// Text and expression chunks up to where `done` says.
	fn sequence(&mut self, done: Done, place: &str, pattern: bool) -> Result<Vec<NodeId>> {
		let mut chunks = self.nodes.take();
		let mut chunk_start = self.at;
		loop {
			if self.at >= self.len() {
				let len = self.len();
				self.report_at(len, len, Code::UnexpectedEof, &[])?;
				let at = self.at;
				self.flush_text(chunk_start, at, &mut chunks);
				return Ok(chunks);
			}
			let finished = match done {
				Done::Quote(q) => self.char() == Some(q),
				Done::Bare => {
					self.matches("/>")
						|| self
							.char()
							.is_none_or(|c| is_space(c) || matches!(c, '"' | '\'' | '=' | '<' | '>' | '`'))
				}
				Done::Closing(name) => closing_tag(self.rest(), name).is_some(),
			};
			if finished {
				let at = self.at;
				self.flush_text(chunk_start, at, &mut chunks);
				return Ok(chunks);
			}
			if self.byte() == Some(b'{') {
				let start = self.at;
				if let Some(&sign @ (b'#' | b'@')) = self.src.as_bytes().get(start as usize + 1) {
					return Err(self.not_an_expression(start, sign, place));
				}
				self.flush_text(chunk_start, start, &mut chunks);
				self.at = start + 1;
				self.space();
				if self.matches("/>") || self.matches(">") {
					return Err(self.cut_short(done, Code::UnexpectedToken));
				}
				let expression = match self.js(pattern, "}") {
					Ok(expression) => expression,
					Err(error) => return Err(self.cut_by_tag_end(done, error)),
				};
				self.space();
				if !self.eat("}") {
					self.report(|walker| walker.cut_short(done, Code::ExpectedToken))?;
				}
				let end = self.at;
				let tag = self.ast().add(NodeKind::ExpressionTag { expression }, start, end);
				chunks.push(tag);
				chunk_start = self.at;
				continue;
			}
			self.at += self.char().map_or(1, |c| c.len_utf8() as u32);
		}
	}

	/// A block or tag at `start`, told by its `sign`, where only an expression can stand, `place`
	/// saying where.
	#[cold]
	fn not_an_expression(&mut self, start: u32, sign: u8, place: &str) -> Box<SyntaxError> {
		let src = self.src;
		let word = &src[start as usize + 2..];
		let word = &word[..word.find(|c: char| !c.is_ascii_lowercase()).unwrap_or(word.len())];
		let code = if sign == b'#' { Code::BlockInvalidPlacement } else { Code::TagInvalidPlacement };
		self.error(start, start, code, &[word, place])
	}

	/// What stands at the cursor where an expression should start or close: where `/>` cuts an
	/// attribute's value short, Svelte expects the value's end at its `>`; anywhere else it is
	/// `otherwise`, an expected `}` or a token no expression starts with.
	#[cold]
	fn cut_short(&mut self, done: Done, otherwise: Code) -> Box<SyntaxError> {
		let at = self.at;
		match done.end() {
			Some(end) if self.matches("/>") => self.error(at + 1, at + 1, Code::ExpectedToken, &[end]),
			_ if otherwise == Code::ExpectedToken => self.error(at, at, otherwise, &["}"]),
			_ => self.error(at, at, otherwise, &[]),
		}
	}

	/// The error of an expression in an attribute value that `/>` cut short: Svelte expects the
	/// value's end at its `>`.
	#[cold]
	fn cut_by_tag_end(&mut self, done: Done, error: Box<SyntaxError>) -> Box<SyntaxError> {
		let at = error.pos as usize;
		match done.end() {
			Some(end) if at > 0 && self.src.get(at - 1..at + 1) == Some("/>") => {
				self.error(error.pos, error.pos, Code::ExpectedToken, &[end])
			}
			_ => error,
		}
	}

	/// Under recovery, steps over each `{` among the attributes that no name, block, tag or `}`
	/// follows before the tag ends, as a printer cannot place one; says whether it stepped.
	#[cold]
	fn skip_unclosed(&mut self) -> bool {
		let from = self.at;
		while self.byte() == Some(b'{') {
			let after = self.trivia(self.at as usize + 1);
			if self.src[after..].chars().next().is_some_and(|c| is_id_start(c) || matches!(c, '#' | ':' | '/' | '@' | '.')) {
				break;
			}
			let (looked, stop) = self.ahead;
			if !(looked..=stop).contains(&self.at) {
				let rest = self.rest();
				self.ahead = (self.at, self.at + rest.find(['}', '>', '<']).unwrap_or(rest.len()) as u32);
			}
			if self.src.as_bytes().get(self.ahead.1 as usize) == Some(&b'}') {
				break;
			}
			self.at = after as u32;
		}
		self.at != from
	}

	/// What a `{` among the attributes starts: a tag that stands there, the shorthand `{name}`,
	/// or under recovery the end of the attributes.
	fn among_attributes(&mut self, start: u32) -> Result<Option<Attribute>> {
		if self.recovering() && self.skip_unclosed() {
			return self.attribute();
		}
		let mut marks = Vec::new();
		let (whole, reached) = self.scan(start, &mut marks);
		let shorthand_end = start + 1;
		let mut found: Option<Mark> = None;
		if reached <= whole && whole > shorthand_end {
			for mark in &marks {
				if mark.which == Which::Open
					&& found.is_none_or(|known| !mark.construct.in_content() && known.construct.in_content())
				{
					found = Some(*mark);
				}
			}
		}
		if let Some(mark) = found
			&& mark.construct.block().is_none()
		{
			self.at = whole;
			self.keyword = mark.word;
			let node = self.tag(mark.construct, start);
			if mark.construct.in_content() {
				return self.fail(start, start, Code::AttributeEmptyShorthand, &[]);
			}
			return Ok(Some((node?, None)));
		}
		if self.recovering() && (whole > shorthand_end || reached > shorthand_end) {
			// under recovery a block among the attributes ends them
			self.at = start;
			return Ok(None);
		}
		self.at += 1;
		self.space();
		if self.matches("/>") || self.matches(">") {
			return self.fail(start, start, Code::AttributeEmptyShorthand, &[]);
		}
		let id_start = self.at;
		let id = self.identifier_or(start, Code::AttributeEmptyShorthand)?;
		let id_end = self.at;
		let name = &self.src[id_start as usize..id_end as usize];
		if reserved(name) {
			return self.fail(id_start, id_start, Code::UnexpectedReservedWord, &[name]);
		}
		self.space();
		self.expect("}")?;
		let tag = self
			.ast()
			.add(NodeKind::ExpressionTag { expression: id }, id_start, id_end);
		let name_id = self.intern(name);
		let end = self.at;
		let node = self.attribute_node(name_id, Held::Tag(tag), start, end);
		Ok(Some((node, Some((Once::Attribute, name_id)))))
	}
}
