import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { isHostInCidr, isIPv4, normalizeMac, parseCidr } from "../../unifi-network/net.ts";

describe("IPv4", () => {
  it("parses addresses", () => {
    assert.equal(isIPv4("10.8.10.230"), true);
    for (const bad of ["10.8.10", "10.8.10.256", "10.8.10.-1", "a.b.c.d", "10.8.10.1/24", ""]) assert.equal(isIPv4(bad), false, bad);
  });
  it("checks host addresses in a subnet", () => {
    assert.deepEqual(parseCidr("10.8.10.1/24"), { network: 168299008, prefix: 24, broadcast: 168299263 });
    assert.equal(isHostInCidr("10.8.10.71", "10.8.10.1/24"), true);
    assert.equal(isHostInCidr("10.8.10.0", "10.8.10.1/24"), false);
    assert.equal(isHostInCidr("10.8.10.255", "10.8.10.1/24"), false);
    assert.equal(isHostInCidr("10.8.11.5", "10.8.10.1/24"), false);
    assert.equal(isHostInCidr("10.8.10.5", "nonsense"), false);
  });
});

describe("normalizeMac", () => {
  it("normalizes separators and case", () => {
    assert.equal(normalizeMac("AA-BB-CC-DD-EE-FF"), "aa:bb:cc:dd:ee:ff");
    assert.equal(normalizeMac("aabb.ccdd.eeff"), "aa:bb:cc:dd:ee:ff");
    assert.equal(normalizeMac("aa:bb:cc:dd:ee"), undefined);
    assert.equal(normalizeMac("aa:bb:cc:dd:ee:fg"), undefined);
    assert.equal(normalizeMac("aa:bb:cc:dd:ee:ff/../x"), undefined);
  });
});
