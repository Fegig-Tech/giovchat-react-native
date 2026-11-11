/**
 * Readable text on the workspace's colours (WCAG 2.x relative luminance and contrast ratio). The
 * brand colour comes from the dashboard, so text on it is black or white, whichever reads better.
 * Pure: no React or native modules.
 */

type Rgb = [number, number, number];

/** `#rgb`, `#rgba`, `#rrggbb`, `#rrggbbaa`, `rgb()` and `rgba()`; anything else (named colours) is null. Alpha is ignored. */
export function parseColor(value: unknown): Rgb | null {
  if (typeof value !== "string") return null;
  const text = value.trim().toLowerCase();
  const hex = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(text)?.[1];
  if (hex) {
    const full = hex.length <= 4 ? [...hex.slice(0, 3)].map((digit) => digit + digit).join("") : hex.slice(0, 6);
    return [0, 2, 4].map((at) => parseInt(full.slice(at, at + 2), 16)) as Rgb;
  }
  const rgb = /^rgba?\(\s*(\d{1,3})\s*[, ]\s*(\d{1,3})\s*[, ]\s*(\d{1,3})\s*(?:[,/]\s*[\d.]+%?\s*)?\)$/.exec(text);
  if (rgb) {
    const channels = rgb.slice(1, 4).map(Number);
    return channels.every((channel) => channel <= 255) ? channels as Rgb : null;
  }
  return null;
}

/** WCAG relative luminance, 0 (black) to 1 (white). */
export function luminance([r, g, b]: Rgb): number {
  const linear = (channel: number) => {
    const c = channel / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

/** WCAG contrast ratio, 1 to 21. */
export function contrastRatio(a: Rgb, b: Rgb): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (light + 0.05) / (dark + 0.05);
}

const WHITE: Rgb = [255, 255, 255];
const INK: Rgb = [17, 17, 17];
export const WHITE_TEXT = "#fff";
export const DARK_TEXT = "#111";

/** White or near-black text, whichever contrasts more with `background`; white when the colour cannot be read. */
export function textOn(background: unknown): string {
  const rgb = parseColor(background);
  if (!rgb) return WHITE_TEXT;
  return contrastRatio(INK, rgb) > contrastRatio(WHITE, rgb) ? DARK_TEXT : WHITE_TEXT;
}

/** True when the text chosen for `background` is the dark one. */
export function isLightBackground(background: unknown): boolean {
  return textOn(background) === DARK_TEXT;
}

const hex = ([r, g, b]: Rgb) => "#" + [r, g, b].map((channel) => Math.round(channel).toString(16).padStart(2, "0")).join("");

/**
 * Quieter text for labels and times on `background`: the readable text colour softened as far as
 * WCAG AA allows (4.5:1), and the full colour when even that is not enough.
 */
export function secondaryTextOn(background: unknown): string {
  const rgb = parseColor(background);
  const text = textOn(background);
  if (!rgb) return text;
  const target = text === DARK_TEXT ? INK : WHITE;
  for (const alpha of [0.6, 0.7, 0.8, 0.9]) {
    const blended = rgb.map((channel, index) => Math.round(channel + (target[index]! - channel) * alpha)) as Rgb;
    if (contrastRatio(blended, rgb) >= 4.5) return hex(blended);
  }
  return text;
}
