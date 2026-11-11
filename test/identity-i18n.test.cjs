const assert = require("node:assert/strict");
const { resolve } = require("node:path");
const { test } = require("node:test");
require("./setup.cjs");

const { headerIdentity, messageSenderLabel, reduceAgentTyping } = require(resolve(__dirname, "../src/identity.ts"));
const { GIOVCHAT_STRINGS, resolveLocale, resolveStrings } = require(resolve(__dirname, "../src/i18n.ts"));
const { widgetModule, skipWithoutWidget } = require("./widget-source.cjs");
const widgetHeader = widgetModule("components/header-identity.ts");

const config = { title: "Acme support", botEnabled: true, botName: "Atlas", botAvatarUrl: "https://cdn.test/atlas.png", avatarUrl: "https://cdn.test/team.png" };

test("the header shows the person once one takes over, else the bot while it answers, else the team", () => {
  assert.deepEqual(headerIdentity(config, "Ada", "https://cdn.test/ada.png"), { kind: "person", title: "Ada", avatar: "https://cdn.test/ada.png" });
  assert.deepEqual(headerIdentity(config), { kind: "bot", title: "Atlas", avatar: "https://cdn.test/atlas.png" });
  assert.deepEqual(headerIdentity({ ...config, botEnabled: false }), { kind: "team", title: "Acme support", avatar: "https://cdn.test/team.png" });
  assert.deepEqual(headerIdentity({ ...config, botName: undefined }), { kind: "team", title: "Acme support", avatar: "https://cdn.test/team.png" });
  assert.equal(headerIdentity(config, "Ada", "javascript:alert(1)").avatar, null, "only http(s) images load");
  assert.equal(headerIdentity(config, "Ada").avatar, null, "a person without a photo shows their initial");
});

test("the rule is the widget's: same kind and title for every case", { skip: skipWithoutWidget(widgetHeader) }, () => {
  for (const [agent, avatar, cfg] of [["Ada", "https://cdn.test/a.png", config], [null, null, config], [null, null, { ...config, botEnabled: false }], ["", null, { ...config, botName: "" }]]) {
    const ours = headerIdentity(cfg, agent, avatar);
    const widget = widgetHeader.headerIdentity(cfg, agent, avatar);
    assert.deepEqual([ours.kind, ours.title, ours.avatar], [widget.kind, widget.title, widget.avatar || null]);
  }
});

test("sender labels: AI identity wins over automated, people by name, visitors as you", () => {
  const labels = { botName: "Atlas", you: "You", automated: "Automated", agent: "Agent" };
  assert.equal(messageSenderLabel({ role: "agent", isBot: true, isAutomated: true }, labels), "Atlas");
  assert.equal(messageSenderLabel({ role: "agent", isBot: true }, { ...labels, botName: " " }), "GiovBot");
  assert.equal(messageSenderLabel({ role: "agent", isAutomated: true, senderName: "x" }, labels), "Automated");
  assert.equal(messageSenderLabel({ role: "agent", senderName: " Ada " }, labels), "Ada");
  assert.equal(messageSenderLabel({ role: "agent" }, { ...labels, agentName: "Bola" }), "Bola");
  assert.equal(messageSenderLabel({ role: "agent" }, labels), "Agent");
  assert.equal(messageSenderLabel({ role: "visitor", isBot: true }, labels), "You");
});

test("typing: only explicit server AI metadata brands it; a mismatched end keeps the other indicator", () => {
  let state = { visible: false };
  state = reduceAgentTyping(state, { type: "typing", role: "agent", isBot: true });
  assert.deepEqual(state, { visible: true, isBot: true });
  assert.deepEqual(reduceAgentTyping(state, { type: "typing_end", role: "agent", isBot: false }), state);
  assert.deepEqual(reduceAgentTyping(state, { type: "typing_end", role: "agent" }), { visible: false });
  assert.deepEqual(reduceAgentTyping(state, { type: "typing", role: "visitor" }), state);
  assert.deepEqual(reduceAgentTyping({ visible: false }, { type: "typing", role: "agent", isBot: "true" }), { visible: true, isBot: undefined });
});

test("every language has every string, of the same kind, and none is empty", () => {
  const english = GIOVCHAT_STRINGS.en;
  for (const [locale, strings] of Object.entries(GIOVCHAT_STRINGS)) {
    assert.deepEqual(Object.keys(strings).sort(), Object.keys(english).sort(), locale);
    for (const [key, value] of Object.entries(strings)) {
      assert.equal(typeof value, typeof english[key], `${locale}.${key}`);
      if (typeof value === "string") assert.ok(value.trim(), `${locale}.${key} is empty`);
      else {
        assert.equal(value.length, english[key].length, `${locale}.${key} takes the same arguments`);
        const sample = value("Name", 5);
        assert.ok(typeof sample === "string" && sample.trim(), `${locale}.${key}()`);
      }
    }
  }
  assert.ok(GIOVCHAT_STRINGS.fr.typeNotAllowed("a.pdf").includes("a.pdf"));
  assert.ok(GIOVCHAT_STRINGS.de.uploading(42).includes("42"));
});

test("locale resolution and host overrides", () => {
  assert.equal(resolveLocale("fr-CA"), "fr");
  assert.equal(resolveLocale("pt_BR"), "pt");
  assert.equal(resolveLocale("DE"), "de");
  assert.equal(resolveLocale("ja-JP"), "en");
  assert.equal(resolveLocale(undefined), "en");
  const strings = resolveStrings("es", { sendMessage: "Mandar", tryAgain: "", botTyping: (name) => `${name}…`, unknownKey: "x", you: 5 });
  assert.equal(strings.sendMessage, "Mandar");
  assert.equal(strings.tryAgain, GIOVCHAT_STRINGS.es.tryAgain, "empty overrides are ignored");
  assert.equal(strings.botTyping("Atlas"), "Atlas…");
  assert.equal(strings.you, GIOVCHAT_STRINGS.es.you, "an override of the wrong kind is ignored");
  assert.equal(strings.unknownKey, undefined);
  assert.equal(resolveStrings("en", null), GIOVCHAT_STRINGS.en);
});
