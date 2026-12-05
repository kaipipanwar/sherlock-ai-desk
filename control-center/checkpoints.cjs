'use strict';
// Checkpoints (2026-12-04): Sherlock's own version of T3 Code's best idea (github.com/pingdotgg/t3code, MIT).
// Before an AI changes a folder, Sherlock takes a snapshot of it. Then it can:
//   - show the REAL changes (a git diff) to the grader and the second reviewer, not only the AI's report,
//   - put the folder back before a retry, so the next AI starts clean,
//   - undo a whole task later (and redo the undo).
// The snapshots live in a hidden "shadow" git store in Sherlock's data folder, one per work folder.
// The work folder itself is never turned into a repo, and a real repo in it is never touched
// (no commits, no branches, its own .git is ignored). Everything stays on this PC.
// Safety: every snapshot also keeps a list of the files that existed then. A restore only deletes a file
// that did NOT exist at the snapshot, so a file git could not read or was told to ignore is never removed.
// Reviewed by GPT-6.1-Sol (Codex) on 2026-12-04; its 9 findings are fixed here and in sherlock-master.cjs.
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { spawn } = require('child_process');

const GIT = fs.existsSync('C:\\Program Files\\Git\\cmd\\git.exe') ? 'C:\\Program Files\\Git\\cmd\\git.exe' : 'git';
const MAX_FILES = 15000;           // bigger folders are not snapshotted (too slow)
const BIG_FILE = 25 * 1024 * 1024; // files over 25 MB are left out (models, videos)
const KEEP_TASKS = 100;
// Folders left out of snapshots. The same list is used for git and for the file list, so they always agree.
const SKIP_DIRS = ['node_modules', '.venv', 'venv', '__pycache__', '.next', '.cache', '.gradle', '.vite', '.turbo'];
const SKIP_FILES = ['*.gguf', '*.safetensors', '*.onnx', '*.pt', '*.ckpt', '*.mp4', '*.mov', '*.mkv', '*.iso', 'Thumbs.db', 'desktop.ini'];
const skipFile = (name) => /\.(gguf|safetensors|onnx|pt|ckpt|mp4|mov|mkv|iso)$/i.test(name) || /^(thumbs\.db|desktop\.ini)$/i.test(name);

// The real path (junctions and links resolved), so two names for one folder are seen as one.
function realDir(p) { try { return fs.realpathSync.native(path.resolve(p)).replace(/[\\/]+$/, ''); } catch { return path.resolve(p).replace(/[\\/]+$/, ''); } }
// True when one folder is the same as, or inside, the other.
function overlaps(a, b) {
  const x = `${realDir(a).toLowerCase()}\\`; const y = `${realDir(b).toLowerCase()}\\`;
  return x.startsWith(y) || y.startsWith(x);
}

function createCheckpoints(userData) {
  const root = path.join(userData, 'checkpoints');
  const indexFile = path.join(root, 'tasks.json');
  fs.mkdirSync(root, { recursive: true });
  let tasks = {};
  try { tasks = JSON.parse(fs.readFileSync(indexFile, 'utf8')) || {}; } catch {}
  const save = () => { try { fs.writeFileSync(indexFile, JSON.stringify(tasks, null, 1)); } catch {} };
  const storeFor = (cwd) => path.join(root, `${crypto.createHash('sha1').update(cwd.toLowerCase()).digest('hex').slice(0, 16)}.git`);

  // One git job at a time per store. The queue tail never rejects, so a failed job cannot crash the app.
  const locks = new Map();
  function locked(store, fn) {
    const prev = locks.get(store) || Promise.resolve();
    const next = prev.then(fn);
    const tail = next.catch(() => {});
    locks.set(store, tail);
    tail.then(() => { if (locks.get(store) === tail) locks.delete(store); });
    return next;
  }

  function git(store, cwd, args, { input = null, timeout = 120000 } = {}) {
    return new Promise((resolve, reject) => {
      // Inherited GIT_* settings could point git at another repo: drop them all, then set our own.
      const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^GIT_/i.test(k)));
      Object.assign(env, { GIT_DIR: store, GIT_WORK_TREE: cwd, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0', GIT_CONFIG_NOSYSTEM: '1' });
      const child = spawn(GIT, ['-c', 'core.autocrlf=false', '-c', 'core.safecrlf=false', '-c', 'core.quotepath=false', '-c', 'core.longpaths=true',
        '-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=NUL', '-c', 'user.name=Sherlock', '-c', 'user.email=sherlock@local', '--literal-pathspecs', ...args], { cwd, env, windowsHide: true });
      let out = ''; let err = '';
      const timer = setTimeout(() => { try { child.kill(); } catch {} reject(new Error(`git ${args[0]} took too long`)); }, timeout);
      child.stdout.on('data', (d) => { out += d; if (out.length > 64e6) out = out.slice(-64e6); });
      child.stderr.on('data', (d) => { err += d; });
      child.on('error', (e) => { clearTimeout(timer); reject(e); });
      child.on('close', (code) => { clearTimeout(timer); code === 0 ? resolve(out) : reject(new Error(`git ${args[0]}: ${err.trim().split('\n').pop() || `exit ${code}`}`)); });
      if (input != null) child.stdin.end(input); else child.stdin.end();
    });
  }

  // Every file in the folder now (paths with "/"), the big ones, and whether it is too big to snapshot.
  function listFiles(cwd) {
    let count = 0; const files = []; const big = []; let tooMany = false;
    const walk = (d) => {
      let entries = []; try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
      for (const e of entries) {
        if (tooMany) return;
        const full = path.join(d, e.name);
        if (e.isDirectory()) { if (e.name !== '.git' && !SKIP_DIRS.includes(e.name)) walk(full); continue; }
        if (skipFile(e.name)) continue;
        if ((count += 1) > MAX_FILES) { tooMany = true; return; }
        const rel = path.relative(cwd, full).split(path.sep).join('/');
        files.push(rel);
        try { if (fs.statSync(full).size > BIG_FILE) big.push(rel); } catch {}
      }
    };
    walk(cwd);
    return { files, big, tooMany };
  }

  function refuse(cwd) {
    if (/^[A-Za-z]:$/.test(cwd) || path.parse(`${cwd}\\`).root.replace(/[\\/]+$/, '').toLowerCase() === cwd.toLowerCase()) return 'system or top folder';
    const bad = [os.homedir(), 'C:\\Windows', 'C:\\Program Files', 'C:\\Program Files (x86)'].map((x) => realDir(x).toLowerCase());
    return bad.includes(cwd.toLowerCase()) ? 'system or top folder' : '';
  }

  async function ensureStore(store, cwd, big) {
    if (!fs.existsSync(path.join(store, 'HEAD'))) await git(store, cwd, ['init', '-q']);
    const exclude = [...SKIP_DIRS.map((d) => `${d}/`), ...SKIP_FILES, ...big.map((f) => `/${f.replace(/([*?[\]!#\\])/g, '\\$1')}`)].join('\n');
    fs.mkdirSync(path.join(store, 'info'), { recursive: true });
    fs.mkdirSync(path.join(store, 'lists'), { recursive: true });
    fs.writeFileSync(path.join(store, 'info', 'exclude'), `${exclude}\n`);
  }

  // Record the folder as it is now, plus the list of files that exist; returns the commit id.
  async function snap(store, cwd, ref, label) {
    const { files } = listFiles(cwd);
    await git(store, cwd, ['add', '-A', '--ignore-errors', '.']).catch(() => {}); // an unreadable file is skipped; the file list still protects it
    const tree = (await git(store, cwd, ['write-tree'])).trim();
    const commit = (await git(store, cwd, ['commit-tree', tree, '-m', label])).trim();
    await git(store, cwd, ['update-ref', ref, commit]);
    fs.writeFileSync(path.join(store, 'lists', `${commit}.json`), JSON.stringify(files));
    return commit;
  }
  function existedAt(store, commit) {
    try { return new Set(JSON.parse(fs.readFileSync(path.join(store, 'lists', `${commit}.json`), 'utf8')).map((f) => f.toLowerCase())); } catch { return null; }
  }

  async function currentTree(store, cwd) {
    await git(store, cwd, ['add', '-A', '--ignore-errors', '.']).catch(() => {});
    return (await git(store, cwd, ['write-tree'])).trim();
  }

  // What changed between two snapshots (or a snapshot and now).
  async function diffList(store, cwd, from, to) {
    const ns = (await git(store, cwd, ['diff', '--no-renames', '--name-status', '-z', from, to])).split('\0').filter(Boolean);
    const files = [];
    for (let i = 0; i + 1 < ns.length; i += 2) files.push({ status: ns[i][0], file: ns[i + 1] });
    const num = (await git(store, cwd, ['diff', '--no-renames', '--numstat', '-z', from, to])).split('\0').filter(Boolean);
    const counts = {};
    for (const line of num) { const m = line.match(/^(\S+)\t(\S+)\t([\s\S]*)$/); if (m) counts[m[3]] = { add: m[1] === '-' ? null : Number(m[1]), del: m[2] === '-' ? null : Number(m[2]) }; }
    return files.map((f) => ({ ...f, ...(counts[f.file] || {}) }));
  }

  // Put the folder back as the snapshot was: changed and deleted files come back, files that did not exist
  // then are removed. A file that existed at the snapshot is never removed. Left-out files are not touched.
  async function restoreTo(store, cwd, commit, { keepNew = false } = {}) {
    const existed = existedAt(store, commit);
    const now = await currentTree(store, cwd);
    const files = await diffList(store, cwd, commit, now);
    const back = files.filter((f) => f.status !== 'A').map((f) => f.file);
    const added = files.filter((f) => f.status === 'A').map((f) => f.file);
    if (back.length) await git(store, cwd, ['checkout', commit, '--pathspec-from-file=-', '--pathspec-file-nul'], { input: `${back.join('\0')}\0` });
    const failed = []; const kept = [];
    for (const rel of added) {
      // No file list (should not happen) or the file existed then: keep it.
      if (keepNew || !existed || existed.has(rel.toLowerCase())) { kept.push(rel); continue; }
      const full = path.join(cwd, rel);
      try { fs.rmSync(full, { force: true }); } catch { failed.push(rel); continue; }
      let dir = path.dirname(full);
      while (dir.length > cwd.length && dir.toLowerCase().startsWith(cwd.toLowerCase())) { try { if (fs.readdirSync(dir).length) break; fs.rmdirSync(dir); } catch { break; } dir = path.dirname(dir); }
    }
    await git(store, cwd, ['read-tree', commit]).catch(() => {});
    return { restored: back.length, removed: added.length - failed.length - kept.length, failed, kept };
  }

  const refOf = (id, name) => `refs/sherlock/${id}/${name}`;
  const usable = (id) => { const t = tasks[id]; return t && t.start ? t : null; };

  // Secrets never go to a cloud reviewer, even inside a diff: every line is checked (added, removed and context).
  const SECRET_LINE = /\b(api[_-]?key|apikey|secret|token|passw(or)?d|pwd|bearer|authorization|private[_-]?key|client[_-]?secret|credential|cookie|session[_-]?id)\b|-----BEGIN [A-Z ]*PRIVATE KEY/i;
  function scrub(text) {
    let inKey = false;
    return String(text || '').split('\n').map((line) => {
      if (/^@@/.test(line)) return line.replace(/^(@@[^@]*@@).*/, '$1'); // the text after @@ is a nearby line: drop it
      if (/^(diff --git|index |--- |\+\+\+ )/.test(line)) return line;
      if (/-----BEGIN [A-Z ]*PRIVATE KEY/.test(line)) inKey = true;
      const hide = inKey || SECRET_LINE.test(line);
      if (/-----END [A-Z ]*PRIVATE KEY/.test(line)) inKey = false;
      if (hide) return `${line[0] || ' '}[line hidden: may hold a secret]`;
      return line.replace(/(?=[A-Za-z0-9_\-+/=]*\d)(?=[A-Za-z0-9_\-+/=]*[A-Za-z])[A-Za-z0-9_\-+/=]{24,}/g, '[long value hidden]');
    }).join('\n');
  }
  const SECRET_FILE = /(^|\/)(\.env[^/]*|\.npmrc|\.netrc|\.git-credentials|id_rsa[^/]*|id_ed25519[^/]*|telegram\.json|gateway\.json|[^/]*(secret|credential|token|password|cookie)[^/]*|[^/]*\.(pem|key|pfx|p12|kdbx))$/i;

  return {
    overlaps,
    // Snapshot the folder before a task. Returns { ok, reason }.
    begin(id, workDir) {
      const cwd = realDir(workDir);
      const store = storeFor(cwd);
      return locked(store, async () => {
        const no = refuse(cwd); if (no) return { ok: false, reason: no };
        const list = listFiles(cwd);
        if (list.tooMany) return { ok: false, reason: `more than ${MAX_FILES} files` };
        await ensureStore(store, cwd, list.big);
        const start = await snap(store, cwd, refOf(id, 'start'), `before task ${id}`);
        tasks[id] = { cwd, store, start, ts: Date.now() };
        // Keep only the newest tasks; their snapshots go with them.
        const ids = Object.keys(tasks).sort((a, b) => tasks[b].ts - tasks[a].ts);
        for (const old of ids.slice(KEEP_TASKS)) {
          const t = tasks[old]; delete tasks[old];
          for (const n of ['start', 'end', 'before-undo', 'before-redo', 'try0', 'try1', 'try2', 'try3']) git(t.store, t.cwd, ['update-ref', '-d', refOf(old, n)]).catch(() => {});
        }
        save();
        return { ok: true };
      }).catch((e) => ({ ok: false, reason: e.message }));
    },

    // The real changes since the task began: [{ status: A|M|D, file, add, del }] and a short, scrubbed patch.
    async changes(id, { patchChars = 0 } = {}) {
      const t = usable(id); if (!t) return null;
      return locked(t.store, async () => {
        const now = await currentTree(t.store, t.cwd);
        const files = await diffList(t.store, t.cwd, t.start, now);
        let patch = '';
        if (patchChars > 0 && files.length) {
          const safe = files.filter((f) => !SECRET_FILE.test(f.file) && f.add !== null).map((f) => f.file).slice(0, 30);
          if (safe.length) patch = scrub(await git(t.store, t.cwd, ['diff', '--no-renames', '-U1', t.start, now, '--', ...safe])).slice(0, patchChars);
        }
        return { files, patch };
      }).catch(() => null);
    },

    // Before a retry: keep the failed try's work as a snapshot, then put the folder back as it was.
    async resetForRetry(id, tryNo) {
      const t = usable(id); if (!t) return null;
      return locked(t.store, async () => {
        await snap(t.store, t.cwd, refOf(id, `try${tryNo}`), `try ${tryNo} of task ${id}`);
        return restoreTo(t.store, t.cwd, t.start);
      }).catch((e) => ({ error: e.message }));
    },

    async finish(id) {
      const t = usable(id); if (!t) return null;
      return locked(t.store, async () => { t.end = await snap(t.store, t.cwd, refOf(id, 'end'), `after task ${id}`); save(); return { ok: true }; }).catch(() => null);
    },

    // Undo the whole task. The folder as it is now is saved first, so redo can bring it back.
    async undo(id) {
      const t = usable(id); if (!t) throw new Error('No snapshot for this task, so it cannot be undone.');
      return locked(t.store, async () => {
        if (t.undone) throw new Error('This task is already undone.');
        const now = await currentTree(t.store, t.cwd);
        const laterEdits = t.end ? (await diffList(t.store, t.cwd, t.end, now)).length : 0;
        t.beforeUndo = await snap(t.store, t.cwd, refOf(id, 'before-undo'), `before undo of task ${id}`);
        const r = await restoreTo(t.store, t.cwd, t.start);
        t.undone = true; save();
        return { ...r, laterEdits, cwd: t.cwd };
      });
    },

    // Bring the work back. Anything changed since the undo is saved first (refs/sherlock/<id>/before-redo),
  // and files made after the undo are kept.
    async redo(id) {
      const t = usable(id); if (!t) throw new Error('Nothing to redo for this task.');
      return locked(t.store, async () => {
        if (!t.undone || !t.beforeUndo) throw new Error('Nothing to redo for this task.');
        const now = await currentTree(t.store, t.cwd);
        const undoneTree = (await git(t.store, t.cwd, ['rev-parse', `${t.start}^{tree}`])).trim();
        const laterEdits = now === undoneTree ? 0 : (await diffList(t.store, t.cwd, t.start, now)).length;
        await snap(t.store, t.cwd, refOf(id, 'before-redo'), `before redo of task ${id}`);
        // Files made after the undo stay where they are.
        const r = await restoreTo(t.store, t.cwd, t.beforeUndo, { keepNew: true });
        t.undone = false; save();
        return { ...r, laterEdits, cwd: t.cwd };
      });
    },

    info(id) { const t = tasks[id]; return t ? { cwd: t.cwd, undone: !!t.undone, ts: t.ts } : null; },
  };
}

module.exports = { createCheckpoints, overlaps, realDir };
