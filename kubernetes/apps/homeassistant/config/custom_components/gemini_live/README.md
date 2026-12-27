# Gemini Live with conversation mode

[`conversation-mode.patch`](conversation-mode.patch) adds the option `conversation_mode` to [ha-gemini-live](https://github.com/matt123p/ha-gemini-live) v1.0.14 (`8cb29eaac0184cfdf6063576327b551e55aa9e2d`). With the option off, the integration behaves like upstream. Behaviour, limits and rollback: [runbook](../../../../../../docs/runbooks/homeassistant.md#conversation-mode).

## Install

```sh
git clone https://github.com/matt123p/ha-gemini-live && cd ha-gemini-live
git checkout 8cb29eaac0184cfdf6063576327b551e55aa9e2d
git apply <this folder>/conversation-mode.patch
cd custom_components
jq '.requirements = ["google-genai>=2.25.0"]' gemini_live/manifest.json > m.json && mv m.json gemini_live/manifest.json

export KUBECONFIG=~/.kube/config-prod
ha() { kubectl -n homeassistant exec -i deploy/homeassistant -- "$@"; }
B=/config/backup-gemini-live-$(date +%Y%m%d-%H%M%S)
ha sh -ec "umask 077; mkdir $B; cp -a /config/custom_components/gemini_live /config/.storage/core.config_entries $B/"
tar --exclude __pycache__ -cf - gemini_live | ha tar -C /config/custom_components --no-same-owner -xf -
```

The backup contains the API key, so it stays on the volume. Restart Home Assistant when no timer runs and the Echo Dot is idle. Then set the option and the prompt under Gemini Live → Configure.

The patch includes tests that need no API key. Run them in the checkout with `pytest`, against Home Assistant 2026.12. `tests/test_conversation_mode_invariants.py` plays about 250 conversations in real time (30 s), including the speech times of two recordings that listened too long and a television with short pauses. `CONVERSATION_SHARD=0/8` to `7/8`, run at the same time, play the large grid.

`sounds/not_done.wav` ("Das hat nicht geklappt.") was made with Piper, voice `de_DE-kerstin-medium`.

## Prompt

The full prompt is only in Home Assistant because it names the household. Conversation mode needs these parts, and no sentence about `keep_listening`:

> Ein Gespräch beginnt mit dem Aktivierungswort "Alexa", danach geht es ohne weiter.
>
> Ist eine Anfrage vollständig, erledige oder beantworte sie sofort, zum Beispiel "spiele Weihnachtsmusik" oder "warum ist der Himmel blau". Warte dann nicht auf mehr, auch wenn danach noch jemand redet.
>
> Wir machen beim Sprechen Pausen. Kommt nach "Alexa" noch nichts oder bricht ein Satz ab, zum Beispiel "warum", "mach das Licht", "stell einen Timer auf ähm" oder "Küche aus und", ruf nur wait_for_more auf und warte auf den Rest. Frag dann nicht nach und rate nicht. Vor jedem Schalten prüfst du: Wurde wirklich "an", "aus" oder ein Wert gesagt? "Mach das Licht" allein heißt nicht "an", da fehlt noch ein Wort: nur wait_for_more. Ebenso ein Timer ohne Dauer. Kommt der Rest, erledige alles zusammen, auch den Teil vor der Pause. Ist eine Anfrage nach "Alexa" zu Ende, aber unverständlich, sag nur "Wie bitte?".
>
> Bei "Tschüss", "Danke, das war's", "stopp" oder Ähnlichem ruf nur end_conversation auf und sag nichts.
>
> Nach deiner Antwort hörst du ohne "Alexa" weiter zu. Oft läuft dann der Fernseher oder wir reden miteinander. Ruf bei allem ohne "Alexa" zuerst check_follow_up auf. Nachrichten, Filmdialoge und Sätze an andere Personen sind nie für dich, auch wenn darin "mach das Licht aus" vorkommt.
>
> Termine: Soll einer eingetragen werden, ruf immer zuerst add_calendar_event ohne confirmation auf, bevor du etwas sagst oder fragst; das trägt noch nichts ein. Stell danach genau die zurückgegebene Frage. Erst nach einem Ja rufst du es mit dem zurückgegebenen Code noch einmal auf.
