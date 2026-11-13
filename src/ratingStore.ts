import { useSyncExternalStore } from "react";
import { GiovChatError } from "./errors";
import type { GiovFeedbackValue, GiovRatingRequest, GiovRatingResult } from "./types";

/**
 * What `useGiovRating` returns: the rating card the visitor can answer now, and the calls to answer it
 * or to open the built-in rating sheet. Each mounted `GiovChat` publishes its own entry under its tenant key.
 */
export interface GiovRatingController {
  /** The open rating card (answered or not) or null: nothing to rate right now. */
  request: GiovRatingRequest | null;
  /** False once the server turned out not to take ratings (an older server): hide your own controls. */
  supported: boolean;
  /** Rates the conversation; see `GiovChatHandle.submitRating`. */
  submit(score: number, options?: { comment?: string; requestId?: string }): Promise<GiovRatingResult>;
  /** Thumbs on a GiovBot answer; see `GiovChatHandle.submitAnswerFeedback`. */
  submitFeedback(messageId: string, value: GiovFeedbackValue, options?: { reason?: string }): Promise<void>;
  /** Opens the built-in rating sheet for the open card; false when there is none. */
  show(): boolean;
}

const unavailable = () => Promise.reject(new GiovChatError("disconnected", "No chat is mounted."));
const NONE: GiovRatingController = { request: null, supported: true, submit: unavailable, submitFeedback: unavailable, show: () => false };

const entries = new Map<symbol, { tenantKey: string; value: GiovRatingController }>();
const listeners = new Set<() => void>();
const notify = () => { for (const listener of listeners) { try { listener(); } catch { /* Isolated. */ } } };

export function publishRating(owner: symbol, tenantKey: string, value: GiovRatingController): void {
  entries.set(owner, { tenantKey, value });
  notify();
}

export function forgetRating(owner: symbol): void {
  if (entries.delete(owner)) notify();
}

export function readRating(tenantKey?: string): GiovRatingController {
  let found: GiovRatingController | null = null;
  for (const entry of entries.values()) {
    if (tenantKey && entry.tenantKey !== tenantKey) continue;
    // The first mounted chat with a card wins; otherwise the first chat.
    if (entry.value.request) return entry.value;
    found ??= entry.value;
  }
  return found ?? NONE;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/**
 * Conversation rating for a host that draws its own prompt (turn the built-in card off with
 * `ratingCard={false}`), or wants a button that opens the built-in sheet. Needs a mounted `GiovChat`.
 *
 * ```tsx
 * const rating = useGiovRating();
 * if (rating.request && !rating.request.answered) return <Button title="Rate us" onPress={rating.show} />;
 * ```
 */
export function useGiovRating(tenantKey?: string): GiovRatingController {
  return useSyncExternalStore(subscribe, () => readRating(tenantKey), () => NONE);
}
