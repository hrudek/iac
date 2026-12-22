"""Keep recent Assist voice commands for troubleshooting and benchmarks, by size, not age.

Text goes to /config/voice_debug/assist.log, rotated at 5 MB, 9 old files kept (~50 kB a day):
- the assist_pipeline logger at DEBUG: STT transcript ("speech-to-text result"), VAD and timing lines.
  Records at the logger's previous level or higher still reach home-assistant.log; the debug lines do not.
- every chat log entry (`voice_debug.chat`): what the user said, the agent's answer and its tool
  calls and results, as JSON. System prompts are left out.
Audio: configuration.yaml sets `assist_pipeline: debug_recording_dir: /config/voice_debug/recordings`;
HA writes one directory per run with a WAV per stage (~160 kB per command). This file deletes the
oldest run directories while the recordings exceed 1 GB, so real recordings stay available even after
days without a command.

Install: copy to /config/pyscript/ and call `pyscript.reload` (docs/runbooks/homeassistant.md, "Voice").
Needs pyscript `allow_all_imports: true` and `hass_is_global: true`.
"""

LOG_DIR = "/config/voice_debug"
RECORDINGS_DIR = "/config/voice_debug/recordings"
MAX_RECORDINGS_BYTES = 1024 * 1024 * 1024
LOG_MAX_BYTES = 5 * 1024 * 1024
LOG_BACKUP_COUNT = 9
PIPELINE_LOGGER = "homeassistant.components.assist_pipeline"
CHAT_LOGGER = "voice_debug.chat"
MAX_CHAT_ENTRY_CHARS = 4000


@pyscript_compile
def _install_log(log_dir, max_bytes, backup_count):
    """Send both loggers to assist.log; replaces the handlers of an earlier load."""
    import logging
    import logging.handlers
    import os
    import queue

    pipeline = logging.getLogger(PIPELINE_LOGGER)
    chat = logging.getLogger(CHAT_LOGGER)
    if not hasattr(pipeline, "_iac_forward_level"):
        pipeline._iac_forward_level = pipeline.getEffectiveLevel()
    for logger in (pipeline, chat):
        for handler in list(logger.handlers):
            if hasattr(handler, "_iac_listener"):
                handler._iac_listener.stop()
            if hasattr(handler, "_iac_listener") or getattr(handler, "_iac_to_root", False):
                logger.removeHandler(handler)

    os.makedirs(log_dir, exist_ok=True)
    file_handler = logging.handlers.RotatingFileHandler(
        os.path.join(log_dir, "assist.log"),
        maxBytes=max_bytes,
        backupCount=backup_count,
        encoding="utf-8",
    )
    file_handler.setFormatter(
        logging.Formatter("%(asctime)s %(levelname)s %(name)s: %(message)s")
    )
    forward_level = pipeline._iac_forward_level

    class _ToRoot(logging.Handler):
        """Pass records the logger would have logged anyway on to HA's own log."""

        _iac_to_root = True

        def emit(self, record):
            if record.levelno >= forward_level:
                logging.getLogger().handle(record)

    listener = logging.handlers.QueueListener(queue.SimpleQueue(), file_handler)
    listener.start()
    handler = logging.handlers.QueueHandler(listener.queue)
    handler._iac_listener = listener
    pipeline.addHandler(handler)
    pipeline.addHandler(_ToRoot())
    pipeline.setLevel(logging.DEBUG)
    pipeline.propagate = False
    chat.addHandler(handler)
    chat.setLevel(logging.INFO)
    chat.propagate = False


@pyscript_compile
def _subscribe_chat_log(hass):
    """Log each chat log entry; replaces the subscription of an earlier load."""
    import json
    import logging

    from homeassistant.components.conversation.chat_log import async_subscribe_chat_logs
    from homeassistant.components.conversation.const import ChatLogEventType

    chat = logging.getLogger(CHAT_LOGGER)
    if (unsubscribe := getattr(chat, "_iac_unsubscribe", None)) is not None:
        unsubscribe()

    def on_chat_log(conversation_id, event_type, data):
        if event_type != ChatLogEventType.CONTENT_ADDED:
            return
        content = data["content"]
        if content.get("role") == "system":
            return
        entry = json.dumps(content, ensure_ascii=False, default=str)
        chat.info("%s %s", conversation_id, entry[:MAX_CHAT_ENTRY_CHARS])

    chat._iac_unsubscribe = async_subscribe_chat_logs(hass, on_chat_log)


@pyscript_compile
def _clean_recordings(root, max_bytes):
    """Delete run directories (files, no subdirectories) under root, oldest first, while above max_bytes.

    Empty parent directories go once they are an hour old: a new run directory is empty for a moment.
    Returns the deleted paths.
    """
    import os
    import shutil
    import time

    if not os.path.isdir(root):
        return []
    now = time.time()
    runs = []
    for dirpath, dirnames, filenames in os.walk(root):
        if dirpath == root or dirnames:
            continue
        size = sum(os.path.getsize(os.path.join(dirpath, f)) for f in filenames)
        runs.append((os.path.getmtime(dirpath), size, dirpath))

    runs.sort()
    total = sum(size for _, size, _ in runs)
    deleted = []
    for _, size, path in runs:
        if total <= max_bytes:
            break
        shutil.rmtree(path)
        total -= size
        deleted.append(path)

    for dirpath, dirnames, filenames in os.walk(root, topdown=False):
        if dirpath != root and not os.listdir(dirpath) and now - os.path.getmtime(dirpath) > 3600:
            os.rmdir(dirpath)
    return deleted


@time_trigger("startup")
def voice_debug_log():
    """Start assist.log; opening the file blocks, so that part runs in the executor."""
    task.executor(_install_log, LOG_DIR, LOG_MAX_BYTES, LOG_BACKUP_COUNT)
    _subscribe_chat_log(hass)


@time_trigger("startup", "cron(17 * * * *)")
def voice_debug_cleanup():
    """Prune voice recordings to the newest 1 GB."""
    deleted = task.executor(_clean_recordings, RECORDINGS_DIR, MAX_RECORDINGS_BYTES)
    if deleted:
        log.info(f"voice_debug: deleted {len(deleted)} recording runs")
