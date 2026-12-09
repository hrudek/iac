"""Quit the Home Assistant cast app on the Nest Hub Wohnzimmer over a fresh Cast connection.

While the HA cast app runs without a view, pychromecast's HomeAssistantController
blocks HA's own connection to the hub waiting for the receiver, so
media_player.turn_off fails with "Failed to execute quit app". A new connection
still works. Needs pyscript with allow_all_imports: true.
Install and verify: docs/runbooks/homeassistant-nest-hub.md
"""

import pychromecast

HUB = ("10.8.20.94", 8009, None, None, None)
HA_CAST_APP = "A078F6B0"


@pyscript_compile
def _quit_ha_app():
    cast = pychromecast.get_chromecast_from_host(HUB)
    try:
        cast.wait(timeout=10)
        if cast.status is not None and cast.status.app_id == HA_CAST_APP:
            cast.quit_app()
    finally:
        cast.disconnect(timeout=5)


@service
def nest_hub_quit_cast_app():
    """Quit the Home Assistant cast app on the Nest Hub Wohnzimmer; any other app keeps running."""
    task.executor(_quit_ha_app)
