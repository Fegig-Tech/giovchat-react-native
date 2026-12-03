const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const { test } = require("node:test");
const { React, act, create, FakeSocket } = require("./setup.cjs");

const { ChatClient, createConversation } = require(resolve(__dirname, "../src/client.ts"));
const { parseMessage } = require(resolve(__dirname, "../src/protocol.ts"));
const nps = require(resolve(__dirname, "../src/nps.ts"));
const { GiovChat } = require(resolve(__dirname, "../src/GiovChat.tsx"));
const { GIOVCHAT_STRINGS } = require(resolve(__dirname, "../src/i18n.ts"));

const FUTURE = 4_102_444_800_000;
const card = (extra = {}) => ({ type: "nps", requestId: "n1", closesAt: FUTURE, ...extra });
const message = (id, extra = {}) => ({ id, role: "agent", content: "How likely are you to recommend Acme?", createdAt: 10, isAutomated: true, blocks: [card()], ...extra });

test("an nps block is read from a message; a score of 0 is an answer; malformed blocks are ignored", () => {
  assert.deepEqual(parseMessage(message("m1", { blocks: [card({ score: 0, comment: "Meh" })] })).nps, { requestId: "n1", closesAt: FUTURE, score: 0, comment: "Meh" });
  assert.equal(parseMessage(message("m2", { blocks: [card({ score: 11 })] })).nps.score, undefined, "out of range is no answer");
  assert.equal(parseMessage(message("m3", { blocks: [{ type: "nps", requestId: "n1" }] })).nps, undefined, "closesAt is required");
  assert.equal(parseMessage(message("m4", { blocks: undefined })).nps, undefined);
  assert.equal(parseMessage(message("m5")).rating, undefined, "it is not a rating card");
});

test("the answer patches only its own card; closed and failure rules", () => {
  const messages = [parseMessage(message("m1")), parseMessage(message("m2", { blocks: [card({ requestId: "n2" })] }))];
  const next = nps.patchNps(messages, { requestId: "n1", score: 9, comment: "Great", closesAt: FUTURE + 1 });
  assert.deepEqual(next[0].nps, { requestId: "n1", closesAt: FUTURE + 1, score: 9, comment: "Great" });
  assert.strictEqual(next[1], messages[1]);
  assert.equal(nps.patchNps(next, { requestId: "n1", score: 3, closesAt: FUTURE + 2 })[0].nps.comment, undefined, "a new answer without a comment clears it");
  assert.equal(nps.npsPhase({ closesAt: 100 }, 99), "open");
  assert.equal(nps.npsPhase({ closesAt: 100 }, 100), "closed");
  assert.equal(nps.markNpsClosed(messages, "n1", 50)[0].nps.closesAt, 50);
  assert.equal(nps.npsFailure("nps_closed"), "closed");
  assert.equal(nps.npsFailure("request_not_found"), "closed");
  assert.equal(nps.npsFailure("invalid_nps"), "retry");
  assert.equal(nps.npsFailure("network"), "retry");
  assert.deepEqual(nps.parseNpsResult({ requestId: "n1", score: 0, comment: null, closesAt: 5, answeredAt: 4 }), { requestId: "n1", score: 0, closesAt: 5, answeredAt: 4 });
  assert.equal(nps.parseNpsResult({ requestId: "n1", score: 12, closesAt: 5 }), null);
});

test("every language ships the NPS strings", () => {
  for (const [locale, strings] of Object.entries(GIOVCHAT_STRINGS)) {
    for (const key of ["npsScale", "npsLow", "npsHigh", "npsClosed"]) assert.ok(strings[key].trim(), `${locale} ${key}`);
    assert.ok(strings.npsScore(7).includes("7") && strings.npsScore(7).includes("10"), locale);
    assert.ok(strings.npsThanks(7).includes("7/10"), locale);
  }
});

async function withClient(handler, run) {
  const originalFetch = globalThis.fetch;
  const originalSocket = globalThis.WebSocket;
  globalThis.WebSocket = FakeSocket;
  FakeSocket.instances = [];
  const requests = [];
  let tokens = 0;
  globalThis.fetch = async (url, init = {}) => {
    const { pathname } = new URL(String(url));
    const body = init.body ? JSON.parse(init.body) : undefined;
    if (pathname === "/auth/widget-token") { tokens += 1; return { ok: true, status: 200, json: async () => ({ token: `t${tokens}`, expiresAt: Math.floor(Date.now() / 1000) + 900 }), headers: { get: () => null } }; }
    requests.push({ pathname, body, auth: init.headers?.Authorization });
    const [status, data] = handler({ pathname, body });
    return { ok: status < 300, status, json: async () => data, headers: { get: () => null } };
  };
  try {
    const client = new ChatClient({ tenantKey: "t", baseUrl: "https://api.example.test" });
    await client.connect({ conversationId: "conv-1", sessionToken: "a".repeat(64) });
    await run(client, requests);
    client.disconnect();
  } finally { globalThis.fetch = originalFetch; globalThis.WebSocket = originalSocket; }
}

test("submitNps sends the documented body, checks input first and maps the refusals", async () => {
  let reply = [200, { requestId: "n1", score: 0, comment: null, closesAt: FUTURE, answeredAt: 1 }];
  await withClient(() => reply, async (client, requests) => {
    const result = await client.submitNps(0, { requestId: "n1", comment: " Meh " });
    assert.equal(result.score, 0);
    assert.deepEqual(requests[0].body, { score: 0, requestId: "n1", comment: "Meh" });
    assert.equal(requests[0].pathname, "/conversations/conv-1/nps");
    assert.equal(requests[0].auth, "Bearer t1");
    for (const bad of [-1, 11, 4.5]) await assert.rejects(client.submitNps(bad), (e) => e.code === "invalid_nps");
    await assert.rejects(client.submitNps(5, { comment: "x".repeat(1001) }), (e) => e.code === "invalid_nps");
    assert.equal(requests.length, 1, "nothing invalid is sent");
    reply = [409, { error: "nps_closed" }];
    await assert.rejects(client.submitNps(5, { requestId: "n1" }), (e) => e.code === "nps_closed");
    reply = [404, { error: "request_not_found" }];
    await assert.rejects(client.submitNps(5, { requestId: "n1" }), (e) => e.code === "request_not_found");
    reply = [400, { error: "invalid_nps" }];
    await assert.rejects(client.submitNps(5), (e) => e.code === "invalid_nps");
    reply = [200, { nonsense: true }];
    await assert.rejects(client.submitNps(5, { requestId: "n1" }), (e) => e.code === "invalid_response");
  });
});

test("conformance: fixture 06-nps.json through the SDK client", async () => {
  const fixture = JSON.parse(readFileSync(resolve(__dirname, "fixtures/06-nps.json"), "utf8"));
  const vars = { tenantId: "tenant-1" };
  const sub = (value) => JSON.parse(JSON.stringify(value).replace(/\{\{(\w+)\}\}/g, (_, name) => vars[name]));
  const requests = [];
  const originalFetch = globalThis.fetch;
  const originalSocket = globalThis.WebSocket;
  globalThis.WebSocket = FakeSocket;
  FakeSocket.instances = [];
  let step;
  let last = null;
  const concrete = (value) => {
    if (value === "<number>") return FUTURE;
    if (value === "<nonempty>") return "x";
    if (value && typeof value === "object" && !Array.isArray(value)) return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, concrete(inner)]));
    return value;
  };
  globalThis.fetch = async (url, init = {}) => {
    const { pathname } = new URL(String(url));
    const body = init.body ? JSON.parse(init.body) : undefined;
    requests.push({ pathname, method: init.method ?? "GET", headers: init.headers, body });
    const respond = (data, status = 200) => ({ ok: status < 300, status, json: async () => data, headers: { get: () => null } });
    if (pathname === "/conversations") return respond({ conversationId: "conv-1", sessionToken: "a".repeat(64) });
    if (pathname === "/auth/widget-token") return respond({ token: "visitor-token", expiresAt: Math.floor(Date.now() / 1000) + 900 });
    let out = concrete(sub(step.expect.body ?? {}));
    if (step.expect.status === 200 && pathname.endsWith("/nps")) { out = { requestId: vars.requestId, closesAt: FUTURE, answeredAt: 1, ...out }; last = out; }
    return respond(out, step.expect.status);
  };
  try {
    let client = null;
    let session = null;
    const received = [];
    for (step of fixture.steps) {
      if (step.http?.auth === "agent") {
        if (step.http.path.endsWith("/close")) {
          vars.requestId = "msg-nps-1";
          FakeSocket.last().receive({ id: vars.requestId, role: "agent", content: "How likely are you to recommend Acme?", createdAt: 20, isAutomated: true, blocks: [{ type: "nps", requestId: vars.requestId, closesAt: FUTURE }] });
        }
        continue;
      }
      if (step.http) {
        const { method, path, json, auth } = step.http;
        const target = sub(path);
        if (target === "/conversations") { session = await createConversation("https://api.example.test", vars.tenantId); vars.conversationId = session.conversationId; continue; }
        if (target === "/auth/widget-token" || !auth) continue;
        const before = requests.length;
        const body = json ? sub(json) : {};
        const outcome = await client.submitNps(body.score, { comment: body.comment, requestId: body.requestId }).then((value) => ({ value }), (error) => ({ error }));
        if (step.expect.status === 400) {
          assert.equal(outcome.error?.code, step.expect.body.error);
          assert.equal(requests.length, before, "nothing invalid is sent");
          continue;
        }
        const sent = requests.slice(before).find((r) => r.pathname === target);
        assert.ok(sent, `${step.note}: the SDK called ${target}`);
        assert.equal(sent.method, method);
        assert.equal(sent.headers.Authorization, "Bearer visitor-token");
        for (const [key, value] of Object.entries(body)) assert.deepEqual(sent.body[key], value, `${step.note}: body.${key}`);
        if (step.expect.status === 200) {
          const wanted = concrete(sub(step.expect.body));
          assert.equal(outcome.error, undefined, `${step.note}: ${outcome.error?.code}`);
          assert.equal(outcome.value.score, wanted.score);
          if (wanted.comment === null) assert.equal(outcome.value.comment, undefined);
          else if (wanted.comment) assert.equal(outcome.value.comment, wanted.comment);
        } else assert.equal(outcome.error?.code, step.expect.body.error, `${step.note}: error code`);
        continue;
      }
      if (step.connect) {
        client = new ChatClient({ tenantKey: vars.tenantId, baseUrl: "https://api.example.test" });
        client.onMessage((m) => received.push(m));
        await client.connect(session);
        continue;
      }
      if (step.send) {
        client.send(step.send.frame.content);
        const sent = FakeSocket.last().messages().at(-1);
        FakeSocket.last().receive({ type: "message_ack", clientMessageId: sent.clientMessageId, message: { id: "v1", role: "visitor", content: sent.content, createdAt: 15 } });
        continue;
      }
      if (step.receive && step.receive.match.blocks) {
        const got = received.find((m) => m.id === vars.requestId);
        assert.ok(got, "the card arrived as a chat message");
        assert.equal(got.nps.requestId, vars.requestId);
        assert.ok(got.content.length > 0);
      }
    }
    assert.equal(last.score, 0);
    client.disconnect();
  } finally { globalThis.fetch = originalFetch; globalThis.WebSocket = originalSocket; }
});

// --- The chat screen ---

globalThis.RENDER_LIST_ROWS = true;
const texts = (renderer) => renderer.root.findAllByType("Text").map((node) => [].concat(node.props.children).flat(3).filter((child) => typeof child === "string").join(""));
const byId = (renderer, id) => renderer.root.findAllByProps({ testID: id });

async function withChat(answer, run) {
  const originalFetch = globalThis.fetch;
  const originalSocket = globalThis.WebSocket;
  globalThis.WebSocket = FakeSocket;
  FakeSocket.instances = [];
  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    const { pathname } = new URL(String(url));
    const body = init.body ? JSON.parse(init.body) : undefined;
    const respond = (data, status = 200) => ({ ok: status < 300, status, json: async () => data, headers: { get: () => null } });
    if (pathname === "/widget/config") return respond({ title: "Acme", theme: "light", primaryColor: "#123456", greetingText: "Hi" });
    if (pathname === "/conversations") return respond({ conversationId: "c2", sessionToken: "c".repeat(64) });
    if (pathname === "/auth/widget-token") return respond({ token: "t", expiresAt: Math.floor(Date.now() / 1000) + 900 });
    if (pathname.endsWith("/history")) return respond({ status: "open", messages: [] });
    if (pathname.endsWith("/nps")) { calls.push(body); const [status, data] = answer(body); return respond(data, status); }
    return respond({});
  };
  try { await run(calls); } finally { globalThis.fetch = originalFetch; globalThis.WebSocket = originalSocket; }
}
async function until(condition) {
  for (let i = 0; i < 100 && !condition(); i++) await act(async () => { await new Promise((done) => setTimeout(done, 10)); });
  assert.ok(condition(), "timed out");
}
async function mount() {
  let renderer;
  await act(async () => { renderer = create(React.createElement(GiovChat, { tenantKey: "t", mode: "fullscreen", locale: "en" })); });
  await until(() => renderer.root.findAllByProps({ accessibilityLabel: "Send message" }).length > 0);
  await act(async () => renderer.root.findByType("TextInput").props.onChangeText("My parcel is late"));
  await act(async () => { await renderer.root.findByProps({ accessibilityLabel: "Send message" }).props.onPress(); });
  await until(() => FakeSocket.instances.length > 0 && FakeSocket.last().readyState === 1);
  await act(async () => { await new Promise((done) => setTimeout(done, 30)); });
  return renderer;
}
const press = (widget, id) => act(async () => { await byId(widget, id)[0].props.onPress(); });

test("the card is drawn with 0 to 10, answered with Send, shown as Thanks, changed, then read-only when closed", async () => {
  let reply = (body) => [200, { requestId: "n1", score: body.score, ...(body.comment ? { comment: body.comment } : {}), closesAt: FUTURE, answeredAt: 1 }];
  await withChat((body) => reply(body), async (calls) => {
    const widget = await mount();
    await act(async () => FakeSocket.last().receive(message("card-1")));
    assert.ok(texts(widget).includes("How likely are you to recommend Acme?"), "the question is the bubble text");
    for (let n = 0; n <= 10; n++) assert.equal(byId(widget, `giov-nps-score-${n}`)[0].props.accessibilityRole, "radio");
    assert.equal(byId(widget, "giov-nps-score-0")[0].props.accessibilityLabel, "0 out of 10");
    assert.equal(byId(widget, "giov-nps-send")[0].props.disabled, true, "Send waits for a score");
    assert.equal(byId(widget, "giov-nps-comment").length, 0, "the comment appears once a score is picked");

    await press(widget, "giov-nps-score-0");
    assert.equal(byId(widget, "giov-nps-score-0")[0].props.accessibilityState.checked, true);
    await press(widget, "giov-nps-score-9");
    await act(async () => byId(widget, "giov-nps-comment")[0].props.onChangeText("Quick answer"));
    await press(widget, "giov-nps-send");
    assert.deepEqual(calls[0], { score: 9, requestId: "n1", comment: "Quick answer" });
    assert.ok(texts(widget).includes("Thanks · 9/10"));
    assert.ok(texts(widget).includes("Quick answer"));

    await press(widget, "giov-nps-change");
    await press(widget, "giov-nps-score-0");
    await press(widget, "giov-nps-send");
    assert.equal(calls[1].score, 0);
    assert.ok(texts(widget).includes("Thanks · 0/10"), "a score of 0 is an answer");

    // A failed change rolls back with a message.
    reply = () => [500, {}];
    await press(widget, "giov-nps-change");
    await press(widget, "giov-nps-score-5");
    await press(widget, "giov-nps-send");
    assert.ok(texts(widget).includes(GIOVCHAT_STRINGS.en.ratingFailed), "error state");
    // A closed refusal makes it read-only.
    reply = () => [409, { error: "nps_closed" }];
    await press(widget, "giov-nps-send");
    assert.equal(byId(widget, "giov-nps-form").length, 0);
    assert.equal(byId(widget, "giov-nps-change").length, 0, "no Change once it is closed");
    assert.ok(texts(widget).includes("Thanks · 0/10"), "the earlier answer stays, read-only");
    await act(async () => widget.unmount());
  });
});

test("a card past closesAt is read-only, and an answered one past it shows no Change", async () => {
  await withChat(() => [200, {}], async () => {
    const widget = await mount();
    await act(async () => FakeSocket.last().receive(message("card-1", { blocks: [card({ closesAt: 1 })] })));
    assert.equal(byId(widget, "giov-nps-closed").length, 1);
    await act(async () => FakeSocket.last().receive(message("card-2", { blocks: [card({ requestId: "n2", score: 8, closesAt: 1 })] })));
    assert.equal(byId(widget, "giov-nps-done").length, 1);
    assert.equal(byId(widget, "giov-nps-change").length, 0);
    assert.ok(texts(widget).includes("Thanks · 8/10"));
    await act(async () => widget.unmount());
  });
});
