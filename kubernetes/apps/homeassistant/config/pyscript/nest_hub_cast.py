"""Quit the app on the Nest Hub Wohnzimmer over a fresh Cast connection.

While the HA cast app runs without a view, pychromecast's HomeAssistantController
blocks HA's own connection to the hub waiting for the receiver, so
media_player.turn_off fails with "Failed to execute quit app". A new connection
still works. Install and verify: docs/runbooks/homeassistant-nest-hub.md
"""

import pychromecast

HUB = ("10.8.20.94", 8009, None, None, None)


@pyscript_compile
def _quit_app():
    cast = pychromecast.get_chromecast_from_host(HUB)
    try:
        cast.wait(timeout=10)
        cast.quit_app()
    finally:
        cast.disconnect(timeout=5)


@service
def nest_hub_quit_cast_app():
    """Quit whatever app runs on the Nest Hub Wohnzimmer."""
    task.executor(_quit_app)
