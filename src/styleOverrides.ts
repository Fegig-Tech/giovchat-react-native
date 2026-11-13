import type { TextStyle, ViewStyle } from "react-native";
import type { GiovChatBrandingStyle } from "./brandingStyle";

/** Typography and colors only; text sizing and layout remain SDK-controlled. */
export type GiovChatTextStyle = Pick<TextStyle, "fontFamily" | "fontWeight" | "fontStyle"> & {
  color?: string;
};

export type GiovChatBackgroundStyle = { backgroundColor?: string };

/** Plain objects only. No arbitrary React Native styles. */
export interface GiovChatStyleOverrides {
  /** Default font family for all customizable text. Load the font in your app. */
  fontFamily?: string;
  container?: GiovChatBackgroundStyle;
  header?: GiovChatBackgroundStyle;
  headerTitle?: GiovChatTextStyle;
  headerSubtitle?: GiovChatTextStyle;
  agentBubble?: GiovChatBackgroundStyle;
  visitorBubble?: GiovChatBackgroundStyle;
  agentText?: GiovChatTextStyle;
  visitorText?: GiovChatTextStyle;
  composer?: GiovChatBackgroundStyle;
  input?: GiovChatTextStyle & GiovChatBackgroundStyle;
  button?: GiovChatBackgroundStyle;
  buttonText?: GiovChatTextStyle;
  form?: GiovChatBackgroundStyle;
  formTitle?: GiovChatTextStyle;
  label?: GiovChatTextStyle;
  hint?: GiovChatTextStyle;
  errorText?: GiovChatTextStyle;
  /**
   * The "Powered by GiovChat" footer: font family, text colour, link colour and background. It follows
   * your app, but stays on (only the plan removes it) and keeps 4.5:1 contrast. Layout, size and text are fixed.
   */
  branding?: GiovChatBrandingStyle;
}

const backgroundSlots = [
  "container", "header", "agentBubble", "visitorBubble", "composer", "button", "form",
] as const;
const textSlots = [
  "headerTitle", "headerSubtitle", "agentText", "visitorText", "input", "buttonText",
  "formTitle", "label", "hint", "errorText",
] as const;

export type ResolvedWidgetStyles = Record<(typeof backgroundSlots)[number], ViewStyle> &
  Record<(typeof textSlots)[number], TextStyle> & { branding: GiovChatBrandingStyle };

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function nonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

/** Rebuild every slot from an allowlist, including for untyped JavaScript callers. */
export function resolveStyleOverrides(value: unknown): ResolvedWidgetStyles {
  const input = record(value);
  const result = {} as ResolvedWidgetStyles;
  for (const slot of backgroundSlots) {
    const source = record(input[slot]);
    result[slot] = nonEmptyString(source.backgroundColor)
      ? { backgroundColor: source.backgroundColor }
      : {};
  }
  for (const slot of textSlots) {
    const source = record(input[slot]);
    const style: TextStyle = {};
    if (nonEmptyString(input.fontFamily)) style.fontFamily = input.fontFamily;
    if (nonEmptyString(source.fontFamily)) style.fontFamily = source.fontFamily;
    if (nonEmptyString(source.color)) style.color = source.color;
    if (source.fontStyle === "normal" || source.fontStyle === "italic") {
      style.fontStyle = source.fontStyle;
    }
    const weight = source.fontWeight;
    if (weight === "normal" || weight === "bold" ||
      (typeof weight === "string" && /^[1-9]00$/.test(weight)) ||
      (typeof weight === "number" && weight >= 100 && weight <= 900 && weight % 100 === 0)) {
      style.fontWeight = weight as TextStyle["fontWeight"];
    }
    if (slot === "input" && nonEmptyString(source.backgroundColor)) {
      style.backgroundColor = source.backgroundColor;
    }
    result[slot] = style;
  }
  const footer = record(input.branding);
  const branding: GiovChatBrandingStyle = {};
  if (nonEmptyString(input.fontFamily)) branding.fontFamily = input.fontFamily;
  for (const key of ["fontFamily", "color", "brandColor", "backgroundColor"] as const) {
    if (nonEmptyString(footer[key])) branding[key] = footer[key] as string;
  }
  result.branding = branding;
  return result;
}
