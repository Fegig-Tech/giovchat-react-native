import type { GiovAttachment, GiovAttachmentPolicy } from "./attachments";

/**
 * Fields the agent has configured as required in the pre-chat form.
 * Mirrors the dashboard "Pre-chat form" settings.
 */
export interface RequestUserInfo {
  email?: boolean;
  phone?: boolean;
  firstName?: boolean;
  lastName?: boolean;
}

/**
 * Contact information for the current user.
 *
 * Pass this to `GiovChat` via the `contact` prop to automatically identify
 * the visitor and skip (or pre-fill) any required pre-chat fields.
 */
export interface GiovChatContact {
  /**
   * Your stable user id. On its own it is only a claim: the API stores it for
   * agents but does not link the chat to an existing contact. Pass `userHash`
   * as well to have it verified.
   */
  userId?: string;
  /**
   * HMAC-SHA256 of `userId` (hex) using the workspace's visitor identity
   * secret from Settings → Chat widget → Visitor details. Compute it on YOUR backend;
   * never ship the secret in the app.
   */
  userHash?: string;
  email?: string;
  phone?: string;
  firstName?: string;
  lastName?: string;
}

/** Private visitor credential. Never log it or share it across users. */
export interface GiovChatSession {
  conversationId: string;
  sessionToken: string;
}

/** Optional host-owned secure persistence. The scope separates API, tenant, identity and reset key. */
export interface GiovChatSessionStorage {
  load(scope: string): Promise<GiovChatSession | null>;
  save(scope: string, session: GiovChatSession): Promise<void>;
  remove(scope: string): Promise<void>;
}

export type GiovChatConnectionStatus = "connecting" | "connected" | "disconnected";

/**
 * Widget configuration returned by `GET /widget/config`.
 * All values are set by the agent in their dashboard.
 */
export interface GiovWidgetConfig {
  /** Primary brand color (hex or CSS color). */
  primaryColor: string;
  /** Display name shown in the chat header. */
  title: string;
  /** Greeting message shown at the top of the conversation. */
  greetingText: string;
  /** Placeholder text for the message composer. */
  textArea?: string;
  /** Display name for the AI bot, when the GiovBot add-on is enabled. */
  botName?: string;
  /** True when GiovBot is turned on and included in the tenant's plan. */
  botEnabled?: boolean;
  /** The published GiovBot agent's avatar; the header shows the bot while it answers. */
  botAvatarUrl?: string;
  /** What visitors may attach, from the published agent's settings. Absent: images only. */
  attachments?: GiovAttachmentPolicy;
  /** URL of the agent/team avatar image. */
  avatarUrl?: string;
  /** Color theme. `"auto"` follows the device system setting. */
  theme: "light" | "dark" | "auto";
  /** Server-resolved plan policy. Only an explicit false removes GiovChat branding. */
  showBranding?: boolean;
  /** The workspace's privacy policy (https only); the header menu links to it, else to Giov's. */
  privacyPolicyUrl?: string;
  /** Which contact fields the agent requires before starting a chat. */
  requestUserInfo?: RequestUserInfo;
}

/** A single message in a conversation. */
export interface GiovMessage {
  /** Unique message identifier. */
  id: string;
  /** Who sent the message. */
  role: "visitor" | "agent";
  /** Message body: Chat Markdown, as the web widget renders it. */
  content: string;
  /** Unix timestamp in milliseconds. */
  createdAt: number;
  /** `true` when this message was sent by the AI bot. */
  isBot?: boolean;
  /** System-generated delivery. AI replies may set both this flag and `isBot`. */
  isAutomated?: boolean;
  /** Display name of the human agent, when available. */
  senderName?: string | null;
  /** Photo of the human agent (http(s) only), when available. */
  senderAvatar?: string | null;
  /** Files sent with the message. */
  attachments?: GiovAttachment[];
  /** Local only: "sending" until the server confirms it, "failed" when it could not be delivered. */
  status?: "sending" | "failed";
  /** Local only: the id it was shown under before the server confirmed it (keeps list keys stable). */
  clientMessageId?: string;
  /** Local only: a GiovBot reply still being written. */
  isStreaming?: boolean;
  /** The conversation rating card this message carries (team or GiovBot "How did we do?" request). */
  rating?: GiovRatingBlock;
  /** The NPS survey card this message carries. */
  nps?: GiovNpsBlock;
  /** The visitor's own thumb on this GiovBot answer. */
  feedback?: "up" | "down";
}

/** A score from 1 (Very bad) to 5 (Great). */
export type GiovRatingScore = 1 | 2 | 3 | 4 | 5;

/** The `rating` block of a message (docs/protocol, "Conversation ratings"). */
export interface GiovRatingBlock {
  requestId: string;
  /** When the card stops accepting answers or changes (epoch ms; the server decides). */
  closesAt: number;
  /** A hosted rating page, when the API sent one. The SDK always answers with the visitor token instead. */
  url?: string;
  score?: GiovRatingScore;
  comment?: string;
  /** `"replaced"`: a newer card took its place; draw nothing. */
  state?: "replaced";
}

/** The `nps` block of a message: a 0 to 10 survey (docs/protocol, "NPS survey"). */
export interface GiovNpsBlock {
  requestId: string;
  /** When the card stops accepting answers or changes (epoch ms; the server decides). */
  closesAt: number;
  score?: number;
  comment?: string;
}

/** The server's answer to an NPS survey. */
export interface GiovNpsResult {
  requestId: string;
  score: number;
  comment?: string;
  closesAt: number;
  answeredAt?: number;
}

/** The rating card the visitor can answer or change right now (see `useGiovRating`). */
export interface GiovRatingRequest {
  requestId: string;
  /** The message that carries the card. */
  messageId: string;
  closesAt: number;
  url?: string;
  /** True once the visitor has answered (the answer can still change until `closesAt`). */
  answered: boolean;
  score?: GiovRatingScore;
  comment?: string;
}

/** The server's answer to a rating. */
export interface GiovRatingResult {
  requestId: string;
  score: GiovRatingScore;
  comment?: string;
  closesAt: number;
  ratedAt?: number;
}

/** The visitor's vote on a GiovBot answer. */
export type GiovFeedbackValue = "up" | "down" | "none";

export interface GiovAnswerFeedback {
  messageId: string;
  value: GiovFeedbackValue;
  reason?: string;
}

/** Callback invoked for every incoming message. */
export type MessageHandler = (message: GiovMessage) => void;

/** Callback invoked when the WebSocket connection status changes. */
export type StatusHandler = (connected: boolean) => void;
