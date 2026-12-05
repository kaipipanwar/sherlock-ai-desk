"""Sherlock Voice: a small local text-to-speech server (Kokoro-82M, ONNX, no PyTorch).

Speaks the OpenAI-style API Sherlock already uses:
  POST http://127.0.0.1:3910/v1/audio/speech  {"input": "...", "voice": "bm_george", "speed": 1.0}
  -> audio/wav
  GET  /health  -> {"ok": true, "voice": ...}
  GET  /v1/speech/health      -> {"available": true}
  POST /v1/speech/transcribe?ext=webm  (raw audio bytes) -> {"text": "..."}   (Whisper base, on this PC)
Listens on 127.0.0.1 only; makes no network calls.
"""
import io, json, os, re, sys, threading
os.environ.setdefault("HF_HUB_OFFLINE", "1")  # use the Whisper model already on this PC, never download
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import soundfile as sf
from kokoro_onnx import Kokoro

HERE = os.path.dirname(os.path.abspath(__file__))
PORT = int(os.environ.get("SHERLOCK_VOICE_PORT", "3910"))
CONFIG = os.path.join(HERE, "voice.json")
MAX_CHARS = 1200

kokoro = Kokoro(os.path.join(HERE, "kokoro-v1.0.onnx"), os.path.join(HERE, "voices-v1.0.bin"))
VOICES = set(kokoro.get_voices())
lock = threading.Lock()

# Speech to text: Whisper "base" (faster-whisper, CPU int8). Loaded on first use only.
_whisper = None
_whisper_lock = threading.Lock()
def whisper():
    global _whisper
    with _whisper_lock:
        if _whisper is None:
            from faster_whisper import WhisperModel
            _whisper = WhisperModel("base", device="cpu", compute_type="int8")
        return _whisper


def settings():
    try:
        with open(CONFIG, encoding="utf-8") as f:
            data = json.load(f)
    except Exception:
        data = {}
    voice = data.get("voice") if data.get("voice") in VOICES else "bm_george"
    speed = min(1.5, max(0.6, float(data.get("speed", 1.0))))
    return voice, speed


def lang_for(voice, text):
    if re.search(r"[ऀ-ॿ]", text):  # Devanagari -> Hindi
        return "hi"
    return {"a": "en-us", "b": "en-gb", "h": "hi"}.get(voice[0], "en-us")


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass  # Sherlock does not log what Sherlock says

    def _send(self, code, body, kind="application/json"):
        self.send_response(code)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path == "/v1/speech/health":
            try:
                import faster_whisper  # noqa: F401
                return self._send(200, b'{"available": true, "engine": "whisper-base"}')
            except Exception as e:
                return self._send(200, json.dumps({"available": False, "reason": str(e)[:120]}).encode())
        if self.path == "/health":
            voice, speed = settings()
            return self._send(200, json.dumps({"ok": True, "voice": voice, "speed": speed}).encode())
        self._send(404, b'{"error":"not found"}')

    def do_POST(self):
        if self.path.startswith("/v1/speech/transcribe"):
            return self._transcribe()
        if self.path != "/v1/audio/speech":
            return self._send(404, b'{"error":"not found"}')
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if length > 100_000:
                return self._send(413, b'{"error":"too large"}')
            req = json.loads(self.rfile.read(length) or b"{}")
            text = re.sub(r"\s+", " ", str(req.get("input", ""))).strip()[:MAX_CHARS]
            if not text:
                return self._send(400, b'{"error":"no input"}')
            voice, speed = settings()
            if req.get("voice") in VOICES:
                voice = req["voice"]
            if "speed" in req:
                speed = min(1.5, max(0.6, float(req["speed"])))
            with lock:
                audio, sr = kokoro.create(text, voice=voice, speed=speed, lang=lang_for(voice, text))
            buf = io.BytesIO()
            sf.write(buf, audio, sr, format="WAV", subtype="PCM_16")
            self._send(200, buf.getvalue(), "audio/wav")
        except Exception as e:  # never crash the server on one bad request
            self._send(500, json.dumps({"error": str(e)[:200]}).encode())


def _transcribe_bytes(data, ext):
    import tempfile
    ext = ext if ext in ("webm", "ogg", "wav", "mp3", "m4a") else "webm"
    with tempfile.NamedTemporaryFile(suffix="." + ext, delete=False) as f:
        f.write(data); name = f.name
    try:
        segments, info = whisper().transcribe(name, beam_size=1, vad_filter=True)
        segs = list(segments)
        # (2026-11-17) How sure Whisper is, 0 to 1, so Sherlock can ask again instead of acting on a misheard command.
        import math
        conf = 1.0
        if segs:
            conf = sum(math.exp(max(-5.0, min(0.0, s.avg_logprob))) for s in segs) / len(segs)
            conf = conf * (1.0 - max(s.no_speech_prob for s in segs))
        return {"text": " ".join(s.text.strip() for s in segs).strip(), "language": info.language,
                "confidence": round(max(0.0, min(1.0, conf)), 3), "language_probability": round(float(getattr(info, "language_probability", 1.0)), 3)}
    finally:
        try: os.unlink(name)
        except OSError: pass


def _handler_transcribe(self):
    from urllib.parse import urlparse, parse_qs
    length = int(self.headers.get("Content-Length", "0"))
    if length <= 0 or length > 12 * 1024 * 1024:
        return self._send(413, b'{"error":"audio too large or empty"}')
    ext = (parse_qs(urlparse(self.path).query).get("ext") or ["webm"])[0]
    try:
        result = _transcribe_bytes(self.rfile.read(length), ext)
        self._send(200, json.dumps(result).encode())
    except Exception as e:
        self._send(500, json.dumps({"error": str(e)[:200]}).encode())


Handler._transcribe = _handler_transcribe

if __name__ == "__main__":
    server = ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
    print(f"Sherlock Voice ready on 127.0.0.1:{PORT}", flush=True)
    server.serve_forever()
