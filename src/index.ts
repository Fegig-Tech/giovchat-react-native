// Public types
export type {
  GiovChatContact,
  GiovChatSession,
  GiovChatSessionStorage,
  GiovChatConnectionStatus,
  GiovMessage,
  GiovWidgetConfig,
  MessageHandler,
  RequestUserInfo,
  StatusHandler,
} from "./types";

// Advanced / headless usage
export {
  ChatClient,
  createConversation,
  DEFAULT_BASE_URL,
  fetchWidgetConfig,
  fetchConversationHistory,
  PUSH_TOKEN_PATH,
  SDK_VERSION,
  UPLOAD_TIMEOUT_MS,
  unregisterPushToken,
} from "./client";
export type {
  ChatClientOptions,
  GiovConversationHistory,
  GiovPushOptions,
  GiovPushPlatform,
  GiovPushRegistration,
  GiovStreamEvent,
  GiovUploadResult,
} from "./client";
export { Outbox, ACK_TIMEOUT_MS, MAX_SEND_FAILURES, MAX_MESSAGE_CHARS, clampMessage } from "./outbox";
export type { OutboxEntry, OutboxState } from "./outbox";
export { parseChatMarkdown, parseInline, plainText } from "./markdown";
export type { Block as ChatMarkdownBlock, InlineNode as ChatMarkdownInline } from "./markdown";
export { headerIdentity, messageSenderLabel, reduceAgentTyping } from "./identity";
export type { HeaderIdentity, HeaderIdentityKind, AgentTypingState } from "./identity";
export {
  DEFAULT_ATTACHMENT_POLICY,
  MAX_ATTACHED_FILES,
  SUPPORTED_ATTACHMENT_TYPES,
  normalizeAttachmentPolicy,
  validateAttachments,
} from "./attachments";
export type {
  GiovAttachment,
  GiovAttachmentPolicy,
  GiovAttachmentPreview,
  GiovChatAttachmentPicker,
  GiovChatPickedFile,
} from "./attachments";

// Main component
export { GiovChat } from "./GiovChat";
export type { GiovChatProps, GiovChatHandle } from "./GiovChat";
export { useGiovChatUnreadCount } from "./unread";
export { GIOVCHAT_STRINGS, resolveLocale, resolveStrings } from "./i18n";
export type { GiovChatLocale, GiovChatStrings } from "./i18n";
export { GiovChatError } from "./errors";
export type { GiovChatErrorCode } from "./errors";
export type {
  GiovChatStyleOverrides,
  GiovChatTextStyle,
  GiovChatBackgroundStyle,
} from "./styleOverrides";
