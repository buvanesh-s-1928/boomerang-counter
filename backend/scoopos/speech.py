"""Speech for the shop. Ears: faster-whisper (base.en). Voice: Kokoro-82M, a natural female voice.
Both run on this computer, so a customer's voice never leaves it and the shop keeps talking when the internet is down."""
import io
import re
import threading
import wave
from collections import OrderedDict
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[2] / "assets"
import os

from .langs import REGIONAL

STT_NAME = "base.en"
STT_HI = os.getenv("SCOOPOS_STT_HI", "base")   # use "small" for noticeably better Hindi (about 460 MB)
HI_VOICES = ["hf_alpha", "hf_beta"]
LANG_CODES = {"en", "hi", *REGIONAL}
PIPER = ROOT / "piper"   # one female voice per regional language, downloaded by scripts/voices_regional.sh
TTS_FILES = {"kokoro-v1.0.int8.onnx": "model", "voices-v1.0.bin": "voices"}
TTS_URL = "https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/"
VOICES = ["af_heart", "af_bella", "af_nicole", "af_sarah", "af_sky", "af_nova", "af_jessica", "bf_emma", "bf_lily"]
JUNK = {"thank you", "thanks for watching", "you", "bye", "the end", "thank you for watching", "uh", "um", "hmm", "mm", "okay", "so", "oh", "ah"}


def download():
    import urllib.request

    from faster_whisper.utils import download_model
    (ROOT / "tts").mkdir(parents=True, exist_ok=True)
    for name in TTS_FILES:
        dest = ROOT / "tts" / name
        if not dest.exists() or dest.stat().st_size < 1000:
            urllib.request.urlretrieve(TTS_URL + name, dest.with_suffix(".part"))
            dest.with_suffix(".part").rename(dest)
    download_model(STT_NAME, cache_dir=str(ROOT / "stt"))
    if os.getenv("SCOOPOS_HINDI", "1") == "1":  # the same multilingual model also hears Tamil, Telugu, Kannada and Malayalam
        download_model(STT_HI, cache_dir=str(ROOT / "stt"))


def speakable(text: str) -> str:
    """Clean text so the voice reads it the way a person would."""
    t = text.replace("₹", "Rs ").replace("&", " and ")
    t = re.sub(r"\bRs\.?\s*(\d[\d,]*)", lambda m: f"{m.group(1).replace(',', '')} rupees", t)
    t = re.sub(r"\bGST\b", "G S T", t)
    t = re.sub(r"\bUPI\b", "U P I", t)
    t = re.sub(r"[*_`#>|•]+", " ", t)
    t = re.sub(r"[^\x00-\x7F\u0900-\u097F\u0B80-\u0D7F]", "", t)
    return re.sub(r"\s+", " ", t).strip()


def lev(a: str, b: str) -> int:
    prev = list(range(len(b) + 1))
    for i, ca in enumerate(a, 1):
        cur = [i]
        for j, cb in enumerate(b, 1):
            cur.append(min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (ca != cb)))
        prev = cur
    return prev[-1]


def wake(text: str, phrase: str = "hey boomerang") -> tuple[bool, str]:
    """Does this sound like the wake phrase? Returns (heard, what was said after it).
    Speech recognition spells names loosely ("Heh boomerang", "hey boom a rang"), so match by sound-alike spelling."""
    key = re.sub(r"[^a-z]", "", phrase.lower().replace("hey", "")) or "boomerang"
    words = re.findall(r"[a-z']+", text.lower())
    clean = [re.sub(r"[^a-z]", "", w) for w in words]
    tol = 2 if len(key) >= 7 else 1
    for i in range(len(clean)):
        for span in (1, 2, 3):
            if i + span > len(clean):
                break
            if lev("".join(clean[i:i + span]), key) <= tol:
                rest = " ".join(words[i + span:])
                return True, rest
    return False, ""


def wav_samples(data: bytes) -> np.ndarray:
    try:
        with wave.open(io.BytesIO(data)) as w:
            if w.getnchannels() != 1 or w.getsampwidth() != 2 or w.getframerate() != 16000:
                raise ValueError("Audio must be 16 kHz mono")
            if w.getnframes() > 16000 * 30:
                raise ValueError("That clip is too long")
            return np.frombuffer(w.readframes(w.getnframes()), np.int16).astype(np.float32) / 32768
    except (wave.Error, EOFError) as e:
        raise ValueError("That is not a valid audio clip") from e


def wav_bytes(samples: np.ndarray, rate: int) -> bytes:
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes((np.clip(samples, -1, 1) * 32767).astype(np.int16).tobytes())
    return buf.getvalue()


class Speech:
    def __init__(self, hint=lambda: ""):
        self.hint, self.stt, self.tts, self.piper = hint, {}, None, {}
        self.lock_stt, self.lock_tts = threading.Lock(), threading.Lock()
        self.cache: OrderedDict[tuple, bytes] = OrderedDict()
        self.error = ""

    def status(self) -> dict:
        return {"ears": bool(self.stt), "voice": self.tts is not None, "error": self.error, "voices": VOICES, "voices_hi": HI_VOICES, "regional": self.regional_ready()}

    def warm(self):
        try:
            self._ears()
            self._mouth()
            self.say("Ready.", "af_heart", 1.0)
        except Exception as e:  # missing models: the screens show "voice offline" instead of failing silently
            self.error = f"{type(e).__name__}: {e}"[:200]

    def _ears(self, lang: str = "en"):
        with self.lock_stt:
            lang = "en" if lang == "en" else "multi"
            if lang not in self.stt:
                from faster_whisper import WhisperModel
                self.stt[lang] = WhisperModel(STT_NAME if lang == "en" else STT_HI, device="cpu", compute_type="int8", download_root=str(ROOT / "stt"), cpu_threads=4)
        return self.stt[lang]

    def _piper(self, code: str):
        with self.lock_tts:
            if code not in self.piper:
                from piper import PiperVoice
                self.piper[code] = PiperVoice.load(str(PIPER / f"{REGIONAL[code]['voice']}.onnx"))
        return self.piper[code]

    def regional_ready(self) -> list[str]:
        return [c for c, i in REGIONAL.items() if (PIPER / f"{i['voice']}.onnx").exists() and (PIPER / f"{i['voice']}.onnx.json").exists()]

    def _mouth(self):
        with self.lock_tts:
            if self.tts is None:
                from kokoro_onnx import Kokoro
                self.tts = Kokoro(str(ROOT / "tts" / "kokoro-v1.0.int8.onnx"), str(ROOT / "tts" / "voices-v1.0.bin"))
        return self.tts

    def listen(self, wav: bytes, lang: str = "en") -> dict:
        """Speech to text. Returns an empty string for silence, noise or the model's stock phantom phrases."""
        audio = wav_samples(wav)
        if len(audio) < 4000 or float(np.sqrt(np.mean(audio ** 2))) < 0.004:
            return {"text": ""}
        lang = lang if lang in LANG_CODES else "en"
        model = self._ears(lang)
        with self.lock_stt:
            segs, _ = model.transcribe(audio, language=lang, beam_size=1, vad_filter=False, condition_on_previous_text=False,
                                       initial_prompt=(self.hint() or None) if lang == "en" else None)
            segs = list(segs)
        text = " ".join(s.text.strip() for s in segs).strip()
        quiet = segs and all(s.no_speech_prob > 0.6 and s.avg_logprob < -1.0 for s in segs)
        if quiet or re.sub(r"[^a-z ]", "", text.lower()).strip() in JUNK or not re.search(r"[A-Za-z\u0900-\u097F\u0600-\u06FF\u0B80-\u0D7F]{2}", text) or re.fullmatch(r"\[.*\]|\(.*\)", text):
            return {"text": ""}
        return {"text": text}

    def listen_sop(self, wav: bytes) -> dict:
        """Optimised counter-phrase STT: normalises quiet counter audio, keeps real short farewells ('thank you'),
        and uses a counter service-script prompt while filtering out silence hallucinations."""
        audio = wav_samples(wav)
        if len(audio) < 2400:
            return {"text": ""}
        audio = audio - float(np.mean(audio))
        rms = float(np.sqrt(np.mean(audio ** 2)))
        peak = float(np.max(np.abs(audio)))
        if rms < 0.002 and peak < 0.01:
            return {"text": ""}
        if peak > 0.015:
            gain = min(8.0, 0.35 / peak)
            if gain > 1.05:
                audio = np.clip(audio * gain, -1.0, 1.0).astype(np.float32)
        sop_prompt = (
            "Boomerang Ice Creams counter conversation. "
            "Good morning, welcome to Boomerang! How can I help you? "
            "Would you like a crisp waffle cone, toppings, or to try another flavour? "
            "Your total comes to 180 rupees. Would you like to pay by UPI, cash, or card? "
            "Thank you for visiting, see you again!"
        )
        base_hint = self.hint()
        prompt = f"{sop_prompt} {base_hint}" if base_hint else sop_prompt
        model = self._ears("en")
        with self.lock_stt:
            segs, _ = model.transcribe(
                audio,
                language="en",
                beam_size=2,
                best_of=2,
                vad_filter=False,
                no_speech_threshold=0.72,
                condition_on_previous_text=False,
                initial_prompt=prompt,
            )
            segs = list(segs)
        text = " ".join(s.text.strip() for s in segs).strip()
        if not text or re.fullmatch(r"\[.*\]|\(.*\)", text):
            return {"text": ""}
        quiet = segs and all(s.no_speech_prob > 0.65 and s.avg_logprob < -1.15 for s in segs)
        cleaned = re.sub(r"[^a-z ]", "", text.lower()).strip()
        yt_hallucinations = {"thanks for watching", "thank you for watching", "subscribe", "the end", "uh", "um", "hmm", "mm", "you"}
        if quiet or cleaned in yt_hallucinations or not re.search(r"[A-Za-z]{2}", text):
            return {"text": ""}
        # Reject bare "thank you" ONLY if the audio itself was near-silence hallucination noise
        if cleaned == "thank you" and rms < 0.0045 and all(s.no_speech_prob > 0.45 for s in segs):
            return {"text": ""}
        return {"text": text}

    def say(self, text: str, voice="af_heart", speed=1.0, lang="en") -> bytes:
        text = speakable(text)[:400]
        if not text:
            raise ValueError("Nothing to say")
        if lang in REGIONAL:
            return self._say_regional(text, lang, speed)
        hi = lang == "hi"
        voice = voice if voice in (HI_VOICES if hi else VOICES) else ("hf_alpha" if hi else "af_heart")
        speed = min(1.3, max(0.8, float(speed)))
        key = (text, voice, round(speed, 2), lang)
        if key in self.cache:
            self.cache.move_to_end(key)
            return self.cache[key]
        model = self._mouth()
        with self.lock_tts:
            samples, rate = model.create(text, voice=voice, speed=speed, lang="hi" if hi else "en-us")
        out = wav_bytes(samples, rate)
        self.cache[key] = out
        if len(self.cache) > 300:
            self.cache.popitem(last=False)
        return out

    def _say_regional(self, text: str, lang: str, speed: float) -> bytes:
        if lang not in self.regional_ready():
            raise ValueError(f"The {REGIONAL[lang]['name']} voice is not installed. Run scripts/voices_regional.sh")
        speed = min(1.3, max(0.8, float(speed)))
        key = (text, "piper", round(speed, 2), lang)
        if key in self.cache:
            self.cache.move_to_end(key)
            return self.cache[key]
        from piper import SynthesisConfig
        voice = self._piper(lang)
        with self.lock_tts:
            chunks = list(voice.synthesize(text, SynthesisConfig(length_scale=1 / speed)))
        samples = np.concatenate([c.audio_int16_array for c in chunks]).astype(np.float32) / 32768
        out = wav_bytes(samples, chunks[0].sample_rate)
        self.cache[key] = out
        if len(self.cache) > 300:
            self.cache.popitem(last=False)
        return out
