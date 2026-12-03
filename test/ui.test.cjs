const assert = require("node:assert/strict");
const { resolve } = require("node:path");
const { test } = require("node:test");
const { React, act, create, FakeSocket } = require("./setup.cjs");

const { GiovChat } = require(resolve(__dirname, "../src/GiovChat.tsx"));
const { MessageBubble } = require(resolve(__dirname, "../src/components/MessageBubble.tsx"));
const { Header } = require(resolve(__dirname, "../src/components/Header.tsx"));
const { TypingIndicator } = require(resolve(__dirname, "../src/components/TypingIndicator.tsx"));
const { GiovChatStringsContext, GIOVCHAT_STRINGS } = require(resolve(__dirname, "../src/i18n.ts"));
const { useGiovChatUnreadCount, publishUnreadCount, forgetUnreadCount } = require(resolve(__dirname, "../src/unread.ts"));

const flatten = (style) => Array.isArray(style) ? Object.assign({}, ...style.map(flatten)) : style || {};
const texts = (renderer) => renderer.root.findAllByType("Text").map((node) => [].concat(node.props.children).filter((child) => typeof child === "string").join(""));

async function render(element) {
  let renderer;
  await act(async () => { renderer = create(element); });
  return renderer;
}

async function withServer(config, run) {
  const originalFetch = globalThis.fetch;
  const originalSocket = globalThis.WebSocket;
  globalThis.WebSocket = FakeSocket;
  FakeSocket.instances = [];
  globalThis.fetch = async (url) => {
    const path = new URL(String(url)).pathname;
    const body = path === "/widget/config" ? { title: "Acme", theme: "light", primaryColor: "#123456", greetingText: "Hi", ...config }
      : path === "/conversations" ? { conversationId: "c", sessionToken: "c".repeat(64) }
      : path === "/auth/widget-token" ? { token: "t" }
      : path.endsWith("/history") ? { status: "open", messages: [] } : {};
    return { ok: true, status: 200, json: async () => body };
  };
  try { await run(); } finally { globalThis.fetch = originalFetch; globalThis.WebSocket = originalSocket; }
}

async function settle(renderer, condition) {
  for (let i = 0; i < 100 && !condition(); i++) await act(async () => { await new Promise((done) => setTimeout(done, 10)); });
  assert.ok(condition(), "the chat did not settle");
  return renderer;
}

test("the interface follows the locale; the bot answers in the header; attach appears with a picker the policy allows", async () => {
  await withServer({ botEnabled: true, botName: "Atlas", attachments: { enabled: true, allowedTypes: ["image/*"], maxSizeMb: 5 } }, async () => {
    const picker = { pick: async () => [] };
    const widget = await render(React.createElement(GiovChat, { tenantKey: "t", mode: "fullscreen", locale: "fr-FR", attachmentPicker: picker }));
    await settle(widget, () => widget.root.findAllByProps({ accessibilityLabel: "Envoyer le message" }).length === 1);
    assert.ok(texts(widget).includes("Atlas"), "the bot's name is the header title");
    assert.ok(texts(widget).includes("Assistant IA · En ligne"));
    assert.equal(widget.root.findAllByProps({ testID: "giovbot-mark" }).length >= 1, true, "a bot without an avatar shows the GiovBot mark");
    assert.equal(widget.root.findByType("TextInput").props.placeholder, "Écrivez un message…");
    assert.equal(widget.root.findAllByProps({ accessibilityLabel: "Joindre un fichier" }).length, 0, "files wait for a conversation");
    // The first message starts the conversation; then files can follow.
    await act(async () => widget.root.findByType("TextInput").props.onChangeText("Bonjour"));
    await act(async () => { await widget.root.findByProps({ accessibilityLabel: "Envoyer le message" }).props.onPress(); });
    await settle(widget, () => widget.root.findAllByProps({ accessibilityLabel: "Joindre un fichier" }).length === 1);
    await act(async () => widget.unmount());

    const noPicker = await render(React.createElement(GiovChat, { tenantKey: "t", mode: "fullscreen", locale: "en" }));
    await settle(noPicker, () => noPicker.root.findAllByProps({ accessibilityLabel: "Send message" }).length === 1);
    assert.equal(noPicker.root.findAllByProps({ accessibilityLabel: "Attach file" }).length, 0, "no picker, no attach button");
    await act(async () => noPicker.unmount());
  });
  await withServer({ attachments: { enabled: false, allowedTypes: ["*"] } }, async () => {
    const widget = await render(React.createElement(GiovChat, { tenantKey: "t", mode: "fullscreen", locale: "en", attachmentPicker: { pick: async () => [] } }));
    await settle(widget, () => widget.root.findAllByProps({ accessibilityLabel: "Send message" }).length === 1);
    assert.equal(widget.root.findAllByProps({ accessibilityLabel: "Attach file" }).length, 0, "the agent turned attachments off");
    await act(async () => widget.unmount());
  });
});

test("bubbles render Chat Markdown and offer retry on a message that failed to send", async () => {
  let retried = null;
  const bubble = await render(React.createElement(MessageBubble, {
    message: { id: "x", clientMessageId: "x", role: "visitor", content: "a **bold** move", createdAt: 0, status: "failed" },
    primaryColor: "red", dark: false, onRetry: (message) => { retried = message.clientMessageId; },
  }));
  const bold = bubble.root.findAllByType("Text").find((node) => node.props.children === "bold");
  assert.equal(flatten(bold.props.style).fontWeight, "700");
  assert.equal(flatten(bold.props.style).color, "#fff", "every run keeps the bubble's text colour");
  const retry = bubble.root.findByProps({ accessibilityLabel: "Not sent. Tap to retry" });
  await act(async () => retry.props.onPress());
  assert.equal(retried, "x");
  await act(async () => bubble.unmount());

  const sending = await render(React.createElement(MessageBubble, {
    message: { id: "y", role: "visitor", content: "hi", createdAt: 0, status: "sending" }, primaryColor: "red", dark: false,
  }));
  assert.ok(texts(sending).includes("Sending…"));
  await act(async () => sending.unmount());
});

test("a message the server refused can be discarded from the chat", async () => {
  await withServer({}, async () => {
    const widget = await render(React.createElement(GiovChat, { tenantKey: "t", mode: "fullscreen", locale: "en" }));
    await settle(widget, () => widget.root.findAllByProps({ accessibilityLabel: "Send message" }).length === 1);
    await act(async () => widget.root.findByType("TextInput").props.onChangeText("<script>"));
    await act(async () => { await widget.root.findByProps({ accessibilityLabel: "Send message" }).props.onPress(); });
    await settle(widget, () => FakeSocket.last()?.messages().length === 1);
    // invalid_message: no retry can fix it, so the visitor needs a way to drop it.
    await act(async () => FakeSocket.last().receive({ type: "error", error: "invalid_message" }));
    // The list is a host component here, so its rows are rendered from its own renderItem.
    const list = () => widget.root.findByType("FlatList").props;
    await settle(widget, () => list().data.some((message) => message.status === "failed"));
    const row = await render(list().renderItem({ item: list().data.find((message) => message.status === "failed") }));
    await act(async () => row.root.findByProps({ accessibilityLabel: "Discard" }).props.onPress());
    await settle(widget, () => list().data.length === 0);
    await act(async () => row.unmount());
    await act(async () => widget.unmount());
  });
  assert.equal(GIOVCHAT_STRINGS.de.discard, "Verwerfen", "translated like the other SDKs");
});

test("the typing indicator is one accessible element with its label", async () => {
  const indicator = await render(React.createElement(TypingIndicator, { dark: false, isBot: true, botName: "Atlas" }));
  const node = indicator.root.findByProps({ accessibilityLabel: "Atlas is typing" });
  assert.equal(node.props.accessible, true, "iOS reads the label only from an accessible element");
  await act(async () => indicator.unmount());
});

test("attachments render as images with their shape, or as file rows with authenticated links", async () => {
  const bubble = await render(React.createElement(MessageBubble, {
    message: { id: "z", role: "agent", content: "", createdAt: 0, senderName: "Ada", attachments: [
      { url: "https://api.test/conversations/c/attachments/p.png", filename: "", preview: { width: 400, height: 300 } },
      { url: "https://api.test/conversations/c/attachments/report.pdf", filename: "Report.pdf" },
    ] },
    primaryColor: "red", dark: false, resolveAttachmentUrl: (url) => `${url}?at=token`,
  }));
  const images = bubble.root.findAllByType("Image").filter((node) => node.props.source?.uri?.includes("p.png"));
  assert.equal(images[0].props.source.uri, "https://api.test/conversations/c/attachments/p.png?at=token");
  assert.ok(bubble.root.findByProps({ accessibilityLabel: "Open Report.pdf" }));
  await act(async () => bubble.unmount());
});

test("the header and labels take the host's strings", async () => {
  const strings = { ...GIOVCHAT_STRINGS.en, closeChat: "Dismiss", you: "Me" };
  const header = await render(React.createElement(GiovChatStringsContext.Provider, { value: strings },
    React.createElement(Header, { title: "Ada", primaryColor: "#000", onClose() {}, kind: "person", avatarUrl: "https://cdn.test/ada.png" })));
  assert.ok(header.root.findByProps({ accessibilityLabel: "Dismiss" }));
  assert.equal(header.root.findAllByType("Image")[0].props.source.uri, "https://cdn.test/ada.png");
  await act(async () => header.unmount());
});

test("any screen can read the unread count", async () => {
  let seen;
  function Badge() { seen = useGiovChatUnreadCount("t"); return null; }
  const badge = await render(React.createElement(Badge));
  const owner = Symbol("chat");
  await act(async () => publishUnreadCount(owner, "t", 3));
  assert.equal(seen, 3);
  await act(async () => publishUnreadCount(Symbol("other"), "other-tenant", 9));
  assert.equal(seen, 3, "counted per tenant key");
  await act(async () => forgetUnreadCount(owner));
  assert.equal(seen, 0);
  await act(async () => badge.unmount());
});

const { PreChatForm } = require(resolve(__dirname, "../src/components/PreChatForm.tsx"));
const { AttachmentList } = require(resolve(__dirname, "../src/components/Attachments.tsx"));
const { parseColor, contrastRatio } = require(resolve(__dirname, "../src/color.ts"));
const { announcements, opened } = require("./setup.cjs");

const contrast = (a, b) => contrastRatio(parseColor(a), parseColor(b));

test("pre-chat fields are labelled for screen readers", async () => {
  const form = await render(React.createElement(PreChatForm, {
    fields: { firstName: true, lastName: true, email: true, phone: true }, primaryColor: "#123456", dark: false, onSubmit() {},
  }));
  assert.deepEqual(form.root.findAllByType("TextInput").map((input) => input.props.accessibilityLabel),
    ["First name *", "Last name *", "Email *", "Phone *"]);
  await act(async () => form.unmount());
});

test("text on the brand colour is black or white by contrast; labels and times keep 4.5:1 on every bubble", async () => {
  for (const [brand, ink] of [["#ffd400", "#111"], ["#123456", "#fff"], ["#7c3aed", "#fff"], ["#a3e635", "#111"]]) {
    const header = await render(React.createElement(Header, { title: "Acme", subtitle: "Online", primaryColor: brand, onClose() {} }));
    const [title, subtitle] = header.root.findAllByType("Text").filter((node) => ["Acme", "Online"].includes(node.props.children));
    assert.equal(flatten(title.props.style).color, ink, `title on ${brand}`);
    assert.ok(contrast(flatten(subtitle.props.style).color, brand) >= 4.5, `subtitle on ${brand}`);
    await act(async () => header.unmount());

    const bubble = await render(React.createElement(MessageBubble, {
      message: { id: "v", role: "visitor", content: "hello", createdAt: 0 }, primaryColor: brand, dark: false,
    }));
    const [label, , time] = bubble.root.findAllByType("Text").filter((node) => typeof node.props.children === "string");
    assert.equal(flatten(bubble.root.findAllByType("Text").find((node) => node.props.children === "hello").props.style).color, ink);
    for (const quiet of [label, time]) assert.ok(contrast(flatten(quiet.props.style).color, brand) >= 4.5, `label and time on ${brand}`);
    await act(async () => bubble.unmount());
  }
  for (const [dark, background] of [[false, "#f0f0f0"], [true, "#242424"]]) {
    const bubble = await render(React.createElement(MessageBubble, {
      message: { id: "a", role: "agent", content: "hi", createdAt: 0, senderName: "Ada" }, primaryColor: "#123456", dark,
    }));
    const label = bubble.root.findAllByType("Text").find((node) => node.props.children === "Ada");
    assert.ok(contrast(flatten(label.props.style).color, background) >= 4.5, `agent label, dark=${dark}`);
    await act(async () => bubble.unmount());
  }
});

test("a reply that arrives on the socket is announced to screen readers", async () => {
  await withServer({}, async () => {
    const widget = await render(React.createElement(GiovChat, { tenantKey: "t", mode: "fullscreen", locale: "en" }));
    await settle(widget, () => widget.root.findAllByProps({ accessibilityLabel: "Send message" }).length === 1);
    await act(async () => widget.root.findByType("TextInput").props.onChangeText("Hello"));
    await act(async () => { await widget.root.findByProps({ accessibilityLabel: "Send message" }).props.onPress(); });
    await settle(widget, () => FakeSocket.last()?.messages().length === 1);
    const before = announcements.length;
    await act(async () => FakeSocket.last().receive({ id: "r1", role: "agent", content: "**Hello** there, see [docs](https://acme.test)", createdAt: Date.now(), senderName: "Ada" }));
    assert.deepEqual(announcements.slice(before), ["Ada: Hello there, see docs"]);
    await act(async () => widget.unmount());
  });
});

test("long pasted text is kept whole, and typing goes on while a file uploads", async () => {
  let release;
  await withServer({ attachments: { enabled: true, allowedTypes: ["application/pdf"], maxSizeMb: 5 } }, async () => {
    const base = globalThis.fetch;
    globalThis.fetch = (url, init) => String(url).includes("/upload-visitor")
      ? new Promise((done) => { release = () => done({ ok: true, status: 200, json: async () => ({ url: "https://api.test/f/a.pdf" }) }); })
      : base(url, init);
    const picker = { pick: async () => [{ uri: "file:///a.pdf", name: "a.pdf", type: "application/pdf" }] };
    const widget = await render(React.createElement(GiovChat, { tenantKey: "t", mode: "fullscreen", locale: "en", attachmentPicker: picker }));
    await settle(widget, () => widget.root.findAllByProps({ accessibilityLabel: "Send message" }).length === 1);
    const input = () => widget.root.findByType("TextInput");
    assert.equal(input().props.maxLength, undefined, "no native limit that could drop a paste");
    await act(async () => input().props.onChangeText("x".repeat(2500)));
    assert.equal(input().props.value.length, 2500, "a paste is never cut silently");
    await act(async () => input().props.onChangeText(""));

    await act(async () => input().props.onChangeText("first"));
    await act(async () => { await widget.root.findByProps({ accessibilityLabel: "Send message" }).props.onPress(); });
    await settle(widget, () => widget.root.findAllByProps({ accessibilityLabel: "Attach file" }).length === 1);
    await act(async () => { await widget.root.findByProps({ accessibilityLabel: "Attach file" }).props.onPress(); });
    let sending;
    await act(async () => { sending = widget.root.findByProps({ accessibilityLabel: "Send message" }).props.onPress(); });
    await settle(widget, () => typeof release === "function");
    assert.equal(input().props.editable, true, "the visitor can keep typing during the upload");
    assert.equal(widget.root.findByProps({ accessibilityLabel: "Send message" }).props.disabled, true, "only Send waits");
    await act(async () => { release(); await sending; });
    await act(async () => widget.unmount());
  });
});

test("the header menu links to the workspace's privacy policy, else to Giov's, as the web widget does", async () => {
  for (const [url, expected] of [["https://acme.test/privacy", "https://acme.test/privacy"], [undefined, "https://giovchat.app/privacy"]]) {
    const header = await render(React.createElement(Header, { title: "Acme", primaryColor: "#123456", privacyPolicyUrl: url }));
    await act(async () => header.root.findByProps({ accessibilityLabel: "Menu" }).props.onPress());
    await act(async () => header.root.findByProps({ accessibilityLabel: "GDPR and privacy" }).props.onPress());
    assert.equal(opened[opened.length - 1], expected);
    assert.equal(header.root.findAllByProps({ accessibilityLabel: "GDPR and privacy" }).length, 0, "the menu closes");
    await act(async () => header.unmount());
  }
});

test("an image that failed to load says so, and loads again when its link is renewed", async () => {
  const attachment = { url: "https://api.test/f/p.png", filename: "p.png", preview: { width: 40, height: 30 } };
  const element = (token) => React.createElement(AttachmentList, { attachments: [attachment], resolveUrl: (url) => `${url}?token=${token}`, dark: false, textColor: "#111" });
  const list = await render(element("old"));
  const image = () => list.root.findAllByType("Image").find((node) => node.props.onError);
  await act(async () => image().props.onError());
  assert.ok(texts(list).includes("Image unavailable"));
  await act(async () => list.update(element("new")));
  assert.equal(image().props.source.uri, "https://api.test/f/p.png?token=new");
  assert.equal(texts(list).includes("Image unavailable"), false, "the new link is tried");
  await act(async () => list.unmount());
});

test("a paste over 2000 characters is kept whole, warns under the composer, blocks Send and clears when it fits", async () => {
  await withServer({}, async () => {
    const widget = await render(React.createElement(GiovChat, { tenantKey: "t", mode: "fullscreen", locale: "en" }));
    await settle(widget, () => widget.root.findAllByProps({ accessibilityLabel: "Send message" }).length === 1);
    const input = () => widget.root.findByType("TextInput");
    const send = () => widget.root.findByProps({ accessibilityLabel: "Send message" });
    const warning = () => widget.root.findAllByProps({ testID: "giov-too-long" }).filter((node) => typeof node.type === "string");
    await act(async () => input().props.onChangeText("a".repeat(2000)));
    assert.equal(warning().length, 0);
    assert.equal(send().props.disabled, false);
    announcements.length = 0;
    const long = "a".repeat(2500);
    await act(async () => input().props.onChangeText(long));
    assert.equal(input().props.value, long, "the paste is not cut");
    assert.equal(warning().length, 1);
    assert.deepEqual([].concat(warning()[0].props.children), ["Message is too long. Keep it under 2000 characters."]);
    assert.equal(warning()[0].props.accessibilityLiveRegion, undefined, "announced once, not through a live region as well");
    assert.equal(send().props.disabled, true, "Send waits until the message fits");
    assert.equal(announcements.filter((text) => text === "Message is too long. Keep it under 2000 characters.").length, 1, "screen readers hear it once");
    await act(async () => input().props.onChangeText("a".repeat(1500)));
    assert.equal(warning().length, 0, "the warning goes once the message fits");
    assert.equal(send().props.disabled, false);
    await act(async () => widget.unmount());
  });
});
