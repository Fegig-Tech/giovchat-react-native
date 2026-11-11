import React from "react";
import { Image } from "react-native";
import { giovBotMarkDataUri } from "../brand-assets";

/** Compact native fallback rasterized from the canonical GiovBot vector artwork. */
export function GiovBotMark({ size = 28 }: { size?: number }) {
  return (
    <Image
      source={{ uri: giovBotMarkDataUri, width: 64, height: 64 }}
      style={{ width: size, height: size, flexShrink: 0, marginTop: 2 }}
      resizeMode="contain"
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no"
      accessibilityIgnoresInvertColors
      testID="giovbot-mark"
    />
  );
}
