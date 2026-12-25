"""Hands full of ice cream? Say it: "mango and kesar pista", "next tub", "cash". Runs on this computer; nothing is recorded or sent out."""
import io
import os
import re
import threading
import wave
from importlib.util import find_spec
from pathlib import Path

MODEL = os.getenv("BOOMERANG_VOICE_MODEL", "base.en")
COMMANDS = [("clear", r"\b(clear|cancel|start over)\b"), ("next", r"\b(next|another|new) (tub|cup|one)\b"), ("cash", r"\bcash\b"),
            ("qr", r"\b(q ?r|upi|u p i|scan|g ?pay|google pay|phone ?pe)\b")]


def understand(text: str, menu: list[dict]) -> dict:
    """Finds flavours in the order they were said, and at most one command. The longest name wins: 'oat milk vanilla' is not also vanilla."""
    said = " " + re.sub(r"[^a-z ]+", " ", text.lower().replace("-", " ")) + " "
    said = re.sub(r" +", " ", said)
    names = sorted(((n.lower().replace("-", " "), f["id"]) for f in menu if not f["hidden"] for n in [f["name"], *f["said"]]), key=lambda x: -len(x[0]))
    found = []
    for name, fid in names:
        while (at := said.find(f" {name} ")) >= 0:
            found.append((at, fid))
            said = said[:at + 1] + "#" * len(name) + said[at + 1 + len(name):]
    command = next((c for c, pattern in COMMANDS if re.search(pattern, said)), None)
    return {"flavours": list(dict.fromkeys(f for _, f in sorted(found))), "command": command}


class Ears:
    def __init__(self, folder: Path):
        self.folder, self.model, self.lock = Path(folder), None, threading.Lock()

    @property
    def ready(self) -> bool:
        return bool(find_spec("faster_whisper")) and self.folder.exists() and any(self.folder.iterdir())

    def hear(self, data: bytes, hint: str) -> str:
        import numpy as np
        try:
            with wave.open(io.BytesIO(data)) as w:
                if (w.getnchannels(), w.getsampwidth(), w.getframerate()) != (1, 2, 16000) or w.getnframes() > 16000 * 12:
                    raise ValueError("That recording can't be used")
                audio = np.frombuffer(w.readframes(w.getnframes()), np.int16).astype(np.float32) / 32768
        except (wave.Error, EOFError) as e:
            raise ValueError("That recording can't be used") from e
        if audio.size < 4800 or float(np.sqrt(np.mean(audio ** 2))) < .002:
            return ""
        with self.lock:
            if self.model is None:
                from faster_whisper import WhisperModel
                self.model = WhisperModel(MODEL, device="cpu", compute_type="int8", download_root=str(self.folder), cpu_threads=2, local_files_only=True)
            parts, _ = self.model.transcribe(audio, language="en", beam_size=2, condition_on_previous_text=False, initial_prompt=hint)
            return " ".join(p.text.strip() for p in parts if p.no_speech_prob < .7).strip()
