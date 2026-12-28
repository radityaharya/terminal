/**
 * URL Regex Link Provider
 *
 * Detects plain text URLs using regex pattern matching.
 * Supports common protocols but excludes file paths.
 *
 * This provider runs after OSC8LinkProvider, so explicit hyperlinks
 * take precedence over regex-detected URLs.
 */

import type { ILinkProvider } from '../types';
import { type LineSource, logicalLines } from './line-map';
import {
  type BuiltInLink,
  type BuiltInLinkOptions,
  activateBuiltInLink,
  builtInLink,
} from './link-activation';

/** Detects plain text URLs across soft wraps, but not across shell prompt boundaries. */
export class UrlRegexProvider implements ILinkProvider {
  /**
   * A bracketed IPv6 host may only directly follow the scheme. Word characters
   * are Unicode-aware, like `\w` in Ghostty's native matcher (src/config/url.zig).
   * This supports internationalized URLs but also includes adjacent prose when
   * there is no separator. Use OSC 8 to specify an exact destination.
   */
  private static readonly URL_REGEX =
    /(?:(?:https?|ftp|ssh|git|gemini|gopher):\/\/(?:\[[0-9a-f]*:[:.0-9a-f]+\])?|(?:mailto|tel|magnet|news):)[\p{Alphabetic}\p{M}\p{Nd}\p{Pc}\-.~:/?#@!$&*+,;=%]*/giu;

  /** The same, or an address of the machine itself with its port, such as localhost:3000. */
  private static readonly WITH_LOCAL = new RegExp(
    `${UrlRegexProvider.URL_REGEX.source}|(?<![\\p{Alphabetic}\\p{Nd}_\\-.:/@[\\]])(?<local>(?:(?:[a-z\\d-]+\\.)*localhost|127\\.0\\.0\\.1|0\\.0\\.0\\.0|\\[::1?\\]):(?<port>[1-9]\\d{0,4})(?![\\p{Alphabetic}\\d_]|[:.]\\d)(?:[/?#][\\p{Alphabetic}\\p{M}\\p{Nd}\\p{Pc}\\-.~:/?#@!$&*+,;=%]*)?)`,
    'giu'
  );

  /** A closing `]` can only end an IPv6 host, so keep it. */
  private static readonly TRAILING_PUNCTUATION = /[.,;!?)]+$/;

  /** Text a URL may continue through: every URL_REGEX continuation character. */
  private static readonly URL_RUN = /^[\p{Alphabetic}\p{M}\p{Nd}\p{Pc}\-.~:/?#@!$&*+,;=%[\]]*$/u;

  constructor(private terminal: ITerminalForUrlProvider) {}

  /** Provide all regex-detected URLs that touch the given row. */
  provideLinks(y: number, callback: (links: BuiltInLink[] | undefined) => void): void {
    const links: BuiltInLink[] = [];
    const pattern = this.terminal.options?.localAddresses?.()
      ? UrlRegexProvider.WITH_LOCAL
      : UrlRegexProvider.URL_REGEX;
    for (const line of logicalLines(this.terminal, y)) {
      for (const match of line.text.matchAll(pattern)) {
        // Never offer a partial destination or a URL nested in a clipped one.
        if (line.clippedEnd && match.index + match[0].length === line.text.length) continue;
        if (line.clippedStart && UrlRegexProvider.URL_RUN.test(line.text.slice(0, match.index)))
          continue;
        const text = match[0].replace(UrlRegexProvider.TRAILING_PUNCTUATION, '');
        const local = match.groups?.local !== undefined;
        if (local ? Number(match.groups?.port) > 65535 : text.length <= 8 || /^[a-z]+:\/\/$/i.test(text))
          continue;
        const url = local ? `http://${text}` : text;
        const range = line.range(match.index, text.length);
        if (range.start.y > y || range.end.y < y) continue;
        links.push(
          builtInLink({
            text: url,
            range,
            activate: (event) => activateBuiltInLink(this.terminal.options, url, event),
          })
        );
      }
    }
    callback(links.length > 0 ? links : undefined);
  }

  dispose(): void {
    // No resources to clean up
  }
}

/** Minimal terminal interface required by UrlRegexProvider. */
export interface ITerminalForUrlProvider extends LineSource {
  options?: BuiltInLinkOptions;
}
