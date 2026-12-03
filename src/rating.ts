import type {
  GiovFeedbackValue, GiovMessage, GiovRatingBlock, GiovRatingRequest, GiovRatingResult, GiovRatingScore,
} from "./types";
import { GiovChatError, retryAfterSeconds } from "./errors";

/** Pure rules for conversation ratings and the thumbs under GiovBot answers (docs/protocol, "Conversation ratings"). */

export const MAX_RATING_COMMENT = 1000;
export const MAX_FEEDBACK_REASON = 300;

const obj = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};

const isScore = (value: unknown): value is GiovRatingScore =>
  typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 5;

/** A `rating` block from a message; null for any other (or malformed) block. */
export function parseRatingBlock(value: unknown): GiovRatingBlock | null {
  const b = obj(value);
  if (b.type !== "rating" || typeof b.requestId !== "string" || !b.requestId ||
      typeof b.closesAt !== "number" || !Number.isFinite(b.closesAt)) return null;
  const score = isScore(b.score) ? b.score : undefined;
  return {
    requestId: b.requestId, closesAt: b.closesAt,
    ...(typeof b.url === "string" && /^https:\/\//i.test(b.url) ? { url: b.url } : {}),
    ...(score ? { score } : {}),
    ...(score && typeof b.comment === "string" && b.comment ? { comment: b.comment } : {}),
    ...(b.state === "replaced" ? { state: "replaced" as const } : {}),
  };
}

/** The `rating` socket frame: the card changed (answered, changed or replaced). */
export interface GiovRatingFrame {
  requestId: string;
  messageId?: string;
  closesAt: number;
  score?: GiovRatingScore;
  comment?: string;
  state?: "replaced";
}

export function parseRatingFrame(value: unknown): GiovRatingFrame | null {
  const f = obj(value);
  if (f.type !== "rating" || typeof f.requestId !== "string" || !f.requestId ||
      typeof f.closesAt !== "number" || !Number.isFinite(f.closesAt)) return null;
  const score = isScore(f.score) ? f.score : undefined;
  return {
    requestId: f.requestId, closesAt: f.closesAt,
    ...(typeof f.messageId === "string" && f.messageId ? { messageId: f.messageId } : {}),
    ...(score ? { score } : {}),
    ...(score && typeof f.comment === "string" && f.comment ? { comment: f.comment } : {}),
    ...(f.state === "replaced" ? { state: "replaced" as const } : {}),
  };
}

/** Sets the answer, deadline and state on the card a frame (or an answer) names; other messages stay as they are. */
export function patchRating(messages: GiovMessage[], frame: GiovRatingFrame): GiovMessage[] {
  let changed = false;
  const next = messages.map((message) => {
    if ((frame.messageId && message.id !== frame.messageId) || message.rating?.requestId !== frame.requestId) return message;
    changed = true;
    const { score: _s, comment: _c, state: _t, ...rest } = message.rating;
    return {
      ...message,
      rating: {
        ...rest, closesAt: frame.closesAt,
        ...(frame.score ? { score: frame.score } : {}),
        ...(frame.score && frame.comment ? { comment: frame.comment } : {}),
        ...(frame.state ? { state: frame.state } : message.rating.state ? { state: message.rating.state } : {}),
      },
    };
  });
  return changed ? next : messages;
}

/**
 * One open card per conversation: an older card the visitor never answered is replaced by a newer
 * one (also before the server's own `replaced` mark arrives). Answered cards keep their answer.
 */
export function supersedeRatings(messages: GiovMessage[]): GiovMessage[] {
  let latest = -1;
  messages.forEach((message, index) => { if (message.rating && message.rating.state !== "replaced") latest = index; });
  let changed = false;
  const next = messages.map((message, index) => {
    const card = message.rating;
    if (!card || card.state === "replaced" || index === latest || card.score) return message;
    changed = true;
    return { ...message, rating: { ...card, state: "replaced" as const } };
  });
  return changed ? next : messages;
}

/** "hidden" (replaced), "open" (can be answered or changed) or "closed" (read-only: the clock reached `closesAt`; the server decides). */
export function ratingPhase(block: Pick<GiovRatingBlock, "closesAt" | "state">, now: number): "hidden" | "open" | "closed" {
  return block.state === "replaced" ? "hidden" : now < block.closesAt ? "open" : "closed";
}

/** The card the visitor can answer or change now, or null. */
export function pendingRatingRequest(messages: GiovMessage[], now: number): GiovRatingRequest | null {
  const cards = supersedeRatings(messages).filter((message) => message.rating && ratingPhase(message.rating, now) === "open");
  const message = cards[cards.length - 1];
  const card = message?.rating;
  if (!message || !card) return null;
  return {
    requestId: card.requestId, messageId: message.id, closesAt: card.closesAt, answered: !!card.score,
    ...(card.url ? { url: card.url } : {}),
    ...(card.score ? { score: card.score } : {}),
    ...(card.comment ? { comment: card.comment } : {}),
  };
}

/** A refusal for one card: `closed` makes it read-only now, `replaced` hides it. */
export function markRating(messages: GiovMessage[], requestId: string, kind: "closed" | "replaced", now = Date.now()): GiovMessage[] {
  return messages.map((message) => {
    const card = message.rating;
    if (!card || card.requestId !== requestId) return message;
    return { ...message, rating: kind === "replaced" ? { ...card, state: "replaced" as const } : { ...card, closesAt: Math.min(card.closesAt, now) } };
  });
}

/** What a failed answer means for the card: read-only states, or a message to retry. */
export function ratingFailure(code: string): "closed" | "replaced" | "retry" {
  return code === "rating_closed" ? "closed" : code === "request_replaced" ? "replaced" : "retry";
}

/** What tapping a thumb sends: the same thumb again takes the vote back. */
export const nextFeedback = (current: "up" | "down" | undefined, tapped: "up" | "down"): GiovFeedbackValue => (current === tapped ? "none" : tapped);

export function applyFeedback(messages: GiovMessage[], id: string, value: GiovFeedbackValue): GiovMessage[] {
  return messages.map((message) => {
    if (message.id !== id) return message;
    const { feedback: _f, ...rest } = message;
    return value === "none" ? rest : { ...rest, feedback: value };
  });
}

/** Thumbs go under finished GiovBot answers, never under the rating request itself. */
export const canVoteOn = (message: GiovMessage): boolean =>
  message.role === "agent" && message.isBot === true && !message.isStreaming && !message.id.startsWith("stream:") && !message.rating;

const CODES: Record<string, GiovChatError["code"]> = {
  invalid_rating: "invalid_rating", invalid_feedback: "invalid_feedback", request_not_found: "request_not_found",
  message_not_found: "message_not_found", request_replaced: "request_replaced", rating_closed: "rating_closed",
  too_many_changes: "too_many_changes", invalid_nps: "invalid_nps", nps_closed: "nps_closed",
};

/** The documented refusals of the rating and feedback routes, as typed errors. A 404 without a code is a server that lacks the routes. */
export function ratingError(status: number, body: unknown, retryAfter?: string | null): GiovChatError {
  const data = obj(body);
  const server = typeof data.error === "string" ? data.error : "";
  const known = CODES[server];
  const wait = retryAfterSeconds(retryAfter);
  if (known) return new GiovChatError(known, "Rating was refused.", status, wait);
  if (status === 404 || status === 405 || status === 501) return new GiovChatError("unsupported", "This chat does not take ratings.", status);
  if (status === 401 || status === 403) return new GiovChatError("invalid_session", "Chat session expired. Please start a new chat.", status);
  if (status === 429) return new GiovChatError("rate_limited", "Too many requests. Please wait a moment.", status, wait);
  return new GiovChatError("server", "Chat is unavailable. Please try again.", status, wait);
}

export function parseRatingResult(body: unknown, fallbackRequestId?: string): GiovRatingResult | null {
  const b = obj(body);
  const requestId = typeof b.requestId === "string" ? b.requestId : fallbackRequestId;
  if (!requestId || !isScore(b.score) || typeof b.closesAt !== "number" || !Number.isFinite(b.closesAt)) return null;
  return {
    requestId, score: b.score, closesAt: b.closesAt,
    ...(typeof b.comment === "string" && b.comment ? { comment: b.comment } : {}),
    ...(typeof b.ratedAt === "number" ? { ratedAt: b.ratedAt } : {}),
  };
}
