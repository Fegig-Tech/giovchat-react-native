import React from "react";
import { Text, View } from "react-native";
import { bubbleStyles as s } from "./bubbleStyles";
import { useWidgetStyles } from "./WidgetStyles";
import { GiovBotMark } from "./GiovBotMark";
import { useGiovChatStrings } from "../i18n";

export interface TypingIndicatorProps {
  dark: boolean;
  /** Only explicit server AI identity enables the AI mark. */
  isBot?: boolean;
  botName?: string;
}

export function TypingIndicator({ dark, isBot, botName }: TypingIndicatorProps) {
  const custom = useWidgetStyles();
  const strings = useGiovChatStrings();
  const isAI = isBot === true;
  return (
    <View
      style={[s.wrapper, s.left, isAI && s.assistantRow]}
      // One element, so screen readers say the label instead of the dots (iOS ignores a label otherwise).
      accessible
      accessibilityLabel={isAI ? strings.botTyping(botName?.trim() || "GiovBot") : strings.teamTyping}
    >
      {isAI && <GiovBotMark />}
      <View style={[s.bubble, s.agentBubble, dark && s.agentBubbleDark, custom.agentBubble]}>
        <Text style={[{ color: dark ? "#666" : "#aaa", fontSize: 20, letterSpacing: 4 }, custom.agentText]}>
          • • •
        </Text>
      </View>
    </View>
  );
}
