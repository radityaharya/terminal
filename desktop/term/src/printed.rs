//! Follows one command by the marks of its shell and tells what it printed itself, without the line it
//! was typed at or the next prompt. None where that can't be told: no marks, or a screen that was drawn over.

use std::sync::LazyLock;

use fancy_regex::Regex;

use crate::engine::Engine;

const MARK: &[u8] = b"\x1b]133;";
const START: u8 = b'C';
const END: u8 = b'D';
const MOST: usize = 60;
/// Moves up or to a place, clearing the screen and the other screen: what is above the cursor then isn't what was printed.
static REDRAWN: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\x1b(?:\[[0-9;]*[AFHfdJ]|\[\?(?:47|104[79])h|M)").expect("it is well formed"));

#[derive(Default)]
pub struct Printed {
    on: bool,
    started: bool,
    over: bool,
    newlines: usize,
    redrawn: bool,
    printed: Option<String>,
    matched: usize,
    tail: String,
}

impl Printed {
    /// One that is still on keeps being followed.
    pub(crate) fn start(&mut self) {
        if !self.on || !self.started || self.over {
            *self = Self { on: true, ..Self::default() };
        }
    }

    fn count(&mut self, part: &[u8]) {
        self.newlines += part.iter().filter(|byte| **byte == b'\n').count();
        let text = std::mem::take(&mut self.tail) + &String::from_utf8_lossy(part);
        self.redrawn |= REDRAWN.is_match(&text).unwrap_or(false);
        let from = text.char_indices().rev().nth(15).map_or(0, |(at, _)| at);
        self.tail = text[from..].to_owned();
    }

    fn take(&self, engine: &Engine) -> Option<String> {
        if self.redrawn {
            return None;
        }
        let unended = engine.cursor_column() > 0;
        let keep = MOST.min(self.newlines + usize::from(unended));
        if keep == 0 {
            return Some(String::new());
        }
        let lines = engine.lines_above(unended);
        Some(lines[lines.len().saturating_sub(keep)..].join("\n").trim_end().to_owned())
    }

    /// What it has printed, so far if it is still on.
    pub(crate) fn read(&self, engine: &Engine) -> Option<String> {
        if self.over { self.printed.clone() } else if self.started { self.take(engine) } else { None }
    }

    pub(crate) fn write(&mut self, data: &[u8], engine: &mut Engine) {
        if !self.on || self.over {
            return engine.write_part(data);
        }
        let mut from = 0;
        let mut at = 0;
        while !self.over && at < data.len() {
            if self.matched == MARK.len() {
                self.matched = 0;
                let kind = data[at];
                at += 1;
                if kind != if self.started { END } else { START } {
                    continue;
                }
                // Up to here the mark isn't complete, so the screen stands as it did before it.
                let part = &data[from..at];
                from = at;
                engine.write_part(part);
                if self.started {
                    self.count(part);
                    self.over = true;
                    self.printed = self.take(engine);
                } else {
                    self.started = true;
                }
            } else if data[at] == MARK[self.matched] {
                self.matched += 1;
                at += 1;
            } else {
                self.matched = usize::from(data[at] == MARK[0]);
                at += 1;
                if self.matched == 0 {
                    at += data[at..].iter().position(|byte| *byte == MARK[0]).unwrap_or(data.len() - at);
                }
            }
        }
        let rest = &data[from..];
        engine.write_part(rest);
        if self.started && !self.over {
            self.count(rest);
        }
    }
}
