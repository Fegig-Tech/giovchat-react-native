import type { GiovWidgetConfig } from "./types";

/**
 * Who the visitor is talking to, as the web widget shows it (apps/widget-web/src/components/
 * header-identity.ts): a person once one has taken over (their name and photo), otherwise the AI
 * assistant while it answers (its own name and avatar), and the team title when neither is set up.
 */
export type HeaderIdentityKind = "person" | "bot" | "team";
export interface HeaderIdentity {
  kind: HeaderIdentityKind;
  title: string;
  avatar: string | null;
}

export function headerIdentity(
  config: Pick<GiovWidgetConfig, "title" | "botEnabled" | "botName" | "botAvatarUrl" | "avatarUrl">,
  currentAgentName?: string | null,
  currentAgentAvatar?: string | null,
): HeaderIdentity {
  if (currentAgentName) return { kind: "person", title: currentAgentName, avatar: safeImageUrl(currentAgentAvatar) };
  if (config.botEnabled && config.botName) return { kind: "bot", title: config.botName, avatar: safeImageUrl(config.botAvatarUrl) };
  return { kind: "team", title: config.title, avatar: safeImageUrl(config.avatarUrl) };
}

/** Only http(s) images are loaded; anything else falls back to the initial. */
export function safeImageUrl(value: unknown): string | null {
  return typeof value === "string" && /^https?:\/\//i.test(value.trim()) ? value.trim() : null;
}

type IdentityInput = { role: string; isBot?: boolean; isAutomated?: boolean; senderName?: string | null };

/** The label above a bubble. AI delivery is also automated internally; the AI identity takes precedence. */
export function messageSenderLabel(
  message: IdentityInput,
  labels: { botName?: string; agentName?: string | null; you: string; automated: string; agent: string },
): string {
  if (message.role !== "agent") return labels.you;
  if (message.isBot === true) return labels.botName?.trim() || "GiovBot";
  if (message.isAutomated === true) return labels.automated;
  return message.senderName?.trim() || labels.agentName?.trim() || labels.agent;
}

export type AgentTypingState = { visible: boolean; isBot?: boolean };

/** Only explicit server AI metadata may brand a typing indicator as the AI (as in the widget). */
export function reduceAgentTyping(current: AgentTypingState, event: { type?: unknown; role?: unknown; isBot?: unknown }): AgentTypingState {
  if (event.role !== "agent") return current;
  if (event.type === "typing") return { visible: true, isBot: typeof event.isBot === "boolean" ? event.isBot : undefined };
  if (event.type === "typing_end") {
    if (typeof event.isBot === "boolean" && typeof current.isBot === "boolean" && event.isBot !== current.isBot) return current;
    return { visible: false };
  }
  return current;
}
