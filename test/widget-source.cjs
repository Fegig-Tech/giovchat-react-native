// The web widget's own source, for the tests that compare the SDK with it. It exists only inside the
// Giov monorepo; in the standalone SDK repository those comparisons are skipped (the SDK's own tests
// and the protocol vectors in fixtures/ still run).
const { existsSync } = require("node:fs");
const { resolve } = require("node:path");

const WIDGET_SRC = resolve(__dirname, "../../../apps/widget-web/src");

/** The widget module at `relativePath` under its `src`, or null outside the monorepo. */
function widgetModule(relativePath) {
  const file = resolve(WIDGET_SRC, relativePath);
  return existsSync(file) ? require(file) : null;
}

/** `skip` option for a widget comparison test: false when the widget source is present. */
const skipWithoutWidget = (module) => (module ? false : "the web widget source is only in the Giov monorepo");

module.exports = { widgetModule, skipWithoutWidget };
