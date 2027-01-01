//! Keeps profiles, settings and, if the user wants, keys the same on several computers through
//! a private bucket. docs/sync.md is the format and its rules.

mod bucket;
mod code;
pub mod commands;
mod engine;
mod engine_keys;
pub(crate) mod format;
mod keys;
mod records;
pub mod secrets;
pub mod service;
pub mod state;
mod way;

pub use records::rebase;
pub use code::Code;
