import React, { memo, useMemo, type ReactNode } from "react";
import { Linking, Platform, StyleSheet, Text, View, type StyleProp, type TextStyle } from "react-native";
import { isOpenableHref, parseChatMarkdown, type Block, type InlineLine, type InlineNode, type ListBlock } from "../markdown";

export interface ChatMarkdownProps {
  content: string;
  /** The bubble's text style (colour, font); every run carries it so overrides reach each word. */
  textStyle: StyleProp<TextStyle>;
  /** Quote bars and rules: a translucent tone of the text colour reads on any bubble. */
  accentColor: string;
  codeBackground: string;
}

const MONOSPACE = Platform.OS === "ios" ? "Menlo" : "monospace";

function openLink(href: string | undefined) {
  if (isOpenableHref(href)) void Linking.openURL(href).catch(() => undefined);
}

function inlineStyle(node: InlineNode, codeBackground: string): TextStyle {
  const style: TextStyle = {};
  if (node.marks.bold) style.fontWeight = "700";
  if (node.marks.italic) style.fontStyle = "italic";
  const lines = [node.marks.underline || node.href ? "underline" : null, node.marks.strike ? "line-through" : null].filter(Boolean);
  if (lines.length) style.textDecorationLine = lines.join(" ") as TextStyle["textDecorationLine"];
  if (node.marks.code) {
    style.fontFamily = MONOSPACE;
    style.backgroundColor = codeBackground;
    style.fontSize = 13;
  }
  return style;
}

function renderLines(lines: InlineLine[], textStyle: StyleProp<TextStyle>, codeBackground: string, keyPrefix: string): ReactNode[] {
  return lines.flatMap((line, lineIndex) => [
    lineIndex > 0 ? "\n" : null,
    ...line.map((node, index) => (
      <Text
        accessibilityRole={node.href ? "link" : undefined}
        key={`${keyPrefix}-${lineIndex}-${index}`}
        onPress={node.href ? () => openLink(node.href) : undefined}
        style={[textStyle, inlineStyle(node, codeBackground)]}
      >
        {node.text}
      </Text>
    )),
  ]);
}

function ChatMarkdownImpl({ content, textStyle, accentColor, codeBackground }: ChatMarkdownProps) {
  const blocks = useMemo(() => parseChatMarkdown(content), [content]);

  const renderList = (list: ListBlock, key: string): ReactNode => (
    <View key={key} style={styles.list}>
      {list.items.map((item, index) => (
        <View key={`${key}-${index}`} style={styles.listItem}>
          <Text style={[textStyle, styles.marker]}>{list.ordered ? `${list.start + index}.` : "•"}</Text>
          <View style={styles.listBody}>
            <Text style={textStyle}>{renderLines(item.lines, textStyle, codeBackground, `${key}-${index}`)}</Text>
            {item.children.map((child, childIndex) => renderList(child, `${key}-${index}-${childIndex}`))}
          </View>
        </View>
      ))}
    </View>
  );

  const renderBlock = (block: Block, index: number): ReactNode => {
    const key = `b${index}`;
    switch (block.type) {
      case "paragraph":
        return <Text key={key} style={textStyle}>{renderLines(block.lines, textStyle, codeBackground, key)}</Text>;
      case "heading":
        return <Text key={key} style={[textStyle, styles.heading]} accessibilityRole="header">{renderLines([block.content], [textStyle, styles.heading], codeBackground, key)}</Text>;
      case "code":
        return (
          <View key={key} style={[styles.codeBlock, { backgroundColor: codeBackground }]}>
            <Text style={[textStyle, styles.codeText]}>{block.text}</Text>
          </View>
        );
      case "rule":
        return <View key={key} style={[styles.rule, { backgroundColor: accentColor }]} />;
      case "quote":
        return (
          <View key={key} style={[styles.quote, { borderLeftColor: accentColor }]}>
            <Text style={[textStyle, styles.quoteText]}>{renderLines(block.lines, textStyle, codeBackground, key)}</Text>
          </View>
        );
      case "list":
        return renderList(block, key);
    }
  };

  return <View style={styles.root}>{blocks.map(renderBlock)}</View>;
}

/** Chat Markdown (the widget and web inbox grammar) as native text; links open through Linking. */
export const ChatMarkdown = memo(ChatMarkdownImpl);

const styles = StyleSheet.create({
  root: { gap: 4 },
  heading: { fontWeight: "700" },
  list: { gap: 2 },
  listItem: { flexDirection: "row", gap: 6 },
  marker: { minWidth: 14 },
  listBody: { flex: 1, gap: 2 },
  codeBlock: { borderRadius: 8, paddingHorizontal: 8, paddingVertical: 6 },
  codeText: { fontFamily: MONOSPACE, fontSize: 13, lineHeight: 18 },
  rule: { height: StyleSheet.hairlineWidth, marginVertical: 4, opacity: 0.6 },
  quote: { borderLeftWidth: 3, paddingLeft: 8 },
  quoteText: { opacity: 0.85 },
});
