import { useSyncExternalStore } from "react";

/**
 * Unread agent replies per mounted chat, so any screen can show a badge without a provider. Each
 * `GiovChat` publishes its own count under its tenant key; the hook sums them (normally one).
 */
const counts = new Map<symbol, { tenantKey: string; count: number }>();
const listeners = new Set<() => void>();
const notify = () => { for (const listener of listeners) { try { listener(); } catch { /* Isolated. */ } } };

export function publishUnreadCount(owner: symbol, tenantKey: string, count: number): void {
  const current = counts.get(owner);
  if (current && current.tenantKey === tenantKey && current.count === count) return;
  counts.set(owner, { tenantKey, count });
  notify();
}

export function forgetUnreadCount(owner: symbol): void {
  if (counts.delete(owner)) notify();
}

export function readUnreadCount(tenantKey?: string): number {
  let total = 0;
  for (const entry of counts.values()) if (!tenantKey || entry.tenantKey === tenantKey) total += entry.count;
  return total;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/**
 * Agent replies the visitor has not seen because the chat was closed. Counts only while a mounted
 * `GiovChat` stays connected when hidden (`keepConnected`); opening the chat clears it.
 */
export function useGiovChatUnreadCount(tenantKey?: string): number {
  return useSyncExternalStore(subscribe, () => readUnreadCount(tenantKey), () => 0);
}
