import argparse
import asyncio
import base64
import hashlib
import io
import json
import logging
import os
import re
import time
import urllib.request
import wave
from functools import partial
from importlib.metadata import version
from pathlib import Path

import numpy as np
from faster_whisper import WhisperModel
from wyoming.asr import Transcribe, Transcript
from wyoming.audio import AudioChunk, AudioChunkConverter, AudioStart, AudioStop
from wyoming.event import Event
from wyoming.info import AsrModel, AsrProgram, Attribution, Describe, Info
from wyoming.server import AsyncEventHandler, AsyncServer

MODEL_FILES = ("config.json", "model.bin", "tokenizer.json", "vocabulary.txt")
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
    text = re.sub(r"\s+([.,!?;:])", r"\1", text)
    text = re.sub(r"([.,!?;:])(?:[\s.,!?;:])*$", r"\1", text)
    return re.sub(r"([.,!?;:])\1+", r"\1", text).strip()


def prefix_pattern(words: list[str]) -> re.Pattern | None:
    if not words:
        return None
    return re.compile(rf"^\s*(?:{'|'.join(map(re.escape, words))})\b[\s.,!?;:]*", re.IGNORECASE)


def fetch_model(repo: str, revision: str, sums: dict[str, str], data_dir: Path) -> Path:
    model_dir = data_dir / repo.replace("/", "--") / revision
    model_dir.mkdir(parents=True, exist_ok=True)
    for name in MODEL_FILES:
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


def gemini_transcriber(model: str, key: str, language: str, vocabulary: list[str], timeout: float):
    def transcribe(pcm: bytes) -> str:
        wav = io.BytesIO()
        with wave.open(wav, "wb") as out:
            out.setnchannels(1)
            out.setsampwidth(2)
            out.setframerate(SAMPLE_RATE)
            out.writeframes(pcm)
        audio = {"type": "audio", "data": base64.b64encode(wav.getvalue()).decode(), "mime_type": "audio/wav"}
        body = {
            "model": model,
            "store": False,
            "input": [audio],
            "generation_config": {
                "transcription_config": {"language_codes": [language], "custom_vocabulary": vocabulary}
            },
        }
        request = urllib.request.Request(
            "https://generativelanguage.googleapis.com/v1beta/interactions",
            data=json.dumps(body).encode(),
            headers={"x-goog-api-key": key, "Content-Type": "application/json"},
        )
        with urllib.request.urlopen(request, timeout=timeout) as response:
            result = json.load(response)
        if result["status"] != "completed":
            raise RuntimeError(f"Gemini status {result['status']}")
        # For silence and noise the API leaves out "steps".
        return "".join(part.get("text", "") for step in result.get("steps", []) for part in step.get("content", []))
    return transcribe


class Handler(AsyncEventHandler):
    def __init__(self, info: Info, decode, cloud, lock: asyncio.Lock, prefix: re.Pattern | None, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.info = info
        self.decode = decode
        self.cloud = cloud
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
        pcm = bytes(self.audio)
        self.audio.clear()
        samples = np.frombuffer(pcm, dtype=np.int16).astype(np.float32) / 32768
        if not samples.size:
            _LOGGER.warning("No audio received, sending an empty transcript")
            return ""
        loop = asyncio.get_running_loop()
        start = time.monotonic()
        text, source = None, "local"
        if self.cloud:
            try:
                text, source = tidy(await loop.run_in_executor(None, self.cloud, pcm)), "gemini"
            except Exception as error:
                _LOGGER.warning("Gemini failed after %.2f s, using the local model: %r", time.monotonic() - start, error)
        if text is None:
            async with self.lock:
                text = tidy(await loop.run_in_executor(None, self.decode, samples))
        _LOGGER.info("%.2f s audio in %.2f s (%s): %s", samples.size / SAMPLE_RATE, time.monotonic() - start, source, text)
        if self.prefix:
            text = self.prefix.sub("", text, count=1)
        return text


def whisper_decoder(model_dir: Path, language: str, prompt: str | None, threads: int):
    model = WhisperModel(str(model_dir), device="cpu", compute_type="int8", cpu_threads=threads)

    def decode(samples: np.ndarray) -> str:
        segments, _ = model.transcribe(
            samples, language=language, beam_size=1, initial_prompt=prompt, condition_on_previous_text=False,
            temperature=0.0,
        )
        return " ".join(segment.text.strip() for segment in segments)
    return decode


async def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--uri", default="tcp://0.0.0.0:10300")
    parser.add_argument("--data-dir", type=Path, default=Path("/data"))
    parser.add_argument("--repo", required=True, help="Hugging Face repository")
    parser.add_argument("--revision", required=True, help="Hugging Face commit")
    parser.add_argument("--sha256", action="append", required=True, metavar="FILE=HASH")
    parser.add_argument("--threads", type=int, default=4)
    parser.add_argument("--language", default="de")
    parser.add_argument("--prompt", help="Comma-separated words to steer recognition towards (rooms, devices)")
    parser.add_argument(
        "--strip-prefix", action="append", default=[], metavar="WORD",
        help="Word removed from the start of a transcript, such as the wake word the satellite sends along",
    )
    parser.add_argument("--gemini-model", help="Transcribe with this Gemini model first; key in GEMINI_API_KEY")
    parser.add_argument("--gemini-timeout", type=float, default=4.0, help="Seconds before the local model takes over")
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")

    sums = dict(item.split("=", 1) for item in args.sha256)
    model_dir = fetch_model(args.repo, args.revision, sums, args.data_dir)
    decode = whisper_decoder(model_dir, args.language, args.prompt, args.threads)

    info = Info(
        asr=[
            AsrProgram(
                name="parakeet-wyoming",
                description=(
                    f"Gemini {args.gemini_model}, whisper as fallback"
                    if args.gemini_model
                    else "whisper speech-to-text"
                ),
                attribution=Attribution(name="SYSTRAN", url="https://github.com/SYSTRAN/faster-whisper"),
                installed=True,
                version=version("faster-whisper"),
                models=[
                    AsrModel(
                        name=args.repo,
                        description=f"{args.repo}@{args.revision[:7]}",
                        attribution=Attribution(name="OpenAI", url=f"https://huggingface.co/{args.repo}"),
                        installed=True,
                        languages=[args.language],
                        version=args.revision,
                    )
                ],
            )
        ]
    )
    cloud = None
    if args.gemini_model:
        if not (key := os.environ.get("GEMINI_API_KEY")):
            raise SystemExit("--gemini-model needs GEMINI_API_KEY")
        vocabulary = [term.strip(" .") for term in (args.prompt or "").split(",")]
        cloud = gemini_transcriber(args.gemini_model, key, args.language, vocabulary, args.gemini_timeout)
        _LOGGER.info("Gemini %s first, whisper as fallback", args.gemini_model)
    _LOGGER.info("Ready on %s", args.uri)
    server = AsyncServer.from_uri(args.uri)
    await server.run(partial(Handler, info, decode, cloud, asyncio.Lock(), prefix_pattern(args.strip_prefix)))


if __name__ == "__main__":
    asyncio.run(main())
