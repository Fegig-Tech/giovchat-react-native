const assert = require("node:assert/strict");
const { resolve } = require("node:path");
const { test } = require("node:test");
const { React, act, create, setAppState, FakeSocket } = require("./setup.cjs");

const { useChatSession, sessionScope, legacySessionScope } = require(resolve(__dirname, "../src/useChatSession.ts"));

const SESSION = { conversationId: "conv-1", sessionToken: "b".repeat(64) };

/**
 * A small server: config, conversation resume/create, tokens, history (counted), uploads and push.
 * `historyFails(n)` / `configFails(n)` return a status for the nth call (true = 500), `upload` the
 * upload's status, `tokenTtl` the visitor token's life in seconds, `status` the history status.
 */
function fakeServer({ history = [], assignedAgentName = null, historyFails = () => false, configFails = () => false,
  upload = 200, tokenTtl = 900, status = () => "open", conversationIds = ["conv-1", "conv-2", "conv-3"] } = {}) {
  const calls = { history: 0, created: 0, resumed: 0, config: 0, tokens: 0 };
  const requests = [];
  const fetch = async (url, init = {}) => {
    const path = new URL(String(url)).pathname;
    requests.push({ path, init });
    const json = (body, code = 200, headers = {}) => ({ ok: code < 300, status: code, json: async () => body, headers: { get: (name) => headers[name] ?? null } });
    if (path === "/widget/config") {
      calls.config += 1;
      const failure = configFails(calls.config);
      if (failure) return json({ error: "config_unavailable" }, failure === true ? 503 : failure);
      return json({ title: "Acme", theme: "light", primaryColor: "#123456", greetingText: "Hi", botEnabled: true, botName: "Atlas" });
    }
    if (path === "/conversations") {
      const body = JSON.parse(init.body);
      if (body.conversationId) { calls.resumed += 1; return json({ conversationId: body.conversationId, sessionToken: SESSION.sessionToken }); }
      calls.created += 1;
      return json({ conversationId: conversationIds[calls.created - 1], sessionToken: SESSION.sessionToken });
    }
    if (path === "/auth/widget-token") { calls.tokens += 1; return json({ token: "visitor-token-" + calls.tokens, expiresAt: Math.floor(Date.now() / 1000) + tokenTtl }); }
    if (path.endsWith("/history")) {
      calls.history += 1;
      const failure = historyFails(calls.history);
      if (failure) return json({ error: failure === true ? "internal" : "unauthorized" }, failure === true ? 500 : failure);
      return json({ status: status(calls.history), messages: history, assignedAgentName, assignedAgentAvatar: assignedAgentName ? "https://cdn.test/ada.png" : null });
    }
    if (path.endsWith("/upload-visitor")) {
      return upload === 200 ? json({ url: "https://api.example.test/f/a.pdf", filename: "a.pdf" }) : json({ error: "nope" }, upload, { "Retry-After": "12" });
    }
    if (path.endsWith("/push-token")) return init.method === "DELETE" ? { ok: true, status: 204, json: async () => null } : json({ registered: true });
    return json({ error: "not_found" }, 404);
  };
  return { fetch, calls, requests };
}

/** A session store that records what the SDK does with it. */
function memoryStorage(entries = {}) {
  const store = { entries: { ...entries }, load: async (scope) => store.entries[scope] ?? null,
    save: async (scope, value) => { store.entries[scope] = value; }, remove: async (scope) => { delete store.entries[scope]; } };
  return store;
}

async function until(condition, timeout = 6000) {
  const started = Date.now();
  while (!condition()) {
    if (Date.now() - started > timeout) throw new Error("timed out waiting");
    await act(async () => { await new Promise((done) => setTimeout(done, 20)); });
  }
}

/** Protocol v1: the first message starts the conversation; wait until it is connected and caught up. */
async function begin(chat, text = "Hi") {
  assert.equal(chat.session.phase, "ready", "opening the chat creates nothing");
  assert.equal(chat.server.calls.created, 0);
  await act(async () => { await chat.session.send(text); });
  await until(() => chat.session.phase === "active" && chat.server.calls.history >= 1);
  assert.equal(chat.server.calls.created, 1);
}

async function harness(options, run) {
  const originalFetch = globalThis.fetch;
  const originalSocket = globalThis.WebSocket;
  const server = fakeServer(options.server);
  globalThis.fetch = server.fetch;
  globalThis.WebSocket = FakeSocket;
  FakeSocket.instances = [];
  let session;
  let renderer;
  const phases = [];
  function Harness(props) {
    session = useChatSession({ tenantKey: "t", baseUrl: "https://api.example.test", scope: "s", ...props });
    if (phases[phases.length - 1] !== session.phase) phases.push(session.phase);
    return null;
  }
  try {
    await act(async () => { renderer = create(React.createElement(Harness, options.props)); });
    await run({ get session() { return session; }, server, phases, update: (props) => act(async () => renderer.update(React.createElement(Harness, props))),
      unmount: () => act(async () => { renderer.unmount(); renderer = null; }) });
  } finally {
    if (renderer) await act(async () => renderer.unmount());
    globalThis.fetch = originalFetch;
    globalThis.WebSocket = originalSocket;
    setAppState("active");
  }
}

test("a dropped socket catches up on history; text typed meanwhile goes out on the next one, under the same key", async () => {
  await harness({ props: { visible: true } }, async (chat) => {
    await until(() => chat.session.phase === "ready");
    await begin(chat);
    const [firstFrame] = FakeSocket.last().messages();
    assert.equal(firstFrame.content, "Hi", "the first message goes out once the conversation is caught up");
    FakeSocket.last().receive({ id: "a1", role: "agent", content: "Hello, how can I help?", createdAt: 10, senderName: "Ada", senderAvatar: "https://cdn.test/ada.png" });
    await until(() => chat.session.messages.some((message) => message.id === "a1"));
    assert.equal(chat.session.currentAgentName, "Ada", "a person replying takes over the header");

    const first = FakeSocket.last();
    await act(async () => first.close());
    assert.equal(chat.session.phase, "connecting");
    let queued;
    await act(async () => { queued = await chat.session.send("typed while offline"); });
    assert.equal(queued, true);
    const pending = chat.session.messages.find((message) => message.content === "typed while offline");
    assert.equal(pending.status, "sending");

    await until(() => FakeSocket.instances.length === 2 && chat.session.phase === "active" && chat.server.calls.history === 2);
    const frame = FakeSocket.last().messages().find((item) => item.content === "typed while offline");
    assert.equal(frame.clientMessageId, pending.clientMessageId);
    await act(async () => FakeSocket.last().receive({ type: "message_ack", clientMessageId: frame.clientMessageId,
      message: { id: "srv-7", role: "visitor", content: frame.content, createdAt: Date.now() } }));
    const saved = chat.session.messages.find((message) => message.content === "typed while offline");
    assert.equal(saved.id, "srv-7");
    assert.equal(saved.clientMessageId, pending.clientMessageId, "the bubble keeps its key, so it is not redrawn");
    assert.equal(saved.status, undefined);
    assert.equal(chat.session.messages.filter((message) => message.content === "typed while offline").length, 1);
  });
});

test("coming back to the foreground reconnects and catches up", async () => {
  await harness({ props: { visible: true } }, async (chat) => {
    await until(() => chat.session.phase === "ready");
    await begin(chat);
    const before = chat.server.calls.history;
    await act(async () => setAppState("background"));
    await act(async () => setAppState("active"));
    await until(() => chat.session.phase === "active" && chat.server.calls.history > before);
  });
});

test("streamed replies show as they are written and become one saved message", async () => {
  await harness({ props: { visible: true } }, async (chat) => {
    await until(() => chat.session.phase === "ready");
    await begin(chat);
    const socket = FakeSocket.last();
    await act(async () => socket.receive({ type: "typing", role: "agent", isBot: true }));
    await act(async () => socket.receive({ type: "stream", streamId: "r1", content: "Our **hours**" }));
    let draft = chat.session.messages.find((message) => message.isStreaming);
    assert.equal(draft.content, "Our **hours**");
    assert.equal(draft.clientMessageId, "stream:r1");
    assert.equal(chat.session.agentTyping, false, "the draft replaces the typing indicator");
    await act(async () => socket.receive({ type: "stream", streamId: "r1", content: "Our **hours** are 9–5." }));
    await act(async () => socket.receive({ id: "m9", role: "agent", content: "Our **hours** are 9–5.", createdAt: Date.now(), isBot: true, isAutomated: true, streamId: "r1" }));
    const replies = chat.session.messages.filter((message) => message.role === "agent");
    assert.equal(replies.length, 1);
    assert.deepEqual([replies[0].id, replies[0].clientMessageId, replies[0].isStreaming], ["m9", "stream:r1", undefined]);
  });
});

test("history names the teammate who has the conversation", async () => {
  await harness({ props: { visible: true }, server: { assignedAgentName: "Ada", history: [
    { id: "h1", role: "user", content: "Hi", created_at: 1 },
    { id: "h2", role: "agent", content: "Hello!", created_at: 2, is_bot: 0, is_automated: 0 },
  ] } }, async (chat) => {
    await until(() => chat.session.phase === "ready");
    await begin(chat);
    await until(() => chat.session.messages.some((message) => message.id === "h2"));
    assert.equal(chat.session.currentAgentName, "Ada");
    assert.equal(chat.session.currentAgentAvatar, "https://cdn.test/ada.png");
    assert.equal(chat.session.messages.find((message) => message.id === "h2").senderName, "Ada");
  });
});

test("kept connected while hidden: replies count as unread until the chat opens; nothing is started without a session", async () => {
  const storage = { saved: SESSION, load: async () => storage.saved, save: async (_, value) => { storage.saved = value; }, remove: async () => { storage.saved = null; } };
  const counts = [];
  const onUnreadCountChange = (count) => counts.push(count);
  await harness({ props: { visible: false, keepConnected: true, sessionStorage: storage, onUnreadCountChange } }, async (chat) => {
    await until(() => chat.session.phase === "active");
    assert.equal(chat.server.calls.created, 0);
    await act(async () => FakeSocket.last().receive({ id: "a1", role: "agent", content: "Your order shipped", createdAt: Date.now() }));
    await act(async () => FakeSocket.last().receive({ id: "a2", role: "agent", content: "Anything else?", createdAt: Date.now() }));
    assert.equal(chat.session.unreadCount, 2);
    const sockets = FakeSocket.instances.length;
    await chat.update({ visible: true, keepConnected: true, sessionStorage: storage, onUnreadCountChange });
    assert.equal(chat.session.unreadCount, 0);
    assert.equal(FakeSocket.instances.length, sockets, "opening the chat keeps the same connection");
    assert.deepEqual(counts.slice(-3), [1, 2, 0]);
  });

  const empty = { load: async () => null, save: async () => {}, remove: async () => {} };
  await harness({ props: { visible: false, keepConnected: true, sessionStorage: empty } }, async (chat) => {
    await until(() => chat.session.phase === "idle");
    assert.equal(chat.server.calls.created, 0, "a hidden chat never starts a conversation");
    assert.equal(FakeSocket.instances.length, 0);
    await chat.update({ visible: true, keepConnected: true, sessionStorage: empty });
    await until(() => chat.session.phase === "ready");
    await begin(chat);
  });
});

test("the visitor's typing is sent once per burst and ends after a pause or on send", async () => {
  await harness({ props: { visible: true } }, async (chat) => {
    await until(() => chat.session.phase === "ready");
    await begin(chat);
    const socket = FakeSocket.last();
    socket.sent.length = 0;
    await act(async () => { chat.session.notifyTyping(); chat.session.notifyTyping(); chat.session.notifyTyping(); });
    assert.deepEqual(socket.sent.filter((frame) => frame.type.startsWith("typing")).map((frame) => frame.type), ["typing"]);
    await act(async () => { await chat.session.send("done"); });
    assert.deepEqual(socket.sent.filter((frame) => frame.type !== "ping").map((frame) => frame.type), ["typing", "typing_end", "message"]);
  });
});

test("sending the first message keeps the chat on screen: no return to the loading phase", async () => {
  await harness({ props: { visible: true } }, async (chat) => {
    await until(() => chat.session.phase === "ready");
    await begin(chat);
    assert.deepEqual(chat.phases, ["loading", "ready", "connecting", "active"], "the composer and the message stay visible");
  });
});

test("iOS inactive and a short trip to the background keep the socket; a long one closes it and comes back without a reload", async () => {
  await harness({ props: { visible: true, backgroundGraceMs: 80 } }, async (chat) => {
    await until(() => chat.session.phase === "ready");
    await begin(chat);
    const socket = FakeSocket.last();
    await act(async () => setAppState("inactive"));
    await act(async () => setAppState("active"));
    assert.equal(FakeSocket.instances.length, 1, "Control Centre or a system prompt does not drop the chat");

    // A file picker: the app is in the background for a moment.
    const before = chat.server.calls.history;
    await act(async () => setAppState("background"));
    await act(async () => { await new Promise((done) => setTimeout(done, 20)); });
    await act(async () => setAppState("active"));
    await until(() => chat.server.calls.history > before);
    assert.equal(FakeSocket.instances.length, 1, "the socket was kept");
    assert.equal(socket.readyState, 1);

    // Longer than the grace: the socket closes so the server can push, and reconnects on return.
    await act(async () => setAppState("background"));
    await until(() => socket.readyState === 3);
    await act(async () => setAppState("active"));
    await until(() => FakeSocket.instances.length === 2 && chat.session.phase === "active");
    assert.equal(chat.phases.includes("loading", 1), false, "the configuration is not reloaded");
    assert.equal(chat.server.calls.created, 1, "the same conversation is resumed");
  });
});

test("a catch-up that fails still sends what was typed while offline", async () => {
  await harness({ props: { visible: true }, server: { historyFails: (call) => call === 2 } }, async (chat) => {
    await until(() => chat.session.phase === "ready");
    await begin(chat);
    await act(async () => FakeSocket.last().close());
    await act(async () => { await chat.session.send("typed while offline"); });
    await until(() => FakeSocket.instances.length === 2 && chat.server.calls.history === 2);
    await until(() => FakeSocket.last().messages().some((frame) => frame.content === "typed while offline"));
    assert.equal(chat.session.error?.code, "server", "the failed catch-up is reported");
  });
});

test("a typing stop from the other sender keeps the indicator that is showing", async () => {
  await harness({ props: { visible: true } }, async (chat) => {
    await until(() => chat.session.phase === "ready");
    await begin(chat);
    const socket = FakeSocket.last();
    await act(async () => socket.receive({ type: "typing", role: "agent", isBot: false }));
    await act(async () => socket.receive({ type: "typing_end", role: "agent", isBot: true }));
    assert.deepEqual([chat.session.agentTyping, chat.session.agentTypingIsBot], [true, false], "GiovBot stopping does not hide the person typing");
    await act(async () => socket.receive({ type: "typing_end", role: "agent", isBot: false }));
    assert.equal(chat.session.agentTyping, false);
  });
});

test("a catch-up refused because the session is gone ends the chat and forgets the stored session", async () => {
  const storage = memoryStorage({ s: SESSION });
  await harness({ props: { visible: true, sessionStorage: storage }, server: { historyFails: (call) => call >= 2 ? 401 : false } }, async (chat) => {
    await until(() => chat.session.phase === "active" && chat.server.calls.history === 1);
    await act(async () => FakeSocket.last().close());
    await until(() => chat.session.phase === "error");
    assert.equal(chat.session.error.code, "invalid_session");
    assert.equal(chat.server.calls.history, 3, "one renewal and retry before giving up");
    assert.equal(storage.entries.s, undefined, "the stored session is forgotten");
    assert.equal(chat.session.hasConversation, false);
    await act(async () => chat.session.retry());
    await until(() => chat.session.phase === "ready");
  });
});

test("upload refusals: 404 forgets the conversation, 401/403 ends the session, 429 keeps Retry-After", async () => {
  const file = { uri: "file:///a.pdf", name: "a.pdf", type: "application/pdf" };
  const errors = [];
  const onError = (error) => errors.push(error);
  const storage = memoryStorage();
  await harness({ props: { visible: true, sessionStorage: storage, onError }, server: { upload: 404 } }, async (chat) => {
    await until(() => chat.session.phase === "ready");
    await begin(chat);
    let sent;
    await act(async () => { sent = await chat.session.send("", [file]); });
    assert.equal(sent, false);
    await until(() => chat.session.phase === "ready" && !chat.session.hasConversation);
    assert.equal(chat.session.error.code, "conversation_closed");
    assert.deepEqual(storage.entries, {});
  });
  await harness({ props: { visible: true, onError }, server: { upload: 403 } }, async (chat) => {
    await until(() => chat.session.phase === "ready");
    await begin(chat);
    await act(async () => { await chat.session.send("", [file]); });
    await until(() => chat.session.phase === "error");
    assert.equal(chat.session.error.code, "invalid_session");
  });
  errors.length = 0;
  await harness({ props: { visible: true, onError }, server: { upload: 429 } }, async (chat) => {
    await until(() => chat.session.phase === "ready");
    await begin(chat);
    await act(async () => { await chat.session.send("", [file]); });
    assert.equal(chat.session.error.code, "upload_failed", "the visitor reads that the upload failed");
    assert.equal(chat.session.phase, "active", "and the chat carries on");
    assert.deepEqual([errors[0].code, errors[0].retryAfterSeconds], ["rate_limited", 12]);
    assert.equal(chat.session.sending, false);
  });
});

test("push: a token registered before any conversation waits for it, and resolves when none can start", async () => {
  await harness({ props: { visible: true } }, async (chat) => {
    await until(() => chat.session.phase === "ready");
    let result;
    const waiting = chat.session.registerPushToken("ab".repeat(32), "ios").then((value) => { result = value; });
    await act(async () => { await new Promise((done) => setTimeout(done, 20)); });
    assert.equal(result, undefined, "pending while the visitor has not written");
    await begin(chat);
    await waiting;
    assert.deepEqual(result, { registered: true });
  });
  await harness({ props: { visible: true } }, async (chat) => {
    await until(() => chat.session.phase === "ready");
    const waiting = chat.session.registerPushToken("ab".repeat(32), "ios");
    await chat.unmount();
    assert.deepEqual(await waiting, { registered: false, reason: "no_conversation" });
  });
  await harness({ props: { visible: true } }, async (chat) => {
    await until(() => chat.session.phase === "ready");
    const waiting = chat.session.registerPushToken("ab".repeat(32), "ios");
    await act(async () => { await chat.session.reset(); });
    assert.deepEqual(await waiting, { registered: false, reason: "no_conversation" }, "sign-out ends the wait");
  });
});

test("push: a new conversation after the team closed the last one is registered again; reset forgets the token", async () => {
  await harness({ props: { visible: true }, server: { status: (call) => call === 2 ? "closed" : "open" } }, async (chat) => {
    await until(() => chat.session.phase === "ready");
    await begin(chat);
    assert.deepEqual(await chat.session.registerPushToken("ab".repeat(32), "ios", { locale: "fr" }), { registered: true });
    const pushes = () => chat.server.requests.filter((request) => request.path.endsWith("/push-token") && request.init.method === "POST");
    assert.equal(pushes()[0].path, "/conversations/conv-1/push-token");
    assert.equal(pushes()[0].init.headers["X-Giov-Client"].startsWith("react-native/"), true, "the push request names the SDK");
    // The team closes it: the catch-up sees it and keeps it read-only until a new one is started.
    await act(async () => FakeSocket.last().close());
    await until(() => chat.session.closed === true);
    await act(async () => { await chat.session.startNew(); });
    await until(() => chat.session.phase === "ready");
    await act(async () => { await chat.session.send("a new question"); });
    await until(() => pushes().length === 2);
    assert.equal(pushes()[1].path, "/conversations/conv-2/push-token");
    assert.equal(JSON.parse(pushes()[1].init.body).locale, "fr");

    await act(async () => { await chat.session.reset(); });
    await until(() => chat.session.phase === "ready");
    await act(async () => { await chat.session.send("after sign-out"); });
    await until(() => chat.session.phase === "active" && chat.server.calls.created === 3);
    await act(async () => { await new Promise((done) => setTimeout(done, 30)); });
    assert.equal(pushes().length, 2, "the signed-out device is not registered for the next visitor");
  });
});

test("push: unregistering works while the chat is hidden, with the stored session and a fresh visitor token", async () => {
  const storage = memoryStorage({ s: SESSION });
  await harness({ props: { visible: false, sessionStorage: storage } }, async (chat) => {
    assert.equal(FakeSocket.instances.length, 0, "hidden: no connection");
    assert.equal(await chat.session.unregisterPushToken("ab".repeat(32)), true);
    const request = chat.server.requests.find((entry) => entry.path.endsWith("/push-token"));
    assert.equal(request.path, "/conversations/conv-1/push-token");
    assert.equal(request.init.method, "DELETE");
    assert.equal(request.init.headers.Authorization, "Bearer visitor-token-1");
  });
  await harness({ props: { visible: false, sessionStorage: memoryStorage() } }, async (chat) => {
    assert.equal(await chat.session.unregisterPushToken("ab".repeat(32)), false, "nothing stored, nothing to unregister");
  });
});

test("the session is stored per workspace, user and sessionKey: a profile edit keeps the conversation", async () => {
  const base = "https://api.example.test";
  assert.equal(sessionScope(base, "t", { userId: "u1", email: "a@x.test" }), sessionScope(base, "t", { userId: "u1", email: "b@x.test", firstName: "Ada" }));
  assert.notEqual(sessionScope(base, "t", { userId: "u1" }), sessionScope(base, "t", { userId: "u2" }));
  assert.notEqual(sessionScope(base, "t", {}, "k1"), sessionScope(base, "t", {}, "k2"));
  // A session stored by 0.2.0 (whose key held the contact details) is moved to the new key.
  const contact = { userId: "u1", email: "a@x.test" };
  const scope = sessionScope(base, "t", contact);
  const legacy = legacySessionScope(base, "t", contact);
  const storage = memoryStorage({ [legacy]: SESSION });
  await harness({ props: { visible: true, contact, scope, sessionStorage: storage } }, async (chat) => {
    await until(() => chat.session.phase === "active");
    assert.equal(chat.server.calls.resumed, 1, "the 0.2.0 conversation is resumed");
    assert.deepEqual(Object.keys(storage.entries), [scope]);
    await chat.update({ visible: true, contact: { ...contact, email: "new@x.test" }, scope, sessionStorage: storage });
    await act(async () => { await new Promise((done) => setTimeout(done, 20)); });
    assert.equal(chat.session.phase, "active", "the edit does not restart the chat");
    assert.equal(chat.server.calls.created, 0);
  });
});

test("a first connection that fails is retried with the protocol's backoff while the error shows", async () => {
  await harness({ props: { visible: true }, server: { configFails: (call) => call === 1 } }, async (chat) => {
    await until(() => chat.session.phase === "error");
    assert.equal(chat.session.error.code, "server");
    await until(() => chat.session.phase === "ready", 4000);
    assert.equal(chat.server.calls.config, 2, "retried once by itself, after about 1.5 s");
    assert.equal(chat.phases.filter((phase) => phase === "loading").length, 1, "the retry keeps the error on screen instead of a spinner");
  });
});

test("a signed identity the workspace refuses is not retried by itself", async () => {
  const originalFetch = globalThis.fetch;
  await harness({ props: { visible: true, contact: { userId: "u1", userHash: "bad" } } }, async (chat) => {
    await until(() => chat.session.phase === "ready");
    const base = globalThis.fetch;
    let starts = 0;
    globalThis.fetch = async (url, init) => new URL(String(url)).pathname === "/conversations"
      ? (starts += 1, { ok: false, status: 401, json: async () => ({ error: "invalid_user_hash" }), headers: { get: () => null } })
      : base(url, init);
    await act(async () => { await chat.session.send("hello"); });
    await until(() => chat.session.phase === "error");
    assert.equal(chat.session.error.code, "identity_rejected");
    await act(async () => { await new Promise((done) => setTimeout(done, 2200)); });
    assert.equal(starts, 1);
  });
  globalThis.fetch = originalFetch;
});

test("image links using the visitor token are renewed before it expires, which changes their URL", async () => {
  await harness({ props: { visible: true }, server: { tokenTtl: 90 } }, async (chat) => {
    await until(() => chat.session.phase === "ready");
    await begin(chat);
    const link = () => chat.session.attachmentUrl("https://api.example.test/f/p.png");
    // Tokens 1 and 2 opened the socket and loaded history; a message with the token near expiry renews it.
    await until(() => /token=visitor-token-3$/.test(link()));
    const renewed = chat.server.calls.tokens;
    await act(async () => FakeSocket.last().receive({ id: "a9", role: "agent", content: "see attached", createdAt: Date.now() }));
    await act(async () => { await new Promise((done) => setTimeout(done, 30)); });
    assert.equal(chat.server.calls.tokens, renewed, "at most one renewal a minute");
  });
});

test("a conversation_state frame closes the chat read-only at once and a reopen restores the composer", async () => {
  await harness({ props: { visible: true } }, async (chat) => {
    await until(() => chat.session.phase === "ready");
    await begin(chat);
    assert.equal(chat.session.closed, false);
    // A frame without a status (older server) changes nothing.
    await act(async () => FakeSocket.last().receive({ type: "conversation_state", handedOff: true, assignedAgentName: "Ada" }));
    assert.equal(chat.session.closed, false);
    await act(async () => FakeSocket.last().receive({ type: "conversation_state", handedOff: true, assignedAgentName: "Ada", assignedAgentAvatar: null, status: "closed" }));
    assert.equal(chat.session.closed, true, "closed without waiting for a catch-up");
    assert.equal(chat.session.phase, "active");
    assert.equal(await chat.session.send("too late"), false, "read-only");
    await act(async () => FakeSocket.last().receive({ type: "conversation_state", handedOff: true, assignedAgentName: "Ada", status: "open" }));
    assert.equal(chat.session.closed, false, "reopened: the normal composer is back");
  });
});
