//! What is on the screen, in the largest parts that are drawn alike.

use std::sync::Arc;

use libghostty_vt::render::{CellIterator, Dirty, RenderState, RowIteration, RowIterator};
use libghostty_vt::screen::CellWide;
use libghostty_vt::style::{RgbColor, Style, StyleColor};
use libghostty_vt::{Error, Terminal};

use crate::color::Readable;

pub use libghostty_vt::style::Underline;

/// Colours are `0xRRGGBB`.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Look {
    pub color: u32,
    pub bold: bool,
    pub italic: bool,
    pub faint: bool,
    pub underline: Underline,
    pub underline_color: u32,
    pub strikethrough: bool,
    pub overline: bool,
}

impl Look {
    fn has_lines(&self) -> bool {
        self.underline != Underline::None || self.strikethrough || self.overline
    }
}

/// Text in one look. Every character of it has one cell, unless it is a single cluster.
#[derive(Clone, Debug, PartialEq)]
pub struct Piece {
    pub column: u16,
    pub cells: u16,
    pub text: String,
    pub look: Look,
    /// One character, perhaps of several code points or two cells wide.
    pub cluster: bool,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Fill {
    pub column: u16,
    pub cells: u16,
    pub color: u32,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Line {
    pub pieces: Vec<Piece>,
    pub fills: Vec<Fill>,
    /// The first and the last selected column.
    pub selection: Option<(u16, u16)>,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Cursor {
    pub column: u16,
    pub row: u16,
    pub wide: bool,
    pub shape: super::CursorShape,
    pub blinking: bool,
    /// False where the program hid it.
    pub visible: bool,
}

#[derive(Clone, Debug, Default)]
pub struct Frame {
    pub lines: Vec<Arc<Line>>,
    pub columns: u16,
    /// The viewport's own colours, which a program may have changed.
    pub background: u32,
    pub foreground: u32,
    pub cursor_color: Option<u32>,
    pub cursor: Option<Cursor>,
}

pub(crate) fn number(color: RgbColor) -> u32 {
    u32::from(color.r) << 16 | u32::from(color.g) << 8 | u32::from(color.b)
}

/// Kept from one frame to the next, so that only rows that changed are read again.
pub(crate) struct Reader {
    state: RenderState<'static>,
    rows: RowIterator<'static>,
    cells: CellIterator<'static>,
    frame: Frame,
    stale: bool,
}

/// Characters a monospace font surely has at one cell each, so that they can be shaped together.
fn is_plain(character: char) -> bool {
    character < '\u{250}'
}

impl Reader {
    pub fn new() -> Result<Self, Error> {
        Ok(Self { state: RenderState::new()?, rows: RowIterator::new()?, cells: CellIterator::new()?, frame: Frame::default(), stale: true })
    }

    /// All rows are read again next time, as their look changed.
    pub fn renew(&mut self) {
        self.stale = true;
    }

    pub fn read(&mut self, terminal: &Terminal<'static, 'static>, readable: &mut Readable) -> Result<&Frame, Error> {
        let snapshot = self.state.update(terminal)?;
        let dirty = snapshot.dirty()?;
        let (columns, height) = (snapshot.cols()?, snapshot.rows()?);
        let colors = snapshot.colors()?;
        let (background, foreground) = (number(colors.background), number(colors.foreground));
        let all = std::mem::take(&mut self.stale)
            || dirty == Dirty::Full
            || self.frame.columns != columns
            || self.frame.lines.len() != usize::from(height)
            || (self.frame.background, self.frame.foreground) != (background, foreground);
        self.frame.cursor_color = colors.cursor.map(number);
        self.frame.cursor = match snapshot.cursor_viewport()? {
            None => None,
            Some(at) => Some(Cursor {
                column: if at.at_wide_tail { at.x.saturating_sub(1) } else { at.x },
                row: at.y,
                wide: at.at_wide_tail,
                shape: snapshot.cursor_visual_style()?.into(),
                blinking: snapshot.cursor_blinking()?,
                visible: snapshot.cursor_visible()?,
            }),
        };
        if all || dirty != Dirty::Clean {
            (self.frame.columns, self.frame.background, self.frame.foreground) = (columns, background, foreground);
            self.frame.lines.resize_with(height.into(), Arc::default);
            let palette = colors.palette.map(number);
            let mut rows = self.rows.update(&snapshot)?;
            let mut at = 0;
            while rows.next().is_some() {
                if all || rows.dirty()? {
                    let line = read_line(&rows, &mut self.cells, &palette, (foreground, background), readable)?;
                    if *self.frame.lines[at] != line {
                        self.frame.lines[at] = Arc::new(line);
                    }
                    rows.set_dirty(false)?;
                }
                at += 1;
            }
            snapshot.set_dirty(Dirty::Clean)?;
        }
        if let Some(cursor) = &mut self.frame.cursor {
            let line = &self.frame.lines[usize::from(cursor.row)];
            cursor.wide |= line.pieces.iter().any(|piece| piece.cluster && piece.cells == 2 && piece.column == cursor.column);
        }
        Ok(&self.frame)
    }
}

fn read_line(row: &RowIteration<'static, '_>, cells: &mut CellIterator<'static>, palette: &[u32; 256], (foreground, background): (u32, u32), readable: &mut Readable) -> Result<Line, Error> {
    let mut line = Line { selection: row.selection()?.map(|selected| (selected.start_x, selected.end_x)), ..Line::default() };
    let resolve = |color: StyleColor| match color {
        StyleColor::None => None,
        StyleColor::Palette(index) => Some(palette[usize::from(index.0)]),
        StyleColor::Rgb(color) => Some(number(color)),
    };
    let plain = Look { color: readable.on(foreground, background), bold: false, italic: false, faint: false, underline: Underline::None, underline_color: foreground, strikethrough: false, overline: false };
    let mut cells = cells.update(row)?;
    let mut column = 0;
    let mut text = String::new();
    while cells.next().is_some() {
        let at = column;
        column += 1;
        let cell = cells.raw_cell()?;
        let style: Option<Style> = if cells.has_styling()? { Some(cells.style()?) } else { None };
        let mut ground = cells.bg_color()?.map(number);
        let mut look = plain;
        if let Some(style) = style {
            let mut own = resolve(style.fg_color).unwrap_or(foreground);
            if style.inverse {
                (own, ground) = (ground.unwrap_or(background), Some(own));
            }
            let under = ground.unwrap_or(background);
            let color = readable.on(own, under);
            look = Look {
                color,
                bold: style.bold,
                italic: style.italic,
                faint: style.faint,
                underline: style.underline,
                underline_color: resolve(style.underline_color).unwrap_or(color),
                strikethrough: style.strikethrough,
                overline: style.overline,
            };
        } else if let Some(ground) = ground {
            look.color = readable.on(foreground, ground);
            look.underline_color = look.color;
        }
        if let Some(color) = ground.filter(|color| *color != background) {
            match line.fills.last_mut() {
                Some(last) if last.color == color && last.column + last.cells == at => last.cells += 1,
                _ => line.fills.push(Fill { column: at, cells: 1, color }),
            }
        }
        let wide = match cell.wide()? {
            CellWide::Wide => true,
            CellWide::SpacerTail | CellWide::SpacerHead => continue,
            _ => false,
        };
        text.clear();
        if cell.has_text()? && !style.is_some_and(|style| style.invisible) {
            cells.graphemes_utf8(&mut text)?;
        }
        if text.is_empty() {
            text.push(' ');
        }
        let mut characters = text.chars();
        let first = characters.next().unwrap_or(' ');
        let cluster = wide || characters.next().is_some() || !is_plain(first);
        let blank = first == ' ' && !cluster;
        if blank && !look.has_lines() {
            // A space looks the same in any colour, and joins the words beside it.
            if let Some(last) = line.pieces.last_mut()
                && !last.cluster
                && !last.look.has_lines()
                && last.column + last.cells == at
            {
                last.text.push(' ');
                last.cells += 1;
            }
            continue;
        }
        match line.pieces.last_mut() {
            Some(last) if !cluster && !last.cluster && last.look == look && last.column + last.cells == at => {
                last.text.push(first);
                last.cells += 1;
            }
            _ => line.pieces.push(Piece { column: at, cells: if wide { 2 } else { 1 }, text: text.clone(), look, cluster }),
        }
    }
    for piece in &mut line.pieces {
        if !piece.cluster && !piece.look.has_lines() {
            let length = piece.text.trim_end_matches(' ').len();
            piece.cells -= (piece.text.len() - length) as u16;
            piece.text.truncate(length);
        }
    }
    Ok(line)
}
