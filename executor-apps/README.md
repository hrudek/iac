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
| `sites.ts` | site list and the **write guard**: `WRITABLE_SITES` (only "Drosselstr. 17a", `s9humrm0`) |
| `provider.ts` | accounts: `unifi` (Integration API key), `controller` (local UniFi admin) |
| `net.ts` | IPv4/MAC validation |

**Site guard.** `guardRequest` (sites.ts) runs on every outgoing request: the classic client calls it before
signing in, and the Integration API router gets a fetch wrapper that calls it. Reads go to any site; a write
(any method but GET/HEAD/OPTIONS) must target a path inside a site in `WRITABLE_SITES`
(`/api/s/s9humrm0/…`, `/v2/api/site/s9humrm0/…`, `/integration/v1/sites/0ed0e32b-…/…`), otherwise it throws
before anything is sent. Writes outside any site (controller settings, admins) are refused too. Classic write
tools additionally check that `s9humrm0` is still called "Drosselstr. 17a" on the controller, and return
`{ before, after }`: `before` is the backup. Every write tool also needs approval in Executor.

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
`executor apps framework`. The Integration API tools moved under `integration.*` with the controller tools.
