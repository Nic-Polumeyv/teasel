//! What the grammar alone does not say. The scopes a parse opens, labels, private names, reserved
//! words, assignment and binding targets, and the facts of a literal that may yet be a pattern.
//! What a name is declared as is the binder's to say.

use super::parse::Parser;
use crate::ast::{AssignmentOperator, List, NodeId, NodeKind, PropertyKind};
use crate::error::Code;
use crate::interner::{FastSet, StrId};
use crate::parser::word;

pub(super) const SCOPE_TOP: u32 = 1;
pub(super) const SCOPE_FUNCTION: u32 = 2;
pub(super) const SCOPE_ASYNC: u32 = 4;
pub(super) const SCOPE_GENERATOR: u32 = 8;
pub(super) const SCOPE_ARROW: u32 = 16;
pub(super) const SCOPE_SUPER: u32 = 64;
pub(super) const SCOPE_DIRECT_SUPER: u32 = 128;
pub(super) const SCOPE_CLASS_STATIC_BLOCK: u32 = 256;
pub(super) const SCOPE_CLASS_FIELD_INIT: u32 = 512;
pub(super) const SCOPE_TS_MODULE: u32 = 1024;
pub(super) const SCOPE_VAR: u32 = SCOPE_TOP | SCOPE_FUNCTION | SCOPE_CLASS_STATIC_BLOCK | SCOPE_TS_MODULE;
const SCOPE_VAR_LIKE: u32 = SCOPE_VAR | SCOPE_CLASS_FIELD_INIT;

pub(super) fn function_flags(is_async: bool, generator: bool) -> u32 {
	SCOPE_FUNCTION | if is_async { SCOPE_ASYNC } else { 0 } | if generator { SCOPE_GENERATOR } else { 0 }
}

pub(super) struct Scope {
	pub flags: u32,
}

/// The names a module exports, in order: a statement dropped under recovery takes its own back.
#[derive(Default)]
pub(super) struct Exports {
	list: Vec<StrId>,
	set: FastSet<StrId>,
}

impl Exports {
	/// False when the name is exported already.
	pub(super) fn add(&mut self, name: StrId) -> bool {
		let new = self.set.insert(name);
		if new {
			self.list.push(name);
		}
		new
	}

	pub(super) fn len(&self) -> usize {
		self.list.len()
	}

	pub(super) fn truncate(&mut self, len: usize) {
		for name in self.list.drain(len..) {
			self.set.remove(&name);
		}
	}
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum LabelKind {
	None,
	Loop,
	Switch,
}

pub(super) struct Label {
	pub name: Option<StrId>,
	pub kind: LabelKind,
	pub statement_start: u32,
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum PrivateKind {
	Other,
	Get,
	Set,
	StaticGet,
	StaticSet,
}

#[derive(Default)]
pub(super) struct PrivateScope {
	pub declared: Vec<(StrId, PrivateKind)>,
	pub used: Vec<(StrId, u32)>,
}

/// Errors that only become real once an expression turns out to be a pattern, or the reverse.
#[derive(Clone, Copy, Default)]
pub(super) struct Facts {
	pub shorthand_assign: Option<u32>,
	pub trailing_comma: Option<u32>,
	pub parenthesized_assign: Option<u32>,
	pub double_proto: Option<u32>,
	pub owner: Option<NodeId>,
	pub operand: Option<(u32, Code)>,
}

fn first_pending(pending: [Option<(u32, Code)>; 3]) -> Option<(u32, Code)> {
	pending.into_iter().flatten().min_by_key(|&(pos, _)| pos)
}

impl Facts {
	pub(super) fn merge(&mut self, element: Facts) {
		self.shorthand_assign = self.shorthand_assign.or(element.shorthand_assign);
		self.trailing_comma = self.trailing_comma.or(element.trailing_comma);
		self.parenthesized_assign = self.parenthesized_assign.or(element.parenthesized_assign);
		self.double_proto = self.double_proto.or(element.double_proto);
		self.operand = self.operand.or(element.operand);
	}

	pub(super) fn settle_as_operand(&mut self) {
		if self.operand.is_none() && self.shorthand_assign.is_none() && self.double_proto.is_none() {
			*self = Facts::default();
			return;
		}
		*self = Facts {
			operand: first_pending([
				self.operand,
				self.shorthand_assign.map(|pos| (pos, Code::ShorthandAssignment)),
				self.double_proto.map(|pos| (pos, Code::DuplicateProto)),
			]),
			..Facts::default()
		};
	}

	/// Whether an error of an expression is pending.
	#[inline(always)]
	pub(super) fn pending(&self) -> bool {
		self.shorthand_assign.is_some() || self.double_proto.is_some() || self.operand.is_some()
	}
}

/// What the checks keep between the files of a run: their buffers.
#[derive(Default)]
pub(crate) struct Checks {
	pub(super) scopes: Vec<Scope>,
	pub(super) labels: Vec<Label>,
	pub(super) private_names: Vec<PrivateScope>,
	pub(super) exports: Exports,
}

impl Checks {
	pub(super) fn clear(&mut self) {
		self.scopes.clear();
		self.labels.clear();
		self.private_names.clear();
		self.exports.truncate(0);
	}
}

impl<'a, const TS: bool> Parser<'a, TS> {
	pub(super) fn enter_scope(&mut self, flags: u32) {
		self.scratch.checks.scopes.push(Scope { flags });
	}

	pub(super) fn exit_scope(&mut self) {
		self.scratch.checks.scopes.pop();
	}

	fn current_var_flags(&self) -> u32 {
		self.scratch
			.checks
			.scopes
			.iter()
			.rev()
			.find(|s| s.flags & SCOPE_VAR_LIKE != 0)
			.map_or(SCOPE_TOP, |s| s.flags)
	}

	fn current_this_flags(&self) -> u32 {
		self.scratch
			.checks
			.scopes
			.iter()
			.rev()
			.find(|s| s.flags & SCOPE_VAR_LIKE != 0 && s.flags & SCOPE_ARROW == 0)
			.map_or(SCOPE_TOP, |s| s.flags)
	}

	pub(super) fn in_function(&self) -> bool {
		self.current_var_flags() & SCOPE_FUNCTION != 0
	}

	pub(super) fn in_generator(&self) -> bool {
		self.current_var_flags() & SCOPE_GENERATOR != 0
	}

	pub(super) fn in_async(&self) -> bool {
		self.current_var_flags() & SCOPE_ASYNC != 0
	}

	pub(super) fn can_await_here(&self) -> bool {
		for scope in self.scratch.checks.scopes.iter().rev() {
			if scope.flags & (SCOPE_CLASS_STATIC_BLOCK | SCOPE_CLASS_FIELD_INIT) != 0 {
				return false;
			}
			if scope.flags & SCOPE_FUNCTION != 0 {
				return scope.flags & SCOPE_ASYNC != 0;
			}
		}
		true
	}

	pub(super) fn allow_super(&self) -> bool {
		self.current_this_flags() & SCOPE_SUPER != 0
	}

	pub(super) fn allow_direct_super(&self) -> bool {
		self.current_this_flags() & SCOPE_DIRECT_SUPER != 0
	}

	pub(super) fn allow_new_target(&self) -> bool {
		for scope in self.scratch.checks.scopes.iter().rev() {
			let flags = scope.flags;
			if flags & (SCOPE_CLASS_STATIC_BLOCK | SCOPE_CLASS_FIELD_INIT) != 0
				|| (flags & SCOPE_FUNCTION != 0 && flags & SCOPE_ARROW == 0)
			{
				return true;
			}
		}
		false
	}

	fn in_class_static_block(&self) -> bool {
		self.current_var_flags() & SCOPE_CLASS_STATIC_BLOCK != 0
	}

	fn in_class_field_init(&self) -> bool {
		self.current_this_flags() & SCOPE_VAR == 0
	}

	pub(super) fn word_flags(&self, name: StrId) -> u8 {
		word::flags(self.ast.strings.get(name))
	}

	pub(super) fn is_reserved_word(&self, flags: u8) -> bool {
		flags & (word::ENUM | word::AWAIT | word::STRICT) != 0
	}

	/// A name the grammar read where an identifier stands: not one of the words it may not be.
	#[cold]
	#[inline(never)]
	pub(super) fn check_unreserved(&mut self, id: NodeId) {
		let node = *self.ast.node(id);
		let NodeKind::Identifier { name } = node.kind else {
			return;
		};
		let flags = self.word_flags(name);
		if flags == 0 {
			return;
		}
		let start = node.start;
		if flags & word::YIELD != 0 && self.in_generator() {
			self.raise(start, Code::YieldAsIdentifier);
		} else if flags & word::AWAIT != 0 && self.in_async() {
			self.raise(start, Code::AwaitAsIdentifier);
		} else if flags & word::ARGUMENTS != 0 && self.in_class_field_init() {
			self.raise(start, Code::ArgumentsInFieldInitializer);
		} else if flags & (word::ARGUMENTS | word::AWAIT) != 0 && self.in_class_static_block() {
			self.raise_name(start, Code::InvalidInStaticBlock, name);
		} else if flags & word::KEYWORD != 0 {
			self.raise_name(start, Code::UnexpectedKeyword, name);
		} else if flags & word::AWAIT != 0 {
			self.raise(start, Code::AwaitOutsideAsync);
		} else if self.is_reserved_word(flags) {
			self.raise_name(start, Code::ReservedWord, name);
		}
	}

	pub(super) fn ident_is(&self, id: NodeId, word: &str) -> bool {
		matches!(self.ast.node(id).kind, NodeKind::Identifier { name } if self.ast.strings.is(name, word))
	}

	/// What was read as an expression is a pattern: the same nodes, their kinds changed.
	pub(super) fn make_pattern(&mut self, id: NodeId, facts: Option<Facts>) -> NodeId {
		if self.error {
			return id;
		}
		let node = *self.ast.node(id);
		let start = node.start;
		match node.kind {
			NodeKind::Identifier { name } => {
				if self.in_async() && self.ast.strings.is(name, "await") {
					self.raise(start, Code::AwaitAsIdentifier);
				}
			}
			NodeKind::ObjectPattern { .. }
			| NodeKind::ArrayPattern { .. }
			| NodeKind::AssignmentPattern { .. }
			| NodeKind::RestElement { .. } => {}
			NodeKind::ObjectExpression { properties } => {
				self.ast.node_mut(id).kind = NodeKind::ObjectPattern { properties };
				if !self.check_pattern_errors(facts) {
					return id;
				}
				for i in 0..properties.len {
					let prop = self.ast.nth(properties, i).unwrap();
					self.make_pattern(prop, None);
					if self.error {
						return id;
					}
					if let NodeKind::RestElement { argument } = self.ast.node(prop).kind
						&& matches!(
							self.ast.node(argument).kind,
							NodeKind::ArrayPattern { .. } | NodeKind::ObjectPattern { .. }
						) {
						let at = self.ast.node(argument).start;
						self.raise(at, Code::UnexpectedToken);
						return id;
					}
				}
			}
			NodeKind::Property { key, value, kind, .. } => {
				if kind != PropertyKind::Init {
					let at = self.ast.node(key).start;
					self.raise(at, Code::AccessorInPattern);
					return id;
				}
				let pattern = self.make_pattern(value, None);
				if pattern != value
					&& !self.error
					&& let NodeKind::Property { value, .. } = &mut self.ast.node_mut(id).kind
				{
					*value = pattern;
				}
			}
			NodeKind::ArrayExpression { elements } => {
				self.ast.node_mut(id).kind = NodeKind::ArrayPattern { elements };
				if !self.check_pattern_errors(facts) {
					return id;
				}
				for i in 0..elements.len {
					if let Some(element) = self.ast.nth(elements, i) {
						self.make_pattern(element, None);
						if self.error {
							return id;
						}
					}
				}
			}
			NodeKind::SpreadElement { argument } => {
				let argument = self.make_pattern(argument, None);
				if self.error {
					return id;
				}
				self.ast.node_mut(id).kind = NodeKind::RestElement { argument };
				if matches!(self.ast.node(argument).kind, NodeKind::AssignmentPattern { .. }) {
					let at = self.ast.node(argument).start;
					self.raise(at, Code::RestWithDefault);
				}
			}
			NodeKind::AssignmentExpression { operator, left, right } => {
				if operator != AssignmentOperator::Assign {
					let at = self.ast.node(left).end;
					self.raise(at, Code::InvalidDefaultOperator);
					return id;
				}
				let left = self.make_pattern(left, None);
				if self.error {
					return id;
				}
				self.ast.node_mut(id).kind = NodeKind::AssignmentPattern { left, right };
			}
			NodeKind::ChainExpression { .. } => {
				self.raise(start, Code::OptionalChainAssignment);
			}
			NodeKind::MemberExpression { .. } => {}
			_ => {
				if TS && let Some(inner) = self.ts_wrapped(id) {
					return self.make_pattern(inner, facts);
				}
				self.raise(start, Code::InvalidAssignmentTarget);
			}
		}
		id
	}

	/// The facts of a literal that is a pattern after all; whether it may be one.
	fn check_pattern_errors(&mut self, facts: Option<Facts>) -> bool {
		let Some(facts) = facts else { return true };
		if facts.operand.is_none() && facts.trailing_comma.is_none() && facts.parenthesized_assign.is_none() {
			return true;
		}
		let (pos, code) = first_pending([
			facts.operand,
			facts.trailing_comma.map(|pos| (pos, Code::CommaAfterRest)),
			facts.parenthesized_assign.map(|pos| (pos, Code::InvalidAssignmentTarget)),
		])
		.unwrap();
		self.raise(pos, code);
		false
	}

	/// The pending errors of an expression that is no pattern; whether there were any.
	#[cold]
	#[inline(never)]
	pub(super) fn raise_expression_errors(&mut self, facts: &Facts) -> bool {
		match first_pending([
			facts.operand,
			facts.shorthand_assign.map(|pos| (pos, Code::ShorthandAssignment)),
			facts.double_proto.map(|pos| (pos, Code::DuplicateProto)),
		]) {
			Some((pos, code)) => {
				self.raise(pos, code);
				true
			}
			None => false,
		}
	}

	pub(super) fn check_lval_simple(&mut self, id: NodeId, is_bind: bool) {
		if self.error {
			return;
		}
		let node = *self.ast.node(id);
		let start = node.start;
		match node.kind {
			NodeKind::Identifier { name } => {
				let flags = self.word_flags(name);
				if self.is_reserved_word(flags)
					|| (flags & (word::EVAL | word::ARGUMENTS) != 0 && !(TS && self.in_ambient()))
				{
					self.raise_name(start, Code::StrictBinding, name);
				}
			}
			NodeKind::ChainExpression { .. } => {
				self.raise(start, Code::OptionalChainAssignment);
			}
			NodeKind::MemberExpression { .. } => {
				if is_bind {
					self.raise(start, Code::BindingMemberExpression);
				}
			}
			_ => {
				if TS && let Some(inner) = self.ts_wrapped(id) {
					return self.check_lval_simple(inner, is_bind);
				}
				self.raise(
					start,
					if is_bind {
						Code::InvalidBindingTarget
					} else {
						Code::InvalidAssignmentTarget
					},
				);
			}
		}
	}

	pub(super) fn check_lval_pattern(&mut self, id: NodeId, is_bind: bool) {
		if self.error {
			return;
		}
		match self.ast.node(id).kind {
			NodeKind::ObjectPattern { properties } => {
				for i in 0..properties.len {
					let prop = self.ast.nth(properties, i).unwrap();
					self.check_lval_inner_pattern(prop, is_bind);
				}
			}
			NodeKind::ArrayPattern { elements } => {
				for i in 0..elements.len {
					if let Some(element) = self.ast.nth(elements, i) {
						self.check_lval_inner_pattern(element, is_bind);
					}
				}
			}
			_ => self.check_lval_simple(id, is_bind),
		}
	}

	pub(super) fn check_lval_inner_pattern(&mut self, id: NodeId, is_bind: bool) {
		if self.error {
			return;
		}
		match self.ast.node(id).kind {
			NodeKind::Property { value, .. } => self.check_lval_inner_pattern(value, is_bind),
			NodeKind::AssignmentPattern { left, .. } => self.check_lval_pattern(left, is_bind),
			NodeKind::RestElement { argument } => self.check_lval_pattern(argument, is_bind),
			_ => {
				if TS && let Some(inner) = self.unwrap_inner_pattern(id) {
					return self.check_lval_inner_pattern(inner, is_bind);
				}
				self.check_lval_pattern(id, is_bind)
			}
		}
	}

	pub(super) fn is_simple_param_list(&self, params: List) -> bool {
		(0..params.len).all(|i| matches!(self.ast.node(self.ast.nth(params, i).unwrap()).kind, NodeKind::Identifier { .. }))
	}

	pub(super) fn check_params(&mut self, params: List) {
		for i in 0..params.len {
			let param = self.ast.nth(params, i).unwrap();
			self.check_lval_inner_pattern(param, true);
		}
	}

	pub(super) fn is_simple_assign_target(&self, id: NodeId) -> bool {
		match self.ast.node(id).kind {
			NodeKind::Identifier { .. } | NodeKind::MemberExpression { .. } => true,
			_ => TS && self.ts_wrapped(id).is_some_and(|inner| self.is_simple_assign_target(inner)),
		}
	}

	pub(super) fn check_yield_await_in_default_params(&mut self) {
		if self.yield_pos != 0 && (self.await_pos == 0 || self.yield_pos < self.await_pos) {
			self.raise(self.yield_pos, Code::YieldInDefaultValue);
		} else if self.await_pos != 0 {
			self.raise(self.await_pos, Code::AwaitInDefaultValue);
		}
	}
}
