"""Wyoming speech-to-text server for sherpa-onnx NeMo models (Parakeet transducer, Canary)."""

import argparse
import asyncio
import hashlib
import logging
import re
import time
import urllib.request
from functools import partial
from pathlib import Path

import numpy as np
import sherpa_onnx
from wyoming.asr import Transcribe, Transcript
from wyoming.audio import AudioChunk, AudioChunkConverter, AudioStart, AudioStop
from wyoming.event import Event
from wyoming.info import AsrModel, AsrProgram, Attribution, Describe, Info
from wyoming.server import AsyncEventHandler, AsyncServer

MODEL_FILES = {
    "transducer": ("encoder.int8.onnx", "decoder.int8.onnx", "joiner.int8.onnx", "tokens.txt"),
    "canary": ("encoder.int8.onnx", "decoder.int8.onnx", "tokens.txt"),
}
LANGUAGES = [
    "bg", "cs", "da", "de", "el", "en", "es", "et", "fi", "fr", "hr", "hu", "it",
    "lt", "lv", "mt", "nl", "pl", "pt", "ro", "ru", "sk", "sl", "sv", "uk",
]
SAMPLE_RATE = 16000
MAX_AUDIO_BYTES = 60 * SAMPLE_RATE * 2

_LOGGER = logging.getLogger("parakeet-wyoming")


def sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as file:
        for block in iter(lambda: file.read(1 << 20), b""):
            digest.update(block)
    return digest.hexdigest()


def tidy(text: str) -> str:
    """Canary spaces out punctuation ("aus . . ."); join it and drop repeats."""
    text = re.sub(r"\s+([.,!?;:])", r"\1", text)
    text = re.sub(r"([.,!?;:])(?:[\s.,!?;:])*$", r"\1", text)
    return re.sub(r"([.,!?;:])\1+", r"\1", text).strip()


def prefix_pattern(words: list[str]) -> re.Pattern | None:
    """Matches one of the words at the start, with the punctuation and space after it."""
    if not words:
        return None
    return re.compile(rf"^\s*(?:{'|'.join(map(re.escape, words))})\b[\s.,!?;:]*", re.IGNORECASE)


def fetch_model(repo: str, revision: str, files: tuple[str, ...], sums: dict[str, str], data_dir: Path) -> Path:
    model_dir = data_dir / repo.replace("/", "--") / revision
    model_dir.mkdir(parents=True, exist_ok=True)
    for name in files:
        path = model_dir / name
        if not path.exists():
            url = f"https://huggingface.co/{repo}/resolve/{revision}/{name}"
            _LOGGER.info("Downloading %s", url)
            partial_path = path.with_suffix(".part")
            urllib.request.urlretrieve(url, partial_path)
            partial_path.rename(path)
        if sha256(path) != sums[name]:
            path.unlink()
            raise SystemExit(f"Checksum mismatch for {path}, deleted it")
    return model_dir


class Handler(AsyncEventHandler):
    def __init__(self, info: Info, recognizer, lock: asyncio.Lock, prefix: re.Pattern | None, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.info = info
        self.recognizer = recognizer
        self.lock = lock
        self.prefix = prefix
        self.converter = AudioChunkConverter(rate=SAMPLE_RATE, width=2, channels=1)
        self.audio = bytearray()

    async def handle_event(self, event: Event) -> bool:
        if Describe.is_type(event.type):
            await self.write_event(self.info.event())
        elif Transcribe.is_type(event.type) or AudioStart.is_type(event.type):
            self.audio.clear()
        elif AudioChunk.is_type(event.type):
            self.buffer(AudioChunk.from_event(event))
        elif AudioStop.is_type(event.type):
            await self.write_event(Transcript(text=await self.finish()).event())
            return False
        return True

    def buffer(self, chunk: AudioChunk) -> None:
        if len(self.audio) >= MAX_AUDIO_BYTES:
            return
        frame = chunk.width * chunk.channels
        chunk.audio = chunk.audio[: len(chunk.audio) // frame * frame]
        self.audio.extend(self.converter.convert(chunk).audio)
        if len(self.audio) >= MAX_AUDIO_BYTES:
            del self.audio[MAX_AUDIO_BYTES:]
            _LOGGER.warning("Audio longer than %d s, ignoring the rest", MAX_AUDIO_BYTES // (2 * SAMPLE_RATE))

    async def finish(self) -> str:
        samples = np.frombuffer(bytes(self.audio), dtype=np.int16).astype(np.float32) / 32768
        self.audio.clear()
        if not samples.size:
            _LOGGER.warning("No audio received, sending an empty transcript")
            return ""
        start = time.monotonic()
        async with self.lock:
            text = await asyncio.get_running_loop().run_in_executor(None, self.transcribe, samples)
        _LOGGER.info("%.2f s audio in %.2f s: %s", samples.size / SAMPLE_RATE, time.monotonic() - start, text)
        if self.prefix:
            text = self.prefix.sub("", text, count=1)
        return text

    def transcribe(self, samples: np.ndarray) -> str:
        stream = self.recognizer.create_stream()
        stream.accept_waveform(SAMPLE_RATE, samples)
        self.recognizer.decode_stream(stream)
        return tidy(stream.result.text)


async def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--uri", default="tcp://0.0.0.0:10300")
    parser.add_argument("--data-dir", type=Path, default=Path("/data"))
    parser.add_argument("--repo", required=True, help="Hugging Face repository")
    parser.add_argument("--revision", required=True, help="Hugging Face commit")
    parser.add_argument("--sha256", action="append", required=True, metavar="FILE=HASH")
    parser.add_argument("--threads", type=int, default=4)
    parser.add_argument("--model-type", choices=sorted(MODEL_FILES), default="transducer")
    parser.add_argument("--language", default="de", help="Canary source language; ignored by the transducer")
    parser.add_argument(
        "--strip-prefix", action="append", default=[], metavar="WORD",
        help="Word removed from the start of a transcript, such as the wake word the satellite sends along",
    )
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")

    sums = dict(item.split("=", 1) for item in args.sha256)
    model_dir = fetch_model(args.repo, args.revision, MODEL_FILES[args.model_type], sums, args.data_dir)
    if args.model_type == "canary":
        recognizer = sherpa_onnx.OfflineRecognizer.from_nemo_canary(
            encoder=str(model_dir / "encoder.int8.onnx"),
            decoder=str(model_dir / "decoder.int8.onnx"),
            tokens=str(model_dir / "tokens.txt"),
            src_lang=args.language,
            tgt_lang=args.language,
            num_threads=args.threads,
        )
        languages = [args.language]
    else:
        recognizer = sherpa_onnx.OfflineRecognizer.from_transducer(
            encoder=str(model_dir / "encoder.int8.onnx"),
            decoder=str(model_dir / "decoder.int8.onnx"),
            joiner=str(model_dir / "joiner.int8.onnx"),
            tokens=str(model_dir / "tokens.txt"),
            model_type="nemo_transducer",
            num_threads=args.threads,
        )
        languages = LANGUAGES

    attribution = Attribution(name="NVIDIA", url=f"https://huggingface.co/{args.repo}")
    info = Info(
        asr=[
            AsrProgram(
                name="parakeet-wyoming",
                description=f"NeMo {args.model_type} on sherpa-onnx",
                attribution=Attribution(name="k2-fsa", url="https://github.com/k2-fsa/sherpa-onnx"),
                installed=True,
                version=sherpa_onnx.__version__,
                models=[
                    AsrModel(
                        name=args.repo,
                        description=f"{args.repo}@{args.revision[:7]}",
                        attribution=attribution,
                        installed=True,
                        languages=languages,
                        version=args.revision,
                    )
                ],
            )
        ]
    )
    _LOGGER.info("Ready on %s", args.uri)
    server = AsyncServer.from_uri(args.uri)
    await server.run(partial(Handler, info, recognizer, asyncio.Lock(), prefix_pattern(args.strip_prefix)))


if __name__ == "__main__":
    asyncio.run(main())
