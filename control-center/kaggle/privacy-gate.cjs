'use strict';
// Privacy gate: the ONLY way anything is uploaded to Kaggle from Sherlock.
// Allowlist only: every file must be listed in share-manifest.json with shareable:true.
// Datasets are always private. Block by path, by file type, and by content scan.
const fs = require('fs');
const os = require('os');
const path = require('path');
const kcli = require('./kcli.cjs');

const MANIFEST = 'share-manifest.json';
const ALLOWED_EXT = new Set(['.json', '.csv', '.txt', '.md', '.py', '.jsonl']);
const MAX_SCAN_BYTES = 20 * 1024 * 1024;

// Path pieces that must never be uploaded (matched case-insensitively).
const BLOCKED_PATH = [
  /second-brain/i, /telegram\.json/i, /\.kaggle/i, /(^|[\\/])\.env/i, /(^|[\\/])sight([\\/]|$)/i,
  /spy/i, /chat-learning\.json/i, /\.ssh/i, /id_rsa/i, /credentials/i, /access_token/i,
];

const SECRET_PATTERNS = [
  ['OpenAI-style key (sk-)', /\bsk-[A-Za-z0-9_-]{16,}/],
  ['GitHub token (ghp_)', /\bghp_[A-Za-z0-9]{20,}/],
  ['Kaggle token (KGAT_)', /\bKGAT_[A-Za-z0-9_-]{8,}/],
  ['AWS access key', /\b(AKIA|ASIA)[0-9A-Z]{16}\b/],
  ['private key header', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ['long hex secret', /\b[a-fA-F0-9]{40,}\b/],
  ['long base64 secret', /[A-Za-z0-9+/]{48,}={0,2}/],
  ['the word password', /pass(word|wd)/i],
  ['the word secret/token', /\b(api[_-]?key|secret|bearer)\b/i],
];
const HEALTH_WORDS = /\b(diagnos\w*|symptom\w*|medication|prescription|blood pressure|cholesterol|insulin|patient|therapy|cancer|diabetes|surgery|SIGHT|mental health|depress\w*)\b/i;

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out); else out.push(p);
  }
  return out;
}

// check(folder) -> array of reasons. Empty array means the folder may be uploaded.
function check(folder, opts = {}) {
  const reasons = [];
  let abs;
  try { abs = fs.realpathSync(path.resolve(folder)); } catch (e) { return ['folder not found: ' + folder]; }
  if (!fs.statSync(abs).isDirectory()) return ['not a folder: ' + folder];
  if (!opts.skipFolderPath) {
    for (const re of BLOCKED_PATH) {
      if (re.test(abs)) reasons.push(`folder path is blocked (${re}): ${abs}`);
    }
  }
  const manifestPath = path.join(abs, MANIFEST);
  if (!fs.existsSync(manifestPath)) { reasons.push(`missing ${MANIFEST} (allowlist required)`); return reasons; }
  let manifest;
  try { manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')); }
  catch (e) { reasons.push(`${MANIFEST} is not valid JSON`); return reasons; }
  const allowed = new Set();
  for (const f of (manifest.files || [])) {
    if (f && f.shareable === true && typeof f.name === 'string') allowed.add(path.normalize(f.name));
  }
  if (allowed.size === 0) reasons.push('no file is marked shareable:true');

  const files = walk(abs).filter((p) => path.basename(p) !== MANIFEST);
  for (const p of files) {
    const rel = path.relative(abs, p);
    if (!allowed.has(path.normalize(rel))) { reasons.push(`not in allowlist: ${rel}`); continue; }
    for (const re of BLOCKED_PATH) {
      if (re.test(rel)) reasons.push(`blocked path (${re}): ${rel}`);
    }
    const st = fs.lstatSync(p);
    if (st.isSymbolicLink()) { reasons.push(`symlink refused: ${rel}`); continue; }
    if (!ALLOWED_EXT.has(path.extname(p).toLowerCase())) { reasons.push(`file type not allowed: ${rel}`); continue; }
    if (st.size > MAX_SCAN_BYTES) { reasons.push(`file too big to scan (>20MB): ${rel}`); continue; }
    const text = fs.readFileSync(p, 'utf8');
    for (const [label, re] of SECRET_PATTERNS) {
      if (re.test(text)) reasons.push(`secret pattern (${label}) in ${rel}`);
    }
    if (HEALTH_WORDS.test(text)) reasons.push(`health words in ${rel}`);
  }
  // Every allowlisted name must exist (typo guard)
  for (const name of allowed) {
    if (!fs.existsSync(path.join(abs, name))) reasons.push(`listed but missing: ${name}`);
  }
  return reasons;
}

// uploadDataset(folder, slug, {title}) -> {ok, action, ref}; throws if the gate refuses.
async function uploadDataset(folder, slug, opts = {}) {
  if (!/^[a-z0-9][a-z0-9-]{2,49}$/.test(slug)) throw new Error('bad dataset slug: ' + slug);
  const reasons = check(folder);
  if (reasons.length) {
    kcli.log(`privacy-gate REFUSED ${folder}: ${reasons.join(' | ')}`);
    const err = new Error('privacy gate refused: ' + reasons.join('; '));
    err.reasons = reasons;
    throw err;
  }
  const user = await kcli.username();
  const ref = `${user}/${slug}`;
  // Stage only the allowlisted files in a temp folder, so nothing else can ride along.
  const abs = fs.realpathSync(path.resolve(folder));
  const manifest = JSON.parse(fs.readFileSync(path.join(abs, MANIFEST), 'utf8'));
  const stage = fs.mkdtempSync(path.join(os.tmpdir(), 'sherlock-kds-'));
  try {
    for (const f of manifest.files.filter((x) => x.shareable === true)) {
      const dest = path.join(stage, f.name);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.copyFileSync(path.join(abs, f.name), dest);
    }
    // Re-check the staged copy too (belt and braces). The temp folder path is not judged.
    fs.copyFileSync(path.join(abs, MANIFEST), path.join(stage, MANIFEST));
    const again = check(stage, { skipFolderPath: true });
    if (again.length) throw new Error('privacy gate refused staged copy: ' + again.join('; '));
    fs.unlinkSync(path.join(stage, MANIFEST)); // do not publish the manifest
    fs.writeFileSync(path.join(stage, 'dataset-metadata.json'), JSON.stringify({
      title: opts.title || slug.replace(/-/g, ' '),
      id: ref,
      licenses: [{ name: 'other' }],
      isPrivate: true,
    }, null, 2));
    let r = await kcli.run(['datasets', 'create', '-p', stage, '-r', 'skip', '-t'], { timeoutMs: 300000 });
    let action = 'created';
    if (r.code !== 0 || /already in use|already exists|conflict/i.test(r.stdout + r.stderr)) {
      r = await kcli.run(['datasets', 'version', '-p', stage, '-m', 'sherlock update ' + new Date().toISOString(), '-r', 'skip', '-t'], { timeoutMs: 300000 });
      action = 'versioned';
    }
    if (r.code !== 0 || /error/i.test(r.stdout + r.stderr)) throw new Error('dataset upload failed: ' + (r.stderr || r.stdout).slice(0, 400));
    kcli.log(`privacy-gate uploaded ${ref} (${action})`);
    return { ok: true, action, ref };
  } finally {
    fs.rmSync(stage, { recursive: true, force: true });
  }
}

// checkText(text) -> reasons[]: the same secret and health scan, for short text sent to Kaggle
// inside a kernel (for example a video prompt). Empty list = allowed.
function checkText(text) {
  const t = String(text || '');
  const reasons = [];
  for (const [label, re] of SECRET_PATTERNS) if (re.test(t)) reasons.push(`secret pattern (${label})`);
  if (HEALTH_WORDS.test(t)) reasons.push('health words');
  return reasons;
}

module.exports = { check, checkText, uploadDataset, MANIFEST };
