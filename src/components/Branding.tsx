import React from "react";
import { Linking, StyleSheet, Text, TouchableOpacity } from "react-native";

/** Deliberately isolated from customizable styles, including the global font. */
export function Branding({ showBranding }: { showBranding?: boolean }) {
  if (showBranding === false) return null;

  return (
    <TouchableOpacity
      style={styles.container}
      accessibilityRole="link"
      accessibilityLabel="Powered by GiovChat"
      onPress={() => {
        void Linking.openURL("https://giovchat.app/?utm_source=react_native_widget&utm_medium=powered_by")
          .catch(() => {});
      }}
    >
      <Text style={styles.text}>Powered by <Text style={styles.brand}>GiovChat</Text></Text>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  container: {
    flexShrink: 0,
    alignItems: "center",
    paddingVertical: 12,
    paddingHorizontal: 16,
    backgroundColor: "#fff",
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: "#ebebeb",
  },
  text: { color: "#52525b", fontSize: 12 },
  brand: { color: "#7c3aed", fontWeight: "700" },
});
