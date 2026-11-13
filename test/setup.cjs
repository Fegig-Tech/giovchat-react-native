// Loads the SDK's TypeScript sources directly and replaces native primitives with inspectable hosts.
const { readFileSync } = require("node:fs");
const Module = require("node:module");
const ts = require("typescript");
const React = require("react");

for (const extension of [".ts", ".tsx"]) {
  require.extensions[extension] = (module, filename) => {
    const { outputText } = ts.transpileModule(readFileSync(filename, "utf8"), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, jsx: ts.JsxEmit.ReactJSX },
      fileName: filename,
    });
    module._compile(outputText, filename);
  };
}

/**
 * A list host that keeps its props (tests read `data` and friends). A test that wants the rows drawn
 * sets `globalThis.RENDER_LIST_ROWS = true`; the rows then render as children, like a real list.
 */
function FlatList(props) {
  const rows = globalThis.RENDER_LIST_ROWS
    ? [props.ListHeaderComponent, ...(props.data ?? []).map((item, index) => React.createElement(React.Fragment, { key: props.keyExtractor ? props.keyExtractor(item, index) : index }, props.renderItem({ item, index }))), props.ListFooterComponent]
    : [];
  return React.createElement("FlatList", props, ...rows);
}

const appState = { currentState: "active", listeners: new Set() };
/** What the SDK said to screen readers and the links it opened, in order. */
const announcements = [];
const opened = [];
const originalLoad = Module._load;
Module._load = function (id, ...args) {
  // Hoisted workspaces may contain multiple React copies. Use the SDK's copy throughout.
  if (id === "react") return React;
  if (id === "react-native") return {
    View: "View", Text: "Text", Image: "Image", TextInput: "TextInput", TouchableOpacity: "TouchableOpacity",
    ScrollView: "ScrollView", ActivityIndicator: "ActivityIndicator", Modal: "Modal",
    KeyboardAvoidingView: "KeyboardAvoidingView", FlatList,
    StyleSheet: { create: (styles) => styles, hairlineWidth: 1 },
    Platform: { OS: "ios" }, useColorScheme: () => "light",
    Linking: { openURL: async (url) => { opened.push(url); } },
    AccessibilityInfo: { announceForAccessibility: (text) => { announcements.push(text); } },
    AppState: {
      get currentState() { return appState.currentState; },
      addEventListener: (_, listener) => { appState.listeners.add(listener); return { remove() { appState.listeners.delete(listener); } }; },
    },
  };
  if (id === "react-native-safe-area-context") return { SafeAreaView: "SafeAreaView" };
  return originalLoad.call(this, id, ...args);
};
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const { act, create } = require("react-test-renderer");

/** Moves the app between foreground and background, as AppState would. */
function setAppState(state) {
  appState.currentState = state;
  for (const listener of appState.listeners) listener(state);
}

/** A WebSocket that records frames and lets a test deliver server frames or drop the connection. */
class FakeSocket {
  static OPEN = 1;
  static instances = [];
  readyState = 0;
  sent = [];
  constructor(url) {
    this.url = url;
    FakeSocket.instances.push(this);
    queueMicrotask(() => { if (this.readyState === 0) { this.readyState = 1; this.onopen?.(); } });
  }
  send(frame) { if (this.readyState !== 1) throw new Error("closed"); this.sent.push(JSON.parse(frame)); }
  close() { if (this.readyState === 3) return; this.readyState = 3; this.onclose?.(); }
  receive(data) { this.onmessage?.({ data: JSON.stringify(data) }); }
  messages() { return this.sent.filter((frame) => frame.type === "message"); }
  static last() { return FakeSocket.instances[FakeSocket.instances.length - 1]; }
}

module.exports = { React, act, create, setAppState, FakeSocket, announcements, opened };
