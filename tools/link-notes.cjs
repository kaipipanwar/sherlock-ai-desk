#!/usr/bin/env node
// Sherlock note linker (2026-11-18).
// Finds the notes in the second brain that belong together and links them BOTH ways,
// so the Obsidian graph really connects. Runs on this PC only: no internet, no AI, no tokens.
//
// How it decides "related":
//   1. A note names another note's title in its text (for example "MiMo" or "Sherlock HQ").
//   2. Two notes share rare words (TF-IDF similarity on title + text).
// What it writes:
//   - A "## Related" section at the end of the note, with "- [[Other note]]" lines.
//   - The same link back in the other note's "## Related" section (the backlink).
//   It only ADDS lines under "## Related". It never changes anything else in a note.
//   A note with "nolink: true" in its front matter is left alone.
//
// Use:
//   node tools/link-notes.cjs "D:/the user/Sherlock/second-brain/Memory/2026-11-18 My note.md"   one or more notes
//   node tools/link-notes.cjs --since 30      notes changed in the last 30 minutes
//   node tools/link-notes.cjs --all           the whole vault
//   add --dry to only print what it would do
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const DEFAULT_VAULT = path.join(__dirname, '..', 'second-brain');
const MAX_NEW_PER_NOTE = 6;      // new links added to one note per run
const MAX_RELATED = 12;          // a note's Related list stops growing here (hub notes would explode)
const MIN_SCORE = 0.16;          // word similarity needed to count as related
const STOP = new Set(`the and for are but not you all any can had her was one our out has have this that with from they them then than there their what when where which who will would about after again also because been before being both each could does doing done down during every first just like made make many more most much must need only other over same should some such into very your yours here how its let lets new now off old once own per see set too use used uses using via way well were while why yes get got going gone give gives take takes thing things today note notes file files claude code wrote written write writes link links part read reads back next step steps line lines show shows shown page pages button buttons start started still dont didn isn 2026 2025 asked works work working keep keeps kept time times right left even ever less onto upon want wants wanted might says said tell told know knows known look looks looked open opens opened close closes closed others another`.split(/\s+/));
// The user's own name is in almost every note, so it says nothing about how notes relate (Sherlock AI Desk).
try { for (const w of require(path.join(require('./app-dir.cjs')(), 'user-profile.cjs')).get().name.toLowerCase().split(/\s+/)) if (w) STOP.add(w); } catch {} // fixed 2026-12-02: was /s+/ (split on the letter s)

function walk(dir, out = [], depth = 0) {
  if (depth > 6) return out;
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    if (e.name.startsWith('.') || e.name === 'node_modules') continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(full, out, depth + 1);
    else if (e.name.toLowerCase().endsWith('.md')) out.push(full);
  }
  return out;
}

const norm = (s) => String(s || '').toLowerCase().replace(/\.md$/, '').trim();
// Words worth comparing: 4+ letters, or a short ALL-CAPS name like GPT, WSL, RAM.
function words(text) {
  const out = [];
  for (const m of String(text).matchAll(/[A-Za-z][A-Za-z0-9'+-]{1,30}/g)) {
    const raw = m[0].replace(/'s$/, '');
    const w = raw.toLowerCase();
    if (STOP.has(w)) continue;
    if (w.length >= 4 || (w.length === 3 && raw === raw.toUpperCase())) out.push(w);
  }
  return out;
}
const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function load(vault) {
  const files = walk(vault);
  const notes = files.map((file) => {
    let raw = '';
    try { raw = fs.readFileSync(file, 'utf8'); } catch {}
    const name = path.basename(file, '.md');
    const rel = path.relative(vault, file).split(path.sep).join('/').replace(/\.md$/, '');
    const front = raw.match(/^---\r?\n([\s\S]*?)\r?\n---/);
    const nolink = !!front && /^\s*nolink:\s*true\s*$/mi.test(front[1]);
    // Body without the front matter and without the Related section (it must not feed itself).
    const body = raw.replace(/^---\r?\n[\s\S]*?\r?\n---/, '').replace(/\n## Related[\s\S]*?(?=\n#{1,2} |\s*$)/, '\n');
    const links = new Set([...raw.matchAll(/\[\[([^\]|#]+)(?:[#|][^\]]*)?\]\]/g)].map((m) => norm(m[1].split('/').pop())));
    // Strip [[...]] so a link alone does not count as a shared word (it is already a link).
    const plain = body.replace(/\[\[[^\]]*\]\]/g, ' ').replace(/`[^`]*`/g, ' ').replace(/https?:\/\/\S+/g, ' ');
    const titleWords = words(name.replace(/^\d{4}-\d{2}-\d{2}\s*/, ''));
    const tf = new Map();
    for (const w of words(plain)) tf.set(w, (tf.get(w) || 0) + 1);
    for (const w of titleWords) tf.set(w, (tf.get(w) || 0) + 3); // the title says most about a note
    return { file, name, rel, raw, nolink, links, plain, tf, mtime: (() => { try { return fs.statSync(file).mtimeMs; } catch { return 0; } })() };
  });
  // Notes that share one name need the folder in the link.
  const count = new Map();
  notes.forEach((n) => count.set(norm(n.name), (count.get(norm(n.name)) || 0) + 1));
  notes.forEach((n) => { n.target = count.get(norm(n.name)) > 1 ? `${n.rel}|${n.name}` : n.name; });
  // TF-IDF vectors.
  const df = new Map();
  notes.forEach((n) => n.tf.forEach((_, w) => df.set(w, (df.get(w) || 0) + 1)));
  const N = notes.length || 1;
  notes.forEach((n) => {
    const vec = new Map(); let len = 0;
    n.tf.forEach((c, w) => {
      const d = df.get(w) || 1;
      if (d > N * 0.35) return; // too common to tell notes apart
      const v = (1 + Math.log(c)) * Math.log(1 + N / d);
      vec.set(w, v); len += v * v;
    });
    n.vec = vec; n.len = Math.sqrt(len) || 1;
  });
  prepareMentions(notes);
  return notes;
}

function cosine(a, b) {
  let dot = 0;
  const [s, l] = a.vec.size < b.vec.size ? [a.vec, b.vec] : [b.vec, a.vec];
  s.forEach((v, w) => { const o = l.get(w); if (o) dot += v * o; });
  return dot / (a.len * b.len);
}

// Does note A name note B in its text? Titles of 4+ characters, whole words only. A longer title that
// contains it does not count ("Claude Code" is not a mention of "Claude").
function mentions(a, b) {
  if (!b.mentionRe) return false;
  let text = a.plain;
  for (const longer of b.longer) text = text.replace(longer, ' ');
  return b.mentionRe.test(text);
}
function prepareMentions(notes) {
  const titles = notes.map((n) => n.name.replace(/^\d{4}-\d{2}-\d{2}\s*/, '').trim());
  notes.forEach((b, i) => {
    const t = titles[i];
    b.mentionRe = null; b.longer = [];
    // Folder index notes ("Models/Models", "AIs/AIs") are ordinary words in every note.
    const folderIndex = norm(path.basename(path.dirname(b.file))) === norm(b.name);
    if (t.length < 4 || folderIndex || /^(readme|inbox|memory|projects?|related)$/i.test(t)) return;
    b.mentionRe = new RegExp(`(^|[^A-Za-z0-9])${escRe(t)}([^A-Za-z0-9]|$)`, 'i');
    b.longer = [...new Set(titles.filter((o) => o.length > t.length && o.toLowerCase().includes(t.toLowerCase())))].map((o) => new RegExp(escRe(o), 'gi'));
  });
  // A title that most notes name (like "Sherlock") says nothing about which notes belong together.
  notes.forEach((b) => { if (b.mentionRe && notes.filter((a) => a !== b && mentions(a, b)).length > notes.length * 0.2) b.mentionRe = null; });
}

function relatedFor(a, notes) {
  const out = [];
  for (const b of notes) {
    if (b === a || a.links.has(norm(b.name))) continue;
    let score = cosine(a, b);
    if (mentions(a, b)) score += 0.5;
    if (score >= MIN_SCORE) out.push({ b, score });
  }
  return out.sort((x, y) => y.score - x.score).slice(0, MAX_NEW_PER_NOTE);
}

// Add "- [[target]]" lines under "## Related" (made at the end if missing). Only adds; never removes.
function addRelated(raw, targets) {
  const nl = raw.includes('\r\n') ? '\r\n' : '\n';
  const lines = raw.split(/\r?\n/);
  let h = lines.findIndex((l) => /^##\s+Related\s*$/i.test(l));
  const existing = h < 0 ? 0 : (() => { let c = 0; for (let i = h + 1; i < lines.length && !/^#{1,6}\s/.test(lines[i]); i += 1) if (/^\s*-\s*\[\[/.test(lines[i])) c += 1; return c; })();
  const room = Math.max(0, MAX_RELATED - existing);
  const add = targets.slice(0, room).map((t) => `- [[${t}]]`);
  if (!add.length) return raw;
  if (h < 0) {
    while (lines.length && lines[lines.length - 1].trim() === '') lines.pop();
    lines.push('', '## Related', '', ...add, '');
    return lines.join(nl);
  }
  let end = h + 1;
  while (end < lines.length && !/^#{1,6}\s/.test(lines[end])) end += 1;
  let at = end;
  while (at > h + 1 && lines[at - 1].trim() === '') at -= 1;
  if (at === h + 1) { lines.splice(at, 0, '', ...add); } else lines.splice(at, 0, ...add);
  return lines.join(nl);
}

function linkNotes({ vault = DEFAULT_VAULT, files = null, sinceMs = 0, all = false, dry = false, log = () => {} } = {}) {
  const notes = load(vault);
  const byFile = new Map(notes.map((n) => [path.resolve(n.file).toLowerCase(), n]));
  let todo;
  if (all) todo = notes;
  else if (files?.length) todo = files.map((f) => byFile.get(path.resolve(f).toLowerCase()) || byFile.get(path.resolve(vault, f).toLowerCase())).filter(Boolean);
  else todo = notes.filter((n) => n.mtime >= sinceMs);
  todo = todo.filter((n) => !n.nolink);
  // note -> Map(target -> score). Each note keeps only its best new links per run (backlinks included),
  // so a hub note like "MiMo" does not collect 30 links at once.
  const adds = new Map();
  const want = (n, target, score) => { if (n.nolink) return; if (!adds.has(n)) adds.set(n, new Map()); const m = adds.get(n); m.set(target, Math.max(m.get(target) || 0, score)); };
  for (const a of todo) {
    for (const { b, score } of relatedFor(a, notes)) {
      want(a, b.target, score);
      if (!b.links.has(norm(a.name))) want(b, a.target, score); // the backlink
    }
  }
  const changed = [];
  for (const [n, map] of adds) {
    const targets = [...map].sort((x, y) => y[1] - x[1]).map(([t]) => t)
      .filter((t) => !n.links.has(norm(t.split('|').pop()))).slice(0, MAX_NEW_PER_NOTE);
    if (!targets.length) continue;
    const next = addRelated(n.raw, targets);
    if (next === n.raw) continue;
    changed.push({ note: n.rel, added: targets.map((t) => t.split('|').pop()) });
    if (!dry) { try { fs.writeFileSync(n.file, next, 'utf8'); } catch (e) { log(`could not write ${n.rel}: ${e.message}`); } }
  }
  return { checked: todo.length, changed };
}

module.exports = { linkNotes };

if (require.main === module) {
  const args = process.argv.slice(2);
  const dry = args.includes('--dry');
  const all = args.includes('--all');
  const vi = args.indexOf('--vault');
  const vault = vi >= 0 ? args[vi + 1] : DEFAULT_VAULT;
  const si = args.indexOf('--since');
  const sinceMs = si >= 0 ? Date.now() - Number(args[si + 1] || 30) * 60000 : 0;
  const files = args.filter((a, i) => !a.startsWith('--') && args[i - 1] !== '--vault' && args[i - 1] !== '--since');
  if (!all && !files.length && si < 0) { console.log('Give a note path, --since <minutes>, or --all. Add --dry to only look.'); process.exit(1); }
  const r = linkNotes({ vault, files, sinceMs, all, dry, log: console.error });
  console.log(`${dry ? '[dry run] ' : ''}Checked ${r.checked} note(s). ${r.changed.length} note(s) got new links.`);
  r.changed.forEach((c) => console.log(`- ${c.note}: ${c.added.map((x) => `[[${x}]]`).join(', ')}`));
}
