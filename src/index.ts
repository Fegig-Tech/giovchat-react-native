// Public types
export type {
  GiovChatContact,
  GiovChatSession,
  GiovChatSessionStorage,
  GiovChatConnectionStatus,
  GiovAnswerFeedback,
  GiovFeedbackValue,
  GiovMessage,
  GiovRatingBlock,
  GiovNpsBlock,
  GiovNpsResult,
  GiovRatingRequest,
  GiovRatingResult,
  GiovRatingScore,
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
  GiovConversationState,
  GiovPushOptions,
  GiovPushPlatform,
  GiovPushRegistration,
  GiovStreamEvent,
  GiovUploadResult,
} from "./client";
export { Outbox, ACK_TIMEOUT_MS, MAX_SEND_FAILURES, MAX_MESSAGE_CHARS, clampMessage, isOverLimit } from "./outbox";
export { createBuiltInPicker, pickerKinds, type PickerModules } from "./builtInPicker";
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
export { useGiovRating } from "./ratingStore";
export type { GiovRatingController } from "./ratingStore";
export { MAX_FEEDBACK_REASON, MAX_RATING_COMMENT, nextFeedback, parseRatingFrame, patchRating, pendingRatingRequest, ratingPhase, supersedeRatings } from "./rating";
export type { GiovRatingFrame } from "./rating";
export { RatingCard, AnswerFeedback } from "./components/RatingCard";
export { NpsCard } from "./components/NpsCard";
export type { NpsCardProps, NpsFn } from "./components/NpsCard";
export { parseNpsBlock, npsPhase, npsFailure, patchNps } from "./nps";
export type { RatingCardProps, RateFn, VoteFn } from "./components/RatingCard";
export { GiovChatError } from "./errors";
export type { GiovChatErrorCode } from "./errors";
export { GiovBranding } from "./components/Branding";
export type { GiovBrandingProps } from "./components/Branding";
export { FOOTER_MIN_CONTRAST } from "./brandingStyle";
export type { GiovChatBrandingStyle } from "./brandingStyle";
export type {
  GiovChatStyleOverrides,
  GiovChatTextStyle,
  GiovChatBackgroundStyle,
} from "./styleOverrides";
