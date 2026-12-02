//! Serializes an `Ast` to ESTree as JSON text: what `cargo test` and `scripts/check.ts` read.

use crate::Options;
use crate::ast::{Ast, Extras, List, NodeId, NodeKind};
use crate::engine;
use crate::error::{Code, SyntaxError};
use crate::interner::StrId;
use crate::json::Json;
use crate::layout::{Ty, tag};
use crate::parser::Entry;
use crate::positions::{Cursor, Positions};
use crate::recipe::{ADDS, EXTRAS_ERASED, ExtraSlot, KINDS, Op, ROWS, Slot};
use crate::scopes::Role;

/// How many levels the writer may recurse. The parser's loops nest a tree deeper than the parser
/// recursed: chains of operators or subscripts, and chains inside parentheses.
// past the 10,001 levels of the deepest tree the tests write, a chain of 9,999 links; at 592 bytes
// a level (x86_64 release), 6.1 MB of the 8 MB a main thread has on Linux and macOS
const MAX_WALK: u32 = 10_240;

/// One entry at a byte offset, as JSON.
pub fn parse(source: &str, entry: Entry, offset: u32, options: Options) -> String {
	assert!(
		source.is_char_boundary(offset as usize),
		"offset {offset} is not a character boundary"
	);
	let positions = Positions::new(source);
	engine::read(source, options, entry, offset, |ast, roots, options, _| {
		Writer::new(ast, source, &positions, options).answer(entry, roots)
	})
}

pub struct Writer<'a> {
	ast: &'a Ast,
	source: &'a str,
	pub(crate) json: Json,
	positions: &'a Positions,
	cursor: Cursor,
	options: Options,
	/// The answer is a component's or a stylesheet's: its scopes list their roots.
	markup: bool,
	/// The node being written names something bound by another node: no scope facts on it.
	name_only: bool,
	/// What erasure left in place, in emission order.
	kept: Vec<(&'static str, NodeId)>,
	/// Nodes erasure skipped whose facts the next node written takes over.
	adopted: Vec<NodeId>,
	depth: u32,
	/// The subtrees too deep to write, each written as null.
	deep: Vec<SyntaxError>,
}

impl<'a> Writer<'a> {
	pub(crate) fn new(ast: &'a Ast, source: &'a str, positions: &'a Positions, options: Options) -> Self {
		Self {
			ast,
			source,
			json: Json::default(),
			positions,
			cursor: Cursor::default(),
			options,
			markup: false,
			name_only: false,
			kept: Vec::new(),
			adopted: Vec::new(),
			depth: 0,
			deep: Vec::new(),
		}
	}

	/// An answer as JSON: the roots as `node`, one node or the patterns of a parameter list, null
	/// when the parse failed, then what the options add.
	pub(crate) fn answer(mut self, entry: Entry, roots: Option<List>) -> String {
		self.markup = matches!(entry, Entry::Svelte | Entry::StyleSheet);
		self.json.object();
		match roots {
			None => {
				self.key("node");
				self.json.null();
			}
			Some(roots) if entry == Entry::Params => self.list("node", roots),
			Some(roots) => self.field("node", self.ast.list(roots)[0].unwrap()),
		}
		if !self.deep.is_empty() && !self.options.has(Options::ERROR_RECOVERY) {
			let first = *self.deep.iter().min_by_key(|error| error.pos).unwrap();
			self.json = Json::default();
			self.json.object();
			self.key("node");
			self.json.null();
			self.errors(&[first]);
		} else {
			self.trailers(roots.is_none());
		}
		self.json.end();
		self.json.finish()
	}

	/// Records a node erasure had to leave in place.
	pub(crate) fn keep(&mut self, ty: &'static str, id: NodeId) {
		self.kept.push((ty, id));
	}

	/// What erasure left in place, as `typescript`, in source order.
	fn all_kept(&mut self) {
		self.key("typescript");
		self.json.list();
		let mut kept = std::mem::take(&mut self.kept);
		// a node comes before what it contains
		kept.sort_by_key(|&(_, id)| {
			let node = self.ast.node(id);
			(node.start, std::cmp::Reverse(node.end))
		});
		for &(ty, id) in &kept {
			self.json.begin(ty);
			let node = self.ast.node(id);
			self.span(node.start, node.end);
			self.json.end();
		}
		self.json.end();
	}

	pub(crate) fn begin(&mut self, ty: &'static str, id: NodeId) {
		let node = self.ast.node(id);
		self.json.begin(ty);
		self.span(node.start, node.end);
		self.scope_facts(id);
		if self.ast.is_parenthesized(id) {
			self.bool("parenthesized", true);
		}
		if self.options.typescript() {
			self.extras(id);
		}
		if let Some(&attached) = self.ast.attached.get(id) {
			self.comments("leadingComments", attached.leading);
			self.comments("trailingComments", attached.trailing);
			self.comments("innerComments", attached.inner);
		}
	}

	/// The scope a node opens and what an identifier is: the binding it declares, or the one it
	/// refers to (null for a global) and whether it writes to it or mutates its value.
	fn scope_facts(&mut self, id: NodeId) {
		let Some(scopes) = &self.ast.scopes else { return };
		if self.name_only {
			return;
		}
		if let Some(scope) = scopes.of_node.get(id) {
			self.key("scope");
			self.json.int(scope);
		}
		match scopes.of_identifier.get(id) {
			Some(Role::Declares(binding)) => {
				self.key("declares");
				self.json.int(binding);
			}
			Some(Role::Reference(reference)) => {
				self.key("reference");
				self.json.int(reference);
			}
			None => {}
		}
		let adopted = std::mem::take(&mut self.adopted);
		for node in adopted.iter().copied().chain([id]) {
			if let Some(root) = scopes.root_of.get(node) {
				self.key("root");
				self.json.int(root);
			}
			let bindings = scopes.declared_by.get(node);
			if !bindings.is_empty() {
				self.key("defines");
				self.json.ints(bindings);
			}
			let writes = scopes.writes_of.get(node);
			if !writes.is_empty() {
				self.key("writes");
				self.json.ints(writes);
			}
		}
	}

	/// The facts of a node erasure leaves out go on the next node written, the one standing in
	/// for it.
	pub(crate) fn adopt(&mut self, id: NodeId) {
		self.adopted.push(id);
	}

	/// The scope, binding and reference tables: what the `scope`, `declares`, `reference` and
	/// `writes` numbers index.
	fn all_scopes(&mut self) {
		let Some(scopes) = &self.ast.scopes else { return };
		self.rows("scopes", &scopes.scopes, 0);
		self.rows("bindings", &scopes.bindings, 1);
		self.rows("references", &scopes.references, 2);
		if self.markup {
			self.rows("roots", &scopes.roots, 3);
		}
	}

	/// A table, each row spelled by its recipe of `recipe::ROWS`.
	fn rows<T>(&mut self, key: &'static str, rows: &[T], table: usize) {
		let ops = ROWS[table].2;
		self.key(key);
		self.json.list();
		for row in rows {
			self.json.object();
			self.run(NodeId::at(0), ops, row as *const T as *const u8);
			self.json.end();
		}
		self.json.end();
	}

	fn comments(&mut self, key: &'static str, comments: crate::ast::Run) {
		if !comments.is_empty() {
			self.key(key);
			self.comment_list(comments.indices());
		}
	}

	fn comment_list(&mut self, comments: impl IntoIterator<Item = u32>) {
		self.json.list();
		for index in comments {
			let comment = self.ast.comments[index as usize];
			self.json.begin(if comment.is_block() { "Block" } else { "Line" });
			self.key("value");
			let range = comment.text_range();
			self.slice(range.start as u32, range.end as u32);
			self.span(comment.start, comment.end);
			self.json.end();
		}
		self.json.end();
	}

	/// The errors as the package answers them: one of Svelte's with its code, arguments and range,
	/// one of JavaScript's as `js_parse_error` at `pos` with its sentence, the arguments in it.
	fn errors(&mut self, errors: &[SyntaxError]) {
		let places = self.positions.of_errors(self.source, errors);
		self.key("errors");
		self.json.list();
		for (error, [pos, end, line, column]) in errors.iter().zip(places) {
			self.json.object();
			self.key("code");
			self.json.text(error.code.sentence().map_or(error.code.name(), |_| "js_parse_error"));
			self.key("args");
			self.json.list();
			match error.code.sentence() {
				Some(sentence) => {
					let mut args = error.args.iter().flatten();
					self.json.begin_text();
					for (i, part) in sentence.split("{}").enumerate() {
						if i > 0
							&& let Some(&arg) = args.next()
						{
							self.json.part(self.ast.str(arg), self.ast.strings.marks_of(arg));
						}
						self.json.part(part, &[]);
					}
					self.json.end_text();
				}
				None => error.args.iter().flatten().for_each(|&arg| self.str_of(arg)),
			}
			self.json.end();
			self.key("pos");
			self.json.int(pos);
			self.key("end");
			self.json.int(if error.code.sentence().is_some() { pos } else { end });
			self.key("line");
			self.json.int(line);
			self.key("column");
			self.json.int(column);
			self.json.end();
		}
		self.json.end();
	}

	/// What the options add after a root: every comment, the errors recovered from, what erasure
	/// kept, the scopes; a failed parse lists its error alone.
	/// A failed parse has its one error and nothing else listed.
	fn trailers(&mut self, failed: bool) {
		let ast = self.ast;
		if failed {
			return self.errors(&ast.errors);
		}
		if self.options.has(Options::COMMENTS) {
			self.key("comments");
			self.comment_list(0..self.ast.comments.len() as u32);
		}
		if self.options.has(Options::ERROR_RECOVERY) {
			if self.deep.is_empty() {
				self.errors(&ast.errors);
			} else {
				let mut errors = ast.errors.clone();
				errors.append(&mut self.deep);
				errors.sort_by_key(|error| error.pos);
				self.errors(&errors);
			}
		}
		if self.options.has(Options::ERASE) {
			self.all_kept();
		}
		if self.options.has(Options::SCOPES) {
			self.all_scopes();
		}
	}

	pub(crate) fn span(&mut self, start: u32, end: u32) {
		let span = self.positions.span(&mut self.cursor, start, end);
		self.json.key("start");
		self.json.int(span.start);
		self.json.key("end");
		self.json.int(span.end);
	}

	/// The source between two byte offsets, as a string value.
	fn slice(&mut self, start: u32, end: u32) {
		self.json.text(&self.source[start as usize..end as usize]);
	}

	pub(crate) fn end(&mut self) {
		self.json.end();
	}

	pub(crate) fn key(&mut self, key: &'static str) {
		self.json.key(key);
	}

	pub(crate) fn field(&mut self, key: &'static str, id: NodeId) {
		self.key(key);
		self.node(id);
	}

	/// A specifier's other name, which is the same node as the binding one in `import { a }`
	/// and `export { a }`, and then only names: the binding facts stay on the binding one.
	fn other_name(&mut self, key: &'static str, id: NodeId, binding: NodeId) {
		let was = self.name_only;
		self.name_only = id == binding;
		self.field(key, id);
		self.name_only = was;
	}

	fn kind(&self, id: NodeId) -> NodeKind {
		self.ast.node(id).kind
	}

	/// The key only when there is a node; an unset property is left out.
	pub(crate) fn opt_key(&mut self, key: &'static str, id: Option<NodeId>) {
		if let Some(id) = id {
			self.field(key, id);
		}
	}

	pub(crate) fn opt(&mut self, key: &'static str, id: Option<NodeId>) {
		self.key(key);
		match id {
			Some(id) => self.node(id),
			None => self.json.null(),
		}
	}

	pub(crate) fn list(&mut self, key: &'static str, list: List) {
		self.key(key);
		self.items(list);
	}

	fn items(&mut self, list: List) {
		self.json.list();
		let ast = self.ast;
		for item in ast.list(list) {
			if item.is_some_and(|id| ast.erased.contains(id)) {
				continue;
			}
			match item {
				Some(id) => self.node(*id),
				None => self.json.null(),
			}
		}
		self.json.end();
	}

	/// A parameter list; erasing drops TypeScript's `this` parameter.
	pub(crate) fn params(&mut self, key: &'static str, list: List) {
		if self.options.has(Options::ERASE)
			&& let Some(&Some(first)) = self.ast.list(list).first()
			&& let NodeKind::Identifier { name } = self.kind(first)
			&& self.ast.str(name) == "this"
		{
			let rest = List {
				start: list.start + 1,
				len: list.len - 1,
			};
			return self.list(key, rest);
		}
		self.list(key, list)
	}

	pub(crate) fn bool(&mut self, key: &'static str, value: bool) {
		self.key(key);
		self.json.bool(value);
	}

	pub(crate) fn text(&mut self, key: &'static str, value: &str) {
		self.key(key);
		self.json.text(value);
	}

	pub(crate) fn interned(&mut self, key: &'static str, id: StrId) {
		self.key(key);
		self.str_of(id);
	}

	fn str_of(&mut self, id: StrId) {
		self.json.marked(self.ast.str(id), self.ast.strings.marks_of(id));
	}

	/// Follows a kind's recipe over the record at `base`, a `repr(C, u32)` enum's payload; the
	/// caller ends the node, unless a child stood in for it: false then.
	fn run(&mut self, id: NodeId, ops: &[Op], base: *const u8) -> bool {
		for op in ops {
			match *op {
				Op::Keep(name) => {
					if self.options.has(Options::ERASE) {
						self.keep(name, id);
					}
				}
				Op::KeepIf(name, slot) => {
					if self.options.has(Options::ERASE) && get::<u8>(base, slot) == 1 {
						self.keep(name, id);
					}
				}
				Op::Through(slot) => {
					if self.options.has(Options::ERASE) {
						self.adopt(id);
						self.node(get(base, slot));
						return false;
					}
				}
				Op::EnumOr(key, slot, other) => {
					let Ty::OptEnum(names) = slot.ty else { unreachable!() };
					self.text(key, names.get(get::<u8>(base, slot) as usize).copied().unwrap_or(other));
				}
				Op::Type(name) => self.begin(name, id),
				Op::Bare(name) => {
					self.json.begin(name);
					self.scope_facts(id);
				}
				Op::Inner(key, front, back) => {
					let node = self.ast.node(id);
					self.key(key);
					self.slice(node.start + front as u32, node.end - back as u32);
				}
				Op::TypeOf(slot) => {
					let Ty::Enum(names) = slot.ty else { unreachable!() };
					self.begin(names[get::<u8>(base, slot) as usize], id);
				}
				Op::Node(key, slot) => self.field(key, get(base, slot)),
				Op::Int(key, slot) => {
					self.key(key);
					self.json.int(get(base, slot));
				}
				Op::Pair(key, slot) => {
					self.key(key);
					self.json.ints(&get::<[u32; 2]>(base, slot));
				}
				Op::Item(key, slot, place) => self.opt(key, self.ast.nth(get(base, slot), place as u32)),
				Op::ItemKey(key, slot, place) => self.opt_key(key, self.ast.nth(get(base, slot), place as u32)),
				Op::Slice(key, slot) => {
					let span = self.ast.slice_of(get(base, slot));
					self.key(key);
					self.slice(span.start, span.end);
				}
				Op::SliceKey(key, slot) => {
					if let Some(id) = get::<Option<crate::ast::SliceId>>(base, slot) {
						let span = self.ast.slice_of(id);
						self.key(key);
						self.slice(span.start, span.end);
					}
				}
				Op::Comments(key) => {
					self.key(key);
					self.comment_list(0..self.ast.comments.len() as u32);
				}
				Op::Edge(key, slot, end) => {
					let span = self.ast.slice_of(get(base, slot));
					let at = self
						.positions
						.offset(&mut self.cursor, if end { span.end } else { span.start });
					self.key(key);
					self.json.int(at);
				}
				Op::Splice(slot) => {
					let held: NodeId = get(base, slot);
					let kind = &self.ast.nodes[held.index() as usize].kind;
					let base = kind as *const NodeKind as *const u8;
					self.run(held, &KINDS[tag(base)][1..], base);
				}
				Op::Strs(key, slot) => {
					let [start, len] = get::<[u32; 2]>(base, slot);
					self.key(key);
					self.json.list();
					for i in start as usize..(start + len) as usize {
						self.str_of(self.ast.modifiers[i]);
					}
					self.json.end();
				}
				Op::Opt(key, slot) => match slot.ty {
					Ty::OptU32 => {
						self.key(key);
						match get::<Option<u32>>(base, slot) {
							Some(value) => self.json.int(value),
							None => self.json.null(),
						}
					}
					Ty::OptStr => {
						self.key(key);
						match get::<Option<StrId>>(base, slot) {
							Some(string) => self.str_of(string),
							None => self.json.null(),
						}
					}
					Ty::OptSlice => {
						self.key(key);
						match get::<Option<crate::ast::SliceId>>(base, slot) {
							Some(id) => {
								let span = self.ast.slice_of(id);
								self.slice(span.start, span.end);
							}
							None => self.json.null(),
						}
					}
					_ => self.opt(key, get(base, slot)),
				},
				// JSON spells undefined by leaving the key out
				Op::Maybe(key, slot) => match slot.ty {
					Ty::OptList => self.list(key, get::<Option<List>>(base, slot).unwrap_or(List::EMPTY)),
					// a missing enum is a byte past the names, wherever the compiler put it
					Ty::OptEnum(names) => {
						if let Some(&name) = names.get(get::<u8>(base, slot) as usize) {
							self.text(key, name);
						}
					}
					_ => self.opt_key(key, get(base, slot)),
				},
				Op::Extra(key, ExtraSlot(slot)) => {
					let extras = self.ast.extras_of(id);
					self.run(id, &[Op::Maybe(key, slot)], &extras as *const Extras as *const u8);
				}
				Op::List(key, slot) => self.list(key, get(base, slot)),
				Op::OptListKey(key, slot) => {
					if let Some(list) = get::<Option<List>>(base, slot) {
						self.list(key, list);
					}
				}
				Op::Params(key, slot) => self.params(key, get(base, slot)),
				Op::Bool(key, slot) => self.bool(key, get(base, slot)),
				Op::Str(key, slot) => self.interned(key, get(base, slot)),
				Op::OptStrKey(key, slot) => {
					if let Some(string) = get::<Option<StrId>>(base, slot) {
						self.interned(key, string);
					}
				}
				Op::Enum(key, slot) => {
					let Ty::Enum(names) = slot.ty else { unreachable!() };
					self.text(key, names[get::<u8>(base, slot) as usize]);
				}
				Op::Modifier(key, slot) => {
					let Ty::OptEnum(names) = slot.ty else { unreachable!() };
					if let Some(&name) = names.get(get::<u8>(base, slot) as usize) {
						if name == "true" {
							self.bool(key, true);
						} else {
							self.text(key, name);
						}
					}
				}
				Op::BoolNames(key, slot, &[yes, no]) => self.text(key, if get::<bool>(base, slot) { yes } else { no }),
				Op::Float(key, slot) => {
					let value = self.ast.numbers[get::<u32>(base, slot) as usize];
					self.key(key);
					if value.is_finite() {
						self.json.float(value);
					} else {
						self.json.null();
					}
				}
				Op::BigInt => {
					let node = self.ast.node(id);
					let raw = &self.source[node.start as usize..node.end as usize - 1];
					let bigint = bigint_decimal(raw);
					self.text("bigint", &bigint);
				}
				Op::ConstBool(key, value) => self.bool(key, value),
				Op::Null(key) | Op::RegExp(key, ..) | Op::BigIntValue(key) => {
					self.key(key);
					self.json.null();
				}
				Op::EmptyList(key) => self.list(key, List::EMPTY),
				Op::Object(key, inner) => {
					self.key(key);
					self.json.object();
					self.run(id, inner, base);
					self.json.end();
				}
				Op::OtherName(key, name, binding) => self.other_name(key, get(base, name), get(base, binding)),
			}
		}
		true
	}

	pub(crate) fn node(&mut self, id: NodeId) {
		if self.depth == MAX_WALK {
			let node = self.ast.node(id);
			self.deep.push(SyntaxError::new(node.start, Code::NestingDepth).to(node.end));
			self.adopted.clear();
			return self.json.null();
		}
		self.depth += 1;
		let kind = &self.ast.nodes[id.index() as usize].kind;
		// erasing may put a child in the node's place, which closes itself
		let base = kind as *const NodeKind as *const u8;
		if self.run(id, KINDS[tag(base)], base) {
			self.end();
		}
		self.depth -= 1;
	}

	/// Writes the keys TypeScript adds to a node.
	fn extras(&mut self, id: NodeId) {
		let extras = self.ast.extras_of(id);
		let base = &extras as *const Extras as *const u8;
		if self.options.has(Options::ERASE) {
			self.run(id, EXTRAS_ERASED, base);
			return;
		}
		let kind = tag(&self.kind(id) as *const NodeKind as *const u8);
		self.run(id, ADDS[kind], base);
		// an unlisted extra is a parser bug, which a test build catches and a shipped build answers around
		if cfg!(debug_assertions) {
			let own = KINDS[kind].iter().filter(|op| matches!(op, Op::Extra(..)));
			let read: Vec<Slot> = ADDS[kind].iter().chain(own).filter_map(|op| op.told().2).collect();
			if let Some(field) = extras.set().find(|field| read.iter().all(|slot| slot.at != field.at)) {
				panic!("{:?} has {}, which its kind does not list", self.kind(id), field.name);
			}
		}
	}
}

/// The field at `slot` of the record at `base`, as the type the recipe reads it by.
fn get<T: Copy>(base: *const u8, slot: Slot) -> T {
	unsafe { base.add(slot.at).cast::<T>().read_unaligned() }
}

/// The decimal digits of a BigInt literal's text, without the `n`.
fn bigint_decimal(raw: &str) -> String {
	let (radix, digits) = match raw.get(..2) {
		Some("0x" | "0X") => (16, &raw[2..]),
		Some("0o" | "0O") => (8, &raw[2..]),
		Some("0b" | "0B") => (2, &raw[2..]),
		_ => return raw.replace('_', ""),
	};
	let mut limbs: Vec<u32> = vec![0];
	for digit in digits.bytes().filter(|b| *b != b'_') {
		let mut carry = (digit as char).to_digit(radix).unwrap() as u64;
		for limb in limbs.iter_mut() {
			let v = *limb as u64 * radix as u64 + carry;
			*limb = (v % 1_000_000_000) as u32;
			carry = v / 1_000_000_000;
		}
		if carry > 0 {
			limbs.push(carry as u32);
		}
	}
	use std::fmt::Write;
	let mut out = String::with_capacity(limbs.len() * 9);
	write!(out, "{}", limbs.last().unwrap()).unwrap();
	for limb in limbs.iter().rev().skip(1) {
		write!(out, "{limb:09}").unwrap();
	}
	out
}
