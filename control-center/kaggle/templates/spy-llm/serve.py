# Kaggle Spy (Claude Code, 2026-11-29)
# Runs an uncensored (abliterated) chat model with llama.cpp on Kaggle's 2x T4 GPUs and opens a private
# Cloudflare quick tunnel so Sherlock (laptop and phone) can chat with it.
#
# Safety and privacy rules:
# - Every request needs the session key (made fresh on the laptop for each session). No key, no answer.
# - Chat text is NEVER printed or saved here. The log only gets "SHERLOCK {json}" status lines.
# - The session stops by itself after `idle_min` minutes without a message, or after `max_min` minutes.
# - Sherlock can stop it at once with POST /sherlock/stop.
# - The output is only session.json (numbers, no words) + manifest.json, so the runner can check it.
import base64, glob, hashlib, hmac, http.server, json, os, re, shutil, socketserver, subprocess, sys, tarfile
import threading, time, urllib.request

P = json.loads(base64.b64decode("__SHERLOCK_PARAMS_B64__").decode("utf-8"))
KEY = P["k"]
REPO, FILE = P["repo"], P["file"]
CTX = int(P.get("ctx", 32768))
IDLE_MIN = float(P.get("idle_min", 7))
MAX_MIN = float(P.get("max_min", 90))
USE_MTP = bool(P.get("mtp", True))
LLAMA_TAG = P.get("llama_tag", "")
DRY = bool(P.get("dry", False))   # test run on a CPU machine: no model, only the pipes
T0 = time.time()
TMP = "/tmp/spy"
os.makedirs(TMP, exist_ok=True)
STOP = threading.Event()
state = {"last": time.time(), "busy": 0, "requests": 0, "tokens_out": 0, "reason": "", "url": "", "mtp": False, "engine": ""}
lock = threading.Lock()


def ev(kind, **kw):
    print("SHERLOCK " + json.dumps({"kind": kind, "t": round(time.time() - T0, 1), **kw}), flush=True)


def sh(cmd, **kw):
    return subprocess.run(cmd, shell=isinstance(cmd, str), capture_output=True, text=True, **kw)


def fetch(url, dest, tries=3):
    for i in range(tries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "sherlock-kaggle"})
            with urllib.request.urlopen(req, timeout=120) as r, open(dest, "wb") as f:
                shutil.copyfileobj(r, f, 1 << 20)
            return dest
        except Exception as e:
            if i == tries - 1:
                raise
            time.sleep(3 + i * 5)


# ---------- 1. GPUs ----------
def gpus():
    r = sh("nvidia-smi --query-gpu=name,memory.total --format=csv,noheader")
    return [x.strip() for x in r.stdout.splitlines() if x.strip()] if r.returncode == 0 else []


# ---------- 2. model download: 8 parallel ranges, progress every 10 s ----------
model_path = os.path.join(TMP, FILE)
dl = {"done": False, "error": "", "total": 0, "got": 0}


def download_model(limit_bytes=0):
    url = f"https://huggingface.co/{REPO}/resolve/main/{FILE}"
    try:
        req = urllib.request.Request(url, headers={"Range": "bytes=0-0", "User-Agent": "sherlock-kaggle"})
        with urllib.request.urlopen(req, timeout=60) as r:
            total = int(r.headers["Content-Range"].split("/")[-1])
            final_url = r.geturl()
        if limit_bytes:
            total = min(total, limit_bytes)
        dl["total"] = total
        with open(model_path, "wb") as f:
            f.truncate(total)
        parts = 8
        size = -(-total // parts)
        errors = []

        def part(i):
            start, end = i * size, min(total, (i + 1) * size) - 1
            pos = start
            for attempt in range(6):
                try:
                    rq = urllib.request.Request(final_url if attempt == 0 else url,
                                                headers={"Range": f"bytes={pos}-{end}", "User-Agent": "sherlock-kaggle"})
                    with urllib.request.urlopen(rq, timeout=120) as r, open(model_path, "r+b") as f:
                        f.seek(pos)
                        while pos <= end:
                            chunk = r.read(1 << 20)
                            if not chunk:
                                break
                            f.write(chunk)
                            pos += len(chunk)
                            with lock:
                                dl["got"] += len(chunk)
                    if pos > end:
                        return
                except Exception as e:
                    time.sleep(2 + attempt * 3)
            errors.append(f"part {i} stopped at {pos}")

        ts = [threading.Thread(target=part, args=(i,), daemon=True) for i in range(parts)]
        for t in ts:
            t.start()
        last = 0
        while any(t.is_alive() for t in ts):
            time.sleep(1)
            if time.time() - last > 10:
                last = time.time()
                ev("download", pct=round(100 * dl["got"] / max(1, total), 1), gb=round(dl["got"] / 1e9, 2), of_gb=round(total / 1e9, 2))
        if errors:
            raise RuntimeError("; ".join(errors))
        dl["done"] = True
        ev("downloaded", gb=round(total / 1e9, 2))
    except Exception as e:
        dl["error"] = str(e)[:300]
        ev("error", message="model download failed: " + dl["error"])


# ---------- 3. llama.cpp: ready-made CUDA build, or build it here if this image is too old ----------
def latest_tag():
    if LLAMA_TAG:
        return LLAMA_TAG
    with urllib.request.urlopen("https://api.github.com/repos/ggml-org/llama.cpp/releases?per_page=8", timeout=60) as r:
        for rel in json.load(r):
            if any("ubuntu-cuda-12" in a["name"] for a in rel.get("assets", [])):
                return rel["tag_name"]
    raise RuntimeError("no llama.cpp CUDA release found")


def server_works(binary, libdirs):
    env = dict(os.environ, LD_LIBRARY_PATH=":".join(libdirs + [os.environ.get("LD_LIBRARY_PATH", "")]))
    r = subprocess.run([binary, "--version"], capture_output=True, text=True, env=env, timeout=60)
    return r.returncode == 0, (r.stdout + r.stderr)[-400:], env


def get_llama():
    tag = latest_tag()
    base = f"https://github.com/ggml-org/llama.cpp/releases/download/{tag}"
    d = os.path.join(TMP, "llama")
    os.makedirs(d, exist_ok=True)
    try:
        for name in (f"llama-{tag}-bin-ubuntu-cuda-12.8-x64.tar.gz", f"cudart-llama-{tag}-bin-ubuntu-cuda-12.8-x64.tar.gz"):
            tar = fetch(f"{base}/{name}", os.path.join(TMP, name))
            with tarfile.open(tar) as t:
                t.extractall(d)
        found = glob.glob(os.path.join(d, "**", "llama-server"), recursive=True)
        if found:
            libdirs = sorted({os.path.dirname(p) for p in glob.glob(os.path.join(d, "**", "*.so*"), recursive=True)})
            ok, out, env = server_works(found[0], libdirs)
            if ok:
                ev("engine", how="ready-made", tag=tag)
                state["engine"] = f"prebuilt {tag}"
                return found[0], env
            ev("engine_retry", why=out.replace("\n", " ")[-200:])
    except Exception as e:
        ev("engine_retry", why=str(e)[:200])
    # Build from source for the T4 (compute 7.5). About 10-20 minutes on 4 CPUs.
    ev("building")
    src = os.path.join(TMP, "llama-src")
    r = sh(["git", "clone", "--depth", "1", "--branch", tag, "https://github.com/ggml-org/llama.cpp", src])
    if r.returncode != 0:
        raise RuntimeError("git clone failed: " + r.stderr[-200:])
    env = dict(os.environ, PATH="/usr/local/cuda/bin:" + os.environ.get("PATH", ""))
    r = sh(["cmake", "-S", src, "-B", src + "/build", "-DGGML_CUDA=ON", "-DCMAKE_CUDA_ARCHITECTURES=75",
            "-DLLAMA_CURL=OFF", "-DBUILD_SHARED_LIBS=OFF", "-DCMAKE_BUILD_TYPE=Release"], env=env)
    if r.returncode != 0:
        raise RuntimeError("cmake failed: " + (r.stdout + r.stderr)[-300:])
    r = sh(["cmake", "--build", src + "/build", "--target", "llama-server", "-j", str(os.cpu_count() or 4)], env=env)
    if r.returncode != 0:
        raise RuntimeError("build failed: " + (r.stdout + r.stderr)[-300:])
    binary = os.path.join(src, "build", "bin", "llama-server")
    ok, out, env2 = server_works(binary, [])
    if not ok:
        raise RuntimeError("built server does not run: " + out[-200:])
    ev("engine", how="built here", tag=tag)
    state["engine"] = f"built {tag}"
    return binary, env2


# ---------- 4. cloudflared (quick tunnel, no account) ----------
def get_cloudflared():
    p = os.path.join(TMP, "cloudflared")
    if not os.path.exists(p):
        fetch("https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64", p)
        os.chmod(p, 0o755)
    return p


tunnel = {"proc": None}


def start_tunnel(cf):
    # http2 (TCP) is safer than QUIC (UDP) on cloud notebooks.
    proc = subprocess.Popen([cf, "tunnel", "--url", "http://127.0.0.1:8080", "--no-autoupdate", "--protocol", "http2"],
                            stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, text=True)
    tunnel["proc"] = proc

    def read():
        for line in proc.stderr:
            m = re.search(r"https://[a-z0-9-]+\.trycloudflare\.com", line)
            if m and m.group(0) != state["url"]:
                state["url"] = m.group(0)
                ev("tunnel", url=state["url"])
    threading.Thread(target=read, daemon=True).start()
    return proc


# ---------- 5. key-checking proxy in front of llama-server (port 8080 -> 8081) ----------
class Proxy(http.server.BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, *a):   # never log requests
        pass

    def _key_ok(self):
        got = self.headers.get("X-Sherlock-Key", "") or self.headers.get("Authorization", "").replace("Bearer ", "", 1)
        return hmac.compare_digest(got.encode(), KEY.encode())

    def _json(self, code, obj):
        b = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(b)))
        self.end_headers()
        self.wfile.write(b)

    def _handle(self, method):
        if not self._key_ok():
            return self._json(401, {"error": "no"})
        path = self.path.split("?")[0]
        if path == "/sherlock/health":
            return self._json(200, {"ok": True, "ready": server_ready.is_set(), "model": FILE, "mtp": state["mtp"], "engine": state["engine"],
                                    "uptime_min": round((time.time() - T0) / 60, 1), "idle_min": round((time.time() - state["last"]) / 60, 1),
                                    "idle_limit_min": IDLE_MIN, "max_min": MAX_MIN, "requests": state["requests"], "gpus": GPUS})
        if path == "/sherlock/stop" and method == "POST":
            state["reason"] = "stopped by Sherlock"
            STOP.set()
            return self._json(200, {"ok": True})
        if not path.startswith("/v1/"):
            return self._json(404, {"error": "unknown"})
        if not server_ready.is_set():
            return self._json(503, {"error": "model still loading"})
        n = int(self.headers.get("Content-Length") or 0)
        body = self.rfile.read(n) if n else None
        with lock:
            state["busy"] += 1
            state["requests"] += 1
            state["last"] = time.time()
        try:
            req = urllib.request.Request("http://127.0.0.1:8081" + self.path, data=body, method=method,
                                         headers={"Content-Type": self.headers.get("Content-Type", "application/json")})
            try:
                r = urllib.request.urlopen(req, timeout=1800)
            except urllib.error.HTTPError as e:
                r = e
            self.send_response(r.status if hasattr(r, "status") else r.code)
            self.send_header("Content-Type", r.headers.get("Content-Type", "application/json"))
            self.send_header("Cache-Control", "no-cache")
            self.send_header("Transfer-Encoding", "chunked")
            self.end_headers()
            while True:
                chunk = r.read1(65536) if hasattr(r, "read1") else r.read(65536)
                if not chunk:
                    break
                self.wfile.write(b"%x\r\n%s\r\n" % (len(chunk), chunk))
                self.wfile.flush()
                with lock:
                    state["last"] = time.time()
            self.wfile.write(b"0\r\n\r\n")
        except (BrokenPipeError, ConnectionResetError):
            pass
        except Exception as e:
            try:
                self._json(502, {"error": str(e)[:200]})
            except Exception:
                pass
        finally:
            with lock:
                state["busy"] -= 1
                state["last"] = time.time()

    def do_GET(self):
        self._handle("GET")

    def do_POST(self):
        self._handle("POST")


class Server(socketserver.ThreadingMixIn, http.server.HTTPServer):
    daemon_threads = True
    allow_reuse_address = True


server_ready = threading.Event()


def run_llama(binary, env, mtp):
    args = [binary, "-m", model_path, "-ngl", "999", "-c", str(CTX), "--host", "127.0.0.1", "--port", "8081",
            "--parallel", "1", "-fa", "auto", "--jinja", "--split-mode", "layer", "--no-webui"]
    if mtp:
        args += ["--spec-type", "draft-mtp", "--spec-draft-n-max", "2"]
    logf = open(os.path.join(TMP, "llama.log"), "w")   # stays on the Kaggle machine, never printed
    return subprocess.Popen(args, stdout=logf, stderr=subprocess.STDOUT, env=env)


def wait_health(proc, minutes=20):
    end = time.time() + minutes * 60
    while time.time() < end and not STOP.is_set():
        if proc.poll() is not None:
            return False
        try:
            with urllib.request.urlopen("http://127.0.0.1:8081/health", timeout=5) as r:
                if r.status == 200:
                    return True
        except Exception:
            pass
        time.sleep(3)
    return False


def load_errors():
    try:
        lines = open(os.path.join(TMP, "llama.log"), errors="replace").read().splitlines()
        return " | ".join(l for l in lines[-60:] if re.search(r"error|fail|unknown|invalid|out of memory|unsupported", l, re.I))[-400:]
    except Exception:
        return ""


def finish(code=0):
    for p in (tunnel.get("proc"), llama.get("proc")):
        try:
            p and p.terminate()
        except Exception:
            pass
    out = "/kaggle/working"
    os.makedirs(out, exist_ok=True)
    summary = {"model": FILE, "minutes": round((time.time() - T0) / 60, 1), "requests": state["requests"], "reason": state["reason"],
               "mtp": state["mtp"], "engine": state["engine"], "gpus": GPUS, "dry": DRY}
    with open(os.path.join(out, "session.json"), "w") as f:
        json.dump(summary, f)
    sha = hashlib.sha256(open(os.path.join(out, "session.json"), "rb").read()).hexdigest()
    with open(os.path.join(out, "manifest.json"), "w") as f:
        json.dump({"files": [{"name": "session.json", "sha256": sha}]}, f)
    ev("done", reason=state["reason"], minutes=summary["minutes"], requests=state["requests"])
    sys.exit(code)


llama = {"proc": None}
GPUS = gpus()
ev("gpus", gpus=GPUS, dry=DRY)
if not GPUS and not DRY:
    state["reason"] = "no GPU on this machine"
    ev("error", message="Kaggle gave no GPU (the account may need phone verification, or the GPU quota is used up).")
    finish(0)

# Start everything that can run at the same time: model download, engine, tunnel, proxy.
dl_thread = threading.Thread(target=download_model, kwargs={"limit_bytes": 1_500_000_000 if DRY else 0}, daemon=True)
dl_thread.start()
proxy = Server(("127.0.0.1", 8080), Proxy)
threading.Thread(target=proxy.serve_forever, daemon=True).start()
try:
    cf = get_cloudflared()
    start_tunnel(cf)
except Exception as e:
    state["reason"] = "tunnel failed"
    ev("error", message="Could not open the tunnel: " + str(e)[:200])
    finish(0)
try:
    binary, env = get_llama()
except Exception as e:
    state["reason"] = "engine failed"
    ev("error", message="llama.cpp could not start: " + str(e)[:300])
    finish(0)

dl_thread.join()
if DRY:
    ev("dry_ready", downloaded_gb=round(dl["got"] / 1e9, 2), seconds=round(time.time() - T0))
    server_ready.set()
elif not dl["done"]:
    state["reason"] = "download failed"
    finish(0)
else:
    ev("loading", mtp=USE_MTP)
    llama["proc"] = run_llama(binary, env, USE_MTP)
    ok = wait_health(llama["proc"])
    if not ok and USE_MTP and not STOP.is_set():
        ev("loading", mtp=False, why=load_errors()[-200:])
        try:
            llama["proc"].kill()
        except Exception:
            pass
        llama["proc"] = run_llama(binary, env, False)
        ok = wait_health(llama["proc"])
        state["mtp"] = False
    else:
        state["mtp"] = USE_MTP and ok
    if not ok:
        state["reason"] = state["reason"] or "model did not load"
        ev("error", message="The model did not load: " + load_errors())
        finish(0)
    server_ready.set()
    try:
        os.remove(os.path.join(TMP, "llama.log"))   # nothing is kept about what was asked
    except Exception:
        pass
state["last"] = time.time()
ev("ready", url=state["url"], mtp=state["mtp"], idle_min=IDLE_MIN)

# Keep alive until stopped, idle, out of time, or broken.
while not STOP.is_set():
    time.sleep(5)
    now = time.time()
    if state["busy"] == 0 and now - state["last"] > IDLE_MIN * 60:
        state["reason"] = f"idle {int(IDLE_MIN)} min"
        break
    if now - T0 > MAX_MIN * 60:
        state["reason"] = "session time limit"
        break
    if llama["proc"] is not None and llama["proc"].poll() is not None:
        state["reason"] = "model server stopped"
        ev("error", message="The model server stopped.")
        break
    if tunnel["proc"].poll() is not None:
        state["url"] = ""
        ev("tunnel_lost")
        start_tunnel(cf)
time.sleep(1)
finish(0)
