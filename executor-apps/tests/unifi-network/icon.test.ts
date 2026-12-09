import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { icons, svg } from "../../unifi-network/icon.ts";

const PREFIX = "data:image/svg+xml;base64,";

describe("icons", () => {
  it("stay within Executor's limits (8 icons, 32 KiB of JSON)", () => {
    assert.ok(icons.length >= 1 && icons.length <= 8);
    assert.ok(JSON.stringify(icons).length <= 32 * 1024);
  });
  it("are base64 SVG data URIs that decode back to the SVG source", () => {
    for (const icon of icons) {
      assert.equal(icon.mimeType, "image/svg+xml");
      // Executor's own check (appIconSource in the apps package).
      assert.match(icon.src, /^data:image\/svg\+xml;base64,[A-Za-z0-9+/]*={0,2}$/);
      assert.equal(Buffer.from(icon.src.slice(PREFIX.length), "base64").toString("latin1"), svg);
    }
  });
  it("draw on a square viewBox", () => {
    assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 24 24">.*<\/svg>$/s);
  });
});
