import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  HOME,
  SiteGuardError,
  WRITABLE_SITES,
  ID_PATTERN,
  assertWritableSite,
  constrainIdPathParameters,
  guardRequest,
  guardedFetch,
  isIdLike,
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

const N = "https://unifi-api.rudek.dev/proxy/network";
const WRITES = ["POST", "PUT", "DELETE", "PATCH"];

describe("guardRequest", () => {
  it("lets reads through on every site and returns the normalized URL", () => {
    assert.equal(guardRequest("GET", "/api/s/4z1flmdf/rest/user"), `${N}/api/s/4z1flmdf/rest/user`);
    guardRequest("get", `${N}/integration/v1/sites/${DACHSBERG.id}/devices`);
    guardRequest("GET", "/api/self/sites");
    assert.equal(guardRequest("GET", "/api/s/s9humrm0/../x"), `${N}/api/s/x`);
  });
  it("lets writes through on the home site", () => {
    for (const method of WRITES) {
      assert.equal(guardRequest(method, "/api/s/s9humrm0/rest/user/abc"), `${N}/api/s/s9humrm0/rest/user/abc`);
      guardRequest(method, "/v2/api/site/s9humrm0/firewall-policies/abc");
      guardRequest(method, `${N}/integration/v1/sites/${HOME.id}/clients/0123456789abcdef01234567`);
      guardRequest(method, `${N}/integration/v1/sites/${HOME.id.toUpperCase()}/devices/aa:bb:cc:dd:ee:ff/actions`);
    }
  });
  it("refuses writes on other sites", () => {
    const refused = [
      "/api/s/4z1flmdf/rest/user/abc",
      "/api/s/default/cmd/stamgr",
      "/v2/api/site/4z1flmdf/firewall-policies/abc",
      `${N}/integration/v1/sites/${DACHSBERG.id}/devices/${HOME.id}/actions`,
      `${N}/integration/v1/sites/${DEFAULT.id}/networks`,
    ];
    for (const path of refused)
      for (const method of WRITES) assert.throws(() => guardRequest(method, path), SiteGuardError, `${method} ${path}`);
  });
  it("refuses writes outside any site and path tricks", () => {
    for (const path of [
      "/api/self",
      "/api/cmd/sitemgr",
      `${N}/integration/v1/pending-devices`,
      "/api/s/s9humrm0/../4z1flmdf/rest/user",
      "/api/s/s9humrm0%2F..%2F4z1flmdf/rest/user",
      "/api/s/S9HUMRM0/rest/user",
    ])
      assert.throws(() => guardRequest("POST", path), SiteGuardError, path);
  });
  it("refuses encoded dot segments in writes (also normalized by fetch)", () => {
    for (const path of [
      "/api/s/s9humrm0/%2e%2e/4z1flmdf/rest/user",
      "/api/s/s9humrm0/.%2e/4z1flmdf/rest/user",
      "/api/s/s9humrm0/%2e./4z1flmdf/rest/user",
      "/api/s/s9humrm0/%2E%2E/4z1flmdf/rest/user",
      "/api/s/s9humrm0/%2E%2e/4z1flmdf/rest/user",
      "/api/s/s9humrm0/x/%2e%2e/rest/user", // stays in the site, still refused
      "/api/s/s9humrm0/rest/user/%2e",
      "/api/s/s9humrm0/rest/a%2Eb",
      "/api/s/s9humrm0/%252e%252e/4z1flmdf/rest/user", // double encoding
    ])
      for (const method of WRITES) assert.throws(() => guardRequest(method, path), SiteGuardError, `${method} ${path}`);
  });
  it("refuses %2F and %5C and backslashes in write segments", () => {
    for (const path of [
      "/api/s/s9humrm0/rest/user/..%2F..%2F4z1flmdf%2Frest%2Fuser",
      "/api/s/s9humrm0/rest/user/a%2fb",
      "/api/s/s9humrm0/rest/user/a%5Cb",
      "/api/s/s9humrm0/rest/user/a%5cb",
      "/api/s/s9humrm0\\..\\4z1flmdf/rest/user",
      "/api/s/s9humrm0/rest\\user",
    ])
      assert.throws(() => guardRequest("PUT", path), SiteGuardError, path);
  });
  it("refuses double slashes and empty segments in writes", () => {
    for (const path of [
      "/api/s/s9humrm0//rest/user",
      "//api/s/s9humrm0/rest/user",
      "/api/s/s9humrm0/rest/user/",
      `${N}//api/s/s9humrm0/rest/user`,
      "https://unifi-api.rudek.dev//proxy/network/api/s/s9humrm0/rest/user",
    ])
      assert.throws(() => guardRequest("POST", path), SiteGuardError, path);
  });
  it("refuses other hosts, ports, schemes and userinfo for reads and writes", () => {
    for (const url of [
      "https://evil.example/proxy/network/api/s/s9humrm0/rest/user",
      "http://unifi-api.rudek.dev/proxy/network/api/s/s9humrm0/rest/user",
      "https://unifi-api.rudek.dev:8443/proxy/network/api/s/s9humrm0/rest/user",
      "https://unifi-api.rudek.dev@evil.example/proxy/network/api/s/s9humrm0/rest/user",
      "https://user:pw@unifi-api.rudek.dev/proxy/network/api/s/s9humrm0/rest/user",
      "//evil.example/proxy/network/api/s/s9humrm0/rest/user",
      "https://unifi-api.rudek.dev.evil.example/proxy/network/api/s/s9humrm0/rest/user",
    ])
      for (const method of ["GET", "POST"]) assert.throws(() => guardRequest(method, url), SiteGuardError, `${method} ${url}`);
  });
  it("refuses paths outside the Network application", () => {
    for (const method of ["GET", "POST"]) {
      assert.throws(() => guardRequest(method, "https://unifi-api.rudek.dev/api/users"), SiteGuardError);
      assert.throws(() => guardRequest(method, "/../../api/users"), SiteGuardError);
      assert.throws(() => guardRequest(method, "/%2e%2e/%2e%2e/api/users"), SiteGuardError);
    }
  });
  it("refuses Integration API id injection for reads and writes", () => {
    for (const id of [
      `..%2F..%2F${DACHSBERG.id}%2Fdevices`,
      `..%2f${DACHSBERG.id}`,
      "%2e%2e",
      "a%5Cb",
      "x%20y",
      "%",
    ])
      for (const method of ["GET", "POST"])
        assert.throws(
          () => guardRequest(method, `${N}/integration/v1/sites/${HOME.id}/devices/${id}/actions`),
          SiteGuardError,
          `${method} ${id}`,
        );
    // MAC addresses arrive with encoded colons from the OpenAPI client.
    guardRequest("POST", `${N}/integration/v1/sites/${HOME.id}/devices/aa%3Abb%3Acc%3Add%3Aee%3Aff/actions`);
  });
});

describe("guardedFetch", () => {
  it("rejects before calling fetch and sends the normalized URL", async () => {
    const sent: string[] = [];
    const guarded = guardedFetch(async (input) => {
      sent.push(String(input instanceof Request ? input.url : input));
      return new Response("{}");
    });
    for (const [url, method] of [
      [`${N}/integration/v1/sites/${HOME.id}/devices/..%2F..%2F${DACHSBERG.id}%2Fdevices`, "POST"],
      [`${N}/integration/v1/sites/${HOME.id}/%2e%2e/${DACHSBERG.id}/networks`, "POST"],
      [`${N}/integration/v1/sites/${DACHSBERG.id}/networks`, "POST"],
      ["https://evil.example/proxy/network/integration/v1/sites", "GET"],
    ] as const)
      await assert.rejects(guarded(url, { method }), SiteGuardError, url);
    await assert.rejects(guarded(new Request(`${N}/integration/v1/sites/${DACHSBERG.id}/networks`, { method: "POST" })), SiteGuardError);
    assert.deepEqual(sent, []);
    await guarded(`${N}/integration/v1/sites/${HOME.id}/x/../networks`, { method: "GET" });
    assert.deepEqual(sent, [`${N}/integration/v1/sites/${HOME.id}/networks`]);
  });
});

describe("constrainIdPathParameters", () => {
  it("adds an id pattern to string id path parameters only", () => {
    const document = {
      paths: {
        "/v1/sites/{siteId}/devices/{deviceId}": {
          parameters: [{ in: "path", name: "siteId", schema: { type: "string", format: "uuid" } }],
          post: {
            parameters: [
              { in: "path", name: "deviceId", schema: { type: "string" } },
              { in: "path", name: "portIdx", schema: { type: "integer" } },
              { in: "query", name: "filterId", schema: { type: "string" } },
              { $ref: "#/components/parameters/Mac" },
            ],
          },
        },
      },
      components: { parameters: { Mac: { in: "path", name: "mac", schema: { type: "string" } } } },
    };
    const patched = constrainIdPathParameters(document);
    const item = patched.paths["/v1/sites/{siteId}/devices/{deviceId}"];
    assert.equal(item.parameters[0]!.schema.pattern, ID_PATTERN);
    assert.equal((item.post.parameters[0] as { schema: { pattern?: string } }).schema.pattern, ID_PATTERN);
    assert.equal((item.post.parameters[1] as { schema: { pattern?: string } }).schema.pattern, undefined);
    assert.equal((item.post.parameters[2] as { schema: { pattern?: string } }).schema.pattern, undefined);
    assert.equal((patched.components.parameters.Mac.schema as { pattern?: string }).pattern, ID_PATTERN);
    assert.equal((document.paths["/v1/sites/{siteId}/devices/{deviceId}"].post.parameters[0] as { schema: { pattern?: string } }).schema.pattern, undefined);
  });
  it("accepts UUIDs, 24-hex ids and MACs and nothing else", () => {
    for (const ok of [HOME.id, "0123456789abcdef01234567", "aa:bb:cc:dd:ee:ff", "AA-BB-CC-DD-EE-FF", "aabbccddeeff"])
      assert.equal(isIdLike(ok), true, ok);
    for (const bad of [`../../${DACHSBERG.id}/devices`, `..%2F..%2F${DACHSBERG.id}%2Fdevices`, "", "abc", `${HOME.id}/x`, `${HOME.id}\n`])
      assert.equal(isIdLike(bad), false, bad);
  });
});

describe("guardRequest path parameters", () => {
  it("refuses ';' segments in writes, which a Java backend could resolve to another site", () => {
    for (const path of [
      "/api/s/s9humrm0/..;/4z1flmdf/rest/user",
      "/api/s/s9humrm0;x/rest/user",
      "/api/s/s9humrm0/rest/user;jsessionid=1",
      "/api/s/s9humrm0/rest/user/%3b",
    ])
      assert.throws(() => guardRequest("PUT", path), SiteGuardError, path);
  });
  it("still allows plain home-site writes with ids and MACs", () => {
    guardRequest("PUT", "/api/s/s9humrm0/rest/user/0123456789abcdef01234567");
    guardRequest("POST", "/api/s/s9humrm0/cmd/stamgr");
    guardRequest("PUT", "/api/s/s9humrm0/rest/device/aa:bb:cc:dd:ee:ff");
  });
});
