import React from "react";
import { Text, View } from "react-native";
import { bubbleStyles as s } from "./bubbleStyles";
import { useWidgetStyles } from "./WidgetStyles";

export interface GreetingBubbleProps {
  text: string;
  dark: boolean;
}

export function GreetingBubble({ text, dark }: GreetingBubbleProps) {
  const custom = useWidgetStyles();
  return (
    <View style={[s.wrapper, s.left, { marginTop: 16 }]}>
      <View style={[s.bubble, s.agentBubble, dark && s.agentBubbleDark, custom.agentBubble]}>
        <Text style={[s.content, { color: dark ? "#f0f0f0" : "#111" }, custom.agentText]}>{text}</Text>
      </View>
    </View>
  );
}
