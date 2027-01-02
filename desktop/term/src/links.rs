//! Addresses and names under the pointer.

use std::sync::LazyLock;

use fancy_regex::Regex;
use libghostty_vt::screen::CellWide;
use libghostty_vt::terminal::{Point, PointCoordinate};

use crate::engine::Engine;
use crate::paths::{Candidate, candidates_in};

/// Columns in rows of everything there is, first and last included.
#[derive(Clone, Debug, PartialEq)]
pub struct Link {
    pub target: String,
    pub start: (usize, u16),
    pub end: (usize, u16),
}

impl Link {
    pub fn covers(&self, row: usize, column: u16) -> bool {
        (self.start.0, self.start.1) <= (row, column) && (row, column) <= (self.end.0, self.end.1)
    }

    /// The part of it in one row.
    pub fn in_row(&self, row: usize, columns: u16) -> Option<(u16, u16)> {
        (self.start.0..=self.end.0).contains(&row).then(|| {
            let from = if row == self.start.0 { self.start.1 } else { 0 };
            (from, if row == self.end.0 { self.end.1 } else { columns.saturating_sub(1) })
        })
    }
}

/// Word characters of every language, so that such addresses work too.
const ADDRESS: &str = r"(?i)(?:(?:https?|ftp|ssh|git|gemini|gopher)://(?:\[[0-9a-f]*:[:.0-9a-f]+\])?|(?:mailto|tel|magnet|news):)[\p{Alphabetic}\p{M}\p{Nd}\p{Pc}\-.~:/?#@!$&*+,;=%]*";
/// An address of the machine itself with its port, such as localhost:3000.
const LOCAL: &str = r"(?<![\p{Alphabetic}\p{Nd}_\-.:/@\[\]])(?<local>(?:(?:[a-z\d-]+\.)*localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\]):(?<port>[1-9]\d{0,4})(?![\p{Alphabetic}\d_]|[:.]\d)(?:[/?#][\p{Alphabetic}\p{M}\p{Nd}\p{Pc}\-.~:/?#@!$&*+,;=%]*)?)";
static ADDRESSES: LazyLock<Regex> = LazyLock::new(|| Regex::new(ADDRESS).expect("it is well formed"));
static WITH_LOCAL: LazyLock<Regex> = LazyLock::new(|| Regex::new(&format!("{ADDRESS}|{LOCAL}")).expect("it is well formed"));
/// Text an address may go on through.
static RUN: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^[\p{Alphabetic}\p{M}\p{Nd}\p{Pc}\-.~:/?#@!$&*+,;=%\[\]]*$").expect("it is well formed"));

/// Enough for any address, and little enough to look through under a moving pointer.
const MOST_CELLS: usize = 2048;

/// One line of output with its wrapped rows joined, and the cell of every byte of it.
struct Whole {
    text: String,
    cells: Vec<(usize, u16, u8)>,
    clipped_start: bool,
    clipped_end: bool,
}

impl Whole {
    fn link(&self, target: String, index: usize, length: usize) -> Option<Link> {
        let (first, last) = (self.cells.get(index)?, self.cells.get((index + length).checked_sub(1)?)?);
        Some(Link { target, start: (first.0, first.1), end: (last.0, last.1 + u16::from(last.2) - 1) })
    }
}

/// The addresses in a line, each with its place and where it leads.
fn addresses(text: &str, local: bool) -> Vec<(usize, usize, String)> {
    let pattern = if local { &WITH_LOCAL } else { &ADDRESSES };
    let mut found = Vec::new();
    for one in pattern.captures_iter(text).flatten() {
        let whole = one.get(0).expect("the whole");
        let text = whole.as_str().trim_end_matches(['.', ',', ';', '!', '?', ')']);
        let own = one.name("local").is_some();
        let wrong = if own { one.name("port").is_none_or(|port| port.as_str().parse::<u16>().is_err()) } else { text.chars().count() <= 8 || text.ends_with("://") };
        if !wrong {
            found.push((whole.start(), text.len(), if own { format!("http://{text}") } else { text.to_owned() }));
        }
    }
    found
}

impl Engine {
    fn whole(&self, row: usize) -> Option<Whole> {
        let columns = self.size().0;
        let total = self.position().2;
        let goes_on = |row: usize| self.row(row).and_then(|row| row.row()).and_then(|row| row.is_wrap_continuation()).unwrap_or(false);
        let most = (MOST_CELLS / usize::from(columns)).max(1);
        let (mut first, mut last) = (row, row);
        while first > 0 && row - first < most && goes_on(first) {
            first -= 1;
        }
        while last + 1 < total && last - row < most && goes_on(last + 1) {
            last += 1;
        }
        let mut whole = Whole { text: String::new(), cells: Vec::new(), clipped_start: goes_on(first), clipped_end: last + 1 < total && goes_on(last + 1) };
        let mut letters = ['\0'; 16];
        for y in first..=last {
            for x in 0..columns {
                let cell = self.terminal.grid_ref(Point::Screen(PointCoordinate { x, y: y as u32 })).ok()?;
                let raw = cell.cell().ok()?;
                let width = match raw.wide().ok()? {
                    CellWide::SpacerTail | CellWide::SpacerHead => continue,
                    CellWide::Wide => 2,
                    _ => 1,
                };
                let before = whole.text.len();
                match cell.graphemes(&mut letters) {
                    Ok(count) if count > 0 && raw.has_text().unwrap_or(false) => whole.text.extend(&letters[..count]),
                    _ => whole.text.push(' '),
                }
                whole.cells.extend(std::iter::repeat_n((y, x, width), whole.text.len() - before));
            }
        }
        let length = whole.text.trim_end_matches(' ').len();
        whole.text.truncate(length);
        whole.cells.truncate(length);
        Some(whole)
    }

    /// The link that a program made of a cell.
    fn own_link(&self, row: usize, column: u16) -> Option<Link> {
        let target = |x: u16| {
            let cell = self.terminal.grid_ref(Point::Screen(PointCoordinate { x, y: row as u32 })).ok()?;
            if !cell.cell().ok()?.has_hyperlink().ok()? {
                return None;
            }
            let mut buffer = vec![0; 4096];
            let length = cell.hyperlink_uri(&mut buffer).ok()?;
            buffer.truncate(length);
            String::from_utf8(buffer).ok().filter(|text| !text.is_empty())
        };
        let found = target(column)?;
        let same = |x: &u16| target(*x).as_ref() == Some(&found);
        let first = (0..column).rev().take_while(same).last().unwrap_or(column);
        let last = (column + 1..self.size().0).take_while(same).last().unwrap_or(column);
        Some(Link { target: found, start: (row, first), end: (row, last) })
    }

    /// The address at a place, where rows count from the oldest one. With `local`, one of the machine itself counts.
    pub fn address_at(&self, row: usize, column: u16, local: bool) -> Option<Link> {
        if let Some(own) = self.own_link(row, column) {
            return Some(own);
        }
        let whole = self.whole(row)?;
        addresses(&whole.text, local).into_iter().find_map(|(index, length, target)| {
            // Never part of one, nor one inside another that was cut off.
            let cut = whole.clipped_end && index + length == whole.text.len() || whole.clipped_start && RUN.is_match(&whole.text[..index]).unwrap_or(false);
            whole.link(target, index, length).filter(|link| !cut && link.covers(row, column))
        })
    }

    /// What could be the name of a file at a place. Each has to be looked for before it is a link.
    pub fn names_at(&self, row: usize, column: u16) -> Vec<(Candidate, Link)> {
        let Some(whole) = self.whole(row) else { return Vec::new() };
        let cut = |found: &Candidate| whole.clipped_start && found.index == 0 || whole.clipped_end && found.index + found.length == whole.text.len();
        let found = candidates_in(&whole.text).into_iter().filter(|found| !cut(found));
        found.filter_map(|found| {
            let link = whole.link(found.path.clone(), found.index, found.length)?;
            link.covers(row, column).then_some((found, link))
        }).collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn addresses_end_where_they_do() {
        let found = |text: &str| addresses(text, true).into_iter().map(|(_, _, target)| target).collect::<Vec<_>>();
        assert_eq!(found("see https://example.com/a?b=c."), ["https://example.com/a?b=c"]);
        assert_eq!(found("(http://[::1]:80/x)"), ["http://[::1]:80/x"]);
        assert_eq!(found("on localhost:3000/a and 127.0.0.1:99999"), ["http://localhost:3000/a"]);
        assert!(found("http:// a.localhost x:80").is_empty());
        assert!(addresses("localhost:3000", false).is_empty());
    }
}
