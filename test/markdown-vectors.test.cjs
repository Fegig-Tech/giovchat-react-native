const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const { test } = require("node:test");
require("./setup.cjs");

// Protocol conformance, markdown: every vector's `tree`. fixtures/markdown-vectors.json is a verbatim
// copy of the Giov visitor protocol's markdown conformance vectors (https://giovchat.app/docs).
const { parseChatMarkdown } = require(resolve(__dirname, "../src/markdown.ts"));
const { vectors } = JSON.parse(readFileSync(resolve(__dirname, "fixtures/markdown-vectors.json"), "utf8"));

/** As the conformance guide says: marks sorted, empty runs dropped, neighbours with the same marks and no link merged. */
function normalizeLine(runs) {
  const out = [];
  for (const run of runs) {
    if (!run.text) continue;
    const marks = Object.fromEntries(Object.entries(run.marks ?? {}).filter(([, on]) => on).sort(([a], [b]) => a.localeCompare(b)));
    const next = { text: run.text, marks, ...(run.href ? { href: run.href } : {}) };
    const last = out[out.length - 1];
    if (last && !last.href && !next.href && JSON.stringify(last.marks) === JSON.stringify(next.marks)) last.text += next.text;
    else out.push(next);
  }
  return out;
}
function normalizeTree(blocks) {
  return blocks.map((block) => {
    switch (block.type) {
      case "paragraph": case "quote": return { type: block.type, lines: block.lines.map(normalizeLine) };
      case "heading": return { type: "heading", content: normalizeLine(block.content) };
      case "list": return { type: "list", ordered: block.ordered, start: block.start,
        items: block.items.map((item) => ({ lines: item.lines.map(normalizeLine), children: normalizeTree(item.children ?? []) })) };
      default: return block;
    }
  });
}

test("the SDK's markdown reproduces every protocol vector", () => {
  assert.ok(vectors.length >= 42, "the vector file is complete");
  for (const vector of vectors) {
    assert.deepEqual(normalizeTree(parseChatMarkdown(vector.input)), normalizeTree(vector.tree), vector.name);
  }
});
