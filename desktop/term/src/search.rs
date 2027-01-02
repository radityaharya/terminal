//! Finds text in everything a terminal still has. Letters match in either case.

use libghostty_vt::unicode::codepoint_width;

use crate::engine::Engine;

/// `index` counts from the oldest match, and is none without one.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Found {
    pub index: Option<usize>,
    pub count: usize,
}

/// One match, as the row it starts in and its columns in each row it covers.
type Match = (usize, Vec<(u16, u16)>);

#[derive(Default)]
pub(crate) struct Search {
    query: String,
    matches: Vec<Match>,
    current: Option<usize>,
    /// What the matches were looked up in.
    seen: Option<(u64, String)>,
}

/// Small letters, each as long as what it stands for, so that places stay the same.
fn folded(text: &str) -> String {
    text.chars().map(|letter| {
        let mut small = letter.to_lowercase();
        match (small.next(), small.next()) {
            (Some(one), None) if one.len_utf8() == letter.len_utf8() => one,
            _ => letter,
        }
    }).collect()
}

impl Search {
    fn look(&mut self, engine: &Engine) {
        if self.seen.as_ref().is_some_and(|(writes, query)| *writes == engine.writes() && *query == self.query) {
            return;
        }
        self.seen = Some((engine.writes(), self.query.clone()));
        self.matches.clear();
        if self.query.is_empty() {
            return;
        }
        let (columns, total) = (usize::from(engine.size().0), engine.position().2);
        let wanted = folded(&self.query);
        let text = folded(&engine.text(0, total));
        let mut row = 0;
        for line in text.split('\n') {
            // Only lines with a match are measured.
            let mut places = line.match_indices(&wanted).peekable();
            let (mut column, mut at) = (0, row);
            let mut characters = line.char_indices().peekable();
            if places.peek().is_some() || line.len() >= columns {
                let mut open: Option<(usize, Match)> = None;
                while let Some((byte, letter)) = characters.next() {
                    let width = usize::from(codepoint_width(letter));
                    if column + width > columns {
                        (column, at) = (0, at + 1);
                    }
                    if let Some((end, found)) = open.take_if(|(end, _)| byte >= *end) {
                        let _ = end;
                        self.matches.push(found);
                    }
                    if open.is_none() && places.peek().is_some_and(|(start, _)| *start == byte) {
                        let (start, part) = places.next().expect("it was just seen");
                        open = Some((start + part.len(), (at, Vec::new())));
                    }
                    if let Some((_, (first, rows))) = &mut open
                        && width > 0
                    {
                        rows.resize(at - *first + 1, (column as u16, column as u16));
                        rows.last_mut().expect("it has one").1 = (column + width - 1) as u16;
                    }
                    column += width;
                }
                self.matches.extend(open.map(|(_, found)| found));
            }
            row = at + 1;
        }
    }

    pub fn find(&mut self, engine: &Engine, query: &str, next: bool) -> Found {
        let same = self.query == query;
        let before = self.current.and_then(|at| self.matches.get(at)).map(|(row, _)| *row);
        query.clone_into(&mut self.query);
        let count = self.matches.len();
        self.look(engine);
        if self.matches.is_empty() {
            self.current = None;
            return Found::default();
        }
        let last = self.matches.len() - 1;
        self.current = Some(match (self.current, before) {
            // The same search goes on from where it was, also when more matches came.
            (Some(at), _) if same && count <= self.matches.len() => match next {
                true if at >= last => 0,
                true => at + 1,
                false if at == 0 => last,
                false => (at - 1).min(last),
            },
            // Another word is looked for from the place in sight.
            (Some(_), Some(row)) => self.matches.iter().position(|(other, _)| *other >= row).unwrap_or(last),
            _ if next => 0,
            _ => last,
        });
        Found { index: self.current, count: self.matches.len() }
    }

    pub fn count(&mut self, engine: &Engine) -> Found {
        self.look(engine);
        self.current = self.current.filter(|_| !self.matches.is_empty()).map(|at| at.min(self.matches.len().saturating_sub(1)));
        Found { index: self.current, count: self.matches.len() }
    }

    pub fn current_row(&self) -> Option<usize> {
        Some(self.matches.get(self.current?)?.0)
    }

    pub fn in_sight(&self, top: usize, rows: usize) -> Vec<(u16, u16, u16, bool)> {
        let from = self.matches.partition_point(|(row, parts)| row + parts.len() <= top);
        let mut seen = Vec::new();
        for (index, (first, parts)) in self.matches.iter().enumerate().skip(from) {
            if *first >= top + rows {
                break;
            }
            for (row, (start, end)) in parts.iter().enumerate().map(|(at, part)| (first + at, part)) {
                if row >= top && row < top + rows {
                    seen.push(((row - top) as u16, *start, *end, self.current == Some(index)));
                }
            }
        }
        seen
    }
}
