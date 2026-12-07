import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  ClassicClient,
  UnifiApiError,
  checkReadPath,
  checkWritableCollection,
  csrfFromToken,
  login,
  mutate,
  restPath,
  type Fetch,
} from "../../unifi-network/classic.ts";
import { SiteGuardError } from "../../unifi-network/sites.ts";

interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
}

const ok = (data: unknown) => Response.json({ meta: { rc: "ok" }, data });
const SITES = [
  { _id: "1", name: "s9humrm0", desc: "Drosselstr. 17a" },
  { _id: "2", name: "4z1flmdf", desc: "Dachsberg" },
];

/** A fake controller: `routes` maps "METHOD /path" (after /proxy/network) to a handler. */
function fakeFetch(routes: Record<string, (call: Call) => Response>) {
  const calls: Call[] = [];
  const fetch: Fetch = async (input, init) => {
    const url = new URL(input);
    const headers = Object.fromEntries(new Headers(init?.headers).entries());
    const call: Call = {
      url: input,
      method: init?.method ?? "GET",
      headers,
      body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
    };
    calls.push(call);
    const key = `${call.method} ${url.pathname.replace(/^\/proxy\/network/, "")}`;
    const route = routes[key];
    if (!route) return Response.json({ meta: { rc: "error", msg: "api.err.NotFound" } }, { status: 404 });
    return route(call);
  };
  return { fetch, calls };
}

function client(fetch: Fetch, counters = { sessions: 0, renewals: 0 }) {
  return new ClassicClient({
    fetch,
    session: async () => {
      counters.sessions++;
      return { cookie: `TOKEN=t${counters.renewals}`, csrf: `c${counters.renewals}` };
    },
    renew: async () => {
      counters.renewals++;
    },
  });
}

function jwt(payload: object) {
  const part = btoa(JSON.stringify(payload)).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
  return `eyJhbGciOiJIUzI1NiJ9.${part}.sig`;
}

describe("login", () => {
  it("posts the credentials and keeps the non-empty TOKEN cookie and the CSRF header", async () => {
    const { fetch, calls } = fakeFetch({});
    const loginFetch: Fetch = async (input, init) => {
      await fetch(input, init);
      const headers = new Headers({ "x-csrf-token": "csrf-1" });
      headers.append("set-cookie", "TOKEN=; path=/; expires=Thu, 01 Jan 1970 00:00:00 GMT");
      headers.append("set-cookie", "TOKEN=abc.def.ghi; path=/; secure; httponly");
      headers.append("set-cookie", "TOKEN=abc.def.ghi; path=/; secure; httponly; partitioned");
      return new Response("{}", { status: 200, headers });
    };
    const session = await login(loginFetch, { username: "agent-executor", password: "handle-1" });
    assert.deepEqual(session, { cookie: "TOKEN=abc.def.ghi", csrf: "csrf-1" });
    assert.equal(calls[0]!.url, "https://unifi-api.rudek.dev/api/auth/login");
    assert.equal(calls[0]!.method, "POST");
    assert.deepEqual(calls[0]!.body, { username: "agent-executor", password: "handle-1", rememberMe: false });
  });
  it("falls back to the CSRF token inside the JWT", async () => {
    const token = jwt({ csrfToken: "from-jwt" });
    assert.equal(csrfFromToken(`TOKEN=${token}`), "from-jwt");
    const session = await login(
      async () => new Response("{}", { headers: { "set-cookie": `TOKEN=${token}; path=/` } }),
      { username: "u", password: "p" },
    );
    assert.equal(session.csrf, "from-jwt");
  });
  it("reports refused credentials", async () => {
    await assert.rejects(
      login(async () => new Response("{}", { status: 401 }), { username: "u", password: "p" }),
      (error: unknown) => error instanceof UnifiApiError && error.code === "login_refused",
    );
  });
});

describe("ClassicClient", () => {
  it("sends the cookie, and the CSRF token only on writes", async () => {
    const { fetch, calls } = fakeFetch({
      "GET /api/s/s9humrm0/rest/user": () => ok([{ _id: "u1" }]),
      "PUT /api/s/s9humrm0/rest/user/u1": () => ok([{ _id: "u1" }]),
    });
    const c = client(fetch);
    assert.deepEqual(await c.list("/api/s/s9humrm0/rest/user"), [{ _id: "u1" }]);
    await c.request("PUT", "/api/s/s9humrm0/rest/user/u1", { name: "x" });
    assert.equal(calls[0]!.url, "https://unifi-api.rudek.dev/proxy/network/api/s/s9humrm0/rest/user");
    assert.equal(calls[0]!.headers.cookie, "TOKEN=t0");
    assert.equal(calls[0]!.headers["x-csrf-token"], undefined);
    assert.equal(calls[1]!.headers["x-csrf-token"], "c0");
    assert.deepEqual(calls[1]!.body, { name: "x" });
  });
  it("refuses writes on other sites before signing in or sending anything", async () => {
    const { fetch, calls } = fakeFetch({});
    const counters = { sessions: 0, renewals: 0 };
    const c = client(fetch, counters);
    for (const [method, path] of [
      ["PUT", "/api/s/4z1flmdf/rest/user/u1"],
      ["POST", "/api/s/default/cmd/stamgr"],
      ["DELETE", "/v2/api/site/4z1flmdf/firewall-policies/p1"],
      ["POST", "/api/self/sites"],
    ] as const)
      await assert.rejects(c.request(method, path, {}), SiteGuardError, `${method} ${path}`);
    assert.equal(calls.length, 0);
    assert.equal(counters.sessions, 0);
  });
  it("refuses path tricks before signing in or sending anything", async () => {
    const { fetch, calls } = fakeFetch({});
    const counters = { sessions: 0, renewals: 0 };
    const c = client(fetch, counters);
    for (const path of [
      "/api/s/s9humrm0/%2e%2e/4z1flmdf/rest/user",
      "/api/s/s9humrm0/.%2e/4z1flmdf/rest/user",
      "/api/s/s9humrm0/%2E%2E/4z1flmdf/rest/user",
      "/api/s/s9humrm0/rest/user/..%2F..%2F4z1flmdf%2Frest%2Fuser",
      "/api/s/s9humrm0/rest/user/a%5Cb",
      "/api/s/s9humrm0//rest/user",
      "/api/s/s9humrm0/../../../api/users",
      "/api/s/s9humrm0\\..\\4z1flmdf/rest/user",
    ])
      await assert.rejects(c.request("POST", path, {}), SiteGuardError, path);
    await assert.rejects(c.request("POST", "https://evil.example/api/s/s9humrm0/rest/user", {}), Error);
    await assert.rejects(c.request("POST", "@evil.example/api/s/s9humrm0/rest/user", {}), Error);
    assert.equal(calls.length, 0);
    assert.equal(counters.sessions, 0);
  });
  it("guards the retry after signing in again and sends the normalized URL", async () => {
    let status = 401;
    const { fetch, calls } = fakeFetch({
      "PUT /api/s/s9humrm0/rest/user/u1": () => {
        const response = status === 401 ? new Response("{}", { status: 401 }) : ok([{ _id: "u1" }]);
        status = 200;
        return response;
      },
    });
    const counters = { sessions: 0, renewals: 0 };
    await client(fetch, counters).request("PUT", "/api/s/s9humrm0/x/../rest/user/u1", {});
    assert.equal(counters.renewals, 1);
    assert.deepEqual(
      calls.map((call) => call.url),
      [
        "https://unifi-api.rudek.dev/proxy/network/api/s/s9humrm0/rest/user/u1",
        "https://unifi-api.rudek.dev/proxy/network/api/s/s9humrm0/rest/user/u1",
      ],
    );
  });
  it("signs in again once after 401", async () => {
    let first = true;
    const { fetch, calls } = fakeFetch({
      "GET /api/self": () => {
        if (first) {
          first = false;
          return new Response("{}", { status: 401 });
        }
        return ok([{ name: "agent-executor" }]);
      },
    });
    const counters = { sessions: 0, renewals: 0 };
    assert.deepEqual(await client(fetch, counters).list("/api/self"), [{ name: "agent-executor" }]);
    assert.equal(counters.renewals, 1);
    assert.equal(calls[1]!.headers.cookie, "TOKEN=t1");
  });
  it("turns meta.rc=error into UnifiApiError and getOptional into undefined for unknown objects", async () => {
    const { fetch } = fakeFetch({
      "GET /api/s/s9humrm0/stat/user/aa:bb:cc:dd:ee:ff": () =>
        Response.json({ meta: { rc: "error", msg: "api.err.UnknownUser" }, data: [] }, { status: 400 }),
      "PUT /api/s/s9humrm0/rest/user/u1": () =>
        Response.json({ meta: { rc: "error", msg: "api.err.InvalidFixedIP" }, data: [] }, { status: 400 }),
    });
    const c = client(fetch);
    assert.equal(await c.getOptional("/api/s/s9humrm0/stat/user/aa:bb:cc:dd:ee:ff"), undefined);
    await assert.rejects(
      c.request("PUT", "/api/s/s9humrm0/rest/user/u1", {}),
      (error: unknown) => error instanceof UnifiApiError && error.code === "api.err.InvalidFixedIP",
    );
  });
});

describe("mutate", () => {
  it("returns the object before and after the change", async () => {
    let user = { _id: "u1", mac: "aa:bb:cc:dd:ee:ff", use_fixedip: false };
    const { fetch, calls } = fakeFetch({
      "GET /api/self/sites": () => ok(SITES),
      "GET /api/s/s9humrm0/rest/user/u1": () => ok([user]),
      "PUT /api/s/s9humrm0/rest/user/u1": (call) => {
        user = { ...user, ...(call.body as object) };
        return ok([user]);
      },
    });
    const c = client(fetch);
    const result = await mutate(c, {
      site: "Drosselstr. 17a",
      action: "set fixed IP",
      read: () => c.getOptional(restPath("s9humrm0", "user", "u1")),
      write: () => c.request("PUT", restPath("s9humrm0", "user", "u1"), { use_fixedip: true, fixed_ip: "10.8.10.50" }),
    });
    assert.equal(result.site, "s9humrm0");
    assert.equal(result.siteName, "Drosselstr. 17a");
    assert.deepEqual(result.before, { _id: "u1", mac: "aa:bb:cc:dd:ee:ff", use_fixedip: false });
    assert.deepEqual(result.after, { _id: "u1", mac: "aa:bb:cc:dd:ee:ff", use_fixedip: true, fixed_ip: "10.8.10.50" });
    assert.deepEqual(
      calls.map((call) => `${call.method} ${new URL(call.url).pathname}`),
      [
        "GET /proxy/network/api/self/sites",
        "GET /proxy/network/api/s/s9humrm0/rest/user/u1",
        "PUT /proxy/network/api/s/s9humrm0/rest/user/u1",
        "GET /proxy/network/api/s/s9humrm0/rest/user/u1",
      ],
    );
  });
  it("refuses other sites before any request", async () => {
    const { fetch, calls } = fakeFetch({});
    const c = client(fetch);
    let wrote = false;
    for (const site of ["4z1flmdf", "Dachsberg", "d5538e3d-46f2-3fbc-9146-5d386a13984b", "default", "Default"])
      await assert.rejects(
        mutate(c, {
          site,
          action: "x",
          read: async () => null,
          write: async () => {
            wrote = true;
          },
        }),
        SiteGuardError,
      );
    assert.equal(wrote, false);
    assert.equal(calls.length, 0);
  });
  it("refuses when the controller's site does not match the allow-list", async () => {
    const { fetch } = fakeFetch({
      "GET /api/self/sites": () => ok([{ name: "s9humrm0", desc: "Somewhere else" }]),
    });
    let wrote = false;
    await assert.rejects(
      mutate(client(fetch), {
        site: "s9humrm0",
        action: "x",
        read: async () => null,
        write: async () => {
          wrote = true;
        },
      }),
      SiteGuardError,
    );
    assert.equal(wrote, false);
  });
});

describe("paths", () => {
  it("builds rest paths from checked parts", () => {
    assert.equal(restPath("s9humrm0", "networkconf", "abc123"), "/api/s/s9humrm0/rest/networkconf/abc123");
    assert.throws(() => restPath("s9humrm0", "../user"));
    assert.throws(() => restPath("s9humrm0", "user", "../x"));
  });
  it("accepts only read paths under /api and /v2/api", () => {
    assert.equal(checkReadPath("/api/s/s9humrm0/stat/health"), "/api/s/s9humrm0/stat/health");
    assert.equal(checkReadPath("/v2/api/site/s9humrm0/trafficroutes"), "/v2/api/site/s9humrm0/trafficroutes");
    assert.equal(checkReadPath("/api/s/s9humrm0/stat/user/aa:bb:cc:dd:ee:ff"), "/api/s/s9humrm0/stat/user/aa:bb:cc:dd:ee:ff");
    assert.equal(checkReadPath("/api/s/s9humrm0/stat/event?within=24&q=a%20b"), "/api/s/s9humrm0/stat/event?within=24&q=a%20b");
    for (const bad of ["/proxy/network/api/x", "https://evil/api/x", "/api/s/x/../y", "/api/logout", "/api/s/x/cmd/stamgr", "api/x"])
      assert.throws(() => checkReadPath(bad), Error, bad);
  });
  it("refuses escapes and other passthrough escapes", () => {
    for (const bad of [
      "/api/%2e%2e/%2e%2e/api/users",
      "/api/s/s9humrm0/%2E%2E/%2E%2E/%2E%2E/api/auth/logout",
      "/api/s/x/%63md/stamgr",
      "/api/s/x/%43MD/stamgr",
      "/api/%6cogout",
      "/api/s/x/cmd%2fstamgr",
      "/api/s/x/a%5cb",
      "/api/..",
      "/api/./self",
      "/api/s/x/CMD/stamgr",
      "/api/LOGOUT",
      "/api\\..\\..\\api/users",
      "//evil.example/api/x",
      "/api//evil.example",
      "/api/s/x?y#frag",
    ])
      assert.throws(() => checkReadPath(bad), Error, bad);
  });
});

describe("checkWritableCollection", () => {
  it("allows site-scoped collections and refuses settings and admin collections", () => {
    for (const ok of ["user", "networkconf", "portforward", "firewallrule"]) assert.equal(checkWritableCollection(ok), ok);
    for (const bad of ["setting", "super_mgmt", "admin", "account", "Setting"])
      assert.throws(() => checkWritableCollection(bad), Error, bad);
  });
});

describe("checkReadPath blocklist", () => {
  it("refuses upd, set and group endpoints", () => {
    for (const bad of ["/api/s/s9humrm0/upd/user/1", "/api/s/s9humrm0/set/setting/mgmt", "/api/s/s9humrm0/group/user", "/api/s/s9humrm0/SET/x"])
      assert.throws(() => checkReadPath(bad), Error, bad);
  });
});
