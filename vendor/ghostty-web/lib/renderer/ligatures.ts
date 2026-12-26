/**
 * Terminal addition. Finds the parts of a row where a coding font may join
 * characters. Programming ligatures are runs of ASCII symbols, so only those are
 * shaped together; letters keep the exact cell-by-cell drawing.
 */

import type { GhosttyCell } from '../types';

export interface LigatureRun {
  /** First and last column. */
  start: number;
  end: number;
  text: string;
}

function isSymbol(codepoint: number): boolean {
  return (
    (codepoint >= 0x21 && codepoint <= 0x2f) ||
    (codepoint >= 0x3a && codepoint <= 0x40) ||
    (codepoint >= 0x5b && codepoint <= 0x60) ||
    (codepoint >= 0x7b && codepoint <= 0x7e)
  );
}

/**
 * Runs of two or more symbols drawn alike, keyed by every column they cover.
 * `look` names a cell's font and color, or is null when it must stand alone.
 */
export function ligatureRuns(
  line: readonly GhosttyCell[],
  look: (cell: GhosttyCell, x: number) => string | null
): Map<number, LigatureRun> | undefined {
  let runs: Map<number, LigatureRun> | undefined;
  for (let x = 0; x < line.length; x++) {
    if (!isSymbol(line[x].codepoint) || !isSymbol(line[x + 1]?.codepoint ?? 0)) continue;
    const start = x;
    const first = look(line[x], x);
    if (first === null) continue;
    let text = '';
    while (
      x < line.length &&
      isSymbol(line[x].codepoint) &&
      line[x].grapheme_len === 0 &&
      look(line[x], x) === first
    ) {
      text += String.fromCharCode(line[x].codepoint);
      x++;
    }
    x = Math.max(start, x - 1);
    if (text.length < 2) continue;
    const run = { start, end: x, text };
    runs ??= new Map();
    for (let column = start; column <= x; column++) runs.set(column, run);
  }
  return runs;
}
