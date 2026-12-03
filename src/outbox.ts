import { GiovChatError } from "./errors";

/**
 * Visitor messages the server has not acknowledged yet, in the order they were written. Every
 * message keeps one client message id for its whole life, so resending after a dropped socket can
 * never store it twice: the server answers a repeat with the original's ack. Survives reconnects
 * and the app going to the background (the chat hook owns it, the transport only flushes it).
 * Pure: no sockets or timers, so the rules are testable on their own.
 */
export type OutboxState = "queued" | "sending" | "failed";
export interface OutboxEntry {
  clientMessageId: string;
  content: string;
  /** Uploaded attachment URLs this message carries. */
  attachments: string[];
  createdAt: number;
  state: OutboxState;
  /** When it last went out on a socket; 0 while it is waiting for one. */
  sentAt: number;
  /** Times the server said it could not save it. */
  failures: number;
}

/** A sent message with no ack after this long means a dead socket: reconnect and resend. */
export const ACK_TIMEOUT_MS = 10_000;
/** Save failures retried before the visitor is told the message did not send. */
export const MAX_SEND_FAILURES = 3;
export const MAX_MESSAGE_CHARS = 2000;
/** Wait before resending after a save failure: 2 s, 4 s, … */
export const retryDelay = (failures: number) => 2000 * failures;

/** UUID v4 where crypto is available (Hermes ships getRandomValues with most setups), else a unique fallback. */
export function randomClientId(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string; getRandomValues?: (bytes: Uint8Array) => Uint8Array } }).crypto;
  if (c && typeof c.randomUUID === "function") return c.randomUUID();
  if (c && typeof c.getRandomValues === "function") {
    const bytes = c.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6]! & 0x0f) | 0x40;
    bytes[8] = (bytes[8]! & 0x3f) | 0x80;
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }
  return `rn-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 11)}`;
}

export class Outbox {
  private entries = new Map<string, OutboxEntry>();
  private listeners = new Set<() => void>();

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }
  private changed(): void {
    for (const listener of this.listeners) { try { listener(); } catch { /* Listeners cannot break the queue. */ } }
  }

  /** Copies, oldest first. */
  list(): OutboxEntry[] { return [...this.entries.values()].map((entry) => ({ ...entry, attachments: [...entry.attachments] })); }
  get(clientMessageId: string): OutboxEntry | undefined {
    const entry = this.entries.get(clientMessageId);
    return entry && { ...entry, attachments: [...entry.attachments] };
  }
  get size(): number { return this.entries.size; }

  /** Adds a message at the end. Throws when it could never be accepted (empty or too long). */
  enqueue(content: string, attachments: readonly string[] = [], now = Date.now(), clientMessageId = randomClientId()): OutboxEntry {
    if ((!content.trim() && attachments.length === 0) || content.length > MAX_MESSAGE_CHARS) {
      throw new GiovChatError("send_failed", "Messages must contain 1–2000 characters.");
    }
    const entry: OutboxEntry = { clientMessageId, content, attachments: [...attachments], createdAt: now, state: "queued", sentAt: 0, failures: 0 };
    this.entries.set(clientMessageId, entry);
    this.changed();
    return { ...entry, attachments: [...entry.attachments] };
  }

  /** The wire frame; identical every time it is sent. */
  static frame(entry: Pick<OutboxEntry, "clientMessageId" | "content" | "attachments">): string {
    return JSON.stringify({ type: "message", content: entry.content, clientMessageId: entry.clientMessageId,
      ...(entry.attachments.length ? { attachments: entry.attachments } : {}) });
  }

  /** Everything waiting for a socket, in order, marked as sent now. Failed messages wait for `retry`. */
  takeQueued(now = Date.now()): Array<{ clientMessageId: string; frame: string }> {
    const out: Array<{ clientMessageId: string; frame: string }> = [];
    for (const entry of this.entries.values()) {
      if (entry.state !== "queued") continue;
      entry.state = "sending";
      entry.sentAt = now;
      out.push({ clientMessageId: entry.clientMessageId, frame: Outbox.frame(entry) });
    }
    if (out.length) this.changed();
    return out;
  }

  /** The server saved it: the message leaves the queue. Unknown ids (already acknowledged) return null. */
  acknowledge(clientMessageId: string): OutboxEntry | null {
    const entry = this.entries.get(clientMessageId);
    if (!entry) return null;
    this.entries.delete(clientMessageId);
    this.changed();
    return entry;
  }

  /** The server could not save it: wait and resend, or give up after MAX_SEND_FAILURES. */
  rejected(clientMessageId: string): { failed: boolean; retryAfter: number } | null {
    const entry = this.entries.get(clientMessageId);
    if (!entry || entry.state === "failed") return null;
    entry.failures += 1;
    entry.sentAt = 0;
    entry.state = entry.failures >= MAX_SEND_FAILURES ? "failed" : "queued";
    this.changed();
    return { failed: entry.state === "failed", retryAfter: entry.state === "failed" ? 0 : retryDelay(entry.failures) };
  }

  /** A message the server refused outright (invalid content or attachment): no retry can fix it. */
  refuseOldestSending(): OutboxEntry | null {
    for (const entry of this.entries.values()) {
      if (entry.state !== "sending") continue;
      entry.state = "failed";
      entry.sentAt = 0;
      this.changed();
      return { ...entry, attachments: [...entry.attachments] };
    }
    return null;
  }

  /** The socket went away: whatever was on it goes out again on the next one, with the same ids. */
  socketClosed(): void {
    let changed = false;
    for (const entry of this.entries.values()) {
      if (entry.state === "sending") { entry.state = "queued"; entry.sentAt = 0; changed = true; }
    }
    if (changed) this.changed();
  }

  /** True when a message has waited longer than ACK_TIMEOUT_MS on an open socket. */
  stale(now = Date.now()): boolean {
    for (const entry of this.entries.values()) {
      if (entry.state === "sending" && entry.sentAt > 0 && now - entry.sentAt > ACK_TIMEOUT_MS) return true;
    }
    return false;
  }

  /** The visitor asked to try a failed message again: it rejoins the queue in its original place. */
  retry(clientMessageId: string): boolean {
    const entry = this.entries.get(clientMessageId);
    if (!entry || entry.state !== "failed") return false;
    entry.state = "queued";
    entry.failures = 0;
    entry.sentAt = 0;
    this.changed();
    return true;
  }

  remove(clientMessageId: string): boolean {
    const removed = this.entries.delete(clientMessageId);
    if (removed) this.changed();
    return removed;
  }

  clear(): void {
    if (!this.entries.size) return;
    this.entries.clear();
    this.changed();
  }
}

/** Whether the message (as it will be sent, trimmed) is over the server's limit; the composer then warns and cannot send. */
export function isOverLimit(text: string, max = MAX_MESSAGE_CHARS): boolean {
  return text.trim().length > max;
}

/** Composer text cut to MAX_MESSAGE_CHARS UTF-16 units (JavaScript string length), never through a surrogate pair. */
export function clampMessage(text: string, max = MAX_MESSAGE_CHARS): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const last = cut.charCodeAt(cut.length - 1);
  return last >= 0xd800 && last <= 0xdbff ? cut.slice(0, -1) : cut;
}
