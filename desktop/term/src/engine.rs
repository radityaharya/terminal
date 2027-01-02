//! One terminal: takes what a program prints, and turns keys and the mouse into what it reads.

use std::cell::RefCell;
use std::rc::Rc;
use std::time::Duration;

use libghostty_vt::fmt::Format;
use libghostty_vt::mouse::{self, Button, EncoderSize, Position};
use libghostty_vt::render::CursorVisualStyle;
use libghostty_vt::screen::{GridRef, Screen};
use libghostty_vt::selection::gesture::{Autoscroll, AutoscrollTickEvent, DragEvent, Geometry, Gesture, PressEvent, ReleaseEvent};
use libghostty_vt::selection::{FormatOptions, Selection};
use libghostty_vt::style::RgbColor;
use libghostty_vt::terminal::{ColorScheme, CursorStyle, Mode, Options, Point, PointCoordinate, ScrollViewport, SizeReportSize};
use libghostty_vt::{Error, Terminal};

use crate::color::Readable;
use crate::frame::{Frame, Reader};
use crate::keys::{Keys, Modifiers, Press, mods};
use crate::printed::Printed;
use crate::search::{Found, Search};

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum CursorShape {
    Bar,
    Block,
    Underline,
    Hollow,
}

impl From<CursorVisualStyle> for CursorShape {
    fn from(style: CursorVisualStyle) -> Self {
        match style {
            CursorVisualStyle::Bar => Self::Bar,
            CursorVisualStyle::Underline => Self::Underline,
            CursorVisualStyle::BlockHollow => Self::Hollow,
            _ => Self::Block,
        }
    }
}

/// Each `0xRRGGBB`.
#[derive(Clone, Debug, PartialEq)]
pub struct Colors {
    pub foreground: u32,
    pub background: u32,
    pub cursor: u32,
    /// The sixteen that programs know by number. The others are the usual ones.
    pub palette: [u32; 16],
    pub dark: bool,
}

/// What the program did besides printing, since it was last asked.
#[derive(Debug, Default)]
pub struct Heard {
    /// The terminal's own answers to the program's questions.
    pub replies: Vec<u8>,
    pub bell: bool,
    pub title: Option<String>,
    /// What it put on the clipboard.
    pub copied: Vec<String>,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Scroll {
    Lines(isize),
    Pages(isize),
    /// So many rows from the oldest.
    To(usize),
    Top,
    Bottom,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum PointerButton {
    Left,
    Middle,
    Right,
    WheelUp,
    WheelDown,
    WheelLeft,
    WheelRight,
}

impl From<PointerButton> for Button {
    fn from(button: PointerButton) -> Self {
        match button {
            PointerButton::Left => Self::Left,
            PointerButton::Middle => Self::Middle,
            PointerButton::Right => Self::Right,
            PointerButton::WheelUp => Self::Four,
            PointerButton::WheelDown => Self::Five,
            PointerButton::WheelLeft => Self::Six,
            PointerButton::WheelRight => Self::Seven,
        }
    }
}

/// Where the pointer is, in device pixels from the corner of the first cell.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Pointer {
    pub x: f32,
    pub y: f32,
}

#[derive(Default)]
struct Hearing {
    heard: Heard,
    size: Option<SizeReportSize>,
    dark: bool,
}

struct Selecting {
    gesture: Gesture<'static>,
    press: PressEvent<'static>,
    drag: DragEvent<'static>,
    release: ReleaseEvent<'static>,
    tick: AutoscrollTickEvent<'static>,
}

pub struct Engine {
    pub(crate) terminal: Terminal<'static, 'static>,
    hearing: Rc<RefCell<Hearing>>,
    reader: Reader,
    readable: Readable,
    keys: Keys,
    mouse: mouse::Encoder<'static>,
    mouse_event: mouse::Event<'static>,
    selecting: Selecting,
    search: Search,
    printed: Printed,
    cell: (u32, u32),
    colors: Option<Colors>,
    /// Counts what may have changed the text.
    writes: u64,
    /// The program asked for the codes of xterm's modifyOtherKeys, which the engine doesn't tell.
    other_keys: OtherKeys,
}

/// Follows `CSI > 4 ; n m` through the output.
#[derive(Default)]
struct OtherKeys {
    on: bool,
    at: usize,
    number: u8,
}

impl OtherKeys {
    fn read(&mut self, data: &[u8]) {
        const START: &[u8] = b"\x1b[>4";
        let mut from = 0;
        while from < data.len() {
            if self.at == 0 {
                let Some(next) = data[from..].iter().position(|byte| *byte == 0x1b) else { return };
                from += next;
            }
            let byte = data[from];
            from += 1;
            if self.at < START.len() {
                self.at = if byte == START[self.at] { self.at + 1 } else { usize::from(byte == 0x1b) };
                self.number = 0;
            } else if byte.is_ascii_digit() {
                self.number = self.number.saturating_mul(10).saturating_add(byte - b'0');
            } else if byte != b';' {
                if byte == b'm' || byte == b'n' {
                    self.on = byte == b'm' && self.number > 0;
                }
                self.at = usize::from(byte == 0x1b);
            }
        }
    }
}

fn rgb(color: u32) -> RgbColor {
    RgbColor { r: (color >> 16) as u8, g: (color >> 8) as u8, b: color as u8 }
}

impl Engine {
    pub fn new(columns: u16, rows: u16, history: usize) -> Result<Self, Error> {
        let mut terminal = Terminal::new(Options { cols: columns.max(1), rows: rows.max(1), max_scrollback: history })?;
        let hearing = Rc::new(RefCell::new(Hearing { dark: true, ..Hearing::default() }));
        let to = hearing.clone();
        terminal.on_pty_write(move |_, data| to.borrow_mut().heard.replies.extend(data))?;
        let to = hearing.clone();
        terminal.on_bell(move |_| to.borrow_mut().heard.bell = true)?;
        let to = hearing.clone();
        terminal.on_title_changed(move |terminal| to.borrow_mut().heard.title = Some(terminal.title().unwrap_or_default().to_owned()))?;
        let to = hearing.clone();
        terminal.on_clipboard_write(move |_, write| {
            if let Some(content) = write.contents().find(|content| content.mime.starts_with("text/plain") && !content.data.is_empty()) {
                to.borrow_mut().heard.copied.push(content.data.to_owned());
            }
            Ok(())
        })?;
        let from = hearing.clone();
        terminal.on_size(move |_| from.borrow().size)?;
        let from = hearing.clone();
        terminal.on_color_scheme(move |_| Some(if from.borrow().dark { ColorScheme::Dark } else { ColorScheme::Light }))?;
        terminal.set_mode(Mode::GRAPHEME_CLUSTER, true)?;
        Ok(Self {
            terminal,
            hearing,
            reader: Reader::new()?,
            readable: Readable::default(),
            keys: Keys::new()?,
            mouse: mouse::Encoder::new()?,
            mouse_event: mouse::Event::new()?,
            selecting: Selecting { gesture: Gesture::new()?, press: PressEvent::new()?, drag: DragEvent::new()?, release: ReleaseEvent::new()?, tick: AutoscrollTickEvent::new()? },
            search: Search::default(),
            printed: Printed::default(),
            cell: (1, 1),
            colors: None,
            writes: 0,
            other_keys: OtherKeys::default(),
        })
    }

    /// Takes output of the program, and tells what else it did with it.
    pub fn write(&mut self, data: &[u8]) -> Heard {
        self.writes += 1;
        self.other_keys.read(data);
        let mut printed = std::mem::take(&mut self.printed);
        printed.write(data, self);
        self.printed = printed;
        std::mem::take(&mut self.hearing.borrow_mut().heard)
    }

    pub(crate) fn write_part(&mut self, data: &[u8]) {
        self.terminal.vt_write(data);
    }

    /// Something the app itself prints, such as what ends a program's leftovers.
    pub fn print(&mut self, text: &str) {
        self.writes += 1;
        self.terminal.vt_write(text.as_bytes());
    }

    /// A cell's size is in device pixels.
    pub fn resize(&mut self, columns: u16, rows: u16, cell: (u32, u32)) -> Result<Heard, Error> {
        let (columns, rows) = (columns.max(1), rows.max(1));
        self.cell = (cell.0.max(1), cell.1.max(1));
        self.hearing.borrow_mut().size = Some(SizeReportSize { rows, columns, cell_width: self.cell.0, cell_height: self.cell.1 });
        self.terminal.resize(columns, rows, self.cell.0, self.cell.1)?;
        self.writes += 1;
        Ok(std::mem::take(&mut self.hearing.borrow_mut().heard))
    }

    pub fn size(&self) -> (u16, u16) {
        (self.terminal.cols().unwrap_or(1), self.terminal.rows().unwrap_or(1))
    }

    /* Look */

    /// Returns what the program is to be told of it, if it asked for that.
    pub fn use_colors(&mut self, colors: &Colors, contrast: f64) -> Result<Heard, Error> {
        if !self.readable.keeps(contrast) {
            self.readable = Readable::new(contrast);
            self.reader.renew();
        }
        if self.colors.as_ref() != Some(colors) {
            let switched = self.colors.as_ref().is_some_and(|before| before.dark != colors.dark);
            let mut palette = self.terminal.default_color_palette()?;
            for (index, color) in colors.palette.iter().enumerate() {
                palette.0[index] = rgb(*color);
            }
            self.terminal
                .set_default_fg_color(Some(rgb(colors.foreground)))?
                .set_default_bg_color(Some(rgb(colors.background)))?
                .set_default_cursor_color(Some(rgb(colors.cursor)))?
                .set_default_color_palette(Some(palette))?;
            self.hearing.borrow_mut().dark = colors.dark;
            self.colors = Some(colors.clone());
            self.reader.renew();
            if switched && self.terminal.mode(Mode::COLOR_SCHEME_REPORT)? {
                let mut report = [0; 32];
                let length = if colors.dark { ColorScheme::Dark } else { ColorScheme::Light }.encode_report(&mut report)?;
                return Ok(Heard { replies: report[..length].to_vec(), ..Heard::default() });
            }
        }
        Ok(Heard::default())
    }

    pub fn use_cursor(&mut self, shape: CursorShape, blinking: bool) -> Result<(), Error> {
        let style = match shape {
            CursorShape::Bar => CursorStyle::Bar,
            CursorShape::Block => CursorStyle::Block,
            CursorShape::Underline => CursorStyle::Underline,
            CursorShape::Hollow => CursorStyle::BlockHollow,
        };
        self.terminal.set_default_cursor_style(Some(style))?.set_default_cursor_blink(Some(blinking))?;
        Ok(())
    }

    /// What is on the screen now.
    pub fn frame(&mut self) -> Result<&Frame, Error> {
        self.reader.read(&self.terminal, &mut self.readable)
    }

    /// The program is in the middle of drawing, and asked for that not to be seen.
    pub fn is_held(&self) -> bool {
        self.mode(Mode::SYNC_OUTPUT)
    }

    pub fn end_hold(&mut self) {
        let _ = self.terminal.set_mode(Mode::SYNC_OUTPUT, false);
    }

    fn mode(&self, mode: Mode) -> bool {
        self.terminal.mode(mode).unwrap_or(false)
    }

    /* Keys */

    pub fn encode(&mut self, press: &Press) -> Vec<u8> {
        self.keys.encode(&self.terminal, press, self.other_keys.on).unwrap_or_default()
    }

    /// Whether the program asked to be told keys apart that terminals usually don't.
    pub fn tells_keys_apart(&self) -> bool {
        self.other_keys.on || self.terminal.kitty_keyboard_flags().is_ok_and(|flags| !flags.is_empty())
    }

    /// Programs such as vim ask for arrows that start differently.
    pub fn application_arrows(&self) -> bool {
        self.mode(Mode::DECCKM)
    }

    /// Text as a paste of it arrives, which no program may take for typed commands if it knows how.
    pub fn paste(&self, text: &str) -> Vec<u8> {
        let mut data = text.as_bytes().to_vec();
        let mut out = vec![0; data.len() + 16];
        let length = libghostty_vt::paste::encode(&mut data, self.mode(Mode::BRACKETED_PASTE), &mut out).unwrap_or(0);
        out.truncate(length);
        out
    }

    /// What a program that asked for it is told when the terminal gets or loses the keyboard.
    pub fn focus(&self, focused: bool) -> &'static [u8] {
        match (self.mode(Mode::FOCUS_EVENT), focused) {
            (false, _) => b"",
            (true, true) => b"\x1b[I",
            (true, false) => b"\x1b[O",
        }
    }

    /* Mouse */

    pub fn takes_mouse(&self) -> bool {
        self.terminal.is_mouse_tracking().unwrap_or(false)
    }

    pub fn is_alternate(&self) -> bool {
        self.terminal.active_screen().is_ok_and(|screen| screen == Screen::Alternate)
    }

    /// `None` for the button is a move. What comes back goes to the program.
    fn report(&mut self, action: mouse::Action, button: Option<PointerButton>, held: bool, at: Pointer, modifiers: Modifiers) -> Vec<u8> {
        let (columns, rows) = self.size();
        let (width, height) = self.cell;
        let size = EncoderSize { screen_width: u32::from(columns) * width, screen_height: u32::from(rows) * height, cell_width: width, cell_height: height, padding_top: 0, padding_bottom: 0, padding_right: 0, padding_left: 0 };
        self.mouse.set_options_from_terminal(&self.terminal).set_size(size).set_any_button_pressed(held).set_track_last_cell(true);
        self.mouse_event.set_action(action).set_button(button.map(Into::into)).set_mods(mods(modifiers)).set_position(Position { x: at.x, y: at.y });
        let mut out = Vec::new();
        let _ = self.mouse.encode_to_vec(&self.mouse_event, &mut out);
        out
    }

    pub fn press(&mut self, button: PointerButton, at: Pointer, modifiers: Modifiers) -> Vec<u8> {
        self.report(mouse::Action::Press, Some(button), true, at, modifiers)
    }

    pub fn release(&mut self, button: PointerButton, at: Pointer, modifiers: Modifiers) -> Vec<u8> {
        self.report(mouse::Action::Release, Some(button), false, at, modifiers)
    }

    pub fn motion(&mut self, held: Option<PointerButton>, at: Pointer, modifiers: Modifiers) -> Vec<u8> {
        self.report(mouse::Action::Motion, held, held.is_some(), at, modifiers)
    }

    /* Scrolling */

    pub fn scroll(&mut self, to: Scroll) {
        let rows = isize::from(self.size().1 as i16);
        self.terminal.scroll_viewport(match to {
            Scroll::Lines(lines) => ScrollViewport::Delta(lines),
            Scroll::Pages(pages) => ScrollViewport::Delta(pages * (rows - 1).max(1)),
            Scroll::To(row) => ScrollViewport::Row(row),
            Scroll::Top => ScrollViewport::Top,
            Scroll::Bottom => ScrollViewport::Bottom,
        });
    }

    /// The first row in sight, those in sight, and all there are.
    pub fn position(&self) -> (usize, usize, usize) {
        self.terminal.scrollbar().map_or((0, 1, 1), |bar| (bar.offset as usize, bar.len as usize, bar.total as usize))
    }

    /* Text */

    pub(crate) fn row(&self, y: usize) -> Result<GridRef<'_>, Error> {
        self.terminal.grid_ref(Point::Screen(PointCoordinate { x: 0, y: y as u32 }))
    }

    /// These rows, each wrapped one joined to what it goes on from.
    pub fn text(&self, from: usize, to: usize) -> String {
        self.text_of(from, to, true)
    }

    fn text_of(&self, from: usize, to: usize, trim: bool) -> String {
        let rows = self.terminal.total_rows().unwrap_or(0);
        let to = to.min(rows);
        if from >= to {
            return String::new();
        }
        let last = self.size().0 - 1;
        let read = || {
            let start = self.row(from)?;
            let end = self.terminal.grid_ref(Point::Screen(PointCoordinate { x: last, y: to as u32 - 1 }))?;
            let selection = Selection::new(start, end, false);
            let options = FormatOptions::new().with_emit_format(Format::Plain).with_unwrap(true).with_trim(trim).with_selection(&selection);
            self.terminal.format_selection_alloc(None, options)
        };
        read().ok().flatten().map(|bytes| String::from_utf8_lossy(&bytes).into_owned()).unwrap_or_default()
    }

    pub fn screen_text(&self) -> String {
        let (top, rows, _) = self.position();
        self.text(top, top + rows).trim_end().to_owned()
    }

    pub fn last_lines(&self, lines: usize) -> String {
        let total = self.terminal.total_rows().unwrap_or(0);
        self.text(total.saturating_sub(lines), total).trim_end().to_owned()
    }

    pub fn cursor_column(&self) -> u16 {
        self.terminal.cursor_x().unwrap_or(0)
    }

    /// The lines from well above the cursor down to it. With `last` the cursor's own line too.
    pub(crate) fn lines_above(&self, last: bool) -> Vec<String> {
        let above = self.terminal.total_rows().unwrap_or(0).saturating_sub(self.size().1.into());
        let end = above + usize::from(self.terminal.cursor_y().unwrap_or(0)) + usize::from(last);
        // Empty lines at the end count too.
        let start = end.saturating_sub(200);
        if end == start {
            return Vec::new();
        }
        let wrapped = (start..end).filter(|row| *row > start && self.row(*row).and_then(|row| row.row()).and_then(|row| row.is_wrap_continuation()).unwrap_or(false)).count();
        let text = self.text_of(start, end, true);
        let mut lines: Vec<String> = text.split('\n').map(|line| line.trim_end().to_owned()).collect();
        lines.resize(end - start - wrapped, String::new());
        lines
    }

    /// From now on follows the next command, to tell what it prints.
    pub fn watch(&mut self) {
        self.printed.start();
    }

    /// What the command that is followed printed by itself. None where that can't be told.
    pub fn printed(&self) -> Option<String> {
        self.printed.read(self)
    }

    /// What was printed before goes, and the cursor's line stays as the first.
    pub fn clear(&mut self) {
        if self.is_alternate() {
            return;
        }
        let (rows, column, row) = (self.size().1, self.cursor_column() + 1, self.terminal.cursor_y().unwrap_or(0));
        let mut text = String::from("\x1b\\\x1b[3J\x1b[H");
        if row > 0 {
            text += &format!("\x1b[{row}M");
        }
        if rows > 1 {
            text += "\x1b[2;1H\x1b[J";
        }
        text += &format!("\x1b[1;{column}H");
        self.terminal.scroll_viewport(ScrollViewport::Bottom);
        self.print(&text);
    }

    /* Selecting */

    fn at(&self, pointer: Pointer) -> PointCoordinate {
        let (columns, rows) = self.size();
        let cell = |place: f32, size: u32, count: u16| ((place / size as f32).floor().max(0.0) as u32).min(u32::from(count) - 1);
        PointCoordinate { x: cell(pointer.x, self.cell.0, columns) as u16, y: cell(pointer.y, self.cell.1, rows) }
    }

    fn geometry(&self) -> Geometry {
        let (columns, rows) = self.size();
        Geometry { columns: columns.into(), cell_width: self.cell.0, padding_left: 0, screen_height: u32::from(rows) * self.cell.1 }
    }

    /// `time` only has to go on; two presses within `double` belong together.
    pub fn start_selecting(&mut self, at: Pointer, time: Duration, double: Duration) {
        let point = Point::Viewport(self.at(at));
        let Selecting { gesture, press, .. } = &mut self.selecting;
        let mut run = || {
            let cell = self.terminal.grid_ref(point)?;
            press.set_position(at.x.into(), at.y.into())?.set_time(time)?.set_repeat_interval(double)?.set_repeat_distance(self.cell.0.into())?;
            let selected = press.apply(gesture, &self.terminal, cell)?;
            self.terminal.set_selection(selected.as_ref())?;
            Ok::<_, Error>(())
        };
        let _ = run();
    }

    /// Where the view has to scroll while the pointer stays outside: -1 up, 1 down, 0 nowhere.
    pub fn select_to(&mut self, at: Pointer, block: bool) -> isize {
        let (point, geometry) = (Point::Viewport(self.at(at)), self.geometry());
        let Selecting { gesture, drag, .. } = &mut self.selecting;
        let mut run = || {
            let cell = self.terminal.grid_ref(point)?;
            drag.set_position(at.x.into(), at.y.into())?.set_rectangle(block)?;
            let selected = drag.apply(gesture, &self.terminal, cell, geometry)?;
            self.terminal.set_selection(selected.as_ref())?;
            gesture.autoscroll(&self.terminal)
        };
        direction(run())
    }

    /// One row further while the pointer stays outside.
    pub fn select_on(&mut self, at: Pointer, block: bool) -> isize {
        let way = self.selecting.gesture.autoscroll(&self.terminal).unwrap_or(Autoscroll::None);
        let by = direction(Ok(way));
        if by == 0 {
            return 0;
        }
        self.terminal.scroll_viewport(ScrollViewport::Delta(by));
        let (point, geometry) = (self.at(at), self.geometry());
        let Selecting { gesture, tick, .. } = &mut self.selecting;
        let mut run = || {
            tick.set_position(at.x.into(), at.y.into())?.set_rectangle(block)?;
            let selected = tick.apply(gesture, &self.terminal, point, geometry)?;
            self.terminal.set_selection(selected.as_ref())?;
            gesture.autoscroll(&self.terminal)
        };
        direction(run())
    }

    /// Returns whether it was dragged, and how many clicks it was.
    pub fn end_selecting(&mut self, at: Pointer) -> (bool, u8) {
        let point = Point::Viewport(self.at(at));
        let Selecting { gesture, release, .. } = &mut self.selecting;
        let dragged = gesture.dragged(&self.terminal).unwrap_or(false);
        let clicks = gesture.click_count(&self.terminal).unwrap_or(1);
        let _ = release.apply(gesture, &self.terminal, self.terminal.grid_ref(point).ok());
        (dragged, clicks)
    }

    pub fn selection(&self) -> String {
        let options = FormatOptions::new().with_emit_format(Format::Plain).with_unwrap(true).with_trim(true);
        let read = self.terminal.format_selection_alloc(None, options);
        read.ok().flatten().map(|bytes| String::from_utf8_lossy(&bytes).into_owned()).unwrap_or_default()
    }

    pub fn clear_selection(&mut self) {
        self.selecting.gesture.reset(&self.terminal);
        let _ = self.terminal.set_selection(None);
    }

    pub fn select_all(&mut self) {
        if let Ok(all) = self.terminal.select_all() {
            let _ = self.terminal.set_selection(all.as_ref());
        }
    }

    /* Finding */

    /// Goes to the next match, further down, or to the previous one, and scrolls there.
    pub fn find(&mut self, query: &str, next: bool) -> Found {
        let mut search = std::mem::take(&mut self.search);
        let found = search.find(self, query, next);
        if let Some(row) = search.current_row() {
            let (top, rows, _) = self.position();
            if row < top || row >= top + rows {
                self.terminal.scroll_viewport(ScrollViewport::Row(row.saturating_sub(rows / 2)));
            }
        }
        self.search = search;
        found
    }

    /// The matches by now, without moving.
    pub fn count_found(&mut self) -> Found {
        let mut search = std::mem::take(&mut self.search);
        let found = search.count(self);
        self.search = search;
        found
    }

    pub fn end_find(&mut self) {
        self.search = Search::default();
    }

    /// The matches in sight: row and columns on the screen, and whether it is the one in use.
    pub fn matches(&self) -> Vec<(u16, u16, u16, bool)> {
        let (top, rows, _) = self.position();
        self.search.in_sight(top, rows)
    }

    pub(crate) fn writes(&self) -> u64 {
        self.writes
    }

    /// Makes old output smaller in memory, a little at a time. True while there is more to do.
    pub fn compress(&mut self) -> bool {
        use libghostty_vt::terminal::{CompressionMode, CompressionResult};
        self.terminal.compress(CompressionMode::Incremental).is_ok_and(|result| result == CompressionResult::Pending)
    }
}

fn direction(way: Result<Autoscroll, Error>) -> isize {
    match way {
        Ok(Autoscroll::Up) => -1,
        Ok(Autoscroll::Down) => 1,
        _ => 0,
    }
}
