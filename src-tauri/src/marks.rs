//! Picks the few escape sequences the app itself acts on out of a session's output.
//! The bytes still reach Ghostty unchanged; this only listens in.

/// Sent by ssh's LocalCommand once the server has accepted the login.
pub const CONNECTED: &str = "7777;connected";
/// The same from a jump host, followed by its place in the route.
pub const HOP: &str = "7777;hop;";

const LONGEST: usize = 256;

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Mark {
    Connected,
    /// The login to this jump host was accepted; the first is 0.
    Hop(usize),
    CommandStarted,
    CommandFinished(Option<i32>),
    /// The title changed, which shells do at each prompt.
    Title,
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
}

impl Scanner {
    pub fn scan(&mut self, mut data: &[u8]) -> Vec<Mark> {
        let mut marks = Vec::new();
        loop {
            if matches!(self.state, State::Text) {
                let Some(at) = data.iter().position(|&byte| byte == 0x1b) else { break };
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
                    marks.extend(parse(&self.body));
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
                _ => State::Text,
            };
        }
        marks
    }
}

fn parse(body: &[u8]) -> Option<Mark> {
    let body = String::from_utf8_lossy(body);
    if body == CONNECTED {
        return Some(Mark::Connected);
    }
    if let Some(hop) = body.strip_prefix(HOP) {
        return hop.parse().ok().map(Mark::Hop);
    }
    let (code, rest) = body.split_once(';')?;
    match code {
        "0" | "2" => Some(Mark::Title),
        "133" => {
            let mut parts = rest.split(';');
            match parts.next()? {
                "C" => Some(Mark::CommandStarted),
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
            [Mark::CommandStarted, Mark::CommandFinished(Some(2)), Mark::Title, Mark::Hop(1), Mark::Connected]
        );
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
        assert_eq!(scanner.scan(b"\x18\x1b]133;C\x07"), [Mark::CommandStarted]);
    }
}
