import type { GiovMessage } from "./types";
import { parseRatingBlock } from "./rating";
import { parseNpsBlock } from "./nps";
import { parseAttachments } from "./attachments";
import { safeImageUrl } from "./identity";

export function object(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

/**
 * A message from a socket frame (camelCase) or a history row (snake_case). The server stores the
 * visitor's role as "user". Sender identity is kept for agents only, and the AI identity wins over
 * "automated" (AI replies carry both flags).
 */
export function parseMessage(value: unknown): GiovMessage | null {
  const m = object(value);
  const role = m.role === "user" ? "visitor" : m.role;
  const createdAt = m.createdAt ?? m.created_at;
  if (typeof m.id !== "string" || !m.id || (role !== "agent" && role !== "visitor") ||
      typeof m.content !== "string" || typeof createdAt !== "number" || !Number.isFinite(createdAt)) return null;
  // camelCase first; the snake_case history fields are deprecated aliases (protocol v1).
  const isBot = role === "agent" && (typeof m.isBot === "boolean" ? m.isBot : m.is_bot === 1);
  const isAutomated = role === "agent" && (typeof m.isAutomated === "boolean" ? m.isAutomated : m.is_automated === 1);
  const human = role === "agent" && !isBot && !isAutomated;
  const attachments = parseAttachments(m.attachmentId ?? m.attachment_id, m.attachmentPreviews ?? m.attachment_previews);
  // Unknown block types are ignored (protocol versioning); only the rating card is drawn.
  const rating = Array.isArray(m.blocks) ? m.blocks.map(parseRatingBlock).find((block) => block !== null) : undefined;
  const nps = Array.isArray(m.blocks) ? m.blocks.map(parseNpsBlock).find((block) => block !== null) : undefined;
  return {
    id: m.id, role, content: m.content, createdAt, isBot, isAutomated,
    senderName: role === "agent" && typeof m.senderName === "string" ? m.senderName : undefined,
    ...(human && safeImageUrl(m.senderAvatar) ? { senderAvatar: safeImageUrl(m.senderAvatar) } : {}),
    ...(attachments.length ? { attachments } : {}),
    ...(rating ? { rating } : {}),
    ...(nps ? { nps } : {}),
    ...(isBot && (m.feedback === "up" || m.feedback === "down") ? { feedback: m.feedback } : {}),
  };
}
