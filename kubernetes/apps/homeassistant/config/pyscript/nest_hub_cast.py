import pychromecast

HUB = ("10.8.30.36", 8009, None, None, None)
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
