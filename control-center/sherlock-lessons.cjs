// Sherlock's lesson library (2026-11-18).
// Ideas from Memento-Skills (agents keep a library of what worked and revise it from feedback)
// and Ratchet (a curator retires lessons that do not help, so the library does not rot).
//   recall(): before a task, find up to 3 earlier lessons that share words with it.
//   used():   after the task, count if the lessons were there when it went well or badly.
//   learn():  save one short lesson when a task needed a stronger AI, or when the user rated it.
// A lesson used 5+ times with under 40% good results is retired. Private tasks are never stored.
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const STOP = new Set('this that with from have what when your there their about into make please could would should them then than also just like some only want need sherlock'.split(' '));
const words = (t) => [...new Set(String(t || '').toLowerCase().match(/[a-z][a-z0-9]{3,}/g) || [])].filter((w) => !STOP.has(w)).slice(0, 40);
const MAX = 300;          // keep the file small
const RETIRE_USES = 5;
const RETIRE_RATE = 0.4;

function createLessons(file) {
  const read = () => { try { const d = JSON.parse(fs.readFileSync(file, 'utf8')); return Array.isArray(d.lessons) ? d : { lessons: [] }; } catch { return { lessons: [] }; } };
  const write = (d) => { try { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(d, null, 1), 'utf8'); } catch {} };

  function recall(task, kind, limit = 3) {
    const w = words(task);
    if (!w.length) return [];
    const scored = read().lessons.filter((l) => !l.retired).map((l) => {
      const shared = l.words.filter((x) => w.includes(x)).length;
      const rate = (l.wins + 1) / (l.uses + 2);           // lessons that helped before rank higher
      return { l, score: shared + (l.kind === kind ? 1 : 0) + rate };
    }).filter((x) => x.score >= 3).sort((a, b) => b.score - a.score);
    return scored.slice(0, limit).map((x) => ({ id: x.l.id, text: x.l.text }));
  }

  function used(ids, good) {
    if (!ids?.length) return;
    const d = read();
    for (const l of d.lessons) {
      if (!ids.includes(l.id)) continue;
      l.uses += 1; if (good) l.wins += 1;
      if (l.uses >= RETIRE_USES && l.wins / l.uses < RETIRE_RATE) l.retired = new Date().toISOString().slice(0, 10);
    }
    write(d);
  }

  function learn({ task, kind, text }) {
    const clean = String(text || '').replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').replace(/\s+/g, ' ').trim().slice(0, 280);
    if (clean.length < 12) return null;
    const d = read();
    const w = words(`${task} ${clean}`);
    // Same lesson again: do not add a copy.
    if (d.lessons.some((l) => !l.retired && l.text.toLowerCase() === clean.toLowerCase())) return null;
    // (Claude Code, 2026-12-05) Nearly the same lesson (70%+ shared words): no copy either.
    const mine = words(clean);
    if (mine.length >= 3 && d.lessons.some((l) => {
      if (l.retired) return false;
      const theirs = words(l.text);
      const shared = mine.filter((x) => theirs.includes(x)).length;
      return shared / new Set([...mine, ...theirs]).size >= 0.7;
    })) return null;
    const lesson = { id: `L${Date.now().toString(36)}`, kind, text: clean, words: w, uses: 0, wins: 0, created: new Date().toISOString().slice(0, 10) };
    d.lessons.push(lesson);
    // Too many: drop retired first, then the oldest unused.
    if (d.lessons.length > MAX) {
      d.lessons.sort((a, b) => (a.retired ? 0 : 1) - (b.retired ? 0 : 1) || (a.uses - b.uses) || a.created.localeCompare(b.created));
      d.lessons = d.lessons.slice(d.lessons.length - MAX);
    }
    write(d);
    return lesson;
  }

  function summary() {
    const all = read().lessons;
    return { total: all.length, active: all.filter((l) => !l.retired).length, retired: all.filter((l) => l.retired).length,
      best: all.filter((l) => !l.retired && l.uses).sort((a, b) => b.wins / b.uses - a.wins / a.uses).slice(0, 5).map((l) => l.text) };
  }

  return { recall, used, learn, summary };
}

module.exports = { createLessons, words };
