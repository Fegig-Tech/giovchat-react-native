import React, { useEffect, useMemo, useState } from "react";
import { Linking, StyleSheet, Text, TouchableOpacity } from "react-native";
import { DEFAULT_BASE_URL, fetchWidgetConfig } from "../client";
import { FOOTER_FONT_SIZE, resolveFooterStyle } from "../brandingStyle";
import { resolveStyleOverrides, type GiovChatStyleOverrides } from "../styleOverrides";
import { WidgetStylesContext, useWidgetStyles } from "./WidgetStyles";

declare const __DEV__: boolean | undefined;
const devWarn = (message: string) => {
  if (typeof __DEV__ !== "undefined" && __DEV__) console.warn(message);
};

/**
 * The "Powered by GiovChat" footer. It follows the app's style (top-level `fontFamily` and the
 * `branding` slot, read from the surrounding style context) under a contrast guard; layout, size and
 * text are fixed, and only an explicit `showBranding={false}` from the server removes it.
 */
export function Branding({ showBranding }: { showBranding?: boolean }) {
  const { branding } = useWidgetStyles();
  const footer = useMemo(() => resolveFooterStyle(branding, devWarn), [branding]);
  if (showBranding === false) return null;

  return (
    <TouchableOpacity
      style={[
        styles.container,
        { backgroundColor: footer.backgroundColor },
        footer.customBackground && styles.customDivider,
      ]}
      accessibilityRole="link"
      accessibilityLabel="Powered by GiovChat"
      onPress={() => {
        void Linking.openURL("https://giovchat.app/?utm_source=react_native_widget&utm_medium=powered_by")
          .catch(() => {});
      }}
    >
      <Text style={[styles.text, { color: footer.color }, footer.fontFamily ? { fontFamily: footer.fontFamily } : null]}>
        Powered by <Text style={[styles.brand, { color: footer.brandColor }]}>GiovChat</Text>
      </Text>
    </TouchableOpacity>
  );
}

export interface GiovBrandingProps {
  /**
   * Show it or not. Pass the workspace's `showBranding` (`fetchWidgetConfig`) when you already have the
   * config; leave it out and pass `tenantKey` to let the component read the config itself.
   */
  showBranding?: boolean;
  /** Fetches `showBranding` from the workspace when the prop above is not set. */
  tenantKey?: string;
  baseUrl?: string;
  /** The same style overrides you give `<GiovChat>`: `fontFamily` and `branding` apply. */
  styleOverrides?: GiovChatStyleOverrides;
}

/**
 * Drop-in footer for apps that build their own chat screen on the headless client. Renders nothing
 * while the workspace setting loads and when the plan removed branding (`showBranding: false`); it
 * shows when the setting is missing or cannot be loaded. Starter and Pro workspaces: please show it.
 */
export function GiovBranding({ showBranding, tenantKey, baseUrl = DEFAULT_BASE_URL, styleOverrides }: GiovBrandingProps) {
  const styles_ = useMemo(() => resolveStyleOverrides(styleOverrides), [styleOverrides]);
  const [fetched, setFetched] = useState<boolean | undefined>(undefined);
  useEffect(() => {
    if (showBranding !== undefined || !tenantKey) return;
    const controller = new AbortController();
    fetchWidgetConfig(baseUrl, tenantKey, controller.signal)
      .then((config) => setFetched(config.showBranding !== false))
      .catch(() => { if (!controller.signal.aborted) setFetched(true); });
    return () => controller.abort();
  }, [showBranding, tenantKey, baseUrl]);
  const known = showBranding ?? (tenantKey ? fetched : true);
  if (known === undefined) return null;
  return (
    <WidgetStylesContext.Provider value={styles_}>
      <Branding showBranding={known} />
    </WidgetStylesContext.Provider>
  );
}

const styles = StyleSheet.create({
  container: {
    flexShrink: 0,
    alignItems: "center",
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: "#ebebeb",
  },
  customDivider: { borderTopColor: "rgba(128,128,128,0.25)" },
  text: { fontSize: FOOTER_FONT_SIZE },
  brand: { fontWeight: "700" },
});
