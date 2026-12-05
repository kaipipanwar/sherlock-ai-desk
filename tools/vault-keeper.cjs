#!/usr/bin/env node
// Sherlock vault keeper: deterministic tidy-up of the second-brain vault. No AI, no internet.
// - runs the linker (link-notes.cjs) so notes link both ways
// - writes ONLY its own two notes: "Sherlock/Vault health.md" and "Memory/Memory index.md"
// - never moves, renames or deletes files
// Use: node tools/vault-keeper.cjs [--dry]
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const DEFAULT_VAULT = (() => { try { const p = require(path.join(require('./app-dir.cjs')(), 'user-profile.cjs')).get(); return p.vaultDir || path.join(p.homeDir || path.resolve(__dirname, '..'), 'second-brain'); } catch { return path.resolve(__dirname, '..', 'second-brain'); } })();   // from the user's profile (Sherlock AI Desk)
const HEALTH_REL = 'Sherlock/Vault health.md';
const INDEX_REL = 'Memory/Memory index.md';
const KNOWN_HUBS = new Set(['sherlock core', 'sherlock master', 'projects', 'repos', 'rules for every ai', 'about me', 'inbox', 'phone vault', 'bytez']);
try { KNOWN_HUBS.add(require(path.join(require('./app-dir.cjs')(), 'user-profile.cjs')).aboutNote().toLowerCase()); } catch {}
const AIS = ['Claude Code', 'Codex', 'Hermes', 'Sherlock', 'Antigravity', 'DeepSeek'];
const DATED = /^\d{4}-\d{2}-\d{2} \S/;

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

const norm = (s) => String(s).toLowerCase().trim();

function extractLinks(raw) {
  const text = raw.replace(/```[\s\S]*?```/g, '').replace(/`[^`\n]*`/g, '');
  const out = [];
  for (const m of text.matchAll(/\[\[([^\]\n]+?)\]\]/g)) {
    let t = m[1].split('|')[0].split('#')[0].trim();
    if (!t) continue; // link to a heading in the same note
    t = t.split('/').pop();
    if (/\.(png|jpe?g|gif|webp|svg|pdf|mp4|mp3|wav)$/i.test(t)) continue;
    out.push(t.replace(/\.md$/i, ''));
  }
  return out;
}

function load(vault) {
  return walk(vault).map((file) => {
    const raw = fs.readFileSync(file, 'utf8');
    const rel = path.relative(vault, file).split(path.sep).join('/');
    const name = path.basename(file, '.md');
    return { file, rel, name, key: norm(name), raw, bytes: Buffer.byteLength(raw), links: extractLinks(raw) };
  });
}

function titleWords(name) {
  return new Set(name.replace(/^\d{4}-\d{2}-\d{2}\s+/, '').toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2));
}

function existingRelatedLines(file) {
  try {
    const raw = fs.readFileSync(file, 'utf8');
    const i = raw.indexOf('\n## Related');
    if (i < 0) return [];
    return raw.slice(i).split('\n').filter((l) => /^- \[\[.+\]\]\s*$/.test(l)).map((l) => l.trim());
  } catch { return []; }
}

function relatedBlock(file, fixed) {
  const lines = [...fixed.map((n) => `- [[${n}]]`)];
  for (const l of existingRelatedLines(file)) if (!lines.some((x) => norm(x) === norm(l))) lines.push(l);
  return `## Related\n\n${lines.join('\n')}\n`;
}

function buildHealth(notes, today) {
  const own = new Set([HEALTH_REL, INDEX_REL]);
  const byKey = new Map(notes.map((n) => [n.key, n]));
  const incoming = new Map(notes.map((n) => [n.key, 0]));
  for (const n of notes) {
    if (own.has(n.rel)) continue; // our own lists must not hide orphans
    for (const t of new Set(n.links.map(norm))) if (t !== n.key && incoming.has(t)) incoming.set(t, incoming.get(t) + 1);
  }
  const L = (n) => `- [[${n.name}]] (${n.rel})`;
  const orphans = notes.filter((n) => !own.has(n.rel) && incoming.get(n.key) === 0);
  const noOut = notes.filter((n) => !own.has(n.rel) && !n.links.some((t) => norm(t) !== n.key));
  const broken = [];
  for (const n of notes) {
    if (own.has(n.rel)) continue;
    for (const t of new Set(n.links)) if (!byKey.has(norm(t))) broken.push(`- [[${n.name}]] points to missing "${t}"`);
  }
  const dup = [];
  const ws = notes.map((n) => ({ n, w: titleWords(n.name) }));
  for (let i = 0; i < ws.length; i++) for (let j = i + 1; j < ws.length; j++) {
    const a = ws[i].w, b = ws[j].w;
    if (a.size < 2 || b.size < 2) continue;
    let inter = 0; for (const x of a) if (b.has(x)) inter++;
    const jac = inter / (a.size + b.size - inter);
    if (jac >= 0.75) dup.push(`- [[${ws[i].n.name}]] and [[${ws[j].n.name}]] (${Math.round(jac * 100)}% same words)`);
  }
  const tiny = notes.filter((n) => !own.has(n.rel) && n.bytes < 150);
  const rootBad = notes.filter((n) => !n.rel.includes('/') && !own.has(n.rel) && !KNOWN_HUBS.has(n.key) && n.links.length < 5);
  const badMemory = notes.filter((n) => n.rel.startsWith('Memory/') && !n.rel.slice(7).includes('/') && !DATED.test(n.name)
    && !['memory', 'readme', 'memory index'].includes(n.key));
  const sec = (title, arr, empty = 'None.') => `## ${title} (${arr.length})\n\n${arr.length ? arr.join('\n') : empty}\n`;
  const body = [
    '# Vault health',
    '',
    `Written by the Vault Keeper tool ([[Vault Keeper]]) on ${today}. It is rebuilt each run; do not edit by hand. It only reports. Nothing is moved or deleted.`,
    '',
    `Notes checked: ${notes.length}.`,
    '',
    sec('Orphans: no other note links to them', orphans.map(L)),
    sec('Dead ends: they link to nothing', noOut.map(L)),
    sec('Broken links: target note does not exist', broken),
    sec('Near-duplicate titles', dup),
    sec('Near-empty notes (under 150 bytes)', tiny.map(L)),
    sec('Notes at the root that are not hubs', rootBad.map(L)),
    sec('Memory notes not named "YYYY-MM-DD title"', badMemory.map(L)),
  ].join('\n');
  return { body, counts: { orphans: orphans.length, deadEnds: noOut.length, broken: broken.length, duplicates: dup.length, tiny: tiny.length, rootNotHubs: rootBad.length, badMemory: badMemory.length } };
}

function buildIndex(notes) {
  const mem = notes.filter((n) => n.rel.startsWith('Memory/') && DATED.test(n.name) && n.rel !== INDEX_REL);
  mem.sort((a, b) => b.name.localeCompare(a.name));
  const groups = new Map();
  for (const n of mem) { const m = n.name.slice(0, 7); if (!groups.has(m)) groups.set(m, []); groups.get(m).push(n); }
  const counts = AIS.map((ai) => `${ai}: ${mem.filter((n) => n.links.some((t) => norm(t) === norm(ai))).length}`);
  const lines = ['# Memory index', '', 'Every dated Memory note, newest first, grouped by month. Rebuilt by the Vault Keeper tool ([[Vault Keeper]]).', '',
    `${mem.length} notes. Notes that link each AI: ${counts.join(', ')}.`, ''];
  for (const [m, arr] of groups) { lines.push(`## ${m} (${arr.length})`, '', ...arr.map((n) => `- [[${n.name}]]`), ''); }
  return { body: lines.join('\n'), count: mem.length };
}

function writeOwn(vault, rel, body) {
  const file = path.join(vault, rel);
  const content = `${body.trimEnd()}\n\n${relatedBlock(file, ['Sherlock Core', 'Rules for every AI', 'Vault Keeper'])}`;
  let old = null;
  try { old = fs.readFileSync(file, 'utf8'); } catch { /* new */ }
  if (old === content) return false;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content, 'utf8');
  return true;
}

async function runKeeper({ vault = DEFAULT_VAULT, dry = false } = {}) {
  try {
    let linked = 'skipped (dry run)';
    if (!dry) {
      const r = require('./link-notes.cjs').linkNotes({ vault, sinceMs: 0 });
      linked = `${r.checked} checked, ${r.changed.length} got new links`;
    }
    const today = new Date().toISOString().slice(0, 10);
    // Memory index first, so the health report sees the finished vault.
    const idx = buildIndex(load(vault));
    let wroteIdx = false, wroteHealth = false;
    if (!dry) wroteIdx = writeOwn(vault, INDEX_REL, idx.body);
    const health = buildHealth(load(vault), today);
    if (!dry) wroteHealth = writeOwn(vault, HEALTH_REL, health.body);
    const c = health.counts;
    const summary = `Linker: ${linked}. Memory index: ${idx.count} notes${dry ? '' : wroteIdx ? ' (updated)' : ' (unchanged)'}. `
      + `Health${dry ? '' : wroteHealth ? ' (updated)' : ' (unchanged)'}: ${c.orphans} orphans, ${c.deadEnds} dead ends, ${c.broken} broken links, `
      + `${c.duplicates} near-duplicates, ${c.tiny} near-empty, ${c.rootNotHubs} root non-hubs, ${c.badMemory} oddly named Memory notes.`;
    return { ok: true, summary, counts: c };
  } catch (e) {
    return { ok: false, summary: `Keeper failed: ${e.message}` };
  }
}

module.exports = { runKeeper };

if (require.main === module) {
  // (Claude Code, 2026-12-02, review fix) --json prints one JSON line {ok, summary, counts} so Sherlock can run this in a child
  // process; --vault=<folder> picks the vault (default: the Sherlock second-brain).
  const argv = process.argv.slice(2);
  const vaultArg = (argv.find((a) => a.startsWith('--vault=')) || '').slice(8);
  runKeeper({ dry: argv.includes('--dry'), ...(vaultArg ? { vault: vaultArg } : {}) }).then((r) => {
    if (argv.includes('--json')) console.log(JSON.stringify({ ok: !!r.ok, summary: r.summary, counts: r.counts || null }));
    else console.log(r.summary);
    process.exit(r.ok ? 0 : 1);
  });
}
