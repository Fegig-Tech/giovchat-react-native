const assert = require("node:assert/strict");
const { resolve } = require("node:path");
const { test } = require("node:test");
require("./setup.cjs");

const { createBuiltInPicker, pickerKinds, toPickedFile, guessMimeType } = require(resolve(__dirname, "../src/builtInPicker.ts"));
const { validateAttachments, DEFAULT_ATTACHMENT_POLICY } = require(resolve(__dirname, "../src/attachments.ts"));

const options = (allowedTypes, maxFiles = 5) => ({ allowedTypes, maxFiles, maxSizeMb: 10 });

test("photos are offered when an image type is allowed, files for anything", () => {
  assert.deepEqual(pickerKinds(["image/png", "image/jpeg"]), { photos: true, files: true, photosOnly: true });
  assert.deepEqual(pickerKinds(["image/png", "application/pdf"]), { photos: true, files: true, photosOnly: false });
  assert.deepEqual(pickerKinds(["application/pdf"]), { photos: false, files: true, photosOnly: false });
  assert.deepEqual(pickerKinds([]), { photos: false, files: false, photosOnly: false });
});

test("a picked asset keeps its name, type, size and shape; a missing type comes from the extension", () => {
  assert.deepEqual(toPickedFile({ uri: "file:///a/b.PNG", fileName: "b.PNG", fileSize: 12, width: 3, height: 4 }, "photo.jpg"),
    { uri: "file:///a/b.PNG", name: "b.PNG", type: "image/png", size: 12, width: 3, height: 4 });
  assert.equal(toPickedFile({ uri: "content://x/report.pdf" }, "file").name, "report.pdf");
  assert.equal(toPickedFile({ uri: "content://x/9" }, "file").type, "", "an unknown type stays empty and the policy refuses it");
  assert.equal(guessMimeType("scan.jpeg"), "image/jpeg");
});

test("no picker library installed means no built-in picker", () => {
  assert.equal(createBuiltInPicker({}, async () => null), null);
});

test("images only go straight to the photo library with the room left; the result is not cut", async () => {
  let call;
  const imagePicker = { launchImageLibraryAsync: async (o) => { call = o; return { canceled: false, assets: [{ uri: "file:///1.jpg", mimeType: "image/jpeg", fileSize: 5, width: 1, height: 1 }, { uri: "file:///2.jpg" }] }; } };
  const picker = createBuiltInPicker({ imagePicker }, async () => assert.fail("no menu for images only"));
  const files = await picker.pick(options(["image/jpeg", "image/png"], 1));
  assert.equal(call.selectionLimit, 1);
  assert.equal(call.allowsMultipleSelection, false);
  assert.equal(files.length, 2, "not cut: the chat says up to N files");
});

test("the menu decides between photos and files; dismissing it picks nothing; cancelling a picker returns []", async () => {
  const imagePicker = { launchImageLibraryAsync: async () => ({ canceled: true }) };
  let documentCall;
  const documentPicker = { getDocumentAsync: async (o) => { documentCall = o; return { canceled: false, assets: [{ uri: "file:///x/a.pdf", name: "a.pdf", mimeType: "application/pdf", size: 9 }] }; } };
  const types = ["image/png", "application/pdf"];
  assert.deepEqual(await createBuiltInPicker({ imagePicker, documentPicker }, async () => null).pick(options(types)), []);
  assert.deepEqual(await createBuiltInPicker({ imagePicker, documentPicker }, async () => "photos").pick(options(types)), []);
  const files = await createBuiltInPicker({ imagePicker, documentPicker }, async () => "files").pick(options(types));
  assert.deepEqual(documentCall, { type: types, multiple: true, copyToCacheDirectory: true });
  assert.equal(files[0].name, "a.pdf");
  const community = { pick: async () => { throw Object.assign(new Error("canceled"), { code: "OPERATION_CANCELED" }); } };
  assert.deepEqual(await createBuiltInPicker({ documentsPicker: community }, async () => null).pick(options(["application/pdf"])), []);
  const failing = { pick: async () => { throw new Error("boom"); } };
  await assert.rejects(createBuiltInPicker({ documentsPicker: failing }, async () => null).pick(options(["application/pdf"])), /boom/);
});

test("what the picker returns is checked by the chat: wrong type, too large, too many, with the usual sentences", () => {
  const big = { uri: "file:///big.jpg", name: "big.jpg", type: "image/jpeg", size: 11 * 1024 * 1024 };
  const exe = { uri: "file:///a.exe", name: "a.exe", type: "application/x-msdownload", size: 1 };
  const ok = Array.from({ length: 5 }, (_, i) => ({ uri: `file:///${i}.jpg`, name: `${i}.jpg`, type: "image/jpeg", size: 1 }));
  const result = validateAttachments([big, exe, ...ok], 1, DEFAULT_ATTACHMENT_POLICY);
  assert.equal(result.accepted.length, 4);
  assert.deepEqual(result.problems.map((p) => p.kind), ["size", "type", "count"]);
});

test("serves() is false when the installed libraries cannot pick any allowed type; no libraries means no picker", () => {
  const imageOnly = createBuiltInPicker({ imagePicker: { launchImageLibraryAsync: async () => ({ canceled: true }) } }, async () => null);
  assert.equal(imageOnly.serves(["image/png"]), true);
  assert.equal(imageOnly.serves(["image/png", "application/pdf"]), true, "the images of a mixed policy can be picked");
  assert.equal(imageOnly.serves(["application/pdf"]), false, "documents need a document picker: no dead button");
  assert.equal(imageOnly.serves([]), false);
  const documents = createBuiltInPicker({ documentsPicker: { pick: async () => [] } }, async () => null);
  assert.equal(documents.serves(["application/pdf"]), true);
  assert.equal(documents.serves(["image/png"]), true, "the document picker can pick images too");
  assert.equal(createBuiltInPicker({}, async () => null), null);
});

test("release() deletes the cache copy the document picker made, and nothing else", async () => {
  const deleted = [];
  const fileSystem = { cacheDirectory: "file:///cache/", deleteAsync: async (uri, options) => { deleted.push([uri, options]); } };
  const picker = createBuiltInPicker({ documentsPicker: { pick: async () => [] }, fileSystem }, async () => null);
  await picker.release({ uri: "file:///cache/DocumentPicker/a.pdf", name: "a.pdf", type: "application/pdf" });
  await picker.release({ uri: "file:///private/user/b.pdf", name: "b.pdf", type: "application/pdf" });
  await picker.release({ uri: "content://x/1", name: "c.pdf", type: "application/pdf" });
  assert.deepEqual(deleted, [["file:///cache/DocumentPicker/a.pdf", { idempotent: true }]]);
  const failing = createBuiltInPicker({ documentsPicker: { pick: async () => [] }, fileSystem: { cacheDirectory: "file:///cache/", deleteAsync: async () => { throw new Error("gone"); } } }, async () => null);
  await failing.release({ uri: "file:///cache/x", name: "x", type: "" });
});
