// UniFi Network Integration API of the self-hosted UniFi OS Server.
// Reached through unifi-api.rudek.dev (Cloudflare edge TLS, see
// terraform/live/global/rudek-dev-zone). The stock Executor "UniFi" catalog app
// only covers the cloud Site Manager API (api.ui.com), not a local controller.
//
// The controller serves its own OpenAPI document, but only to authenticated
// callers and without security schemes, so the document is loaded with the
// account's key and patched to declare the X-API-KEY header.
import {
  decodeJson,
  defineApp,
  defineProvider,
  header,
  json,
  object,
  record,
  secrets,
  string,
  withApprovals,
} from "apps";
import { always } from "apps/operations/approval";
import { liveOpenapiRouter } from "apps/openapi";

const HOST = "unifi-api.rudek.dev";
const ORIGIN = `https://${HOST}`;
const BASE = `${ORIGIN}/proxy/network/integration`;
const SPEC_URL = `${ORIGIN}/proxy/network/api-docs/integration.json`;
const SCHEME = { type: "apiKey", in: "header", name: "X-API-KEY" };

const unifi = defineProvider({
  name: "UniFi Network (self-hosted)",
  hosts: [HOST],
  auth: {
    apiKey: secrets({
      label: "UniFi Network API key",
      fields: object({
        key: string({
          minLength: 1,
          title: "API key",
          description:
            "UniFi Network app → Settings → Control Plane → Integrations → Create API Key. " +
            "It has the permissions of the user who creates it.",
        }),
      }),
      request: ({ key }) => header("x-api-key", key),
    }),
  },
  async health({ account, fetch, signal }) {
    const response = await fetch(`${BASE}/v1/info`, { signal, headers: account.headers() });
    const info = await decodeJson(response, object({ applicationVersion: string() }));
    return { accountInfo: { displayName: `UniFi Network ${info.applicationVersion} (${HOST})` } };
  },
});

const requirements = { app: { accounts: { unifi } } };

// One app-scoped account: tools take the API's own input, no accountId.
export default defineApp(requirements, async ({ app, cache, fetch, signal }) => {
  const account = app.accounts.unifi;
  const document = await cache.forAccount(account).get({
    key: ["openapi-definition", SPEC_URL],
    schema: record(json()),
    freshFor: "6 hours",
    load: async ({ fetch, signal }) =>
      decodeJson(await fetch(SPEC_URL, { signal, headers: account.headers() }), record(json())),
  });
  const tools = withApprovals(
    liveOpenapiRouter({
      source: { document },
      baseUrl: BASE,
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
      fetch,
      signal,
      account,
    }),
    // Every write (create/update/delete, device/port/client actions) needs approval.
    (tool) => (tool.kind === "mutation" ? always() : undefined),
  );
  return { tools };
});
