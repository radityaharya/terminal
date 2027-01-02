//! A terminal without a window: Ghostty's engine, and what a view needs to draw it.

pub mod color;
mod engine;
mod frame;
mod keys;
mod links;
mod paths;
mod printed;
mod search;

pub use engine::{Colors, CursorShape, Engine, Heard, Pointer, PointerButton, Scroll};
pub use frame::{Cursor, Fill, Frame, Line, Look, Piece, Underline};
pub use keys::{Modifiers, Press, literal};
pub use links::Link;
pub use paths::{Candidate, candidates_in, longest_of};
pub use printed::Printed;
pub use search::Found;

#[cfg(test)]
mod tests;
