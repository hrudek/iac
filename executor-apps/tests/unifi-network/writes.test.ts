import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { checkIpConfigTarget, isGatewayDevice, sanitize, withIdentity } from "../../unifi-network/writes.ts";

describe("sanitize", () => {
  it("passes ordinary fields", () => {
    const changes = { name: "x", enabled: true, config_network: { type: "dhcp" } };
    assert.deepEqual(sanitize(changes), changes);
    assert.notEqual(sanitize(changes), changes);
  });
  it("refuses _id, site_id and attr_* in any case", () => {
    for (const changes of [
      { _id: "x" },
      { site_id: "dachsberg-site-id" },
      { name: "x", attr_no_delete: false },
      { attr_hidden_id: "WAN" },
      { SITE_ID: "x" },
      { _ID: "x" },
      { Attr_no_edit: false },
    ])
      assert.throws(() => sanitize(changes), /Refusing to set/, JSON.stringify(changes));
  });
  it("refuses non-objects", () => {
    for (const bad of [null, [], "x"]) assert.throws(() => sanitize(bad as never));
  });
});

describe("withIdentity", () => {
  it("takes _id from the path and site_id from before", () => {
    assert.deepEqual(withIdentity({ name: "x", _id: "other", site_id: "evil" }, "u1", { _id: "u1", site_id: "home" }), {
      name: "x",
      _id: "u1",
      site_id: "home",
    });
    assert.deepEqual(withIdentity({ name: "x", site_id: "evil" }, "p1", { _id: "p1" }), { name: "x", _id: "p1" });
    assert.deepEqual(withIdentity({ name: "x" }, "p1", null), { name: "x", _id: "p1" });
  });
});

describe("devices.setIpConfig gateway check", () => {
  const gateways = [
    { mac: "aa:bb:cc:dd:ee:01", type: "udm", model: "UDMPRO" },
    { mac: "aa:bb:cc:dd:ee:02", type: "ugw" },
    { mac: "aa:bb:cc:dd:ee:03", type: "UXG" },
    { mac: "aa:bb:cc:dd:ee:04", type: "ucg" },
    { mac: "aa:bb:cc:dd:ee:05", type: "usw", is_gateway: true },
    { mac: "aa:bb:cc:dd:ee:06", type: "x", wan1: { ip: "1.2.3.4" } },
  ];
  it("refuses gateways without force", () => {
    for (const device of gateways) {
      assert.equal(isGatewayDevice(device), true, device.mac);
      assert.throws(() => checkIpConfigTarget(device, false), /is a gateway/, device.mac);
      checkIpConfigTarget(device, true);
    }
  });
  it("allows switches and access points", () => {
    for (const device of [{ type: "usw" }, { type: "uap" }, { type: "usw", wan1: null }]) {
      assert.equal(isGatewayDevice(device), false);
      checkIpConfigTarget(device, false);
    }
  });
});
