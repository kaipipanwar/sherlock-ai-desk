// Sherlock as master agent: the "safety and memory" parts.  (2026-11-17)
// 1. Voice safety: understand what was asked, and make Sherlock ask "Shall I do that?" before any ACTION.
//    The check is also enforced in the main process (the screen cannot skip it) with a one-time token.
// 2. Journals: every task result and every handoff between agents is written to a jsonl file in userData.
// 3. Prefs: small, expiring lessons ("avoid this option for a week", "Claude is last resort").
// No secrets are ever written here. Private tasks are logged without their text.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }; // local day

// ── Journals and prefs ───────────────────────────────────────────────────────
function createJournal(userData) {
  const outcomesFile = path.join(userData, 'sherlock-outcomes.jsonl');
  const handoffsFile = path.join(userData, 'sherlock-handoffs.jsonl');
  const prefsFile = path.join(userData, 'sherlock-prefs.json');
  const reflectFile = path.join(userData, 'sherlock-reflection.json');
  const append = (file, obj) => { try { fs.mkdirSync(userData, { recursive: true }); fs.appendFileSync(file, `${JSON.stringify({ ts: Date.now(), day: today(), ...obj })}\n`, 'utf8'); } catch {} };
  const readLines = (file, sinceTs = 0) => {
    try { return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter((x) => x && x.ts > sinceTs); } catch { return []; }
  };
  const readJson = (file, fallback) => { try { return { ...fallback, ...JSON.parse(fs.readFileSync(file, 'utf8')) }; } catch { return { ...fallback }; } };
  const writeJson = (file, obj) => { try { fs.mkdirSync(userData, { recursive: true }); fs.writeFileSync(file, JSON.stringify(obj, null, 2), 'utf8'); } catch {} };
  return {
    files: { outcomesFile, handoffsFile, prefsFile, reflectFile },
    // One finished try of one agent. text is left out for private tasks.
    logOutcome: (e) => append(outcomesFile, { type: 'outcome', ...e, title: e.private ? '(private)' : String(e.title || '').replace(/\s+/g, ' ').slice(0, 80) }),
    logRating: (e) => append(outcomesFile, { type: 'rating', ...e }),
    // from -> to, e.g. "codex/gpt@sol" -> "review:gemini". ok is true, false, or null (not checked).
    logHandoff: (e) => append(handoffsFile, { type: 'handoff', ...e }),
    outcomesSince: (ts) => readLines(outcomesFile, ts),
    handoffsSince: (ts) => readLines(handoffsFile, ts),
    prefs: () => {
      const p = readJson(prefsFile, { claudeMode: 'last-resort', avoid: [] });
      p.avoid = (p.avoid || []).filter((a) => a && a.until > Date.now());
      return p;
    },
    setPrefs: (p) => writeJson(prefsFile, p),
    reflection: () => readJson(reflectFile, { lastDate: '', lastTs: 0 }),
    setReflection: (r) => writeJson(reflectFile, r),
  };
}

// ── Voice safety: what did the user ask, and is it safe to just do it? ──────────
// Plain regex first (fast, free, predictable). A regex NEVER authorises anything: it only decides
// what to ask. Doing the action always needs the one-time token that a "yes" creates.
const QUESTION_START = /^\s*(what|whats|what's|why|how|who|when|where|which|is|are|was|were|can you tell|could you tell|do you know|does|did|explain|tell me|define|describe|summari[sz]e|compare|should i|would|will)\b/i;
const ACTION_VERB = /\b(create|make|build|write|fix|edit|update|refactor|install|uninstall|set ?up|run|test|debug|organi[sz]e|rename|move|clean|generate|implement|add|remove|convert|deploy|scaffold|migrate|launch|start|open|close|stop|kill|restart|download|upload|save|schedule|book|turn (on|off)|switch|change|set|enable|disable|connect|send|email|message|text|post|publish|share|delete|erase|wipe|format|pay|buy|sell|purchase|order|transfer|trade|invest|withdraw|deposit|subscribe|cancel|ask (codex|claude|hermes|deepseek)|let (codex|claude|hermes|deepseek)|use (codex|claude|hermes|deepseek)|task:|do:)\b/i;
// Anything that cannot be undone, costs money, or tells other people something: always a clear "yes".
// 2026-11-18: list made shorter (the user: the warning came almost every time). Everyday words like
// text, share, remove, cancel, restart no longer count as high risk; money, deleting and sending still do.
const HIGH_RISK = /\b(delete|erase|wipe|format|uninstall|send|email|e-?mail|post|publish|tweet|pay|buy|sell|purchase|transfer|withdraw|deposit|trade|trading|invest|subscribe|bitcoin|crypto|live account|real account|password|overwrite)\b/i;
const VAGUE = /^\s*(do it|do that|do this|yes|no|ok|okay|go|go on|that one|this one|the same|again|it|them|please|sherlock|hey sherlock|hello|hi)\s*[.!?]*\s*$/i;
const YES = /^\s*(yes|yeah|yep|yup|sure|ok|okay|correct|right|do it|go ahead|please do|confirm|confirmed|that'?s right|affirmative)\b/i;
const NO = /^\s*(no|nope|nah|stop|cancel|don'?t|do not|never ?mind|wrong|negative|not that)\b/i;
const LOW_CONFIDENCE = 0.6;

function shorten(t, n = 110) { const s = String(t || '').replace(/\s+/g, ' ').trim(); return s.length > n ? `${s.slice(0, n - 1)}…` : s; }

function createGate() {
  const pending = new Map(); // token -> { texts: Set, exp, risk, used: Set }
  const TTL = 2 * 60 * 1000;
  const sweep = () => { for (const [k, v] of pending) if (v.exp < Date.now()) pending.delete(k); };

  // text: what the user said or typed. confidence: 0-1 from speech (null for typing). source: 'voice' | 'typed'.
  function classify(text, { confidence = null, source = 'typed' } = {}) {
    const t = String(text || '').trim();
    const words = t.split(/\s+/).filter(Boolean).length;
    const heard = source === 'voice';
    const out = { source, words, confidence, text: t, type: 'question', risk: 'low', summary: '', ask: '', needsConfirm: false, token: '' };
    if (!t) return { ...out, type: 'unclear', ask: 'I did not hear anything. What should I do?' };
    const isQuestion = /\?\s*$/.test(t) || QUESTION_START.test(t);
    const actionish = ACTION_VERB.test(t) && !(isQuestion && !/\b(please|can you|could you|would you)\b/i.test(t) && !HIGH_RISK.test(t));
    const high = HIGH_RISK.test(t) && ACTION_VERB.test(t);
    // 1. Too short or too vague: ask once what is meant, never guess.
    if (VAGUE.test(t) || (actionish && words < 3)) return { ...out, type: 'unclear', ask: VAGUE.test(t) && /^(yes|no|ok|okay)\b/i.test(t) ? '' : 'What exactly should I do? Please say it in a few more words.' };
    // 2. Speech was not clear: read it back instead of acting.
    if (heard && confidence != null && confidence < LOW_CONFIDENCE && (actionish || words >= 3)) return { ...out, type: 'unclear', ask: `I am not sure I heard you well. Did you say: ${shorten(t, 90)}?` };
    // 3. A plain question: answer directly.
    if (!actionish) return { ...out, type: 'question' };
    // 4. An action: say what I understood, then ask.
    const summary = `I understood: ${shorten(t.replace(/^\s*(sherlock,?\s*)?(please\s*)?/i, ''))}`;
    const risk = high ? 'high' : 'normal';
    // No spoken warning any more: high risk still needs a clear yes, but Sherlock just asks once, short.
    const ask = `${summary}. Shall I do that?`;
    return { ...out, type: 'action', risk, summary, ask, needsConfirm: true };
  }
  // Same, and for an action it also creates the one-time token that a "yes" will unlock.
  function understand(text, opts = {}) {
    const u = classify(text, opts);
    if (u.type !== 'action') return u;
    sweep();
    const token = crypto.randomBytes(12).toString('hex');
    pending.set(token, { texts: new Set([u.text, ...(opts.parts || []).map((p) => String(p).trim())]), exp: Date.now() + TTL, risk: u.risk, used: new Set(), confirmed: false });
    return { ...u, token };
  }

  // The screen calls this when the user says or clicks yes. The token then lets exactly this action run, once.
  function confirm(token, answer) {
    sweep();
    const p = pending.get(String(token || ''));
    if (!p) return { ok: false, reason: 'That question has expired. Please ask again.' };
    if (answer === false || (typeof answer === 'string' && NO.test(answer))) { pending.delete(token); return { ok: true, confirmed: false }; }
    if (answer === true || (typeof answer === 'string' && YES.test(answer))) { p.confirmed = true; p.exp = Date.now() + TTL; return { ok: true, confirmed: true }; }
    return { ok: false, reason: 'I did not understand yes or no. Please say yes or no.' };
  }

  // The main process asks this before it runs a task. text must be what was confirmed (or one of its parts).
  function allow(text, token, { source = 'typed' } = {}) {
    const t = String(text || '').trim();
    const heard = source === 'voice';
    const u = classify(t, { source: 'typed' }); // what kind of request is it, by words only (makes no token)
    // A typed request that is not high risk is explicit: no extra question needed.
    if (!heard && u.risk !== 'high') return { ok: true };
    if (u.type === 'question') return { ok: true };
    sweep();
    const p = pending.get(String(token || ''));
    if (!p || !p.confirmed || !p.texts.has(t) || p.used.has(t)) return { ok: false, needsConfirm: true, ask: 'I need your yes first. Please say or click yes to confirm.' };
    p.used.add(t); // one time only: a retry can never send or pay twice
    return { ok: true };
  }
  return { understand, confirm, allow, YES, NO };
}

module.exports = { createJournal, createGate, YES, NO, LOW_CONFIDENCE, today };
