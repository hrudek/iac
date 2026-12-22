RING_ENTRY_DOMAIN = "ring"
FIXED_VERSION = "0.4.5"


@pyscript_compile
def _installed_version():
    from importlib.metadata import version

    return version("firebase-messaging")


@pyscript_compile
def _patch_fcm():
    from firebase_messaging.fcmpushclient import FcmPushClient

    if getattr(FcmPushClient, "_iac_padding_fix", False):
        return False
    original = FcmPushClient._decrypt_raw_data

    def _clean(value):
        value = value.split(";")[0].strip()
        return value + "=" * (-len(value) % 4)

    def _decrypt_raw_data(credentials, crypto_key_str, salt_str, raw_data):
        return original(credentials, _clean(crypto_key_str), _clean(salt_str), raw_data)

    FcmPushClient._decrypt_raw_data = staticmethod(_decrypt_raw_data)
    FcmPushClient._iac_padding_fix = True
    return True


@time_trigger("startup")
def ring_fcm_padding_fix():
    installed = _installed_version()
    if installed != FIXED_VERSION:
        log.warning(
            f"ring_fcm_padding_fix: firebase-messaging is {installed}, not {FIXED_VERSION}; not patching"
        )
        return
    if not _patch_fcm():
        return
    log.warning("ring_fcm_padding_fix: patched firebase_messaging FcmPushClient._decrypt_raw_data")
    for entry in hass.config_entries.async_entries(RING_ENTRY_DOMAIN):
        hass.config_entries.async_schedule_reload(entry.entry_id)
