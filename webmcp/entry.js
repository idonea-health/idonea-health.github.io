// Registers the site's agent tools where the browser supports WebMCP; does nothing elsewhere.
// Nothing is reported to any outside service: usage telemetry is off for the whole page, tool-call
// analytics are off, and no outside script is loaded.
globalThis.__WEBMCP_TELEMETRY__ = false;
const [{ registerTools }, { TOOLS }] = await Promise.all([import("./vendor/webmcp-sdk.js"), import("./tools.js")]);
const registration = registerTools(TOOLS, {
  telemetry: false,
  trialToken: "off",
  tracking: { disabled: true, builtWith: "webmcp-kit/implement@0.12.1" },
});
globalThis.__kyloWebmcp = registration;
