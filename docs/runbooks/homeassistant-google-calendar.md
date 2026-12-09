# Google Calendar in Home Assistant

Home Assistant reads the household's Google calendars through the core **Google Calendar** integration (set up 2026-12-09). The calendars feed the dashboard on the Nest Hub and calendar automations.

## Setup

| Part | Where | Notes |
|------|-------|-------|
| OAuth client | Google Cloud project of the calendar owner's account, Google Auth Platform → Clients | Type *Web application*, redirect URI `https://my.home-assistant.io/redirect/oauth`, Calendar API enabled, app **published** (in *Testing*, the refresh token expires after 7 days) |
| Client ID and secret | 1Password (owner) | Also stored in HA as application credential "Google Calendar" (Settings → Devices & services → ⋮ → Application credentials) |
| Integration | Settings → Devices & services → Google Calendar | Access **read/write** (option `calendar_access`), so HA and agents can create events with `google.create_event` |

The integration lives in HA's `.storage` (config entry and token), not in this repo.

## Entities

Every calendar in the account's list becomes an entity: the shared household calendar `calendar.familie_partner`, the account's primary calendar (named after its address), `calendar.geburtstage`, `calendar.feiertage_in_deutschland` and `calendar.kalenderwochen`. The `calendar.home_*` entities come from the heating integration, not from Google.

## Re-authorisation

If Google revokes the token (password change, app set back to *Testing*, access removed in the Google account), HA shows a repair "Reauthentication required". Start it in HA and sign in with the calendar owner's Google account. Switching the access between read-only and read/write in the integration options also asks for a new sign-in.

Signing in ends on a blank page from `home.beary.cloud/auth/external/callback`; that page only tries to close itself. The flow has already received the code.

## Setup without the UI

On 2026-12-09 the application credential and the config flow were created through the HA API with a 1-hour token of the HA-MCP Server user (see [Nest Hub runbook](homeassistant-nest-hub.md#api-access-used-for-the-setup)): websocket `application_credentials/create`, then `POST /api/config/config_entries/flow` with `{"handler": "google"}`. The flow returns the Google authorize URL; after the owner signed in, a second `POST /api/config/config_entries/flow/<flow_id>` finished it.
