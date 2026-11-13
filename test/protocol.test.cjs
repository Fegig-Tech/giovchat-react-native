const assert = require("node:assert/strict");
const { resolve } = require("node:path");
const { test } = require("node:test");
const { React, act, create, FakeSocket } = require("./setup.cjs");

// Rules of docs/protocol/README.md that are not visible on the wire in one exchange.
const { reconnectDelay, createConversation, fetchConversationHistory, OPEN_TIMEOUT_MS, PING_INTERVAL_MS, PONG_TIMEOUT_MS } = require(resolve(__dirname, "../src/client.ts"));
const { parseMessage } = require(resolve(__dirname, "../src/protocol.ts"));
const { useChatSession } = require(resolve(__dirname, "../src/useChatSession.ts"));

const SESSION = { conversationId: "conv-1", sessionToken: "d".repeat(64) };
const json = (body, status = 200) => ({ ok: status < 300, status, json: async () => body });

test("connection timings and the retry schedule are the protocol's", () => {
  assert.deepEqual([OPEN_TIMEOUT_MS, PING_INTERVAL_MS, PONG_TIMEOUT_MS], [10_000, 25_000, 10_000]);
  assert.deepEqual([0, 1, 2, 3, 4, 5].map((attempt) => reconnectDelay(attempt, 0)), [1500, 3000, 6000, 12000, 15000, 15000]);
  assert.ok(reconnectDelay(0, 0.999) < 1500 + 400, "a little jitter on top");
});

test("history: camelCase fields are read first; snake_case still works", () => {
  const camel = parseMessage({ id: "1", role: "agent", content: "x", createdAt: 5, created_at: 1, isBot: false, is_bot: 1,
    attachmentId: JSON.stringify(["https://a.test/conversations/c/attachments/1.png"]), attachment_id: null, attachmentPreviews: [null] });
  assert.deepEqual([camel.createdAt, camel.isBot, camel.attachments.length], [5, false, 1]);
  const snake = parseMessage({ id: "2", role: "user", content: "y", created_at: 7, is_bot: 0 });
  assert.deepEqual([snake.role, snake.createdAt], ["visitor", 7]);
});

test("resume answers: 409 means closed, 503 workspace_busy means the team is at capacity", async () => {
  const original = globalThis.fetch;
  try {
    globalThis.fetch = async () => json({ error: "conversation_closed" }, 409);
    await assert.rejects(createConversation("https://api.test", "t", undefined, SESSION), (error) => error.code === "conversation_closed");
    globalThis.fetch = async () => json({ error: "conflict" }, 409);
    await assert.rejects(createConversation("https://api.test", "t", undefined, SESSION), (error) => error.code === "conversation_closed");
    globalThis.fetch = async () => json({ error: "workspace_busy" }, 503);
    await assert.rejects(createConversation("https://api.test", "t"), (error) => error.code === "workspace_busy");
    globalThis.fetch = async (url) => String(url).endsWith("/auth/widget-token") ? json({ token: "v" }) : json({ error: "not_found" }, 404);
    await assert.rejects(fetchConversationHistory("https://api.test", "t", SESSION), (error) => error.status === 404);
  } finally { globalThis.fetch = original; }
});

async function sessionHarness({ historyStatus = "open" } = {}, run) {
  const originalFetch = globalThis.fetch;
  const originalSocket = globalThis.WebSocket;
  const calls = { created: 0, history: 0 };
  let status = historyStatus;
  globalThis.WebSocket = FakeSocket;
  FakeSocket.instances = [];
  globalThis.fetch = async (url, init = {}) => {
    const path = new URL(String(url)).pathname;
    if (path === "/widget/config") return json({ title: "Acme", theme: "light", primaryColor: "#000", greetingText: "Hi" });
    if (path === "/conversations") { if (!JSON.parse(init.body).conversationId) calls.created += 1; return json(SESSION); }
    if (path === "/auth/widget-token") return json({ token: "v" });
    if (path.endsWith("/history")) { calls.history += 1; return json({ status, messages: [] }); }
    return json({}, 404);
  };
  const storage = { saved: SESSION, load: async () => storage.saved, save: async (_, value) => { storage.saved = value; }, remove: async () => { storage.saved = null; } };
  let session, renderer;
  function Harness() { session = useChatSession({ tenantKey: "t", baseUrl: "https://api.test", visible: true, scope: "s", sessionStorage: storage }); return null; }
  const until = async (condition) => {
    for (let i = 0; i < 300 && !condition(); i++) await act(async () => { await new Promise((done) => setTimeout(done, 10)); });
    assert.ok(condition(), "timed out");
  };
  try {
    await act(async () => { renderer = create(React.createElement(Harness)); });
    await run({ get session() { return session; }, storage, calls, until, close: (value) => { status = value; } });
  } finally {
    if (renderer) await act(async () => renderer.unmount());
    globalThis.fetch = originalFetch;
    globalThis.WebSocket = originalSocket;
  }
}

test("a closed conversation stays on screen read-only; starting a new one forgets it, and the next message creates it", async () => {
  await sessionHarness({ historyStatus: "closed" }, async (chat) => {
    await chat.until(() => chat.session.closed === true);
    assert.equal(chat.session.phase, "active");
    assert.notEqual(chat.storage.saved, null, "the pair is kept while the closed conversation is shown");
    assert.equal(chat.session.hasConversation, true);
    let sent;
    await act(async () => { sent = await chat.session.send("too late"); });
    assert.equal(sent, false, "a closed conversation takes no messages");
    chat.close("open");
    await act(async () => { await chat.session.startNew(); });
    await chat.until(() => chat.session.phase === "ready");
    assert.equal(chat.session.closed, false);
    assert.equal(chat.storage.saved, null, "the stored pair is removed");
    assert.equal(chat.session.hasConversation, false);
    assert.equal(chat.session.messages.length, 0);
    await act(async () => { await chat.session.send("Hello again"); });
    await chat.until(() => chat.session.phase === "active");
    assert.equal(chat.calls.created, 1, "a new conversation was started by the message");
    assert.equal(FakeSocket.last().messages()[0].content, "Hello again");
  });
});

test("a socket closed with \"Conversation deleted\" is not reconnected and the pair is forgotten", async () => {
  await sessionHarness({}, async (chat) => {
    await chat.until(() => chat.session.phase === "active");
    const socket = FakeSocket.last();
    const sockets = FakeSocket.instances.length;
    await act(async () => { socket.readyState = 3; socket.onclose?.({ code: 1000, reason: "Conversation deleted" }); });
    await chat.until(() => chat.session.phase === "ready");
    assert.equal(chat.storage.saved, null);
    await act(async () => { await new Promise((done) => setTimeout(done, 1700)); });
    assert.equal(FakeSocket.instances.length, sockets, "no reconnect attempt");
  });
});
