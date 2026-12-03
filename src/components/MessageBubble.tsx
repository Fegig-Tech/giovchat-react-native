import React from "react";
import { Text, TouchableOpacity, View } from "react-native";
import type { GiovMessage } from "../types";
import { bubbleStyles as s } from "./bubbleStyles";
import { useWidgetStyles } from "./WidgetStyles";
import { GiovBotMark } from "./GiovBotMark";
import { ChatMarkdown } from "./ChatMarkdown";
import { AttachmentList } from "./Attachments";
import { AnswerFeedback, RatingCard, type RateFn, type VoteFn } from "./RatingCard";
import { canVoteOn } from "../rating";
import { NpsCard, type NpsFn } from "./NpsCard";
import { messageSenderLabel } from "../identity";
import { useGiovChatStrings } from "../i18n";
import { isLightBackground, secondaryTextOn, textOn } from "../color";

export interface MessageBubbleProps {
  message: GiovMessage;
  primaryColor: string;
  dark: boolean;
  botName?: string;
  /** Adds the download credential to attachment URLs. Without it, attachments load as stored. */
  resolveAttachmentUrl?: (url: string) => string;
  /** Offered on a visitor message that failed to send. */
  onRetry?: (message: GiovMessage) => void;
  /** Drops a visitor message that failed to send (a refused one can never succeed on retry). */
  onDiscard?: (message: GiovMessage) => void;
  /** Draw the conversation rating card under a message that carries one (default true). */
  ratingCard?: boolean;
  /** Answers the card. Without it the card is read-only. */
  onRate?: RateFn;
  /** Answers the NPS survey card. Without it the card is read-only. */
  onNps?: NpsFn;
  /** Thumbs under GiovBot answers. Without it no thumbs are drawn. */
  onVote?: VoteFn;
}

const identity = (url: string) => url;

export function MessageBubble({ message, primaryColor, dark, botName, resolveAttachmentUrl = identity, onRetry, onDiscard, ratingCard = true, onRate, onNps, onVote }: MessageBubbleProps) {
  const custom = useWidgetStyles();
  const strings = useGiovChatStrings();
  const isVisitor = message.role === "visitor";
  const isBot = message.role === "agent" && message.isBot === true;
  const textStyle = isVisitor ? custom.visitorText : custom.agentText;
  // Text on the brand colour is black or white by WCAG contrast; labels and times keep 4.5:1 on their bubble.
  const bubbleColor = isVisitor ? custom.visitorBubble.backgroundColor ?? primaryColor : custom.agentBubble.backgroundColor ?? (dark ? "#242424" : "#f0f0f0");
  const lightVisitor = isVisitor && isLightBackground(bubbleColor);
  const textColor = isVisitor ? textOn(bubbleColor) : dark ? "#f0f0f0" : "#111";
  const quietColor = secondaryTextOn(bubbleColor);
  const failed = isVisitor && message.status === "failed";

  const senderLabel = messageSenderLabel(message, { botName, you: strings.you, automated: strings.automated, agent: strings.agent });

  const time = new Date(message.createdAt).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  });

  return (
    <>
    <View style={[s.wrapper, isVisitor ? s.right : s.left, isBot && s.assistantRow]}>
      {isBot && <GiovBotMark />}
      <View
        style={[
          s.bubble,
          isVisitor
            ? [s.visitorBubble, { backgroundColor: primaryColor }]
            : [s.agentBubble, dark && s.agentBubbleDark],
          isVisitor ? custom.visitorBubble : custom.agentBubble,
          message.status === "sending" && { opacity: 0.75 },
        ]}
        accessibilityState={message.isStreaming ? { busy: true } : undefined}
      >
        <Text
          style={[
            s.sender,
            { color: quietColor },
            textStyle,
          ]}
        >
          {senderLabel}
        </Text>
        {message.attachments?.length ? (
          <AttachmentList attachments={message.attachments} resolveUrl={resolveAttachmentUrl} dark={isVisitor ? !lightVisitor : dark} textColor={typeof textStyle.color === "string" ? textStyle.color : textColor} />
        ) : null}
        {message.content ? (
          <ChatMarkdown
            content={message.content}
            textStyle={[s.content, { color: textColor }, textStyle]}
            accentColor={isVisitor ? (lightVisitor ? "rgba(0,0,0,0.35)" : "rgba(255,255,255,0.5)") : dark ? "rgba(255,255,255,0.3)" : "rgba(0,0,0,0.2)"}
            codeBackground={isVisitor ? (lightVisitor ? "rgba(0,0,0,0.08)" : "rgba(255,255,255,0.18)") : dark ? "rgba(255,255,255,0.1)" : "rgba(0,0,0,0.06)"}
          />
        ) : null}
        {ratingCard && message.rating && !isVisitor ? (
          <RatingCard block={message.rating} primaryColor={primaryColor} dark={dark} onRate={onRate} />
        ) : null}
        {ratingCard && message.nps && !isVisitor ? (
          <NpsCard block={message.nps} primaryColor={primaryColor} dark={dark} onAnswer={onNps} />
        ) : null}
        {!message.isStreaming && (
          <Text
            style={[
              s.timestamp,
              { color: quietColor },
              textStyle,
            ]}
          >
            {message.status === "sending" ? strings.sending : time}
          </Text>
        )}
      </View>
      {failed && (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 12, marginTop: 4 }}>
          <TouchableOpacity
            onPress={onRetry ? () => onRetry(message) : undefined}
            disabled={!onRetry}
            accessibilityRole="button"
            accessibilityLabel={`${strings.notSent}. ${strings.tapToRetry}`}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          >
            <Text style={{ color: "#dc2626", fontSize: 12 }}>
              {strings.notSent}{onRetry ? ` · ${strings.tapToRetry}` : ""}
            </Text>
          </TouchableOpacity>
          {onDiscard && (
            <TouchableOpacity
              onPress={() => onDiscard(message)}
              accessibilityRole="button"
              accessibilityLabel={strings.discard}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            >
              <Text style={{ color: dark ? "#999" : "#666", fontSize: 12 }}>{strings.discard}</Text>
            </TouchableOpacity>
          )}
        </View>
      )}
    </View>
    {onVote && canVoteOn(message) ? (
      <AnswerFeedback messageId={message.id} value={message.feedback} dark={dark} primaryColor={primaryColor} onVote={onVote} />
    ) : null}
    </>
  );
}
