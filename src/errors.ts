export type GiovChatErrorCode =
  | "network" | "timeout" | "invalid_response" | "invalid_session" | "conversation_closed"
  | "connection_failed" | "disconnected" | "send_failed" | "upload_failed" | "workspace_busy" | "storage" | "server"
  /** `401 invalid_user_hash`: the workspace requires a signed identity and `userHash` is wrong or missing. */
  | "identity_rejected"
  /** `429 rate_limited`: wait `retryAfterSeconds` before trying again. */
  | "rate_limited"
  /** Ratings and answer feedback (docs/protocol, "Conversation ratings"). `unsupported`: the server has no such routes. */
  | "unsupported" | "invalid_rating" | "invalid_feedback" | "request_not_found" | "message_not_found"
  | "request_replaced" | "rating_closed" | "too_many_changes"
  /** The NPS survey: `invalid_nps` (400), `nps_closed` (409); a missing card is `request_not_found`. */
  | "invalid_nps" | "nps_closed";

export class GiovChatError extends Error {
  constructor(
    public readonly code: GiovChatErrorCode,
    message: string,
    public readonly status?: number,
    /** From `Retry-After` on `429` and `503` answers, in seconds. */
    public readonly retryAfterSeconds?: number,
  ) {
    super(message);
    this.name = "GiovChatError";
  }
}

export function chatError(error: unknown): GiovChatError {
  return error instanceof GiovChatError ? error : new GiovChatError("network", "Unable to reach chat. Please try again.");
}

/** `Retry-After` in seconds (the protocol never sends a date); undefined when absent or malformed. */
export function retryAfterSeconds(value: string | null | undefined): number | undefined {
  const seconds = Number(value?.trim());
  return value?.trim() && Number.isFinite(seconds) && seconds >= 0 ? Math.min(seconds, 3600) : undefined;
}
