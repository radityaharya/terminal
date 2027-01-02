use std::time::Duration;

use super::*;

fn engine(columns: u16, rows: u16) -> Engine {
    let mut engine = Engine::new(columns, rows, 10_000).unwrap();
    engine.resize(columns, rows, (10, 20)).unwrap();
    engine
}

fn press(key: &'static str, text: Option<&'static str>, modifiers: Modifiers) -> Press<'static> {
    Press { key, text, modifiers, repeat: false }
}

#[test]
fn draws_runs_of_one_look() {
    let mut engine = engine(20, 3);
    engine.write(b"plain \x1b[1;31mbold red\x1b[0m\r\n\x1b[44m  \x1b[0m \xe6\xbc\xa2");
    let frame = engine.frame().unwrap();
    let first = &frame.lines[0];
    assert_eq!(first.pieces.iter().map(|piece| (piece.column, piece.text.as_str(), piece.look.bold)).collect::<Vec<_>>(), [(0, "plain", false), (6, "bold red", true)]);
    let second = &frame.lines[1];
    assert_eq!((second.fills[0].column, second.fills[0].cells), (0, 2));
    assert_eq!((second.pieces[0].column, second.pieces[0].cells, second.pieces[0].cluster), (3, 2, true));
    assert_eq!(frame.cursor.unwrap().column, 5);
}

#[test]
fn answers_and_reports_what_a_program_does() {
    let mut engine = engine(20, 3);
    let heard = engine.write(b"\x1b]2;name\x07\x07\x1b[6n\x1b]52;c;aGk=\x07");
    assert_eq!(heard.title.as_deref(), Some("name"));
    assert!(heard.bell);
    assert_eq!(heard.replies, b"\x1b[1;1R");
    assert_eq!(heard.copied, ["hi"]);
    assert!(!engine.write(b"x").bell);
}

#[test]
fn keys_are_what_terminals_send() {
    let mut engine = engine(20, 3);
    let none = Modifiers::default();
    let control = Modifiers { control: true, ..none };
    let shift = Modifiers { shift: true, ..none };
    let alt = Modifiers { alt: true, ..none };
    for (key, text, modifiers, wanted) in [
        ("a", Some("a"), none, &b"a"[..]),
        ("a", Some("A"), shift, b"A"),
        ("1", Some("!"), shift, b"!"),
        ("c", Some("c"), control, b"\x03"),
        ("b", Some("b"), alt, b"\x1bb"),
        ("enter", None, none, b"\r"),
        ("enter", None, shift, b"\r"),
        ("backspace", None, none, b"\x7f"),
        ("space", Some(" "), none, b" "),
        ("space", Some(" "), control, b"\0"),
        ("up", None, none, b"\x1b[A"),
        ("up", None, control, b"\x1b[1;5A"),
        ("tab", None, shift, b"\x1b[Z"),
        ("f5", None, none, b"\x1b[15~"),
        ("é", Some("é"), none, "é".as_bytes()),
        ("i", Some("i"), Modifiers { shift: true, ..control }, b"\x09"),
    ] {
        assert_eq!(engine.encode(&press(key, text, modifiers)), wanted, "{key} {modifiers:?}");
    }
    engine.write(b"\x1b[?1h");
    assert_eq!(engine.encode(&press("up", None, none)), b"\x1bOA");
    engine.write(b"\x1b[>4;2m");
    assert_eq!(engine.encode(&press("enter", None, shift)), b"\x1b[27;2;13~");
    engine.write(b"\x1b[>4;0m");
    assert_eq!(engine.encode(&press("enter", None, shift)), b"\r");
}

#[test]
fn a_shortcut_pressed_twice_reaches_the_program() {
    assert_eq!(literal("Ctrl+B").as_deref(), Some("\x02"));
    assert_eq!(literal("Ctrl+Space").as_deref(), Some("\0"));
    assert_eq!(literal("Ctrl+[").as_deref(), Some("\x1b"));
}

#[test]
fn finds_across_wrapped_rows_and_goes_round() {
    let mut engine = engine(10, 3);
    engine.write(b"one two\r\n12345678Two\r\nTWO end\r\nlast");
    assert_eq!(engine.find("two", true), Found { index: Some(0), count: 3 });
    assert_eq!(engine.find("two", true), Found { index: Some(1), count: 3 });
    assert_eq!(engine.matches().iter().filter(|(.., current)| *current).count(), 2);
    assert_eq!(engine.find("two", true).index, Some(2));
    assert_eq!(engine.find("two", true).index, Some(0));
    assert_eq!(engine.find("two", false).index, Some(2));
    assert_eq!(engine.find("nothing", true), Found::default());
    engine.end_find();
    assert!(engine.matches().is_empty());
}

#[test]
fn selects_with_the_mouse() {
    let mut engine = engine(20, 3);
    engine.write(b"some words here");
    let at = |column: f32| Pointer { x: column * 10.0, y: 5.0 };
    let double = Duration::from_millis(400);
    engine.start_selecting(at(0.1), Duration::from_secs(1), double);
    engine.select_to(at(3.9), false);
    assert_eq!(engine.end_selecting(at(3.9)).0, true);
    assert_eq!(engine.selection(), "some");
    engine.start_selecting(at(6.5), Duration::from_secs(5), double);
    engine.end_selecting(at(6.5));
    assert_eq!(engine.selection(), "");
    engine.start_selecting(at(6.5), Duration::from_millis(5100), double);
    assert_eq!(engine.end_selecting(at(6.5)).1, 2);
    assert_eq!(engine.selection(), "words");
    engine.select_all();
    assert_eq!(engine.selection(), "some words here");
}

#[test]
fn reports_the_mouse_to_a_program_that_wants_it() {
    let mut engine = engine(20, 3);
    let none = Modifiers::default();
    assert!(!engine.takes_mouse());
    engine.write(b"\x1b[?1000h\x1b[?1006h");
    assert!(engine.takes_mouse());
    assert_eq!(engine.press(PointerButton::Left, Pointer { x: 15.0, y: 25.0 }, none), b"\x1b[<0;2;2M");
    assert_eq!(engine.release(PointerButton::Left, Pointer { x: 15.0, y: 25.0 }, none), b"\x1b[<0;2;2m");
    assert_eq!(engine.press(PointerButton::WheelUp, Pointer { x: 15.0, y: 25.0 }, none), b"\x1b[<64;2;2M");
}

#[test]
fn clearing_keeps_the_line_of_the_cursor() {
    let mut engine = engine(20, 4);
    for line in 0..30 {
        engine.write(format!("line {line}\r\n").as_bytes());
    }
    engine.write(b"$ typed");
    engine.clear();
    assert_eq!(engine.last_lines(100), "$ typed");
    assert_eq!((engine.cursor_column(), engine.position()), (7, (0, 4, 4)));
}

#[test]
fn tells_what_a_command_printed() {
    let mut engine = engine(20, 5);
    engine.watch();
    engine.write(b"$ ls\r\n\x1b]133;C\x07one\r\ntwo\r\n\x1b]133;D;0\x07$ ");
    assert_eq!(engine.printed().as_deref(), Some("one\ntwo"));
    engine.watch();
    engine.write(b"\x1b]133;C\x07\x1b[2Jdrawn\x1b]133;D;0\x07");
    assert_eq!(engine.printed(), None);
}

#[test]
fn finds_addresses_and_names_under_the_pointer() {
    let mut engine = engine(20, 4);
    engine.write(b"at https://example.com/long/path ok\r\nsrc/main.rs:12 x\r\n\x1b]8;;https://a.test\x07here\x1b]8;;\x07");
    let link = engine.address_at(1, 2, false).unwrap();
    assert_eq!(link.target, "https://example.com/long/path");
    assert_eq!((link.start, link.end), ((0, 3), (1, 11)));
    assert!(engine.address_at(0, 0, false).is_none());
    assert!(engine.names_at(2, 4).iter().any(|(found, _)| found.path == "src/main.rs" && found.line == 12));
    assert_eq!(engine.address_at(3, 1, false).unwrap().target, "https://a.test");
}
