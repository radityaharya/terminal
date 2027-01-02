//! Key presses, as the program in the terminal gets them.

use std::cell::RefCell;

use libghostty_vt::key::{Action, Encoder, Event, Key, KittyKeyFlags, Mods};
use libghostty_vt::{Error, Terminal};

#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Modifiers {
    pub control: bool,
    pub alt: bool,
    pub shift: bool,
    /// The key with the desktop's sign.
    pub system: bool,
}

/// `key` is named the way GPUI names keys: `a`, `enter`, `left`, `f5`.
#[derive(Clone, Copy, Debug)]
pub struct Press<'a> {
    pub key: &'a str,
    /// What it types by itself, such as `A` or `€`.
    pub text: Option<&'a str>,
    pub modifiers: Modifiers,
    pub repeat: bool,
}

pub(crate) struct Keys {
    encoder: Encoder<'static>,
    event: RefCell<Event<'static>>,
}

fn key_of(name: &str) -> Key {
    match name {
        "a" => Key::A, "b" => Key::B, "c" => Key::C, "d" => Key::D, "e" => Key::E, "f" => Key::F, "g" => Key::G,
        "h" => Key::H, "i" => Key::I, "j" => Key::J, "k" => Key::K, "l" => Key::L, "m" => Key::M, "n" => Key::N,
        "o" => Key::O, "p" => Key::P, "q" => Key::Q, "r" => Key::R, "s" => Key::S, "t" => Key::T, "u" => Key::U,
        "v" => Key::V, "w" => Key::W, "x" => Key::X, "y" => Key::Y, "z" => Key::Z,
        "0" | ")" => Key::Digit0, "1" | "!" => Key::Digit1, "2" | "@" => Key::Digit2, "3" | "#" => Key::Digit3,
        "4" | "$" => Key::Digit4, "5" | "%" => Key::Digit5, "6" | "^" => Key::Digit6, "7" | "&" => Key::Digit7,
        "8" | "*" => Key::Digit8, "9" | "(" => Key::Digit9,
        "`" | "~" => Key::Backquote, "\\" | "|" => Key::Backslash, "[" | "{" => Key::BracketLeft, "]" | "}" => Key::BracketRight,
        "," | "<" => Key::Comma, "=" | "+" => Key::Equal, "-" | "_" => Key::Minus, "." | ">" => Key::Period,
        "'" | "\"" => Key::Quote, ";" | ":" => Key::Semicolon, "/" | "?" => Key::Slash,
        "enter" => Key::Enter, "tab" => Key::Tab, "space" => Key::Space, "escape" => Key::Escape, "backspace" => Key::Backspace,
        "delete" => Key::Delete, "insert" => Key::Insert, "home" => Key::Home, "end" => Key::End,
        "pageup" => Key::PageUp, "pagedown" => Key::PageDown,
        "up" => Key::ArrowUp, "down" => Key::ArrowDown, "left" => Key::ArrowLeft, "right" => Key::ArrowRight,
        "menu" => Key::ContextMenu,
        "f1" => Key::F1, "f2" => Key::F2, "f3" => Key::F3, "f4" => Key::F4, "f5" => Key::F5, "f6" => Key::F6,
        "f7" => Key::F7, "f8" => Key::F8, "f9" => Key::F9, "f10" => Key::F10, "f11" => Key::F11, "f12" => Key::F12,
        "f13" => Key::F13, "f14" => Key::F14, "f15" => Key::F15, "f16" => Key::F16, "f17" => Key::F17, "f18" => Key::F18,
        "f19" => Key::F19, "f20" => Key::F20, "f21" => Key::F21, "f22" => Key::F22, "f23" => Key::F23, "f24" => Key::F24,
        _ => Key::Unidentified,
    }
}

pub(crate) fn mods(modifiers: Modifiers) -> Mods {
    let mut mods = Mods::empty();
    mods.set(Mods::SHIFT, modifiers.shift);
    mods.set(Mods::ALT, modifiers.alt);
    mods.set(Mods::CTRL, modifiers.control);
    mods.set(Mods::SUPER, modifiers.system);
    mods
}

/// `CSI 27;5;13~` or `CSI 105;5u`: how the encoder writes a key that has no byte of its own.
fn is_code(bytes: &[u8]) -> bool {
    let Some(inner) = bytes.strip_prefix(b"\x1b[") else { return false };
    let (numbers, wanted) = match inner.split_last() {
        Some((b'~', rest)) => match rest.strip_prefix(b"27;") {
            Some(rest) => (rest, 2),
            None => return false,
        },
        Some((b'u', rest)) => (rest, 2),
        _ => return false,
    };
    let parts: Vec<_> = numbers.split(|byte| *byte == b';').collect();
    parts.len() == wanted && parts.iter().all(|part| !part.is_empty() && part.iter().all(u8::is_ascii_digit))
}

/// The encoder writes these codes without being asked, and a shell types their end at its
/// prompt. A program that didn't ask gets what other terminals send instead.
fn plain(press: &Press) -> Vec<u8> {
    let Press { key, text, modifiers, .. } = *press;
    if modifiers.system {
        return Vec::new();
    }
    let mut out = if modifiers.alt { vec![0x1b] } else { Vec::new() };
    match key {
        "enter" => out.push(b'\r'),
        "escape" => out.push(0x1b),
        "tab" if modifiers.shift => out.extend(b"\x1b[Z"),
        "tab" => out.push(b'\t'),
        _ if modifiers.control && key.len() == 1 && key.as_bytes()[0].is_ascii_alphabetic() => out.push(key.as_bytes()[0].to_ascii_lowercase() - b'a' + 1),
        "[" if modifiers.control => out.push(0x1b),
        _ => out.extend(text.unwrap_or_default().as_bytes()),
    }
    out
}

impl Keys {
    pub fn new() -> Result<Self, Error> {
        Ok(Self { encoder: Encoder::new()?, event: RefCell::new(Event::new()?) })
    }

    /// `asked` tells whether the program wants the codes of xterm's modifyOtherKeys.
    pub fn encode(&mut self, terminal: &Terminal<'static, 'static>, press: &Press, asked: bool) -> Result<Vec<u8>, Error> {
        let mut event = self.event.borrow_mut();
        let mods = mods(press.modifiers);
        // A character that Shift made has used it up. Ctrl and Alt never count as used up.
        let text = press.text.filter(|text| !text.chars().any(char::is_control));
        let typed = text.is_some_and(|text| text != press.key);
        event
            .set_action(if press.repeat { Action::Repeat } else { Action::Press })
            .set_key(key_of(press.key))
            .set_mods(mods)
            .set_consumed_mods(if typed { mods & Mods::SHIFT } else { Mods::empty() })
            .set_utf8(text.or((press.key == "space").then_some(" ")));
        let mut characters = press.key.chars();
        let base = match (characters.next(), characters.next()) {
            (Some(one), None) => one,
            _ if press.key == "space" => ' ',
            _ => '\0',
        };
        event.set_unshifted_codepoint(base);
        let mut out = Vec::with_capacity(16);
        self.encoder.set_options_from_terminal(terminal).encode_to_vec(&event, &mut out)?;
        let kitty = terminal.kitty_keyboard_flags().unwrap_or(KittyKeyFlags::empty());
        if !asked && kitty.is_empty() && is_code(&out) {
            return Ok(plain(press));
        }
        Ok(out)
    }
}

/// What a key that is named in a shortcut sends, such as `Ctrl+B`.
pub fn literal(shortcut: &str) -> Option<String> {
    let (modifiers, key) = match shortcut.rfind('+').filter(|at| *at > 0 && at + 1 < shortcut.len()) {
        Some(at) => (&shortcut[..at], &shortcut[at + 1..]),
        None => ("", shortcut),
    };
    let has = |name: &str| modifiers.split('+').any(|part| part == name);
    let mut characters = key.chars();
    let one = characters.next()?;
    let key = if characters.next().is_some() { key.to_lowercase() } else { one.to_ascii_lowercase().to_string() };
    let modifiers = Modifiers { control: has("Ctrl"), alt: has("Alt"), shift: has("Shift"), system: has("Meta") };
    let sent = match key.as_str() {
        " " if modifiers.control => vec![0],
        "space" if modifiers.control => vec![0],
        "\\" if modifiers.control => vec![0x1c],
        "]" if modifiers.control => vec![0x1d],
        "space" => vec![b' '],
        _ => plain(&Press { key: &key, text: Some(&key), modifiers, repeat: false }),
    };
    String::from_utf8(sent).ok()
}
