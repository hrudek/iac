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
    task.executor(_install_log, LOG_DIR, LOG_MAX_BYTES, LOG_BACKUP_COUNT)
    _subscribe_chat_log(hass)


@time_trigger("startup", "cron(17 * * * *)")
def voice_debug_cleanup():
    deleted = task.executor(_clean_recordings, RECORDINGS_DIR, MAX_RECORDINGS_BYTES)
    if deleted:
        log.info(f"voice_debug: deleted {len(deleted)} recording runs")
