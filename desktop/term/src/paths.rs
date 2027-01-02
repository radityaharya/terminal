//! Parts of a line that may name a file.

use std::collections::HashSet;
use std::sync::LazyLock;

use fancy_regex::Regex;

/// `index` and `length` are in bytes.
#[derive(Clone, Debug, PartialEq)]
pub struct Candidate {
    pub index: usize,
    pub length: usize,
    pub path: String,
    pub line: u32,
    pub column: u32,
}

/// Longer rows are mostly data, and names with more spaces than this are rare.
const LONGEST: usize = 2000;
const MOST_WORDS: usize = 8;
const MOST_CANDIDATES: usize = 400;

const OPENERS: &str = "([{<\"'`«“‘=";
const CLOSERS: &str = ")]}>\"'`»”’.,;:!?…|*";

/// `:9`, `:9:24` and `(9,24)`.
static PLACE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?::(\d+)(?::(\d+))?|\((\d+)(?:,\s?(\d+))?\))$").expect("it is well formed"));
/// A name and place with what was found there right after, as `grep -n` prints it.
static FOUND_AT: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^.*?[^:\s]:\d+(?::\d+)?(?=:)").expect("it is well formed"));

/// The places to start at after taking up to three of these signs off the front. Names have
/// such signs too, so each step is tried.
fn starts(text: &str) -> Vec<usize> {
    let mut places = vec![0];
    for (at, sign) in text.char_indices().take(3) {
        if !OPENERS.contains(sign) {
            break;
        }
        places.push(at + sign.len_utf8());
    }
    places
}

fn ends(text: &str) -> Vec<usize> {
    let mut places = vec![text.len()];
    for (at, sign) in text.char_indices().rev().take(3) {
        if !CLOSERS.contains(sign) {
            break;
        }
        places.push(at);
    }
    places
}

/// Everything in a line that could be a path. Only the files that exist become links.
pub fn candidates_in(text: &str) -> Vec<Candidate> {
    if text.chars().nth(LONGEST).is_some() {
        return Vec::new();
    }
    let mut words: Vec<(usize, usize)> = Vec::new();
    for (at, letter) in text.char_indices() {
        if letter.is_whitespace() || letter == '=' {
            continue;
        }
        match words.last_mut() {
            Some((_, end)) if *end == at => *end += letter.len_utf8(),
            _ => words.push((at, at + letter.len_utf8())),
        }
    }
    let mut seen = HashSet::new();
    let mut found = Vec::new();
    let mut add = |index: usize, raw: &str| {
        let place = PLACE.captures(raw).ok().flatten();
        let path = place.as_ref().map_or(raw, |place| &raw[..place.get(0).expect("the whole").start()]);
        // Options and lone signs are never worth asking about.
        if path.is_empty() || path.starts_with('-') || !path.contains(char::is_alphanumeric) || found.len() >= MOST_CANDIDATES || !seen.insert((index, raw.len())) {
            return;
        }
        let number = |one: usize, other: usize| {
            let text = place.as_ref().and_then(|place| place.get(one).or_else(|| place.get(other)));
            text.and_then(|text| text.as_str().parse().ok()).unwrap_or(1)
        };
        found.push(Candidate { index, length: raw.len(), path: path.to_owned(), line: number(1, 3), column: number(2, 4) });
    };
    // Single words first, so that a long row never crowds them out.
    for more in 0..MOST_WORDS {
        for first in 0..words.len().saturating_sub(more) {
            let last = first + more;
            // Names have single spaces; columns of a list have more.
            if more > 0 && words[last].0 - words[last - 1].1 != 1 {
                continue;
            }
            let (from, whole) = (words[first].0, &text[words[first].0..words[last].1]);
            let ends = ends(whole);
            for start in starts(whole) {
                for end in &ends {
                    if start < *end {
                        add(from + start, &whole[start..*end]);
                    }
                }
                if let Ok(Some(before)) = FOUND_AT.find(&whole[start..]) {
                    add(from + start, before.as_str());
                }
            }
        }
    }
    found
}

/// The longest names that are there, none over another.
pub fn longest_of(mut found: Vec<Candidate>) -> Vec<Candidate> {
    found.sort_by(|a, b| b.length.cmp(&a.length).then(a.index.cmp(&b.index)));
    let mut taken: Vec<Candidate> = Vec::new();
    for one in found {
        if taken.iter().all(|other| one.index + one.length <= other.index || other.index + other.length <= one.index) {
            taken.push(one);
        }
    }
    taken
}

#[cfg(test)]
mod tests {
    use super::*;

    fn places(text: &str) -> Vec<(String, u32, u32)> {
        candidates_in(text).into_iter().map(|found| (found.path, found.line, found.column)).collect()
    }

    #[test]
    fn a_place_behind_a_name_is_taken_off() {
        for (text, line, column) in [("src/main.rs:12:5", 12, 5), ("src/main.rs(12,5)", 12, 5), ("src/main.rs:12", 12, 1)] {
            assert!(places(text).contains(&("src/main.rs".into(), line, column)), "{text}");
        }
        assert!(places("src/a.rs:3:use std").contains(&("src/a.rs".into(), 3, 1)));
    }

    #[test]
    fn names_have_signs_around_them_and_spaces_in_them() {
        assert!(places("(see “my notes.md”).").contains(&("my notes.md".into(), 1, 1)));
        assert!(places("--file=a.txt").contains(&("a.txt".into(), 1, 1)));
        assert!(places("-rf ... ->").iter().all(|(path, ..)| path.contains(char::is_alphanumeric) && !path.starts_with('-')));
        assert!(!places("a.txt  b.txt").iter().any(|(path, ..)| path.contains(' ')));
    }

    #[test]
    fn the_longest_wins() {
        let found = candidates_in("my notes.md");
        let taken = longest_of(found);
        assert_eq!(taken.len(), 1);
        assert_eq!(taken[0].path, "my notes.md");
    }
}
