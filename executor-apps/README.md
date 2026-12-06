# Executor apps

Source of custom [Executor](https://executor.sh) apps (organization `hrudek`).

| Directory | App | App ID | Notes |
|-----------|-----|--------|-------|
| `unifi-network/` | UniFi Network | `app_aa1d64b1-5dff-40c2-9e0c-37bd705ec1d8` | Local Network Integration API via `unifi-api.rudek.dev`; writes need approval |

Deploy a change (needs the `executor@beta` CLI, or `appManagement.deploy` over MCP):

```sh
executor apps deploy --app app_aa1d64b1-5dff-40c2-9e0c-37bd705ec1d8 --files ./executor-apps/unifi-network
```

The `apps` version in `package.json` must match `executor apps framework`.
