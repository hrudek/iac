import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { icons } from "../../unifi-network/icon.ts";

describe("icons", () => {
  it("stay within Executor's limits (8 icons, 32 KiB of JSON)", () => {
    assert.ok(icons.length >= 1 && icons.length <= 8);
    assert.ok(JSON.stringify(icons).length <= 32 * 1024);
  });
  it("are inline base64 SVGs with a square viewBox", () => {
    for (const icon of icons) {
      const prefix = "data:image/svg+xml;base64,";
      assert.ok(icon.src.startsWith(prefix));
      assert.equal(icon.mimeType, "image/svg+xml");
      const svg = Buffer.from(icon.src.slice(prefix.length), "base64").toString("utf8");
      assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 24 24">.*<\/svg>$/s);
    }
  });
});
