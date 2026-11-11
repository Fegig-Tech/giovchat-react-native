const assert = require("node:assert/strict");
const { resolve } = require("node:path");
const test = require("node:test");
require("./setup.cjs");

// The SDK's parser against the web widget's own renderer: the same grammar, the same results.
const { isOpenableHref, parseChatMarkdown, parseInline } = require(resolve(__dirname, "../src/markdown.ts"));
const { widgetModule, skipWithoutWidget } = require("./widget-source.cjs");
const widgetFormat = widgetModule("lib/formatMessage.ts");
const formatMessage = widgetFormat?.formatMessage;

const text = (value, marks = {}) => ({ text: value, marks });

test("inline marks follow the widget grammar", () => {
  assert.deepEqual(parseInline("a **bold** b"), [text("a "), text("bold", { bold: true }), text(" b")]);
  assert.deepEqual(parseInline("__also bold__"), [text("also bold", { bold: true })]);
  assert.deepEqual(parseInline("*it* and _it_"), [text("it", { italic: true }), text(" and "), text("it", { italic: true })]);
  assert.deepEqual(parseInline("~~gone~~ <u>under</u>"), [text("gone", { strike: true }), text(" "), text("under", { underline: true })]);
  assert.deepEqual(parseInline("**bold _both_**"), [text("bold ", { bold: true }), text("both", { bold: true, italic: true })]);
  assert.deepEqual(parseInline("**done***next*"), [text("done", { bold: true }), text("next", { italic: true })], "italic right after bold");
});

test("code spans are literal and words with underscores stay words", () => {
  assert.deepEqual(parseInline("run `npm **i**` now"), [text("run "), text("npm **i**", { code: true }), text(" now")]);
  assert.deepEqual(parseInline("snake_case_name and 2*3*4"), [text("snake_case_name and 2*3*4")]);
});

test("unfinished markup while a reply streams in stays as text", () => {
  assert.deepEqual(parseInline("**half"), [text("**half")]);
  assert.deepEqual(parseInline("`open"), [text("`open")]);
  assert.deepEqual(parseInline("[label](https://a.test"), [text("[label]("), { text: "https://a.test", marks: {}, href: "https://a.test" }], "the URL is already a bare link");
});

test("links: markdown, bare, trailing punctuation, and unsafe schemes", () => {
  assert.deepEqual(parseInline("see [docs](https://giov.test/d?a=1)"), [text("see "), { text: "docs", marks: {}, href: "https://giov.test/d?a=1" }]);
  assert.deepEqual(parseInline("go to https://giov.test/x."), [text("go to "), { text: "https://giov.test/x", marks: {}, href: "https://giov.test/x" }, text(".")]);
  assert.deepEqual(parseInline("[mail](mailto:hi@giov.test)"), [{ text: "mail", marks: {}, href: "mailto:hi@giov.test" }]);
  assert.deepEqual(parseInline("[x](javascript:alert(1))"), [text("[x](javascript:alert(1))")]);
  assert.deepEqual(parseInline("**[bold link](https://a.test)**"), [{ text: "bold link", marks: { bold: true }, href: "https://a.test" }]);
  assert.equal(isOpenableHref("https://a.test"), true);
  assert.equal(isOpenableHref("javascript:alert(1)"), false);
  assert.equal(isOpenableHref(undefined), false);
});

test("control characters in the text can't forge marks or links", () => {
  assert.deepEqual(parseInline("a\u0010b\u0011c\u00000\u0000"), [text("abc0")]);
});

test("blocks: paragraphs with line breaks, headings, rules, quotes and fenced code", () => {
  const blocks = parseChatMarkdown("Hello\nthere\n\n# Title\n---\n> quoted\n> more\n```\n**raw**\n```\nafter");
  assert.deepEqual(blocks, [
    { type: "paragraph", lines: [[text("Hello")], [text("there")]] },
    { type: "heading", content: [text("Title")] },
    { type: "rule" },
    { type: "quote", lines: [[text("quoted")], [text("more")]] },
    { type: "code", text: "**raw**" },
    { type: "paragraph", lines: [[text("after")]] }
  ]);
  assert.deepEqual(parseChatMarkdown("```\nstreaming"), [{ type: "code", text: "streaming" }], "an unclosed fence runs to the end");
  assert.deepEqual(parseChatMarkdown(""), []);
});

test("lists: ordered start, one nested level, continuation lines, blank lines between items", () => {
  const blocks = parseChatMarkdown("3. three\n4. four\n   more about four\n\n5. five\n\n- a\n  - a1\n    - deeper joins a1's list\n- b");
  assert.equal(blocks.length, 2);
  const [ordered, bullets] = blocks;
  assert.equal(ordered.ordered, true);
  assert.equal(ordered.start, 3);
  assert.deepEqual(ordered.items.map((item) => item.lines.map((line) => line[0].text)), [["three"], ["four", "more about four"], ["five"]]);
  assert.equal(bullets.ordered, false);
  assert.deepEqual(bullets.items.map((item) => item.lines[0][0].text), ["a", "b"]);
  const nested = bullets.items[0].children[0];
  assert.deepEqual(nested.items.map((item) => item.lines[0][0].text), ["a1", "deeper joins a1's list"]);
});

test("a list followed by a plain line ends the list", () => {
  const blocks = parseChatMarkdown("- one\nplain");
  assert.deepEqual(blocks.map((block) => block.type), ["list", "paragraph"]);
});

/** Reads the widget's HTML for one paragraph back into text runs, so both parsers can be compared. */
function widgetRuns(html) {
  const inner = html.replace(/^<p>/, "").replace(/<\/p>$/, "");
  const tags = { strong: "bold", em: "italic", del: "strike", u: "underline", code: "code" };
  const open = [];
  const runs = [];
  let href;
  const unescape = (value) => value.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");
  for (const [, tag, attrs, content] of inner.matchAll(/<(\/?[a-z]+)([^>]*)>|([^<]+)/g)) {
    if (content !== undefined) {
      const marks = Object.fromEntries(open.map((name) => [tags[name], true]));
      const last = runs[runs.length - 1];
      const run = { text: unescape(content), marks, ...(href ? { href: unescape(href) } : {}) };
      if (last && !last.href && !run.href && JSON.stringify(last.marks) === JSON.stringify(marks)) last.text += run.text;
      else runs.push(run);
    } else if (tag === "a") href = /href="([^"]*)"/.exec(attrs)[1];
    else if (tag === "/a") href = undefined;
    else if (tag.startsWith("/")) open.splice(open.lastIndexOf(tag.slice(1)), 1);
    else open.push(tag);
  }
  return runs;
}

const sortMarks = (runs) => runs.map((run) => ({ ...run, marks: Object.fromEntries(Object.entries(run.marks).sort()) }));

test("inline output matches the widget's formatMessage on the same text", { skip: skipWithoutWidget(widgetFormat) }, () => {
  const corpus = [
    "plain words",
    "a **bold** b *it* c _it_ d ~~s~~ e <u>u</u>",
    "**bold _both_** then *x*",
    "**done***next*",
    "snake_case_name 2*3*4 and file_name.txt",
    "run `npm **i**` now and `a_b_c`",
    "see [docs](https://giov.test/d?a=1&b=2) or https://giov.test/x.",
    "(https://giov.test/in-parens) and mailto [mail](mailto:hi@giov.test)",
    "**[bold link](https://a.test)**",
    "**half and `open and [label](https://a.test",
    "5 < 6 & \"quotes\" 'single'",
    "~~**both**~~"
  ];
  for (const line of corpus) assert.deepEqual(sortMarks(parseInline(line)), sortMarks(widgetRuns(formatMessage(line))), line);
});

/** Top-level elements of the widget's HTML, in order: what each block of the SDK's tree must be. */
function widgetBlocks(html) {
  const names = { p: "paragraph", h4: "heading", pre: "code", hr: "rule", blockquote: "quote", ul: "list", ol: "list" };
  const out = [];
  let depth = 0;
  for (const [, closing, tag] of html.matchAll(/<(\/?)([a-z0-9]+)[^>]*?(\/?)>/g)) {
    if (tag === "hr" || tag === "br") { if (tag === "hr" && depth === 0) out.push(names.hr); continue; }
    if (closing) { depth -= 1; continue; }
    if (depth === 0 && names[tag]) out.push(names[tag]);
    depth += 1;
  }
  return out;
}

test("block structure matches the widget's formatMessage on the same text", { skip: skipWithoutWidget(widgetFormat) }, () => {
  const corpus = [
    "Hello\nthere\n\n# Title\n---\n> quoted\n> more\n```\n**raw**\n```\nafter",
    "1. one\n2. two\n\n- a\n  - nested\n- b\n\nplain",
    "> quote\nnot quote",
    "```\nunclosed while streaming",
    "### Step 2\nText under it\n***\n- [x] item",
    "- one\nplain",
  ];
  for (const doc of corpus) assert.deepEqual(parseChatMarkdown(doc).map((block) => block.type), widgetBlocks(formatMessage(doc)), doc);
});
