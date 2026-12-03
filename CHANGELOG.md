# Changelog

## [Unreleased]

## [0.4.0] - 2026-12-03

### Added

- **NPS survey card:** the `nps` message block ("How likely are you to recommend us?", sent after a conversation is closed) is drawn as a card with the scale 0 to 10 and an optional comment (1,000 characters), answered with `POST /conversations/{id}/nps`. The answer shows at once and is rolled back with a message when it fails; the card then shows "Thanks · n/10" and can be changed for 24 hours after the first answer; it is read-only past `closesAt` (7 days to answer) or when the server answers `nps_closed` or `request_not_found`. The scale is a radio group with accessible labels ("7 out of 10"), in the five shipped languages. `ratingCard={false}` also turns it off. New `NpsCard`, `ChatClient.submitNps`, `GiovChatError` codes `invalid_nps` and `nps_closed`, strings `npsScale`, `npsLow`, `npsHigh`, `npsClosed`, `npsScore`, `npsThanks`.
- **Built-in attachment picker:** with no `attachmentPicker`, the chat now uses `expo-image-picker` and `expo-document-picker` (or `@react-native-documents/picker`) when the app has them. They are optional and not bundled; without them the attach button stays hidden as before. `attachmentPicker={null}` turns attachments off.
- **Message-length warning:** a message over 2,000 characters now shows "Message is too long. Keep it under 2000 characters." under the composer (announced to screen readers, in the five shipped languages) and Send waits until it fits. Exported `isOverLimit`, `createBuiltInPicker` and `pickerKinds`. New strings `messageTooLong` and `cancel`.

### Changed

- Source-compatible: `GiovChatAttachmentPicker` gains two optional methods, `serves` and `release`; `ErrorCode` (`GiovChatError.code`) gains `invalid_nps` and `nps_closed` (an exhaustive `switch` over the codes needs two more cases); `GiovMessage` gains `nps`.
- A long paste is no longer cut to 2,000 characters; it is kept whole and flagged instead (`clampMessage` remains exported).

- The npm page (`homepage`) and the README link to this SDK's install guide,
  [giovchat.app/docs/mobile/react-native](https://giovchat.app/docs/mobile/react-native).

## [0.3.0] - 2026-11-13

### Added

- **Footer follows your style:** `styleOverrides.branding` (`fontFamily`, `color`, `brandColor`, `backgroundColor`) and the top-level `fontFamily` now apply to the "Powered by GiovChat" footer. It stays on (only the plan's `showBranding: false` removes it); its layout, size and text stay fixed. Colours must be opaque hex/`rgb()` values with at least 4.5:1 contrast against the footer background; transparent, named or low-contrast colours fall back to the default for that property, with a warning in development.
- **`<GiovBranding />`:** a drop-in footer for custom UIs built on `ChatClient`. It reads `showBranding` (prop, or fetched from `tenantKey`) and the same style overrides. Starter and Pro workspaces are asked to show it.
- **Immediate close and reopen:** the `conversation_state` socket frame's `status` (`open` or `closed`, sent on close and reopen) switches the chat to the read-only view with **Start a new conversation**, or back to the normal composer, without waiting for the next history catch-up. Older servers send no `status`: the history's still decides. `ChatClient.onConversationState` exposes the frame. A `rating` frame without `comment` clears the answer's comment.
- README: complete style-override reference and a "Build your own UI" section.
- **Conversation ratings:** the chat draws the rating card ("How did we do?") from the team, GiovBot or the workspace's close-time setting: five faces with accessibility labels, an optional comment (1,000 characters), Send, then Thanks with the chosen face. The visitor can change the answer until the server's `closesAt`; the card is read-only after it, hidden when replaced (by the `rating` socket frame with `state: "replaced"` or by a newer card), and patched live when the answer changes on another device. Server refusals (`rating_closed`, `request_replaced`, `too_many_changes`, `rate_limited`) are handled in the card.
- **Answer feedback:** thumbs up/down under each finished GiovBot answer (not under its rating request), with an optional reason after a thumbs-down; history rows restore the visitor's vote.
- **Public API:** `GiovChatHandle.submitRating`, `submitAnswerFeedback`, `getRatingRequest`, `showRating`; the `useGiovRating()` hook (`request`, `supported`, `submit`, `submitFeedback`, `show`); props `ratingCard`, `answerFeedback`, `onRatingRequested`, `onRatingSubmitted`, `onAnswerFeedback`; `ChatClient.submitRating`, `submitAnswerFeedback`, `onRating`; new `GiovChatError` codes `unsupported`, `invalid_rating`, `invalid_feedback`, `request_not_found`, `message_not_found`, `request_replaced`, `rating_closed`, `too_many_changes`.
- **Strings:** the rating strings in English, French, Spanish, Portuguese and German.
- **Closed conversations:** when the team closes a conversation (history says `closed`, or resume answers 409 and its history can still be read) it stays on screen read-only: the history is visible, a rating card stays answerable until `closesAt` (including an "ask on close" card that arrives after the close), and the composer is replaced by a **Start a new conversation** button (five languages, string `startNewConversation`). Starting a new one clears the closed conversation; the next message creates the new one. `useChatSession` exposes `closed` and `startNew`. If the server refuses the history of a closed conversation, it is forgotten as before. A close is noticed at the next history catch-up (no live close frame exists in the protocol yet).
- Against an older server (404 on the new routes) the thumbs are hidden; unknown blocks and frames are ignored. No native module is needed (Expo Go included).

## [0.2.0]

First public release, published as **`@giovchat/react-native`** (pre-release builds were named `@fegig/giovchat-rn`; replace that name in your imports and dependencies). Parity with the GiovChat web widget, following the Giov visitor protocol v1 (https://giovchat.app/docs). MIT licensed.

### Added

- **Formatted replies:** messages render Chat Markdown (bold, italic, strike, underline, code, lists, quotes, headings, links) with the widget's grammar; only http(s)/mailto links open.
- **Streaming:** GiovBot replies appear as they are written and become the saved reply without being redrawn.
- **Header identity:** the bot's name and avatar while it answers, the teammate's name and photo once a person takes over, otherwise the team. Uses the new `botAvatarUrl` and `attachments` fields of `/widget/config`.
- **Privacy:** a header menu links to `privacyPolicyUrl` from `/widget/config` (https only), else Giov's privacy page, as in the web widget.
- **Outbox:** messages typed offline or while reconnecting are queued and sent in order with stable client message ids, so a resend is never stored twice. Save failures are retried (2 s, 4 s) and then shown as **Not sent · Tap to retry**. A message unanswered for 10 s triggers a reconnect. A message that was not sent can be dropped (**Discard**), e.g. one the server refused.
- **Composer:** text over 2000 characters (UTF-16 units) is cut, never dropped, and never through an emoji; there is no native `maxLength`. `clampMessage` is exported. The composer stays editable while files upload.
- **Catch-up:** history is reloaded after every reconnect and when the app returns to the foreground. When the catch-up fails, messages typed while offline are still sent on the new socket.
- **Typing:** the visitor's typing is sent once per burst and ends after 2.5 s of quiet or on send. A `typing_end` from the other sender (person or GiovBot) does not hide the indicator; `onTyping` passes `isBot` with `typing_end` too.
- **Attachments:** `attachmentPicker` prop (host adapter; see README for Expo and bare examples), the agent's attachment policy, upload progress, image previews, and authenticated downloads with the per-conversation access token.
- **Uploads:** 404 forgets the conversation like a closed one, 401/403 ends the session, 429 is `rate_limited` and 5xx `server` (both with `retryAfterSeconds`), other 4xx `upload_failed`. The whole upload, retry included, gives up after 120 s (`UPLOAD_TIMEOUT_MS`).
- **Images:** links that fall back to the 15-minute visitor token are renewed before it expires (on new messages, at most once a minute, as in the web widget); an image that failed shows "Image unavailable" and loads again when its link changes. `ChatClient.renewVisitorToken()` and `visitorTokenExpiresAt`.
- **Unread count:** `keepConnected`, `onUnreadCountChange` and `useGiovChatUnreadCount()`.
- **Push notifications:** `GiovChatHandle.registerPushToken(token, platform, options?)` and `unregisterPushToken(token)`, also on `ChatClient`, with optional `{ environment, appId, locale }` (type `GiovPushOptions`); pass `environment: "sandbox"` from iOS development builds. The device language (or the `locale` prop) is sent by default. The server's visitor push route is detected once; against a server without it, registration resolves `{ registered: false, reason: "unsupported" }` and makes no further requests.
  - Push requests carry `X-Giov-Client` and renew the visitor token once on 401.
  - The last registered token is registered again when a new conversation starts after the team closed the previous one; `reset()` and `unregisterPushToken()` forget it.
  - `unregisterPushToken` works while the chat is closed or hidden (stored session, fresh visitor token); standalone `unregisterPushToken(baseUrl, tenantKey, session, token)` is exported.
  - A registration made before any conversation exists waits for it and resolves `no_conversation` on unmount, `reset()`, or a refused identity.
- **Interface languages:** English, French, Spanish, Portuguese and German, following the device; `locale` and `strings` props; translated error messages.
- **Theme:** `theme` prop overrides the dashboard setting.
- **Accessibility:** the typing indicator is announced by its label; replies that arrive are announced to screen readers; pre-chat fields are labelled; text on the brand colour is black or white by WCAG contrast, and sender labels, times and the header status keep 4.5:1 on their background.
- **Client marker:** `GET /widget/config` names the SDK (`X-Giov-Client: react-native/0.2.0`), as the protocol specifies.
- **Protocol conformance:** the markdown passes every protocol conformance vector; tests cover the protocol's outbox, reconnect, identity and streaming rules.
- **Headless exports:**
  - `Outbox`, `ChatClient.send`, `onAck`, `onStream`, `onAttachmentAccess`, `sendTyping`, `sendTypingEnd`, `uploadAttachment`, `retryMessage`, `reconnectNow`;
  - `parseChatMarkdown`, `headerIdentity`, `messageSenderLabel`, `reduceAgentTyping`;
  - the attachment policy helpers, `GIOVCHAT_STRINGS`, `resolveStrings` and `resolveLocale`.
- **Message fields** (`GiovMessage`): `senderAvatar`, `attachments`, and local-only `status`, `clientMessageId` and `isStreaming`.
- **History** (`fetchConversationHistory`): also returns `assignedAgentName`, `assignedAgentAvatar` and `attachmentAccess`.
- **Error codes:** `upload_failed`, `workspace_busy` (503: the workspace is at its plan's limit of open conversations), `identity_rejected` (`401 invalid_user_hash`), `rate_limited` (with `GiovChatError.retryAfterSeconds`).
- **Strings:** `discard`, `menu`, `privacyPolicy`, `newMessage` and `imageUnavailable` in every language.

### Changed

- **Package name:** `@giovchat/react-native` (was `@fegig/giovchat-rn`).
- **Conversations start with the visitor's first message** (or the pre-chat form), not when the chat opens, so opening the screen never creates an empty conversation. A stored conversation is still resumed at once. New `ready` phase. Sending the first message, submitting the pre-chat form or returning from the background does not reload the configuration.
- **First connection:** a failed start retries by itself with the protocol backoff while the error shows, as the web widget does (not for `identity_rejected` or `invalid_session`).
- **Closed or deleted conversations are forgotten:** history `status: "closed"`, a `404`, a `409` on resume, or a socket closed with "Conversation deleted". The stored pair is removed and the next message starts a new conversation (0.1 showed an error with "Try again").
- **Dead sessions:** history renews the visitor token once on 401; a session that is still refused (on the catch-up, a reconnect or an upload) ends the chat and forgets the stored session instead of leaving a banner over a dead chat.
- **Session storage key:** the API, workspace, `sessionKey` and `userId` only; a change of name, email or phone keeps the conversation. A session stored by a pre-release build under the older key (which included the contact details) is moved to the new key on first load.
- **Connection rules from the protocol:**
  - the socket URL uses `role=user`;
  - opening gives up after 10 s;
  - a ping every 25 s, and a missing pong after 10 s closes the socket; a socket that stops answering pings (or leaves a message unacknowledged) is dropped at once rather than waiting for the native close;
  - reconnects wait `min(1500 × 2^n, 15000)` ms plus jitter;
  - after each reconnect the history is merged before the outbox is resent.
- **Background:** the socket closes 5 s after the app goes to the background, and iOS `inactive` (Control Centre, system prompts) does not drop it. A quick return catches up on history; a longer one reconnects.
- History reads the camelCase fields first; the snake_case ones are deprecated aliases.
- `ChatClient.sendMessage()` queues while the connection is being restored instead of rejecting with `disconnected`, and no longer gives up after 15 seconds. It rejects when the server refuses the message or `disconnect()` is called first.
- `connect()` keeps messages queued before it, and a second `connect()` while a visitor token is being fetched does not fail with `disconnected`; `disconnect()` keeps unsent messages in the outbox (they go out on the next connection).
- Server error frames are applied to the message they concern instead of failing every pending send; an `error` frame with a code the client does not know fails the oldest message still sending, as the AsyncAPI says.

## [0.1.0]

First release.
