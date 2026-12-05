// Sherlock AI Desk (Claude Code, 2026-12-05): look for leaked keys before anything is published.
//   node tools/public-copy/find-secrets.cjs <folder> [<folder> ...]     exit 1 if anything is found
// Finds the shapes of real keys (not the word "key") and files that usually hold secrets. Prints only the
// first 6 characters of a hit, so the key itself never lands in a log or a chat.
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const PATTERNS = [
  ['Anthropic key', /sk-ant-[A-Za-z0-9_-]{20,}/],
  ['OpenRouter key', /sk-or-v1-[a-f0-9]{40,}/],
  ['OpenAI key', /sk-(?!ant-|or-)(?:proj-|svcacct-)?[A-Za-z0-9_-]{32,}/],
  ['Google API key', /AIza[0-9A-Za-z_-]{35}/],
  ['GitHub token', /(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{50,})/],
  ['Groq key', /gsk_[A-Za-z0-9]{40,}/],
  ['Hugging Face token', /hf_[A-Za-z0-9]{30,}/],
  ['NVIDIA key', /nvapi-[A-Za-z0-9_-]{40,}/],
  ['Slack token', /xox[abpr]-[A-Za-z0-9-]{20,}/],
  ['AWS key', /AKIA[0-9A-Z]{16}/],
  ['Telegram bot token', /\b\d{8,10}:AA[A-Za-z0-9_-]{33}\b/],
  ['Kaggle key', /"key"\s*:\s*"[a-f0-9]{32}"/],
  ['private key', /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/],
];
const BAD_NAMES = /^(?:\.env(?:\..*)?|telegram\.json|kaggle\.json|credentials\.json|secrets?\.json|id_rsa|id_ed25519|.*\.(?:pem|p12|pfx|jks|keystore))$/i;
const SKIP_DIRS = new Set(['node_modules', '.git', '.venv', '__pycache__']);
const BINARY = /\.(?:png|jpe?g|gif|ico|webp|woff2?|ttf|onnx|bin|apk|exe|dll|node|pak|asar|zip|gz|mp3|wav|webm|mp4|pdf)$/i;
const MAX_BYTES = 5 * 1024 * 1024;

function scanText(text) {
  const hits = [];
  text.split('\n').forEach((line, i) => {
    for (const [what, re] of PATTERNS) {
      const m = line.match(re);
      if (m) hits.push({ line: i + 1, what, start: m[0].slice(0, 6) });
    }
  });
  return hits;
}

function* walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) yield* walk(p); } else yield p;
  }
}

function scanFolder(root) {
  const found = [];
  for (const file of walk(root)) {
    const rel = path.relative(root, file);
    if (BAD_NAMES.test(path.basename(file))) found.push({ file: rel, line: 0, what: 'secret-looking file', start: '' });
    if (BINARY.test(file) || fs.statSync(file).size > MAX_BYTES) continue;
    if (/find-secrets(\.test)?\.cjs$/.test(file)) continue;   // the patterns themselves
    for (const h of scanText(fs.readFileSync(file, 'utf8'))) found.push({ file: rel, ...h });
  }
  return found;
}

if (require.main === module) {
  const roots = process.argv.slice(2);
  if (!roots.length) { console.error('Usage: node find-secrets.cjs <folder> [...]'); process.exit(2); }
  let total = 0;
  for (const root of roots) {
    const hits = scanFolder(path.resolve(root));
    total += hits.length;
    for (const h of hits) console.log(`${root}: ${h.file}${h.line ? ':' + h.line : ''}  ${h.what}${h.start ? ` (starts ${h.start}...)` : ''}`);
  }
  console.log(total ? `\n${total} possible secret(s). Remove them before publishing.` : 'No secrets found.');
  process.exit(total ? 1 : 0);
}

module.exports = { scanText, scanFolder, BAD_NAMES };
