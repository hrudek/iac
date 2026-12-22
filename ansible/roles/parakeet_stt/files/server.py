"""Wyoming speech-to-text server: NeMo models on sherpa-onnx (Parakeet, Canary) or Whisper on CTranslate2.

With --openai-model, the audio goes to OpenAI's transcription API first (key in OPENAI_API_KEY); the local
model answers when that fails or takes longer than --openai-timeout.
"""

import argparse
import asyncio
import hashlib
import io
import json
import logging
import os
import re
import time
import urllib.request
import uuid
import wave
from functools import partial
from importlib.metadata import version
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
    "whisper": ("config.json", "model.bin", "tokenizer.json", "vocabulary.txt"),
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


def openai_transcriber(model: str, key: str, language: str, prompt: str | None, timeout: float):
    """Blocking call to OpenAI's /v1/audio/transcriptions with the audio as 16 kHz mono WAV."""

    def transcribe(pcm: bytes) -> str:
        wav = io.BytesIO()
        with wave.open(wav, "wb") as out:
            out.setnchannels(1)
            out.setsampwidth(2)
            out.setframerate(SAMPLE_RATE)
            out.writeframes(pcm)
        boundary = uuid.uuid4().hex
        fields = {"model": model, "language": language, "response_format": "json"}
        if prompt:
            fields["prompt"] = prompt
        body = b"".join(
            f'--{boundary}\r\nContent-Disposition: form-data; name="{name}"\r\n\r\n{value}\r\n'.encode()
            for name, value in fields.items()
        )
        body += (
            f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="audio.wav"\r\n'
            "Content-Type: audio/wav\r\n\r\n"
        ).encode() + wav.getvalue() + f"\r\n--{boundary}--\r\n".encode()
        request = urllib.request.Request(
            "https://api.openai.com/v1/audio/transcriptions",
            data=body,
            headers={"Authorization": f"Bearer {key}", "Content-Type": f"multipart/form-data; boundary={boundary}"},
        )
        with urllib.request.urlopen(request, timeout=timeout) as response:
            return json.load(response)["text"]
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
                text, source = tidy(await loop.run_in_executor(None, self.cloud, pcm)), "openai"
            except Exception as error:  # noqa: BLE001 - any failure falls back to the local model
                _LOGGER.warning("OpenAI failed after %.2f s, using the local model: %r", time.monotonic() - start, error)
        if text is None:
            async with self.lock:
                text = tidy(await loop.run_in_executor(None, self.decode, samples))
        _LOGGER.info("%.2f s audio in %.2f s (%s): %s", samples.size / SAMPLE_RATE, time.monotonic() - start, source, text)
        if self.prefix:
            text = self.prefix.sub("", text, count=1)
        return text


def sherpa_decoder(recognizer):
    def decode(samples: np.ndarray) -> str:
        stream = recognizer.create_stream()
        stream.accept_waveform(SAMPLE_RATE, samples)
        recognizer.decode_stream(stream)
        return stream.result.text
    return decode


def whisper_decoder(model_dir: Path, language: str, prompt: str | None, threads: int):
    from faster_whisper import WhisperModel

    model = WhisperModel(str(model_dir), device="cpu", compute_type="int8", cpu_threads=threads)

    def decode(samples: np.ndarray) -> str:
        segments, _ = model.transcribe(
            samples, language=language, beam_size=1, initial_prompt=prompt, condition_on_previous_text=False,
            # One pass: the retries at higher temperatures took up to 10 s on unclear commands.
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
    parser.add_argument("--model-type", choices=sorted(MODEL_FILES), default="transducer")
    parser.add_argument("--language", default="de", help="Language for Canary and Whisper; ignored by the transducer")
    parser.add_argument("--prompt", help="Whisper only: text that steers it towards these words (rooms, devices)")
    parser.add_argument(
        "--strip-prefix", action="append", default=[], metavar="WORD",
        help="Word removed from the start of a transcript, such as the wake word the satellite sends along",
    )
    parser.add_argument("--openai-model", help="Transcribe with this OpenAI model first; key in OPENAI_API_KEY")
    parser.add_argument("--openai-timeout", type=float, default=4.0, help="Seconds before the local model takes over")
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")

    sums = dict(item.split("=", 1) for item in args.sha256)
    model_dir = fetch_model(args.repo, args.revision, MODEL_FILES[args.model_type], sums, args.data_dir)
    if args.model_type == "canary":
        decode = sherpa_decoder(sherpa_onnx.OfflineRecognizer.from_nemo_canary(
            encoder=str(model_dir / "encoder.int8.onnx"),
            decoder=str(model_dir / "decoder.int8.onnx"),
            tokens=str(model_dir / "tokens.txt"),
            src_lang=args.language,
            tgt_lang=args.language,
            num_threads=args.threads,
        ))
        languages = [args.language]
    elif args.model_type == "whisper":
        decode = whisper_decoder(model_dir, args.language, args.prompt, args.threads)
        languages = [args.language]
    else:
        decode = sherpa_decoder(sherpa_onnx.OfflineRecognizer.from_transducer(
            encoder=str(model_dir / "encoder.int8.onnx"),
            decoder=str(model_dir / "decoder.int8.onnx"),
            joiner=str(model_dir / "joiner.int8.onnx"),
            tokens=str(model_dir / "tokens.txt"),
            model_type="nemo_transducer",
            num_threads=args.threads,
        ))
        languages = LANGUAGES

    whisper = args.model_type == "whisper"
    attribution = Attribution(name="OpenAI" if whisper else "NVIDIA", url=f"https://huggingface.co/{args.repo}")
    engine = (
        Attribution(name="SYSTRAN", url="https://github.com/SYSTRAN/faster-whisper")
        if whisper
        else Attribution(name="k2-fsa", url="https://github.com/k2-fsa/sherpa-onnx")
    )
    info = Info(
        asr=[
            AsrProgram(
                name="parakeet-wyoming",
                description=(
                    f"OpenAI {args.openai_model}, {args.model_type} as fallback"
                    if args.openai_model
                    else f"{args.model_type} speech-to-text"
                ),
                attribution=engine,
                installed=True,
                version=version("faster-whisper" if whisper else "sherpa-onnx"),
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
    cloud = None
    if args.openai_model:
        if not (key := os.environ.get("OPENAI_API_KEY")):
            raise SystemExit("--openai-model needs OPENAI_API_KEY")
        cloud = openai_transcriber(args.openai_model, key, args.language, args.prompt, args.openai_timeout)
        _LOGGER.info("OpenAI %s first, %s as fallback", args.openai_model, args.model_type)
    _LOGGER.info("Ready on %s", args.uri)
    server = AsyncServer.from_uri(args.uri)
    await server.run(partial(Handler, info, decode, cloud, asyncio.Lock(), prefix_pattern(args.strip_prefix)))


if __name__ == "__main__":
    asyncio.run(main())
