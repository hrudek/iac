// UniFi Network of the self-hosted UniFi OS Server, reached through
// unifi-api.rudek.dev (Cloudflare edge TLS, see terraform/stacks/cloudflare-rudek-dev).
// The stock Executor "UniFi" catalog app only covers the cloud Site Manager API
// (api.ui.com), not a local controller.
//
// Two parts:
// - `integration.*`: the official Integration API, generated from the OpenAPI
//   document the controller serves (API key account `unifi`).
// - `controller.*`: the classic controller API for what the Integration API
//   lacks (local admin account `controller`), see controller.ts.
//
// Writes need approval and are limited to the home site by a guard in code
// (sites.ts): the classic client checks every request, and the Integration API
// router gets a fetch that refuses writes to other sites.
import { decodeJson, defineApp, json, record, router, withApprovals } from "apps";
import { always } from "apps/operations/approval";
import { liveOpenapiRouter } from "apps/openapi";
import { ORIGIN } from "./classic.js";
import { controllerTools } from "./controller.js";
import { INTEGRATION_BASE, requirements } from "./provider.js";
import { KNOWN_SITES, WRITABLE_SITES, guardRequest } from "./sites.js";

const SPEC_URL = `${ORIGIN}/proxy/network/api-docs/integration.json`;
const SCHEME = { type: "apiKey", in: "header", name: "X-API-KEY" };

const SITES = `
This controller manages several sites. Only one is the user's home network:

${KNOWN_SITES.map((s) => `- "${s.name}" — siteId ${s.id} — internalReference ${s.internalReference}`).join("\n")}

"Drosselstr. 17a" (10.8.10.0/24, gateway 10.8.10.1) is the home network: use it when the user says
"my network", "here" or "at home". Dachsberg (192.168.1.0/24) is another location; Default is empty.

Only ${WRITABLE_SITES.map((s) => `"${s.name}"`).join(", ")} can be changed. Writes to any other site are refused in
code before anything is sent. Every write needs approval.

\`integration.*\` is the official Integration API. \`controller.*\` is the classic controller API for fixed
IPs / DHCP reservations, DHCP settings, device IP config, firewall and port forwards; its writes return
{ before, after }, keep \`before\` as the backup.
`;

type FetchInput = string | URL | Request;

/** Wrap fetch so Integration API writes outside the writable sites never leave the app. */
function guardedFetch(fetch: (input: FetchInput, init?: RequestInit) => Promise<Response>) {
  return async (input: FetchInput, init?: RequestInit): Promise<Response> => {
    const url = input instanceof Request ? input.url : String(input);
    const method = init?.method ?? (input instanceof Request ? input.method : "GET");
    guardRequest(method, url);
    return fetch(input, init);
  };
}

// The Integration API account is app-scoped: tools take the API's own input, no accountId.
export default defineApp(requirements, async ({ app, cache, fetch, signal }) => {
  const account = app.accounts.unifi;
  const document = await cache.forAccount(account).get({
    key: ["openapi-definition", SPEC_URL],
    schema: record(json()),
    freshFor: "6 hours",
    load: async ({ fetch, signal }) =>
      decodeJson(await fetch(SPEC_URL, { signal, headers: account.headers() }), record(json())),
  });
  const integration = withApprovals(
    liveOpenapiRouter({
      source: { document },
      baseUrl: INTEGRATION_BASE,
      allowedOrigin: ORIGIN,
      securitySchemes: { unifiApiKey: SCHEME },
      methods: {
        apiKey: [{ scheme: "unifiApiKey", field: "key", part: "value", prefix: "" }],
      },
      oauth: [],
      patches: [
        { op: "add", path: "/components/securitySchemes", value: { unifiApiKey: SCHEME } },
        { op: "add", path: "/security", value: [{ unifiApiKey: [] }] },
      ],
      cache,
      fetch: guardedFetch(fetch),
      signal,
      account,
    }),
    // Every write (create/update/delete, device/port/client actions) needs approval.
    (tool) => (tool.kind === "mutation" ? always() : undefined),
  );
  return {
    tools: router(
      {
        integration: router(integration, {
          title: "Integration API",
          description: "Official UniFi Network Integration API (sites, devices, clients, networks, WiFi, vouchers).",
        }),
        controller: controllerTools,
      },
      {
        description: "UniFi Network of Hendrik's self-hosted UniFi OS Server (several sites).",
        instructions: SITES,
      },
    ),
  };
});
