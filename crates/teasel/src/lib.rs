//! A Svelte, JavaScript and TypeScript parser in Rust.

pub mod ast;
pub(crate) mod comments;
pub mod engine;
pub(crate) mod error;
pub mod estree;
pub mod handed;
pub(crate) mod svelte;
pub(crate) mod interner;
pub(crate) mod json;
pub(crate) mod layout;
pub(crate) mod parser;
pub(crate) mod positions;
pub(crate) mod recipe;
pub(crate) mod scopes;

pub use error::{Code, SyntaxError};
pub use parser::{Entry, Options, parse};

#[cfg(test)]
#[global_allocator]
static COUNTING: parser::tests::Counting = parser::tests::Counting;
