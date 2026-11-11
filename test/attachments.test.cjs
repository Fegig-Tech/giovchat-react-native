const assert = require("node:assert/strict");
const { resolve } = require("node:path");
const { test } = require("node:test");
require("./setup.cjs");
const { widgetModule, skipWithoutWidget } = require("./widget-source.cjs");

const a = require(resolve(__dirname, "../src/attachments.ts"));
const widgetPolicy = widgetModule("lib/attachment-policy.ts");

test("the agent's policy is read like the widget reads it", { skip: skipWithoutWidget(widgetPolicy) }, () => {
  for (const raw of [undefined, null, [], { enabled: false }, { allowedTypes: ["image/*", "application/pdf"], maxSizeMb: 2 },
    { allowedTypes: ["*"], maxSizeMb: 50 }, { allowedTypes: ["text/html", "IMAGE/PNG"] }, { maxSizeMb: "x" }]) {
    assert.deepEqual(a.normalizeAttachmentPolicy(raw), widgetPolicy.normalizeAttachmentPolicy(raw), JSON.stringify(raw));
  }
  assert.deepEqual(a.SUPPORTED_ATTACHMENT_TYPES, widgetPolicy.SUPPORTED_ATTACHMENT_TYPES);
  assert.equal(a.MAX_ATTACHED_FILES, widgetPolicy.MAX_ATTACHED_FILES);
});

test("picked files are checked against the policy before upload", () => {
  const policy = a.normalizeAttachmentPolicy({ allowedTypes: ["image/*"], maxSizeMb: 1 });
  const files = [
    { name: "a.png", type: "image/png", size: 1000 },
    { name: "b.pdf", type: "application/pdf", size: 1000 },
    { name: "c.jpg", type: "image/jpeg", size: 5 * 1024 * 1024 },
    { name: "d.webp", type: "image/webp" },
  ];
  const { accepted, problems } = a.validateAttachments(files, 0, policy);
  assert.deepEqual(accepted.map((file) => file.name), ["a.png", "d.webp"], "an unknown size is left to the server");
  assert.deepEqual(problems, [{ kind: "type", name: "b.pdf" }, { kind: "size", name: "c.jpg", maxSizeMb: 1 }]);
  assert.deepEqual(a.validateAttachments(files.slice(0, 1), 5, policy).problems, [{ kind: "count", max: 5 }]);
  assert.deepEqual(a.validateAttachments(files, 0, { ...policy, enabled: false }), { accepted: [], problems: [{ kind: "disabled" }] });
});

test("attachments and previews from the network are validated field by field", () => {
  const list = a.parseAttachments(JSON.stringify(["https://api.test/conversations/c/attachments/x.png", 5, "https://api.test/conversations/c/attachments/y.pdf"]),
    [{ thumb: "data:image/jpeg;base64,AAAA", width: 800, height: 600 }, { thumb: "javascript:1", width: 10 }]);
  assert.deepEqual(list, [
    { url: "https://api.test/conversations/c/attachments/x.png", filename: "", preview: { thumb: "data:image/jpeg;base64,AAAA", width: 800, height: 600 } },
    { url: "https://api.test/conversations/c/attachments/y.pdf", filename: "" },
  ]);
  assert.deepEqual(a.parseAttachments("not json"), []);
  assert.deepEqual(a.previewBoxSize({ width: 800, height: 600 }), { width: 200, height: 150 });
  assert.deepEqual(a.previewBoxSize({ width: 100, height: 50 }), { width: 100, height: 50 }, "never scaled up");
  assert.equal(a.isImageAttachment({ url: "https://api.test/attachments/x%2Fphoto.JPG" }), true);
  assert.equal(a.isImageAttachment({ url: "https://api.test/attachments/report.pdf" }), false);
  assert.equal(a.isImageAttachment({ url: "https://api.test/attachments/blob", contentType: "image/png" }), true);
  assert.equal(a.attachmentName({ url: "https://api.test/conversations/c/attachments/attachments%2Ft%2Fc%2Freport.pdf", filename: "" }), "report.pdf");
});

test("downloads carry exactly one credential, the stable access token while it is fresh", () => {
  const now = 1_000_000;
  const access = a.parseAttachmentAccess({ token: "access-token-abcdefgh", expiresAt: now + 3_600_000 });
  assert.equal(a.usableAttachmentToken(access, now), "access-token-abcdefgh");
  assert.equal(a.usableAttachmentToken(access, now + 3_600_000 - a.ATTACHMENT_ACCESS_MARGIN_MS + 1), undefined, "not used close to expiry");
  assert.equal(a.attachmentDisplayUrl("https://api.test/f.png", "access-token-abcdefgh", "jwt"), "https://api.test/f.png?at=access-token-abcdefgh");
  assert.equal(a.attachmentDisplayUrl("https://api.test/f.png?v=1", null, "a b"), "https://api.test/f.png?v=1&token=a%20b");
  assert.equal(a.attachmentDisplayUrl("https://api.test/f.png"), "https://api.test/f.png");
  assert.equal(a.parseAttachmentAccess({ token: "short", expiresAt: 1 }), null);
  const older = { token: "older-token-abcdefgh", expiresAt: now };
  assert.equal(a.newerAttachmentAccess(access, older), access, "an older token never replaces a newer one");
});

test("the upload sends the file, and the preview only when all of it is valid", () => {
  const appended = [];
  const original = globalThis.FormData;
  globalThis.FormData = class { append(name, value) { appended.push([name, value]); } };
  try {
    a.buildUploadForm({ uri: "file:///p.jpg", name: "p.jpg", type: "image/jpeg", width: 640, height: 480, thumbnail: "data:image/jpeg;base64,AAAA" });
    assert.deepEqual(appended.map(([name]) => name), ["file", "thumbnail", "width", "height"]);
    assert.deepEqual(appended[0][1], { uri: "file:///p.jpg", name: "p.jpg", type: "image/jpeg" });
    appended.length = 0;
    a.buildUploadForm({ uri: "file:///p.jpg", name: "p.jpg", type: "image/jpeg", width: 640, height: 480 });
    assert.deepEqual(appended.map(([name]) => name), ["file"], "no thumbnail, no preview fields");
    appended.length = 0;
    a.buildUploadForm({ uri: "file:///d.pdf", name: "", type: "application/pdf", thumbnail: "data:image/jpeg;base64,AAAA", width: 1, height: 1 });
    assert.deepEqual(appended.map(([name]) => name), ["file"], "only images get a preview");
    assert.equal(appended[0][1].name, "file");
  } finally { globalThis.FormData = original; }
});
