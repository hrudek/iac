"""Work around firebase-messaging 0.4.5 failing on Ring pushes ("binascii.Error: Incorrect padding").

Since early December 2026 FCM sends the Web Push headers as `crypto-key: dh=<key>;p256ecdsa=<key>`
and unpadded base64url. FcmPushClient strips only the `dh=` / `salt=` prefix, so decoding fails,
the client shuts down and Ring ding/motion events never reach Home Assistant.
Upstream: sdb9696/firebase-messaging#50 (fix PRs #51, #52), home-assistant/core#198093.
Remove this file once Home Assistant ships a firebase-messaging release with the fix.

Install: copy to /config/pyscript/ (docs/runbooks/homeassistant.md, "Ring push fix"); needs pyscript
`allow_all_imports: true` and `hass_is_global: true`. Only patches the version it was written for
(FIXED_VERSION); any other version is left alone with a warning, so remove or re-check this file then.
"""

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

    # The caller has already cut off "dh=" / "salt="; drop trailing params and restore the padding.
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
    """Patch FcmPushClient, then reload Ring so its push listener starts with the fix."""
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
