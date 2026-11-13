import { contrastRatio, parseColor, textOn } from "./color";

/** The "Powered by GiovChat" footer's style slot. Layout, size and text stay SDK-controlled. */
export interface GiovChatBrandingStyle {
  /** Font family of the footer. Defaults to the top-level `fontFamily`. */
  fontFamily?: string;
  /** Colour of "Powered by". Must reach 4.5:1 against the footer background. */
  color?: string;
  /** Colour of "GiovChat" (the link). Must reach 4.5:1 against the footer background. */
  brandColor?: string;
  /** Footer background. Opaque colours only. */
  backgroundColor?: string;
}

/** WCAG AA for normal text. */
export const FOOTER_MIN_CONTRAST = 4.5;
export const FOOTER_DEFAULTS = { backgroundColor: "#ffffff", color: "#52525b", brandColor: "#7c3aed" } as const;
/** The footer text is never smaller than this, whatever the app's style. */
export const FOOTER_FONT_SIZE = 12;

export interface ResolvedFooterStyle {
  fontFamily?: string;
  color: string;
  brandColor: string;
  backgroundColor: string;
  /** True when the app changed the background: the divider is then a neutral translucent grey. */
  customBackground: boolean;
}

/** `parseColor`, but null for anything see-through: `transparent`, alpha below 1 (hex, rgba). */
export function parseOpaqueColor(value: unknown): [number, number, number] | null {
  if (typeof value !== "string") return null;
  const text = value.trim().toLowerCase();
  const hex = /^#([0-9a-f]{4}|[0-9a-f]{8})$/.exec(text)?.[1];
  if (hex) {
    const alpha = hex.length === 4 ? hex[3]! + hex[3]! : hex.slice(6, 8);
    if (parseInt(alpha, 16) !== 255) return null;
  }
  const functional = /^rgba?\(\s*\d{1,3}\s*[, ]\s*\d{1,3}\s*[, ]\s*\d{1,3}\s*(?:[,/]\s*([\d.]+)(%?)\s*)?\)$/.exec(text);
  if (functional?.[1] !== undefined) {
    const alpha = Number(functional[1]) / (functional[2] ? 100 : 1);
    if (!(alpha >= 1)) return null;
  }
  return parseColor(text);
}

/**
 * Applies the app's footer colours under the accessibility rules: an override that is see-through,
 * unreadable (named colours), or below 4.5:1 against the effective background falls back to the
 * SDK's default for that property (or, when the default fails too on the app's own background, to
 * black or white). `warn` receives one message per rejected value.
 */
export function resolveFooterStyle(
  slot: GiovChatBrandingStyle | undefined,
  warn: (message: string) => void = () => {},
): ResolvedFooterStyle {
  let background: string = FOOTER_DEFAULTS.backgroundColor;
  let customBackground = false;
  if (slot?.backgroundColor !== undefined) {
    if (parseOpaqueColor(slot.backgroundColor)) {
      background = slot.backgroundColor;
      customBackground = true;
    } else {
      warn(`GiovChat: branding.backgroundColor "${slot.backgroundColor}" is ignored (use an opaque hex or rgb colour).`);
    }
  }
  const backgroundRgb = parseColor(background)!;
  const readable = (candidate: string) => {
    const rgb = parseColor(candidate);
    return rgb !== null && contrastRatio(rgb, backgroundRgb) >= FOOTER_MIN_CONTRAST;
  };
  const pick = (name: "color" | "brandColor"): string => {
    const wanted = slot?.[name];
    if (wanted !== undefined) {
      if (parseOpaqueColor(wanted) && readable(wanted)) return wanted;
      warn(`GiovChat: branding.${name} "${wanted}" is ignored (an opaque colour with at least ${FOOTER_MIN_CONTRAST}:1 contrast against the footer background is required).`);
    }
    return readable(FOOTER_DEFAULTS[name]) ? FOOTER_DEFAULTS[name] : textOn(background);
  };
  return {
    ...(slot?.fontFamily ? { fontFamily: slot.fontFamily } : {}),
    color: pick("color"),
    brandColor: pick("brandColor"),
    backgroundColor: background,
    customBackground,
  };
}
