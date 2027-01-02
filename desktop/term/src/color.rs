//! Keeps text readable on its background.

use std::collections::HashMap;

fn linear(channel: u32) -> f64 {
    let value = f64::from(channel) / 255.0;
    if value <= 0.04045 { value / 12.92 } else { ((value + 0.055) / 1.055).powf(2.4) }
}

fn luminance(rgb: u32) -> f64 {
    0.2126 * linear(rgb >> 16 & 0xff) + 0.7152 * linear(rgb >> 8 & 0xff) + 0.0722 * linear(rgb & 0xff)
}

/// The ratio of WCAG between two colours, each `0xRRGGBB`.
pub fn contrast(a: u32, b: u32) -> f64 {
    let (a, b) = (luminance(a), luminance(b));
    (a.max(b) + 0.05) / (a.min(b) + 0.05)
}

pub fn mix(from: u32, to: u32, share: f64) -> u32 {
    let channel = |shift: u32| {
        let (from, to) = (f64::from(from >> shift & 0xff), f64::from(to >> shift & 0xff));
        ((from + (to - from) * share).round() as u32) << shift
    };
    channel(16) | channel(8) | channel(0)
}

/// Moves a colour towards white or black, only as far as the wanted ratio needs.
fn adjusted(text: u32, background: u32, ratio: f64) -> u32 {
    if contrast(text, background) >= ratio {
        return text;
    }
    let target = if contrast(0xffffff, background) >= contrast(0, background) { 0xffffff } else { 0 };
    if contrast(target, background) <= ratio {
        return target;
    }
    let (mut low, mut high) = (0.0, 1.0);
    for _ in 0..8 {
        let middle = (low + high) / 2.0;
        if contrast(mix(text, target, middle), background) >= ratio { high = middle } else { low = middle }
    }
    mix(text, target, high)
}

#[derive(Default)]
pub struct Readable {
    ratio: f64,
    known: HashMap<(u32, u32), u32>,
}

impl Readable {
    pub fn new(ratio: f64) -> Self {
        Self { ratio, known: HashMap::new() }
    }

    pub fn keeps(&self, ratio: f64) -> bool {
        self.ratio == ratio
    }

    /// `text`, changed only when it is too close to `background`.
    pub fn on(&mut self, text: u32, background: u32) -> u32 {
        // Text in its background's colour is hidden on purpose.
        if self.ratio <= 1.0 || text == background {
            return text;
        }
        if self.known.len() > 16 * 1024 {
            self.known.clear();
        }
        let ratio = self.ratio;
        *self.known.entry((text, background)).or_insert_with(|| adjusted(text, background, ratio))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_what_is_hard_to_read_changes() {
        let mut readable = Readable::new(3.0);
        assert_eq!(readable.on(0xffffff, 0), 0xffffff);
        assert_eq!(readable.on(0x12110e, 0x12110e), 0x12110e);
        let changed = readable.on(0x222222, 0x12110e);
        assert!(contrast(changed, 0x12110e) >= 3.0 && contrast(changed, 0x12110e) < 3.3);
        assert_eq!(Readable::new(1.0).on(0x222222, 0x12110e), 0x222222);
    }
}
