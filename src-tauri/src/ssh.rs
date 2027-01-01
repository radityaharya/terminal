//! SSH in this process. The protocol is in `crates/ssh`, which the Android app shares; here is what
//! carries a pane of this app to it.

pub mod terminal;

pub use terminal_ssh::*;

#[cfg(test)]
pub(crate) mod tests;
