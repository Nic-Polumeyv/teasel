//! Scope analysis over a parsed tree: the scopes, the bindings each declares, and every
//! identifier resolved to the binding it names. Names are declared first, in the environment each
//! belongs to, and every reference is resolved after, so hoisting and merging need nothing special.

use crate::ast::{Ast, Kind, List, NodeId, NodeKind, VariableKind};
use crate::error::{Code, SyntaxError};
use crate::handed::{Handed, Raw};
use crate::interner::{FastMap, StrId};

crate::layout::names! {
	#[derive(Clone, Copy, Debug, PartialEq, Eq)]
	pub enum ScopeKind {
		Module = "module",
		Script = "script",
		/// A function, its parameters and its body.
		Function = "function",
		/// The name of a function expression, visible only inside it.
		FunctionName = "function-name",
		/// A class body, where the class name is bound again, immutably.
		Class = "class",
		Block = "block",
		Catch = "catch",
		/// The head of a loop declaring with `let`, `const` or `using`, and its body.
		For = "for",
		Switch = "switch",
		StaticBlock = "static-block",
		/// A TypeScript namespace body.
		Namespace = "namespace",
		/// A TypeScript enum body, where the members are names.
		Enum = "enum",
		/// A component's fragment or a block's body, where the markup's expressions sit.
		Fragment = "fragment",
	}
}

impl ScopeKind {
	/// Whether `var` declarations stop here.
	fn holds_var(self) -> bool {
		matches!(
			self,
			ScopeKind::Module
				| ScopeKind::Script
				| ScopeKind::Function
				| ScopeKind::StaticBlock
				| ScopeKind::Namespace
				| ScopeKind::Fragment
		)
	}
}

crate::layout::names! {
	#[derive(Clone, Copy, Debug, PartialEq, Eq)]
	pub enum BindingKind {
		Var = "var",
		Let = "let",
		Const = "const",
		Using = "using",
		AwaitUsing = "await using",
		Function = "function",
		Class = "class",
		Param = "param",
		CatchParam = "catch",
		Import = "import",
		/// The name of a function expression, seen from inside it.
		FunctionName = "function-name",
		/// The name of a class expression, seen from inside its body.
		ClassName = "class-name",
		/// `arguments` in a function that reads it.
		Arguments = "arguments",
		Enum = "enum",
		EnumMember = "enum-member",
		Namespace = "namespace",
		/// What a pattern a component reads on its own declares; the node it stands in says what kind
		/// of binding it is.
		Pattern = "pattern",
	}
}

impl BindingKind {
	/// Only `var` hoists; a function declaration belongs to the block it is in.
	fn is_var(self) -> bool {
		self == BindingKind::Var
	}
}

pub(crate) type ScopeId = u32;
pub(crate) type BindingId = u32;
pub(crate) type ReferenceId = u32;

crate::layout::record! {
	#[derive(Clone, Copy, Debug)]
	pub struct Scope {
		pub kind: ScopeKind,
		/// The node that opens the scope: the program, function, class, block, clause or statement;
		/// none for the scope around a parameter list parsed on its own.
		pub node: Option<NodeId>,
		pub parent: Option<ScopeId>,
		/// How many function scopes enclose this one, itself included when it is one.
		pub function_depth: u32,
		/// An `await` or `for await` runs directly in this scope, no function around it; only a
		/// program or fragment scope can say so.
		pub top_level_await: bool,
	}
}

crate::layout::record! {
	#[derive(Clone, Copy, Debug)]
	pub struct Binding {
		pub name: StrId,
		pub kind: BindingKind,
		pub scope: ScopeId,
		/// The identifier that declares it; `arguments` has none.
		pub node: Option<NodeId>,
		/// What declares it: the declarator, function, class, import specifier, catch clause or
		/// enum, as eslint-scope's definition node; none for `arguments` and for a pattern or parameter
		/// list parsed on its own.
		pub declaration: Option<NodeId>,
		/// The declaration binds a value: an initializer, a parameter, a function; not a bare `let x;`.
		pub write: bool,
	}
}

crate::layout::record! {
	#[derive(Clone, Copy, Debug)]
	pub struct Reference {
		pub node: NodeId,
		pub scope: ScopeId,
		/// None when no scope declares the name: a global.
		pub binding: Option<BindingId>,
		/// The identifier is assigned to, updated or bound by a destructuring assignment.
		pub write: bool,
		/// A member of the identifier's value is assigned to, updated or deleted.
		pub mutate: bool,
		/// The identifier's value is read: every reference but a plain assignment's target or a
		/// destructuring one's; a compound assignment or an update reads and writes.
		pub read: bool,
		/// What a write assigns: the right side of the assignment or the iterated expression of a
		/// `for-in` or `for-of`, as eslint-scope's `writeExpr`; none for an update.
		pub write_expr: Option<NodeId>,
		/// The identifier declares its binding again, `var x` twice: the binding itself stands for the
		/// first declaration, and this row writes when a value is bound here.
		pub declares: bool,
	}
}

/// What an identifier is in the analysis: the binding it declares, or the reference it makes.
#[derive(Clone, Copy, Debug)]
pub enum Role {
	Declares(BindingId),
	Reference(ReferenceId),
}

/// A table by node, dense: nodes are numbered, and a hash of the number cost more than the room.
/// Zero is empty so the room comes zeroed from the allocator.
#[derive(Debug)]
pub struct NodeTable<T>(Handed<u32>, std::marker::PhantomData<T>);

impl<T> Default for NodeTable<T> {
	fn default() -> Self {
		NodeTable(Handed::default(), std::marker::PhantomData)
	}
}

pub trait Packed: Copy {
	fn pack(self) -> u32;
	fn unpack(word: u32) -> Self;
}

impl Packed for ScopeId {
	fn pack(self) -> u32 {
		self
	}
	fn unpack(word: u32) -> Self {
		word
	}
}

// ids stay below 2^31: a node count bounds them, and the source is u32 long
impl Packed for Role {
	fn pack(self) -> u32 {
		match self {
			Role::Declares(binding) => binding << 1,
			Role::Reference(reference) => reference << 1 | 1,
		}
	}
	fn unpack(word: u32) -> Self {
		if word & 1 == 0 {
			Role::Declares(word >> 1)
		} else {
			Role::Reference(word >> 1)
		}
	}
}

impl<T: Packed> NodeTable<T> {
	fn sized(nodes: usize) -> Self {
		let mut table = NodeTable::default();
		table.reset(nodes);
		table
	}

	fn reset(&mut self, nodes: usize) {
		self.0.clear();
		self.0.resize(nodes, 0);
	}

	pub fn get(&self, id: NodeId) -> Option<T> {
		match self.0.get(id.index() as usize) {
			Some(&word) if word != 0 => Some(T::unpack(word - 1)),
			_ => None,
		}
	}

	fn insert(&mut self, id: NodeId, value: T) {
		debug_assert!(
			(id.index() as usize) < self.0.len(),
			"nodes are numbered before analysis"
		);
		self.0[id.index() as usize] = value.pack() + 1;
	}

	pub fn iter(&self) -> impl Iterator<Item = (NodeId, T)> + '_ {
		self.0
			.iter()
			.enumerate()
			.filter(|(_, w)| **w != 0)
			.map(|(i, w)| (NodeId::at(i as u32), T::unpack(w - 1)))
	}
}

crate::layout::record! {
	/// A piece of JavaScript a component holds, read on its own, and what the tables hold for it: the scope it
	/// sits in, and the scopes opened, the bindings declared and the references made inside it, each
	/// a range of its table since a piece is visited in one go.
	#[derive(Clone, Copy, Debug)]
	pub struct Root {
		pub node: NodeId,
		pub scope: ScopeId,
		pub scopes: [u32; 2],
		pub bindings: [u32; 2],
		pub references: [u32; 2],
	}
}

#[derive(Debug, Default)]
pub struct Scopes {
	pub scopes: Handed<Scope>,
	pub bindings: Handed<Binding>,
	pub references: Handed<Reference>,
	/// The pieces of JavaScript in a component, in the order a walk over the tree meets them;
	/// empty for a plain parse.
	pub roots: Handed<Root>,
	pub root_of: NodeTable<u32>,
	pub of_node: NodeTable<ScopeId>,
	pub of_identifier: NodeTable<Role>,
	/// The bindings each declaring node declares, and the write references each expression is
	/// assigned by: `Binding::declaration` and `Reference::write_expr` from the node's side.
	pub declared_by: ByNode,
	pub writes_of: ByNode,
	scratch: Scratch,
}

/// Ids grouped by node: each node's run behind its length in one list, and where it starts.
#[derive(Debug, Default)]
pub struct ByNode {
	pairs: Vec<(NodeId, u32)>,
	ids: Handed<u32>,
	starts: NodeTable<u32>,
}

impl ByNode {
	fn finish(&mut self, nodes: usize) {
		self.pairs.sort_unstable();
		self.ids.clear();
		self.starts.reset(nodes);
		let mut i = 0;
		while i < self.pairs.len() {
			let node = self.pairs[i].0;
			let len = self.pairs[i..].partition_point(|&(n, _)| n == node);
			self.starts.insert(node, self.ids.len() as u32);
			self.ids.push(len as u32);
			self.ids.extend(self.pairs[i..i + len].iter().map(|&(_, id)| id));
			i += len;
		}
	}

	pub fn get(&self, node: NodeId) -> &[u32] {
		let Some(at) = self.starts.get(node) else {
			return &[];
		};
		let at = at as usize;
		&self.ids[at + 1..at + 1 + self.ids[at] as usize]
	}

	fn clear(&mut self) {
		self.pairs.clear();
		self.ids.clear();
		self.starts.reset(0);
	}
}

/// The binder's working storage, kept between analyses.
#[derive(Debug, Default)]
struct Scratch {
	envs: Vec<Env>,
	open: Vec<u32>,
	env_of: Vec<u32>,
	owned: FastMap<BindingId, u32>,
	/// The name maps of earlier analyses by environment id, emptied: a document of the same shape
	/// finds each environment's map back where it was, so a root's room never lands on a small scope.
	names: Vec<FastMap<StrId, BindingId>>,
	links: Vec<Link>,
	marks: FastMap<(u32, StrId), u8>,
	exports: Vec<NodeId>,
}

/// What a name is declared as where no binding says so: a `var` on its way out of a block, a
/// type, a name only an `export` may use.
const VAR: u8 = 1;
const LEXICAL: u8 = 2;
const TYPE: u8 = 4;
const EXPORT_ONLY: u8 = 8;

/// A name map with room for more than this is freed rather than kept.
const POOLED_NAMES: usize = 1024;

/// Where names live while the analysis runs. A scope is one environment, but a function's
/// parameters and its body are two, so a default sees past what the body declares, and a
/// namespace block keeps what it does not export to itself, under the environment its blocks share.
#[derive(Debug, Default)]
struct Env {
	scope: ScopeId,
	parent: Option<u32>,
	names: FastMap<StrId, BindingId>,
	/// Where `var` stops.
	holds_var: bool,
	/// The first environment of its scope: leaving it leaves the scope.
	opens: bool,
	/// A function's parameters, where `arguments` is found unless the function is an arrow.
	parameters: bool,
	arrow: bool,
	/// The function's own `arguments`, once referred to.
	arguments: Option<BindingId>,
	/// The environments of the references named `arguments` this function is the nearest to; when
	/// it closes, each has found a declaration on its way or is the function's own.
	wants_arguments: Vec<u32>,
	/// A function's body, whose names come after its parameters'.
	body: bool,
	/// A namespace block's own names; what it exports goes to the parent.
	local: bool,
	/// A `catch` body, whose names come after its clause's.
	caught: bool,
	/// `marks` holds a `var` or a lexical name for it.
	marked: bool,
}

impl Scopes {
	/// Empties the tables for a tree of `nodes` nodes, keeping the room.
	pub fn clear(&mut self, nodes: usize) {
		self.scopes.clear();
		self.bindings.clear();
		self.references.clear();
		self.roots.clear();
		self.root_of.reset(nodes);
		self.of_node.reset(nodes);
		self.of_identifier.reset(nodes);
		self.declared_by.clear();
		self.writes_of.clear();
		self.scratch.owned.clear();
		self.scratch.marks.clear();
		self.scratch.exports.clear();
	}

	pub fn scope(&self, id: ScopeId) -> &Scope {
		&self.scopes[id as usize]
	}

	/// How many tables the decoder reads in place; a tree without analysis has none of them.
	pub const VIEWS: usize = 11;

	/// The per-node tables the decoder reads in place.
	pub fn views(&mut self) -> [&mut dyn Raw; Scopes::VIEWS] {
		[
			&mut self.scopes,
			&mut self.bindings,
			&mut self.references,
			&mut self.roots,
			&mut self.of_node.0,
			&mut self.of_identifier.0,
			&mut self.root_of.0,
			&mut self.declared_by.ids,
			&mut self.declared_by.starts.0,
			&mut self.writes_of.ids,
			&mut self.writes_of.starts.0,
		]
	}

	/// Marks the nodes with what the decoder links once a node is whole, in `late`, and those with
	/// a binding or a reference that are not identifiers, in `rare`.
	pub fn mark(&self, ast: &Ast, rare: &mut crate::ast::NodeSet, late: &mut crate::ast::NodeSet) {
		for &(node, _) in self.declared_by.pairs.iter().chain(&self.writes_of.pairs) {
			late.insert(node);
		}
		for root in self.roots.iter() {
			late.insert(root.node);
		}
		let nodes = self
			.bindings
			.iter()
			.filter_map(|b| b.node)
			.chain(self.references.iter().map(|r| r.node));
		for node in nodes {
			if !matches!(ast.node(node).kind, NodeKind::Identifier { .. }) {
				rare.insert(node);
			}
		}
	}

	pub fn binding(&self, id: BindingId) -> &Binding {
		&self.bindings[id as usize]
	}

	pub fn reference(&self, id: ReferenceId) -> &Reference {
		&self.references[id as usize]
	}
}

/// What a node is visited as.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Mode {
	Expression,
	/// A pattern that declares bindings of this kind.
	Declare(BindingKind),
}

/// Runs an analysis under one outermost scope and puts the answer on the tree.
/// Returns the first name the tree declares against the rules, and the exports to retype.
fn analyze_with(
	ast: &mut Ast,
	kind: ScopeKind,
	root: NodeId,
	erase: bool,
	f: impl FnOnce(&mut Binder),
) -> (Option<SyntaxError>, Vec<NodeId>, bool) {
	let reused = ast.scopes.take();
	let mut binder = Binder::new(ast, reused, erase);
	binder.enter(kind, Some(root), false);
	f(&mut binder);
	binder.exit();
	let walked = (
		binder.out.scopes.len(),
		binder.out.bindings.len(),
		binder.out.references.len(),
	);
	binder.resolve_all();
	debug_assert_eq!(
		walked,
		(
			binder.out.scopes.len(),
			binder.out.bindings.len(),
			binder.out.references.len()
		),
		"resolution links what the walk declared, it declares nothing"
	);
	let Binder {
		mut out,
		mut envs,
		open,
		mut env_of,
		owned,
		links,
		marks,
		exports,
		error,
		retyped,
		again,
		..
	} = binder;
	for (id, binding) in out.bindings.iter().enumerate() {
		if let Some(declaration) = binding.declaration {
			out.declared_by.pairs.push((declaration, id as BindingId));
		}
	}
	for (id, reference) in out.references.iter().enumerate() {
		if let Some(expression) = reference.write_expr {
			out.writes_of.pairs.push((expression, id as ReferenceId));
		}
	}
	out.declared_by.finish(ast.nodes.len());
	out.writes_of.finish(ast.nodes.len());
	let mut names = std::mem::take(&mut out.scratch.names);
	if names.len() < envs.len() {
		names.resize_with(envs.len(), FastMap::default);
	}
	for (i, mut env) in envs.drain(..).enumerate() {
		env.names.clear();
		names[i] = if env.names.capacity() > POOLED_NAMES {
			FastMap::default()
		} else {
			env.names
		};
	}
	env_of.clear();
	out.scratch = Scratch {
		envs,
		open,
		env_of,
		owned,
		names,
		links,
		marks,
		exports,
	};
	ast.scopes = Some(out);
	(error, retyped, again)
}

/// Analyzes an answer: a component from its root, a program in a scope of its own. Returns the
/// first name declared against the rules. With `erase`, an export of a name declared only as a
/// type is an export of a type, which only the whole program tells: the tree is marked and read again.
pub(crate) fn analyze(ast: &mut Ast, root: NodeId, erase: bool) -> Option<SyntaxError> {
	let run = |ast: &mut Ast| match ast.node(root).kind {
		NodeKind::Program { body } => analyze_with(ast, ScopeKind::Module, root, erase, |b| b.program(body, false)),
		_ => analyze_with(ast, ScopeKind::Module, root, erase, |b| b.visit(root, Mode::Expression)),
	};
	let (error, retyped, again) = run(ast);
	for node in retyped {
		ast.extras.entry(node).export_kind = Some(Kind::Type);
	}
	if again && error.is_none() { run(ast).0 } else { error }
}

pub(crate) struct Binder<'a> {
	ast: &'a Ast,
	out: Scopes,
	envs: Vec<Env>,
	/// The environments open here, innermost last.
	open: Vec<u32>,
	/// The node whose pattern is being declared, for `Binding::declaration`.
	declaring: Option<NodeId>,
	/// What the target being visited is assigned, for `Reference::write_expr`.
	writing: Option<NodeId>,
	/// The target being visited is read as well: a compound assignment or an update.
	compound: bool,
	/// What the declarations being visited are initialized with: an initializer, the iterated
	/// expression of a `for-in` or `for-of`, or a parameter's default.
	initializing: Option<NodeId>,
	/// The environment an `export` was met in: what it declares there is the namespace's to share.
	exporting: Option<u32>,
	/// The environment of each reference, parallel to `Scopes::references`.
	env_of: Vec<u32>,
	/// The shared environment a binding owns, for declarations that merge: namespaces and enums.
	owned: FastMap<BindingId, u32>,
	arguments: Option<StrId>,
	this_name: Option<StrId>,
	/// Whether any node has decorators.
	// looked up at every node of a tree that has none instead, a parse with scopes took 1 to 2% longer
	decorated: bool,
	/// What the links of the chains being walked down hold after the links they nest, the last
	/// link met last.
	links: Vec<Link>,
	/// What a name is declared as besides its binding, by environment.
	marks: FastMap<(u32, StrId), u8>,
	/// The program's export lists, and with `erase` its default export of a name.
	exports: Vec<NodeId>,
	/// The environment of the program's own statements.
	top: u32,
	/// Inside `declare global`, whose types the program may export.
	global: bool,
	/// A snippet's parameters are being declared: two of one name clash as a function's do.
	snippet: bool,
	/// Inside `import type`, whose names bind nothing.
	typed: bool,
	erase: bool,
	error: Option<SyntaxError>,
	retyped: Vec<NodeId>,
	/// A retyped export was referred to: the tree is read again without it.
	again: bool,
}

/// What a link of a chain holds after the link it nests: the chain's operand or property to its
/// right, or a call's arguments.
#[derive(Clone, Copy, Debug)]
enum Link {
	Node(NodeId),
	List(List),
}

impl<'a> Binder<'a> {
	fn new(ast: &'a Ast, reused: Option<Scopes>, erase: bool) -> Self {
		let mut out = match reused {
			Some(mut scopes) => {
				scopes.clear(ast.nodes.len());
				scopes
			}
			None => Scopes {
				of_node: NodeTable::sized(ast.nodes.len()),
				of_identifier: NodeTable::sized(ast.nodes.len()),
				root_of: NodeTable::sized(ast.nodes.len()),
				..Scopes::default()
			},
		};
		let Scratch {
			envs,
			open,
			env_of,
			owned,
			names,
			links,
			marks,
			exports,
		} = std::mem::take(&mut out.scratch);
		out.scratch.names = names;
		Binder {
			ast,
			out,
			envs,
			open,
			declaring: None,
			writing: None,
			compound: false,
			initializing: None,
			exporting: None,
			env_of,
			owned,
			arguments: ast.strings.find("arguments"),
			this_name: ast.strings.find("this"),
			decorated: ast.extras.records().iter().any(|extras| extras.decorators.is_some()),
			links,
			marks,
			exports,
			top: 0,
			global: false,
			snippet: false,
			typed: false,
			erase,
			error: None,
			retyped: Vec::new(),
			again: false,
		}
	}

	/// The identifier a qualified name starts from.
	fn leftmost(&self, mut id: NodeId) -> Option<NodeId> {
		loop {
			match self.kind(id) {
				NodeKind::Identifier { .. } => return Some(id),
				NodeKind::QualifiedName { left, .. } => id = left,
				_ => return None,
			}
		}
	}

	fn kind(&self, id: NodeId) -> NodeKind {
		self.ast.node(id).kind
	}

	fn env(&self) -> u32 {
		*self.open.last().unwrap()
	}

	fn current(&self) -> ScopeId {
		self.envs[self.env() as usize].scope
	}

	pub(crate) fn enter(&mut self, kind: ScopeKind, node: Option<NodeId>, arrow: bool) {
		let parent = self.open.last().map(|&env| self.envs[env as usize].scope);
		let function_depth =
			parent.map_or(0, |p| self.out.scopes[p as usize].function_depth) + u32::from(kind == ScopeKind::Function);
		let id = self.out.scopes.len() as ScopeId;
		self.out.scopes.push(Scope {
			kind,
			node,
			parent,
			function_depth,
			top_level_await: false,
		});
		if let Some(node) = node {
			self.out.of_node.insert(node, id);
		}
		let function = kind == ScopeKind::Function;
		self.open_env(Env {
			scope: id,
			holds_var: kind.holds_var() && !function,
			opens: true,
			parameters: function,
			arrow,
			caught: kind == ScopeKind::Block && parent.is_some_and(|p| self.out.scopes[p as usize].kind == ScopeKind::Catch),
			..Env::default()
		});
	}

	fn open_env(&mut self, mut env: Env) {
		let id = self.envs.len() as u32;
		env.parent = self.open.last().copied();
		env.names = self
			.out
			.scratch
			.names
			.get_mut(id as usize)
			.map(std::mem::take)
			.unwrap_or_default();
		self.envs.push(env);
		self.open.push(id);
	}

	/// A function's body, after its parameters.
	fn open_body(&mut self) {
		let scope = self.current();
		self.open_env(Env {
			scope,
			holds_var: true,
			body: true,
			..Env::default()
		});
	}

	/// A namespace block's own environment, under the one its blocks share, which is open.
	fn open_local(&mut self, shared: u32) {
		let scope = self.envs[shared as usize].scope;
		self.open_env(Env {
			scope,
			holds_var: true,
			local: true,
			..Env::default()
		});
	}

	/// Opens the scope a binding owns, or reopens it when the binding declared one before, as
	/// the blocks of one namespace share what they export.
	pub(crate) fn enter_owned(&mut self, kind: ScopeKind, node: NodeId, binding: Option<BindingId>) {
		if let Some(&shared) = binding.and_then(|b| self.owned.get(&b)) {
			self.out.of_node.insert(node, self.envs[shared as usize].scope);
			self.open.push(shared);
			self.open_local(shared);
			return;
		}
		self.enter(kind, Some(node), false);
		let shared = self.env();
		if let Some(binding) = binding {
			self.owned.insert(binding, shared);
		}
		if kind == ScopeKind::Namespace {
			self.open_local(shared);
		}
	}

	/// The binding an identifier declares, once declared.
	pub(crate) fn declared_by(&self, node: NodeId) -> Option<BindingId> {
		match self.out.of_identifier.get(node)? {
			Role::Declares(binding) => Some(binding),
			Role::Reference(reference) => {
				let reference = &self.out.references[reference as usize];
				reference.declares.then_some(reference.binding?)
			}
		}
	}

	/// Leaves the scope: its environments close, the one that opened it last.
	pub(crate) fn exit(&mut self) {
		while let Some(env) = self.open.pop() {
			if self.envs[env as usize].opens {
				if self.envs[env as usize].parameters && !self.envs[env as usize].arrow {
					self.settle_arguments(env);
				}
				break;
			}
		}
	}

	/// The function at `function` is complete, so are the declarations between it and each
	/// reference to `arguments` it is the nearest function to: the reference that meets none on
	/// its way is the function's own, declared here, while the piece of the tree is still being
	/// walked.
	fn settle_arguments(&mut self, function: u32) {
		let (Some(name), wants) = (
			self.arguments,
			std::mem::take(&mut self.envs[function as usize].wants_arguments),
		) else {
			return;
		};
		for mut env in wants {
			let implicit = loop {
				if self.envs[env as usize].names.contains_key(&name) {
					break false;
				}
				if env == function {
					break true;
				}
				env = self.envs[env as usize].parent.unwrap();
			};
			if implicit {
				self.implicit_arguments(function);
			}
		}
	}

	/// The nearest function around here that has an `arguments` of its own.
	fn nearest_function(&self) -> Option<u32> {
		self.open
			.iter()
			.rev()
			.copied()
			.find(|&env| self.envs[env as usize].parameters && !self.envs[env as usize].arrow)
	}

	/// Every reference resolved, once everything is declared: through its environment and those
	/// around it, to the function's own `arguments` at a parameter boundary, else to nothing.
	/// Nothing is declared here: the walk declared everything, the implicit `arguments` included.
	fn resolve_all(&mut self) {
		for i in 0..self.out.references.len() {
			if self.out.references[i].declares {
				continue;
			}
			let NodeKind::Identifier { name } = self.kind(self.out.references[i].node) else {
				unreachable!()
			};
			let mut env = Some(self.env_of[i]);
			let binding = loop {
				let Some(at) = env else { break None };
				let here = &self.envs[at as usize];
				if let Some(&binding) = here.names.get(&name) {
					break Some(binding);
				}
				if here.parameters && !here.arrow && Some(name) == self.arguments {
					debug_assert!(here.arguments.is_some(), "an `arguments` the walk did not settle");
					break here.arguments;
				}
				env = here.parent;
			};
			self.out.references[i].binding = binding;
		}
	}

	fn implicit_arguments(&mut self, env: u32) {
		if self.envs[env as usize].arguments.is_some() {
			return;
		}
		let id = self.out.bindings.len() as BindingId;
		self.out.bindings.push(Binding {
			name: self.arguments.unwrap(),
			kind: BindingKind::Arguments,
			scope: self.envs[env as usize].scope,
			node: None,
			declaration: None,
			write: true,
		});
		self.envs[env as usize].arguments = Some(id);
	}

	fn declare_in(&mut self, env: u32, name: StrId, kind: BindingKind, node: Option<NodeId>) -> BindingId {
		let id = self.out.bindings.len() as BindingId;
		self.out.bindings.push(Binding {
			name,
			kind,
			scope: self.envs[env as usize].scope,
			node,
			declaration: node.and(self.declaring),
			write: false,
		});
		self.envs[env as usize].names.insert(name, id);
		id
	}

	/// Records what `node` declares, once per identifier: a class name declares the outer binding,
	/// and the one inside its body shares the identifier. A new binding is its own first
	/// declaration; declaring it again is a reference that writes when a value is bound here.
	fn declared(&mut self, node: NodeId, binding: BindingId, kind: BindingKind, new: bool) {
		if self.out.of_identifier.get(node).is_some() {
			return;
		}
		let (write, write_expr) = match kind {
			BindingKind::Var | BindingKind::Let | BindingKind::Const | BindingKind::Using | BindingKind::AwaitUsing => {
				(self.initializing.is_some(), self.initializing)
			}
			BindingKind::Param => (true, self.initializing),
			_ => (true, None),
		};
		if new {
			self.out.bindings[binding as usize].write = write;
			self.out.of_identifier.insert(node, Role::Declares(binding));
			return;
		}
		let id = self.out.references.len() as ReferenceId;
		self.out.references.push(Reference {
			node,
			scope: self.current(),
			binding: Some(binding),
			write,
			mutate: false,
			read: false,
			write_expr,
			declares: true,
		});
		self.env_of.push(self.env());
		self.out.of_identifier.insert(node, Role::Reference(id));
	}

	/// Declares `node`, an identifier, as `declaration` does: in the current scope, or for `var` in
	/// the nearest scope that holds it. A name declared twice keeps its first binding.
	pub(crate) fn declare_by(&mut self, node: NodeId, kind: BindingKind, declaration: NodeId) {
		let outer = self.declaring.replace(declaration);
		self.declare(node, kind);
		self.declaring = outer;
	}

	/// Runs `f` with `declaration` as what the patterns it visits declare.
	fn declaring<T>(&mut self, declaration: NodeId, f: impl FnOnce(&mut Self) -> T) -> T {
		let outer = self.declaring.replace(declaration);
		let result = f(self);
		self.declaring = outer;
		result
	}

	/// Runs `f` with `expression` as what the declarations it visits are initialized with.
	fn initializing<T>(&mut self, expression: Option<NodeId>, f: impl FnOnce(&mut Self) -> T) -> T {
		let outer = std::mem::replace(&mut self.initializing, expression);
		let result = f(self);
		self.initializing = outer;
		result
	}

	/// Runs `f` with `expression` as what the targets it visits are assigned, `compound` when
	/// they are read too.
	fn writing<T>(&mut self, expression: Option<NodeId>, compound: bool, f: impl FnOnce(&mut Self) -> T) -> T {
		let outer = (
			std::mem::replace(&mut self.writing, expression),
			std::mem::replace(&mut self.compound, compound),
		);
		let result = f(self);
		(self.writing, self.compound) = outer;
		result
	}

	/// Runs `f` under an `export`: what it declares right here, a namespace block shares.
	fn exported<T>(&mut self, f: impl FnOnce(&mut Self) -> T) -> T {
		let outer = self.exporting.replace(self.env());
		let result = f(self);
		self.exporting = outer;
		result
	}

	/// The environment a declaration here goes to.
	fn declaring_env(&self, var: bool) -> u32 {
		let mut env = self.env();
		if self.exporting == Some(env) && self.envs[env as usize].local {
			env = self.envs[env as usize].parent.unwrap();
		}
		if var {
			while !self.envs[env as usize].holds_var {
				match self.envs[env as usize].parent {
					Some(parent) => env = parent,
					None => break,
				}
			}
		}
		env
	}

	fn declare(&mut self, node: NodeId, kind: BindingKind) {
		let NodeKind::Identifier { name } = self.kind(node) else {
			return;
		};
		if self.ast.str(name).is_empty() {
			return;
		}
		let env = self.declaring_env(kind.is_var());
		let here = &self.envs[env as usize];
		// a body that declares a parameter's name again keeps the parameter's binding
		let existing = here.names.get(&name).copied().or_else(|| {
			here.body
				.then(|| self.envs[here.parent.unwrap() as usize].names.get(&name).copied())
				.flatten()
		});
		if existing.is_some() || here.marked || here.caught || env != self.env() {
			self.clash(node, name, kind, env, existing);
		}
		if let Some(existing) = existing {
			self.declared(node, existing, kind, false);
			return;
		}
		let id = self.declare_in(env, name, kind, Some(node));
		self.declared(node, id, kind, true);
	}

	fn fail(&mut self, node: NodeId, code: Code, name: Option<StrId>) {
		if self.error.is_none() {
			let error = SyntaxError::new(self.ast.node(node).start, code);
			self.error = Some(name.map_or(error, |name| error.arg(name)));
		}
	}

	fn mark(&mut self, env: u32, name: StrId, bits: u8) {
		*self.marks.entry((env, name)).or_default() |= bits;
		self.envs[env as usize].marked |= bits & (VAR | LEXICAL) != 0;
	}

	fn noted(&self, env: u32, name: StrId) -> u8 {
		self.marks.get(&(env, name)).copied().unwrap_or(0)
	}

	/// What a binding found in `env` holds its name as: a function is a `var` in a function's
	/// body and lexical elsewhere, and a signature, an enum or a namespace holds no name.
	fn bits_of(&self, binding: BindingId, env: u32) -> u8 {
		let binding = &self.out.bindings[binding as usize];
		match binding.kind {
			BindingKind::Var | BindingKind::Param => VAR,
			BindingKind::Let
			| BindingKind::Const
			| BindingKind::Using
			| BindingKind::AwaitUsing
			| BindingKind::Class
			| BindingKind::Import
			| BindingKind::CatchParam => LEXICAL,
			BindingKind::Function if self.signature(binding.declaration) => 0,
			BindingKind::Function if self.envs[env as usize].body => VAR,
			BindingKind::Function => LEXICAL,
			_ => 0,
		}
	}

	fn signature(&self, declaration: Option<NodeId>) -> bool {
		declaration.is_some_and(|id| matches!(self.kind(id), NodeKind::DeclareFunction { .. }))
	}

	/// What `name` is declared as in `env` alone.
	fn own(&self, env: u32, name: StrId) -> u8 {
		let here = &self.envs[env as usize];
		let marked = if here.marked { self.noted(env, name) } else { 0 };
		marked | here.names.get(&name).map_or(0, |&binding| self.bits_of(binding, env))
	}

	/// What `name` is declared as in the scope `env` is the last environment of.
	fn held(&self, env: u32, name: StrId) -> u8 {
		let here = &self.envs[env as usize];
		let before = if here.body || here.caught {
			self.own(here.parent.unwrap(), name)
		} else {
			0
		};
		before | self.own(env, name)
	}

	/// Raises a name declared against the rules of where it stands: a lexical name its scope
	/// holds, a `var` that leaves a scope holding it lexically, a parameter named twice. What a
	/// component's markup declares is the compiler's to report.
	#[cold]
	#[inline(never)]
	fn clash(&mut self, node: NodeId, name: StrId, kind: BindingKind, env: u32, existing: Option<BindingId>) {
		let at = self.env();
		let var = match kind {
			BindingKind::Param | BindingKind::Pattern => {
				if existing.is_some() && (kind == BindingKind::Param || self.snippet) {
					self.fail(node, Code::DuplicateParameter, None);
				}
				return;
			}
			BindingKind::Var => true,
			BindingKind::Function if self.signature(self.declaring) => return,
			BindingKind::Function => self.envs[at as usize].body,
			// a `catch` clause's lone name is the one a `var` of its body may repeat
			BindingKind::CatchParam if self.simple_catch(at) => return,
			BindingKind::Let
			| BindingKind::Const
			| BindingKind::Using
			| BindingKind::AwaitUsing
			| BindingKind::Class
			| BindingKind::Import
			| BindingKind::CatchParam => false,
			_ => return,
		};
		let scope = &self.out.scopes[self.envs[at as usize].scope as usize];
		let markup = match scope.kind {
			ScopeKind::Fragment => true,
			ScopeKind::Block => scope.node.is_some_and(|n| self.kind(n).is_svelte()),
			_ => false,
		};
		if markup {
			return;
		}
		// what a namespace block exports is its own name too, whichever block declared it first
		let shared = env != at && self.envs[at as usize].local;
		if !var {
			if self.held(at, name) & (LEXICAL | VAR) != 0 {
				self.fail(node, Code::Redeclaration, Some(name));
			}
			if existing.is_some() || shared {
				self.mark(at, name, LEXICAL);
			}
			return;
		}
		let mut passed = at;
		loop {
			let held = self.own(passed, name);
			if held & LEXICAL != 0 && !self.simple_catch(passed) {
				self.fail(node, Code::Redeclaration, Some(name));
			}
			let last = shared || passed == env;
			if !last || shared || existing.is_some_and(|binding| self.bits_of(binding, env) & VAR == 0) {
				self.mark(passed, name, VAR);
			}
			if last {
				return;
			}
			passed = self.envs[passed as usize].parent.unwrap();
		}
	}

	/// Whether `env` is a `catch` clause's whose parameter is a lone name.
	fn simple_catch(&self, env: u32) -> bool {
		let scope = &self.out.scopes[self.envs[env as usize].scope as usize];
		scope.kind == ScopeKind::Catch
			&& matches!(
				scope.node.map(|clause| self.kind(clause)),
				Some(NodeKind::CatchClause { param: Some(param), .. })
					if matches!(self.kind(param), NodeKind::Identifier { .. })
			)
	}

	/// A type's name: a scope holds an alias's once.
	fn declare_type(&mut self, id: NodeId, unique: bool) {
		let NodeKind::Identifier { name } = self.kind(id) else {
			return;
		};
		let held = self.marks.entry((self.env(), name)).or_default();
		let twice = unique && *held & TYPE != 0;
		*held |= TYPE;
		if twice {
			self.fail(id, Code::TypeRedeclaration, Some(name));
		} else if self.global {
			self.mark(self.top, name, EXPORT_ONLY);
		}
	}

	/// A name that binds nothing and that an `export` may still use: a type's import.
	fn export_only(&mut self, id: NodeId) {
		if let NodeKind::Identifier { name } = self.kind(id) {
			self.mark(self.env(), name, EXPORT_ONLY);
		}
	}

	/// A program's statements, then what only its end tells of its exports: the name none of its
	/// statements declares, unless a component's markup may, and with `erase` the names declared
	/// as types alone.
	pub(crate) fn program(&mut self, body: List, script: bool) {
		self.top = self.env();
		self.statements(body);
		if self.exports.is_empty() {
			return;
		}
		let mut undeclared: Option<(StrId, NodeId)> = None;
		let exports = std::mem::take(&mut self.exports);
		for &statement in &exports {
			match self.kind(statement) {
				NodeKind::ExportNamedDeclaration { specifiers, .. } => {
					for &specifier in self.ast.list(specifiers).iter().flatten() {
						if let NodeKind::ExportSpecifier { local, .. } = self.kind(specifier)
							&& let Some(name) = self.undeclared(statement, specifier, local)
							&& undeclared.is_none_or(|(first, _)| first == name)
						{
							undeclared = Some((name, local));
						}
					}
				}
				NodeKind::ExportDefaultDeclaration { declaration } => {
					self.undeclared(statement, statement, declaration);
				}
				_ => unreachable!(),
			}
		}
		self.exports = exports;
		self.exports.clear();
		if let (false, Some((name, local))) = (script, undeclared) {
			self.fail(local, Code::UndefinedExport, Some(name));
		}
	}

	/// The name `local` exports when nothing the program's own statements declare has it. With
	/// `erase`, a name they declare as a type alone makes `marked` an export of a type.
	fn undeclared(&mut self, statement: NodeId, marked: NodeId, local: NodeId) -> Option<StrId> {
		let NodeKind::Identifier { name } = self.kind(local) else {
			return None;
		};
		let binding = self.envs[self.top as usize].names.get(&name).copied();
		let marks = self.noted(self.top, name);
		if binding.is_none() && marks == 0 {
			return Some(name);
		}
		if self.erase
			&& (marks | binding.map_or(0, |binding| self.bits_of(binding, self.top))) & (VAR | LEXICAL) == 0
			&& !self.ast.types_only(marked)
		{
			// what an `export type` lists was not referred to
			self.again |= !self.ast.types_only(statement);
			self.retyped.push(marked);
		}
		None
	}

	/// What `declare global` declares with `var`, the program may export.
	fn share_global(&mut self) {
		let local = self.env();
		for env in [local, self.envs[local as usize].parent.unwrap()] {
			let names: Vec<StrId> = self.envs[env as usize]
				.names
				.iter()
				.filter(|&(_, &binding)| self.out.bindings[binding as usize].kind == BindingKind::Var)
				.map(|(&name, _)| name)
				.collect();
			for name in names {
				self.mark(self.top, name, EXPORT_ONLY);
			}
		}
	}

	/// `import type a = require('a')` binds nothing and holds its name as an import does.
	fn import_type_equals(&mut self, id: NodeId) {
		let NodeKind::Identifier { name } = self.kind(id) else {
			return;
		};
		let at = self.env();
		if self.held(at, name) & (LEXICAL | VAR) != 0 {
			self.fail(id, Code::Redeclaration, Some(name));
		}
		self.mark(at, name, LEXICAL);
	}

	pub(crate) fn reference(&mut self, node: NodeId, write: bool, mutate: bool) {
		if let NodeKind::Identifier { name } = self.kind(node)
			&& self.ast.str(name).is_empty()
		{
			return;
		}
		let id = self.out.references.len() as ReferenceId;
		self.out.references.push(Reference {
			node,
			scope: self.current(),
			binding: None,
			write,
			mutate,
			read: !write || self.compound,
			write_expr: if write { self.writing } else { None },
			declares: false,
		});
		self.env_of.push(self.env());
		if let NodeKind::Identifier { name } = self.kind(node)
			&& Some(name) == self.arguments
			&& let Some(function) = self.nearest_function()
		{
			let env = self.env();
			self.envs[function as usize].wants_arguments.push(env);
		}
		self.out.of_identifier.insert(node, Role::Reference(id));
	}

	pub(crate) fn statements(&mut self, list: List) {
		self.list(list, Mode::Expression);
	}

	fn list(&mut self, list: List, mode: Mode) {
		for &id in self.ast.list(list).iter().flatten() {
			self.visit(id, mode);
		}
	}

	fn maybe(&mut self, id: Option<NodeId>, mode: Mode) {
		if let Some(id) = id {
			self.visit(id, mode);
		}
	}

	/// The identifier at the root of a member chain, whose value a write to the chain mutates.
	fn mutated_root(&self, mut id: NodeId) -> Option<NodeId> {
		loop {
			match self.kind(id) {
				NodeKind::Identifier { .. } => return Some(id),
				NodeKind::MemberExpression { object, .. } => id = object,
				NodeKind::ChainExpression { expression } => id = expression,
				_ => id = self.ast.wrapped(id)?,
			}
		}
	}

	/// Whether an assignment target is a member expression, through parens and wrappers.
	fn is_member(&self, mut id: NodeId) -> bool {
		loop {
			match self.kind(id) {
				NodeKind::MemberExpression { .. } => return true,
				NodeKind::ChainExpression { expression } => id = expression,
				_ => match self.ast.wrapped(id) {
					Some(inner) => id = inner,
					None => return false,
				},
			}
		}
	}

	/// A member expression as an assignment target: its parts are read, its root mutated.
	fn assign_member(&mut self, id: NodeId) {
		let root = self.mutated_root(id);
		self.visit_member_target(id, root);
	}

	fn visit_member_target(&mut self, mut id: NodeId, root: Option<NodeId>) {
		let mut links = 0;
		loop {
			match self.kind(id) {
				NodeKind::Identifier { .. } if Some(id) == root => break self.reference(id, false, true),
				NodeKind::MemberExpression {
					object,
					property,
					computed,
					..
				} => {
					if computed {
						self.links.push(Link::Node(property));
						links += 1;
					}
					id = object;
				}
				NodeKind::ChainExpression { expression } => id = expression,
				_ => match self.ast.wrapped(id) {
					Some(inner) => id = inner,
					None => break self.visit(id, Mode::Expression),
				},
			}
		}
		self.back_up(links);
	}

	/// What the last `count` links of the chains walked down hold after the links they nest, the
	/// innermost link's first.
	#[inline(always)]
	fn back_up(&mut self, count: u32) {
		for _ in 0..count {
			match self.links.pop().unwrap() {
				Link::Node(id) => self.visit(id, Mode::Expression),
				Link::List(list) => self.list(list, Mode::Expression),
			}
		}
	}

	fn decorators(&mut self, id: NodeId) {
		if let Some(decorators) = self.ast.extras.get(id).and_then(|e| e.decorators) {
			for &decorator in self.ast.list(decorators).iter().flatten() {
				self.visit(decorator, Mode::Expression);
			}
		}
	}

	fn function(&mut self, id: NodeId, params: List, body: NodeId, arrow: bool) {
		// a parameter's decorators are evaluated where the function is defined
		if self.decorated {
			for &param in self.ast.list(params).iter().flatten() {
				self.decorators(param);
			}
		}
		self.enter(ScopeKind::Function, Some(id), arrow);
		// a TypeScript `this` parameter is a type position and binds nothing
		let mut this = false;
		for &param in self.ast.list(params).iter().flatten() {
			if matches!(self.kind(param), NodeKind::Identifier { name } if Some(name) == self.this_name) {
				if std::mem::replace(&mut this, true) {
					self.fail(param, Code::DuplicateParameter, None);
				}
				continue;
			}
			self.initializing(None, |b| {
				b.declaring(id, |b| b.visit_with(param, Mode::Declare(BindingKind::Param), false))
			});
		}
		self.open_body();
		match self.kind(body) {
			NodeKind::BlockStatement { body } => self.statements(body),
			_ => self.visit(body, Mode::Expression),
		}
		self.exit();
	}

	/// A class body: a class expression binds its own name inside, a declaration's body sees the
	/// declaration's binding.
	fn class(&mut self, id: NodeId, class: crate::ast::Class, expression: bool) {
		self.enter(ScopeKind::Class, Some(id), false);
		if let (true, Some(name)) = (expression, class.id) {
			self.declare_by(name, BindingKind::ClassName, id);
		}
		self.maybe(class.super_class, Mode::Expression);
		self.visit(class.body, Mode::Expression);
		self.exit();
	}

	fn declaration_kind(kind: VariableKind) -> BindingKind {
		match kind {
			VariableKind::Var => BindingKind::Var,
			VariableKind::Let => BindingKind::Let,
			VariableKind::Const => BindingKind::Const,
			VariableKind::Using => BindingKind::Using,
			VariableKind::AwaitUsing => BindingKind::AwaitUsing,
		}
	}

	fn for_head_declares(&self, head: Option<NodeId>) -> bool {
		head.is_some_and(
			|id| matches!(self.kind(id), NodeKind::VariableDeclaration { kind, .. } if kind != VariableKind::Var),
		)
	}

	pub(crate) fn visit(&mut self, id: NodeId, mode: Mode) {
		self.visit_with(id, mode, true);
	}

	/// An element: what its `let:` directives name is declared in a scope over its attributes and
	/// its fragment, and the fragment has a scope of its own.
	fn element(&mut self, id: NodeId, this: Option<NodeId>, attributes: List, fragment: NodeId) {
		if let Some(this) = this {
			self.field_value(this);
		}
		let named = |b: &Self, i: u32| match b.ast.nth(attributes, i).map(|attribute| b.kind(attribute)) {
			Some(NodeKind::Directive {
				ty: crate::ast::DirectiveType::Let,
				expression,
				..
			}) => expression,
			_ => None,
		};
		let declares = (0..attributes.len).any(|i| named(self, i).is_some());
		if declares {
			self.enter(ScopeKind::Block, Some(id), false);
			for i in 0..attributes.len {
				if let Some(pattern) = named(self, i) {
					self.root(pattern, |b| b.visit(pattern, Mode::Declare(BindingKind::Pattern)));
				}
			}
		}
		for i in 0..attributes.len {
			if let Some(attribute) = self.ast.nth(attributes, i) {
				self.field_value(attribute);
			}
		}
		self.enter(ScopeKind::Fragment, Some(fragment), false);
		self.field_value(fragment);
		self.exit();
		if declares {
			self.exit();
		}
	}

	/// A body: its fragment's scope, where what its block names for it is declared.
	fn body(&mut self, pattern: Option<NodeId>, fragment: Option<NodeId>) {
		let Some(fragment) = fragment else { return };
		self.enter(ScopeKind::Fragment, Some(fragment), false);
		if let Some(pattern) = pattern {
			self.root(pattern, |b| b.visit(pattern, Mode::Declare(BindingKind::Pattern)));
		}
		self.field_value(fragment);
		self.exit();
	}

	/// Each node a list of Svelte's holds.
	fn held_all(&mut self, children: List) {
		for i in 0..children.len {
			if let Some(child) = self.ast.nth(children, i) {
				self.field_value(child);
			}
		}
	}

	/// What a node of Svelte's holds: another of them visited as such, JavaScript as a root of its own.
	fn field_value(&mut self, child: NodeId) {
		if self.kind(child).is_svelte() {
			self.visit(child, Mode::Expression);
		} else {
			self.root(child, |b| b.visit(child, Mode::Expression));
		}
	}

	/// Visits a piece of JavaScript the walker read on its own, recording what the tables gain for it.
	fn root(&mut self, node: NodeId, f: impl FnOnce(&mut Self)) {
		let index = self.out.roots.len() as u32;
		let from = (
			self.out.scopes.len() as u32,
			self.out.bindings.len() as u32,
			self.out.references.len() as u32,
		);
		self.out.roots.push(Root {
			node,
			scope: self.current(),
			scopes: [from.0; 2],
			bindings: [from.1; 2],
			references: [from.2; 2],
		});
		self.out.root_of.insert(node, index);
		f(self);
		let root = &mut self.out.roots[index as usize];
		root.scopes[1] = self.out.scopes.len() as u32;
		root.bindings[1] = self.out.bindings.len() as u32;
		root.references[1] = self.out.references.len() as u32;
	}

	fn visit_with(&mut self, mut id: NodeId, mut mode: Mode, extras: bool) {
		// a chain is a loop of the parser's: it nests the tree deeper than the parser recursed
		let mut links = 0;
		let mut extras = extras;
		while let Some(link) = self.visit_node(id, mode, extras, &mut links) {
			(id, mode, extras) = (link.0, link.1, true);
		}
		self.back_up(links);
	}

	/// Visits the node at `id`, or, at a link of a chain, pushes what it holds after the link it
	/// nests to `links` and answers that link, with the mode it is visited in.
	#[inline(always)]
	fn visit_node(&mut self, id: NodeId, mode: Mode, extras: bool, links: &mut u32) -> Option<(NodeId, Mode)> {
		use NodeKind::*;
		if extras && self.decorated {
			self.decorators(id);
		}
		match self.kind(id) {
			Fragment { nodes: held } | DebugTag { identifiers: held } => self.held_all(held),
			Text | TextDecoded { .. } | MarkupComment => {}
			// a stylesheet holds no JavaScript
			StyleElement { .. }
			| StyleSheet { .. }
			| CssComment
			| CssCommentAt { .. }
			| Atrule { .. }
			| CssRule { .. }
			| SelectorList { .. }
			| ComplexSelector { .. }
			| RelativeSelector { .. }
			| NamedSelector { .. }
			| TypeSelector { .. }
			| TypeSelectorIn { .. }
			| PseudoClassSelector { .. }
			| PseudoElementSelector { .. }
			| PseudoElementSelectorOf { .. }
			| AttributeSelector { .. }
			| Nth
			| Percentage
			| CssBlock { .. }
			| Declaration { .. } => {}
			ExpressionTag { expression: held }
			| HtmlTag { expression: held }
			| RenderTag { expression: held }
			| AttachTag { expression: held }
			| SpreadAttribute { expression: held }
			| ConstTag { declaration: held }
			| DeclarationTag { declaration: held }
			| AttributeTag { value: held, .. }
			| StyleDirectiveTag { value: held, .. } => self.field_value(held),
			Attribute { value: held, .. } | StyleDirective { value: held, .. } => self.held_all(held),
			AttributeFlag { .. } | StyleDirectiveFlag { .. } => {}
			// what a `let:` directive names is declared by its element
			Directive {
				ty: crate::ast::DirectiveType::Let,
				..
			} => {}
			Directive { expression, .. } | TransitionDirective { expression, .. } => {
				if let Some(expression) = expression {
					self.field_value(expression);
				}
			}
			Element {
				attributes, fragment, ..
			} => self.element(id, None, attributes, fragment),
			SvelteElement {
				tag: this,
				attributes,
				fragment,
				..
			}
			| SvelteComponent {
				expression: this,
				attributes,
				fragment,
				..
			} => self.element(id, Some(this), attributes, fragment),
			Script {
				content, attributes, ..
			} => {
				self.field_value(content);
				self.held_all(attributes);
			}
			IfBlock {
				test,
				consequent,
				branches,
				alternate,
			} => {
				self.field_value(test);
				self.body(None, Some(consequent));
				self.held_all(branches);
				self.body(None, alternate);
			}
			ElseIf {
				test: expression,
				consequent: fragment,
			}
			| KeyBlock { expression, fragment } => {
				self.field_value(expression);
				self.body(None, Some(fragment));
			}
			EachBlock {
				expression,
				parts,
				body,
			} => {
				self.field_value(expression);
				let [context, index, key, fallback] = [0, 1, 2, 3].map(|place| self.ast.nth(parts, place));
				// the key is read where the item is known, when the block names one
				let names = context.is_some() || index.is_some();
				if let (false, Some(key)) = (names, key) {
					self.field_value(key);
				}
				self.enter(ScopeKind::Fragment, Some(body), false);
				for pattern in [context, index].into_iter().flatten() {
					self.root(pattern, |b| b.visit(pattern, Mode::Declare(BindingKind::Pattern)));
				}
				if let (true, Some(key)) = (names, key) {
					self.field_value(key);
				}
				self.field_value(body);
				self.exit();
				self.body(None, fallback);
			}
			AwaitBlock { expression, parts } => {
				self.field_value(expression);
				let [value, then, error, catch, pending] = [0, 1, 2, 3, 4].map(|place| self.ast.nth(parts, place));
				self.body(value, then);
				self.body(error, catch);
				self.body(None, pending);
			}
			// a snippet's name is declared around it, its parameters in its body
			SnippetBlock {
				expression,
				parameters,
				fragment,
				..
			} => {
				self.root(expression, |b| b.visit(expression, Mode::Declare(BindingKind::Pattern)));
				self.enter(ScopeKind::Fragment, Some(fragment), false);
				self.snippet = true;
				for place in 0..parameters.len {
					if let Some(pattern) = self.ast.nth(parameters, place) {
						self.root(pattern, |b| b.visit(pattern, Mode::Declare(BindingKind::Pattern)));
					}
				}
				self.snippet = false;
				self.field_value(fragment);
				self.exit();
			}
			Root { css, scripts, fragment } => {
				if let Some(css) = css {
					self.field_value(css);
				}
				let [module, instance] = [0, 1].map(|place| self.ast.nth(scripts, place));
				if let Some(module) = module {
					self.field_value(module);
				}
				// the fragment's own scope inside the one the instance script opens, a second of the
				// fragment's when there is none
				match instance.map(|script| self.kind(script)) {
					Some(Script { content, .. }) => self.enter(ScopeKind::Script, Some(content), false),
					_ => self.enter(ScopeKind::Fragment, Some(fragment), false),
				}
				if let Some(instance) = instance {
					self.field_value(instance);
				}
				self.body(None, Some(fragment));
				self.exit();
			}
			Identifier { .. } => match mode {
				Mode::Expression => self.reference(id, false, false),
				Mode::Declare(kind) => self.declare(id, kind),
			},
			AsExpression { expression, .. }
			| SatisfiesExpression { expression, .. }
			| NonNullExpression { expression }
			| TypeAssertion { expression, .. }
			| InstantiationExpression { expression, .. }
			| ParameterProperty { parameter: expression }
			| ChainExpression { expression } => return Some((expression, mode)),
			Decorator { expression } | ExportAssignment { expression } => self.visit(expression, Mode::Expression),
			EnumDeclaration { id: name, members, .. } => {
				self.declare_by(name, BindingKind::Enum, id);
				self.enter_owned(ScopeKind::Enum, id, self.declared_by(name));
				for &member in self.ast.list(members).iter().flatten() {
					if let EnumMember { id: name, .. } = self.kind(member) {
						self.declare_by(name, BindingKind::EnumMember, member);
					}
				}
				for &member in self.ast.list(members).iter().flatten() {
					if let EnumMember {
						initializer: Some(initializer),
						..
					} = self.kind(member)
					{
						self.visit(initializer, Mode::Expression);
					}
				}
				self.exit();
			}
			ModuleDeclaration { id: name, body, global } => {
				if !global {
					self.declare_by(name, BindingKind::Namespace, id);
				}
				if let Some(body) = body {
					self.enter_owned(ScopeKind::Namespace, id, self.declared_by(name));
					let outer = self.global;
					self.global |= global;
					self.visit(body, Mode::Expression);
					self.global = outer;
					if global {
						self.share_global();
					}
					self.exit();
				}
			}
			ModuleBlock { body } => self.statements(body),
			ImportEqualsDeclaration {
				id: name,
				module_reference,
				import_kind,
				..
			} => {
				if import_kind == Kind::Type {
					self.import_type_equals(name);
				} else {
					self.declare_by(name, BindingKind::Import, id);
					if let Some(root) = self.leftmost(module_reference) {
						self.reference(root, false, false);
					}
				}
			}
			TypeAliasDeclaration { id: name, .. } => self.declare_type(name, true),
			InterfaceDeclaration { id: name, .. } => self.declare_type(name, false),
			// an overload or an ambient signature names the function like its implementation would
			DeclareFunction { id: Some(name), .. } => self.declare_by(name, BindingKind::Function, id),
			// types, signatures and what the arms above leave: nothing to bind
			TypeAnnotation { .. }
			| Keyword(_)
			| ThisType
			| TypePredicate { .. }
			| TypeReference { .. }
			| QualifiedName { .. }
			| TypeParameterInstantiation { .. }
			| TypeParameterDeclaration { .. }
			| TypeParameter { .. }
			| FunctionType { .. }
			| ConstructorType { .. }
			| UnionType { .. }
			| IntersectionType { .. }
			| TypeOperator { .. }
			| InferType { .. }
			| LiteralType { .. }
			| ImportType { .. }
			| TypeQuery { .. }
			| MappedType { .. }
			| TypeLiteral { .. }
			| NamedTupleMember { .. }
			| OptionalType { .. }
			| RestType { .. }
			| TupleType { .. }
			| ParenthesizedType { .. }
			| ArrayType { .. }
			| IndexedAccessType { .. }
			| ConditionalType { .. }
			| IndexSignature { .. }
			| CallSignatureDeclaration { .. }
			| ConstructSignatureDeclaration { .. }
			| MethodSignature { .. }
			| PropertySignature { .. }
			| InterfaceBody { .. }
			| Heritage { .. }
			| EnumMember { .. }
			| ExternalModuleReference { .. }
			| NamespaceExportDeclaration { .. }
			| DeclareFunction { .. }
			| DeclareMethod { .. } => {}
			Program { body, .. } => self.program(body, true),
			PrivateIdentifier { .. }
			| NumberLiteral { .. }
			| BigIntLiteral
			| StringLiteral { .. }
			| TagLiteral { .. }
			| BooleanLiteral { .. }
			| NullLiteral
			| RegExpLiteral { .. }
			| TemplateElement { .. }
			| ThisExpression
			| Super
			| EmptyStatement
			| DebuggerStatement
			| MetaProperty { .. }
			| BreakStatement { .. }
			| ContinueStatement { .. }
			| ImportAttribute { .. }
			| ExportAllDeclaration { .. } => {}
			TemplateLiteral { expressions, .. } => self.list(expressions, Mode::Expression),
			TaggedTemplateExpression { tag, quasi } => {
				self.links.push(Link::Node(quasi));
				*links += 1;
				return Some((tag, Mode::Expression));
			}
			ArrayExpression { elements } => self.list(elements, Mode::Expression),
			ObjectExpression { properties } => self.list(properties, Mode::Expression),
			Property {
				key, value, computed, ..
			} => {
				if computed {
					self.visit(key, Mode::Expression);
				}
				self.visit(value, mode);
			}
			SpreadElement { argument } => self.visit(argument, mode),
			UnaryExpression { argument, operator } => {
				if operator == crate::ast::UnaryOperator::Delete && self.is_member(argument) {
					self.assign_member(argument);
				} else {
					self.visit(argument, Mode::Expression);
				}
			}
			UpdateExpression { argument, .. } => self.writing(None, true, |b| b.target(argument)),
			BinaryExpression { left, right, .. } | LogicalExpression { left, right, .. } => {
				self.links.push(Link::Node(right));
				*links += 1;
				return Some((left, Mode::Expression));
			}
			AssignmentExpression { left, right, operator } => {
				let compound = operator != crate::ast::AssignmentOperator::Assign;
				self.writing(Some(right), compound, |b| b.target(left));
				self.visit(right, Mode::Expression);
			}
			ConditionalExpression {
				test,
				consequent,
				alternate,
			} => {
				self.visit(test, Mode::Expression);
				self.visit(consequent, Mode::Expression);
				self.visit(alternate, Mode::Expression);
			}
			MemberExpression {
				object,
				property,
				computed,
				..
			} => {
				if computed {
					self.links.push(Link::Node(property));
					*links += 1;
				}
				return Some((object, Mode::Expression));
			}
			CallExpression { callee, arguments, .. } | NewExpression { callee, arguments } => {
				self.links.push(Link::List(arguments));
				*links += 1;
				return Some((callee, Mode::Expression));
			}
			SequenceExpression { expressions } => self.list(expressions, Mode::Expression),
			ArrowFunctionExpression { params, body, .. } => self.function(id, params, body, true),
			FunctionExpression { function } => match function.id {
				Some(name) => {
					self.enter(ScopeKind::FunctionName, None, false);
					self.declare_by(name, BindingKind::FunctionName, id);
					self.function(id, function.params, function.body, false);
					self.exit();
				}
				None => self.function(id, function.params, function.body, false),
			},
			FunctionDeclaration { function } => {
				if let Some(name) = function.id {
					self.declare_by(name, BindingKind::Function, id);
				}
				self.function(id, function.params, function.body, false);
			}
			ClassExpression { class } => self.class(id, class, true),
			ClassDeclaration { class } => {
				if let Some(name) = class.id {
					self.declare_by(name, BindingKind::Class, id);
				}
				self.class(id, class, false);
			}
			ClassBody { body } => self.statements(body),
			MethodDefinition {
				key, value, computed, ..
			} => {
				if computed {
					self.visit(key, Mode::Expression);
				}
				self.visit(value, Mode::Expression);
			}
			PropertyDefinition {
				key, value, computed, ..
			} => {
				if computed {
					self.visit(key, Mode::Expression);
				}
				self.maybe(value, Mode::Expression);
			}
			StaticBlock { body } => {
				self.enter(ScopeKind::StaticBlock, Some(id), false);
				self.statements(body);
				self.exit();
			}
			YieldExpression { argument, .. } => self.maybe(argument, Mode::Expression),
			AwaitExpression { argument } => {
				self.awaits();
				self.visit(argument, Mode::Expression)
			}
			ImportExpression { source, options } => {
				self.visit(source, Mode::Expression);
				self.maybe(options, Mode::Expression);
			}
			ObjectPattern { properties } | ArrayPattern { elements: properties } => self.list(properties, mode),
			RestElement { argument } => self.visit(argument, mode),
			AssignmentPattern { left, right } => {
				let initializer = self.initializing.or(Some(right));
				self.initializing(initializer, |b| b.visit(left, mode));
				self.visit(right, Mode::Expression);
			}
			ExpressionStatement { expression, .. } => self.visit(expression, Mode::Expression),
			BlockStatement { body } => {
				self.enter(ScopeKind::Block, Some(id), false);
				self.statements(body);
				self.exit();
			}
			ReturnStatement { argument } => self.maybe(argument, Mode::Expression),
			LabeledStatement { body, .. } => self.visit(body, Mode::Expression),
			IfStatement {
				test,
				consequent,
				alternate,
			} => {
				self.visit(test, Mode::Expression);
				self.visit(consequent, Mode::Expression);
				self.maybe(alternate, Mode::Expression);
			}
			SwitchStatement { discriminant, cases } => {
				self.visit(discriminant, Mode::Expression);
				self.enter(ScopeKind::Switch, Some(id), false);
				self.list(cases, Mode::Expression);
				self.exit();
			}
			SwitchCase { test, consequent } => {
				self.maybe(test, Mode::Expression);
				self.statements(consequent);
			}
			ThrowStatement { argument } => self.visit(argument, Mode::Expression),
			TryStatement {
				block,
				handler,
				finalizer,
			} => {
				self.visit(block, Mode::Expression);
				self.maybe(handler, Mode::Expression);
				self.maybe(finalizer, Mode::Expression);
			}
			CatchClause { param, body } => {
				self.enter(ScopeKind::Catch, Some(id), false);
				self.declaring(id, |b| b.maybe(param, Mode::Declare(BindingKind::CatchParam)));
				self.visit(body, Mode::Expression);
				self.exit();
			}
			WhileStatement { test, body } | DoWhileStatement { body, test } => {
				self.visit(test, Mode::Expression);
				self.visit(body, Mode::Expression);
			}
			ForStatement {
				init,
				test,
				update,
				body,
			} => {
				let scoped = self.for_head_declares(init);
				if scoped {
					self.enter(ScopeKind::For, Some(id), false);
				}
				self.maybe(init, Mode::Expression);
				self.maybe(test, Mode::Expression);
				self.maybe(update, Mode::Expression);
				self.visit(body, Mode::Expression);
				if scoped {
					self.exit();
				}
			}
			ForInStatement { left, right, body } | ForOfStatement { left, right, body, .. } => {
				if matches!(self.kind(id), ForOfStatement { is_await: true, .. }) {
					self.awaits();
				}
				let scoped = self.for_head_declares(Some(left));
				if scoped {
					self.enter(ScopeKind::For, Some(id), false);
				}
				match self.kind(left) {
					VariableDeclaration { .. } => self.initializing(Some(right), |b| b.visit(left, Mode::Expression)),
					_ => self.writing(Some(right), false, |b| b.target(left)),
				}
				self.visit(right, Mode::Expression);
				self.visit(body, Mode::Expression);
				if scoped {
					self.exit();
				}
			}
			VariableDeclaration { declarations, kind } => {
				if kind == VariableKind::AwaitUsing {
					self.awaits();
				}
				let kind = Self::declaration_kind(kind);
				for &declarator in self.ast.list(declarations).iter().flatten() {
					let VariableDeclarator { id: pattern, init } = self.kind(declarator) else {
						continue;
					};
					let initializer = init.or(self.initializing);
					self.initializing(initializer, |b| {
						b.declaring(declarator, |b| b.visit(pattern, Mode::Declare(kind)))
					});
					self.maybe(init, Mode::Expression);
				}
			}
			VariableDeclarator { id: pattern, init } => {
				let initializer = init.or(self.initializing);
				self.initializing(initializer, |b| b.declaring(id, |b| b.visit(pattern, mode)));
				self.maybe(init, Mode::Expression);
			}
			ImportDeclaration { specifiers, .. } => {
				let outer = std::mem::replace(&mut self.typed, self.ast.types_only(id));
				self.list(specifiers, Mode::Expression);
				self.typed = outer;
			}
			ImportSpecifier { local, .. } | ImportDefaultSpecifier { local } | ImportNamespaceSpecifier { local } => {
				if self.typed || self.ast.types_only(id) {
					self.export_only(local);
				} else {
					self.declare_by(local, BindingKind::Import, id);
				}
			}
			ExportDeclaration { declaration } => self.exported(|b| b.visit(declaration, Mode::Expression)),
			ExportNamedDeclaration { specifiers, source, .. } => {
				if source.is_none() {
					if self.env() == self.top {
						self.exports.push(id);
					}
					if !self.ast.types_only(id) {
						self.list(specifiers, Mode::Expression);
					}
				}
			}
			ExportSpecifier { local, .. } => {
				if let Identifier { .. } = self.kind(local)
					&& !self.ast.types_only(id)
				{
					self.reference(local, false, false);
				}
			}
			ExportDefaultDeclaration { declaration } => {
				if self.erase && self.env() == self.top {
					self.exports.push(id);
				}
				self.visit(declaration, Mode::Expression);
			}
		}
		None
	}

	/// An assignment or update target: an identifier is written, a member chain mutates its root,
	/// a pattern does both to what it names.
	fn target(&mut self, mut id: NodeId) {
		while let Some(inner) = self.ast.wrapped(id) {
			id = inner;
		}
		match self.kind(id) {
			NodeKind::Identifier { .. } => self.reference(id, true, false),
			NodeKind::MemberExpression { .. } => self.assign_member(id),
			NodeKind::ObjectPattern { properties: list } | NodeKind::ArrayPattern { elements: list } => {
				self.targets(list)
			}
			NodeKind::AssignmentPattern { left, right } => {
				self.target(left);
				self.visit(right, Mode::Expression);
			}
			NodeKind::RestElement { argument } => self.target(argument),
			NodeKind::Property {
				key, value, computed, ..
			} => {
				if computed {
					self.visit(key, Mode::Expression);
				}
				self.target(value);
			}
			_ => self.visit(id, Mode::Expression),
		}
	}

	fn targets(&mut self, list: List) {
		for &id in self.ast.list(list).iter().flatten() {
			self.target(id);
		}
	}

	/// An `await` here: top-level when no function encloses it, for the program or fragment it runs in.
	fn awaits(&mut self) {
		let mut scope = self.current();
		if self.out.scopes[scope as usize].function_depth != 0 {
			return;
		}
		while !matches!(
			self.out.scopes[scope as usize].kind,
			ScopeKind::Module | ScopeKind::Script | ScopeKind::Fragment
		) {
			let Some(parent) = self.out.scopes[scope as usize].parent else {
				break;
			};
			scope = parent;
		}
		self.out.scopes[scope as usize].top_level_await = true;
	}
}

#[cfg(test)]
mod tests {
	#[test]
	fn node_tables() {
		use super::{NodeTable, Role};
		use crate::ast::NodeId;
		let mut table: NodeTable<Role> = NodeTable::sized(3);
		assert!(table.get(NodeId::at(7)).is_none());
		table.insert(NodeId::at(1), Role::Declares(5));
		assert_matches!(table.get(NodeId::at(1)), Some(Role::Declares(5)));
		table.insert(NodeId::at(2), Role::Reference(6));
		assert_matches!(table.get(NodeId::at(2)), Some(Role::Reference(6)));
		assert_eq!(table.iter().count(), 2);
		assert!(table.get(NodeId::at(0)).is_none());
	}

	#[test]
	fn ids_by_node() {
		let mut by_node = ByNode::default();
		for (node, id) in [(5, 0), (2, 1), (5, 2), (9, 3)] {
			by_node.pairs.push((NodeId::at(node), id));
		}
		by_node.finish(10);
		assert_eq!(by_node.get(NodeId::at(5)), [0, 2]);
		assert_eq!(by_node.get(NodeId::at(2)), [1]);
		assert_eq!(by_node.get(NodeId::at(9)), [3]);
		assert!(by_node.get(NodeId::at(0)).is_empty());
		assert!(by_node.get(NodeId::at(3)).is_empty());
	}

	use super::*;
	use crate::parser::Options;
	use std::assert_matches;

	fn analyzed((mut ast, parsed): (Box<Ast>, crate::parser::Result<NodeId>)) -> Box<Ast> {
		analyze(&mut ast, parsed.unwrap(), false);
		ast
	}

	/// Every identifier as `name@start` with what it declares or refers to.
	fn facts(src: &str) -> String {
		facts_of(&analyzed(crate::parse(src, Options(0), None)))
	}

	fn ts_facts(src: &str) -> String {
		facts_of(&analyzed(crate::parse(src, Options(Options::TYPESCRIPT), None)))
	}

	fn facts_of(ast: &Ast) -> String {
		let scopes = ast.scopes.as_ref().unwrap();
		let mut ids: Vec<_> = scopes.of_identifier.iter().collect();
		ids.sort_by_key(|&(id, _)| ast.node(id).start);
		let mut out = Vec::new();
		for (id, role) in ids {
			let node = ast.node(id);
			let NodeKind::Identifier { name } = node.kind else {
				unreachable!()
			};
			let mut line = format!("{}@{} ", ast.str(name), node.start);
			let declares = match role {
				Role::Declares(b) => Some(b),
				Role::Reference(r) => scopes
					.reference(r)
					.declares
					.then(|| scopes.reference(r).binding.unwrap()),
			};
			match declares {
				Some(b) => {
					let binding = scopes.binding(b);
					line += &format!(
						"declares {} in {}",
						binding.kind.as_str(),
						scopes.scope(binding.scope).kind.as_str()
					);
				}
				None => {
					let Role::Reference(r) = role else { unreachable!() };
					let reference = scopes.reference(r);
					line += &match reference.binding {
						Some(b) => match scopes.binding(b).node {
							Some(node) => format!("-> @{}", ast.node(node).start),
							None => format!("-> {}", scopes.binding(b).kind.as_str()),
						},
						None => "-> global".into(),
					};
					if reference.write {
						line += " write";
					}
					if reference.mutate {
						line += " mutate";
					}
				}
			}
			out.push(line);
		}
		out.join("\n")
	}

	#[test]
	fn declarations_and_references() {
		assert_eq!(
			facts("let x = 1; x = 2; y.z = x; delete y.w; k++;"),
			"x@4 declares let in module\nx@11 -> @4 write\ny@18 -> global mutate\nx@24 -> @4\ny@34 -> global mutate\nk@39 -> global write"
		);
	}

	#[test]
	fn hoisting_and_blocks() {
		assert_eq!(
			facts("f(); { let a = v; var v; } function f() { return a; }"),
			"f@0 -> @36\na@11 declares let in block\nv@15 -> @22\nv@22 declares var in module\nf@36 declares function in module\na@49 -> global"
		);
	}

	#[test]
	fn functions_and_classes() {
		assert_eq!(
			facts("const f = function g(a = b) { return g(arguments, a); }; class C { m() { return C; } }"),
			"f@6 declares const in module\ng@19 declares function-name in function-name\na@21 declares param in function\nb@25 -> global\ng@37 -> @19\narguments@39 -> arguments\na@50 -> @21\nC@63 declares class in module\nC@80 -> @63"
		);
		assert_eq!(
			facts("const A = class B { static { B; } }; () => arguments;"),
			"A@6 declares const in module\nB@16 declares class-name in class\nB@29 -> @16\narguments@43 -> global"
		);
		// a parameter default sees the function's own `arguments`; the body sees what it declares
		assert_eq!(
			ts_facts("function f(a = arguments) { declare let arguments; return arguments; }"),
			"f@9 declares function in module\na@11 declares param in function\narguments@15 -> arguments\narguments@40 declares let in function\narguments@58 -> @40"
		);
	}

	#[test]
	fn patterns_and_loops() {
		assert_eq!(
			facts("let {a, b: [c = d], ...e} = o; [a, c.x] = p; for (const i of a) i; for (a in o);"),
			"a@5 declares let in module\nc@12 declares let in module\nd@16 -> global\ne@23 declares let in module\no@28 -> global\na@32 -> @5 write\nc@35 -> @12 mutate\np@42 -> global\ni@56 declares const in for\na@61 -> @5\ni@64 -> @56\na@72 -> @5 write\no@77 -> global"
		);
	}

	/// The walk declares a function's own `arguments` when the function closes, so a component's root
	/// lists it with the rest of the piece, and resolution declares nothing.
	#[test]
	fn arguments_is_declared_by_the_walk() {
		// nothing to settle: sources without the word, a parameter list on its own
		assert_eq!(
			facts("function f(a) { return a; }"),
			"f@9 declares function in module\na@11 declares param in function\na@23 -> @11"
		);
		let (mut ast, parsed) = crate::parse("{#snippet s(a, b = a)}{/snippet}", Options(Options::SVELTE), None);
		analyze(&mut ast, parsed.unwrap(), false);
		assert_eq!(ast.scopes.as_ref().unwrap().bindings.len(), 3);
		// a declaration on the way, even a later one, is what a reference means: only an ambient
		// one may be named `arguments`
		let cases = [
			(
				"function f() { arguments; declare let arguments; }",
				"f@9 declares function in module\narguments@15 -> @38\narguments@38 declares let in function",
			),
			(
				"function f() { arguments; declare var arguments; }",
				"f@9 declares function in module\narguments@15 -> @38\narguments@38 declares var in function",
			),
			(
				"function f() { { declare let arguments; arguments; } arguments; }",
				"f@9 declares function in module\narguments@29 declares let in block\narguments@40 -> @29\narguments@53 -> arguments",
			),
			(
				"function f() { return () => { function g() { return () => arguments } return arguments } }",
				"f@9 declares function in module\ng@39 declares function in function\narguments@58 -> arguments\narguments@77 -> arguments",
			),
		];
		let actual: Vec<String> = cases.iter().map(|(src, _)| ts_facts(src)).collect();
		let expected: Vec<String> = cases.iter().map(|(_, e)| e.to_string()).collect();
		assert_eq!(actual, expected);
		// a class field or static block cannot say `arguments` at all
		for src in ["class C { x = arguments }", "class C { static { arguments } }"] {
			assert!(
				crate::parse(src, Options::default(), None)
					.1
					.is_err(),
				"{src}"
			);
		}
		// a component: each piece's root lists the `arguments` of the functions inside it
		let src = "<script>let n = 1; function f() { return arguments; }</script>\n{(function () { return arguments + n; })()}";
		let (mut ast, root) = crate::parse(src, Options(Options::SVELTE), None);
		analyze(&mut ast, root.unwrap(), false);
		let scopes = ast.scopes.as_ref().unwrap();
		let mut implicit = 0;
		for (i, binding) in scopes.bindings.iter().enumerate() {
			if binding.kind != BindingKind::Arguments {
				continue;
			}
			implicit += 1;
			let function = ast.node(scopes.scope(binding.scope).node.unwrap());
			let root = scopes
				.roots
				.iter()
				.find(|r| (r.bindings[0] as usize..r.bindings[1] as usize).contains(&i))
				.expect("in a root");
			let piece = ast.node(root.node);
			assert!(
				piece.start <= function.start && function.end <= piece.end,
				"{i} listed by the wrong piece"
			);
		}
		assert_eq!(implicit, 2);
		assert!(scopes.references.iter().all(|r| r.binding.is_some()));
	}

	#[test]
	fn parameters_see_past_the_body() {
		assert_eq!(
			facts("let v = 1; function f(o = v) { const v = 2; return o + v; }"),
			"v@4 declares let in module\nf@20 declares function in module\no@22 declares param in function\nv@26 -> @4\nv@37 declares const in function\no@51 -> @22\nv@55 -> @37"
		);
	}

	#[test]
	fn delete_and_wrappers() {
		assert_eq!(
			facts("delete y.z; delete (w).v;"),
			"y@7 -> global mutate\nw@20 -> global mutate"
		);
		{
			let src = "(a as any).b = 1; (c!).d = 2; (e as any) = 3;";
			let ast = analyzed(crate::parse(src, Options(Options::TYPESCRIPT), None));
			let scopes = ast.scopes.as_ref().unwrap();
			let flags: Vec<_> = scopes.references.iter().map(|r| (r.write, r.mutate)).collect();
			assert_eq!(flags, [(false, true), (false, true), (true, false)]);
		}
	}

	#[test]
	fn typescript_declarations() {
		let src = "import type { X } from 'm'; import { type Y, Z } from 'm'; export { type X }; enum E { A = 1, B = A } namespace N { export const n = 1; } namespace N { n; } export function f(): void; class C { m(@dec p) {} } function dec() {} function g(this: T, a) {} enum M { this = 1 }";
		let ast = analyzed(crate::parse(src, Options(Options::TYPESCRIPT), None));
		let scopes = ast.scopes.as_ref().unwrap();
		let names: Vec<_> = scopes
			.bindings
			.iter()
			.map(|b| format!("{}:{}", ast.str(b.name), b.kind.as_str()))
			.collect();
		assert_eq!(
			names,
			[
				"Z:import",
				"E:enum",
				"A:enum-member",
				"B:enum-member",
				"N:namespace",
				"n:const",
				"f:function",
				"C:class",
				"p:param",
				"dec:function",
				"g:function",
				"a:param",
				"M:enum",
				"this:enum-member",
			]
		);
		let unresolved = scopes.references.iter().filter(|r| r.binding.is_none()).count();
		assert_eq!(unresolved, 0);
		let dec = scopes.bindings.iter().position(|b| ast.str(b.name) == "dec").unwrap() as BindingId;
		let dec_reference = scopes.references.iter().find(|r| r.binding == Some(dec)).unwrap();
		assert_eq!(scopes.scope(dec_reference.scope).kind, ScopeKind::Class);
	}

	/// A namespace's blocks share what they export and keep the rest to themselves; a type-only
	/// import-equals binds nothing.
	#[test]
	fn namespaces_merge() {
		let cases = [
			"const x = 0; namespace N { const x = 1; } namespace N { export const y = x; }",
			"const x = 0; namespace N { export const read = () => x; } namespace N { export const x = 1; }",
			"namespace N { const x = 1; x; } namespace N { const x = 2; x; }",
			"import type X = require('m'); X;",
		];
		let facts: Vec<String> = cases.iter().map(|src| ts_facts(src)).collect();
		assert_eq!(
			facts.join("\n\n"),
			"x@6 declares const in module\nN@23 declares namespace in module\nx@33 declares const in namespace\nN@52 declares namespace in module\ny@69 declares const in namespace\nx@73 -> @6\n\nx@6 declares const in module\nN@23 declares namespace in module\nread@40 declares const in namespace\nx@53 -> @85\nN@68 declares namespace in module\nx@85 declares const in namespace\n\nN@10 declares namespace in module\nx@20 declares const in namespace\nx@27 -> @20\nN@42 declares namespace in module\nx@52 declares const in namespace\nx@59 -> @52\n\nX@30 -> global"
		);
	}

	#[test]
	fn typescript_values_and_types() {
		let src = "enum E { A = x } namespace N { export const n: T = y as T; } let t: T; @d class C { constructor(public p: P) {} }";
		let ast = analyzed(crate::parse(src, Options(Options::TYPESCRIPT), None));
		let scopes = ast.scopes.as_ref().unwrap();
		let names: Vec<_> = scopes
			.bindings
			.iter()
			.map(|b| format!("{}:{}", ast.str(b.name), b.kind.as_str()))
			.collect();
		assert_eq!(
			names,
			[
				"E:enum",
				"A:enum-member",
				"N:namespace",
				"n:const",
				"t:let",
				"C:class",
				"p:param"
			]
		);
		let globals: Vec<_> = scopes
			.references
			.iter()
			.filter(|r| r.binding.is_none())
			.map(|r| match ast.node(r.node).kind {
				NodeKind::Identifier { name } => ast.str(name).to_string(),
				_ => unreachable!(),
			})
			.collect();
		assert_eq!(globals, ["x", "y", "d"]);
	}

	#[test]
	fn declarations_writes_and_top_level_await() {
		let src = "let [a = 1, b] = c; a = b + 1; a++; for (b of c) {} function f(p) { g = p; } await c;";
		let ast = analyzed(crate::parse(src, Options(0), None));
		let scopes = ast.scopes.as_ref().unwrap();
		let start = |id: Option<NodeId>| id.map(|id| ast.node(id).start);
		let declarations: Vec<_> = scopes
			.bindings
			.iter()
			.map(|b| (ast.str(b.name), start(b.declaration)))
			.collect();
		assert_eq!(
			declarations,
			[("a", Some(4)), ("b", Some(4)), ("f", Some(52)), ("p", Some(52))]
		);
		// the declarations of `a` and `b` write what the whole pattern is initialized with, `f` and
		// `p` bind a value with nothing named
		let declared: Vec<_> = scopes.bindings.iter().map(|b| b.write).collect();
		assert_eq!(declared, [true, true, true, true]);
		let writes: Vec<_> = scopes
			.references
			.iter()
			.filter(|r| r.write)
			.map(|r| (ast.node(r.node).start, start(r.write_expr)))
			.collect();
		// `a = b + 1`, `a++`, `for (b of c)`, `g = p`
		assert_eq!(writes, [(20, Some(24)), (31, None), (41, Some(46)), (68, Some(72))]);
		let reads: Vec<_> = scopes
			.references
			.iter()
			.map(|r| (ast.node(r.node).start, r.read))
			.collect();
		// only the update reads what it writes; the parameter read after `g =` is a plain read
		assert_eq!(
			&reads[..5],
			[(17, true), (20, false), (24, true), (31, true), (41, false)]
		);
		assert!(scopes.scopes[0].top_level_await);
		assert!(!scopes.scopes[1].top_level_await);
	}

	#[test]
	fn redeclarations_are_references() {
		let ast = analyzed(crate::parse("(function () { var x; var x = 1; function x() {} });", Options::default(), None));
		let scopes = ast.scopes.as_ref().unwrap();
		let start = |id: Option<NodeId>| id.map(|id| ast.node(id).start);
		assert_eq!(scopes.bindings.len(), 1);
		assert!(!scopes.bindings[0].write);
		let again: Vec<_> = scopes
			.references
			.iter()
			.map(|r| {
				(
					ast.node(r.node).start,
					r.declares,
					r.write,
					start(r.write_expr),
					r.binding,
				)
			})
			.collect();
		assert_eq!(
			again,
			[(26, true, true, Some(30), Some(0)), (42, true, true, None, Some(0))]
		);
	}

	#[test]
	fn imports_and_exports() {
		let ast = analyzed(crate::parse("import { a } from 'a'; export { a as b }; function f() { return () => a; }", Options(0), None));
		let scopes = ast.scopes.as_ref().unwrap();
		assert_eq!(scopes.scopes.len(), 3);
		let a = &scopes.bindings[0];
		let references = scopes.references.iter().filter(|r| r.binding == Some(0)).count();
		assert_eq!((ast.str(a.name), a.kind, references), ("a", BindingKind::Import, 2));
		assert_eq!(scopes.scopes[2].function_depth, 2);
	}

	#[test]
	fn pooled_maps_stay_where_they_were() {
		let document = |functions: usize| {
			let mut src: String = (0..300).map(|i| format!("let v{i};")).collect();
			for f in 0..functions {
				src.push_str(&format!("function f{f}(x) {{ return x; }}"));
			}
			src
		};
		let mut pool = None;
		let mut room = Vec::new();
		for round in 0..12 {
			let (mut ast, parsed) =
				crate::parse(&document(5 + round % 2), Options::default(), None);
			ast.scopes = pool.take();
			analyze(&mut ast, parsed.unwrap(), false);
			let scopes = ast.scopes.take().unwrap();
			room.push(scopes.scratch.names.iter().map(|m| m.capacity()).sum::<usize>());
			pool = Some(scopes);
		}
		assert_eq!(room[2..].iter().max(), room[2..].iter().min(), "{room:?}");
	}
}
