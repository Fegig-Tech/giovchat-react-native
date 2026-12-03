import type { GiovMessage, GiovNpsBlock, GiovNpsResult } from "./types";
import { GiovChatError } from "./errors";

/**
 * Pure rules for the NPS survey card (an `nps` block, docs/protocol "NPS survey"): a 0 to 10 score and an optional
 * comment, answered with `POST /conversations/{id}/nps`. The card takes answers for 7 days after it was sent and
 * the answer can change for 24 hours after the first one; the server decides and sends `closesAt`.
 */

export const NPS_MAX_SCORE = 10;
export const MAX_NPS_COMMENT = 1000;

const obj = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};

export const isNpsScore = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= NPS_MAX_SCORE;

/** An `nps` block from a message; null for any other (or malformed) block. */
export function parseNpsBlock(value: unknown): GiovNpsBlock | null {
  const b = obj(value);
  if (b.type !== "nps" || typeof b.requestId !== "string" || !b.requestId ||
      typeof b.closesAt !== "number" || !Number.isFinite(b.closesAt) || b.closesAt <= 0) return null;
  return {
    requestId: b.requestId, closesAt: b.closesAt,
    ...(isNpsScore(b.score) ? { score: b.score } : {}),
    ...(typeof b.comment === "string" && b.comment ? { comment: b.comment } : {}),
  };
}

/** "open" (can be answered or changed) or "closed" (read-only from `closesAt` on). */
export const npsPhase = (block: Pick<GiovNpsBlock, "closesAt">, now: number): "open" | "closed" => (now < block.closesAt ? "open" : "closed");

/** What a failed answer means for the card: read-only (closed, or no such survey), or a message to retry. */
export const npsFailure = (code: string): "closed" | "retry" =>
  code === "nps_closed" || code === "request_not_found" ? "closed" : "retry";

/** Puts the answer and the new deadline on the card an answer names. */
export function patchNps(messages: GiovMessage[], answer: GiovNpsResult): GiovMessage[] {
  let changed = false;
  const next = messages.map((message) => {
    if (message.nps?.requestId !== answer.requestId) return message;
    changed = true;
    const { score: _s, comment: _c, ...rest } = message.nps;
    return { ...message, nps: { ...rest, closesAt: answer.closesAt, score: answer.score, ...(answer.comment ? { comment: answer.comment } : {}) } };
  });
  return changed ? next : messages;
}

/** Makes one card read-only now (the server refused the answer as closed). */
export function markNpsClosed(messages: GiovMessage[], requestId: string, now = Date.now()): GiovMessage[] {
  return messages.map((message) =>
    message.nps?.requestId === requestId ? { ...message, nps: { ...message.nps, closesAt: Math.min(message.nps.closesAt, now) } } : message);
}

export function parseNpsResult(body: unknown, fallbackRequestId?: string): GiovNpsResult | null {
  const b = obj(body);
  const requestId = typeof b.requestId === "string" ? b.requestId : fallbackRequestId;
  if (!requestId || !isNpsScore(b.score) || typeof b.closesAt !== "number" || !Number.isFinite(b.closesAt)) return null;
  return {
    requestId, score: b.score, closesAt: b.closesAt,
    ...(typeof b.comment === "string" && b.comment ? { comment: b.comment } : {}),
    ...(typeof b.answeredAt === "number" ? { answeredAt: b.answeredAt } : {}),
  };
}

export function validateNps(score: number, comment?: string): void {
  if (!isNpsScore(score)) throw new GiovChatError("invalid_nps", "The score must be a whole number from 0 to 10.");
  if (comment && comment.trim().length > MAX_NPS_COMMENT) throw new GiovChatError("invalid_nps", "The comment is too long.");
}
