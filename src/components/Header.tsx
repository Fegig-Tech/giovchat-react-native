import React, { useState } from "react";
import { Image, Linking, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { useWidgetStyles } from "./WidgetStyles";
import { GiovBotMark } from "./GiovBotMark";
import { useGiovChatStrings } from "../i18n";
import type { HeaderIdentityKind } from "../identity";
import { isLightBackground, secondaryTextOn, textOn } from "../color";

export interface HeaderProps {
  title: string;
  subtitle?: string | null;
  primaryColor: string;
  onClose?: () => void;
  /** Photo for the person or bot answering (http(s) only). */
  avatarUrl?: string | null;
  /** Who is answering; a bot without its own avatar shows the GiovBot mark. */
  kind?: HeaderIdentityKind;
  /** The workspace's privacy policy (https); the menu links to Giov's when there is none, as the web widget does. */
  privacyPolicyUrl?: string;
}

/** The web widget's fallback (apps/widget-web/src/components/ChatMenu.tsx). */
export const DEFAULT_PRIVACY_POLICY_URL = "https://giovchat.app/privacy";

export function Header({ title, subtitle, primaryColor, onClose, avatarUrl, kind, privacyPolicyUrl }: HeaderProps) {
  const custom = useWidgetStyles();
  const strings = useGiovChatStrings();
  const [menuOpen, setMenuOpen] = useState(false);
  // Black or white on the brand colour by WCAG contrast; the host's text colours still win.
  const background = custom.header.backgroundColor ?? primaryColor;
  const ink = textOn(background);
  return (
    <View style={[styles.container, { backgroundColor: primaryColor }, custom.header]}>
      <View style={[styles.avatar, isLightBackground(background) && styles.avatarOnLight]}>
        {avatarUrl ? (
          <Image source={{ uri: avatarUrl }} style={styles.avatarImage} accessible={false} />
        ) : kind === "bot" ? (
          <GiovBotMark size={26} />
        ) : (
          <Text style={[styles.avatarLetter, { color: ink }, custom.headerTitle]}>{title.charAt(0).toUpperCase()}</Text>
        )}
      </View>
      <View style={styles.info}>
        <Text style={[styles.title, { color: ink }, custom.headerTitle]} numberOfLines={1} accessibilityRole="header">
          {title}
        </Text>
        {subtitle ? (
          <Text style={[styles.subtitle, { color: secondaryTextOn(background) }, custom.headerSubtitle]} numberOfLines={1}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      <TouchableOpacity
        onPress={() => setMenuOpen((open) => !open)}
        hitSlop={{ top: 12, bottom: 12, left: 8, right: 8 }}
        accessibilityLabel={strings.menu}
        accessibilityRole="button"
        accessibilityState={{ expanded: menuOpen }}
      >
        <Text style={[styles.closeIcon, { color: custom.headerTitle.color ?? ink }]}>⋯</Text>
      </TouchableOpacity>
      {menuOpen && (
        <View style={styles.menu}>
          <TouchableOpacity
            style={styles.menuItem}
            accessibilityRole="link"
            accessibilityLabel={strings.privacyPolicy}
            onPress={() => {
              setMenuOpen(false);
              void Linking.openURL(privacyPolicyUrl ?? DEFAULT_PRIVACY_POLICY_URL).catch(() => undefined);
            }}
          >
            <Text style={styles.menuText}>{strings.privacyPolicy}</Text>
          </TouchableOpacity>
        </View>
      )}
      {onClose && (
        <TouchableOpacity
          onPress={onClose}
          hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
          accessibilityLabel={strings.closeChat}
          accessibilityRole="button"
        >
          <Text style={[styles.closeIcon, { color: custom.headerTitle.color ?? ink }]}>✕</Text>
        </TouchableOpacity>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 16,
    paddingVertical: 14,
    gap: 12,
    zIndex: 2,
  },
  menu: {
    position: "absolute",
    top: "100%",
    right: 12,
    backgroundColor: "#fff",
    borderRadius: 10,
    paddingVertical: 4,
    shadowColor: "#000",
    shadowOpacity: 0.15,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 6,
  },
  menuItem: { paddingHorizontal: 14, paddingVertical: 10 },
  menuText: { color: "#111", fontSize: 14 },
  avatar: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: "rgba(255,255,255,0.22)",
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },
  avatarOnLight: { backgroundColor: "rgba(0,0,0,0.1)" },
  avatarImage: { width: 38, height: 38 },
  avatarLetter: { color: "#fff", fontWeight: "700", fontSize: 17 },
  info: { flex: 1 },
  title: { color: "#fff", fontWeight: "700", fontSize: 16 },
  subtitle: { color: "rgba(255,255,255,0.78)", fontSize: 12, marginTop: 2 },
  closeIcon: { color: "#fff", fontSize: 18, fontWeight: "300", lineHeight: 22 },
});
