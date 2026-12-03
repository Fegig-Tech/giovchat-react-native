/**
 * Attachments, as the web widget handles them (apps/widget-web/src/lib/attachment-policy.ts,
 * attachment-preview.ts and attachment-access.ts): the agent's policy decides what a visitor may
 * send, previews arrive from the network and are validated field by field, and downloads carry a
 * narrow per-conversation access token. Pure: no React or native modules.
 */

/** A file the host's picker returned. `uri` is what React Native's FormData uploads (file://, content://). */
export interface GiovChatPickedFile {
  uri: string;
  name: string;
  /** MIME type, e.g. "image/jpeg". Files without one are rejected by the policy check. */
  type: string;
  /** Bytes, when the picker knows it; the server enforces the limit either way. */
  size?: number;
  /** Image dimensions, when the picker knows them; used for the placeholder box. */
  width?: number;
  height?: number;
  /**
   * Optional low-resolution placeholder, `data:image/jpeg;base64,…` (or webp) under 6,000 characters,
   * e.g. from expo-image-manipulator. With width and height it is stored, so every viewer sees the
   * image's shape before it loads. Without it the image simply loads in place.
   */
  thumbnail?: string;
}

/**
 * Supplied by the host app to enable attachments: open the platform's picker and return what the
 * visitor chose (an empty array when they cancel). The SDK ships no native modules; see the README
 * for expo-document-picker, expo-image-picker and react-native-document-picker adapters.
 */
export interface GiovChatAttachmentPicker {
  pick(options: { allowedTypes: string[]; maxFiles: number; maxSizeMb: number }): Promise<GiovChatPickedFile[]>;
  /** Optional: false when this picker cannot serve any of the allowed types, so the chat draws no dead attach button. */
  serves?(allowedTypes: string[]): boolean;
  /**
   * Optional: the chat is done with a picked file (it was refused, removed from the message, or sent), so a picker that
   * copied it (a cache copy) can delete the copy. Never throws.
   */
  release?(file: GiovChatPickedFile): void | Promise<void>;
}

export type GiovAttachmentPreview = { thumb?: string; width?: number; height?: number };
export interface GiovAttachment {
  url: string;
  /** Empty when the server did not say; the UI then names it by type. */
  filename: string;
  preview?: GiovAttachmentPreview;
  /** Known only for files sent from this device. */
  contentType?: string;
}

export interface GiovAttachmentPolicy {
  enabled: boolean;
  allowedTypes: string[];
  maxSizeMb: number;
}

// The visitor upload endpoint accepts this bounded set; a wildcard cannot enable other types.
export const SUPPORTED_ATTACHMENT_TYPES = [
  "image/jpeg", "image/png", "image/gif", "image/webp", "application/pdf", "text/plain", "text/csv",
  "application/msword", "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.ms-powerpoint", "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  "audio/mpeg", "audio/mp4", "audio/ogg", "audio/webm", "audio/wav",
];

const LEGACY_IMAGE_TYPES = SUPPORTED_ATTACHMENT_TYPES.filter((type) => type.startsWith("image/"));
/** Without a published agent policy, visitors may send images (the widget's default). */
export const DEFAULT_ATTACHMENT_POLICY: GiovAttachmentPolicy = { enabled: true, allowedTypes: LEGACY_IMAGE_TYPES, maxSizeMb: 10 };
export const MAX_ATTACHED_FILES = 5;

export function normalizeAttachmentPolicy(value: unknown): GiovAttachmentPolicy | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const raw = value as Record<string, unknown>;
  const patterns = Array.isArray(raw.allowedTypes)
    ? raw.allowedTypes.filter((type): type is string => typeof type === "string").map((type) => type.toLowerCase())
    : LEGACY_IMAGE_TYPES;
  return {
    enabled: raw.enabled !== false,
    allowedTypes: SUPPORTED_ATTACHMENT_TYPES.filter((type) => patterns.some((pattern) =>
      pattern === "*" || pattern === type || (pattern.endsWith("/*") && type.startsWith(pattern.slice(0, -1))),
    )),
    maxSizeMb: typeof raw.maxSizeMb === "number" && Number.isFinite(raw.maxSizeMb)
      ? Math.max(0.1, Math.min(10, raw.maxSizeMb)) : 10,
  };
}

export type AttachmentProblem =
  | { kind: "disabled" }
  | { kind: "type"; name: string }
  | { kind: "size"; name: string; maxSizeMb: number }
  | { kind: "count"; max: number };

/** The picker's files checked against the policy; the server remains authoritative. */
export function validateAttachments<T extends { name: string; type: string; size?: number }>(
  files: T[], existingCount = 0, policy: GiovAttachmentPolicy = DEFAULT_ATTACHMENT_POLICY,
): { accepted: T[]; problems: AttachmentProblem[] } {
  if (!policy.enabled) return { accepted: [], problems: files.length ? [{ kind: "disabled" }] : [] };
  const accepted: T[] = [];
  const problems: AttachmentProblem[] = [];
  const capacity = Math.max(0, MAX_ATTACHED_FILES - existingCount);
  for (const file of files) {
    if (!policy.allowedTypes.includes(String(file.type).toLowerCase())) problems.push({ kind: "type", name: file.name });
    else if (typeof file.size === "number" && file.size > policy.maxSizeMb * 1024 * 1024) problems.push({ kind: "size", name: file.name, maxSizeMb: policy.maxSizeMb });
    else if (accepted.length >= capacity) { if (!problems.some((problem) => problem.kind === "count")) problems.push({ kind: "count", max: MAX_ATTACHED_FILES }); }
    else accepted.push(file);
  }
  return { accepted, problems };
}

const MAX_THUMB_LENGTH = 6000;
const THUMB_PATTERN = /^data:image\/(jpeg|webp);base64,[A-Za-z0-9+/=]+$/;
const dimension = (value: unknown): number => typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0;

/** Keeps only the parts of an untrusted preview that are safe to render. */
export function sanitizePreview(value: unknown): GiovAttachmentPreview | undefined {
  if (!value || typeof value !== "object") return undefined;
  const raw = value as Record<string, unknown>;
  const preview: GiovAttachmentPreview = {};
  if (typeof raw.thumb === "string" && raw.thumb.length <= MAX_THUMB_LENGTH && THUMB_PATTERN.test(raw.thumb)) preview.thumb = raw.thumb;
  const width = dimension(raw.width), height = dimension(raw.height);
  // An aspect ratio needs both sides, so a lone dimension is dropped.
  if (width && height) { preview.width = width; preview.height = height; }
  return preview.thumb || preview.width ? preview : undefined;
}

/**
 * `attachmentId` is a JSON-encoded array of URLs (the socket and history both send it that way).
 * `previews` is a real array aligned with it by index; anything else means no previews.
 */
export function parseAttachments(attachmentId: unknown, previews?: unknown): GiovAttachment[] {
  if (!attachmentId || typeof attachmentId !== "string") return [];
  try {
    const urls = JSON.parse(attachmentId) as unknown;
    if (!Array.isArray(urls)) return [];
    const list: unknown[] = Array.isArray(previews) ? previews : [];
    return urls.filter((url): url is string => typeof url === "string" && url.length > 0).map((url, index) => {
      const preview = sanitizePreview(list[index]);
      return preview ? { url, filename: "", preview } : { url, filename: "" };
    });
  } catch {
    return [];
  }
}

/** Mirrors the widget's attachment image cap. */
export const MAX_IMAGE_WIDTH = 200;
export const MAX_IMAGE_HEIGHT = 150;

/** Display box for an image, scaled down (never up) to fit the cap. */
export function previewBoxSize(preview: GiovAttachmentPreview | undefined, maxWidth = MAX_IMAGE_WIDTH, maxHeight = MAX_IMAGE_HEIGHT) {
  if (!preview?.width || !preview.height) return null;
  const scale = Math.min(1, maxWidth / preview.width, maxHeight / preview.height);
  return { width: Math.max(1, Math.round(preview.width * scale)), height: Math.max(1, Math.round(preview.height * scale)) };
}

const IMAGE_EXTENSION = /\.(jpe?g|png|gif|webp)$/i;
/** Images render inline; everything else is a file row. */
export function isImageAttachment(attachment: Pick<GiovAttachment, "url" | "contentType" | "preview">): boolean {
  if (attachment.contentType) return attachment.contentType.startsWith("image/");
  if (attachment.preview) return true;
  try { return IMAGE_EXTENSION.test(decodeURIComponent(new URL(attachment.url).pathname)); } catch { return IMAGE_EXTENSION.test(attachment.url); }
}

/** A readable name for a file row: the known filename, else the last path segment of the URL. */
export function attachmentName(attachment: Pick<GiovAttachment, "url" | "filename">): string {
  if (attachment.filename) return attachment.filename;
  try {
    const last = decodeURIComponent(new URL(attachment.url).pathname).split("/").filter(Boolean).pop();
    return last || "";
  } catch {
    return "";
  }
}

/**
 * Narrow credential for downloading the attachments of one conversation; the server keeps it the
 * same for hours, so a URL built with it stays stable and images can be cached. Milliseconds.
 */
export type AttachmentAccess = { token: string; expiresAt: number };
const ACCESS_TOKEN = /^[A-Za-z0-9._-]{16,256}$/;
/** Stop using a token this long before it expires, so a download never starts with a dying one. */
export const ATTACHMENT_ACCESS_MARGIN_MS = 5 * 60 * 1000;

export function parseAttachmentAccess(value: unknown): AttachmentAccess | null {
  const { token, expiresAt } = (value ?? {}) as { token?: unknown; expiresAt?: unknown };
  return typeof token === "string" && ACCESS_TOKEN.test(token) && typeof expiresAt === "number" && Number.isFinite(expiresAt)
    ? { token, expiresAt } : null;
}

export function usableAttachmentToken(access: AttachmentAccess | null | undefined, now: number): string | undefined {
  return access && access.expiresAt - now > ATTACHMENT_ACCESS_MARGIN_MS ? access.token : undefined;
}

/** Keeps the stored value unless the response carried one that expires no earlier. */
export function newerAttachmentAccess(current: AttachmentAccess | null, incoming: AttachmentAccess | null): AttachmentAccess | null {
  return incoming && !(current && current.expiresAt > incoming.expiresAt) ? incoming : current;
}

/** Adds exactly one credential: `at` when an access token is usable, else the visitor token, else nothing. */
export function attachmentDisplayUrl(url: string, accessToken?: string | null, visitorToken?: string | null): string {
  const credential = accessToken ? `at=${accessToken}` : visitorToken ? `token=${encodeURIComponent(visitorToken)}` : "";
  return credential ? `${url}${url.includes("?") ? "&" : "?"}${credential}` : url;
}

/** The preview the upload can carry: all three fields or none, as the server requires. */
export function uploadPreview(file: GiovChatPickedFile): Required<GiovAttachmentPreview> | null {
  if (!file.type.startsWith("image/")) return null;
  const preview = sanitizePreview({ thumb: file.thumbnail, width: file.width, height: file.height });
  return preview?.thumb && preview.width && preview.height ? { thumb: preview.thumb, width: preview.width, height: preview.height } : null;
}

/** React Native's FormData takes `{ uri, name, type }` for a file part; the preview fields are optional extras. */
export function buildUploadForm(file: GiovChatPickedFile): FormData {
  const form = new FormData();
  form.append("file", { uri: file.uri, name: file.name || "file", type: file.type } as unknown as Blob);
  const preview = uploadPreview(file);
  if (preview) {
    form.append("thumbnail", preview.thumb);
    form.append("width", String(Math.round(preview.width)));
    form.append("height", String(Math.round(preview.height)));
  }
  return form;
}
