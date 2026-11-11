const assert = require("node:assert/strict");
const { resolve } = require("node:path");
const { test } = require("node:test");
const { FakeSocket } = require("./setup.cjs");

const { ChatClient, SDK_VERSION, UPLOAD_TIMEOUT_MS, createConversation, fetchConversationHistory, fetchWidgetConfig } = require(resolve(__dirname, "../src/client.ts"));
const { Outbox } = require(resolve(__dirname, "../src/outbox.ts"));

const SESSION = { conversationId: "conv-1", sessionToken: "a".repeat(64) };
const tick = () => new Promise((done) => setTimeout(done, 0));

async function withTransport(run) {
  const originalFetch = globalThis.fetch;
  const originalSocket = globalThis.WebSocket;
  const requests = [];
  globalThis.WebSocket = FakeSocket;
  FakeSocket.instances = [];
  globalThis.fetch = async (url, init = {}) => {
    requests.push({ url: String(url), init });
    if (String(url).endsWith("/auth/widget-token")) {
      return { ok: true, status: 200, json: async () => ({ token: "visitor-token", expiresAt: Math.floor(Date.now() / 1000) + 900,
        attachmentAccess: { token: "access-token-abcdefgh", expiresAt: Date.now() + 3_600_000 } }) };
    }
    return { ok: false, status: 404, json: async () => ({ error: "not_found" }) };
  };
  try { await run(requests); }
  finally { globalThis.fetch = originalFetch; globalThis.WebSocket = originalSocket; }
}

test("messages written before the socket opens go out first, in order, under stable ids", async () => {
  await withTransport(async () => {
    const outbox = new Outbox();
    const client = new ChatClient({ tenantKey: "t", baseUrl: "https://api.example.test", outbox });
    const first = client.send("written offline");
    const second = client.send("and another");
    assert.equal(outbox.size, 2);
    await client.connect(SESSION);
    const socket = FakeSocket.last();
    assert.match(socket.url, /^wss:\/\/api\.example\.test\/conversations\/conv-1\/ws\?token=visitor-token&role=user$/, "the protocol's socket URL");
    assert.deepEqual(socket.messages().map((frame) => [frame.clientMessageId, frame.content]), [[first, "written offline"], [second, "and another"]]);
    const acked = [];
    client.onAck((id, message) => acked.push([id, message.id, message.role]));
    socket.receive({ type: "message_ack", clientMessageId: first, message: { id: "srv-1", role: "visitor", content: "written offline", createdAt: 5 } });
    assert.deepEqual(acked, [[first, "srv-1", "visitor"]]);
    assert.deepEqual(outbox.list().map((entry) => entry.clientMessageId), [second]);
    client.disconnect();
  });
});

test("a dropped socket resends what was unacknowledged, with the same ids, on the next one", async () => {
  await withTransport(async () => {
    const outbox = new Outbox();
    const client = new ChatClient({ tenantKey: "t", baseUrl: "https://api.example.test", outbox });
    await client.connect(SESSION);
    const id = client.send("are you there?");
    const firstSocket = FakeSocket.last();
    assert.equal(firstSocket.messages().length, 1);
    client.disconnect();
    assert.equal(outbox.get(id).state, "queued", "unsent messages survive the connection");
    // The app came back: a new transport on the same outbox picks the message up.
    const next = new ChatClient({ tenantKey: "t", baseUrl: "https://api.example.test", outbox });
    await next.connect(SESSION);
    assert.deepEqual(FakeSocket.last().messages().map((frame) => frame.clientMessageId), [id]);
    next.disconnect();
  });
});

test("sendMessage waits through reconnects and resolves with the stored copy", async () => {
  await withTransport(async () => {
    const client = new ChatClient({ tenantKey: "t", baseUrl: "https://api.example.test" });
    try {
      const result = client.sendMessage("queued while connecting");
      await client.connect(SESSION);
      const socket = FakeSocket.last();
      const [frame] = socket.messages();
      socket.receive({ type: "message_ack", clientMessageId: frame.clientMessageId, message: { id: "srv-9", role: "visitor", content: frame.content, createdAt: 9 } });
      const message = await result;
      assert.equal(message.id, "srv-9");
      assert.equal(message.role, "visitor");
      const lost = client.sendMessage("still waiting");
      client.disconnect();
      await assert.rejects(lost, (error) => error.code === "send_failed", "disconnect() settles what was waiting");
    } finally { client.disconnect(); }
  });
});

test("save failures are retried, then reported once; a visitor retry sends it again", async () => {
  await withTransport(async () => {
    const outbox = new Outbox();
    const client = new ChatClient({ tenantKey: "t", baseUrl: "https://api.example.test", outbox });
    const errors = [];
    client.onError((error) => errors.push(error.code));
    await client.connect(SESSION);
    const socket = FakeSocket.last();
    const id = client.send("hello");
    socket.receive({ type: "error", error: "message_failed", clientMessageId: id });
    assert.equal(outbox.get(id).state, "queued");
    assert.equal(errors.length, 0, "a first failure is retried quietly");
    outbox.takeQueued();
    socket.receive({ type: "error", error: "message_failed", clientMessageId: id });
    outbox.takeQueued();
    socket.receive({ type: "error", error: "message_failed", clientMessageId: id });
    assert.equal(outbox.get(id).state, "failed");
    assert.deepEqual(errors, ["send_failed"]);
    assert.equal(client.retryMessage(id), true);
    assert.equal(socket.messages().filter((frame) => frame.clientMessageId === id).length, 2, "sent once, then once more on retry");
    client.disconnect();
  });
});

test("refusals fail the oldest message on the socket; rate limits only delay", async () => {
  await withTransport(async () => {
    const outbox = new Outbox();
    const client = new ChatClient({ tenantKey: "t", baseUrl: "https://api.example.test", outbox });
    await client.connect(SESSION);
    const socket = FakeSocket.last();
    const a = client.send("a");
    const b = client.send("b");
    socket.receive({ type: "error", error: "invalid_message" });
    assert.equal(outbox.get(a).state, "failed");
    assert.equal(outbox.get(b).state, "sending");
    socket.receive({ type: "error", error: "rate_limited" });
    assert.equal(outbox.get(b).state, "queued", "rate limited: sent again a little later");
    client.disconnect();
  });
});

test("streamed replies arrive as whole text so far; the saved reply takes the draft's key", async () => {
  await withTransport(async () => {
    const client = new ChatClient({ tenantKey: "t", baseUrl: "https://api.example.test" });
    const events = [];
    const messages = [];
    client.onStream((event) => events.push(event));
    client.onMessage((message) => messages.push(message));
    await client.connect(SESSION);
    const socket = FakeSocket.last();
    socket.receive({ type: "stream", streamId: "s1", content: "Hel" });
    socket.receive({ type: "stream", streamId: "s1", content: "Hello **there**" });
    socket.receive({ id: "m1", role: "agent", content: "Hello **there**", createdAt: 3, isBot: true, isAutomated: true, streamId: "s1" });
    socket.receive({ type: "stream_end", streamId: "s2" });
    assert.deepEqual(events, [
      { streamId: "s1", content: "Hel" }, { streamId: "s1", content: "Hello **there**" },
      { streamId: "s1", end: true }, { streamId: "s2", end: true },
    ]);
    assert.equal(messages[0].clientMessageId, "stream:s1");
    assert.equal(messages[0].isBot, true);
    client.disconnect();
  });
});

test("the visitor's typing goes out as typing and typing_end frames", async () => {
  await withTransport(async () => {
    const client = new ChatClient({ tenantKey: "t", baseUrl: "https://api.example.test" });
    client.sendTyping();
    await client.connect(SESSION);
    const socket = FakeSocket.last();
    client.sendTyping();
    client.sendTypingEnd();
    assert.deepEqual(socket.sent.filter((frame) => frame.type.startsWith("typing")).map((frame) => frame.type), ["typing", "typing_end"],
      "nothing is sent before the socket opens");
    client.disconnect();
  });
});

test("agent replies keep their photo and attachments; only the config request names the SDK", async () => {
  await withTransport(async (requests) => {
    const client = new ChatClient({ tenantKey: "t", baseUrl: "https://api.example.test" });
    const messages = [];
    client.onMessage((message) => messages.push(message));
    await client.connect(SESSION);
    FakeSocket.last().receive({
      id: "m2", role: "agent", content: "", createdAt: 4, senderName: "Ada", senderAvatar: "https://cdn.test/ada.png",
      attachmentId: JSON.stringify(["https://api.example.test/conversations/conv-1/attachments/a.png"]),
      attachmentPreviews: [{ width: 400, height: 300 }],
    });
    assert.equal(messages[0].senderAvatar, "https://cdn.test/ada.png");
    assert.deepEqual(messages[0].attachments, [{ url: "https://api.example.test/conversations/conv-1/attachments/a.png", filename: "", preview: { width: 400, height: 300 } }]);
    assert.equal(requests[0].init.headers["X-Giov-Client"], undefined, "not on the visitor token request");
    assert.ok(SDK_VERSION);
    client.disconnect();
  });
});

test("push registration sends the token, platform and APNs environment with the visitor token", async () => {
  await withTransport(async (requests) => {
    const fetch404 = globalThis.fetch;
    globalThis.fetch = async (url, init = {}) => String(url).endsWith("/push-token")
      ? (requests.push({ url: String(url), init }), { ok: true, status: 200, json: async () => ({ registered: true }) })
      : fetch404(url, init);
    const client = new ChatClient({ tenantKey: "t", baseUrl: "https://api.example.test" });
    await client.connect(SESSION);
    try {
      assert.deepEqual(await client.registerPushToken("ab".repeat(32), "ios", { environment: "sandbox", appId: "com.acme.app", locale: "pt-BR" }), { registered: true });
      const request = requests.find((entry) => entry.url.endsWith("/push-token"));
      assert.equal(request.url, "https://api.example.test/conversations/conv-1/push-token");
      assert.equal(request.init.headers.Authorization, "Bearer visitor-token");
      assert.equal(request.init.headers["X-Giov-Client"], `react-native/${SDK_VERSION}`, "the device's SDK is recorded with it");
      assert.deepEqual(JSON.parse(request.init.body), { token: "ab".repeat(32), platform: "ios", environment: "sandbox", appId: "com.acme.app", locale: "pt-BR" });
      // Without one, the device language goes along, so a hidden-text notification is in the visitor's language.
      await client.registerPushToken("cd".repeat(32), "ios");
      const device = JSON.parse(requests.filter((entry) => entry.url.endsWith("/push-token")).pop().init.body);
      assert.equal(device.locale, Intl.DateTimeFormat().resolvedOptions().locale);
    } finally { client.disconnect(); }
  });
  await tick();
});

test("push unregistration deletes the device token, renewing the visitor token once on 401", async () => {
  await withTransport(async (requests) => {
    const base = globalThis.fetch;
    let refusals = 1;
    globalThis.fetch = async (url, init = {}) => {
      if (!String(url).endsWith("/push-token")) return base(url, init);
      requests.push({ url: String(url), init });
      if (refusals-- > 0) return { ok: false, status: 401, json: async () => ({ error: "unauthorized" }) };
      return { ok: true, status: 204, json: async () => null };
    };
    const client = new ChatClient({ tenantKey: "t", baseUrl: "https://api.example.test" });
    assert.equal(await client.unregisterPushToken("ab".repeat(32)), false, "nothing to unregister without a conversation");
    await client.connect(SESSION);
    try {
      const tokensBefore = requests.filter((entry) => entry.url.endsWith("/auth/widget-token")).length;
      assert.equal(await client.unregisterPushToken("ab".repeat(32)), true);
      const deletes = requests.filter((entry) => entry.url.endsWith("/push-token"));
      assert.deepEqual(deletes.map((entry) => entry.init.method), ["DELETE", "DELETE"]);
      assert.deepEqual(JSON.parse(deletes[1].init.body), { token: "ab".repeat(32) });
      assert.equal(requests.filter((entry) => entry.url.endsWith("/auth/widget-token")).length, tokensBefore + 1, "a fresh visitor token for the second try");
    } finally { client.disconnect(); }
  });
  await tick();
});

test("a signed identity the workspace refuses is reported as such, not as an expired session", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: false, status: 401, json: async () => ({ error: "invalid_user_hash", message: "This workspace requires a signed visitor identity." }) });
  try {
    await assert.rejects(createConversation("https://api.example.test", "t", { userId: "u1", userHash: "bad" }),
      (error) => error.code === "identity_rejected" && error.status === 401);
    globalThis.fetch = async () => ({ ok: false, status: 401, json: async () => ({ error: "invalid_session" }) });
    await assert.rejects(createConversation("https://api.example.test", "t", undefined, SESSION), (error) => error.code === "invalid_session");
  } finally { globalThis.fetch = originalFetch; }
});

test("connecting again while a visitor token is being fetched does not wait on the aborted request", async () => {
  await withTransport(async () => {
    // A real fetch fails once its request is aborted.
    const base = globalThis.fetch;
    globalThis.fetch = (url, init = {}) => new Promise((done, fail) => setImmediate(() =>
      init.signal?.aborted ? fail(Object.assign(new Error("aborted"), { name: "AbortError" })) : done(base(url, init))));
    const client = new ChatClient({ tenantKey: "t", baseUrl: "https://api.example.test" });
    const first = client.connect(SESSION);
    const second = client.connect(SESSION);
    await assert.rejects(first, (error) => error.code === "disconnected", "the first connection was replaced");
    await second;
    assert.equal(client.isConnected, true);
    client.disconnect();
  });
});

test("a socket that stops answering pings is dropped at once, even when its close never reports", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"] });
  const flush = () => new Promise((done) => setImmediate(done));
  await withTransport(async () => {
    // Android's OkHttp only reports the close of a dead socket after its handshake times out (a minute).
    class DeadSocket extends FakeSocket { close() { this.readyState = 2; } }
    globalThis.WebSocket = DeadSocket;
    const client = new ChatClient({ tenantKey: "t", baseUrl: "https://api.example.test" });
    const statuses = [];
    client.onStatusChange((connected) => statuses.push(connected));
    const connecting = client.connect(SESSION);
    for (let i = 0; i < 5; i++) await flush();
    await connecting;
    statuses.length = 0;
    statuses.push(client.isConnected);
    const first = FakeSocket.last();
    const id = client.send("still there?");
    t.mock.timers.tick(25_000);
    assert.deepEqual(first.sent.map((frame) => frame.type), ["message", "ping"]);
    t.mock.timers.tick(10_000);
    assert.deepEqual(statuses, [true, false], "no pong: the socket counts as closed straight away");
    assert.equal(client.isConnected, false);
    t.mock.timers.tick(2_000);
    for (let i = 0; i < 5; i++) await flush();
    assert.equal(FakeSocket.instances.length, 2, "the reconnect does not wait for the dead socket");
    assert.deepEqual(FakeSocket.last().messages().map((frame) => frame.clientMessageId), [id], "and resends what was unacknowledged");
    first.onclose?.();
    assert.deepEqual(statuses, [true, false, true], "the dead socket's late close is ignored");
    client.disconnect();
  });
});

test("push registration degrades cleanly while the server has no visitor push", async () => {
  await withTransport(async (requests) => {
    const client = new ChatClient({ tenantKey: "t", baseUrl: "https://api.example.test" });
    assert.deepEqual(await client.registerPushToken("device-token", "ios"), { registered: false, reason: "no_conversation" });
    await client.connect(SESSION);
    assert.deepEqual(await client.registerPushToken("device-token", "ios"), { registered: false, reason: "unsupported" });
    const before = requests.length;
    assert.deepEqual(await client.registerPushToken("device-token", "ios"), { registered: false, reason: "unsupported" });
    assert.equal(requests.length, before, "an unsupported server is not asked again");
    assert.deepEqual(await new ChatClient({ tenantKey: "t" }).registerPushToken("", "web"), { registered: false, reason: "no_conversation" });
    client.disconnect();
  });
  await tick();
});

test("an error code this client does not know fails the oldest message still sending, like invalid_message", async () => {
  await withTransport(async () => {
    const outbox = new Outbox();
    const client = new ChatClient({ tenantKey: "t", baseUrl: "https://api.example.test", outbox });
    const errors = [];
    client.onError((error) => errors.push(error.code));
    await client.connect(SESSION);
    try {
      const socket = FakeSocket.last();
      const a = client.send("a");
      const b = client.send("b");
      const c = client.send("c");
      socket.receive({ type: "error", error: "something_new" });
      assert.equal(outbox.get(a).state, "failed");
      socket.receive({ type: "error", error: 42 });
      assert.equal(outbox.get(b).state, "failed", "a code that is not a string does not throw either");
      socket.receive({ type: "error" });
      assert.equal(outbox.get(c).state, "failed");
      assert.deepEqual(errors, ["send_failed", "send_failed", "send_failed"]);
      const d = client.send("d");
      socket.receive({ type: "error", error: "message_failed" });
      assert.equal(outbox.get(d).state, "sending", "message_failed without an id names no message");
    } finally { client.disconnect(); }
  });
});

test("history renews the visitor token once on 401; a second 401 means the session is gone", async () => {
  const originalFetch = globalThis.fetch;
  const calls = { token: 0, history: 0 };
  const fetchWith = (historyStatuses) => async (url) => {
    const path = new URL(String(url)).pathname;
    if (path === "/auth/widget-token") { calls.token += 1; return { ok: true, status: 200, json: async () => ({ token: "v" + calls.token }) }; }
    const code = historyStatuses[calls.history++] ?? 200;
    return { ok: code === 200, status: code, json: async () => (code === 200 ? { status: "open", messages: [] } : { error: "unauthorized" }) };
  };
  try {
    globalThis.fetch = fetchWith([401]);
    const history = await fetchConversationHistory("https://api.example.test", "t", SESSION);
    assert.deepEqual(history.messages, []);
    assert.deepEqual(calls, { token: 2, history: 2 });
    Object.assign(calls, { token: 0, history: 0 });
    globalThis.fetch = fetchWith([401, 401]);
    await assert.rejects(fetchConversationHistory("https://api.example.test", "t", SESSION), (error) => error.code === "invalid_session");
    assert.deepEqual(calls, { token: 2, history: 2 }, "renewed once, not more");
  } finally { globalThis.fetch = originalFetch; }
});

test("uploads: each refusal maps to its meaning, and the whole upload is bounded by a timeout", async (t) => {
  const file = { uri: "file:///a.pdf", name: "a.pdf", type: "application/pdf" };
  for (const [status, code, retryAfter] of [[404, "conversation_closed"], [403, "invalid_session"], [429, "rate_limited", 12],
    [503, "server", 12], [415, "upload_failed"]]) {
    await withTransport(async () => {
      const base = globalThis.fetch;
      globalThis.fetch = async (url, init) => String(url).endsWith("/upload-visitor")
        ? { ok: false, status, json: async () => ({ error: "x" }), headers: { get: (name) => name === "Retry-After" ? "12" : null } }
        : base(url, init);
      const client = new ChatClient({ tenantKey: "t", baseUrl: "https://api.example.test" });
      await client.connect(SESSION);
      try {
        await assert.rejects(client.uploadAttachment(file), (error) => error.code === code && error.status === status && error.retryAfterSeconds === retryAfter,
          `${status} is ${code}`);
      } finally { client.disconnect(); }
    });
  }
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"] });
  await withTransport(async () => {
    const base = globalThis.fetch;
    // A stalled network: the upload never answers until it is abandoned.
    globalThis.fetch = (url, init) => String(url).endsWith("/upload-visitor")
      ? new Promise((_, fail) => init.signal.addEventListener("abort", () => fail(new Error("aborted"))))
      : base(url, init);
    const client = new ChatClient({ tenantKey: "t", baseUrl: "https://api.example.test" });
    const connecting = client.connect(SESSION);
    for (let i = 0; i < 5; i++) await new Promise((done) => setImmediate(done));
    await connecting;
    try {
      const uploading = client.uploadAttachment(file);
      for (let i = 0; i < 5; i++) await new Promise((done) => setImmediate(done));
      t.mock.timers.tick(UPLOAD_TIMEOUT_MS);
      await assert.rejects(uploading, (error) => error.code === "timeout");
    } finally { client.disconnect(); }
  });
});

test("unregistering push without a connection uses the stored session and a fresh visitor token", async () => {
  await withTransport(async (requests) => {
    const base = globalThis.fetch;
    globalThis.fetch = async (url, init = {}) => String(url).endsWith("/push-token")
      ? (requests.push({ url: String(url), init }), { ok: true, status: 204, json: async () => null })
      : base(url, init);
    const client = new ChatClient({ tenantKey: "t", baseUrl: "https://api.example.test" });
    assert.equal(await client.unregisterPushToken("ab".repeat(32)), false, "no connection and no session");
    assert.equal(await client.unregisterPushToken("ab".repeat(32), SESSION), true);
    const [token, push] = requests.slice(-2);
    assert.match(token.url, /\/auth\/widget-token$/);
    assert.equal(push.url, "https://api.example.test/conversations/conv-1/push-token");
    assert.equal(push.init.method, "DELETE");
    assert.equal(push.init.headers.Authorization, "Bearer visitor-token");
    assert.equal(push.init.headers["X-Giov-Client"], `react-native/${SDK_VERSION}`);
  });
});

test("the widget configuration keeps an https privacy policy link, as the web widget reads it", async () => {
  const originalFetch = globalThis.fetch;
  const config = (privacyPolicyUrl) => async () => ({ ok: true, status: 200,
    json: async () => ({ title: "Acme", theme: "light", primaryColor: "#123456", privacyPolicyUrl }) });
  try {
    globalThis.fetch = config("https://acme.test/privacy");
    assert.equal((await fetchWidgetConfig("https://api.example.test", "t")).privacyPolicyUrl, "https://acme.test/privacy");
    for (const unsafe of ["http://acme.test/privacy", "https://user:pw@acme.test/", "javascript:alert(1)", 42]) {
      globalThis.fetch = config(unsafe);
      assert.equal((await fetchWidgetConfig("https://api.example.test", "t")).privacyPolicyUrl, undefined, String(unsafe));
    }
    globalThis.fetch = async () => ({ ok: false, status: 429, json: async () => ({ error: "rate_limited" }), headers: { get: () => "30" } });
    await assert.rejects(fetchWidgetConfig("https://api.example.test", "t"), (error) => error.code === "rate_limited" && error.retryAfterSeconds === 30);
  } finally { globalThis.fetch = originalFetch; }
});
