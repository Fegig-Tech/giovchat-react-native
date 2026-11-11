import { StyleSheet } from "react-native";

/** Shared styles for chat bubble components. */
export const bubbleStyles = StyleSheet.create({
  wrapper: { marginHorizontal: 16, marginBottom: 8 },
  right: { alignItems: "flex-end" },
  left: { alignItems: "flex-start" },
  assistantRow: { flexDirection: "row", gap: 8 },
  bubble: { maxWidth: "78%", borderRadius: 16, padding: 12 },
  visitorBubble: { borderBottomRightRadius: 4 },
  agentBubble: { backgroundColor: "#f0f0f0", borderBottomLeftRadius: 4 },
  agentBubbleDark: { backgroundColor: "#242424" },
  sender: { fontSize: 11, fontWeight: "600", marginBottom: 3 },
  content: { fontSize: 14, lineHeight: 20 },
  timestamp: { fontSize: 10, marginTop: 4, textAlign: "right" },
});
