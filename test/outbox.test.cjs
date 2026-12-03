const assert = require("node:assert/strict");
const { resolve } = require("node:path");
const { test } = require("node:test");
require("./setup.cjs");

const { Outbox, ACK_TIMEOUT_MS, MAX_SEND_FAILURES, randomClientId, clampMessage, isOverLimit } = require(resolve(__dirname, "../src/outbox.ts"));

test("messages leave in the order they were written, each under one id for good", () => {
  const outbox = new Outbox();
  const a = outbox.enqueue("first", [], 1, "a");
  const b = outbox.enqueue("second", ["https://api.test/conversations/c/attachments/x"], 2, "b");
  assert.equal(a.state, "queued");
  const frames = outbox.takeQueued(10);
  assert.deepEqual(frames.map((frame) => frame.clientMessageId), ["a", "b"]);
  assert.deepEqual(JSON.parse(frames[1].frame), { type: "message", content: "second", clientMessageId: "b", attachments: ["https://api.test/conversations/c/attachments/x"] });
  assert.equal(JSON.parse(frames[0].frame).attachments, undefined, "no attachments key without files");
  assert.deepEqual(outbox.takeQueued(11), [], "nothing is sent twice on the same socket");
  assert.equal(b.clientMessageId, "b");
});

test("a dropped socket puts everything back in line with the same ids; an ack removes it", () => {
  const outbox = new Outbox();
  outbox.enqueue("one", [], 1, "one");
  outbox.enqueue("two", [], 2, "two");
  const first = outbox.takeQueued(5).map((frame) => frame.frame);
  outbox.socketClosed();
  assert.deepEqual(outbox.list().map((entry) => [entry.state, entry.sentAt]), [["queued", 0], ["queued", 0]]);
  const again = outbox.takeQueued(6).map((frame) => frame.frame);
  assert.deepEqual(again, first, "identical frames, so the server can deduplicate");
  assert.ok(outbox.acknowledge("one"));
  assert.equal(outbox.acknowledge("one"), null, "a repeated ack is ignored");
  assert.deepEqual(outbox.list().map((entry) => entry.clientMessageId), ["two"]);
});

test("save failures retry with growing waits, then give up and wait for the visitor", () => {
  const outbox = new Outbox();
  outbox.enqueue("hello", [], 1, "m");
  outbox.takeQueued(2);
  const delays = [];
  let outcome;
  for (let i = 0; i < MAX_SEND_FAILURES; i++) {
    outcome = outbox.rejected("m");
    if (!outcome.failed) { delays.push(outcome.retryAfter); outbox.takeQueued(3); }
  }
  assert.deepEqual(delays, [2000, 4000]);
  assert.equal(outcome.failed, true);
  assert.equal(outbox.get("m").state, "failed");
  assert.deepEqual(outbox.takeQueued(4), [], "a failed message is not sent again on its own");
  outbox.socketClosed();
  assert.equal(outbox.get("m").state, "failed", "reconnecting does not revive it");
  assert.equal(outbox.retry("m"), true);
  assert.deepEqual(outbox.takeQueued(5).map((frame) => frame.clientMessageId), ["m"]);
  assert.equal(outbox.retry("m"), false, "only failed messages can be retried");
});

test("a message unanswered past the ack timeout marks the socket as dead", () => {
  const outbox = new Outbox();
  outbox.enqueue("hi", [], 0, "x");
  assert.equal(outbox.stale(ACK_TIMEOUT_MS * 5), false, "queued messages never count");
  outbox.takeQueued(1000);
  assert.equal(outbox.stale(1000 + ACK_TIMEOUT_MS), false);
  assert.equal(outbox.stale(1001 + ACK_TIMEOUT_MS), true);
});

test("refusals fail the oldest message on the socket; empty and oversized messages are rejected up front", () => {
  const outbox = new Outbox();
  outbox.enqueue("a", [], 1, "a");
  outbox.enqueue("b", [], 2, "b");
  outbox.takeQueued(3);
  assert.equal(outbox.refuseOldestSending().clientMessageId, "a");
  assert.deepEqual(outbox.list().map((entry) => entry.state), ["failed", "sending"]);
  assert.throws(() => outbox.enqueue("   "), /1–2000/);
  assert.throws(() => outbox.enqueue("x".repeat(2001)), /1–2000/);
  assert.doesNotThrow(() => outbox.enqueue("", ["https://api.test/a"]), "a file alone is a message");
});

test("listeners hear every change; client ids are unique", () => {
  const outbox = new Outbox();
  let changes = 0;
  const stop = outbox.subscribe(() => { changes += 1; });
  outbox.enqueue("a", [], 1, "a");
  outbox.takeQueued(2);
  outbox.acknowledge("a");
  stop();
  outbox.enqueue("b");
  assert.equal(changes, 3);
  const ids = new Set(Array.from({ length: 200 }, randomClientId));
  assert.equal(ids.size, 200);
});

test("the composer limit is 2000 UTF-16 units (JavaScript string length) and never ends in half a surrogate pair", () => {
  assert.equal("😀".length, 2, "an emoji outside the BMP counts as two units, as on the server");
  assert.equal(clampMessage("a".repeat(2000)), "a".repeat(2000));
  assert.equal(clampMessage("a".repeat(1999) + "😀"), "a".repeat(1999));
  assert.equal(clampMessage("a".repeat(1998) + "😀b"), "a".repeat(1998) + "😀");
  assert.equal(clampMessage("é".repeat(2100)).length, 2000);
});

test("a message is over the limit past 2000 UTF-16 units of its trimmed text; nothing is cut", () => {
  assert.equal(isOverLimit("a".repeat(2000)), false);
  assert.equal(isOverLimit("a".repeat(2001)), true);
  assert.equal(isOverLimit("a".repeat(2000) + "   \n"), false, "trailing blanks are trimmed before sending");
  assert.equal(isOverLimit("a".repeat(1999) + "😀"), true, "an emoji counts as two units, as on the server");
  assert.equal(isOverLimit(""), false);
});
