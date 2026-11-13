const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const { test } = require("node:test");
const { React, act, create, FakeSocket } = require("./setup.cjs");

const { ChatClient, createConversation, fetchConversationHistory } = require(resolve(__dirname, "../src/client.ts"));
const { parseMessage } = require(resolve(__dirname, "../src/protocol.ts"));
const rating = require(resolve(__dirname, "../src/rating.ts"));
const { GiovChat } = require(resolve(__dirname, "../src/GiovChat.tsx"));
const { useGiovRating, readRating } = require(resolve(__dirname, "../src/ratingStore.ts"));
const { GIOVCHAT_STRINGS } = require(resolve(__dirname, "../src/i18n.ts"));

const FUTURE = 4_102_444_800_000;
const card = (extra = {}) => ({ type: "rating", requestId: "r1", closesAt: FUTURE, ...extra });
const message = (id, extra = {}) => ({ id, role: "agent", content: "How did we do? Please rate this conversation.", createdAt: 10, blocks: [card()], ...extra });

// ─── Parsing, patching, state ────────────────────────────────────────────────────────────────────

test("a rating block is read from a message; other and malformed blocks are ignored", () => {
  const parsed = parseMessage(message("m1", { blocks: [{ type: "buttons", buttons: [] }, card({ score: 4, comment: "Fast", url: "https://x.test/rate/r1#k=abc" })] }));
  assert.deepEqual(parsed.rating, { requestId: "r1", closesAt: FUTURE, url: "https://x.test/rate/r1#k=abc", score: 4, comment: "Fast" });
  assert.equal(parseMessage(message("m2", { blocks: [{ type: "rating", requestId: "r1" }, { type: "mystery" }] })).rating, undefined, "closesAt is required");
  assert.equal(parseMessage(message("m3", { blocks: [card({ score: 9, comment: "x", url: "javascript:alert(1)" })] })).rating.score, undefined, "an out-of-range score is not an answer");
  assert.equal(parseMessage(message("m3", { blocks: [card({ url: "http://insecure.test/r" })] })).rating.url, undefined, "only https links are kept");
  assert.equal(parseMessage(message("m4", { blocks: undefined })).rating, undefined);
  assert.equal(parseMessage(message("m5", { blocks: [card({ state: "replaced" })] })).rating.state, "replaced");
});

test("history rows carry the visitor's thumb on GiovBot answers only", () => {
  const row = { id: "a1", role: "agent", content: "Hi", created_at: 5, is_bot: 1, feedback: "down" };
  assert.equal(parseMessage(row).feedback, "down");
  assert.equal(parseMessage({ ...row, feedback: "sideways" }).feedback, undefined);
  assert.equal(parseMessage({ ...row, is_bot: 0 }).feedback, undefined, "a person's message takes no thumb");
});

test("the rating frame patches the card of its message, and only that one", () => {
  const frame = rating.parseRatingFrame({ type: "rating", conversationId: "c", requestId: "r1", messageId: "m1", closesAt: FUTURE + 5, score: 5, comment: "Great" });
  assert.deepEqual(frame, { requestId: "r1", messageId: "m1", closesAt: FUTURE + 5, score: 5, comment: "Great" });
  const messages = [parseMessage(message("m1")), parseMessage(message("m2", { blocks: [card({ requestId: "r2" })] }))];
  const next = rating.patchRating(messages, frame);
  assert.equal(next[0].rating.score, 5);
  assert.equal(next[0].rating.comment, "Great");
  assert.equal(next[0].rating.closesAt, FUTURE + 5);
  assert.strictEqual(next[1], messages[1]);
  // A frame without a score means no answer yet.
  const cleared = rating.patchRating(next, rating.parseRatingFrame({ type: "rating", requestId: "r1", closesAt: FUTURE }));
  assert.equal(cleared[0].rating.score, undefined);
  assert.equal(cleared[0].rating.comment, undefined);
  // A frame with a score and no comment means the comment was removed.
  const kept = rating.patchRating(next, rating.parseRatingFrame({ type: "rating", requestId: "r1", messageId: "m1", closesAt: FUTURE + 5, score: 5 }));
  assert.equal(kept[0].rating.score, 5);
  assert.equal(kept[0].rating.comment, undefined);
  // The same frame for another message id changes nothing.
  assert.strictEqual(rating.patchRating(messages, { ...frame, messageId: "zzz" }), messages);
  assert.equal(rating.parseRatingFrame({ type: "rating", requestId: "r1" }), null, "closesAt is required");
  assert.equal(rating.parseRatingFrame({ type: "message", requestId: "r1", closesAt: 1 }), null);
});

test("a frame can announce a replacement; a newer card hides an older unanswered one at once", () => {
  const messages = [parseMessage(message("m1")), parseMessage(message("m2", { createdAt: 20, blocks: [card({ requestId: "r2" })] }))];
  const replaced = rating.patchRating(messages, rating.parseRatingFrame({ type: "rating", requestId: "r2", messageId: "m2", closesAt: FUTURE, state: "replaced" }));
  assert.equal(replaced[1].rating.state, "replaced");
  assert.equal(rating.ratingPhase(replaced[1].rating, Date.now()), "hidden");
  const superseded = rating.supersedeRatings(messages);
  assert.equal(superseded[0].rating.state, "replaced", "the old unanswered card is hidden");
  assert.equal(superseded[1].rating.state, undefined);
  // An answered card keeps its answer when a newer card arrives.
  const answered = [parseMessage(message("m1", { blocks: [card({ score: 3 })] })), messages[1]];
  assert.equal(rating.supersedeRatings(answered)[0].rating.state, undefined);
  assert.strictEqual(rating.supersedeRatings([messages[1]])[0], messages[1], "a single card is untouched");
});

test("the open card: hidden, open, closed by the clock; the pending request is the newest open card", () => {
  const now = 1_000_000;
  assert.equal(rating.ratingPhase({ closesAt: now + 1 }, now), "open");
  assert.equal(rating.ratingPhase({ closesAt: now }, now), "closed", "read-only from closesAt on");
  assert.equal(rating.ratingPhase({ closesAt: now + 1, state: "replaced" }, now), "hidden");
  const messages = [parseMessage(message("m1", { blocks: [card({ closesAt: now - 1 })] })), parseMessage(message("m2", { createdAt: 20, blocks: [card({ requestId: "r2", closesAt: now + 5, score: 2, comment: "Meh" })] }))];
  assert.deepEqual(rating.pendingRatingRequest(messages, now), { requestId: "r2", messageId: "m2", closesAt: now + 5, answered: true, score: 2, comment: "Meh" });
  assert.equal(rating.pendingRatingRequest(messages, now + 10), null, "closed by the clock");
  assert.equal(rating.pendingRatingRequest([], now), null);
});

test("refusals map to typed errors; a 404 with no code is a server without the routes", () => {
  const code = (status, body, retry) => rating.ratingError(status, body, retry).code;
  assert.equal(code(400, { error: "invalid_rating" }), "invalid_rating");
  assert.equal(code(400, { error: "invalid_feedback" }), "invalid_feedback");
  assert.equal(code(404, { error: "request_not_found" }), "request_not_found");
  assert.equal(code(404, { error: "message_not_found" }), "message_not_found");
  assert.equal(code(409, { error: "request_replaced" }), "request_replaced");
  assert.equal(code(409, { error: "rating_closed" }), "rating_closed");
  assert.equal(code(429, { error: "too_many_changes" }), "too_many_changes");
  assert.equal(code(404, null), "unsupported");
  assert.equal(code(404, { error: "not_found" }), "unsupported");
  assert.equal(code(401, { error: "unauthorized" }), "invalid_session");
  assert.equal(code(403, { error: "suspended" }), "invalid_session");
  assert.equal(code(500, {}), "server");
  const limited = rating.ratingError(429, { error: "rate_limited" }, "17");
  assert.equal(limited.code, "rate_limited");
  assert.equal(limited.retryAfterSeconds, 17);
  assert.equal(rating.ratingFailure("rating_closed"), "closed");
  assert.equal(rating.ratingFailure("request_replaced"), "replaced");
  assert.equal(rating.ratingFailure("rate_limited"), "retry");
});

test("thumbs: the same thumb again takes the vote back; never under streaming drafts or the rating request", () => {
  assert.equal(rating.nextFeedback(undefined, "up"), "up");
  assert.equal(rating.nextFeedback("up", "up"), "none");
  assert.equal(rating.nextFeedback("up", "down"), "down");
  const answer = parseMessage({ id: "a1", role: "agent", content: "Hi", createdAt: 1, isBot: true });
  assert.equal(rating.canVoteOn(answer), true);
  assert.equal(rating.canVoteOn({ ...answer, isStreaming: true }), false);
  assert.equal(rating.canVoteOn({ ...answer, id: "stream:s1" }), false);
  assert.equal(rating.canVoteOn(parseMessage(message("m1", { isBot: true }))), false, "a GiovBot rating request gets no thumbs");
  assert.equal(rating.canVoteOn(parseMessage({ id: "p1", role: "agent", content: "Hi", createdAt: 1 })), false);
  const voted = rating.applyFeedback([answer], "a1", "down");
  assert.equal(voted[0].feedback, "down");
  assert.equal(rating.applyFeedback(voted, "a1", "none")[0].feedback, undefined);
});

test("every language ships the rating strings", () => {
  for (const [locale, strings] of Object.entries(GIOVCHAT_STRINGS)) {
    for (let score = 1; score <= 5; score++) assert.ok(strings.ratingFace(score).trim(), `${locale} face ${score}`);
    assert.notEqual(strings.ratingFace(1), strings.ratingFace(5), locale);
    assert.ok(strings.ratingWait(7).includes("7"), locale);
  }
});

// ─── The transport against fixture 05-ratings.json ─────────────────────────────────────────────

/** Replays the visitor steps of the shared fixture through the SDK client; the fake server answers what each step expects. */
test("conformance: fixture 05-ratings.json through the SDK client", async () => {
  const fixture = JSON.parse(readFileSync(resolve(__dirname, "fixtures/05-ratings.json"), "utf8"));
  const vars = { tenantId: "tenant-1" };
  const sub = (value) => JSON.parse(JSON.stringify(value).replace(/\{\{(\w+)\}\}/g, (_, name) => vars[name]));
  const requests = [];
  const originalFetch = globalThis.fetch;
  const originalSocket = globalThis.WebSocket;
  globalThis.WebSocket = FakeSocket;
  FakeSocket.instances = [];
  let step;
  let cardMessage = null;
  let lastAnswer = null;
  const concrete = (value) => {
    if (value === "<number>") return FUTURE;
    if (value === "<nonempty>") return "x";
    if (Array.isArray(value)) return value.map(concrete);
    if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, concrete(inner)]));
    return value;
  };
  globalThis.fetch = async (url, init = {}) => {
    const { pathname } = new URL(String(url));
    const body = init.body ? JSON.parse(init.body) : undefined;
    requests.push({ pathname, method: init.method ?? "GET", headers: init.headers, body });
    const respond = (data, status = 200) => ({ ok: status < 300, status, json: async () => data, headers: { get: () => null } });
    if (pathname === "/conversations") return respond({ conversationId: "conv-1", sessionToken: "a".repeat(64) });
    if (pathname === "/auth/widget-token") return respond({ token: "visitor-token", expiresAt: Math.floor(Date.now() / 1000) + 900 });
    if (pathname.endsWith("/history")) {
      const answered = lastAnswer ? { ...cardMessage.blocks[0], score: lastAnswer.score } : cardMessage.blocks[0];
      return respond({ status: "open", messages: [{ ...cardMessage, role: "agent", blocks: [answered] }] });
    }
    const expected = step.expect;
    let out = concrete(sub(expected.body ?? {}));
    if (expected.status === 200 && pathname.endsWith("/rating")) {
      out = { requestId: vars.requestId, closesAt: FUTURE, ratedAt: 1, ...out };
      lastAnswer = out;
    }
    return respond(out, expected.status);
  };
  const frames = [];
  try {
    let client = null;
    let session = null;
    const received = [];
    for (step of fixture.steps) {
      if (step.http?.auth === "agent") {
        // The team's request (outside the visitor spec): the server pushes a card.
        vars.requestId = "req-1";
        vars.ratingMessageId = "msg-rating-1";
        cardMessage = { id: vars.ratingMessageId, role: "agent", content: "How did we do? Please rate this conversation.", createdAt: 20, blocks: [{ type: "rating", requestId: vars.requestId, closesAt: FUTURE }] };
        FakeSocket.last().receive(cardMessage);
        continue;
      }
      if (step.http) {
        const { method, path, json, auth } = step.http;
        const target = sub(path);
        if (target === "/conversations" && method === "POST") {
          session = await createConversation("https://api.example.test", vars.tenantId);
          vars.conversationId = session.conversationId;
          continue;
        }
        if (target === "/auth/widget-token") continue; // the client fetches its visitor token itself
        if (target.endsWith("/history")) {
          const history = await fetchConversationHistory("https://api.example.test", vars.tenantId, session);
          const patched = history.messages.find((m) => m.id === vars.ratingMessageId);
          assert.equal(patched.rating.score, lastAnswer.score, "history returns the card with the answer applied");
          continue;
        }
        if (!auth) continue; // the SDK always sends the visitor token; a missing one cannot be produced through it
        const before = requests.length;
        const body = json ? sub(json) : {};
        let outcome;
        if (target.endsWith("/rating")) {
          outcome = await client.submitRating(body.score, { comment: body.comment, requestId: body.requestId }).then((value) => ({ value }), (error) => ({ error }));
        } else {
          const messageId = decodeURIComponent(target.split("/")[4]);
          outcome = await client.submitAnswerFeedback(messageId, body.value, { reason: body.reason }).then((value) => ({ value }), (error) => ({ error }));
        }
        // A score outside 1 to 5 is refused on the device with the same code the server uses.
        if (step.expect.status === 400) {
          assert.equal(outcome.error?.code, step.expect.body.error);
          assert.equal(requests.length, before, "nothing invalid is sent");
          continue;
        }
        const sent = requests.slice(before).find((r) => r.pathname === target);
        assert.ok(sent, `${step.note}: the SDK called ${target}`);
        assert.equal(sent.method, method);
        assert.equal(sent.headers.Authorization, "Bearer visitor-token", `${step.note}: visitor token`);
        if (json) for (const [key, value] of Object.entries(body)) assert.deepEqual(sent.body[key], value, `${step.note}: body.${key}`);
        if (step.expect.status === 200) {
          assert.equal(outcome.error, undefined, `${step.note}: ${outcome.error?.code}`);
          if (target.endsWith("/rating")) {
            const wanted = concrete(sub(step.expect.body));
            assert.equal(outcome.value.score, wanted.score);
            assert.equal(outcome.value.requestId, wanted.requestId ?? outcome.value.requestId);
            assert.equal(typeof outcome.value.closesAt, "number");
            if (wanted.comment === null) assert.equal(outcome.value.comment, undefined);
            else if (wanted.comment) assert.equal(outcome.value.comment, wanted.comment);
          }
        } else {
          assert.equal(outcome.error?.code, step.expect.body.error, `${step.note}: error code`);
        }
        continue;
      }
      if (step.connect) {
        client = new ChatClient({ tenantKey: vars.tenantId, baseUrl: "https://api.example.test" });
        client.onMessage((m) => received.push(["message", m]));
        client.onRating((f) => frames.push(f));
        await client.connect(session);
        continue;
      }
      if (step.send) {
        client.send(step.send.frame.content);
        const sent = FakeSocket.last().messages().at(-1);
        assert.equal(sent.content, step.send.frame.content);
        FakeSocket.last().receive({ type: "message_ack", clientMessageId: sent.clientMessageId, message: { id: "v1", role: "visitor", content: sent.content, createdAt: 15 } });
        continue;
      }
      if (step.receive) {
        const match = step.receive.match;
        if (match.type === "message_ack") continue;
        if (match.type === "rating") {
          // The server echoes the changed answer on the socket.
          FakeSocket.last().receive({ type: "rating", conversationId: vars.conversationId, requestId: vars.requestId, messageId: vars.ratingMessageId, closesAt: FUTURE, score: lastAnswer.score });
          const frame = frames.at(-1);
          assert.equal(frame.requestId, vars.requestId);
          assert.equal(frame.messageId, vars.ratingMessageId);
          assert.equal(frame.score, match.score);
          continue;
        }
        const got = received.find(([, m]) => m.id === sub(match.id));
        assert.ok(got, "the card arrived as a chat message");
        assert.equal(got[1].rating.requestId, vars.requestId);
        assert.equal(typeof got[1].rating.closesAt, "number");
        assert.ok(got[1].content.length > 0);
      }
    }
    client.disconnect();
  } finally {
    globalThis.fetch = originalFetch;
    globalThis.WebSocket = originalSocket;
  }
});

// ─── The client's calls ─────────────────────────────────────────────────────────────────────────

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
    const [status, data, headers = {}] = handler({ pathname, body, count: requests.length, auth: init.headers?.Authorization });
    return { ok: status < 300, status, json: async () => data, headers: { get: (name) => headers[name] ?? null } };
  };
  try {
    const client = new ChatClient({ tenantKey: "t", baseUrl: "https://api.example.test" });
    await client.connect({ conversationId: "conv-1", sessionToken: "a".repeat(64) });
    await run(client, requests);
    client.disconnect();
  } finally { globalThis.fetch = originalFetch; globalThis.WebSocket = originalSocket; }
}

test("submitRating sends the documented body, checks input first and renews the token once on 401", async () => {
  await withClient(({ count, auth }) => count === 1 ? [401, { error: "unauthorized" }] : [200, { requestId: "r1", score: 4, comment: "Quick", closesAt: FUTURE, ratedAt: 5 }], async (client, requests) => {
    const result = await client.submitRating(4, { comment: "  Quick  ", requestId: "r1" });
    assert.deepEqual(result, { requestId: "r1", score: 4, comment: "Quick", closesAt: FUTURE, ratedAt: 5 });
    assert.deepEqual(requests.map((r) => [r.pathname, r.auth]), [["/conversations/conv-1/rating", "Bearer t1"], ["/conversations/conv-1/rating", "Bearer t2"]]);
    assert.deepEqual(requests[1].body, { score: 4, requestId: "r1", comment: "Quick" });
    await assert.rejects(client.submitRating(0), { code: "invalid_rating" });
    await assert.rejects(client.submitRating(2.5), { code: "invalid_rating" });
    await assert.rejects(client.submitRating(3, { comment: "x".repeat(1001) }), { code: "invalid_rating" });
    assert.equal(requests.length, 2, "nothing invalid reaches the server");
  });
});

test("answer feedback: body, reason only with down, and refusals", async () => {
  await withClient(({ body }) => body.value === "up" ? [200, { messageId: "a1", value: "up", reason: null }]
    : body.value === "down" ? [404, { error: "message_not_found" }] : [200, { messageId: "a1", value: null, reason: null }], async (client, requests) => {
    await client.submitAnswerFeedback("a1", "up", { reason: "ignored" });
    assert.deepEqual(requests[0].body, { value: "up" }, "a reason is kept only with down");
    await assert.rejects(client.submitAnswerFeedback("a1", "down", { reason: "wrong" }), { code: "message_not_found" });
    assert.deepEqual(requests[1].body, { value: "down", reason: "wrong" });
    await client.submitAnswerFeedback("a/1", "none");
    assert.equal(requests[2].pathname, "/conversations/conv-1/messages/a%2F1/feedback");
    await assert.rejects(client.submitAnswerFeedback("a1", "maybe"), { code: "invalid_feedback" });
    await assert.rejects(client.submitAnswerFeedback("a1", "down", { reason: "x".repeat(301) }), { code: "invalid_feedback" });
  });
});

test("an old server (404 with no code) marks ratings unsupported; a rate limit carries its pause", async () => {
  await withClient(({ body }) => body.score === 5 ? [429, { error: "rate_limited" }, { "Retry-After": "9" }] : [404, {}], async (client) => {
    await assert.rejects(client.submitRating(5), (error) => error.code === "rate_limited" && error.retryAfterSeconds === 9);
    assert.equal(client.ratingsUnsupported, false);
    await assert.rejects(client.submitRating(3), { code: "unsupported" });
    assert.equal(client.ratingsUnsupported, true);
  });
});

test("unknown frames and blocks do not disturb the client", async () => {
  await withClient(() => [200, {}], async (client) => {
    const seen = [];
    client.onMessage((m) => seen.push(m));
    client.onRating((f) => seen.push(f));
    const socket = FakeSocket.last();
    socket.receive({ type: "rating", requestId: "r1" });
    socket.receive({ type: "future_frame", x: 1 });
    socket.receive({ id: "m1", role: "agent", content: "Hi", createdAt: 1, blocks: [{ type: "from_the_future" }] });
    assert.equal(seen.length, 1);
    assert.equal(seen[0].rating, undefined);
  });
});

// ─── The chat screen and the public API ───────────────────────────────────────────────────────────

globalThis.RENDER_LIST_ROWS = true; // draw the message rows
const flatten = (style) => Array.isArray(style) ? Object.assign({}, ...style.map(flatten)) : style || {};
const texts = (renderer) => renderer.root.findAllByType("Text").map((node) => [].concat(node.props.children).flat(3).filter((child) => typeof child === "string").join(""));
const allText = (node) => node == null ? "" : typeof node === "string" ? node : Array.isArray(node) ? node.map(allText).join("") : allText(node.children);
const byId = (renderer, id) => renderer.root.findAllByProps({ testID: id });

async function withChat(options, run) {
  const originalFetch = globalThis.fetch;
  const originalSocket = globalThis.WebSocket;
  globalThis.WebSocket = FakeSocket;
  FakeSocket.instances = [];
  const calls = [];
  const starts = [];
  const state = { answers: [], feedback: [], rating: options.rating ?? (() => [200, null]) };
  globalThis.fetch = async (url, init = {}) => {
    const { pathname } = new URL(String(url));
    const body = init.body ? JSON.parse(init.body) : undefined;
    const respond = (data, status = 200, headers = {}) => ({ ok: status < 300, status, json: async () => data, headers: { get: (name) => headers[name] ?? null } });
    if (pathname === "/widget/config") return respond({ title: "Acme", theme: "light", primaryColor: "#123456", greetingText: "Hi", botEnabled: true, botName: "Atlas" });
    if (pathname === "/conversations") {
      if (body?.conversationId && options.resumeClosed) return respond({ error: "conversation_closed" }, 409);
      if (!body?.conversationId) starts.push(1);
      return respond({ conversationId: body?.conversationId ?? "c2", sessionToken: "c".repeat(64) });
    }
    if (pathname === "/auth/widget-token") return respond({ token: "t", expiresAt: Math.floor(Date.now() / 1000) + 900 });
    if (pathname.endsWith("/history")) {
      if (options.historyStatus) return respond({ error: "unauthorized" }, options.historyStatus);
      return respond({ status: options.status ?? "open", messages: options.history ?? [] });
    }
    if (pathname.endsWith("/rating")) {
      calls.push(["rating", body]);
      const [status, data] = options.rating ? options.rating(body) : [200, { requestId: body.requestId ?? "r1", score: body.score, ...(body.comment ? { comment: body.comment } : {}), closesAt: FUTURE, ratedAt: 1 }];
      return respond(data, status);
    }
    if (pathname.includes("/feedback")) {
      calls.push(["feedback", pathname.split("/")[4], body]);
      const [status, data] = options.feedback ? options.feedback(body) : [200, { messageId: "x", value: body.value === "none" ? null : body.value, reason: null }];
      return respond(data, status);
    }
    return respond({});
  };
  const state2 = { calls, starts };
  try { await run(state2); } finally { globalThis.fetch = originalFetch; globalThis.WebSocket = originalSocket; }
}

async function mount(props) {
  let renderer;
  await act(async () => { renderer = create(React.createElement(GiovChat, { tenantKey: "t", mode: "fullscreen", locale: "en", ...props })); });
  for (let i = 0; i < 100 && renderer.root.findAllByProps({ accessibilityLabel: "Send message" }).length === 0; i++) await act(async () => { await new Promise((done) => setTimeout(done, 10)); });
  return renderer;
}
async function until(condition) {
  for (let i = 0; i < 100 && !condition(); i++) await act(async () => { await new Promise((done) => setTimeout(done, 10)); });
  assert.ok(condition(), "timed out");
}
async function start(widget) {
  await act(async () => widget.root.findByType("TextInput").props.onChangeText("My parcel is late"));
  await act(async () => { await widget.root.findByProps({ accessibilityLabel: "Send message" }).props.onPress(); });
  await until(() => FakeSocket.instances.length > 0 && FakeSocket.last().readyState === 1);
  await act(async () => { await new Promise((done) => setTimeout(done, 30)); });
}
const press = (widget, id) => act(async () => { await byId(widget, id)[0].props.onPress(); });

test("the card is drawn, answered with a face and Send, shown as Thanks, then changed; the frame patches it live", async () => {
  const events = [];
  await withChat({}, async ({ calls }) => {
    const widget = await mount({ onRatingRequested: (r) => events.push(["requested", r.requestId]), onRatingSubmitted: (r) => events.push(["submitted", r.score]) });
    await start(widget);
    await act(async () => FakeSocket.last().receive(message("card-1")));
    assert.ok(allText(widget.toJSON()).includes("How did we do? Please rate this conversation."), "the sentence is the bubble text");
    assert.equal(byId(widget, "giov-rating-face-5")[0].props.accessibilityLabel, "Great");
    assert.equal(byId(widget, "giov-rating-face-1")[0].props.accessibilityRole, "radio");
    assert.equal(byId(widget, "giov-rating-send")[0].props.disabled, true, "Send waits for a face");
    assert.deepEqual(events, [["requested", "r1"]]);

    await press(widget, "giov-rating-face-4");
    assert.equal(byId(widget, "giov-rating-face-4")[0].props.accessibilityState.checked, true);
    await act(async () => byId(widget, "giov-rating-comment")[0].props.onChangeText("Quick answer"));
    await press(widget, "giov-rating-send");
    assert.deepEqual(calls[0], ["rating", { score: 4, requestId: "r1", comment: "Quick answer" }]);
    assert.ok(texts(widget).includes("Thanks · Good"), "the chosen face and Thanks");
    assert.ok(texts(widget).includes("Quick answer"));
    assert.deepEqual(events.slice(1), [["submitted", 4]]);

    // Change it.
    await press(widget, "giov-rating-change");
    await press(widget, "giov-rating-face-2");
    await press(widget, "giov-rating-send");
    assert.equal(calls[1][1].score, 2);
    assert.ok(texts(widget).includes("Thanks · Bad"));

    // Another device changes it.
    await act(async () => FakeSocket.last().receive({ type: "rating", conversationId: "c", requestId: "r1", messageId: "card-1", closesAt: FUTURE, score: 5 }));
    assert.ok(texts(widget).includes("Thanks · Great"));
    // The team asks again: the card is replaced and draws nothing.
    await act(async () => FakeSocket.last().receive({ type: "rating", conversationId: "c", requestId: "r1", messageId: "card-1", closesAt: FUTURE, state: "replaced" }));
    assert.equal(byId(widget, "giov-rating-done").length, 0);
    assert.equal(byId(widget, "giov-rating-form").length, 0);
    await act(async () => widget.unmount());
  });
});

test("a failed answer rolls back with a message; closed and replaced refusals make the card read-only or hide it", async () => {
  let answer = () => [500, {}];
  await withChat({ rating: (body) => answer(body) }, async () => {
    const widget = await mount({});
    await start(widget);
    await act(async () => FakeSocket.last().receive(message("card-1")));
    await press(widget, "giov-rating-face-3");
    await press(widget, "giov-rating-send");
    assert.ok(texts(widget).includes("Couldn't send. Please try again."), "a network or server failure can be retried");
    assert.equal(byId(widget, "giov-rating-form").length, 1, "the form is back");
    answer = () => [429, { error: "too_many_changes" }];
    await press(widget, "giov-rating-send");
    assert.ok(texts(widget).includes("You have changed this rating too many times."));
    answer = () => [429, { error: "rate_limited" }];
    await press(widget, "giov-rating-send");
    assert.ok(texts(widget).some((t) => t.startsWith("Too many requests. Please wait 30 s")));
    answer = () => [409, { error: "rating_closed" }];
    await press(widget, "giov-rating-send");
    assert.equal(byId(widget, "giov-rating-closed").length, 1, "read-only");
    assert.equal(byId(widget, "giov-rating-face-3").length, 0);
    await act(async () => widget.unmount());
  });
  await withChat({ rating: () => [409, { error: "request_replaced" }] }, async () => {
    const widget = await mount({});
    await start(widget);
    await act(async () => FakeSocket.last().receive(message("card-1")));
    await press(widget, "giov-rating-face-3");
    await press(widget, "giov-rating-send");
    assert.equal(byId(widget, "giov-rating-form").length, 0);
    assert.equal(byId(widget, "giov-rating-closed").length, 0, "a replaced card draws nothing");
    await act(async () => widget.unmount());
  });
});

test("a card past closesAt is read-only; a newer card hides an older unanswered one", async () => {
  await withChat({}, async () => {
    const widget = await mount({});
    await start(widget);
    await act(async () => FakeSocket.last().receive(message("old", { blocks: [card({ requestId: "r0", closesAt: Date.now() - 1000 })] })));
    assert.equal(byId(widget, "giov-rating-closed").length, 1);
    await act(async () => widget.unmount());
  });
  await withChat({}, async () => {
    const widget = await mount({});
    await start(widget);
    await act(async () => FakeSocket.last().receive(message("a", { createdAt: Date.now() - 50 })));
    await act(async () => FakeSocket.last().receive(message("b", { createdAt: Date.now(), blocks: [card({ requestId: "r2" })] })));
    assert.equal(byId(widget, "giov-rating-form").length, 1, "only the newest card is drawn");
    await act(async () => widget.unmount());
  });
});

test("thumbs on GiovBot answers: vote, take it back, reason on thumbs-down; none on streaming drafts or the rating request", async () => {
  const events = [];
  await withChat({}, async ({ calls }) => {
    const widget = await mount({ onAnswerFeedback: (f) => events.push(f) });
    await start(widget);
    await act(async () => FakeSocket.last().receive({ id: "bot-1", role: "agent", content: "Your parcel ships today.", createdAt: Date.now(), isBot: true, isAutomated: true }));
    await act(async () => FakeSocket.last().receive(message("card-bot", { isBot: true, createdAt: Date.now() + 1 })));
    assert.equal(byId(widget, "giov-feedback-bot-1").length, 1);
    assert.equal(byId(widget, "giov-feedback-card-bot").length, 0, "no thumbs under the GiovBot rating request");
    assert.equal(byId(widget, "giov-feedback-up")[0].props.accessibilityLabel, "Good answer");

    await press(widget, "giov-feedback-up");
    assert.deepEqual(calls.at(-1), ["feedback", "bot-1", { value: "up" }]);
    assert.equal(byId(widget, "giov-feedback-up")[0].props.accessibilityState.selected, true);
    await press(widget, "giov-feedback-up");
    assert.deepEqual(calls.at(-1)[2], { value: "none" }, "tapping the active thumb takes the vote back");
    await press(widget, "giov-feedback-down");
    assert.equal(byId(widget, "giov-feedback-reason").length, 1, "a reason is asked after thumbs-down");
    await act(async () => byId(widget, "giov-feedback-reason")[0].props.onChangeText("Wrong date"));
    await press(widget, "giov-feedback-send");
    assert.deepEqual(calls.at(-1)[2], { value: "down", reason: "Wrong date" });
    assert.deepEqual(events.at(-1), { messageId: "bot-1", value: "down", reason: "Wrong date" });
    await act(async () => widget.unmount());
  });
  await withChat({ feedback: () => [500, {}] }, async () => {
    const widget = await mount({});
    await start(widget);
    await act(async () => FakeSocket.last().receive({ id: "bot-1", role: "agent", content: "Hi", createdAt: Date.now(), isBot: true }));
    await press(widget, "giov-feedback-up");
    assert.equal(byId(widget, "giov-feedback-up")[0].props.accessibilityState.selected, false, "rolled back");
    assert.ok(texts(widget).includes("Couldn't save"));
    await act(async () => widget.unmount());
  });
  await withChat({ feedback: () => [404, {}] }, async () => {
    const widget = await mount({});
    await start(widget);
    await act(async () => FakeSocket.last().receive({ id: "bot-1", role: "agent", content: "Hi", createdAt: Date.now(), isBot: true }));
    await press(widget, "giov-feedback-up");
    assert.equal(byId(widget, "giov-feedback-bot-1").length, 0, "an older server: the controls go away");
    await act(async () => widget.unmount());
  });
  await withChat({}, async () => {
    const widget = await mount({ answerFeedback: false });
    await start(widget);
    await act(async () => FakeSocket.last().receive({ id: "bot-1", role: "agent", content: "Hi", createdAt: Date.now(), isBot: true }));
    assert.equal(byId(widget, "giov-feedback-bot-1").length, 0, "the host turned the thumbs off");
    await act(async () => widget.unmount());
  });
});

test("history brings the card with its answer and the visitor's earlier thumb", async () => {
  await withChat({ history: [
    { id: "bot-1", role: "agent", content: "Hi", created_at: 5, is_bot: 1, feedback: "up" },
    { id: "card-1", role: "agent", content: "How did we do? Please rate this conversation.", created_at: 6, blocks: [card({ score: 5, comment: "Great help" })] },
  ] }, async () => {
    const widget = await mount({});
    await start(widget);
    await until(() => byId(widget, "giov-rating-done").length === 1);
    assert.ok(texts(widget).includes("Thanks · Great"));
    assert.equal(byId(widget, "giov-feedback-up")[0].props.accessibilityState.selected, true);
    await act(async () => widget.unmount());
  });
});

test("the host can turn the card off, answer through the handle and the hook, and open the built-in sheet", async () => {
  const events = [];
  let hook;
  function Probe() { hook = useGiovRating(); return null; }
  await withChat({}, async ({ calls }) => {
    const handle = React.createRef();
    let renderer;
    await act(async () => {
      renderer = create(React.createElement(React.Fragment, null,
        React.createElement(GiovChat, { tenantKey: "t", mode: "fullscreen", locale: "en", ratingCard: false, ref: handle, onRatingRequested: (r) => events.push(r.requestId) }),
        React.createElement(Probe)));
    });
    for (let i = 0; i < 100 && renderer.root.findAllByProps({ accessibilityLabel: "Send message" }).length === 0; i++) await act(async () => { await new Promise((done) => setTimeout(done, 10)); });
    assert.equal(hook.request, null);
    assert.equal(handle.current.showRating(), false, "no card, nothing to show");
    await start(renderer);
    await act(async () => FakeSocket.last().receive(message("card-1")));
    assert.equal(byId(renderer, "giov-rating-form").length, 0, "the built-in card is off");
    assert.deepEqual(events, ["r1"]);
    assert.equal(handle.current.getRatingRequest().requestId, "r1");
    assert.equal(hook.request.requestId, "r1");
    assert.equal(hook.request.answered, false);

    // The built-in sheet opens on request.
    await act(async () => { assert.equal(hook.show(), true); });
    assert.equal(byId(renderer, "giov-rating-sheet").length, 1);
    await press(renderer, "giov-sheet-rating-face-5");
    await press(renderer, "giov-sheet-rating-send");
    assert.deepEqual(calls[0][1], { score: 5, requestId: "r1" });
    assert.equal(hook.request.answered, true);
    assert.equal(hook.request.score, 5);
    await press(renderer, "giov-rating-sheet-close");
    assert.equal(byId(renderer, "giov-rating-sheet").length, 0);

    // Headless answers.
    const result = await hook.submit(3, { comment: "Own UI" });
    assert.equal(result.score, 3);
    assert.deepEqual(calls[1][1], { score: 3, requestId: "r1", comment: "Own UI" }, "the open card is the default target");
    assert.equal((await handle.current.submitRating(4)).score, 4);
    await handle.current.submitAnswerFeedback("bot-9", "up");
    assert.deepEqual(calls.at(-1), ["feedback", "bot-9", { value: "up" }]);
    await act(async () => renderer.unmount());
    assert.equal(readRating().request, null, "an unmounted chat leaves no card behind");
  });
});

test("a rating card never starts a conversation by itself, and an unmounted chat refuses calls", async () => {
  await withChat({}, async () => {
    const handle = React.createRef();
    const widget = await mount({ ref: handle });
    await assert.rejects(handle.current.submitRating(5), { code: "disconnected" });
    await act(async () => widget.unmount());
  });
});

// ─── Closed conversations ─────────────────────────────────────────────────────────────────────────

const { sessionScope } = require(resolve(__dirname, "../src/useChatSession.ts"));
const STORED = { conversationId: "c", sessionToken: "c".repeat(64) };
function memoryStorage() {
  const store = { removed: 0, value: { ...STORED }, load: async () => store.value, save: async (_, v) => { store.value = v; }, remove: async () => { store.value = null; store.removed += 1; } };
  return store;
}
async function mountStored(props) {
  let renderer;
  await act(async () => { renderer = create(React.createElement(GiovChat, { tenantKey: "t", mode: "fullscreen", locale: "en", ...props })); });
  for (let i = 0; i < 100 && renderer.root.findAllByProps({ accessibilityLabel: "Send message" }).length + byId(renderer, "giov-new-conversation").length === 0; i++) await act(async () => { await new Promise((done) => setTimeout(done, 10)); });
  return renderer;
}
const closedHistory = [
  { id: "a1", role: "agent", content: "Glad that is sorted.", created_at: 5, is_bot: 1 },
  { id: "card-1", role: "agent", content: "How did we do? Please rate this conversation.", created_at: 6, blocks: [card()] },
];

test("a closed conversation stays on screen read-only; its rating card renders and submits; the composer is a new-conversation button", async () => {
  await withChat({ status: "closed", history: closedHistory }, async ({ calls }) => {
    const widget = await mountStored({ sessionStorage: memoryStorage() });
    assert.equal(byId(widget, "giov-new-conversation").length, 1);
    assert.equal(widget.root.findAllByProps({ accessibilityLabel: "Message" }).length + widget.root.findAllByProps({ accessibilityLabel: "Send message" }).length, 0, "no composer");
    assert.ok(allText(widget.toJSON()).includes("Glad that is sorted."), "the history stays visible");
    assert.equal(byId(widget, "giov-rating-form").length, 1, "the card stays interactive");
    await press(widget, "giov-rating-face-5");
    await press(widget, "giov-rating-send");
    assert.deepEqual(calls.find((c) => c[0] === "rating")[1], { score: 5, requestId: "r1" });
    assert.ok(texts(widget).includes("Thanks · Great"));
    assert.equal(widget.root.findByProps({ testID: "giov-new-conversation" }).props.accessibilityLabel, "Start a new conversation");
    await act(async () => widget.unmount());
  });
});

test("an ask-on-close card that arrives after the close renders and submits", async () => {
  await withChat({ status: "closed", history: [closedHistory[0]] }, async ({ calls }) => {
    const widget = await mountStored({ sessionStorage: memoryStorage() });
    assert.equal(byId(widget, "giov-rating-form").length, 0);
    await until(() => FakeSocket.instances.length > 0 && FakeSocket.last().readyState === 1);
    await act(async () => FakeSocket.last().receive(message("card-late", { createdAt: Date.now() + 1000 })));
    assert.equal(byId(widget, "giov-rating-form").length, 1);
    await press(widget, "giov-rating-face-3");
    await press(widget, "giov-rating-send");
    assert.equal(calls.find((c) => c[0] === "rating")[1].score, 3);
    await act(async () => widget.unmount());
  });
});

test("a 409 on resume still shows the closed conversation when its history can be read; otherwise it is forgotten", async () => {
  await withChat({ resumeClosed: true, status: "closed", history: closedHistory }, async () => {
    const widget = await mountStored({ sessionStorage: memoryStorage() });
    assert.equal(byId(widget, "giov-new-conversation").length, 1);
    assert.ok(allText(widget.toJSON()).includes("Glad that is sorted."));
    assert.equal(byId(widget, "giov-rating-form").length, 1);
    await act(async () => widget.unmount());
  });
  // A server that refuses the token for a closed conversation: the old behaviour.
  await withChat({ resumeClosed: true, historyStatus: 401 }, async () => {
    const store = memoryStorage();
    const widget = await mountStored({ sessionStorage: store });
    assert.equal(byId(widget, "giov-new-conversation").length, 0);
    assert.equal(widget.root.findAllByProps({ accessibilityLabel: "Send message" }).length, 1, "ready for a new conversation");
    assert.equal(store.removed >= 1, true, "the stored session is forgotten");
    await act(async () => widget.unmount());
  });
});

test("starting a new conversation clears the closed one; the next message starts it", async () => {
  await withChat({ status: "closed", history: closedHistory }, async ({ starts }) => {
    const store = memoryStorage();
    const widget = await mountStored({ sessionStorage: store });
    await press(widget, "giov-new-conversation");
    await until(() => widget.root.findAllByProps({ accessibilityLabel: "Send message" }).length === 1);
    assert.equal(byId(widget, "giov-new-conversation").length, 0);
    assert.ok(!allText(widget.toJSON()).includes("Glad that is sorted."), "the closed conversation is gone");
    assert.equal(byId(widget, "giov-rating-form").length, 0);
    assert.equal(store.value, null, "the stored session is removed");
    assert.equal(starts.length, 0, "nothing is created until the visitor writes");
    await act(async () => widget.root.findByType("TextInput").props.onChangeText("Hello again"));
    await act(async () => { await widget.root.findByProps({ accessibilityLabel: "Send message" }).props.onPress(); });
    await until(() => starts.length > 0);
    await act(async () => widget.unmount());
  });
});
