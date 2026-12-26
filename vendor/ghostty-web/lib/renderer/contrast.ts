/**
 * Terminal addition. Keeps text readable on its background by moving its
 * color toward white or black only as far as the wanted WCAG ratio needs.
 */

const cache = new Map<number, Map<number, number>>();
let cachedRatio = 0;

function linear(channel: number): number {
  const value = channel / 255;
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

function luminance(rgb: number): number {
  return (
    0.2126 * linear(rgb >> 16) +
    0.7152 * linear((rgb >> 8) & 0xff) +
    0.0722 * linear(rgb & 0xff)
  );
}

export function contrast(a: number, b: number): number {
  const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (high + 0.05) / (low + 0.05);
}

function mix(from: number, to: number, amount: number): number {
  const channel = (shift: number) => {
    const start = (from >> shift) & 0xff;
    return Math.round(start + (((to >> shift) & 0xff) - start) * amount) << shift;
  };
  return channel(16) | channel(8) | channel(0);
}

function adjust(text: number, background: number, ratio: number): number {
  if (contrast(text, background) >= ratio) return text;
  const lighter = contrast(0xffffff, background) >= contrast(0x000000, background);
  const target = lighter ? 0xffffff : 0x000000;
  if (contrast(target, background) <= ratio) return target;
  let low = 0;
  let high = 1;
  for (let step = 0; step < 8; step++) {
    const middle = (low + high) / 2;
    if (contrast(mix(text, target, middle), background) >= ratio) high = middle;
    else low = middle;
  }
  return mix(text, target, high);
}

/** `text` as 0xRRGGBB, changed only when it is too close to `background`. */
export function ensureContrast(text: number, background: number, ratio: number): number {
  // Text in its background's color is hidden on purpose.
  if (text === background) return text;
  if (ratio !== cachedRatio) {
    cache.clear();
    cachedRatio = ratio;
  }
  let row = cache.get(background);
  if (!row) {
    if (cache.size >= 64) cache.clear();
    row = new Map();
    cache.set(background, row);
  }
  let result = row.get(text);
  if (result === undefined) {
    if (row.size >= 1024) row.clear();
    result = adjust(text, background, ratio);
    row.set(text, result);
  }
  return result;
}
