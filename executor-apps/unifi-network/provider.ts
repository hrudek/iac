// Accounts of the app. Changing a provider's name, labels, fields or `request`
// changes its identity, and linked accounts must be connected again.
import { ProviderError, decodeJson, defineProvider, header, object, plain, secrets, string } from "apps";
import { HOST, LOGIN_URL, LOGOUT_URL, NETWORK, UnifiApiError, login } from "./classic.js";

export const INTEGRATION_BASE = `https://${HOST}/proxy/network/integration`;

/** Integration API key (official, limited API). Unchanged since the first version. */
export const unifi = defineProvider({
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
    const response = await fetch(`${INTEGRATION_BASE}/v1/info`, { signal, headers: account.headers() });
    const info = await decodeJson(response, object({ applicationVersion: string() }));
    return { accountInfo: { displayName: `UniFi Network ${info.applicationVersion} (${HOST})` } };
  },
});

/**
 * A local UniFi OS admin for the classic controller API (DHCP reservations, networks, device IP,
 * firewall, port forwards). The password is a handle: Executor puts the real value only into
 * requests to the declared host, here the JSON body of the sign-in.
 */
export const controller = defineProvider({
  name: "UniFi controller (local admin)",
  hosts: [HOST],
  auth: {
    login: secrets({
      label: "Local UniFi admin",
      guide: `
        Use a **local** UniFi OS admin without two-factor authentication, such as
        \`agent-executor\`, with full management of the Network application. The app signs in
        at ${LOGIN_URL} and calls the classic Network API. It changes only the site
        "Drosselstr. 17a"; every other site is read-only in code.
      `,
      fields: object({
        username: plain(
          string({ minLength: 1, title: "Username", description: "The local admin's username, such as `agent-executor`." }),
        ),
        password: string({ minLength: 1, title: "Password", description: "The local admin's password." }),
      }),
    }),
  },
  async health({ account, fetch, signal }) {
    let session;
    try {
      session = await login(fetch, account.fields, signal);
    } catch (error) {
      if (error instanceof UnifiApiError && error.code === "login_refused")
        throw new ProviderError({ reason: "unauthorized", status: error.status });
      if (error instanceof UnifiApiError && error.code === "rate_limited")
        throw new ProviderError({ reason: "rate_limited", status: 429 });
      throw error;
    }
    try {
      // One authenticated read of the Network application itself.
      const response = await fetch(`${NETWORK}/api/self`, {
        signal,
        headers: { cookie: session.cookie, accept: "application/json" },
      });
      await decodeJson(response, object({}));
    } finally {
      // End the check's session instead of leaving it open on the controller.
      await fetch(LOGOUT_URL, {
        method: "POST",
        signal,
        headers: { cookie: session.cookie, "x-csrf-token": session.csrf, accept: "application/json" },
      }).then(
        (response) => response.body?.cancel(),
        () => undefined,
      );
    }
    return { accountInfo: { username: account.fields.username, displayName: `${account.fields.username} @ ${HOST}` } };
  },
});

/**
 * `controller` is a collection slot so the Integration API tools keep working before the controller
 * account is linked. Link exactly one account to it.
 */
export const requirements = { app: { accounts: { unifi, controller: controller.many() } } };
