//! What the Node addon and the WebAssembly module call.

use crate::Options;
use crate::ast::{Ast, NodeId, NodeKind};
use crate::error::{Code, SyntaxError};
use crate::interner::StrId;
use crate::comments::attach;
use crate::handed::Raw;
use crate::layout::{Field, Ty};
use crate::positions::{Cursor, Positions};
use crate::recipe::{KINDS, Op, Rest, Slot};
use crate::scopes;
use crate::svelte;

/// The answer's words, read in place by the decoder that takes the allocation over.
pub type Words = crate::handed::Handed<u32>;

/// The tree's layout, the names of its views and the recipes, as JSON: what the decoder reading
/// the tree in place builds its readers from.
pub fn layout_json() -> &'static str {
	LAYOUT
}

const LAYOUT: &str = match std::str::from_utf8(&LAYOUT_BYTES) {
	Ok(text) => text,
	Err(_) => panic!("the layout is UTF-8"),
};

const LAYOUT_BYTES: [u8; LAYOUT_LEN] = {
	let mut out = [0; LAYOUT_LEN];
	layout(&mut out);
	out
};

const LAYOUT_LEN: usize = layout(&mut []);

/// Writes the layout into `out` as far as it has room, and says how long it is.
const fn layout(out: &mut [u8]) -> usize {
	use crate::ast::node_layout::VARIANTS;
	use crate::ast::{Extras, Node, RECORDS, VIEWS};
	use crate::recipe::{ADDS, EXTRAS_ERASED, KINDS, ROWS};
	let mut w = Text {
		out,
		len: 0,
		first: true,
	};
	w.open(b'{');
	w.key("node");
	w.open(b'{');
	w.key("size");
	w.int(size_of::<Node>());
	w.key("start");
	w.int(std::mem::offset_of!(Node, start));
	w.key("end");
	w.int(std::mem::offset_of!(Node, end));
	w.key("kind");
	w.int(std::mem::offset_of!(Node, kind));
	w.close(b'}');
	w.key("kinds");
	w.open(b'[');
	let mut i = 0;
	while i < VARIANTS.len() {
		w.text(VARIANTS[i].name);
		i += 1;
	}
	w.close(b']');
	w.key("extras");
	w.record(size_of::<Extras>(), Extras::FIELDS);
	w.key("records");
	w.open(b'{');
	let mut i = 0;
	while i < RECORDS.len() {
		let (name, size, fields) = RECORDS[i];
		w.key(name);
		w.record(size, fields);
		i += 1;
	}
	w.close(b'}');
	let none = crate::layout::missing();
	w.key("none");
	w.open(b'{');
	w.key("enum");
	w.int(none.r#enum as usize);
	w.tagged("list", &none.list);
	w.tagged("str", &none.str);
	w.tagged("int", &none.int);
	w.close(b'}');
	w.key("views");
	w.texts(&VIEWS);
	w.key("recipes");
	w.open(b'{');
	w.key("kinds");
	w.open(b'[');
	let mut i = 0;
	while i < KINDS.len() {
		w.ops(KINDS[i]);
		i += 1;
	}
	w.close(b']');
	w.key("rows");
	w.open(b'[');
	let mut i = 0;
	while i < ROWS.len() {
		let (name, size, ops) = ROWS[i];
		w.open(b'[');
		w.text(name);
		w.int(size);
		w.ops(ops);
		w.close(b']');
		i += 1;
	}
	w.close(b']');
	w.key("adds");
	w.open(b'[');
	let mut i = 0;
	while i < ADDS.len() {
		w.ops(ADDS[i]);
		i += 1;
	}
	w.close(b']');
	w.key("erased");
	w.ops(EXTRAS_ERASED);
	w.close(b'}');
	w.close(b'}');
	w.len
}

/// JSON written into `out` as far as it has room, its whole length counted.
struct Text<'a> {
	out: &'a mut [u8],
	len: usize,
	/// Whether the next entry of the open container is its first.
	first: bool,
}

impl Text<'_> {
	const fn byte(&mut self, byte: u8) {
		if self.len < self.out.len() {
			self.out[self.len] = byte;
		}
		self.len += 1;
	}

	const fn sep(&mut self) {
		if !self.first {
			self.byte(b',');
		}
		self.first = false;
	}

	const fn open(&mut self, bracket: u8) {
		self.sep();
		self.byte(bracket);
		self.first = true;
	}

	const fn close(&mut self, bracket: u8) {
		self.byte(bracket);
		self.first = false;
	}

	const fn key(&mut self, key: &str) {
		self.text(key);
		self.byte(b':');
		self.first = true;
	}

	const fn word(&mut self, word: &str) {
		self.sep();
		let mut i = 0;
		while i < word.len() {
			self.byte(word.as_bytes()[i]);
			i += 1;
		}
	}

	const fn text(&mut self, text: &str) {
		self.sep();
		self.byte(b'"');
		let mut i = 0;
		while i < text.len() {
			let byte = text.as_bytes()[i];
			assert!(byte >= b' ' && byte != b'"' && byte != b'\\', "a name needs no escape");
			self.byte(byte);
			i += 1;
		}
		self.byte(b'"');
	}

	const fn texts(&mut self, texts: &[&str]) {
		self.open(b'[');
		let mut i = 0;
		while i < texts.len() {
			self.text(texts[i]);
			i += 1;
		}
		self.close(b']');
	}

	const fn int(&mut self, value: usize) {
		self.sep();
		let mut unit = 1;
		while value / unit >= 10 {
			unit *= 10;
		}
		while unit > 0 {
			self.byte(b'0' + (value / unit % 10) as u8);
			unit /= 10;
		}
	}

	const fn record(&mut self, size: usize, fields: &[Field]) {
		self.open(b'{');
		self.key("size");
		self.int(size);
		self.key("fields");
		self.fields(fields);
		self.close(b'}');
	}

	const fn fields(&mut self, fields: &[Field]) {
		self.open(b'[');
		let mut i = 0;
		while i < fields.len() {
			let field = &fields[i];
			self.open(b'{');
			self.key("name");
			self.text(field.name);
			self.key("at");
			self.int(field.at);
			self.key("ty");
			self.text(ty(field.ty));
			match field.ty {
				Ty::Enum(names) | Ty::OptEnum(names) => {
					self.key("names");
					self.texts(names);
				}
				Ty::Struct(inner) => {
					self.key("fields");
					self.fields(inner);
				}
				_ => {}
			}
			self.close(b'}');
			i += 1;
		}
		self.close(b']');
	}

	const fn tagged(&mut self, name: &str, tagged: &crate::layout::Tagged) {
		self.key(name);
		self.open(b'{');
		self.key("tag");
		self.int(tagged.tag);
		self.key("missing");
		self.int(tagged.missing as usize);
		self.close(b'}');
	}

	// an operation is its name, its key, where its field sits, the field's type and an enum's
	// names, where its second field sits, what a constant spells or the name for true, the name
	// for false or for none, and the operations inside it
	const fn ops(&mut self, ops: &[Op]) {
		self.open(b'[');
		let mut i = 0;
		while i < ops.len() {
			let (name, key, slot, rest) = ops[i].told();
			self.open(b'[');
			self.text(name);
			self.text(key);
			self.int(match (slot, &rest) {
				(Some(slot), _) => slot.at,
				(None, Rest::Cut(front, _)) => *front as usize,
				_ => 0,
			});
			match slot {
				Some(slot) => self.text(ty(*slot.ty)),
				None => self.text(""),
			}
			match slot {
				Some(Slot {
					ty: Ty::Enum(names) | Ty::OptEnum(names),
					..
				}) => self.texts(names),
				_ => self.texts(&[]),
			}
			self.int(match &rest {
				Rest::Second(slot) => slot.at,
				Rest::Cut(_, back) => *back as usize,
				Rest::Place(place) => *place as usize,
				_ => 0,
			});
			match &rest {
				Rest::Bool(true) => self.word("true"),
				Rest::Bool(false) => self.word("false"),
				Rest::Names(yes, _) => self.text(yes),
				_ => self.word("null"),
			}
			match &rest {
				Rest::Names(_, other) | Rest::Other(other) => self.text(other),
				_ => self.text(""),
			}
			match &rest {
				Rest::Ops(inner) => self.ops(inner),
				_ => self.ops(&[]),
			}
			self.close(b']');
			i += 1;
		}
		self.close(b']');
	}
}

const fn ty(ty: Ty) -> &'static str {
	match ty {
		Ty::Node => "node",
		Ty::OptNode => "?node",
		Ty::List => "list",
		Ty::OptList => "?list",
		Ty::Str => "str",
		Ty::OptStr => "?str",
		Ty::Bool => "bool",
		Ty::U32 => "u32",
		Ty::OptU32 => "?u32",
		Ty::Pair => "pair",
		Ty::Slice => "slice",
		Ty::OptSlice => "?slice",
		Ty::Enum(_) => "enum",
		Ty::OptEnum(_) => "?enum",
		Ty::Struct(_) => "struct",
	}
}

/// The whole source as `options` say it is: a program, a stylesheet or a Svelte component. Its
/// words at `words`. Returns where the answer's buffers sit, the tree's and the words', folded: a
/// bridge keeps its views while that holds.
pub fn parse(source: &str, options: Options) -> u64 {
	let positions = Positions::new(source);
	read(source, options, |ast, parsed, options, words| {
		let failed = parsed.is_err();
		prepare(ast, &positions, options, failed);
		// the root by number, 0 for a failed parse, the options the answer was read with,
		// each view's length; then a failed parse's error: its code, its span as JavaScript
		// counts it, its two arguments as strings of the tree, `u32::MAX` for one it does not have
		words.clear();
		words.push(parsed.as_ref().map_or(0, |root| root.index()));
		words.push((options.0 & !FAILED) | if failed { FAILED } else { 0 });
		let mut sits = 0u64;
		let mut fold = |buffer: &dyn Raw| {
			sits = (sits ^ buffer.as_ptr() as u64 ^ (buffer.capacity_bytes() as u64) << 32)
				.wrapping_mul(0x9e37_79b9_7f4a_7c15);
		};
		ast.views(&mut |buffer| {
			words.push(buffer.as_ref().map_or(0, |buffer| buffer.elements() as u32));
			if let Some(buffer) = buffer {
				fold(buffer);
			}
		});
		if let Err(error) = parsed {
			let span = positions.span(&mut Cursor::default(), error.pos, error.end);
			let [first, second] = error.args.map(|arg| arg.map_or(u32::MAX, StrId::index));
			words.extend_from_slice(&[error.code as u32, span.start, span.end, first, second]);
		}
		fold(words);
		sits
	})
}

/// What every parse on a thread reuses: the tree, emptied, and the answer's buffers.
#[derive(Default)]
struct Session {
	tree: Option<Box<Ast>>,
	words: Words,
}

thread_local! {
	static SESSION: std::cell::RefCell<Session> = std::cell::RefCell::new(Session::default());
}

pub fn reset_session() {
	SESSION.with(|session| *session.borrow_mut() = Session::default());
}

/// The words of the last answer read in place on this thread, where they were written.
#[cfg(test)]
pub(crate) fn words<R>(f: impl FnOnce(&mut Words) -> R) -> R {
	SESSION.with(|session| f(&mut session.borrow_mut().words))
}

/// Visits the buffers of the last answer on this thread, kept until the next parse takes them: the
/// tree's in the order `layout_json` names them, then the words. Nothing before any parse.
pub fn views(f: &mut dyn FnMut(Option<&mut dyn Raw>)) {
	SESSION.with(|session| {
		let session = &mut *session.borrow_mut();
		if let Some(ast) = &mut session.tree {
			ast.views(&mut |buffer| f(buffer));
			f(Some(&mut session.words));
		}
	})
}

/// The options of the number a bridge was called with; none of a number that is not a word of
/// bits or says two languages.
pub fn options(word: f64) -> Result<Options, String> {
	let options = Options(word as u32);
	let both = Options::CSS | Options::SVELTE;
	if f64::from(options.0) != word || options.0 & both == both {
		return Err(format!("{word} is no option word"));
	}
	Ok(options)
}

/// On the answer's word beside the options as they ended up, a component's script tags telling
/// whether it is TypeScript: the parse failed.
const FAILED: u32 = 1 << 31;

/// Parses with the session's tree, in TypeScript when a component's script tag
/// says so, erasing only TypeScript; `finish` gets the tree, its root or the error the parse
/// failed with, the options as they ended up and the words.
pub(crate) fn read<R>(
	source: &str,
	options: Options,
	finish: impl FnOnce(&mut Ast, Result<NodeId, SyntaxError>, Options, &mut Words) -> R,
) -> R {
	let typescript = options.has(Options::TYPESCRIPT) || options.has(Options::SVELTE) && svelte::typescript(source);
	let options = if typescript {
		options.with(Options::TYPESCRIPT)
	} else {
		options.without(Options::ERASE)
	};
	SESSION.with(|session| {
		let session = &mut *session.borrow_mut();
		let (mut ast, parsed) = crate::parser::parse(source, options, session.tree.take());
		let parsed = parsed.map_err(|error| forgot_lang(&mut ast, source, options, *error));
		if let Ok(root) = parsed
			&& !options.has(Options::CSS)
		{
			attach(&mut ast, source, root);
			scopes::analyze(&mut ast, root);
		}
		if options.has(Options::ERASE) && parsed.is_ok() {
			ast.mark_erased();
		} else {
			ast.erased.clear();
		}
		let answer = finish(&mut ast, parsed, options, &mut session.words);
		session.tree = Some(ast);
		answer
	})
}

/// Whether a kind prints as a TypeScript node, read off the recipes here, as reading them at run
/// time links them into the add-on (+43 KB).
const TYPESCRIPT: [bool; KINDS.len()] = {
	let mut out = [false; KINDS.len()];
	let mut i = 0;
	while i < KINDS.len() {
		let mut j = 0;
		while j < KINDS[i].len() {
			if let Op::Type(t) | Op::Bare(t) = &KINDS[i][j] {
				let t = t.as_bytes();
				out[i] |= t.len() > 2 && t[0] == b'T' && t[1] == b'S';
			}
			j += 1;
		}
		i += 1;
	}
	out
};

/// A component's error, which Svelte says as `lang="ts"` forgotten when the component read as
/// TypeScript parses and holds TypeScript.
fn forgot_lang(ast: &mut Ast, source: &str, options: Options, error: SyntaxError) -> SyntaxError {
	if !options.has(Options::SVELTE)
		|| options.has(Options::TYPESCRIPT)
		|| options.has(Options::ERROR_RECOVERY)
		|| error.code.is_limit()
		|| error.code.sentence().is_none() && error.code != Code::ExpectedToken
	{
		return error;
	}
	let (retry, parsed) = crate::parser::parse(source, options.with(Options::TYPESCRIPT), None);
	let Ok(root) = parsed else { return error };
	let mut stack = vec![root];
	let mut found = false;
	while let Some(id) = stack.pop() {
		let kind = &retry.node(id).kind;
		// a keyword type and a heritage clause name their type by a field, as a class field does
		if matches!(kind, NodeKind::Keyword(_) | NodeKind::Heritage { .. })
			|| TYPESCRIPT[crate::layout::tag(kind as *const _ as *const u8)]
		{
			found = true;
			break;
		}
		retry.children(id, &mut stack);
	}
	if !found {
		return error;
	}
	let said = match error.code.sentence() {
		Some(sentence) => {
			let mut args = error.args.iter().flatten();
			let mut said = String::new();
			for (i, part) in sentence.split("{}").enumerate() {
				if i > 0
					&& let Some(&arg) = args.next()
				{
					said.push_str(ast.str(arg));
				}
				said.push_str(part);
			}
			said
		}
		None => Code::UnexpectedToken.sentence().unwrap_or_default().to_string(),
	};
	let said = ast.strings.intern(&said);
	SyntaxError::new(error.pos, Code::ForgotLang).arg(said)
}

/// What the decoder reading the tree in place needs beside it: every node's span as JavaScript
/// counts it, the nodes erasure leaves out, the comments and the strings' UTF-16 starts; a failed
/// parse has no tree to prepare.
fn prepare(ast: &mut Ast, positions: &Positions, options: Options, failed: bool) {
	if !failed {
		prepare_tree(ast, positions, options);
	}
	ast.units.clear();
	let (text, starts, _) = ast.strings.buffers();
	if !failed && !text.is_ascii() {
		ast.units.reserve(starts.len());
		let mut units = 0u32;
		let mut from = 0usize;
		for &start in starts.iter() {
			units += text[from..start as usize]
				.iter()
				.filter(|&&b| b & 0xc0 != 0x80)
				.map(|&b| if b >= 0xf0 { 2 } else { 1 })
				.sum::<u32>();
			from = start as usize;
			ast.units.push(units);
		}
	}
}

fn prepare_tree(ast: &mut Ast, positions: &Positions, options: Options) {
	positions.map_nodes(&ast.nodes, &mut ast.spans);
	let (mut rare, mut late) = (std::mem::take(&mut ast.rare), std::mem::take(&mut ast.late));
	rare.reset(ast.nodes.len());
	late.reset(ast.nodes.len());
	rare.union(&ast.parenthesized);
	for &owner in ast.attached.owners() {
		rare.insert(owner);
	}
	if options.has(Options::ERASE) {
		ast.decorated(&mut rare);
	}
	// a stylesheet's tree has the tables of the parse before it, emptied
	if let Some(scopes) = &ast.scopes {
		scopes.mark(ast, &mut rare, &mut late);
	}
	(ast.rare, ast.late) = (rare, late);
	positions.map_slices(&mut ast.slices);
	positions.map_comments(&ast.comments, &mut ast.comment_rows);
}
