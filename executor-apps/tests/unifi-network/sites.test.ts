import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  HOME,
  SiteGuardError,
  WRITABLE_SITES,
  assertWritableSite,
  guardRequest,
  isWritableSite,
  resolveSite,
  siteOfPath,
} from "../../unifi-network/sites.ts";

const DACHSBERG = { id: "d5538e3d-46f2-3fbc-9146-5d386a13984b", ref: "4z1flmdf", name: "Dachsberg" };
const DEFAULT = { id: "88f7af54-98f8-306a-a1c7-c9349722b1f6", ref: "default", name: "Default" };

describe("allow-list", () => {
  it("contains only Drosselstr. 17a", () => {
    assert.deepEqual(WRITABLE_SITES, [
      { name: "Drosselstr. 17a", id: "0ed0e32b-8b12-3617-b01c-0eefc26a3af2", internalReference: "s9humrm0" },
    ]);
  });
});

describe("resolveSite", () => {
  it("accepts internalReference, id and name", () => {
    for (const input of ["s9humrm0", HOME.id, HOME.id.toUpperCase(), "Drosselstr. 17a", " drosselstr. 17a "])
      assert.equal(resolveSite(input), "s9humrm0");
    assert.equal(resolveSite(DACHSBERG.id), DACHSBERG.ref);
    assert.equal(resolveSite("dachsberg"), DACHSBERG.ref);
  });
  it("passes unknown short names through and rejects anything else", () => {
    assert.equal(resolveSite("abc123"), "abc123");
    assert.throws(() => resolveSite("../s9humrm0"), SiteGuardError);
    assert.throws(() => resolveSite("s9humrm0/rest"), SiteGuardError);
  });
});

describe("assertWritableSite", () => {
  it("allows the home site under every identifier", () => {
    for (const input of ["s9humrm0", HOME.id, HOME.name]) assert.equal(assertWritableSite(input), "s9humrm0");
    assert.equal(isWritableSite(HOME.name), true);
  });
  it("rejects Dachsberg, Default and unknown sites with a clear error", () => {
    for (const input of [DACHSBERG.ref, DACHSBERG.id, DACHSBERG.name, DEFAULT.ref, DEFAULT.id, DEFAULT.name, "zzz999"]) {
      assert.throws(() => assertWritableSite(input), (error: unknown) => {
        assert.ok(error instanceof SiteGuardError);
        assert.match(error.message, /read-only|Unknown site/);
        assert.match(error.message, /Drosselstr\. 17a/);
        return true;
      });
      assert.equal(isWritableSite(input), false);
    }
  });
});

describe("siteOfPath", () => {
  it("finds the site of classic, v2 and Integration API paths", () => {
    assert.deepEqual(siteOfPath("/api/s/s9humrm0/rest/user"), { api: "classic", site: "s9humrm0" });
    assert.deepEqual(siteOfPath("/proxy/network/api/s/4z1flmdf/stat/sta?x=1"), { api: "classic", site: "4z1flmdf" });
    assert.deepEqual(siteOfPath("/v2/api/site/s9humrm0/firewall-policies"), { api: "classic", site: "s9humrm0" });
    assert.deepEqual(siteOfPath(`/proxy/network/integration/v1/sites/${HOME.id}/clients`), {
      api: "integration",
      site: HOME.id,
    });
    assert.equal(siteOfPath("/api/self/sites"), undefined);
  });
});

describe("guardRequest", () => {
  it("lets reads through on every site", () => {
    guardRequest("GET", "/api/s/4z1flmdf/rest/user");
    guardRequest("get", `https://unifi-api.rudek.dev/proxy/network/integration/v1/sites/${DACHSBERG.id}/devices`);
    guardRequest("GET", "/api/self/sites");
  });
  it("lets writes through on the home site", () => {
    for (const method of ["POST", "PUT", "DELETE", "PATCH"]) {
      guardRequest(method, "/api/s/s9humrm0/rest/user/abc");
      guardRequest(method, "/v2/api/site/s9humrm0/firewall-policies/abc");
      guardRequest(method, `https://unifi-api.rudek.dev/proxy/network/integration/v1/sites/${HOME.id}/clients/x`);
      guardRequest(method, `/proxy/network/integration/v1/sites/${HOME.id.toUpperCase()}/clients/x`);
    }
  });
  it("refuses writes on other sites", () => {
    const refused = [
      "/api/s/4z1flmdf/rest/user/abc",
      "/proxy/network/api/s/default/cmd/stamgr",
      "/v2/api/site/4z1flmdf/firewall-policies/abc",
      `/proxy/network/integration/v1/sites/${DACHSBERG.id}/devices/x/actions`,
      `https://unifi-api.rudek.dev/proxy/network/integration/v1/sites/${DEFAULT.id}/networks`,
    ];
    for (const path of refused)
      for (const method of ["POST", "PUT", "DELETE", "PATCH"])
        assert.throws(() => guardRequest(method, path), SiteGuardError, `${method} ${path}`);
  });
  it("refuses writes outside any site and path tricks", () => {
    for (const path of [
      "/api/self",
      "/api/cmd/sitemgr",
      "/proxy/network/integration/v1/pending-devices",
      "/api/s/s9humrm0/../4z1flmdf/rest/user",
      "/api/s/s9humrm0%2F..%2F4z1flmdf/rest/user",
      "/api/s/S9HUMRM0/rest/user",
    ])
      assert.throws(() => guardRequest("POST", path), SiteGuardError, path);
    assert.throws(() => guardRequest("GET", "/api/s/s9humrm0/../x"), SiteGuardError);
  });
});
