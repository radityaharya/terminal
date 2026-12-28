//! Picks the few escape sequences the app itself acts on out of a session's output.
//! The bytes still reach Ghostty unchanged; this only listens in.

use serde::Serialize;
use ts_rs::TS;

/// Sent by ssh's LocalCommand once the server has accepted the login.
pub const CONNECTED: &str = "7777;connected";
/// The same from a jump host, followed by its place in the route.
pub const HOP: &str = "7777;hop;";

/// What our zsh integration says about the line being typed, followed by `Line`'s name.
const LINE: &str = "7777;line;";

const LONGEST: usize = 256;

/// The line at a prompt that can select text.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "bindings.ts")]
pub enum Line {
    /// There is no such prompt now.
    None,
    Empty,
    Text,
    Selected,
}

#[derive(Clone, Debug, PartialEq)]
pub enum Mark {
    Line(Line),
    Connected,
    /// The login to this jump host was accepted; the first is 0.
    Hop(usize),
    /// With the command, when the shell named it as the title right before the mark.
    CommandStarted(Option<String>),
    CommandFinished(Option<i32>),
}

#[derive(Default)]
enum State {
    #[default]
    Text,
    Escape,
    Osc,
    OscEscape,
}

#[derive(Default)]
pub struct Scanner {
    state: State,
    body: Vec<u8>,
    /// The title that was set last, while nothing has followed it.
    title: Option<String>,
}

impl Scanner {
    pub fn scan(&mut self, mut data: &[u8]) -> Vec<Mark> {
        let mut marks = Vec::new();
        loop {
            if matches!(self.state, State::Text) {
                let next = data.iter().position(|&byte| byte == 0x1b);
                if next.unwrap_or(data.len()) > 0 {
                    self.title = None;
                }
                let Some(at) = next else { break };
                data = &data[at + 1..];
                self.state = State::Escape;
            }
            let Some((&byte, rest)) = data.split_first() else { break };
            data = rest;
            self.state = match (&self.state, byte) {
                (State::Escape, b']') => {
                    self.body.clear();
                    State::Osc
                }
                (State::Escape | State::OscEscape, 0x1b) => State::Escape,
                (State::Osc, 0x07) | (State::OscEscape, b'\\') => {
                    let title = self.title.take();
                    match parse(&self.body) {
                        Some(Mark::CommandStarted(_)) => marks.push(Mark::CommandStarted(title)),
                        Some(mark) => marks.push(mark),
                        None => self.title = title_of(&self.body),
                    }
                    State::Text
                }
                (State::Osc, 0x1b) => State::OscEscape,
                // CAN and SUB cancel a sequence.
                (State::Osc, 0x18 | 0x1a) => State::Text,
                (State::Osc, _) => {
                    if self.body.len() < LONGEST {
                        self.body.push(byte);
                    }
                    State::Osc
                }
                _ => {
                    self.title = None;
                    State::Text
                }
            };
        }
        marks
    }
}

fn title_of(body: &[u8]) -> Option<String> {
    let title = body.strip_prefix(b"2;").or_else(|| body.strip_prefix(b"0;"))?;
    Some(String::from_utf8_lossy(title).into_owned())
}

fn parse(body: &[u8]) -> Option<Mark> {
    let body = String::from_utf8_lossy(body);
    if body == CONNECTED {
        return Some(Mark::Connected);
    }
    if let Some(hop) = body.strip_prefix(HOP) {
        return hop.parse().ok().map(Mark::Hop);
    }
    if let Some(line) = body.strip_prefix(LINE) {
        return match line {
            "none" => Some(Mark::Line(Line::None)),
            "empty" => Some(Mark::Line(Line::Empty)),
            "text" => Some(Mark::Line(Line::Text)),
            "selected" => Some(Mark::Line(Line::Selected)),
            _ => None,
        };
    }
    let (code, rest) = body.split_once(';')?;
    match code {
        "133" => {
            let mut parts = rest.split(';');
            match parts.next()? {
                "C" => Some(Mark::CommandStarted(None)),
                "D" => Some(Mark::CommandFinished(parts.next().and_then(|code| code.parse().ok()))),
                _ => None,
            }
        }
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_marks_among_ordinary_output() {
        let mut scanner = Scanner::default();
        let marks = scanner.scan(
            b"\x1b[1mhi\x1b]133;C\x07out\x1b]133;D;2\x1b\\\x1b]0;~/api\x07\x1b]7777;hop;1\x07\x1b]7777;connected\x1b\\",
        );
        assert_eq!(
            marks,
            [Mark::CommandStarted(None), Mark::CommandFinished(Some(2)), Mark::Hop(1), Mark::Connected]
        );
    }

    #[test]
    fn reads_the_marks_that_fish_sends_by_itself() {
        let marks = Scanner::default().scan(b"\x1b]133;C;cmdline_url=cat%20a\x1b\\out\x1b]133;D;1\x1b\\");
        assert_eq!(marks, [Mark::CommandStarted(None), Mark::CommandFinished(Some(1))]);
    }

    #[test]
    fn names_a_command_only_by_a_title_right_before_it_started() {
        let started = |bytes: &[u8]| Scanner::default().scan(bytes);
        let named = [Mark::CommandStarted(Some("make all".into()))];
        assert_eq!(started(b"\x1b]2;make all\x07\x1b]133;C\x07"), named);
        assert_eq!(started(b"x\x1b]0;make all\x1b\\\x1b]133;C\x07y"), named);
        for other in [&b"\x1b]2;me@host\x07$ make\r\n\x1b]133;C\x07"[..], b"\x1b]2;me@host\x07\x1b[0m\x1b]133;C\x07", b"\x1b]2;me@host\x07\x1b]133;A\x07\x1b]133;C\x07"] {
            assert_eq!(started(other), [Mark::CommandStarted(None)]);
        }
        let mut scanner = Scanner::default();
        scanner.scan(b"\x1b]2;make all\x07");
        assert_eq!(scanner.scan(b"\x1b]133;C\x07"), named);
    }

    #[test]
    fn reads_what_the_line_at_the_prompt_holds() {
        let marks = Scanner::default().scan(b"\x1b]7777;line;selected\x07x\x1b]7777;line;none\x07\x1b]7777;line;odd\x07");
        assert_eq!(marks, [Mark::Line(Line::Selected), Mark::Line(Line::None)]);
    }

    #[test]
    fn joins_a_mark_split_at_any_byte() {
        let whole = b"a\x1b]133;D;130\x1b\\b";
        for cut in 0..whole.len() {
            let mut scanner = Scanner::default();
            let mut marks = scanner.scan(&whole[..cut]);
            marks.extend(scanner.scan(&whole[cut..]));
            assert_eq!(marks, [Mark::CommandFinished(Some(130))], "cut at {cut}");
        }
    }

    #[test]
    fn ignores_other_sequences_and_unbounded_ones() {
        let mut scanner = Scanner::default();
        assert!(scanner.scan(b"\x1b]8;;https://example.com\x1b\\x\x1b]133;A\x07\x1bM").is_empty());
        scanner.scan(b"\x1b]52;c;");
        scanner.scan(&[b'A'; 100_000]);
        assert!(scanner.body.len() <= LONGEST);
        assert_eq!(scanner.scan(b"\x18\x1b]133;C\x07"), [Mark::CommandStarted(None)]);
    }
}
