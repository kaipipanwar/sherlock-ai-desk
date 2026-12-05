// GPU owner: a tiny in-process lock so only ONE kind of job uses the graphics card at a time (Claude Code, 2026-12-02).
// The 8 GB card holds one big model. Deep Think (Qwen), local chats (MiMo / Heretic), the practice answers and
// "Free GPU" all ask here first, so they never fight each other.
//
//   const release = await gpu.acquire('deep-think');            // exclusive: waits in line until the card is free
//   const release = await gpu.acquire('practice', { wait: false }); // returns null at once when busy
//   const release = await gpu.acquire('local chat', { shared: 'ollama:mimo' }); // shared: same-key holders run together
//   gpu.owner();                                                  // name of the current owner, or null
//   release();                                                    // give the card back (safe to call twice)
//
// (Claude Code, 2026-12-02, review fix) Shared holders (same shared key) run together; exclusive owners
// (Deep Think, Qwen, Free GPU) exclude everybody. The queue re-checks the Qwen terminal lock before every grant.
const fs = require('node:fs');
const path = require('node:path');

const LOCK_DIR = path.join(process.env.LOCALAPPDATA || '', 'Sherlock');
// The Qwen terminal tab (tools/engine-chat.cjs) runs in another process. While Qwen/colibri runs it writes
// %LOCALAPPDATA%\Sherlock\gpu-owner.json { owner, pid, at }. If that file exists and its pid is alive, the card is taken.
const EXTERNAL_FILE = path.join(LOCK_DIR, 'gpu-owner.json');
// Main mirrors its own exclusive owner here so the Qwen tab can see it: { owner, pid, at }.
const MAIN_FILE = path.join(LOCK_DIR, 'gpu-owner-main.json');
const STALE_MS = 30 * 60 * 1000;        // an older lock must prove Qwen still answers
const HEALTH_CACHE_MS = 10 * 1000;
const RECHECK_MS = 2000;

const pidAlive = (pid) => {
  try { process.kill(pid, 0); return true; } catch (e) { return !!(e && e.code === 'EPERM'); }   // EPERM = alive but not ours
};
const dropFile = (file) => { try { fs.unlinkSync(file); } catch { /* already gone */ } };

// Does Qwen (colibri) answer on port 8000 within 1 second? Cached 10 s so it stays cheap.
let health = { ok: null, at: 0, pending: null };
function qwenAnswers() {
  const now = Date.now();
  if (health.pending) return health.pending;
  if (health.ok !== null && now - health.at < HEALTH_CACHE_MS) return Promise.resolve(health.ok);
  const probe = async (p) => { try { return (await fetch(`http://127.0.0.1:8000${p}`, { signal: AbortSignal.timeout(1000) })).ok; } catch { return false; } };
  health.pending = (async () => (await probe('/health')) || (await probe('/v1/models')))()
    .then((ok) => { health = { ok, at: Date.now(), pending: null }; return ok; });
  return health.pending;
}

// Reads the lock file. Returns { owner, old } or null. A dead pid means stale: the file is deleted.
function readExternal() {
  try {
    const j = JSON.parse(fs.readFileSync(EXTERNAL_FILE, 'utf8'));
    const pid = Number(j.pid);
    if (!Number.isInteger(pid) || pid <= 0 || !pidAlive(pid)) { dropFile(EXTERNAL_FILE); return null; }
    const at = Date.parse(j.at);
    const old = Number.isFinite(at) ? Date.now() - at > STALE_MS : false;
    return { owner: j.owner === 'qwen-terminal' ? 'Qwen 27B (terminal)' : String(j.owner || 'another program'), old };
  } catch { return null; }
}

/**
 * externalOwner(): sync. Name of the other program that holds the card, or null.
 * A lock is stale (and deleted) when its pid is dead, or when it is older than 30 min and Qwen does not answer.
 * The Qwen check is async underneath: this sync call uses the cached answer and refreshes it in the background;
 * acquire() awaits the fresh answer (see externalOwnerChecked).
 */
function externalOwner() {
  const e = readExternal();
  if (!e) return null;
  if (e.old) {
    if (health.ok === false && Date.now() - health.at < HEALTH_CACHE_MS) { dropFile(EXTERNAL_FILE); return null; }
    void qwenAnswers();   // refresh in the background; until we know, keep the lock (safe side)
  }
  return e.owner;
}
// Same as externalOwner() but waits for the (cached, 1 s) Qwen check when the lock is old.
async function externalOwnerChecked() {
  const e = readExternal();
  if (!e) return null;
  if (e.old && !(await qwenAnswers())) { dropFile(EXTERNAL_FILE); return null; }
  return e.owner;
}
// Delete the Qwen terminal's lock file (main calls this when a Qwen tab dies: node-pty hard-kills it, so its own cleanup never runs).
function clearExternal() { dropFile(EXTERNAL_FILE); health = { ok: null, at: 0, pending: null }; }

// ---- in-process state ----
let holders = [];            // [{ name, token, shared: string|null }]  all share one key, or exactly one exclusive holder
const queue = [];            // waiting jobs: { name, shared, resolve, timer }
let counter = 0;
let recheckTimer = null;

const canGrant = (shared) => holders.length === 0 || (!!shared && holders.every((h) => h.shared === shared));

function mirrorMain() {
  try {
    const ex = holders.find((h) => !h.shared);
    if (!ex) { dropFile(MAIN_FILE); return; }
    fs.mkdirSync(LOCK_DIR, { recursive: true });
    fs.writeFileSync(MAIN_FILE, JSON.stringify({ owner: ex.name, pid: process.pid, at: new Date().toISOString() }));
  } catch { /* not vital */ }
}

function grant(name, shared) {
  const token = ++counter;
  holders.push({ name, token, shared: shared || null });
  if (!shared) mirrorMain();
  return makeRelease(token);
}

function makeRelease(token) {
  return () => {
    const i = holders.findIndex((h) => h.token === token);
    if (i < 0) return;   // already released
    const wasExclusive = !holders[i].shared;
    holders.splice(i, 1);
    if (wasExclusive) mirrorMain();
    next();
  };
}

// Hand the card to waiting jobs. Never while the Qwen terminal holds it: then re-check every 2 s.
function next() {
  while (queue.length && canGrant(queue[0].shared)) {
    if (externalOwner()) {
      if (!recheckTimer) { recheckTimer = setTimeout(() => { recheckTimer = null; next(); }, RECHECK_MS); recheckTimer.unref?.(); }
      return;
    }
    const job = queue.shift();
    clearTimeout(job.timer);
    job.resolve(grant(job.name, job.shared));
  }
}

/**
 * acquire(name, { wait, shared })
 *  wait: true (default) = wait in line; false = return null at once if busy;
 *        a number = wait at most that many milliseconds, then return null.
 *  shared: a key such as 'ollama:mimo'. Holders with the same key run together; anything else waits.
 * Returns a release function, or null when the card is busy and we did not wait (or waited too long).
 * When the Qwen terminal holds the card (another process) a new request returns null at once.
 */
async function acquire(name, opts = {}) {
  const label = String(name || 'job');
  const wait = opts.wait === undefined ? true : opts.wait;
  const shared = opts.shared ? String(opts.shared) : null;
  if (await externalOwnerChecked()) return null;
  if (!queue.length && canGrant(shared)) return grant(label, shared);
  if (wait === false) return null;
  return new Promise((resolve) => {
    const job = { name: label, shared, resolve, timer: null };
    if (typeof wait === 'number' && wait > 0) {
      job.timer = setTimeout(() => {
        const i = queue.indexOf(job);
        if (i >= 0) queue.splice(i, 1);
        resolve(null);
      }, wait);
    }
    queue.push(job);
  });
}

/** release(name): give the card back by name (used when the release function was lost). */
function release(name) {
  const h = holders.find((x) => x.name === String(name));
  if (!h) return false;
  makeRelease(h.token)();
  return true;
}

const owner = () => (holders.length ? holders[0].name : externalOwner());
const hasOwner = () => holders.length > 0;          // true when something in THIS process holds the card
const waiting = () => queue.map((j) => j.name);

module.exports = { acquire, release, owner, hasOwner, externalOwner, externalOwnerChecked, clearExternal, waiting, EXTERNAL_FILE, MAIN_FILE };
