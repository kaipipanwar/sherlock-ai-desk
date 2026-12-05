'use strict';
// Sherlock Kaggle runner: queue + GPU-hour ledger + scheduler + importer.
// No Electron dependency; works with plain `node` (see cli.cjs).
// Rule: private kernels only, never execute downloaded files, one GPU job at a time.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const kcli = require('./kcli.cjs');

const BASE = __dirname;
const QUEUE_FILE = path.join(BASE, 'queue.json');
const LEDGER_FILE = path.join(BASE, 'ledger.json');
const LOCK_FILE = path.join(BASE, 'tick.lock');
const RUNS = path.join(BASE, 'runs');
const TEMPLATES = path.join(BASE, 'templates');

const log = kcli.log;
const GRACE_MIN = 30;           // keep polling this long after maxMinutes
const ROOM_FACTOR = 1.25;       // need estHours * 1.25 free in the weekly ledger
const DEFAULT_LEDGER = { config: { weeklyCapHours: 26, resetDayUtc: 6 /* 0=Sun..6=Sat */, resetHourUtc: 0 }, entries: [] };

// ---------- small file helpers ----------
function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { return fallback; }
}
function writeJsonAtomic(file, data) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, file);
}
const loadQueue = () => readJson(QUEUE_FILE, { jobs: [] });
const saveQueue = (q) => writeJsonAtomic(QUEUE_FILE, q);
function loadLedger() {
  const l = readJson(LEDGER_FILE, null) || JSON.parse(JSON.stringify(DEFAULT_LEDGER));
  l.config = { ...DEFAULT_LEDGER.config, ...(l.config || {}) };
  l.entries = l.entries || [];
  return l;
}
const saveLedger = (l) => writeJsonAtomic(LEDGER_FILE, l);

// ---------- ledger ----------
// Start of the current ledger week: the latest (resetDay, resetHour) UTC moment <= now.
function weekStart(now, cfg) {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), cfg.resetHourUtc, 0, 0));
  let back = (d.getUTCDay() - cfg.resetDayUtc + 7) % 7;
  d.setUTCDate(d.getUTCDate() - back);
  if (d > now) d.setUTCDate(d.getUTCDate() - 7);
  return d;
}
function gpuHoursThisWeek(ledger, queue, now = new Date()) {
  const ws = weekStart(now, ledger.config);
  let used = 0;
  for (const e of ledger.entries) {
    if (e.accelerator === 'gpu' && new Date(e.finishedAt) >= ws) used += e.hours;
  }
  // a GPU job still running counts its elapsed time so far
  for (const j of queue.jobs) {
    if (j.accelerator === 'gpu' && j.status === 'running' && (j.runningAt || j.pushedAt)) {
      used += Math.max(0, (now - new Date(j.runningAt || j.pushedAt)) / 3600000);
    }
  }
  return { weekStart: ws.toISOString(), used: round2(used), cap: ledger.config.weeklyCapHours };
}
const round2 = (x) => Math.round(x * 100) / 100;

function recordRun(job) {
  const ledger = loadLedger();
  // (2026-11-30) Only time the job really ran counts; Kaggle does not charge for time waiting in its queue.
  const hours = round2(Math.max(0, new Date(job.finishedAt) - new Date(job.runningAt || job.pushedAt)) / 3600000);
  if (ledger.entries.some((e) => e.jobId === job.id)) return;
  ledger.entries.push({ jobId: job.id, type: job.type, accelerator: job.accelerator,
    pushedAt: job.pushedAt, finishedAt: job.finishedAt, hours,
    countsAgainstGpu: job.accelerator === 'gpu' });
  saveLedger(ledger);
  log(`ledger: ${job.id} ${job.accelerator} ${hours}h`);
}

// ---------- queue ----------
function loadTemplate(type) {
  const dir = path.join(TEMPLATES, type);
  const meta = readJson(path.join(dir, 'template.json'), null);
  if (!meta) throw new Error('unknown job type (no template.json): ' + type);
  return { dir, meta };
}
function newId() {
  const t = new Date().toISOString().replace(/[-:T]/g, '').slice(2, 12); // yymmddhhmm
  return t + crypto.randomBytes(2).toString('hex');
}
async function addJob(type, overrides = {}) {
  const { meta } = loadTemplate(type);
  // Any text that will travel to Kaggle inside the kernel goes through the privacy gate first.
  if (overrides.params) {
    const reasons = require('./privacy-gate.cjs').checkText(JSON.stringify(overrides.params));
    if (reasons.length) throw new Error('privacy gate refused the job text: ' + reasons.join(', '));
  }
  const user = await kcli.username();
  const sub = (s) => String(s).replace('{user}', user);
  const q = loadQueue();
  const job = {
    id: newId(), type,
    priority: meta.priority ?? 5, estHours: meta.estHours ?? 0.1, maxMinutes: meta.maxMinutes ?? 30,
    accelerator: meta.accelerator || 'none',
    datasetSources: (meta.datasetSources || []).map(sub),
    status: 'queued', createdAt: new Date().toISOString(),
    kernelSlug: null, attempts: 0, error: null,
    ...overrides,
  };
  q.jobs.push(job);
  saveQueue(q);
  log(`queued ${job.id} (${type})`);
  return job;
}

// ---------- push ----------
function copyDir(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    if (e.name === 'template.json') continue;
    const s = path.join(src, e.name), d = path.join(dst, e.name);
    if (e.isDirectory()) copyDir(s, d); else fs.copyFileSync(s, d);
  }
}
async function pushJob(job) {
  const { dir, meta } = loadTemplate(job.type);
  const user = await kcli.username();
  const slugName = `sherlock-${job.type}-${job.id}`.toLowerCase();
  const slug = `${user}/${slugName}`;
  const pushDir = path.join(RUNS, job.id, 'push');
  fs.rmSync(pushDir, { recursive: true, force: true });
  copyDir(dir, pushDir);
  // A script kernel uploads only its code file, so job settings (e.g. video prompts) are written
  // into the code as base64 JSON. The text was already checked by the privacy gate in addJob.
  if (meta.paramsPlaceholder) {
    const codePath = path.join(pushDir, meta.codeFile);
    const code = fs.readFileSync(codePath, 'utf8');
    if (!code.includes(meta.paramsPlaceholder)) throw new Error('template has no params placeholder');
    const b64 = Buffer.from(JSON.stringify(job.params || {}), 'utf8').toString('base64');
    fs.writeFileSync(codePath, code.replace(meta.paramsPlaceholder, b64));
  }
  const metadata = {
    id: slug,
    title: slugName.replace(/-/g, ' '),   // slug = title lowercased with dashes, so they match
    code_file: meta.codeFile,
    language: 'python',
    kernel_type: meta.kernelType || 'script',
    is_private: true,
    enable_gpu: job.accelerator === 'gpu',
    enable_internet: meta.needsInternet === true,   // explicit: the CLI default would be true
    dataset_sources: job.datasetSources || [],
    competition_sources: [], kernel_sources: [], model_sources: [],
  };
  if (job.accelerator === 'gpu') metadata.machine_shape = meta.machineShape || 'NvidiaTeslaT4';
  if (metadata.is_private !== true) throw new Error('assert: kernel must be private');
  fs.writeFileSync(path.join(pushDir, 'kernel-metadata.json'), JSON.stringify(metadata, null, 2));
  // Re-read what is on disk and assert again, so a bug cannot slip a public kernel through.
  const onDisk = readJson(path.join(pushDir, 'kernel-metadata.json'), {});
  if (onDisk.is_private !== true) throw new Error('assert: kernel-metadata.json is not private');
  const args = ['kernels', 'push', '-p', pushDir, '-t', String((job.maxMinutes + 5) * 60)];
  if (job.accelerator === 'gpu') args.push('--accelerator', meta.machineShape || 'NvidiaTeslaT4');
  const r = await kcli.run(args, { timeoutMs: 180000 });
  const out = r.stdout + r.stderr;
  if (r.code !== 0 || /not valid dataset sources/i.test(out) || (/error/i.test(out) && !/successfully pushed/i.test(out))) {
    throw new Error('push failed: ' + out.replace(/\s+/g, ' ').slice(0, 300));
  }
  return slug;
}

// ---------- status ----------
// kaggle prints: <slug> has status "KernelWorkerStatus.COMPLETE"
function parseStatus(text) {
  const m = /status\s+"?(?:KernelWorkerStatus\.)?([A-Za-z_]+)"?/i.exec(text);
  return m ? m[1].toLowerCase() : null;
}
async function pollStatus(job) {
  const r = await kcli.run(['kernels', 'status', job.kernelSlug], { timeoutMs: 60000 });
  if (r.code !== 0) return { state: 'unknown', text: (r.stderr || r.stdout).slice(0, 200) };
  const s = parseStatus(r.stdout);
  if (s === 'complete') return { state: 'complete' };
  if (s === 'error' || s === 'cancel_acknowledged' || s === 'cancelled' || s === 'canceled') return { state: 'failed', text: s };
  if (s === 'running') return { state: 'running' };
  if (s === 'queued') return { state: 'queued' };
  return { state: 'unknown', text: r.stdout.slice(0, 200) };
}

// ---------- importer ----------
const sha256File = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
async function importJob(job) {
  const out = path.join(RUNS, job.id, 'output');
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });
  const r = await kcli.run(['kernels', 'output', job.kernelSlug, '-p', out, '-o', '-q'], { timeoutMs: 300000 });
  if (r.code !== 0) throw new Error('output download failed: ' + (r.stderr || r.stdout).slice(0, 200));
  const mf = path.join(out, 'manifest.json');
  if (!fs.existsSync(mf)) throw new Error('manifest.json missing in notebook output');
  const manifest = readJson(mf, null);
  if (!manifest || !Array.isArray(manifest.files) || manifest.files.length === 0) throw new Error('manifest.json invalid');
  for (const f of manifest.files) {
    const n = String(f.name || '');
    const full = path.resolve(out, n);
    if (!n || path.isAbsolute(n) || !full.startsWith(path.resolve(out) + path.sep)) throw new Error('manifest has unsafe path: ' + n);
    if (!fs.existsSync(full)) throw new Error('listed file missing: ' + n);
    if (sha256File(full) !== f.sha256) throw new Error('hash mismatch: ' + n);
  }
  // Files are only verified and kept on disk. Nothing is ever executed.
  return manifest;
}

// ---------- scheduler ----------
function fail(job, msg) {
  job.error = msg;
  if (job.attempts < 2 && !job.noRetry) {           // one retry max (never for noRetry jobs like Kaggle Spy)
    log(`job ${job.id} failed (${msg}); retry queued`);
    job.status = 'queued'; job.kernelSlug = job.kernelSlug; job.pushedAt = null;
  } else {
    job.status = 'failed';
    log(`job ${job.id} failed for good: ${msg}`);
  }
}

let ticking = false;
function takeLock() {
  try {
    const st = fs.existsSync(LOCK_FILE) && fs.statSync(LOCK_FILE);
    if (st && Date.now() - st.mtimeMs > 20 * 60000) fs.unlinkSync(LOCK_FILE);   // stale
    fs.writeFileSync(LOCK_FILE, String(process.pid), { flag: 'wx' });
    return true;
  } catch (_) { return false; }
}
const dropLock = () => { try { fs.unlinkSync(LOCK_FILE); } catch (_) { /* ignore */ } };

async function tick() {
  if (ticking || !takeLock()) return { skipped: true };
  ticking = true;
  const actions = [];
  try {
    // 1. reconcile active jobs
    let q = loadQueue();
    for (const job of q.jobs.filter((j) => j.status === 'pushed' || j.status === 'running')) {
      const ageMin = (Date.now() - new Date(job.pushedAt).getTime()) / 60000;
      const st = await pollStatus(job);
      if (st.state === 'complete') {
        job.finishedAt = new Date().toISOString();
        recordRun(job);
        try {
          await importJob(job);
          job.status = 'imported'; job.error = null;
          actions.push(`imported ${job.id}`);
        } catch (e) { job.status = 'failed'; job.error = e.message; actions.push(`import failed ${job.id}: ${e.message}`); log(`import failed ${job.id}: ${e.message}`); }
      } else if (st.state === 'failed') {
        job.finishedAt = new Date().toISOString();
        recordRun(job);
        fail(job, 'kernel ended: ' + st.text);
        actions.push(`failed ${job.id}`);
      } else if (ageMin > job.maxMinutes + GRACE_MIN) {
        job.finishedAt = new Date().toISOString();
        recordRun(job);
        job.status = 'failed'; job.error = `timeout after ${Math.round(ageMin)} min`;
        actions.push(`timeout ${job.id}`); log(`job ${job.id} timeout`);
      } else if (st.state === 'running' && job.status !== 'running') {
        job.status = 'running'; job.runningAt = new Date().toISOString();
      }
      saveQueue(q);
    }
    // 2. push next queued job
    q = loadQueue();
    const active = q.jobs.filter((j) => j.status === 'pushed' || j.status === 'running');
    const activeGpu = active.some((j) => j.accelerator === 'gpu');
    const activeCpu = active.some((j) => j.accelerator !== 'gpu');
    const ledger = loadLedger();
    const week = gpuHoursThisWeek(ledger, q);
    const queued = q.jobs.filter((j) => j.status === 'queued')
      .sort((a, b) => (a.priority - b.priority) || (new Date(a.createdAt) - new Date(b.createdAt)));
    for (const job of queued) {
      if (job.accelerator === 'gpu') {
        if (activeGpu) continue;
        if (week.used + job.estHours * ROOM_FACTOR > week.cap) { actions.push(`no GPU room for ${job.id}`); continue; }
      } else if (activeCpu) continue;
      try {
        job.attempts += 1;
        job.kernelSlug = await pushJob(job);
        job.status = 'pushed'; job.pushedAt = new Date().toISOString(); job.error = null;
        actions.push(`pushed ${job.id} -> ${job.kernelSlug}`);
        log(`pushed ${job.id} ${job.kernelSlug}`);
        saveQueue(q);
        break;                       // one new push per tick
      } catch (e) {
        job.error = e.message; fail(job, e.message);
        actions.push(`push failed ${job.id}: ${e.message}`);
        saveQueue(q);
        break;
      }
    }
    return { actions };
  } catch (e) {
    log('tick error: ' + e.message);
    return { error: e.message, actions };
  } finally {
    ticking = false;
    dropLock();
  }
}


// (2026-11-29, Kaggle Spy) Close a job now (Stop pressed): it stops counting GPU time and is never retried.
function finishJob(id, status, error = null) {
  const q = loadQueue();
  const job = q.jobs.find((j) => j.id === id);
  if (!job) return null;
  if (job.status === 'queued' || job.status === 'pushed' || job.status === 'running') {
    if (job.pushedAt) { job.finishedAt = new Date().toISOString(); if (job.status !== 'running') job.runningAt = job.finishedAt; recordRun(job); }
    job.status = status; job.error = error; job.attempts = 9;
    saveQueue(q);
    log(`job ${id} closed: ${status}${error ? ' (' + error + ')' : ''}`);
  }
  return job;
}

// ---------- start / stop ----------
let timer = null;
function start(intervalMs = 10 * 60 * 1000) {
  if (timer) return;
  log('runner started');
  timer = setInterval(() => { tick().catch((e) => log('tick crash: ' + e.message)); }, intervalMs);
  if (timer.unref) timer.unref();      // never keep the app alive just for this
}
function stop() { if (timer) { clearInterval(timer); timer = null; log('runner stopped'); } }

function status() {
  const q = loadQueue();
  return q.jobs.map((j) => ({ id: j.id, type: j.type, status: j.status, accel: j.accelerator, attempts: j.attempts, slug: j.kernelSlug, error: j.error }));
}
function ledgerSummary() {
  const l = loadLedger();
  return { ...gpuHoursThisWeek(l, loadQueue()), config: l.config, recent: l.entries.slice(-5) };
}

module.exports = { start, stop, tick, addJob, status, ledgerSummary, weekStart, parseStatus, finishJob, loadQueue };
