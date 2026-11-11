/**
 * Chat Markdown for the SDK: the grammar of the web widget's formatMessage (apps/widget-web/src/lib/
 * formatMessage.ts, shared by the widget, Copilot and the web inbox), parsed into a tree that
 * components/ChatMarkdown.tsx renders with native Text. The same parser as the Giov agent app.
 * Paragraphs and line breaks, **bold**, *italic* or _italic_, ~~strike~~, <u>underline</u>, `code`,
 * fenced code, # headings, - / * / + and 1. lists (one nested level), > quotes, --- rules,
 * [links](https://…) and bare links. Only http(s)/mailto links get an href. Unfinished markup (while
 * a reply streams in) stays as text until it is closed. Pure: no React.
 */
export type InlineMarks = { bold?: true; italic?: true; strike?: true; underline?: true; code?: true };
export type InlineNode = { text: string; marks: InlineMarks; href?: string };
/** One visual line; lines in a paragraph, quote or list item are separated by line breaks. */
export type InlineLine = InlineNode[];

export type ListItem = { lines: InlineLine[]; children: ListBlock[] };
export type ListBlock = { type: "list"; ordered: boolean; start: number; items: ListItem[] };
export type Block =
  | { type: "paragraph"; lines: InlineLine[] }
  | { type: "heading"; content: InlineLine }
  | { type: "code"; text: string }
  | { type: "rule" }
  | { type: "quote"; lines: InlineLine[] }
  | ListBlock;

type MarkName = "bold" | "italic" | "strike" | "underline";

// Placeholders and mark delimiters are control characters that never survive in chat text, and
// none is a word character, so the italic rules see the same neighbours as in the widget's HTML.
const CODE = "\u0000";
const LINK = "\u0001";
const MARKS: Record<string, readonly [MarkName, 1 | -1]> = {
  "\u0010": ["bold", 1],
  "\u0011": ["bold", -1],
  "\u0012": ["italic", 1],
  "\u0013": ["italic", -1],
  "\u0014": ["strike", 1],
  "\u0015": ["strike", -1],
  "\u0016": ["underline", 1],
  "\u0017": ["underline", -1]
};
const bold = (text: string) => `\u0010${text}\u0011`;
const italic = (text: string) => `\u0012${text}\u0013`;
const strike = (text: string) => `\u0014${text}\u0015`;
const underline = (text: string) => `\u0016${text}\u0017`;

function sameMarks(left: InlineMarks, right: InlineMarks): boolean {
  return left.bold === right.bold && left.italic === right.italic && left.strike === right.strike
    && left.underline === right.underline && left.code === right.code;
}

/** Inline markup on one line, in the widget's order: code spans and links are cut out first. */
export function parseInline(text: string): InlineLine {
  const source = text.replace(/[\u0000\u0001\u0010-\u0017]/g, "");
  const codes: string[] = [];
  let out = source.replace(/`([^`\n]+)`/g, (_, code: string) => `${CODE}${codes.push(code) - 1}${CODE}`);
  const links: Array<{ label: string; href: string }> = [];
  const keep = (label: string, href: string) => `${LINK}${links.push({ label, href }) - 1}${LINK}`;
  out = out.replace(/\[([^\]\n]+)\]\(((?:https?:\/\/|mailto:)[^\s)]+)\)/gi, (_, label: string, href: string) => keep(label, href));
  out = out.replace(/(^|[\s(])((?:https?:\/\/)[^\s<]+[^\s<.,;:!?)'"&])/gi, (_, lead: string, href: string) => lead + keep(href, href));
  out = out
    .replace(/\*\*(?=\S)([^*]+?\S)\*\*/g, (_, inner: string) => bold(inner))
    .replace(/__(?=\S)([^_]+?\S)__/g, (_, inner: string) => bold(inner))
    .replace(/(^|[^*\w])\*(?=\S)([^*\n]+?\S)\*(?![*\w])/g, (_, lead: string, inner: string) => lead + italic(inner))
    .replace(/(^|[^_\w])_(?=\S)([^_\n]+?\S)_(?![_\w])/g, (_, lead: string, inner: string) => lead + italic(inner))
    .replace(/~~(?=\S)([^~]+?\S)~~/g, (_, inner: string) => strike(inner))
    .replace(/<u>([\s\S]+?)<\/u>/gi, (_, inner: string) => underline(inner));

  const nodes: InlineNode[] = [];
  const depth: Record<MarkName, number> = { bold: 0, italic: 0, strike: 0, underline: 0 };
  const currentMarks = (): InlineMarks => {
    const marks: InlineMarks = {};
    for (const name of Object.keys(depth) as MarkName[]) if (depth[name] > 0) marks[name] = true;
    return marks;
  };
  const push = (node: InlineNode) => {
    if (!node.text) return;
    const last = nodes[nodes.length - 1];
    if (last && !last.href && !node.href && sameMarks(last.marks, node.marks)) last.text += node.text;
    else nodes.push(node);
  };

  let buffer = "";
  const flush = () => {
    push({ text: buffer, marks: currentMarks() });
    buffer = "";
  };
  for (let index = 0; index < out.length; index++) {
    const char = out[index];
    const mark = MARKS[char];
    if (mark) {
      flush();
      depth[mark[0]] += mark[1];
    } else if (char === CODE || char === LINK) {
      const end = out.indexOf(char, index + 1);
      const slot = Number(out.slice(index + 1, end));
      flush();
      if (char === CODE) push({ text: codes[slot], marks: { ...currentMarks(), code: true } });
      else push({ text: links[slot].label, marks: currentMarks(), href: links[slot].href });
      index = end;
    } else {
      buffer += char;
    }
  }
  flush();
  return nodes;
}

export function parseChatMarkdown(content: string): Block[] {
  if (!content || typeof content !== "string") return [];
  const lines = content.replace(/\r\n?/g, "\n").split("\n");
  const blocks: Block[] = [];
  let paragraph: string[] = [];
  let quote: string[] = [];
  // Open lists, outermost first; one nested level, as in the widget.
  const lists: Array<{ list: ListBlock; indent: number }> = [];

  const flushParagraph = () => {
    if (paragraph.length) blocks.push({ type: "paragraph", lines: paragraph.map(parseInline) });
    paragraph = [];
  };
  const closeLists = (toIndent = -1) => {
    while (lists.length && lists[lists.length - 1].indent > toIndent) lists.pop();
  };
  const flushQuote = () => {
    if (quote.length) blocks.push({ type: "quote", lines: quote.map(parseInline) });
    quote = [];
  };
  const flushAll = () => {
    flushParagraph();
    closeLists();
    flushQuote();
  };
  const lastItem = (list: ListBlock) => list.items[list.items.length - 1];

  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    // Fenced code: everything up to the closing fence (or the end, while streaming) is literal.
    if (/^\s*```/.test(line)) {
      flushAll();
      const body: string[] = [];
      while (++index < lines.length && !/^\s*```/.test(lines[index])) body.push(lines[index]);
      blocks.push({ type: "code", text: body.join("\n") });
      continue;
    }
    if (!line.trim()) {
      flushParagraph();
      flushQuote();
      // A blank line between list items keeps the list going.
      if (lists.length && !/^\s*(?:[-*+]|\d+[.)])\s+/.test(lines[index + 1] ?? "")) closeLists();
      continue;
    }
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      flushAll();
      blocks.push({ type: "heading", content: parseInline(heading[2]) });
      continue;
    }
    if (/^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
      flushAll();
      blocks.push({ type: "rule" });
      continue;
    }
    const quoted = /^>\s?(.*)$/.exec(line);
    if (quoted) {
      flushParagraph();
      closeLists();
      quote.push(quoted[1]);
      continue;
    }
    flushQuote();
    const item = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(line);
    if (item) {
      flushParagraph();
      const indent = item[1].replace(/\t/g, "  ").length;
      const ordered = /\d/.test(item[2]);
      const entry: ListItem = { lines: [parseInline(item[3])], children: [] };
      closeLists(indent);
      const top = lists[lists.length - 1];
      if (top && top.indent === indent && top.list.ordered === ordered) {
        top.list.items.push(entry);
      } else {
        if (top && top.indent === indent) closeLists(indent - 1);
        const parent = lists[lists.length - 1];
        // Only one nested level: deeper indentation joins the nested list.
        const nested = Boolean(parent) && indent > parent.indent;
        if (lists.length >= 2 && nested) {
          parent.list.items.push(entry);
          continue;
        }
        const list: ListBlock = { type: "list", ordered, start: ordered ? Number.parseInt(item[2], 10) || 1 : 1, items: [entry] };
        if (nested) lastItem(parent.list).children.push(list);
        else blocks.push(list);
        lists.push({ list, indent });
      }
      continue;
    }
    // A line indented under a list item continues that item.
    if (lists.length && /^\s+\S/.test(line)) {
      lastItem(lists[lists.length - 1].list).lines.push(parseInline(line.trim()));
      continue;
    }
    closeLists();
    paragraph.push(line);
  }
  flushAll();
  return blocks;
}

/** Links are opened only for these schemes, whatever the text claims. */
export function isOpenableHref(href: string | undefined): href is string {
  return typeof href === "string" && /^(?:https?:\/\/|mailto:)/i.test(href);
}

/** The words of a message without its markup, for screen-reader announcements. */
export function plainText(content: string): string {
  const line = (nodes: InlineLine) => nodes.map((node) => node.text).join("");
  const list = (block: ListBlock): string[] => block.items.flatMap((item) => [item.lines.map(line).join(" "), ...item.children.flatMap(list)]);
  return parseChatMarkdown(content).flatMap((block): string[] => {
    switch (block.type) {
      case "paragraph": case "quote": return block.lines.map(line);
      case "heading": return [line(block.content)];
      case "code": return [block.text];
      case "list": return list(block);
      default: return [];
    }
  }).filter((text) => text.trim()).join(" ").replace(/\s+/g, " ").trim();
}
