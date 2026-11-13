const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { createHash } = require("node:crypto");
const { resolve } = require("node:path");
const Module = require("node:module");
const { test } = require("node:test");
const ts = require("typescript");
const React = require("react");

// Exercise the real components with native primitives replaced by inspectable hosts.
for (const extension of [".ts", ".tsx"]) {
  require.extensions[extension] = (module, filename) => {
    const { outputText } = ts.transpileModule(readFileSync(filename, "utf8"), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
      fileName: filename,
    });
    module._compile(outputText, filename);
  };
}
const flatten = (style) => Array.isArray(style)
  ? Object.assign({}, ...style.map(flatten)) : style || {};
const originalLoad = Module._load;
Module._load = function (id, ...args) {
  // Hoisted workspaces may contain multiple React copies. Use the SDK's copy throughout.
  if (id === "react") return React;
  if (id === "react-native") return {
    View: "View", Text: "Text", Image: "Image", TextInput: "TextInput", TouchableOpacity: "TouchableOpacity",
    ScrollView: "ScrollView", ActivityIndicator: "ActivityIndicator", Modal: "Modal",
    KeyboardAvoidingView: "KeyboardAvoidingView", FlatList: "FlatList",
    StyleSheet: { create: (styles) => styles, hairlineWidth: 1 },
    Platform: { OS: "ios" }, useColorScheme: () => "light",
    Linking: { openURL: async () => {} },
    AppState: { currentState: "active", addEventListener: () => ({ remove() {} }) },
  };
  if (id === "react-native-safe-area-context") return { SafeAreaView: "SafeAreaView" };
  return originalLoad.call(this, id, ...args);
};
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const { act, create } = require("react-test-renderer");

const { resolveStyleOverrides } = require("../src/styleOverrides.ts");
const { WidgetStylesContext } = require("../src/components/WidgetStyles.tsx");
const { Branding } = require("../src/components/Branding.tsx");
const { resolveFooterStyle } = require("../src/brandingStyle.ts");
const { Header } = require("../src/components/Header.tsx");
const { MessageBubble } = require("../src/components/MessageBubble.tsx");
const { GreetingBubble } = require("../src/components/GreetingBubble.tsx");
const { TypingIndicator } = require("../src/components/TypingIndicator.tsx");
const { PreChatForm } = require("../src/components/PreChatForm.tsx");
const { GiovChat } = require("../src/GiovChat.tsx");

async function render(element, overrides) {
  let renderer;
  await act(async () => {
    renderer = create(React.createElement(WidgetStylesContext.Provider,
      { value: resolveStyleOverrides(overrides) }, element));
  });
  return renderer;
}
async function dispose(renderer) { await act(async () => renderer.unmount()); }
const textNode = (renderer, text) => renderer.root.findAllByType("Text")
  .find((node) => node.props.children === text);

test("only allowed keys survive untyped overrides; fonts inherit with slot precedence", () => {
  const source = {
    fontFamily: "AppFont", container: { backgroundColor: "#121212", opacity: 0, height: 0 },
    agentText: { color: "#fafafa", fontFamily: "MessageFont", fontWeight: "600", fontSize: 0,
      display: "none", transform: [{ scale: 0 }], position: "absolute" },
    input: { backgroundColor: "#eee", color: "#111", fontStyle: "italic" },
    branding: { display: "none" }, showBranding: false,
  };
  const result = resolveStyleOverrides(source);
  assert.deepEqual(result.container, { backgroundColor: "#121212" });
  assert.deepEqual(result.agentText, { fontFamily: "MessageFont", color: "#fafafa", fontWeight: "600" });
  assert.deepEqual(result.input, { fontFamily: "AppFont", color: "#111", fontStyle: "italic", backgroundColor: "#eee" });
  assert.deepEqual(result.headerTitle, { fontFamily: "AppFont" });
  assert.deepEqual(result.branding, { fontFamily: "AppFont" });
  assert.equal(result.showBranding, undefined);
  assert.equal(source.agentText.fontSize, 0);
});

test("malformed values, registered style IDs and arrays are ignored", () => {
  for (const value of [null, undefined, false, 123, "bad", []]) {
    assert.deepEqual(resolveStyleOverrides(value), resolveStyleOverrides({}));
  }
  const result = resolveStyleOverrides({
    fontFamily: {}, container: 123, header: [{ backgroundColor: "red" }],
    agentText: { fontWeight: "heavy", fontStyle: "bad", color: {}, fontFamily: " " },
    input: { backgroundColor: false },
  });
  assert.deepEqual(result, resolveStyleOverrides({}));
});

test("header and all bubble variants apply approved slots", async () => {
  const overrides = {
    header: { backgroundColor: "#234567" }, headerTitle: { color: "#abcdef" },
    agentBubble: { backgroundColor: "#334455" }, agentText: { color: "#ccddee" },
    visitorBubble: { backgroundColor: "#112233" }, visitorText: { color: "#ffffff" },
  };
  for (const dark of [false, true]) {
    const header = await render(React.createElement(Header, { title: "Support", primaryColor: "red" }), overrides);
    assert.equal(flatten(header.root.findAllByType("View")[0].props.style).backgroundColor, "#234567");
    assert.equal(flatten(textNode(header, "Support").props.style).color, "#abcdef");
    await dispose(header);
    for (const role of ["agent", "visitor"]) {
      const bubble = await render(React.createElement(MessageBubble, {
        message: { id: "1", role, content: "Hello", createdAt: 0 }, primaryColor: "red", dark,
      }), overrides);
      assert.equal(flatten(textNode(bubble, "Hello").props.style).color, overrides[`${role}Text`].color);
      assert.equal(flatten(bubble.root.findAllByType("View")[1].props.style).backgroundColor,
        overrides[`${role}Bubble`].backgroundColor);
      await dispose(bubble);
    }
    for (const component of [GreetingBubble, TypingIndicator]) {
      const bubble = await render(React.createElement(component, { text: "Welcome", dark }), overrides);
      assert.equal(flatten(bubble.root.findAllByType("View")[1].props.style).backgroundColor, "#334455");
      await dispose(bubble);
    }
  }
});

test("form styles preserve layout and disabled behavior", async () => {
  const form = await render(React.createElement(PreChatForm, {
    fields: { email: true }, primaryColor: "red", dark: false, onSubmit() {},
  }), {
    fontFamily: "AppFont", input: { color: "#123456", backgroundColor: "#abcdef", height: 0 },
    button: { backgroundColor: "#234567", opacity: 1 }, label: { color: "#345678" },
  });
  const input = flatten(form.root.findByType("TextInput").props.style);
  assert.equal(input.fontFamily, "AppFont");
  assert.equal(input.color, "#123456");
  assert.equal(input.backgroundColor, "#abcdef");
  assert.equal(input.height, undefined);
  const button = form.root.findByType("TouchableOpacity");
  assert.equal(button.props.disabled, true);
  assert.equal(flatten(button.props.style).opacity, 0.45);
  await dispose(form);
});

test("branding follows the app's font and colours, stays on, and only showBranding=false removes it", async () => {
  for (const value of [undefined, true, null, 0, "false", false]) {
    const brand = await render(React.createElement(Branding, { showBranding: value }), {
      fontFamily: "AppFont", container: { backgroundColor: "transparent" },
      buttonText: { color: "transparent" }, branding: { opacity: 0, display: "none", color: "#111827",
        brandColor: "#1d4ed8", backgroundColor: "#f1f5f9", fontSize: 1 },
    });
    if (value === false) assert.equal(brand.toJSON(), null);
    else {
      assert.equal(flatten(brand.root.findByType("TouchableOpacity").props.style).backgroundColor, "#f1f5f9");
      const [outer, inner] = brand.root.findAllByType("Text");
      assert.equal(flatten(outer.props.style).fontFamily, "AppFont");
      assert.equal(flatten(outer.props.style).color, "#111827");
      assert.equal(flatten(outer.props.style).fontSize, 12);
      assert.equal(flatten(inner.props.style).color, "#1d4ed8");
      assert.equal(flatten(brand.root.findByType("TouchableOpacity").props.style).opacity, undefined);
    }
    await dispose(brand);
  }
});

test("branding colours below 4.5:1, transparent or unreadable fall back to the SDK defaults", async () => {
  const warnings = [];
  const style = (branding) => {
    const r = resolveFooterStyle(branding, (m) => warnings.push(m));
    return r;
  };
  // Default on white: ink and brand pass.
  assert.deepEqual(style(undefined), { color: "#52525b", brandColor: "#7c3aed", backgroundColor: "#ffffff", customBackground: false });
  assert.equal(warnings.length, 0);
  // Low contrast text and brand colour (light grey on white).
  let r = style({ color: "#cccccc", brandColor: "#eeeeee" });
  assert.equal(r.color, "#52525b");
  assert.equal(r.brandColor, "#7c3aed");
  assert.equal(warnings.length, 2);
  // Exactly AA passes; just under fails.
  assert.equal(style({ color: "#767676" }).color, "#767676");
  assert.equal(style({ color: "#777777" }).color, "#52525b");
  // Alpha 0 and any alpha < 1 are ignored, including for the background.
  for (const value of ["transparent", "rgba(0,0,0,0)", "#00000000", "#0000", "rgb(0 0 0 / 0)", "rgba(0, 0, 0, 0.5)", "#000000cc", "rgb(0 0 0 / 50%)"]) {
    assert.equal(style({ color: value }).color, "#52525b", value);
    const background = style({ backgroundColor: value });
    assert.equal(background.backgroundColor, "#ffffff", value);
    assert.equal(background.customBackground, false);
  }
  assert.equal(style({ color: "#000000ff" }).color, "#000000ff");
  assert.equal(style({ color: "rgba(0,0,0,1)" }).color, "rgba(0,0,0,1)");
  // Named colours cannot be checked, so they are ignored.
  assert.equal(style({ color: "black" }).color, "#52525b");
  // Contrast is against the app's background: a dark one rejects the default ink and uses white.
  r = style({ backgroundColor: "#0f172a" });
  assert.equal(r.backgroundColor, "#0f172a");
  assert.equal(r.customBackground, true);
  assert.equal(r.color, "#fff");
  assert.equal(r.brandColor, "#fff");
  r = style({ backgroundColor: "#0f172a", color: "#e2e8f0", brandColor: "#a5b4fc" });
  assert.deepEqual([r.color, r.brandColor], ["#e2e8f0", "#a5b4fc"]);
  // The font passes through, the top-level one included.
  assert.equal(style({ fontFamily: "Brand" }).fontFamily, "Brand");
  assert.equal(resolveStyleOverrides({ fontFamily: "AppFont" }).branding.fontFamily, "AppFont");
  assert.equal(resolveStyleOverrides({ fontFamily: "AppFont", branding: { fontFamily: "Own" } }).branding.fontFamily, "Own");
  // Junk in the slot is dropped.
  assert.deepEqual(resolveStyleOverrides({ branding: { color: 5, display: "none", fontSize: 40, backgroundColor: " " } }).branding, {});
});

test("GiovBranding renders from showBranding or the workspace config and omits when the plan removed it", async () => {
  const { GiovBranding } = require("../src/components/Branding.tsx");
  const originalFetch = globalThis.fetch;
  const text = async (props) => {
    const r = await new Promise(async (done) => {
      let renderer;
      await act(async () => { renderer = create(React.createElement(GiovBranding, props)); });
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 5)); });
      done(renderer);
    });
    const shown = r.root.findAllByProps({ accessibilityLabel: "Powered by GiovChat" }).length;
    const bg = shown ? flatten(r.root.findByType("TouchableOpacity").props.style).backgroundColor : null;
    await dispose(r);
    return { shown, bg };
  };
  try {
    assert.deepEqual(await text({ showBranding: true }), { shown: 1, bg: "#ffffff" });
    assert.equal((await text({ showBranding: false })).shown, 0);
    assert.equal((await text({})).shown, 1);
    assert.equal((await text({ showBranding: true, styleOverrides: { branding: { backgroundColor: "#0f172a" } } })).bg, "#0f172a");
    const config = (showBranding) => async () => ({ ok: true, json: async () => ({ title: "S", theme: "light", primaryColor: "#7c3aed", greetingText: "Hi", showBranding }) });
    globalThis.fetch = config(false);
    assert.equal((await text({ tenantKey: "t" })).shown, 0);
    globalThis.fetch = config(true);
    assert.equal((await text({ tenantKey: "t" })).shown, 1);
    globalThis.fetch = config(undefined);
    assert.equal((await text({ tenantKey: "t" })).shown, 1);
    globalThis.fetch = async () => { throw new Error("offline"); };
    assert.equal((await text({ tenantKey: "t" })).shown, 1);
    globalThis.fetch = config(false);
    assert.equal((await text({ showBranding: true, tenantKey: "t" })).shown, 1);
  } finally { globalThis.fetch = originalFetch; }
});

test("widget uses server branding policy in modal and fullscreen modes", async () => {
  const originalFetch = globalThis.fetch;
  try {
    for (const mode of ["modal", "fullscreen"]) {
      for (const showBranding of [undefined, true, false]) {
        globalThis.fetch = async () => ({ ok: true, json: async () => ({
          title: "Support", theme: "light", primaryColor: "#7c3aed", greetingText: "Hi",
          requestUserInfo: { email: true }, showBranding,
        }) });
        const widget = await render(React.createElement(GiovChat, {
          tenantKey: "test", mode, styleOverrides: { formTitle: { color: "#123456" },
            branding: { display: "none" }, showBranding: false },
        }));
        const branding = widget.root.findAllByProps({ accessibilityLabel: "Powered by GiovChat" });
        assert.equal(branding.length, showBranding === false ? 0 : 1);
        assert.equal(flatten(textNode(widget, "Before we start…").props.style).color, "#123456");
        await dispose(widget);
      }
    }
  } finally { globalThis.fetch = originalFetch; }
});

test("composer overrides apply in active chat and branding survives loading and errors", async () => {
  const { ChatClient } = require("../src/client.ts");
  const originalConnect = ChatClient.prototype.connect;
  const originalFetch = globalThis.fetch;
  let widget;
  try {
    ChatClient.prototype.connect = async function () { for (const callback of this.statusCbs) callback(true); };
    globalThis.fetch = async (url) => ({ ok: true, json: async () => {
      if (url.endsWith("/conversations")) return { conversationId: "test-conversation", sessionToken: "a".repeat(64) };
      if (url.endsWith("/auth/widget-token")) return { token: "test-widget-token" };
      if (url.endsWith("/history")) return { messages: [], status: "open" };
      return { title: "Chat", theme: "dark", primaryColor: "red", greetingText: "Hi", showBranding: true };
    } });
    widget = await render(React.createElement(GiovChat, {
      tenantKey: "test", styleOverrides: {
        input: { color: "#abcdef", backgroundColor: "#123456", opacity: 0 },
        hint: { color: "#778899" }, button: { backgroundColor: "#345678", opacity: 0 },
      },
    }));
    const input = widget.root.findByType("TextInput");
    assert.equal(input.props.editable, true);
    assert.equal(flatten(input.props.style).color, "#abcdef");
    assert.equal(flatten(input.props.style).backgroundColor, "#123456");
    assert.equal(flatten(input.props.style).opacity, undefined);
    assert.equal(input.props.placeholderTextColor, "#778899");
    const send = widget.root.findByProps({ accessibilityLabel: "Send message" });
    assert.equal(flatten(send.props.style).backgroundColor, "#345678");
    assert.equal(flatten(send.props.style).opacity, 0.35);
    await dispose(widget);
    widget = undefined;

    let rejectConfig;
    globalThis.fetch = () => new Promise((_, reject) => { rejectConfig = reject; });
    widget = await render(React.createElement(GiovChat, { tenantKey: "test" }));
    assert.equal(widget.root.findAllByProps({ accessibilityLabel: "Powered by GiovChat" }).length, 1);
    await act(async () => rejectConfig(new Error("offline")));
    assert.equal(widget.root.findAllByProps({ accessibilityLabel: "Retry" }).length, 1);
    assert.equal(widget.root.findAllByProps({ accessibilityLabel: "Powered by GiovChat" }).length, 1);
  } finally {
    if (widget) await dispose(widget);
    ChatClient.prototype.connect = originalConnect;
    globalThis.fetch = originalFetch;
  }
});

test("native AI replies use the compact GiovBot mark and the published bot name", async () => {
  const { giovBotMarkDataUri, giovBotMarkSvgSha256 } = require("../src/brand-assets.ts");
  const nativeMark = Buffer.from(giovBotMarkDataUri.split(",")[1], "base64");
  assert.deepEqual([...nativeMark.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  assert.equal(nativeMark.readUInt32BE(16), 64);
  assert.equal(nativeMark.readUInt32BE(20), 64);
  // fixtures/giovbot.svg is a verbatim copy of the canonical GiovBot artwork.
  const canonicalSvg = readFileSync(resolve(__dirname, "fixtures/giovbot.svg"), "utf8").replace(/\r\n/g, "\n");
  assert.equal(createHash("sha256").update(canonicalSvg).digest("hex"), giovBotMarkSvgSha256,
    "Native asset must be regenerated when the canonical vector artwork changes");
  const bubble = await render(React.createElement(MessageBubble, {
    message: { id: "bot", role: "agent", content: "Order details", createdAt: 0,
      isBot: true, isAutomated: true, senderName: "Automated" },
    primaryColor: "red", dark: false, botName: "Store assistant",
  }));
  assert.ok(textNode(bubble, "Store assistant"));
  assert.equal(textNode(bubble, "Automated"), undefined);
  const logo = bubble.root.findByProps({ testID: "giovbot-mark" });
  assert.match(logo.props.source.uri, /^data:image\/png;base64,/);
  assert.ok(logo.props.source.uri.length < 8 * 1024, "Native logo remains a tiny local asset");
  assert.equal(logo.props.accessible, false);
  assert.equal(flatten(logo.props.style).width, 28);
  await dispose(bubble);
});

test("native bot defaults, ordinary automation, human replies and visitors stay distinct", async () => {
  for (const entry of [
    { role: "agent", isBot: true, isAutomated: true, senderName: "Automated", expected: "GiovBot", logo: true },
    { role: "agent", isAutomated: true, expected: "Automated", logo: false },
    { role: "agent", senderName: "Ada", expected: "Ada", logo: false },
    { role: "visitor", isBot: true, isAutomated: true, expected: "You", logo: false },
  ]) {
    const bubble = await render(React.createElement(MessageBubble, {
      message: { id: "message", content: "Hello", createdAt: 0, ...entry }, primaryColor: "red", dark: true,
    }));
    assert.ok(textNode(bubble, entry.expected));
    assert.equal(bubble.root.findAllByProps({ testID: "giovbot-mark" }).length, entry.logo ? 1 : 0);
    await dispose(bubble);
  }
});

test("native typing uses the AI mark only with explicit server identity", async () => {
  for (const isBot of [true, false, undefined]) {
    const indicator = await render(React.createElement(TypingIndicator, {
      dark: true, isBot, botName: "Store assistant", botEnabled: true,
    }));
    assert.equal(indicator.root.findAllByProps({ testID: "giovbot-mark" }).length, isBot === true ? 1 : 0);
    assert.equal(indicator.root.findAllByProps({ accessibilityLabel: isBot === true
      ? "Store assistant is typing" : "Support team is typing" }).length, 1);
    await dispose(indicator);
  }
});

test("native protocol preserves AI transport flags but role-gates visitor identity", () => {
  const { parseMessage } = require("../src/protocol.ts");
  for (const flags of [{ isBot: true, isAutomated: true }, { is_bot: 1, is_automated: 1 }]) {
    const bot = parseMessage({ id: "bot", role: "agent", content: "AI reply", created_at: 1, ...flags });
    assert.equal(bot.isBot, true);
    assert.equal(bot.isAutomated, true);
    const visitor = parseMessage({ id: "visitor", role: "visitor", content: "Question", created_at: 1,
      senderName: "Automated", ...flags });
    assert.equal(visitor.isBot, false);
    assert.equal(visitor.isAutomated, false);
    assert.equal(visitor.senderName, undefined);
  }
});

test("native transport forwards typed, human and legacy typing without guessing AI", async () => {
  const { ChatClient } = require("../src/client.ts");
  const originalFetch = globalThis.fetch;
  const originalSocket = globalThis.WebSocket;
  let socket;
  class FakeSocket {
    static OPEN = 1;
    readyState = 1;
    constructor() { socket = this; queueMicrotask(() => this.onopen?.()); }
    send() {}
    close() { this.readyState = 3; this.onclose?.(); }
    receive(data) { this.onmessage?.({ data: JSON.stringify(data) }); }
  }
  const client = new ChatClient({ tenantKey: "test", baseUrl: "https://api.example.com" });
  try {
    globalThis.WebSocket = FakeSocket;
    globalThis.fetch = async () => ({ ok: true, json: async () => ({ token: "widget-token" }) });
    const typing = [];
    client.onTyping((active, isBot) => typing.push([active, isBot]));
    await client.connect({ conversationId: "conversation", sessionToken: "a".repeat(64) });
    socket.receive({ type: "typing", role: "agent", isBot: true });
    socket.receive({ type: "typing", role: "agent", isBot: false });
    socket.receive({ type: "typing", role: "agent" });
    socket.receive({ type: "typing", role: "agent", isBot: "true" });
    socket.receive({ type: "typing", role: "visitor", isBot: true });
    socket.receive({ type: "typing_end", role: "agent", isBot: true });
    // typing_end keeps its sender, so a stop from GiovBot does not hide a person typing.
    assert.deepEqual(typing, [[true, true], [true, false], [true, undefined], [true, undefined], [false, true]]);
  } finally {
    client.disconnect();
    globalThis.fetch = originalFetch;
    globalThis.WebSocket = originalSocket;
  }
});

test("native session typing clears only on agent delivery, protocol end or lifecycle exit", async () => {
  const { ChatClient } = require("../src/client.ts");
  const { useChatSession } = require("../src/useChatSession.ts");
  const originalFetch = globalThis.fetch;
  const originalConnect = ChatClient.prototype.connect;
  let client;
  let session;
  let widget;
  function SessionHarness({ visible = true }) {
    session = useChatSession({ tenantKey: "test", baseUrl: "https://api.example.com", visible, scope: "typing" });
    return null;
  }
  try {
    ChatClient.prototype.connect = async function () {
      client = this;
      for (const callback of this.statusCbs) callback(true);
    };
    globalThis.fetch = async (url) => ({ ok: true, json: async () => {
      if (url.endsWith("/conversations")) return { conversationId: "typing", sessionToken: "a".repeat(64) };
      if (url.endsWith("/auth/widget-token")) return { token: "widget-token" };
      if (url.endsWith("/history")) return { messages: [], status: "open" };
      return { title: "Support", theme: "light", primaryColor: "blue", greetingText: "Hi", botEnabled: true };
    } });
    widget = await render(React.createElement(SessionHarness));
    // Protocol v1: the conversation (and its connection) starts with the visitor's first message.
    assert.equal(session.phase, "ready");
    await act(async () => { await session.send("Hello"); });
    for (let i = 0; i < 50 && !client; i++) await act(async () => { await new Promise((done) => setTimeout(done, 10)); });
    const emitTyping = async (active, isBot) => act(async () => {
      for (const callback of client.typingCbs) callback(active, isBot);
    });
    await emitTyping(true, true);
    assert.equal(session.agentTyping, true);
    assert.equal(session.agentTypingIsBot, true);
    await act(async () => {
      for (const callback of client.messageCbs) callback({ id: "visitor", role: "visitor", content: "Question", createdAt: 1 });
    });
    assert.equal(session.agentTyping, true, "Visitor echo must not end AI typing");
    await act(async () => {
      for (const callback of client.messageCbs) callback({ id: "agent", role: "agent", content: "Answer", createdAt: 2,
        isBot: true, isAutomated: true });
    });
    assert.equal(session.agentTyping, false);
    assert.equal(session.agentTypingIsBot, undefined);
    await emitTyping(true, false);
    assert.equal(session.agentTypingIsBot, false);
    await emitTyping(false, false);
    assert.equal(session.agentTyping, false);
    assert.equal(session.agentTypingIsBot, undefined);
    await emitTyping(true, undefined);
    assert.equal(session.agentTyping, true);
    assert.equal(session.agentTypingIsBot, undefined, "Legacy typing is not inferred from botEnabled");
    await act(async () => { for (const callback of client.statusCbs) callback(false); });
    assert.equal(session.agentTyping, false);
    await emitTyping(true, true);
    await act(async () => widget.update(React.createElement(SessionHarness, { visible: false })));
    assert.equal(session.agentTyping, false);
    assert.equal(session.agentTypingIsBot, undefined);
  } finally {
    if (widget) await dispose(widget);
    globalThis.fetch = originalFetch;
    ChatClient.prototype.connect = originalConnect;
  }
});
