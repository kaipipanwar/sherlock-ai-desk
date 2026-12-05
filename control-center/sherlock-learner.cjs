// Sherlock's self-learning model picker.
// Start ordinary tasks with a capable medium model. Reserve top models for coding, advice, and system improvement.
// For each kind of work (code / work / research × easy / medium / hard) Sherlock:
//   1. picks the CHEAPEST choice that has proven good enough for that kind of work,
//   2. checks the result (MiMo on this PC grades it for free, and KP's 👍 / 👎 count most),
//   3. climbs one step up the ladder only when the result was not good enough,
//   4. remembers grades and tokens, so next time it starts at the right step,
//   5. now and then tries a cheaper step, to find out if it is good enough now.
'use strict';
const fs = require('node:fs');
const path = require('node:path');

// Every choice: a tool ("route"), the exact model, its price per 1,000 tokens in "budget points",
// and a first guess of how often it gives a good result for easy / medium / hard work.
// Free models cost a little (daily limits); paid ones cost more; the top models cost most.
const P = (easy, medium, hard) => ({ easy, medium, hard });
const OPTIONS = [
  // Gemini free key, through Sherlock's Gemini bridge.
  { group: 'gemini', rank: 1, id: 'claude/gemini@lite', route: 'claude/gemini', name: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite', cost: 0.02, prior: P(0.78, 0.58, 0.38) },
  { group: 'gemini', rank: 2, id: 'claude/gemini@flash', route: 'claude/gemini', name: 'gemini-3.5-flash', label: 'Gemini 3.5 Flash', cost: 0.03, prior: P(0.84, 0.70, 0.52) },
  { group: 'gemini', rank: 1, id: 'codex/gemini@lite', route: 'codex/gemini', name: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite', cost: 0.02, prior: P(0.76, 0.56, 0.36) },
  { group: 'gemini', rank: 2, id: 'codex/gemini@flash', route: 'codex/gemini', name: 'gemini-3.5-flash', label: 'Gemini 3.5 Flash', cost: 0.03, prior: P(0.82, 0.68, 0.50) },
  { group: 'gemini', rank: 2, id: 'hermes/gemini@flash', route: 'hermes/gemini', name: 'gemini-3.5-flash', label: 'Gemini 3.5 Flash', cost: 0.03, prior: P(0.82, 0.68, 0.50) },
  // OpenRouter free models.
  { group: 'openrouter', rank: 1, id: 'claude/openrouter@free', route: 'claude/openrouter', name: '', label: 'OpenRouter free', cost: 0.02, prior: P(0.72, 0.52, 0.35) },
  { group: 'openrouter', rank: 1, id: 'codex/openrouter@free', route: 'codex/openrouter', name: '', label: 'OpenRouter free', cost: 0.02, prior: P(0.70, 0.50, 0.33) },
  { group: 'openrouter', rank: 1, id: 'hermes/openrouter@free', route: 'hermes/openrouter', name: '', label: 'OpenRouter free', cost: 0.02, prior: P(0.70, 0.50, 0.33) },
  // Paid: DeepSeek account and ChatGPT through Hermes.
  { group: 'deepseek', rank: 1, id: 'deepseek/account@default', route: 'deepseek/account', name: '', label: 'DeepSeek', cost: 0.3, prior: P(0.86, 0.76, 0.60) },
  { group: 'gpt', rank: 1.5, id: 'hermes/gpt@sol', route: 'hermes/gpt', name: 'gpt-5.6-sol', label: 'GPT-5.6-Sol', cost: 0.8, prior: P(0.88, 0.78, 0.60) },
  // Claude subscription: small, middle, top.
  { group: 'claude', rank: 1, id: 'claude/claude@haiku', route: 'claude/claude', name: 'haiku', effort: 'low', label: 'Haiku, low effort', cost: 0.25, prior: P(0.86, 0.70, 0.50) },
  { group: 'claude', rank: 2, id: 'claude/claude@sonnet', route: 'claude/claude', name: 'sonnet', effort: 'medium', label: 'Sonnet, medium effort', cost: 1, prior: P(0.93, 0.86, 0.74) },
  { group: 'claude', rank: 3, id: 'claude/claude@opus', route: 'claude/claude', name: 'opus', effort: 'high', label: 'Opus, high effort', cost: 4, prior: P(0.96, 0.93, 0.90) },
  // (2026-11-18) Antigravity on the Google AI Pro plan (agy.exe, signed in with Google).
  // It counts against the Pro plan, not the Claude or ChatGPT limits. Claude inside Antigravity saves Claude Code's weekly limit.
  // "Argon" (Google's top Gemini) is used by itself once `agy models` lists it (see modelFor in sherlock-master).
  { group: 'antigravity', rank: 1, id: 'antigravity/gemini@low', route: 'antigravity/gemini', name: 'gemini-3.8-flash-low', label: 'Gemini 3.8 Flash (Pro plan)', cost: 0.08, prior: P(0.85, 0.72, 0.54) },
  { group: 'antigravity', rank: 2, id: 'antigravity/gemini@high', route: 'antigravity/gemini', name: 'gemini-3.8-flash-high', label: 'Gemini 3.8 Flash High (Pro plan)', cost: 0.15, prior: P(0.89, 0.80, 0.64) },
  { group: 'antigravity', rank: 3, id: 'antigravity/gemini@argon', route: 'antigravity/gemini', name: 'argon', label: 'Gemini Argon (Pro plan)', cost: 1.2, prior: P(0.95, 0.91, 0.86), needsModel: /argon/i },
  { group: 'antigravity', rank: 2.5, id: 'antigravity/claude@sonnet', route: 'antigravity/claude', name: 'claude-sonnet-4-6', label: 'Claude Sonnet 4.6 in Antigravity', cost: 0.5, prior: P(0.92, 0.85, 0.73) },
  { group: 'antigravity', rank: 3.5, id: 'antigravity/claude@opus', route: 'antigravity/claude', name: 'claude-opus-4-6-thinking', label: 'Claude Opus 4.6 in Antigravity', cost: 1.5, prior: P(0.95, 0.90, 0.85) },
  // ChatGPT subscription through Codex: small, middle, top.
  { group: 'gpt', rank: 1, id: 'codex/gpt@luna', route: 'codex/gpt', name: 'gpt-6-luna', effort: 'low', label: 'GPT-6-Luna, low effort', cost: 0.25, prior: P(0.85, 0.68, 0.48) },
  { group: 'gpt', rank: 2, id: 'codex/gpt@sol', route: 'codex/gpt', name: 'gpt-6.1-sol', effort: 'medium', label: 'GPT-6.1-Sol, medium effort', cost: 1, prior: P(0.92, 0.85, 0.72) },
  { group: 'gpt', rank: 3, id: 'codex/gpt@astra', route: 'codex/gpt', name: 'gpt-6-astra', effort: 'high', label: 'GPT-6-Astra, high effort', cost: 4, prior: P(0.96, 0.92, 0.89) },
  // (2026-11-30) Uncensored (abliterated) models. Used ONLY for uncensored work: when the user asks for it, when a
  // normal AI refused, or when similar tasks were refused before (see sherlock-master). Graded and learned like the rest.
  { group: 'uncensored', rank: 1, uncensored: true, id: 'hermes/heretic@9b', route: 'hermes/heretic', name: 'heretic-hermes', label: 'Heretic 9B (this PC, uncensored)', cost: 0.01, prior: P(0.72, 0.55, 0.38) },
  { group: 'uncensored', rank: 1, uncensored: true, id: 'claude/heretic@9b', route: 'claude/heretic', name: 'heretic-claude', label: 'Heretic 9B (this PC, uncensored)', cost: 0.01, prior: P(0.70, 0.52, 0.35) },
  { group: 'uncensored', rank: 1, uncensored: true, id: 'codex/heretic@9b', route: 'codex/heretic', name: 'heretic-codex', label: 'Heretic 9B (this PC, uncensored)', cost: 0.01, prior: P(0.68, 0.50, 0.33) },
  // Kaggle Spy: only when it is already on (it is text only: no files, no commands).
  { group: 'uncensored', rank: 2, uncensored: true, id: 'kaggle/spy@best', route: 'kaggle/spy', name: '', label: 'Kaggle Spy (Qwen 27B, uncensored)', cost: 0.05, prior: P(0.86, 0.76, 0.60) },
];
const byId = Object.fromEntries(OPTIONS.map((o) => [o.id, o]));
const TOP_COST = 4; // what "always use the top model" would cost per 1,000 tokens

// Some tools get more out of the same model for some work.
// (2026-11-17) Sherlock master: coding goes first to Codex / DeepSeek, research and long reading to Hermes / Gemini.
// (2026-11-18) Hermes gets a head start on work and research: it learns skills and gets better over time.
// Coding still goes to Codex / Claude Code / Antigravity, which edit and run code better.
const FIT = { 'claude|code': 0.02, 'codex|code': 0.04, 'deepseek|code': 0.04, 'antigravity|code': 0.03, 'hermes|research': 0.11, 'hermes|work': 0.11, 'hermes|code': -0.04, 'deepseek|research': -0.02 };
// What the task needs, and which tool+model is better or worse at it. Only Claude Code on the
// Claude subscription has web search; through the Gemini bridge, OpenRouter or MiMo it has not.
const NEED_FIT = {
  web:   { 'antigravity/gemini': 0.04, 'antigravity/claude': 0.03, 'claude/claude': 0.05, 'codex/gpt': 0.03, 'hermes/gpt': 0.04, 'hermes/gemini': 0.04, 'hermes/openrouter': 0.02, 'claude/gemini': -0.06, 'codex/gemini': -0.06, 'claude/openrouter': -0.06, 'codex/openrouter': -0.06, 'claude/mimo': -0.12, 'codex/mimo': -0.12, 'hermes/mimo': -0.1 },
  edit:  { 'claude/*': 0.02, 'codex/*': 0.02, 'hermes/*': -0.03, 'kaggle/*': -0.4 },
  run:   { 'claude/*': 0.02, 'codex/*': 0.02, 'deepseek/*': -0.02, 'kaggle/*': -0.4 },
  big:   { 'claude/claude': 0.04, 'codex/gpt': 0.03, 'claude/gemini': -0.03, 'codex/gemini': -0.03, 'claude/openrouter': -0.05, 'codex/openrouter': -0.05, 'hermes/openrouter': -0.05, 'claude/mimo': -0.12, 'codex/mimo': -0.12, 'hermes/mimo': -0.12 },
  image: { 'claude/claude': 0.02, 'claude/gemini': 0.03, 'codex/gemini': 0.03, 'hermes/gemini': 0.03, 'claude/mimo': -0.2, 'codex/mimo': -0.2, 'hermes/mimo': -0.2 },
};
function needFit(route, needs = {}) {
  let fit = 0;
  for (const [need, on] of Object.entries(needs)) {
    if (!on || !NEED_FIT[need]) continue;
    const table = NEED_FIT[need];
    fit += table[route] ?? table[`${route.split('/')[0]}/*`] ?? 0;
  }
  return fit;
}
// How good the result must be, as a share of good results. Harder work asks for more.
const BAR = { easy: 0.75, medium: 0.80, hard: 0.85 };
// The lowest quality Sherlock will even try first. A weak first try is cheap because the grade
// catches it, but on hard work a weak model can make a mess, so the floor is higher.
const FLOOR = { easy: 0.50, medium: 0.55, hard: 0.70 };
// First guess of tokens per task (thousands), before Sherlock has measured. Codex sends long instructions every step.
const TOKENS_GUESS = { easy: 15, medium: 40, hard: 100 };
const TOOL_FACTOR = { claude: 1, codex: 4, hermes: 1, deepseek: 1.5, antigravity: 1.2, kaggle: 0.5 };
const PRIOR_WEIGHT = 3;  // the first guess counts like 3 earlier tasks
const EXPLORE = 0.15;    // (kept for reference; Thompson sampling below replaced the fixed 15% coin flip)
// (2026-11-18) Old results fade: each new result makes earlier ones count 2% less, so when a
// free model gets better or worse, Sherlock notices within a few dozen tasks.
const DECAY = 0.98;
// Thompson sampling: draw a "maybe this good" number for each choice from what Sherlock knows.
// Choices with few results get wide draws, so they get tried now and then; proven ones get narrow draws.
function gamma(k) {
  if (k < 1) return gamma(k + 1) * Math.pow(Math.random(), 1 / k);
  const d = k - 1 / 3; const c = 1 / Math.sqrt(9 * d);
  for (;;) {
    let x; let v;
    do { const u1 = Math.random() || 1e-9; const u2 = Math.random(); x = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2); v = 1 + c * x; } while (v <= 0);
    v = v * v * v; const u = Math.random();
    if (u < 1 - 0.0331 * x ** 4 || Math.log(u) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v;
  }
}
const betaDraw = (a, b) => { const x = gamma(Math.max(a, 0.05)); return x / (x + gamma(Math.max(b, 0.05))); };

function createLearner(file) {
  const read = () => { try { const d = JSON.parse(fs.readFileSync(file, 'utf8')); return { buckets: d.buckets || {}, totals: d.totals || { tasks: 0, tokens: 0, points: 0, topPoints: 0 } }; } catch { return { buckets: {}, totals: { tasks: 0, tokens: 0, points: 0, topPoints: 0 } }; } };
  const write = (d) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(d, null, 2), 'utf8'); };

  // advice = small nudges from the daily high-end advisor: [{ id, bucket ('code|hard' or '*'), bonus (-0.1..0.06), until }].
  // They only move the first guess, so real results still win after a few tasks.
  function estimate(data, bucket, o, kind, tier, needs, advice = []) {
    const s = data.buckets[bucket]?.[o.id] || { n: 0, good: 0, tokens: 0 };
    const harness = o.route.split('/')[0];
    const nudge = advice.filter((a) => a.id === o.id && (a.bucket === bucket || a.bucket === '*') && (!a.until || a.until > Date.now())).reduce((x, a) => x + Math.max(-0.1, Math.min(0.06, Number(a.bonus) || 0)), 0);
    const prior = Math.min(0.99, Math.max(0.01, o.prior[tier] + (FIT[`${harness}|${kind}`] || 0) + needFit(o.route, needs) + nudge));
    // The same model in another tool tells us something too: it counts half.
    let n = s.n; let good = s.good;
    for (const [id, x] of Object.entries(data.buckets[bucket] || {})) {
      if (id !== o.id && byId[id]?.label === o.label) { n += x.n * 0.5; good += x.good * 0.5; }
    }
    const quality = (good + prior * PRIOR_WEIGHT) / (n + PRIOR_WEIGHT);
    const kTokens = s.tokens ? s.tokens / 1000 : TOKENS_GUESS[tier] * (TOOL_FACTOR[harness] || 1);
    return { o, quality, kTokens, price: o.cost * kTokens, runs: s.n, seen: n, a: good + prior * PRIOR_WEIGHT, b: Math.max(0, n - good) + (1 - prior) * PRIOR_WEIGHT };
  }

  // The order to try, cheapest good-enough first. `routes` = routes that can run right now.
  // (2026-11-17) lastResort = option groups (like 'claude') kept OUT of the normal ladder. They are only
  // used when everything else was tried (see next()). Claude's weekly limit is nearly used, so it is the last step.
  // avoid = option ids the daily lessons marked as weak right now.
  // models = model ids a tool says it has now (only used for options with needsModel, like Argon).
  // uncensored = true: ONLY the uncensored options (and they are never used otherwise).
  function plan({ kind, tier, routes, isPrivate, highPriority = false, onlyRoute = '', needs = {}, lastResort = [], avoid = [], models = [], uncensored = false, advice = [] }) {
    const bucket = `${kind}|${tier}`;
    const data = read();
    let pool = OPTIONS.filter((o) => o.group !== 'mimo' && !!o.uncensored === !!uncensored && routes.includes(o.route) && (!onlyRoute || o.route === onlyRoute) && (!o.needsModel || models.some((m) => o.needsModel.test(m))));
    const reservePool = onlyRoute ? [] : pool.filter((o) => lastResort.includes(o.group) || avoid.includes(o.id));
    if (!onlyRoute && reservePool.length < pool.length) pool = pool.filter((o) => !reservePool.includes(o));
    const reserve = reservePool.map((o) => estimate(data, bucket, o, kind, tier, needs, advice)).sort((a, b) => a.o.cost - b.o.cost);
    const est = pool.map((o) => estimate(data, bucket, o, kind, tier, needs, advice));
    // A smaller model of the same family is never rated above its bigger sibling once that one has results.
    for (const e of est) {
      for (const x of est) {
        if (x.o.group === e.o.group && x.o.rank > e.o.rank && x.seen >= 2) e.quality = Math.min(e.quality, x.quality);
      }
    }
    const bar = BAR[tier] ?? 0.8;
    const floor = FLOOR[tier] ?? 0.55;
    // What a weak result would cost next: the cheapest clearly better choice that is good enough.
    const backupPrice = (e) => {
      const up = est.filter((x) => x !== e && x.quality > e.quality + 0.02);
      const ok = up.filter((x) => x.quality >= bar).sort((a, b) => a.price - b.price)[0];
      return (ok || up.sort((a, b) => b.quality - a.quality)[0])?.price || 0;
    };
    // Expected cost = its own price + the chance it is not good enough × the price of the next step.
    for (const e of est) e.expected = e.price + (1 - e.quality) * backupPrice(e);
    const tryable = est.filter((e) => e.quality >= floor).sort((a, b) => a.expected - b.expected || b.quality - a.quality);
    let first = tryable[0] || [...est].sort((a, b) => b.quality - a.quality)[0] || reserve[0];
    let explore = false;
    // Medium models lead ordinary tasks. Coding, advice, and system-improvement
    // jobs start at the top model tier; their remaining ladder provides fallbacks.
    // Uncensored work: the best-rated uncensored choice leads (Kaggle Spy when it is on and fits, else Heretic).
    if (first && uncensored) first = [...est].sort((a, b) => b.quality - a.quality || a.price - b.price)[0];
    else if (first && !onlyRoute) {
      const preferred = highPriority
        ? est.filter((e) => e.o.rank >= 3).sort((a, b) => b.o.rank - a.o.rank || b.quality - a.quality)
        : (est.filter((e) => e.o.rank >= 1.5 && e.o.rank < 3 && e.o.route.startsWith('hermes/')).length
          ? est.filter((e) => e.o.rank >= 1.5 && e.o.rank < 3 && e.o.route.startsWith('hermes/')).sort((a, b) => b.o.rank - a.o.rank || b.quality - a.quality)
          : est.filter((e) => e.o.rank >= 1.5 && e.o.rank < 3).sort((a, b) => b.quality - a.quality || a.price - b.price));
      if (preferred.length) { first = preferred[0]; explore = false; }
    }
    return { bucket, bar, floor, first, explore, all: est, reserve };
  }

  // After a weak result: the cheapest choice that is clearly better (another model family breaks ties).
  function next(p, tried) {
    const cur = p.all.find((e) => e.o.id === tried[tried.length - 1]);
    const left = p.all.filter((e) => !tried.includes(e.o.id));
    // If Hermes's first model fails, step through its remaining models from strongest
    // to weaker before considering the rest of the ladder.
    if (cur?.o.route.startsWith('hermes/')) {
      const strongerHermes = left.filter((e) => e.o.route.startsWith('hermes/') && e.o.rank < cur.o.rank)
        .sort((a, b) => a.o.rank - b.o.rank || b.quality - a.quality)[0];
      if (strongerHermes) return strongerHermes;
      const remainingHermes = left.filter((e) => e.o.route.startsWith('hermes/'))
        .sort((a, b) => b.o.rank - a.o.rank || b.quality - a.quality)[0];
      if (remainingHermes) return remainingHermes;
    }
    // Nothing normal is left: the last-resort steps (Claude) come now, cheapest first.
    if (!left.length) return (p.reserve || []).find((e) => !tried.includes(e.o.id));
    const fam = (e) => e.o.id.split('@')[0].split('/')[1];
    const same = (e) => (cur && fam(e) === fam(cur) ? 1 : 0);
    const better = left.filter((e) => e.quality > (cur?.quality ?? 0) + 0.02);
    const goodOnes = better.filter((e) => e.quality >= p.bar).sort((a, b) => a.price - b.price || same(a) - same(b) || b.quality - a.quality);
    if (goodOnes.length) return goodOnes[0];
    const pick = (better.length ? better : left).sort((a, b) => b.quality - a.quality)[0];
    // If the best normal step is still weak, a last-resort step may be better.
    const res = (p.reserve || []).find((e) => !tried.includes(e.o.id));
    return pick && pick.quality >= p.floor ? pick : (res || pick);
  }

  // Remember one result. quality 0..1, weight 1 (0.5 when nobody could check it).
  function record(bucket, optionId, { quality, weight = 1, tokens = 0 }) {
    const data = read();
    const b = data.buckets[bucket] || (data.buckets[bucket] = {});
    const s = b[optionId] || { n: 0, good: 0, tokens: 0, runs: 0 };
    s.n *= DECAY; s.good *= DECAY;
    s.n += weight; s.good += quality * weight; s.runs += 1;
    if (tokens > 0) s.tokens = s.tokens ? Math.round(s.tokens * 0.7 + tokens * 0.3) : tokens;
    b[optionId] = s;
    const o = byId[optionId];
    data.totals.tasks += 1; data.totals.tokens += tokens;
    data.totals.points += (o?.cost || 0) * tokens / 1000;
    data.totals.topPoints += TOP_COST * tokens / 1000;
    write(data);
  }
  // KP's 👍 / 👎 counts like two checked tasks.
  function feedback(bucket, optionId, good) {
    if (!byId[optionId]) return false;
    const data = read();
    const b = data.buckets[bucket] || (data.buckets[bucket] = {});
    const s = b[optionId] || { n: 0, good: 0, tokens: 0, runs: 0 };
    s.n += 2; if (good) s.good += 2;
    b[optionId] = s; write(data);
    return true;
  }

  function summary() {
    const data = read();
    const rows = [];
    for (const [bucket, opts] of Object.entries(data.buckets)) {
      const [kind, tier] = bucket === 'private' ? ['code', 'medium'] : bucket.split('|');
      for (const [id, s] of Object.entries(opts)) {
        if (!byId[id]) continue;
        const e = estimate(data, bucket, byId[id], kind, tier);
        rows.push({ bucket, id, label: `${byId[id].route} · ${byId[id].label}`, quality: e.quality, runs: s.runs, tokens: s.tokens });
      }
    }
    const t = data.totals;
    const saved = t.topPoints > 0 ? Math.round((1 - t.points / t.topPoints) * 100) : 0;
    return { rows, totals: t, savedPercent: saved };
  }

  return { plan, next, record, feedback, summary, OPTIONS, byId };
}

module.exports = { createLearner, OPTIONS, BAR, needFit };
