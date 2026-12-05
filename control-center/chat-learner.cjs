// Sherlock chat learning (Claude Code, 2026-11-22). asked: "quality matters more, but not very slow".
//
// What it learns, per AI and per kind of question (easy / medium / hard):
// - grades 1-5 given by a DIFFERENT AI that reads the question and the answer,
// - how often it answered at all, and how long it took.
// Old grades slowly count less (x0.97 per new grade), so an AI that gets worse drops, one that improves rises.
//
// Local AIs (MiMo or any other Ollama model) learn "in the shadow": after a cloud AI answered, the local AI answers
// the same question in the background and the grader marks both. A local AI that keeps good grades (8+ grades,
// average 3.8+) "graduates" for that kind of question and then races with the cloud AIs for real work.
// Best graded answers are kept as examples that the local AIs see for similar questions.
//
// All of it lives in one small file in Sherlock's settings folder. Lists are capped, so it never grows without end.
// Nothing private is learned: private questions (health or personal words) are never graded or kept.

const fs = require('node:fs');
const path = require('node:path');

const DECAY = 0.97;
const PRIOR_Q = 0.62;        // first guess for an AI nobody graded yet (0..1)
const PRIOR_WEIGHT = 3;      // how many grades the first guess is worth
const GRAD_MIN = 8;          // grades needed before a local AI may graduate
const GRAD_AVG = 3.8;        // average grade (1-5) needed to graduate
const TARGET_MS = { easy: 6000, medium: 10000, hard: 20000 };
const SHADOWS_PER_DAY = 25;
const today = () => new Date().toISOString().slice(0, 10);
const words = (t) => new Set(String(t || '').toLowerCase().match(/[a-z0-9]{4,}/g) || []);

function createChatLearner(file) {
  let s = { v: 1, stats: {}, examples: [], tips: {}, events: [], shadow: { day: '', count: 0 }, weeklyAt: 0 };
  try { const raw = JSON.parse(fs.readFileSync(file, 'utf8')); if (raw && raw.v === 1) s = { ...s, ...raw }; } catch {}
  let timer = null;
  const save = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      try {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        const tmp = `${file}.tmp`;
        fs.writeFileSync(tmp, JSON.stringify(s), 'utf8');
        fs.renameSync(tmp, file); // never a half-written file, even if Sherlock closes mid-save
      } catch {}
    }, 1500);
  };

  const idOf = (c) => (c.provider === 'ollama' ? `ollama:${c.model}` : c.provider);
  const nameOf = (c) => String(c.label || c.model || c.provider).slice(0, 80);
  const stat = (c, tier) => {
    const key = `${idOf(c)}|${tier}`;
    if (!s.stats[key]) s.stats[key] = { name: nameOf(c), ok: 0, fail: 0, gN: 0, gSum: 0, ms: 0, msN: 0, last: [] };
    s.stats[key].name = nameOf(c);
    return s.stats[key];
  };
  const event = (e) => { s.events.push({ ts: Date.now(), ...e }); if (s.events.length > 1500) s.events = s.events.slice(-1200); };

  function outcome(c, tier, { ok, ms = 0, practice = false }) {
    const x = stat(c, tier);
    if (ok) { x.ok += 1; if (ms > 0) { x.ms = x.ms * DECAY + ms; x.msN = x.msN * DECAY + 1; } } else x.fail += 1;
    if (x.ok + x.fail > 400) { x.ok *= 0.5; x.fail *= 0.5; } // keep the recent past more important
    event({ type: 'outcome', id: idOf(c), name: nameOf(c), tier, ok: !!ok, ms, practice });
    save();
  }

  function grade(c, tier, g, shadow = false) {
    const n = Math.max(1, Math.min(5, Math.round(Number(g) || 0)));
    const x = stat(c, tier);
    const before = localReady(c, tier);
    x.gSum = x.gSum * DECAY + n; x.gN = x.gN * DECAY + 1;
    x.last = [...x.last, n].slice(-20);
    x.gTotal = (x.gTotal || 0) + 1;
    event({ type: 'grade', id: idOf(c), name: nameOf(c), tier, grade: n, shadow });
    // practiceOnly (Heretic): it learns and is graded, but never answers normal chat, so no graduate/demote news.
    if (c.provider === 'ollama' && !c.practiceOnly && !before && localReady(c, tier)) event({ type: 'graduate', id: idOf(c), name: nameOf(c), tier });
    if (c.provider === 'ollama' && !c.practiceOnly && before && !localReady(c, tier)) event({ type: 'demote', id: idOf(c), name: nameOf(c), tier });
    save();
  }

  // 0..1. Graded quality (with a first guess), softened by how often it answered at all.
  function quality(c, tier) {
    const x = s.stats[`${idOf(c)}|${tier}`];
    if (!x) return PRIOR_Q;
    const q = (PRIOR_Q * PRIOR_WEIGHT + (x.gSum - x.gN) / 4) / (PRIOR_WEIGHT + x.gN);
    const okRate = (x.ok + 2) / (x.ok + x.fail + 2.5);
    return q * (0.6 + 0.4 * okRate);
  }
  // Only a really slow AI loses points (quality first, 2026-11-22). 0 .. 0.3.
  function slowness(c, tier) {
    const x = s.stats[`${idOf(c)}|${tier}`];
    if (!x || x.msN < 1) return 0;
    const avg = x.ms / x.msN, target = TARGET_MS[tier] || 10000;
    return Math.min(0.3, Math.max(0, (avg - target) / target) * 0.15);
  }
  function gradeCount(c, tier) { return s.stats[`${idOf(c)}|${tier}`]?.gTotal || 0; }
  function avgGrade(c, tier) { const x = s.stats[`${idOf(c)}|${tier}`]; return x && x.gN ? x.gSum / x.gN : 0; }
  function localReady(c, tier) {
    const x = s.stats[`${idOf(c)}|${tier}`];
    if (!x || (x.gTotal || 0) < GRAD_MIN) return false;
    const recent = x.last.slice(-8);
    return x.gSum / x.gN >= GRAD_AVG && recent.reduce((a, b) => a + b, 0) / recent.length >= GRAD_AVG - 0.2;
  }

  function shadowAllowed() {
    if (s.shadow.day !== today()) s.shadow = { day: today(), count: 0 };
    return s.shadow.count < SHADOWS_PER_DAY;
  }
  function shadowUsed() { if (s.shadow.day !== today()) s.shadow = { day: today(), count: 0 }; s.shadow.count += 1; save(); }

  function addExample({ q, a, tier, grade: g }) {
    const question = String(q || '').trim().slice(0, 600), answer = String(a || '').trim().slice(0, 1500);
    if (question.length < 8 || answer.length < 20 || g < 4) return;
    s.examples = s.examples.filter((e) => e.q !== question);
    s.examples.push({ q: question, a: answer, tier, grade: g, ts: Date.now() });
    if (s.examples.length > 200) s.examples = s.examples.slice(-200);
    save();
  }
  function examplesFor(q, n = 1) {
    const w = words(q);
    if (!w.size) return [];
    return s.examples.map((e) => {
      const ew = words(e.q); let same = 0; for (const x of w) if (ew.has(x)) same += 1;
      return { e, score: same / (w.size + ew.size - same || 1) };
    }).filter((x) => x.score >= 0.2).sort((a, b) => b.score - a.score || b.e.grade - a.e.grade).slice(0, n).map((x) => x.e);
  }

  // Tips (2026-11-28): after grading a local AI's practice answer, the grader writes one short sentence on how to do
  // better. Each local AI keeps its last 12 tips and reads the newest ones next time, so the bigger AIs teach it every day.
  function addTip(c, text) {
    const tip = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 220);
    if (tip.length < 12) return;
    const id = idOf(c);
    const old = s.tips[id] || [];
    const list = old.filter((t) => t.t.toLowerCase() !== tip.toLowerCase());
    s.tips[id] = [...list, { t: tip, ts: Date.now() }].slice(-12);
    if (list.length === old.length) event({ type: 'tip', id, name: nameOf(c) }); // a repeated tip is not news
    save();
  }
  function tipsFor(c, n = 4) { return (s.tips[idOf(c)] || []).slice(-n).map((t) => t.t); }

  // Plain words for "what did you learn this week?"
  function weekSummary(days = 7) {
    const since = Date.now() - days * 86400000;
    const ev = s.events.filter((e) => e.ts >= since);
    if (!ev.length) return `I have not learned anything new in the last ${days} days yet. I learn when you ask me questions: another AI grades the answers, and MiMo practises on the same questions in the background.`;
    const by = new Map();
    for (const e of ev) {
      if (!by.has(e.id)) by.set(e.id, { name: e.name, answers: 0, fails: 0, grades: [], shadow: 0, ms: [] });
      const b = by.get(e.id);
      if (e.type === 'outcome') { if (e.ok) { b.answers += 1; if (e.ms) b.ms.push(e.ms); } else b.fails += 1; }
      if (e.type === 'grade') { b.grades.push(e.grade); if (e.shadow) b.shadow += 1; }
    }
    const avg = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);
    const rows = [...by.values()].filter((b) => b.grades.length || b.answers).sort((a, b) => avg(b.grades) - avg(a.grades));
    const lines = [`In the last ${days} days I answered ${ev.filter((e) => e.type === 'outcome' && e.ok && !e.practice).length} questions and graded ${ev.filter((e) => e.type === 'grade').length} answers.`];
    const best = rows.filter((b) => b.grades.length >= 3)[0];
    if (best) lines.push(`Best answers came from ${best.name}, average grade ${avg(best.grades).toFixed(1)} out of 5.`);
    const weak = rows.filter((b) => b.grades.length >= 3 && avg(b.grades) < 3);
    if (weak.length) lines.push(`Weaker this week: ${weak.map((b) => `${b.name} (${avg(b.grades).toFixed(1)})`).join(', ')}. I now ask them less.`);
    const slow = rows.filter((b) => b.ms.length >= 3 && avg(b.ms) > 15000);
    if (slow.length) lines.push(`Slow this week: ${slow.map((b) => `${b.name} (about ${Math.round(avg(b.ms) / 1000)} seconds)`).join(', ')}.`);
    const locals = rows.filter((b) => b.shadow);
    for (const b of locals) lines.push(`${b.name} practised on ${b.shadow} questions. Its average grade is ${avg(b.grades).toFixed(1)} out of 5 ${/heretic/i.test(b.name) ? '(it answers only in spy mode, and gets better there with every lesson)' : `(it needs ${GRAD_AVG} to start doing real work)`}.`);
    const tipCount = ev.filter((e) => e.type === 'tip').length;
    if (tipCount) lines.push(`The bigger AIs gave the AIs on this PC ${tipCount} tip${tipCount === 1 ? '' : 's'} on how to answer better.`);
    for (const e of ev.filter((x) => x.type === 'graduate')) lines.push(`Good news: ${e.name} is now good enough for ${e.tier} questions, so it now answers some of them.`);
    for (const e of ev.filter((x) => x.type === 'demote')) lines.push(`${e.name} got worse at ${e.tier} questions, so it went back to practice.`);
    lines.push(`I keep ${s.examples.length} very good answer${s.examples.length === 1 ? '' : 's'} as examples for the AIs on this PC.`);
    return lines.join('\n\n');
  }
  function weeklyDue() { return Date.now() - (s.weeklyAt || 0) > 7 * 86400000 && s.events.length > 0; }
  function weeklyDone() { s.weeklyAt = Date.now(); save(); }

  return { outcome, grade, quality, slowness, localReady, gradeCount, avgGrade, shadowAllowed, shadowUsed, addExample, examplesFor, addTip, tipsFor, weekSummary, weeklyDue, weeklyDone, idOf };
}

module.exports = { createChatLearner };
