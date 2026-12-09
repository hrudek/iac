# Executor apps

Source of custom [Executor](https://executor.sh) apps (organization `hrudek`).

| Directory | App | App ID | Notes |
|-----------|-----|--------|-------|
| `unifi-network/` | UniFi Network | `app_aa1d64b1-5dff-40c2-9e0c-37bd705ec1d8` | Self-hosted UniFi OS Server via `unifi-api.rudek.dev`: Integration API + classic controller API; writes need approval and only reach the home site |

## unifi-network

| File | What |
|------|------|
| `index.ts` | app entry: `integration.*` (Integration API, generated from the controller's OpenAPI document) and `controller.*` |
| `controller.ts` | `controller.*` tools over the classic API: sites, clients / fixed IPs / DHCP reservations, networks + DHCP, devices + IP config, firewall rules and policies, port forwards, generic `rest.*`, read-only `get` |
| `classic.ts` | classic API client: UniFi OS sign-in (`/api/auth/login`, TOKEN cookie + CSRF), write flow (backup, write, read back) |
| `sites.ts` | site list and the **request guard**: `WRITABLE_SITES` (only "Drosselstr. 17a", `s9humrm0`), `guardRequest`, `guardedFetch` |
| `provider.ts` | accounts: `unifi` (Integration API key), `controller` (local UniFi admin) |
| `writes.ts` | write bodies: `sanitize`, `withIdentity`, gateway check for `devices.setIpConfig` |
| `net.ts` | IPv4/MAC validation |
| `icon.ts` | dashboard icon (`icons` in `defineApp`): Ubiquiti "U" in white on a UniFi-blue rounded square; SVG source, base64 data URI built with `btoa` |

**Site guard.** `guardRequest` (sites.ts) is the single choke point for every request to the controller:
`ClassicClient.request` calls it on the final URL on every attempt (also the retry after signing in again), and
the Integration API router gets `guardedFetch`, which calls it on the URL it is about to send. It normalizes
the URL as fetch does (`%2e%2e`, `.%2e`, `\` resolve to `..` and `/`), requires origin `https://unifi-api.rudek.dev`
and a path under `/proxy/network/`, and returns the normalized URL that is then sent. Reads go to any site. A
write (any method but GET/HEAD/OPTIONS) must target a path inside a site in `WRITABLE_SITES`
(`/api/s/s9humrm0/…`, `/v2/api/site/s9humrm0/…`, `/integration/v1/sites/0ed0e32b-…/…`) and must not hold
`%2e`, `%2f`, `%5c`, `%25`, `\`, empty or dot segments; otherwise it throws before anything is sent. Writes
outside any site (controller settings, admins) are refused too. Integration API paths may only hold names and
ids (UUID, 24-hex, MAC), and the OpenAPI document is patched so id path parameters must look like ids
(`constrainIdPathParameters`). The read-only `controller.get` accepts no `%` in the path and no `cmd`/`logout`.

Write bodies: caller-supplied `changes`/`data` may not set `_id`, `site_id` or `attr_*` (`sanitize`, writes.ts);
updates take `_id` from the path and `site_id` from the object read before. `devices.setIpConfig` refuses
gateways (type `ugw`/`udm`/`uxg`/`ucg`, `is_gateway`, or a WAN) unless `force: true` is passed, which an agent
should do only when the user explicitly asks. Classic write tools additionally check that `s9humrm0` is still
called "Drosselstr. 17a" on the controller, and return `{ before, after }`: `before` is the backup. Every write
tool also needs approval in Executor. The `controller` health check signs in, reads `/api/self` and signs out
(`POST /api/auth/logout`).

Tests: `executor-apps/tests/` (Node's test runner, no dependencies). `mise run check:executor-apps`
type-checks each app against its pinned `apps` package and runs them; CI runs it as part of `mise run check`.

### Connect the accounts

Both are app accounts (linked once by an app manager, used for every caller). Credentials are entered only in
Executor's own form, never in chat or in this repo.

- `unifi`: Integration API key (UniFi Network → Settings → Control Plane → Integrations).
- `controller`: the local UniFi OS admin `agent-executor` (local access only, no 2FA, full management of the
  Network application). Keep the password in 1Password "Infra".
  1. Executor dashboard → Apps → **UniFi Network** → Accounts → requirement **controller** → Connect, or ask
     an agent to call `appAccounts.appConnect` (path `{ organization, app: "app_aa1d64b1-…", requirement:
     "controller" }`, body `{}`) and open the returned link.
  2. Enter username `agent-executor` and the password. The form signs in and shows "agent-executor @
     unifi-api.rudek.dev" when it works.
  3. Link exactly one account to `controller`. Until one is linked, `controller.*` tools fail with a clear
     message and the `integration.*` tools keep working.

### Deploy

Needs the `executor@beta` CLI (`executor login` once), or `appManagement.deploy` over MCP:

```sh
executor apps deploy --app app_aa1d64b1-5dff-40c2-9e0c-37bd705ec1d8 --files ./executor-apps/unifi-network
```

The CLI sends the directory without `node_modules`. The `apps` version in `package.json` must match
`executor apps framework`.
