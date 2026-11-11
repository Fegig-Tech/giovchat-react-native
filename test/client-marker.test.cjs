const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const { test } = require("node:test");
const ts = require("typescript");

require.extensions[".ts"] = (module, filename) => {
  const { outputText } = ts.transpileModule(readFileSync(filename, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
    fileName: filename
  });
  module._compile(outputText, filename);
};

const { SDK_VERSION, fetchWidgetConfig } = require(resolve(__dirname, "../src/client.ts"));

test("the config request names the SDK and its version, so the dashboard can detect the install", async () => {
  assert.equal(SDK_VERSION, require("../package.json").version, "SDK_VERSION follows package.json");
  const original = globalThis.fetch;
  let seen = null;
  globalThis.fetch = async (url, init) => {
    seen = { url, headers: init.headers };
    return new Response(JSON.stringify({ title: "Chat", primaryColor: "#000000", theme: "light" }), { status: 200 });
  };
  try {
    await fetchWidgetConfig("https://api.example.test", "tenant-1");
  } finally {
    globalThis.fetch = original;
  }
  assert.equal(seen.url, "https://api.example.test/widget/config?tenantId=tenant-1");
  assert.equal(seen.headers["X-Giov-Client"], `react-native/${SDK_VERSION}`);
});
