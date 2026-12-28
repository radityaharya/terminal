import type { GhosttyTerminal } from './ghostty';
import { Key, type KeyEvent, Mods } from './types';

/** `CSI 27;5;13~` or `CSI 105;5u`: how the encoder writes a key that has no byte of its own. */
const CODE = /^\x1b\[(27;\d+;\d+~|\d+;\d+u)$/;

/**
 * The encoder writes these codes without being asked, and a shell types their end at its
 * prompt. A program that didn't ask gets what other terminals send instead.
 */
export function plainKey(data: string, event: KeyEvent, terminal: GhosttyTerminal): string {
  if (!CODE.test(data) || terminal.getKittyKeyboardFlags() || terminal.getModifyOtherKeys())
    return data;
  const { key, mods } = event;
  if (mods & Mods.SUPER) return '';
  const alt = mods & Mods.ALT ? '\x1b' : '';
  if (key === Key.ENTER) return alt + '\r';
  if (key === Key.ESCAPE) return alt + '\x1b';
  if (key === Key.TAB) return alt + (mods & Mods.SHIFT ? '\x1b[Z' : '\t');
  if (!(mods & Mods.CTRL)) return alt + (event.utf8 ?? '');
  // Layouts without Latin letters go by the key's position.
  let letter = String.fromCodePoint(event.unshiftedCodepoint ?? 0);
  if (!/^[\x20-\x7e]$/.test(letter) && key >= Key.A && key <= Key.Z)
    letter = String.fromCharCode(97 + key - Key.A);
  if (/^[a-z]$/.test(letter)) return alt + String.fromCharCode(letter.charCodeAt(0) - 96);
  if (letter === '[') return alt + '\x1b';
  return alt + (event.utf8 ?? '');
}
