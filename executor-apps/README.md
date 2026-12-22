# Executor apps

Custom [Executor](https://executor.sh) apps (organization `hrudek`). Tests: `mise run check:executor-apps`.

## unifi-network

App ID `app_aa1d64b1-5dff-40c2-9e0c-37bd705ec1d8`. UniFi OS Server via `unifi-api.rudek.dev`: Integration API (`integration.*`) and classic API (`controller.*`). The Integration API reads every site; the `controller` account only has access to Drosselstr. 17a. Writes only reach `WRITABLE_SITES` in `sites.ts` and need approval. `devices.setIpConfig` refuses gateways unless `force: true`; pass it only when the user asks.

### Accounts

Enter credentials only in Executor's form, never in chat or the repo.

- `unifi`: Integration API key (UniFi Network → Settings → Control Plane → Integrations).
- `controller`: local UniFi OS admin `agent-executor` (password in Deadbolt item `UniFi agent-executor`). Executor → Apps → UniFi Network → Accounts → `controller` → Connect, or `appAccounts.appConnect` with `requirement: "controller"`. Link exactly one account.

### Deploy

```sh
executor apps deploy --app app_aa1d64b1-5dff-40c2-9e0c-37bd705ec1d8 --files ./executor-apps/unifi-network
```

The `apps` version in `package.json` must match `executor apps framework`.
