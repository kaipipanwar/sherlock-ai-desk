// Laptop Sherlock coaches phone Sherlock (2026-11-22, Claude Code).
// asked: "the Sherlock in the laptop should understand the phone Sherlock behaviour and help it get better using
// bigger high-end AI models, keep perfecting it every day, and also learn from its notes and vault."
//
// How it works, once a day:
//  1. The phone app writes "Sherlock phone report.md" (facts, skills, mistakes, tasks, AI scores, recent chat) into the
//     Obsidian phone vault; the vault sync copies it to second-brain/Phone/.
//  2. This module reads that report plus the vault (About the user, the other phone notes, what laptop Sherlock learned)
//     and asks a big model through Claude Code: Sonnet on normal days, Opus (the biggest) every Sunday.
//  3. It writes the advice as a dated note "YYYY-MM-DD Phone Sherlock coach.md" in Memory/. The vault sync carries the
//     newest Memory notes down to the phone, and the phone app takes the advice in (Learning.applyCoach).
// Safety: lines with health, money or password words are removed before anything is sent (as on the phone).
// The model gets NO tools: it only reads the text below and answers with advice. Nothing on the PC is changed by it.
// Run by hand: node control-center/phone-coach.cjs [--force] [--opus]
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const profile = require('./user-profile.cjs');
const HOME = profile.get().homeDir || process.env.SHERLOCK_HOME || path.join(__dirname, '..');   // main.cjs sets SHERLOCK_HOME
const BRAIN = profile.get().vaultDir || path.join(HOME, 'second-brain');
const STATE = path.join(HOME, 'data', 'phone-coach.json');
const REPORT = path.join(BRAIN, 'Phone', 'Sherlock phone report.md');
const PRIVATE = /\b(password|passcode|pin code|otp|cvv|bank account|account number|ifsc|aadhaar|pan card|credit card|debit card|diagnos\w*|symptom\w*|blood (test|report|pressure|sugar)|prescription|medicine|medication|dosage|my (health|illness|disease|doctor said))\b/i;

const pad = (n) => String(n).padStart(2, '0');
const today = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const read = (f, max = 1e6) => { try { const t = fs.readFileSync(f, 'utf8'); return t.length > max ? t.slice(0, max) + '\n…' : t; } catch { return ''; } };
const clean = (t, max) => { const s = String(t).split('\n').filter((l) => !PRIVATE.test(l)).join('\n'); return s.length > max ? s.slice(0, max) + '\n…' : s; };
function jsonBlock(text) {
  const m = String(text).match(/```json\s*([\s\S]*?)```/);
  try { return JSON.parse(m ? m[1] : text); } catch { return null; }
}
function firstObject(text) {
  const a = text.indexOf('{'), b = text.lastIndexOf('}');
  if (a < 0 || b <= a) return null;
  try { return JSON.parse(text.slice(a, b + 1)); } catch { return null; }
}
function loadState() { try { return JSON.parse(fs.readFileSync(STATE, 'utf8')); } catch { return {}; } }
function saveState(s) { try { fs.mkdirSync(path.dirname(STATE), { recursive: true }); fs.writeFileSync(STATE, JSON.stringify(s, null, 1)); } catch {} }

// The vault, for context: who the user is, his other phone notes, what laptop Sherlock learned, the last advice.
function vaultContext() {
  const parts = [];
  parts.push(`### ${profile.aboutNote()} (from the vault)\n` + clean(read(path.join(BRAIN, `${profile.aboutNote()}.md`)), 3500));
  parts.push('### What laptop Sherlock learned\n' + clean(read(path.join(BRAIN, 'Sherlock', 'What Sherlock learned.md')), 2500));
  try {
    const dir = path.join(BRAIN, 'Phone');
    const notes = fs.readdirSync(dir).filter((f) => f.endsWith('.md') && f !== 'Sherlock phone report.md')
      .map((f) => ({ f, t: fs.statSync(path.join(dir, f)).mtimeMs })).sort((a, b) => b.t - a.t).slice(0, 8);
    for (const { f } of notes) parts.push(`### Phone note: ${f.slice(0, -3)}\n` + clean(read(path.join(dir, f)), 1200));
  } catch {}
  try {
    const mem = path.join(BRAIN, 'Memory');
    const last = fs.readdirSync(mem).filter((f) => / Phone Sherlock coach\.md$/.test(f)).sort().pop();
    if (last) { const j = jsonBlock(read(path.join(mem, last))); if (j) parts.push('### Your advice last time\n' + JSON.stringify({ tips: j.tips, agent_tips: j.agent_tips })); }
  } catch {}
  return parts.join('\n\n');
}

function prompt(report, ctx) {
  return `You are laptop Sherlock, the senior assistant in ${profile.whose()} Sherlock system. You coach PHONE Sherlock: a small assistant in their Android app.
Phone Sherlock answers with free cloud AIs (small models). It does ready actions (call, alarm, open app...) and "phone tasks": it reads the screen and taps, types and scrolls step by step. It learns skills (recipes of steps that worked), mistakes, facts about ${profile.who()}, and which free AI is best.
${profile.plainLine()} The goal: phone Sherlock gets smarter every day.

Study the phone report and the vault notes below. Find what went well, what went wrong and why, and write advice that will make phone Sherlock better tomorrow.

Reply with ONE JSON object and nothing else:
{
 "summary": "3 to 6 short plain sentences for ${profile.who()}: what phone Sherlock did, what went wrong, what changes now",
 "tips": ["rules for phone Sherlock's CHAT answers (max 10, each under 200 characters, plain and concrete)"],
 "agent_tips": ["rules for its step-by-step PHONE TASKS (max 10, under 200 characters each; e.g. which button or path works on this phone, what to avoid)"],
 "facts": ["facts about ${profile.who()} that phone Sherlock should know, ONLY if clearly stated in the notes or the chat (max 8)"],
 "drop_facts": ["facts in the report that are wrong or doubtful and should be removed"],
 "skills": [{"goal": "a task", "steps": ["open_app Settings", "tap \\"Search settings\\"", "type \\"About phone\\"", "tap \\"About phone\\""]}]
}
Rules: keep the good advice from last time unless the report shows it was wrong. Never invent facts. Never add advice about paying, banking or deleting. Skills use the same step words as the report (open_app X, tap "label", type "text", scroll down, back, home). Use [] when you have nothing for a field.

## Phone report
${clean(JSON.stringify(report, null, 1), 24000)}

## Vault notes
${ctx}`;
}

// Claude Code without tools, in an empty folder, nothing saved. The prompt goes in on stdin.
function askClaude(text, model, timeoutMs = 6 * 60 * 1000) {
  return new Promise((resolve) => {
    const exe = fs.existsSync(path.join(os.homedir(), '.local', 'bin', 'claude.exe')) ? path.join(os.homedir(), '.local', 'bin', 'claude.exe') : 'claude';
    const args = ['-p', '--model', model, '--no-session-persistence', '--output-format', 'text',
      '--disallowedTools', 'Bash', 'Edit', 'Write', 'Read', 'Glob', 'Grep', 'WebFetch', 'WebSearch', 'NotebookEdit', 'Agent', 'Task'];
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'phone-coach-'));
    let out = '', err = '';
    let p;
    try { p = spawn(exe, args, { cwd, windowsHide: true, shell: exe === 'claude' }); } catch (e) { return resolve({ ok: false, error: e.message }); }
    const timer = setTimeout(() => { try { p.kill(); } catch {} }, timeoutMs);
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { err += d; });
    p.on('error', (e) => { clearTimeout(timer); resolve({ ok: false, error: e.message }); });
    p.on('close', (code) => { clearTimeout(timer); try { fs.rmSync(cwd, { recursive: true, force: true }); } catch {} resolve(code === 0 && out.trim() ? { ok: true, text: out } : { ok: false, error: (err || out || `exit ${code}`).slice(0, 400) }); });
    p.stdin.end(text);
  });
}

const list = (a, n, len) => (Array.isArray(a) ? a : []).map((x) => String(x).trim()).filter((x) => x && !PRIVATE.test(x)).slice(0, n).map((x) => x.slice(0, len));

function writeNote(advice, model, date, stamp) {
  const file = path.join(BRAIN, 'Memory', `${date} Phone Sherlock coach.md`);
  const bullets = (a) => (a.length ? a.map((x) => `- ${x}`).join('\n') : '- (nothing new)');
  const json = { date: stamp, tips: advice.tips, agent_tips: advice.agent_tips, facts: advice.facts, drop_facts: advice.drop_facts, skills: advice.skills };
  const md = `# Phone Sherlock coach, ${date}

Written by [[Sherlock]] on the laptop (${model}, through [[Claude Code]]) after studying [[Sherlock phone report]] and the vault. The [[Phone vault]] sync carries this note to the phone, and the Sherlock phone app takes the advice in. Part of [[Projects]]; see [[2026-11-22 Phone Sherlock learns, Sherlock home-screen widget]].

## What happened

${advice.summary || '(no summary)'}

## Advice for chat answers

${bullets(advice.tips)}

## Advice for phone tasks

${bullets(advice.agent_tips)}

## Facts

${bullets(advice.facts)}${advice.drop_facts.length ? `\n\nRemoved as wrong or doubtful:\n${bullets(advice.drop_facts)}` : ''}

## For the phone app

\`\`\`json
${JSON.stringify(json, null, 1)}
\`\`\`

## Related
- [[Sherlock]]
- [[Claude Code]]
- [[Phone vault]]
- [[Sherlock phone report]]
- [[Projects]]
- [[2026-11-22 Phone Sherlock learns, Sherlock home-screen widget]]
`;
  fs.writeFileSync(file, md, 'utf8');
  return file;
}

async function run({ force = false, opus = false, log = () => {} } = {}) {
  const raw = read(REPORT);
  if (!raw) return { ok: false, why: 'No phone report yet. It comes with the next phone vault sync.' };
  const report = jsonBlock(raw);
  if (!report) return { ok: false, why: 'The phone report could not be read.' };
  const state = loadState(), date = today();
  if (!force && state.lastDate === date) return { ok: false, why: 'Already coached today.' };
  if (!force && state.lastReport && state.lastReport === report.made) return { ok: false, why: 'No new phone report since last time.' };
  const model = opus || new Date().getDay() === 0 ? 'opus' : 'sonnet';   // Sunday: the biggest model, a deeper weekly review
  log(`Phone coach: asking ${model}…`);
  const r = await askClaude(prompt(report, vaultContext()), model);
  if (!r.ok) return { ok: false, why: 'The model did not answer: ' + r.error };
  const a = firstObject(r.text);
  if (!a) return { ok: false, why: 'The model answer was not JSON.' };
  const advice = {
    summary: String(a.summary || '').slice(0, 1200),
    tips: list(a.tips, 10, 220), agent_tips: list(a.agent_tips, 10, 220),
    facts: list(a.facts, 8, 200), drop_facts: list(a.drop_facts, 10, 200),
    skills: (Array.isArray(a.skills) ? a.skills : []).filter((s) => s && s.goal && Array.isArray(s.steps)).slice(0, 8)
      .map((s) => ({ goal: String(s.goal).slice(0, 160), steps: s.steps.map((x) => String(x).slice(0, 120)).slice(0, 15) })),
  };
  const d = new Date();
  const file = writeNote(advice, model, date, `${date} ${pad(d.getHours())}:${pad(d.getMinutes())}`);
  try { await new Promise((res) => { const p = spawn(process.execPath.endsWith('node.exe') ? process.execPath : 'node', [path.join(HOME, 'tools', 'link-notes.cjs'), file], { windowsHide: true, shell: !process.execPath.endsWith('node.exe') }); p.on('close', res); p.on('error', res); }); } catch {}
  saveState({ lastDate: date, lastReport: report.made, lastModel: model, lastFile: path.basename(file) });
  log(`Phone coach: wrote ${path.basename(file)}`);
  return { ok: true, model, file, advice };
}

// For laptop Sherlock (main.cjs): runs at most once a day, only when the phone sent a new report.
async function runIfDue(opts = {}) { return run({ ...opts, force: false }); }

module.exports = { run, runIfDue };

if (require.main === module) {
  run({ force: process.argv.includes('--force'), opus: process.argv.includes('--opus'), log: (m) => console.log(m) })
    .then((r) => { console.log(JSON.stringify(r.ok ? { ok: true, model: r.model, file: r.file, summary: r.advice.summary, tips: r.advice.tips.length, agent_tips: r.advice.agent_tips.length, facts: r.advice.facts.length, skills: r.advice.skills.length } : r, null, 1)); });
}
