//! What the Android app calls. The screens are Kotlin; the connection is the desktop app's.
//!
//! `connection.rs` logs in and runs things. Each feature has its own module, which adds methods
//! to [`Connection`] in an `impl` block of its own.

uniffi::setup_scaffolding!();

mod connection;
mod keys;
mod store;

mod ai;
mod docker;
mod files;
mod monitor;
mod ports;
mod zellij;

pub use connection::*;
pub use keys::{KeyText, PhoneKey};
pub use store::*;

#[cfg(test)]
mod tests;
