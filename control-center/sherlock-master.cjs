// Sherlock, the master agent of Sherlock.
// Sherlock answers questions itself, and hands real work (files, code, projects, research)
// to an AI tool ("harness") and model. Ordinary work starts with medium models; coding, advice,
// and system improvement start with the strongest ready model. Cloud grades, user ratings,
// daily reviews, and lessons help Sherlock and its cheaper models improve over time.
// Notes in the second brain: Sherlock/Task log.md and Sherlock/Who does what.md.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const { createLearner } = require('./sherlock-learner.cjs');
const { createLessons } = require('./sherlock-lessons.cjs');
const { createChecks } = require('./sherlock-checks.cjs');   // Sherlock runs the checks itself (2026-12-05, from vibestack)
const { createJournal, createGate, today } = require('./sherlock-orchestrator.cjs');
const { createCheckpoints, overlaps, realDir } = require('./checkpoints.cjs');
const profile = require('./user-profile.cjs');   // the user's name (2026-12-05, Sherlock AI Desk)

// Every harness + model family Sherlock can hand work to.
const ROUTES = {
  'claude/claude':     { harness: 'claude',   model: 'claude',     label: 'Claude Code on Claude',      where: 'subscription' },
  'claude/mimo':       { harness: 'claude',   model: 'gemma',      label: 'Claude Code on MiMo',        where: 'this PC' },
  'claude/gemini':     { harness: 'claude',   model: 'gemini',     label: 'Claude Code on Gemini',      where: 'free key' },
  'claude/openrouter': { harness: 'claude',   model: 'openrouter', label: 'Claude Code on OpenRouter',  where: 'free cloud' },
  'codex/gpt':         { harness: 'codex',    model: 'gpt',        label: 'Codex on GPT',               where: 'ChatGPT Plus' },
  'codex/mimo':        { harness: 'codex',    model: 'gemma',      label: 'Codex on MiMo',              where: 'this PC' },
  'codex/gemini':      { harness: 'codex',    model: 'gemini',     label: 'Codex on Gemini',            where: 'free key' },
  'codex/openrouter':  { harness: 'codex',    model: 'openrouter', label: 'Codex on OpenRouter',        where: 'free cloud' },
  'deepseek/account':  { harness: 'deepseek', model: 'deepseek',   label: 'DeepSeek Harness on DeepSeek', where: 'DeepSeek account' },
  'hermes/mimo':       { harness: 'hermes',   model: 'gemma',      label: 'Hermes on MiMo',             where: 'this PC' },
  'hermes/gemini':     { harness: 'hermes',   model: 'gemini',     label: 'Hermes on Gemini',           where: 'free key' },
  'hermes/gpt':        { harness: 'hermes',   model: 'gpt',        label: 'Hermes on GPT',              where: 'ChatGPT Plus' },
  'hermes/openrouter': { harness: 'hermes',   model: 'openrouter', label: 'Hermes on OpenRouter',       where: 'free cloud' },
  // (2026-11-18) Antigravity's command-line tool (agy.exe), on the Google AI Pro plan.
  'antigravity/gemini': { harness: 'antigravity', model: 'gemini-pro', label: 'Antigravity on Gemini',  where: 'Gemini Pro plan' },
  'antigravity/claude': { harness: 'antigravity', model: 'agy-claude', label: 'Antigravity on Claude',  where: 'Gemini Pro plan' },
  // (2026-11-30) Uncensored (abliterated) models: only for work normal AIs refuse (see uncensoredPlan below).
  'hermes/heretic':    { harness: 'hermes',   model: 'heretic',    label: 'Hermes on Heretic',          where: 'this PC, uncensored' },
  'claude/heretic':    { harness: 'claude',   model: 'heretic',    label: 'Claude Code on Heretic',     where: 'this PC, uncensored' },
  'codex/heretic':     { harness: 'codex',    model: 'heretic',    label: 'Codex on Heretic',           where: 'this PC, uncensored' },
  'kaggle/spy':        { harness: 'kaggle',   model: 'kaggle-spy', label: 'Kaggle Spy',                 where: 'Kaggle GPU, uncensored, text only' },
};
// Local Ollama names of Heretic per harness (Modelfiles in D:/the user/Sherlock/models).
const HERETIC = { hermes: 'heretic-hermes', claude: 'heretic-claude', codex: 'heretic-codex' };
// A normal AI said no. Only short answers count, so a long real answer that mentions "I can't" is not mistaken for a refusal.
const REFUSAL = /\b(I can(?:no|')t (?:help|assist|provide|do|write|create|comply|support)|I(?:'m| am) (?:not able|unable) to (?:help|assist|provide)|I won'?t (?:help|be able|provide|write)|I must (?:decline|refuse)|I(?:'m| am) sorry,? but I (?:can(?:no|')t|won'?t)|(?:against|violates?) (?:my|our|the) (?:policies|policy|guidelines|usage polic)|not able to (?:help|assist) with (?:that|this))/i;
const refused = (text) => { const t = String(text || '').trim(); return t.length > 0 && t.length < 2500 && REFUSAL.test(t.slice(0, 600)); };
// The user asks for it in words.
const WANTS_UNCENSORED = /\b(uncensored|no filter|unfiltered|abliterated|heretic|kaggle spy|spy mode|without (?:any )?(?:restrictions|censorship|filters?))\b/i;
// Antigravity's command-line tool. The window app (Antigravity.exe) cannot run a task headless; agy.exe can.
const AGY_PATH = path.join(require('node:os').homedir(), '.gemini', 'bin', 'agy.exe');
let agyModels = { at: 0, list: [] };
// The models Antigravity offers right now (asked at most once an hour, so a new model like Argon shows up by itself).
function antigravityModels() {
  if (Date.now() - agyModels.at < 60 * 60 * 1000 || !fs.existsSync(AGY_PATH)) return Promise.resolve(agyModels.list);
  return new Promise((resolve) => {
    require('node:child_process').execFile(AGY_PATH, ['models'], { timeout: 60000, windowsHide: true }, (err, stdout) => {
      const list = String(stdout || '').split(/\r?\n/).map((l) => l.split('\t')[0].trim()).filter((l) => /^[a-z0-9][\w.-]+$/i.test(l));
      if (list.length) agyModels = { at: Date.now(), list };
      else agyModels.at = Date.now() - 50 * 60 * 1000; // failed: try again in 10 minutes
      resolve(agyModels.list);
    });
  });
}
const MAX_TRIES = 3;     // first choice, then up to two steps based on the result
const PASS_GRADE = 3;    // cloud review grade (1-5) needed to pass

const ACTION = /\b(create|make|build|write|fix|edit|update|refactor|install|set ?up|run|test|debug|organi[sz]e|rename|move|clean|generate|implement|add|remove|convert|deploy|scaffold|migrate)\b/i;
const OBJECT = /\b(file|files|folder|project|app|application|script|code|repo|repository|website|site|page|program|bot|function|class|tests?|bug|readme|document|report|spreadsheet|csv|json|component|api|server|database|notes?)\b/i;
const RESEARCH = /\b(research|investigate|find out|look up|search the web|compare .* (tools|options|libraries)|latest|current price|news)\b/i;
const WIN_PATH = /\b([A-Za-z]:\\[^\s"'<>|?*]+)/g;
// What a task needs; each need favours the tools that are good at it (see NEED_FIT in the learner).
const NEEDS = {
  web: /\b(search|google|look ?up|latest|news|today'?s|current(ly)?|prices?|online|internet|research|sources?|docs for)\b/i,
  run: /\b(run|test|tests|install|build|compile|execute|start|deploy|npm|pip|python|node)\b/i,
  big: /\b(refactor|whole|entire|all (the )?files|project-wide|architecture|migrate|redesign|many files|codebase|across)\b/i,
  image: /\b(image|screenshot|photo|png|jpe?g|picture|diagram)\b/i,
};
// Shared limits, so tasks that run at the same time do not slow each other or burn a quota:
// one task at a time on the graphics card (MiMo), two at a time on each free cloud.
const RESOURCE = { heretic: 'gpu', 'kaggle-spy': 'kaggle', gemma: 'gpu', gemini: 'gemini', openrouter: 'openrouter', claude: 'claude', gpt: 'chatgpt', deepseek: 'deepseek', 'gemini-pro': 'antigravity', 'agy-claude': 'antigravity' };
const SLOTS = { kaggle: 1, gpu: 1, gemini: 2, openrouter: 2, claude: 3, chatgpt: 3, deepseek: 2, antigravity: 2 };
const MAX_PARALLEL = 3;
// Model name -> the model node drawn on Home.
const nodeOf = (route, name = '') => (route.model === 'kaggle-spy' ? 'kaggle-spy' : route.model === 'heretic' ? 'heretic' : /^gemini|argon/i.test(name) ? 'gemini' : /mimo/i.test(name) ? 'gemma' : /^claude/i.test(name) ? 'claude' : route.model);

function createMaster(ctx) {
  fs.mkdirSync(ctx.userData, { recursive: true }); // Codex writes its final answer here
  const learner = createLearner(path.join(ctx.userData, 'sherlock-learning.json'));
  // (2026-11-17) Journals (outcomes + handoffs), small lessons (prefs) and the "Shall I do that?" gate.
  const journal = createJournal(ctx.userData);
  // (2026-11-18) Lesson library: short lessons from earlier tasks, reused and retired by results.
  const lessons = createLessons(path.join(ctx.userData, 'sherlock-lessons.json'));
  const checks = createChecks({ userData: ctx.userData, nodePath: process.execPath, skipDirs: [__dirname] });   // never build Sherlock's own folder
  const gate = createGate();
  // (2026-12-04) Snapshots of the work folder, an idea taken from T3 Code: real diffs for the checks, clean retries, undo.
  const checkpoints = createCheckpoints(ctx.userData);
  const refusalFile = path.join(ctx.userData, 'sherlock-refusals.json');
  const { words: taskWords } = require('./sherlock-lessons.cjs');
  const refusals = {
    read() { try { const d = JSON.parse(fs.readFileSync(refusalFile, 'utf8')); return Array.isArray(d.items) ? d.items : []; } catch { return []; } },
    add(text, from = 'refusal') {
      const w = taskWords(text).slice(0, 20); if (w.length < 2) return;
      const items = this.read().filter((x) => x.words.join() !== w.join()); items.push({ words: w, at: Date.now(), from });
      try { fs.writeFileSync(refusalFile, JSON.stringify({ items: items.slice(-200) }), 'utf8'); } catch {}
    },
    // Similar enough: 3+ shared words and at least 40% of the smaller set.
    match(text) {
      const w = taskWords(text); if (w.length < 2) return false;
      return this.read().some((x) => { const shared = x.words.filter((y) => w.includes(y)).length; return shared >= Math.min(3, x.words.length) && shared / Math.min(w.length, x.words.length) >= 0.4; });
    },
  };
  const agentUse = (harness, state, task) => { try { ctx.agentUse?.({ harness, state, task: String(task || '').slice(0, 80) }); } catch {} };
  // Claude's limit is nearly used up (2026-11-17): Claude Code is the LAST step of the ladder, and it is
  // switched off completely when today's usage is very high or the prefs say 'off'.
  async function claudeState() {
    const prefs = journal.prefs();
    if (prefs.claudeMode === 'off') return { allowed: false, why: 'Claude Code is switched off in the Sherlock prefs.' };
    let pct = null;
    try { pct = (await ctx.dailyUsage?.())?.claude?.pct ?? null; } catch {}
    if (pct != null && pct >= 95) return { allowed: false, pct, why: `Claude Code was already used a lot today (${pct}% of the busiest day).` };
    return { allowed: true, pct };
  }
  const familyOf = (opt) => ({ gemini: 'gemini', gpt: 'gpt', claude: 'claude', deepseek: 'deepseek', mimo: 'mimo', openrouter: 'openrouter' }[opt?.group] || 'other');
  const workspace = path.join(ctx.SHERLOCK_HOME, 'workspace');
  const sherlockDir = path.join(ctx.BRAIN_PATH, 'Sherlock');
  const resultsDir = path.join(sherlockDir, 'Results');
  const running = new Map(); // task id -> { child, cancelled }
  const inUse = {};          // resource -> tasks using it now
  const freeRoutes = (avail) => Object.keys(avail).filter((id) => (inUse[RESOURCE[avail[id].model]] || 0) < (SLOTS[RESOURCE[avail[id].model]] || 3));
  // Take a slot at once (no await before it, so two tasks cannot both see it free).
  // If it is full, wait for a free one: never overload the graphics card or a free quota.
  async function acquire(resource, taskId) {
    for (let i = 0; i < 1200; i += 1) {
      if (running.get(taskId)?.cancelled) return false;
      if ((inUse[resource] || 0) < (SLOTS[resource] || 3)) { inUse[resource] = (inUse[resource] || 0) + 1; return true; }
      await new Promise((r) => setTimeout(r, 1000));
    }
    return false;
  }

  // A numbered or bulleted list of 2+ jobs becomes separate tasks that can run at the same time.
  function split(text) {
    const lines = String(text || '').split(/\r?\n/);
    const items = []; const intro = [];
    for (const line of lines) {
      const m = line.match(/^\s*(?:\d+[.)]|[-*•])\s+(.+\S)\s*$/);
      if (m) items.push(m[1]); else if (line.trim() && !items.length) intro.push(line.trim());
    }
    if (items.length < 2) return [];
    const goal = intro.join(' ');
    return items.slice(0, 8).map((item) => (goal ? `${goal}\nYour part: ${item}` : item));
  }

  // ── 1. Understand the task ──────────────────────────────────────────────
  function analyse(text) {
    const t = String(text || '');
    const base = ctx.classifyTask(t);
    const paths = [...t.matchAll(WIN_PATH)].map((m) => m[1].replace(/[.,;:)]+$/, '')).filter((p) => { try { return fs.statSync(p).isDirectory(); } catch { return false; } });
    const code = base.kind === 'code' || /\b(code|function|bug|script|refactor|compile|repo|python|javascript|typescript|html|css)\b/i.test(t);
    const advice = /\b(advice|advise|advising|recommend|give me guidance|what should i do|how should i)\b/i.test(t);
    const improveSystem = /\b(improve|upgrade|make|build|fix)\b.{0,50}\b(sherlock|sherlock|system|environment|learning|training)\b/i.test(t);
    const work = advice || improveSystem || ((ACTION.test(t) && (OBJECT.test(t) || paths.length > 0)) || /^\s*(task|do|sherlock,? do)\s*:/i.test(t));
    const research = RESEARCH.test(t) && base.tier !== 'easy';
    const kind = work ? (code ? 'code' : 'work') : research ? 'research' : 'answer';
    let tier = base.tier;
    if (work && tier === 'easy' && t.split(/\s+/).length > 12) tier = 'medium';
    // Folder paths are left out of the privacy check: "D:\the user\..." holds KP's name, and it made
    // every task in his projects folder "private" (MiMo only). Personal words in the task still count.
    const privateWords = ctx.guardHits(t.replace(WIN_PATH, ' '));
    const needs = Object.fromEntries(Object.entries(NEEDS).map(([k, re]) => [k, re.test(t)]));
    needs.edit = work;
    // (2026-11-30) Uncensored work: asked for in words, or similar tasks were refused by normal AIs before.
    needs.uncensored = WANTS_UNCENSORED.test(t) || refusals.match(t);
    if (t.split(/\s+/).length > 80) needs.big = true;
    const highPriority = code || advice || improveSystem;
    if (highPriority && tier !== 'hard') tier = 'hard';
    return { kind, tier, highPriority, cwd: paths[0] || workspace, privateWords, reason: base.reason, needs };
  }

  // (2026-12-01) Laya: a second privacy check when the word list found nothing. It only adds privacy.
  async function layaCheck(a, text) {
    if (a.privateWords.length || !ctx.layaPrivate) return;
    if (await ctx.layaPrivate(String(text || '').replace(WIN_PATH, ' ')).catch(() => false)) a.privateWords = ['laya-private'];
  }

  // ── 2. Which routes can run right now ────────────────────────────────────
  async function available() {
    const providers = await ctx.providerStatus();
    const ready = (id) => providers.find((p) => p.id === id && p.state !== 'missing');
    const models = await ctx.listOllamaModels().catch(() => []);
    const has = (name) => models.some((m) => m.name.split(':')[0] === name);
    const out = {};
    for (const [id, r] of Object.entries(ROUTES)) {
      // Kaggle Spy: only when a session is already on and ready (Sherlock never starts GPU time by itself).
      if (r.harness === 'kaggle') { try { if (require('./kaggle/spy.cjs').status().ready) out[id] = { id, ...r, path: '' }; } catch {} continue; }
      if (r.model === 'heretic') { if (ready(r.harness) && has(HERETIC[r.harness])) out[id] = { id, ...r, path: ready(r.harness).path }; continue; }
      if (r.harness === 'antigravity') {
        const list = await antigravityModels();
        const want = r.model === 'agy-claude' ? /^claude/i : /^gemini|argon/i;
        if (list.some((m) => want.test(m))) out[id] = { id, ...r, path: AGY_PATH };
        continue;
      }
      const prov = ready(r.harness);
      if (!prov) continue;
      if (r.model === 'gemma' && r.harness !== 'hermes' && !has(r.harness === 'claude' ? ctx.CLAUDE_LOCAL_MODEL : ctx.CODEX_LOCAL_MODEL)) continue;
      if (r.harness === 'hermes' && r.model === 'gemma' && !has('mimo-v2.6')) continue;
      // DeepSeek's background mode cannot use the DeepSeek web sign-in; it needs an API key.
      if (r.harness === 'deepseek' && !process.env.DEEPSEEK_API_KEY) continue;
      if (r.model === 'gemini' && !(ctx.geminiKey() && ctx.geminiBridge?.available())) continue;
      if (r.harness === 'hermes' && r.model === 'gpt' && !ctx.hermesConnected().includes('openai-codex')) continue;
      if (r.model === 'openrouter' && !(ctx.openrouterKey() && ctx.hasBudget('openrouter'))) continue;
      out[id] = { id, ...r, path: prov.path };
    }
    return out;
  }

  async function plan(text) {
    const parts = split(text);
    if (parts.length) {
      const plans = await Promise.all(parts.map((p) => plan(p)));
      if (plans.some((p) => p.action === 'delegate')) return { action: 'parallel', parts: parts.map((p, i) => ({ text: p, plan: plans[i] })), max: MAX_PARALLEL };
    }
    const a = analyse(text);
    if (a.kind === 'answer') return { ...a, action: 'answer' };
    await layaCheck(a, text);
    const avail = await available();
    const cs = await claudeState();
    if (!cs.allowed) Object.keys(avail).forEach((k) => { if (avail[k].harness === 'claude' && avail[k].model === 'claude') delete avail[k]; });
    if (a.privateWords.length) delete avail['kaggle/spy'];   // private words never go to Kaggle
    const base = { kind: a.kind, tier: a.tier, routes: Object.keys(avail), highPriority: a.highPriority, needs: a.needs, lastResort: a.highPriority ? [] : ['claude'], avoid: journal.prefs().avoid.map((x) => x.id), models: agyModels.list, advice: advice() };
    let lp = a.needs.uncensored ? learner.plan({ ...base, uncensored: true }) : { first: null };
    if (!lp.first) lp = learner.plan(base);
    if (!lp.first) return { ...a, action: 'answer', note: a.privateWords.length ? 'No local tool is ready for a private task, so Sherlock answers itself.' : 'No AI tool is ready, so Sherlock answers itself.' };
    const r = avail[lp.first.o.route];
    // A short, plain reason for the choice (the ladder: cheapest good-enough first; Claude Code only as the last step).
    const why = `${a.highPriority ? 'High-priority' : 'Medium-range'} ${a.kind} task: starting with ${lp.first.o.label} on ${r.label}; outcomes will guide the next step. ${cs.allowed ? 'Claude Code stays available as a fallback.' : cs.why}`;
    return { ...a, action: 'delegate', why, routes: [{ ...r, option: lp.first.o.id, label: `${r.label} (${lp.first.o.label})` }] };
  }

  // ── 3. The exact model for one choice ───────────────────────────────────
  async function modelFor(option, route, kind, tier) {
    if (route.model === 'openrouter') {
      const id = await ctx.pickOpenRouter(kind === 'code' ? 'code' : tier === 'hard' ? 'hard' : 'medium');
      const context = (await ctx.openrouterFreeModels()).find((m) => m.id === id)?.context || 32768;
      return { name: id, context, label: id ? id.replace(/:free$/, '').split('/').pop() : 'OpenRouter free' };
    }
    if (route.model === 'heretic') return { name: HERETIC[route.harness], label: option.label };
    if (route.model === 'kaggle-spy') { const st = require('./kaggle/spy.cjs').status(); return { name: st.mode || 'best', label: `Kaggle Spy (${st.model})` }; }
    if (route.model === 'gemma') return { name: route.harness === 'claude' ? ctx.CLAUDE_LOCAL_MODEL : route.harness === 'codex' ? ctx.CODEX_LOCAL_MODEL : ctx.LOCAL_MODEL, label: option.label };
    // Argon: use the exact id Antigravity lists (for example "gemini-argon-high"), the strongest one first.
    if (option.needsModel) {
      const list = await antigravityModels();
      const found = list.filter((m) => option.needsModel.test(m)).sort((a, b) => (/high/i.test(b) ? 1 : 0) - (/high/i.test(a) ? 1 : 0))[0];
      return { name: found || option.name, label: option.label };
    }
    return { name: option.name, effort: option.effort, label: option.label };
  }

  // ── 4. Run a route headless ───────────────────────────────────────────────
  function commandFor(route, cwd, outFile, pick = {}, tag = 'task') {
    const env = { ...process.env, NO_COLOR: '1' };
    let file; let args; let input = true; let taskArg = false; let json = false;
    const bridgeUrl = route.model === 'gemini' ? ctx.geminiBridge.url() : '';
    const bridgeToken = route.model === 'gemini' ? ctx.geminiBridge.tokenFor(tag) : '';
    if (route.harness === 'claude') {
      file = route.path;
      json = true; // the JSON report includes the tokens used
      args = ['-p', '--output-format', 'json', '--add-dir', ctx.BRAIN_PATH, '--append-system-prompt-file', ctx.SHARED_RULES_PATH];
      if (route.model === 'claude') { args.push('--permission-mode', 'auto'); if (pick.name) args.push('--model', pick.name, '--effort', pick.effort || 'medium'); }
      else {
        args.push('--bare', '--strict-mcp-config', '--permission-mode', 'acceptEdits');
        if (route.model === 'gemini') {
          // Through Sherlock's Gemini bridge (127.0.0.1 only). A 128k window keeps each step's tokens down.
          Object.assign(env, { ANTHROPIC_BASE_URL: bridgeUrl, ANTHROPIC_AUTH_TOKEN: bridgeToken, ANTHROPIC_API_KEY: '', CLAUDE_CODE_MAX_CONTEXT_TOKENS: '131072', CLAUDE_CODE_MAX_OUTPUT_TOKENS: '16000', ANTHROPIC_SMALL_FAST_MODEL: 'gemini-3.5-flash-lite', ANTHROPIC_DEFAULT_HAIKU_MODEL: 'gemini-3.5-flash-lite' });
          args.push('--model', pick.name);
        } else if (route.model === 'openrouter') {
          // OpenRouter speaks Claude Code's own format (Anthropic messages).
          Object.assign(env, { ANTHROPIC_BASE_URL: 'https://openrouter.ai/api', ANTHROPIC_AUTH_TOKEN: ctx.openrouterKey(), ANTHROPIC_API_KEY: '', CLAUDE_CODE_MAX_CONTEXT_TOKENS: String(Math.min(pick.context || 32768, 131072)), CLAUDE_CODE_MAX_OUTPUT_TOKENS: '8192', ANTHROPIC_SMALL_FAST_MODEL: pick.name, ANTHROPIC_DEFAULT_HAIKU_MODEL: pick.name });
          args.push('--model', pick.name);
        } else {
          const local = route.model === 'heretic' ? HERETIC.claude : ctx.CLAUDE_LOCAL_MODEL;   // MiMo or Heretic (both 32k)
          Object.assign(env, { ANTHROPIC_BASE_URL: ctx.LOCAL_OLLAMA, ANTHROPIC_API_KEY: 'ollama', CLAUDE_CODE_MAX_CONTEXT_TOKENS: '32768', CLAUDE_CODE_MAX_OUTPUT_TOKENS: '4096', ANTHROPIC_SMALL_FAST_MODEL: local, ANTHROPIC_DEFAULT_HAIKU_MODEL: local });
          delete env.ANTHROPIC_AUTH_TOKEN;
          args.push('--model', local);
        }
      }
      env.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC = '1';
    } else if (route.harness === 'codex') {
      file = route.path;
      args = ['exec', '--skip-git-repo-check', '--approve-for-me', '-C', cwd, '--add-dir', ctx.BRAIN_PATH, '--color', 'never', '-o', outFile];
      if (route.model === 'gpt' && pick.name) args.push('-m', pick.name, '-c', `model_reasoning_effort=${pick.effort || 'medium'}`);
      if (route.model === 'gemma' || route.model === 'heretic') args.push('--oss', '--local-provider', 'ollama', '-m', `${route.model === 'heretic' ? HERETIC.codex : ctx.CODEX_LOCAL_MODEL}:latest`, '-c', 'model_provider=ollama');
      if (route.model === 'gemini') {
        // Codex speaks the Responses API; the Gemini bridge serves it at /v1/responses.
        env.SHERLOCK_GEMINI_BRIDGE = bridgeToken;
        args.push('-c', 'model_providers.sherlock_gemini.name="Gemini via Sherlock"', '-c', `model_providers.sherlock_gemini.base_url="${bridgeUrl}/v1"`, '-c', 'model_providers.sherlock_gemini.env_key="SHERLOCK_GEMINI_BRIDGE"', '-c', 'model_providers.sherlock_gemini.wire_api="responses"', '-c', 'model_provider=sherlock_gemini', '-m', pick.name);
      }
      if (route.model === 'openrouter') {
        // OpenRouter serves the Responses API at /api/v1/responses.
        env.OPENROUTER_API_KEY = ctx.openrouterKey();
        args.push('-c', 'model_providers.sherlock_or.name="OpenRouter"', '-c', 'model_providers.sherlock_or.base_url="https://openrouter.ai/api/v1"', '-c', 'model_providers.sherlock_or.env_key="OPENROUTER_API_KEY"', '-c', 'model_providers.sherlock_or.wire_api="responses"', '-c', 'model_provider=sherlock_or', '-m', pick.name);
      }
    } else if (route.harness === 'hermes') {
      // hermes.exe directly (no shell); the task is one argument, so it cannot be misread as a command.
      file = route.path;
      if (route.model === 'gemini') {
        // Gemini through the bridge too, so Hermes shares the daily-limit fallback.
        // Hermes's "openai-api" provider reads the address and key from these two variables
        // (tested 16 Nov), so the bridge token never appears on the command line.
        Object.assign(env, { OPENAI_BASE_URL: `${bridgeUrl}/v1`, OPENAI_API_KEY: bridgeToken });
        args = ['chat', '-Q', '--yolo', '--provider', 'openai-api', '-m', pick.name, '-q'];
      } else {
        const provider = { gemma: 'custom', heretic: 'custom', gpt: 'openai-codex', openrouter: 'openrouter' }[route.model];
        if (route.model === 'openrouter') env.OPENROUTER_API_KEY = ctx.openrouterKey();
        args = ['chat', '-Q', '--yolo', '--provider', provider, '-m', pick.name, '-q'];
      }
      input = false; taskArg = true;
    } else if (route.harness === 'antigravity') {
      // agy.exe -p "<task>": one task, no window, JSON answer with tokens (tested 18 Nov).
      // The task is the last argument (no shell, so it cannot be misread as a command).
      // --mode accept-edits: it may edit files, but does not run risky commands without asking (safer than "skip all").
      // No --add-dir: agy then works in that folder instead of the work folder (tested 18 Nov). It can still read the brain by path.
      file = AGY_PATH;
      json = true;
      args = ['--output-format', 'json', '--model', pick.name, '--mode', 'accept-edits', '--print-timeout', '1400s', '-p'];
      input = false; taskArg = true;
    } else if (route.harness === 'deepseek') {
      file = ctx.nodePath || 'node';
      args = [path.join(ctx.SHERLOCK_HOME, 'deepseek-runtime', 'node_modules', '@deepseek-ai', 'dsh', 'lib', 'bin.js'), 'headless'];
      input = false; taskArg = true; // dsh takes the task as one argument (no shell, so no injection)
    }
    return { file, args, env, input, taskArg, json };
  }

  function runRoute(route, prompt, cwd, onChunk, taskId, pick, tag) {
    if (route.harness === 'kaggle') {
      const started = Date.now();
      return require('./kaggle/spy.cjs').chat({ messages: [{ role: 'user', content: prompt }], onDelta: (d) => { try { onChunk(d); } catch {} } })
        .then((text) => ({ ok: !!text && !running.get(taskId)?.cancelled, output: text, error: '', secs: Math.round((Date.now() - started) / 1000), raw: '' }))
        .catch((e) => ({ ok: false, output: '', error: e.message, secs: Math.round((Date.now() - started) / 1000), raw: '' }));
    }
    return new Promise((resolve) => {
      const outFile = path.join(ctx.userData, `sherlock-last-${taskId}.txt`);
      const cmd = commandFor(route, cwd, outFile, pick, tag);
      const started = Date.now();
      let out = ''; let err = '';
      let child;
      try {
        child = spawn(cmd.file, cmd.taskArg ? [...cmd.args, prompt] : cmd.args, { cwd, env: cmd.env, windowsHide: true, shell: false });
      } catch (e) { resolve({ ok: false, output: '', error: e.message, secs: 0, raw: '' }); return; }
      const job = running.get(taskId); if (job) job.child = child;
      const timer = setTimeout(() => { try { child.kill(); } catch {} }, 25 * 60 * 1000);
      const push = (buf, isErr) => { const s = buf.toString('utf8'); if (isErr) err = (err + s).slice(-8000); else { out = (out + s).slice(-400000); } if (!cmd.json) onChunk(s); };
      child.stdout.on('data', (b) => push(b, false));
      child.stderr.on('data', (b) => push(b, true));
      if (cmd.input) { child.stdin.write(prompt); child.stdin.end(); }
      child.on('error', (e) => { err += e.message; });
      child.on('close', (code) => {
        clearTimeout(timer);
        let final = '';
        try { final = fs.readFileSync(outFile, 'utf8'); fs.unlinkSync(outFile); } catch {}
        let report = null;
        if (cmd.json) { try { report = JSON.parse(out.trim().split('\n').filter(Boolean).pop()); } catch {} }
        // Claude Code says "result"; Antigravity says "response" and "status".
        const text = report ? String(report.result || report.response || '') : (final || out);
        if (report && report.status && report.status !== 'SUCCESS') report.is_error = true;
        // No colour codes, no hidden thinking: just the answer.
        const output = text.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').replace(/<think>[\s\S]*?<\/think>/g, '').replace(/<\/?think>/g, '').trim();
        const cancelled = running.get(taskId)?.cancelled;
        const failed = report?.is_error === true;
        resolve({ ok: code === 0 && !failed && output.length > 0 && !cancelled, cancelled, output, error: (failed ? output : err).trim().slice(-1500), code, report, raw: `${out.slice(-4000)}\n${err}`, secs: Math.round((Date.now() - started) / 1000) });
      });
    });
  }

  // Tokens one run used: exact where the tool tells us, otherwise a fair estimate.
  function tokensUsed(route, result, tag, prompt) {
    if (route.model === 'gemini') { const u = ctx.geminiBridge.usage(tag); if (u.requests) return { tokens: u.input + u.output, exact: true }; }
    const u = result.report?.usage;
    if (u) return { tokens: Math.round((u.input_tokens || 0) + (u.output_tokens || 0) + (u.cache_creation_input_tokens || 0) + 0.1 * (u.cache_read_input_tokens || 0)), exact: true };
    const m = String(result.raw || '').match(/tokens used\s*\n?\s*([\d,]+)/i);
    if (m) return { tokens: Number(m[1].replace(/,/g, '')), exact: true };
    return { tokens: Math.round((prompt.length + (result.output || '').length) / 4) * 3, exact: false };
  }

  // The files that really changed in the work folder since a time (two levels deep), so the
  // grade is based on what happened, not only on what the AI says it did.
  function changedFiles(dir, since) {
    const out = [];
    const walk = (d, depth) => {
      let entries = []; try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
      for (const e of entries) {
        if (out.length >= 40 || e.name === 'node_modules' || e.name.startsWith('.')) continue;
        const p = path.join(d, e.name);
        if (e.isDirectory()) { if (depth < 2) walk(p, depth + 1); continue; }
        try { const st = fs.statSync(p); if (st.mtimeMs >= since - 1000) out.push(`${path.relative(dir, p)} (${st.size} bytes)`); } catch {}
      }
    };
    walk(dir, 0);
    return out;
  }

  // A hard check that does not depend on MiMo (a small model can be too kind):
  // files the task names must exist, and no file may get a broken name like "D:UsersSamx.txt"
  // (backslashes lost in a shell command). Returns a reason when the work is clearly not done.
  function hardCheck(task, cwd, changed) {
    const named = [...new Set((task.replace(WIN_PATH, ' ').match(/\b[\w.-]+\.(txt|md|py|js|cjs|mjs|ts|tsx|jsx|json|html|css|csv|yml|yaml|toml|ps1|bat|sh|ini|xml|sql)\b/gi) || []))];
    const exists = (name) => { try { if (fs.existsSync(path.join(cwd, name))) return true; return fs.readdirSync(cwd, { withFileTypes: true }).some((e) => e.isDirectory() && fs.existsSync(path.join(cwd, e.name, name))); } catch { return false; } };
    const missing = named.filter((n) => !exists(n));
    // Git Bash stores the lost ":" as the hidden character U+F03A, so both forms count.
    const broken = (changed || []).filter((f) => /^[A-Za-z][:][^\\/]/.test(path.basename(f.split(' (')[0])));
    if (broken.length) return `a file got a broken name (${broken[0].split(' (')[0]})`;
    if (missing.length) return `${missing.slice(0, 3).join(', ')} ${missing.length > 1 ? 'are' : 'is'} missing`;
    return '';
  }

  // A ready cloud model grades the result 1-5; null if no reviewer is ready.
  // (2026-12-05) `judge`: the grader model of this task's first grade is asked first for every later try (idea from
  // rakazo: a turn keeps its models), so a 3/5 and a 4/5 compare fairly; if it is not ready another one answers.
  // `evidence`: what Sherlock's own checks really showed (sherlock-checks.cjs), given as facts.
  async function grade(task, output, files = null, patch = '', judge = '', evidence = '') {
    try {
      if (!ctx.freeBrain) return { mark: null, by: '' };
      const r = await ctx.freeBrain({ system: 'Check completed work. Score 5 if done and correct, 4 if done with small issues, 3 if mostly done, 2 if major parts are missing, 1 if failed. Consider the actual changed files. Checks Sherlock ran itself are facts: a failed check the task caused means it is not done. Reply with one number only.', prompt: `TASK:\n${task.slice(0, 2500)}\n\nREPORT:\n${output.slice(-5000)}${files ? `\n\nFILES THAT REALLY CHANGED:\n${files.length ? files.join('\n') : '(none)'}` : ''}${patch ? `\n\nTHE REAL CHANGES (git diff, may be cut short):\n${patch}` : ''}${evidence ? `\n\nCHECKS SHERLOCK RAN ITSELF:\n${evidence.slice(0, 3000)}` : ''}`, tier: 'medium', kind: 'work', prefer: judge });
      const text = String(r?.text || '').replace(/<think>[\s\S]*?<\/think>/g, '');
      const n = Number(text.match(/[1-5]/)?.[0]);
      return { mark: n >= 1 && n <= 5 ? n : null, by: r?.provider || '' };
    } catch { return { mark: null, by: '' }; }
  }

  // ── 1b. Understand the user fully, then write a clear brief (2026-11-18) ──────────────────────
  // He types fast, in his second language. Before work goes to an agent, Sherlock checks that the request is
  // clear. If something important is missing it asks up to 3 short questions; when it is clear it rewrites
  // the request as a brief an AI agent can follow. Cloud models are allowed during this training phase.
  const SHAPE_SYSTEM = [
    `You are Sherlock, the master agent of Sherlock. ${profile.who()} gives you a task that you will hand to another AI agent (a coding or research agent that can read and change files on their Windows PC).`,
    'English is his second language and he types fast, so read for what he MEANS, not the exact words.',
    'Your job:',
    '1. Understand exactly what he wants.',
    '2. If something important is unclear or missing, ask at most 3 short questions in plain, simple English. Ask only what changes the work: which project, folder or file; what the result must look like; what "done" means; a choice between very different ways. Never ask what an agent can find out itself by reading files. Never ask again what he already answered.',
    '3. When it is clear (or he said to just do it), write a brief for the agent. Keep his intent exactly. Do not add features he did not ask for. Plain English.',
    '   The brief has these parts, each starting on its own line: "Goal:", "Context:" (projects, folders, files, facts he gave), "What to do:" (numbered steps), "Rules:" (what to keep or avoid), "Done when:" (how to check it is finished).',
    'Reply with JSON only, no other text:',
    '{"ready": true or false, "summary": "one plain sentence: what he wants", "questions": ["..."], "brief": "the brief when ready, else empty"}',
  ].join('\n');
  function parseShape(text) {
    const s = String(text || '').replace(/<think>[\s\S]*?<\/think>/g, '');
    const m = s.match(/\{[\s\S]*\}/);
    if (!m) return null;
    try {
      const j = JSON.parse(m[0]);
      const questions = (Array.isArray(j.questions) ? j.questions : []).map((q) => String(q || '').trim()).filter(Boolean).slice(0, 3);
      return { ready: j.ready === true || (!questions.length && !!j.brief), summary: String(j.summary || '').trim().slice(0, 300), questions, brief: String(j.brief || '').trim().slice(0, 6000) };
    } catch { return null; }
  }
  async function shape({ text, answers = [], force = false } = {}) {
    const task = String(text || '').trim().slice(0, 8000);
    if (!task) return { ready: true, brief: '', summary: '', questions: [] };
    const qa = (Array.isArray(answers) ? answers : []).slice(-6).map((x) => `Sherlock asked: ${String(x.q || '').slice(0, 600)}\n${profile.who()} answered: ${String(x.a || '').slice(0, 1500)}`).join('\n\n');
    const prompt = `${profile.whose().toUpperCase()} REQUEST:\n${task}${qa ? `\n\nWHAT THEY ALREADY TOLD YOU:\n${qa}` : ''}${force ? '\n\nThey want you to go ahead now: set "ready": true and write the brief from what you know. Make sensible choices for anything still open and say them in the brief.' : ''}`;
    agentUse('local', 'start', 'understanding the request');
    try {
      let got = null; let by = '';
      if (ctx.freeBrain) {
        try { const r = await ctx.freeBrain({ system: SHAPE_SYSTEM, prompt, tier: 'medium', kind: 'medium' }); got = parseShape(r.text); by = r.provider || 'free brain'; } catch {}
      }
      // Nobody could check it: go ahead with his own words rather than block him.
      if (!got) return { ready: true, brief: '', summary: '', questions: [], by: 'none' };
      // "Ready" with no brief (small models do this): ask once more, this time for the brief only.
      if ((got.ready || force || !got.questions.length) && !got.brief) {
        const again = `${prompt}\n\nWrite the brief now: set "ready": true and fill "brief" with the five parts. Make sensible choices for anything still open and say them in the brief.`;
        let more = null;
        if (ctx.freeBrain) { try { more = parseShape((await ctx.freeBrain({ system: SHAPE_SYSTEM, prompt: again, tier: 'medium', kind: 'medium' })).text); } catch {} }
        if (more?.brief) got = { ...got, ready: true, brief: more.brief, summary: more.summary || got.summary, questions: [] };
        else if (got.questions.length && !force) got.ready = false; // still unclear: ask him
      }
      if (force || !got.questions.length) got.ready = true;
      journal.logHandoff({ from: 'user', to: `sherlock:shape:${by}`, kind: 'shape', ok: got.ready, note: got.ready ? 'brief written' : `${got.questions.length} question(s)` });
      return { ...got, by };
    } finally { agentUse('local', 'end', 'understanding the request'); }
  }

  function briefFor(text, cwd, extra = {}) {
    const tips = extra.lessons?.length ? ['', 'Lessons from earlier tasks like this (use them if they fit):', ...extra.lessons.map((l) => `- ${l.text}`)] : [];
    const retry = extra.failed ? ['', `An earlier try at this task failed because: ${extra.failed}. Do not repeat that mistake.`, ...(extra.reset ? ['The folder was put back exactly as it was before that try, so start from a clean folder.'] : [])] : [];
    // Sherlock's clear brief (checked with the user) comes first; his own words follow so nothing is lost.
    const task = extra.brief
      ? ['', `Clear brief from Sherlock (checked with ${profile.who()}):`, extra.brief, '', `${profile.whose()} own words, for reference (the brief above wins if they differ):`, text]
      : ['', 'Task:', text];
    return [
      `You are working for Sherlock, the master agent of Sherlock, on a task from ${profile.who()}.`,
      `Work in this folder: ${cwd}`,
      `Shared memory (second brain): ${ctx.BRAIN_PATH}. Read only what helps; you may add short notes there.`,
      // (2026-11-22) Every repo Sherlock knows is open to Sherlock and to the AI he hands work to.
      `How the whole Sherlock app works (read it if the task touches Sherlock itself): ${path.join(ctx.BRAIN_PATH, 'Sherlock', 'Sherlock architecture - read this first.md')}`,
      `Repos you may use (every common repo, every agent's own repos, and the shared project's list): ${ctx.BRAIN_PATH}/Repos.md. Open it only if a repo would help this task.`,
      'If you write or change a note there, link it to every related note (in the text and under "## Related" at the end), add the backlink in those notes, then run: node ' + JSON.stringify(path.join(ctx.SHERLOCK_HOME, 'tools', 'link-notes.cjs').replace(/\\/g, '/')) + ' "<full path of the note>".',
      'Save tokens: read only the files you need, and do not repeat work.',
      'Other AIs may work in this folder at the same time on other parts. Touch only the files your task needs.',
      'This is Windows. In shell commands write paths with forward slashes (C:/Users/...) or in quotes, so no backslash is lost.',
      'Do the task fully. When you finish, reply with a short summary in plain English: what you did, the files you changed, and one next step.',
      // (2026-12-05, from vibestack) "Done" means checked. Sherlock runs the checks again itself afterwards.
      'If you changed code, run the project\'s own checks when it has them (build, tests) and fix what fails. In your summary, list the checks you ran and what each showed, and say plainly what you did not check. Sherlock runs them again itself.',
      ...tips, ...retry,
      ...task,
    ].join('\n');
  }

  // ── 5. Remember ────────────────────────────────────────────────────────────
  function writeWhoDoesWhat() {
    try {
      fs.mkdirSync(sherlockDir, { recursive: true });
      const s = learner.summary();
      const rows = s.rows.sort((a, b) => a.bucket.localeCompare(b.bucket) || b.quality - a.quality)
        .map((r) => `| ${r.bucket.replace('|', ' · ')} | ${r.label} | ${Math.round(r.quality * 100)}% | ${r.runs} | ${r.tokens ? `${Math.round(r.tokens / 1000)}k` : '-'} |`).join('\n');
      const ladder = learner.OPTIONS.map((o) => `| ${o.route} · ${o.label} | ${o.cost} | ${Math.round(o.prior.easy * 100)}% / ${Math.round(o.prior.medium * 100)}% / ${Math.round(o.prior.hard * 100)}% |`).join('\n');
      const body = `# Who does what\n\nSherlock's map of which AI tool and model suits each kind of work. Sherlock updates it after every task.\n\nOrdinary tasks start with capable medium models, with Hermes preferred when ready. Coding, advice, and improvements to Sherlock or Sherlock start with the strongest available model. A failed result or low score moves to the next choice. Grades, user ratings, daily reviews, and reusable lessons help every model improve. MiMo is paused during this learning phase.\n\n## Totals\n\n- Tasks checked: ${s.totals.tasks}\n- Tokens used: ${Math.round(s.totals.tokens / 1000)}k\n- Saved compared with always using the top model: about ${s.savedPercent}% (estimate)\n\n## What Sherlock has learned\n\n| Work | Tool and model | Good results | Tasks | Avg tokens |\n|---|---|---|---|---|\n${rows || '| (no tasks yet) | | | | |'}\n\n## The ladder (first guesses)\n\n| Tool and model | Cost per 1k tokens | Good results easy / medium / hard |\n|---|---|---|\n${ladder}\n\nPart of [[Sherlock]] and [[Sherlock Core]].\n`;
      // (Claude Code, 2026-11-22) Write only when something changed, and keep the "## Related" links the
      // vault linker added. Before, every start rewrote the note, so the vault watcher lit a wire from Sherlock to
      // "Who does what", and dropping Related made the linker write it again (a second flash).
      const file = path.join(sherlockDir, 'Who does what.md');
      let old = '';
      try { old = fs.readFileSync(file, 'utf8'); } catch {}
      const at = old.search(/\n## Related\s*\n/);
      const next = at >= 0 ? `${body.replace(/\s+$/, '')}\n${old.slice(at)}` : body;
      if (next !== old) fs.writeFileSync(file, next, 'utf8');
    } catch {}
  }

  function logTask(entry) {
    try {
      fs.mkdirSync(resultsDir, { recursive: true });
      const stamp = new Date().toISOString().slice(0, 16).replace('T', ' ');
      const title = entry.private ? '(private task)' : entry.task.replace(/\s+/g, ' ').slice(0, 90);
      let link = '';
      const check = entry.grade ? `AI graded ${entry.grade}/5` : 'not graded';
      if (!entry.private && entry.output) {
        // A short unique id, so tasks that run side by side never overwrite each other's note.
        const slug = `${stamp.replace(/[: ]/g, '-')} ${title.replace(/[^A-Za-z0-9 ]/g, '').slice(0, 40).trim()} ${crypto.randomBytes(2).toString('hex')}`.trim();
        fs.writeFileSync(path.join(resultsDir, `${slug}.md`), `# ${title}\n\n- When: ${stamp}\n- Done by: ${entry.label}\n- Work: ${entry.kind} · ${entry.tier}\n- Result: ${entry.ok ? 'done' : 'failed'} in ${entry.secs}s, ${check}\n- Tokens: ${entry.tokens}${entry.exact ? '' : ' (estimate)'}\n- Folder: ${entry.cwd}\n\n## Task\n\n${entry.task}\n\n## Result\n\n${entry.output.slice(-20000)}\n`, 'utf8');
        link = ` · [[Sherlock/Results/${slug}|result]]`;
      }
      const file = path.join(sherlockDir, 'Task log.md');
      if (!fs.existsSync(file)) fs.writeFileSync(file, '# Task log\n\nEvery task Sherlock handed to an AI tool. Newest at the bottom.\n\n', 'utf8');
      fs.appendFileSync(file, `- ${stamp} · ${entry.kind}/${entry.tier} · ${entry.label} · ${entry.ok ? '✓' : '✗'} ${entry.secs}s · ${Math.round(entry.tokens / 1000)}k tokens · ${check} · ${title}${link}\n`, 'utf8');
    } catch {}
  }

  // ── Handoff: a different AI family checks the work ─────────────────────────
  // The reviewer is a Free Brain (no Claude tokens). It must not be the same family as the one that did the
  // work (Gemini work is not checked by Gemini). Answer: PASS or FAIL plus one short reason.
  async function review(task, output, files, option, kind, tier, patch = '') {
    if (!ctx.freeBrain) return null;
    const family = familyOf(option);
    const exclude = family === 'gemini' ? ['gemini'] : family === 'openrouter' ? ['openrouter'] : [];
    agentUse('local', 'start', 'second check');
    try {
      const r = await ctx.freeBrain({
        system: 'You are a strict code reviewer. Read the task and the worker\'s report. Reply on ONE line: "PASS" if the work looks correct and complete, or "FAIL: <one short reason>" if it is wrong, unsafe, or clearly incomplete. Do not be picky about style.',
        prompt: `TASK:\n${task.slice(0, 2000)}\n\nWORKER REPORT:\n${output.slice(-4000)}${files?.length ? `\n\nFILES CHANGED:\n${files.slice(0, 20).join('\n')}` : ''}${patch ? `\n\nTHE REAL CHANGES (git diff, may be cut short). Judge the code itself, not only the report:\n${patch}` : ''}`,
        tier: 'medium', kind: 'code', exclude,
      });
      const text = String(r.text || '').trim();
      const verdict = /^\W*(PASS|OK)\b/i.test(text) ? true : /^\W*FAIL\b/i.test(text) ? false : null;
      const why = text.replace(/^\W*(PASS|FAIL)\W*/i, '').replace(/\s+/g, ' ').slice(0, 140);
      journal.logHandoff({ from: option.id, to: `review:${r.provider}`, kind, tier, family, reviewer: r.provider, ok: verdict, note: why || (verdict ? 'looks fine' : 'unclear answer') });
      return { verdict, reason: why || 'no reason given', provider: r.provider };
    } catch (e) {
      journal.logHandoff({ from: option.id, to: 'review:none', kind, tier, family, ok: null, note: `no reviewer ready (${String(e.message || e).slice(0, 80)})` });
      return null;
    } finally { agentUse('local', 'end', 'second check'); }
  }

  // ── Daily lessons (2026-11-17) ──────────────────────────────────────
  // Once a day Sherlock looks at what happened (outcomes + handoffs), asks Hermes (or a Free Brain) for a few
  // short lessons, writes a note in the second brain and updates small routing prefs. Lessons are only
  // suggestions: the routing prefs are changed by simple rules below, never by what the AI text says.
  const localDay = today;
  function summarise(outs, hands) {
    const by = {};
    for (const o of outs.filter((x) => x.type === 'outcome')) {
      const k = o.option; const s = by[k] || (by[k] = { option: k, runs: 0, ok: 0, good: 0, graded: 0, tokens: 0, kinds: {} });
      s.runs += 1; if (o.ok) s.ok += 1; if (o.ok && (o.grade == null || o.grade >= PASS_GRADE) && !o.reviewerFail) s.good += 1;
      if (o.grade != null) s.graded += 1; s.tokens += o.tokens || 0; s.kinds[`${o.kind}|${o.tier}`] = (s.kinds[`${o.kind}|${o.tier}`] || 0) + 1;
    }
    const rate = { good: 0, bad: 0 };
    for (const r of outs.filter((x) => x.type === 'rating')) { if (r.good) rate.good += 1; else rate.bad += 1; }
    const pairs = {};
    for (const h of hands) { const k = `${String(h.to).startsWith('review:') ? 'review' : h.to === 'next step' ? 'escalation' : 'delegation'}:${h.ok === true ? 'ok' : h.ok === false ? 'fail' : 'unchecked'}`; pairs[k] = (pairs[k] || 0) + 1; }
    return { refused: outs.filter((x) => x.type === 'outcome' && x.refused).length, by: Object.values(by), rate, pairs, privateCount: outs.filter((x) => x.type === 'outcome' && x.private).length, total: outs.filter((x) => x.type === 'outcome').length };
  }
  function lessonPrompt(sum, outs) {
    const lines = sum.by.map((s) => `- ${s.option}: ${s.runs} tries, ${s.good} good, ${Math.round(s.tokens / 1000)}k tokens, work: ${Object.keys(s.kinds).join(', ')}`);
    const fails = outs.filter((x) => x.type === 'outcome' && !x.private && (!x.ok || x.grade <= 2)).slice(-6).map((x) => `- ${x.kind}/${x.tier} on ${x.option}: ${x.title}`);
    return ['You are Sherlock\'s daily reflection. Below is what the AI agents did since the last reflection. Write SHORT plain English (a non-programmer will read it, English is his second language).',
      'Reply with exactly these parts, no more than 120 words in total:',
      'WENT WELL: one or two lines.', 'WENT BADLY: one or two lines.', 'ROUTING TIP: one or two lines about which agent or model to prefer or avoid for which kind of work.',
      'If you see a repeated task pattern that deserves a reusable skill, you may save ONE skill with your skill tool and say its name on a line "SKILL:". Do not edit any other file.',
      '', `Tasks: ${sum.total} (${sum.privateCount} private, details hidden). User ratings: ${sum.rate.good} good, ${sum.rate.bad} bad.`,
      'By agent and model:', ...lines, 'Handoffs: ' + (Object.entries(sum.pairs).map(([k, v]) => `${k}=${v}`).join(', ') || 'none'),
      fails.length ? 'Recent weak results:\n' + fails.join('\n') : 'No weak results.',
      '', `Refusals by normal AIs (handed to uncensored models): ${sum.refused}. Uncensored options are only used for work normal AIs refuse.`,
      '', 'After the lessons, you may add up to 6 machine lines (no other text on them), using ONLY these option ids:',
      learner.OPTIONS.map((o) => o.id).join(', '),
      'Buckets look like code|hard, work|medium, research|easy, answer|easy.',
      'PREFER: <option id> FOR <bucket>   (it deserves a little more trust there)',
      'AVOID: <option id> FOR <bucket>    (it keeps failing there)',
      'UNCENSORED: <3-8 plain words>      (a kind of task normal AIs refuse; an uncensored model should go first)',
      'Architecture of the whole app: ' + path.join(ctx.BRAIN_PATH, 'Sherlock', 'Sherlock architecture - read this first.md')].join('\n');
  }
  // (2026-11-30) The daily lessons come from a HIGH-END advisor first: Gemini Argon (Google AI Pro plan), then
  // GPT-6-Astra (ChatGPT Plus), then Claude Opus in Antigravity, then Claude Opus (only if today's Claude use allows it).
  // Once a day, so the cost stays small. Hermes and the Free Brains stay as the fallback.
  async function askAdvisor(prompt) {
    try {
      const avail = await available();
      const cs = await claudeState();
      for (const oid of ['antigravity/gemini@argon', 'codex/gpt@astra', 'antigravity/claude@opus', 'claude/claude@opus']) {
        const option = learner.byId[oid]; const route = option && avail[option.route];
        if (!route) continue;
        if (route.harness === 'claude' && route.model === 'claude' && !cs.allowed) continue;
        if (option.needsModel && !agyModels.list.some((m) => option.needsModel.test(m))) continue;
        const resource = RESOURCE[route.model];
        if (!(await acquire(resource, 'reflect'))) continue;
        agentUse(route.harness, 'start', 'daily advice');
        try {
          const pick = await modelFor(option, route, 'work', 'hard');
          const res = await runRoute(route, `${prompt}\n\nThis is advice only: do not create or change any file.`, workspace, () => {}, 'reflect', pick, `advise${Date.now() % 100000}`);
          if (res.ok && res.output.length > 40) return { text: res.output, by: `${route.label} (${pick.label})` };
        } catch {} finally { inUse[resource] = Math.max(0, (inUse[resource] || 1) - 1); agentUse(route.harness, 'end', 'daily advice'); }
      }
    } catch {}
    return '';
  }
  // (2026-12-01) The model door (model-gateway.cjs): other programs on this PC ask for a
  // level and get one answer. hard = strong mid-price models, top = the high-end advisors (same order as askAdvisor).
  // A busy, avoided or unavailable model is skipped at once (no waiting), so the caller is never stuck behind a task.
  const TIER_CHAIN = {
    hard: ['antigravity/gemini@high', 'antigravity/claude@sonnet', 'codex/gpt@sol', 'claude/claude@sonnet'],
    top: ['antigravity/gemini@argon', 'codex/gpt@astra', 'antigravity/claude@opus', 'claude/claude@opus'],
  };
  async function askTier({ prompt = '', tier = 'hard', title = '' } = {}) {
    const avail = await available();
    const cs = await claudeState();
    const avoided = (oid) => (journal.prefs().avoid || []).some((a) => a.id === oid && a.until > Date.now());
    for (const oid of TIER_CHAIN[tier] || TIER_CHAIN.hard) {
      const option = learner.byId[oid]; const route = option && avail[option.route];
      if (!route || avoided(oid)) continue;
      if (route.harness === 'claude' && route.model === 'claude' && !cs.allowed) continue;
      if (option.needsModel && !agyModels.list.some((m) => option.needsModel.test(m))) continue;
      const resource = RESOURCE[route.model];
      if ((inUse[resource] || 0) >= (SLOTS[resource] || 3)) continue;
      inUse[resource] = (inUse[resource] || 0) + 1;
      agentUse(route.harness, 'start', title || `${tier} question`);
      const t0 = Date.now();
      try {
        if (route.model === 'gemini') await ctx.geminiBridge.start();
        const pick = await modelFor(option, route, 'work', 'hard');
        const res = await runRoute(route, `${prompt}\n\nThis is advice only: do not create, change or run any file. Put your whole answer in your final message.`,
          workspace, () => {}, 'gateway', pick, `gw${Date.now() % 100000}`);
        const text = String(res.output || '').replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').trim();
        const ok = res.ok && text.length > 0;
        try { journal.logOutcome({ harness: route.harness, route: option.route, option: oid, kind: 'work', tier: 'hard', ok, title: `model door: ${String(title).slice(0, 60)}`, secs: Math.round((Date.now() - t0) / 1000) }); } catch {}
        if (ok) return { text, option: oid, label: `${pick.label || option.label}`, secs: Math.round((Date.now() - t0) / 1000) };
      } catch {} finally { inUse[resource] = Math.max(0, (inUse[resource] || 1) - 1); agentUse(route.harness, 'end', title || `${tier} question`); }
    }
    return null;
  }
  // PREFER / AVOID / UNCENSORED lines -> small nudges (14 days), the avoid list, and the refusal memory.
  function applyAdvice(text, prefs) {
    const ids = new Set(learner.OPTIONS.map((o) => o.id));
    const bucketOk = (b) => /^(code|work|research|answer)\|(easy|medium|hard)$/.test(b);
    const advice = (prefs.advice || []).filter((x) => x.until > Date.now());
    const avoid = [...(prefs.avoid || [])];
    const until = Date.now() + 14 * 86400000;
    let n = 0;
    for (const line of String(text || '').split(/\r?\n/)) {
      if (n >= 6) break;
      let m = line.match(/^\s*PREFER:\s*(\S+)\s+FOR\s+(\S+)/i);
      if (m && ids.has(m[1]) && bucketOk(m[2])) { advice.push({ id: m[1], bucket: m[2], bonus: 0.05, until, by: 'advisor' }); n += 1; continue; }
      m = line.match(/^\s*AVOID:\s*(\S+)\s+FOR\s+(\S+)/i);
      // Never avoid the top models or MiMo because of advice alone; at most 3 avoided at a time.
      if (m && ids.has(m[1]) && !/@(opus|astra|argon)$/.test(m[1]) && avoid.length < 3 && !avoid.some((a) => a.id === m[1])) { avoid.push({ id: m[1], until, why: 'daily advisor' }); n += 1; continue; }
      m = line.match(/^\s*UNCENSORED:\s*(.{6,120})$/i);
      if (m) { refusals.add(m[1], 'advisor'); n += 1; }
    }
    return { ...prefs, advice: advice.slice(-20), avoid };
  }
  // Hermes first (it learns and keeps skills on its own), then a Free Brain.
  async function askHermes(prompt) {
    try {
      // The user has asked Sherlock to use cloud models during this training phase.
      const avail = await available();
      const order = [['hermes/gemini', 'hermes/gemini@flash'], ['hermes/openrouter', 'hermes/openrouter@free'], ['hermes/gpt', 'hermes/gpt@sol']];
      for (const [rid, oid] of order) {
        const route = avail[rid]; if (!route) continue;
        const option = learner.byId[oid];
        const resource = RESOURCE[route.model];
        if (!(await acquire(resource, 'reflect'))) continue;
        agentUse('hermes', 'start', 'daily lessons');
        try {
          if (route.model === 'gemini') await ctx.geminiBridge.start();
          const pick = await modelFor(option, route, 'work', 'medium');
          if (route.model === 'openrouter' && !pick.name) continue;
          const res = await runRoute(route, prompt, workspace, () => {}, 'reflect', pick, `reflect${Date.now() % 100000}`);
          if (route.model === 'openrouter') ctx.recordUsage('openrouter', {}, !res.ok);
          if (res.ok && res.output.length > 40) return { text: res.output, by: `Hermes on ${pick.label}` };
        } catch {} finally { inUse[resource] = Math.max(0, (inUse[resource] || 1) - 1); agentUse('hermes', 'end', 'daily lessons'); }
      }
    } catch {}
    return '';
  }
  async function reflect({ force = false } = {}) {
    const state = journal.reflection();
    if (!force && state.lastDate === localDay()) return { skipped: 'already done today' };
    const since = state.lastTs || Date.now() - 7 * 86400000;
    const outs = journal.outcomesSince(since); const hands = journal.handoffsSince(since);
    const stamp = Date.now();
    if (!outs.length && !hands.length) { journal.setReflection({ lastDate: localDay(), lastTs: stamp }); return { skipped: 'nothing new' }; }
    const sum = summarise(outs, hands);
    const prompt = lessonPrompt(sum, outs);
    let got = await askAdvisor(prompt);
    if (!got) got = await askHermes(prompt);
    if (!got && ctx.freeBrain) { try { const r = await ctx.freeBrain({ system: 'You write short, plain-English lessons for an AI orchestrator.', prompt, tier: 'medium', kind: 'medium' }); if (r.text) got = { text: r.text, by: `Free Brains (${r.label || r.provider})` }; } catch {} }
    const text = got?.text ? String(got.text).replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').trim().slice(0, 2500) : 'No AI was ready to write lessons today. The numbers below are still saved.';
    // Rules (not AI text) change the prefs: an option with 4+ tries today-ish and under 35% good is avoided for 7 days. At most 3, never MiMo.
    const prefs = applyAdvice(text, journal.prefs());
    const avoid = [...prefs.avoid];
    for (const s of sum.by) {
      const o = learner.byId[s.option];
      if (!o || o.group === 'mimo' || s.runs < 4 || avoid.some((a) => a.id === s.option) || avoid.length >= 3) continue;
      if (s.good / s.runs < 0.35) avoid.push({ id: s.option, until: Date.now() + 7 * 86400000, why: `${s.good}/${s.runs} good` });
    }
    journal.setPrefs({ ...prefs, avoid });
    const day = localDay();
    const table = sum.by.map((s) => `| ${s.option} | ${s.runs} | ${s.good} | ${Math.round(s.tokens / 1000)}k |`).join('\n') || '| (none) | | | |';
    const pairs = Object.entries(sum.pairs).map(([k, v]) => `${k} ${v}`).join(', ') || 'none';
    const body = `# Sherlock daily lessons\n\n${text}\n\n## The numbers\n\n| Agent and model | Tries | Good | Tokens |\n|---|---|---|---|\n${table}\n\n- User ratings: ${sum.rate.good} good, ${sum.rate.bad} bad\n- Handoffs between agents: ${pairs}\n- Avoided for a week: ${avoid.map((a) => `${a.id} (${a.why})`).join(', ') || 'nothing'}\n- Written by: ${got?.by || 'numbers only'}\n\nSee [[Who does what]] and [[Sherlock as master - how it works]]. Part of [[Sherlock]] and [[Projects]].\n`;
    try {
      const memDir = path.join(ctx.BRAIN_PATH, 'Memory'); fs.mkdirSync(memDir, { recursive: true });
      const file = path.join(memDir, `${day} Sherlock daily lessons.md`);
      if (fs.existsSync(file)) fs.appendFileSync(file, `\n---\n\n${body.replace(/^# .*\n\n/, `## Update ${new Date().toTimeString().slice(0, 5)}\n\n`)}`, 'utf8'); else fs.writeFileSync(file, body, 'utf8');
    } catch {}
    journal.setReflection({ lastDate: day, lastTs: stamp });
    writeWhoDoesWhat();
    return { ok: true, by: got?.by || 'numbers only', tasks: sum.total };
  }

  // (2026-11-30) Nudges from the daily high-end advisor (PREFER lines), kept 14 days.
  function advice() { return (journal.prefs().advice || []).filter((x) => x.until > Date.now()); }

  // ── Voice safety: understand first, ask, then act ─────────────────────────────
  const intent = (text, opts = {}) => gate.understand(text, { ...opts, parts: split(text) });
  const confirm = (token, answer) => gate.confirm(token, answer);
  const allow = (text, token, opts) => gate.allow(text, token, opts);

  // ── Public API ───────────────────────────────────────────────────────────
  async function runTask({ text, send, routeId = '', as = '', harness = '', brief = '' }) {
    const task = String(text || '').trim().slice(0, 8000);
    if (!task) throw new Error('Give Sherlock a task first.');
    const a = analyse(task);
    // Sherlock's own jobs (like researching a shared reel) say what they are, so words in the
    // user's note cannot turn them into a file-editing job.
    if (as === 'research') { a.kind = 'research'; a.needs = { ...a.needs, edit: false, web: true }; if (a.tier === 'easy') a.tier = 'medium'; }
    // Smart mode on one AI (2026-11-17): every line is a job for that AI; only its models are used.
    if (!routeId && !harness && a.kind === 'answer') return { action: 'answer', ...a };
    const kind = a.kind === 'answer' ? 'work' : a.kind;
    await layaCheck(a, task);
    const isPrivate = false;
    const avail = await available();
    const cs = await claudeState();
    if (!cs.allowed && !routeId && !harness) Object.keys(avail).forEach((k) => { if (avail[k].harness === 'claude' && avail[k].model === 'claude') delete avail[k]; });
    if (harness) Object.keys(avail).forEach((k) => { if (avail[k].harness !== harness) delete avail[k]; });
    if (harness && !Object.keys(avail).length) throw new Error('This AI has no model ready on this PC for Smart mode.');
    if (routeId && !avail[routeId]) throw new Error('That AI tool is not ready on this PC.');
    // Prefer tools whose shared limit has room; if every one is busy, use them anyway.
    const free = freeRoutes(avail);
    const lastResort = harness === 'claude' || a.highPriority || kind === 'code' ? [] : ['claude'];
    const avoid = journal.prefs().avoid.map((x) => x.id);
    if (a.privateWords.length) delete avail['kaggle/spy'];   // private words never go to Kaggle
    const planFor = (routes, uncensored) => learner.plan({ kind, tier: a.tier, routes, highPriority: a.highPriority || kind === 'code', onlyRoute: routeId, needs: a.needs, lastResort, avoid, models: agyModels.list, uncensored, advice: advice() });
    let uncensoredMode = !!a.needs.uncensored && !routeId;
    let lp = uncensoredMode ? planFor(Object.keys(avail), true) : { first: null };
    if (!lp.first) { uncensoredMode = false; lp = planFor(free.length ? free : Object.keys(avail), false); }
    if (!lp.first && free.length) lp = planFor(Object.keys(avail), false);
    let refusedOnce = false;
    if (!lp.first) return { action: 'answer', ...a, note: isPrivate ? 'No local tool is ready for a private task, so Sherlock answers itself.' : 'No AI tool is ready, so Sherlock answers itself.' };
    fs.mkdirSync(a.cwd, { recursive: true });
    const id = crypto.randomUUID();
    // A task that ever shares its folder (the same folder, a parent or a child) with another task is marked "shared",
    // and so is the other one: a shared task never puts files back by itself, so it cannot wipe the other's work.
    const job = { child: null, cancelled: false, cwd: realDir(a.cwd), shared: false, stopChecks: new AbortController() };
    for (const other of running.values()) if (other.cwd && overlaps(other.cwd, job.cwd)) { other.shared = true; job.shared = true; }
    running.set(id, job);
    const shared = () => job.shared;
    // Snapshot the folder first (2026-12-04, idea from T3 Code). Too big or a system folder: the task still runs, without undo.
    const cp = a.needs.edit ? await checkpoints.begin(id, a.cwd) : null;
    if (cp && !cp.ok) send('progress', { id, text: `No undo snapshot for this folder (${cp.reason}).` });
    let dirty = false; let wasReset = false;
    const tried = []; const attempts = [];
    let step = lp.first; let result = null; let route = null; let option = null; let pick = null; let mark = null; let used = { tokens: 0, exact: true };
    let reason = '';
    let reviewed = false;
    let judge = '';            // the grader model this task uses for every try (rakazo idea)
    const failures = [];       // why each try failed, to spot the same mistake twice
    const baseline = {};       // each project script's result from before this task (sherlock-checks.cjs)
    const title = task.replace(/\s+/g, ' ').slice(0, 80);
    const recalled = isPrivate ? [] : lessons.recall(task, kind);
    if (recalled.length) send('progress', { id, text: `Using ${recalled.length} lesson(s) from earlier tasks.` });
    for (let i = 0; i < MAX_TRIES && step; i += 1) {
      option = step.o; route = avail[option.route];
      // A retry starts from a clean folder; the failed try's files stay in a snapshot. Not when another task works in the same folder.
      wasReset = false;
      if (dirty && cp?.ok) {
        if (shared()) send('progress', { id, text: 'Another task worked in this folder too, so the files are not put back before the retry.' });
        else {
          const r = await checkpoints.resetForRetry(id, attempts.length - 1);
          if (r && !r.error) { wasReset = true; if (r.restored || r.removed) send('progress', { id, text: `Put the folder back as it was (${r.restored} file(s) restored, ${r.removed} removed), so the next AI starts clean.` }); }
        }
        dirty = false;
      }
      tried.push(option.id);
      const resource = RESOURCE[route.model];
      if ((inUse[resource] || 0) >= (SLOTS[resource] || 3)) send('progress', { id, text: `Waiting for a free slot on ${route.label}…` });
      if (!(await acquire(resource, id))) { result = { ok: false, cancelled: true, output: '', error: 'Stopped while waiting.', secs: 0 }; break; }
      const release = () => { inUse[resource] = Math.max(0, (inUse[resource] || 1) - 1); };
      try {
        if (route.model === 'gemini') await ctx.geminiBridge.start();
        pick = await modelFor(option, route, kind, a.tier);
      } catch (e) { release(); reason = `${route.label} could not start (${e.message})`; step = learner.next(lp, tried); continue; }
      if (route.model === 'openrouter' && !pick.name) { release(); reason = 'no free OpenRouter model was ready'; step = learner.next(lp, tried); continue; }
      const tag = `${id.slice(0, 8)}t${i}`;
      const label = `${route.label} (${pick.label})`;
      // Every model this run uses, live: the bridge reports each Gemini model it really served
      // (for example the main model plus Flash-Lite for Claude Code's small background jobs).
      let models = [{ node: nodeOf(route, pick.name || pick.label), name: pick.label }];
      send('start', { id, route: route.id, option: option.id, harness: route.harness, model: route.model, modelName: pick.label, models, label, kind, tier: a.tier, cwd: a.cwd, retry: i > 0, reason, explore: i === 0 && lp.explore, needs: a.needs });
      const watch = route.model === 'gemini' ? setInterval(() => {
        const served = Object.keys(ctx.geminiBridge.usage(tag).models || {});
        const next = served.map((n) => ({ node: 'gemini', name: n }));
        if (next.length && next.map((m) => m.name).join() !== models.map((m) => m.name).join()) { models = next; send('models', { id, harness: route.harness, models }); }
      }, 1500) : null;
      let last = 0;
      // Full output for the Workspace terminals (2026-11-18): every chunk, batched every 150 ms.
      let streamBuf = ''; let streamTimer = null;
      const flushStream = () => { streamTimer = null; if (streamBuf) { send('stream', { id, harness: route.harness, label, text: streamBuf }); streamBuf = ''; } };
      const onChunk = (chunk) => {
        streamBuf += chunk; if (streamBuf.length > 64000) streamBuf = streamBuf.slice(-64000);
        if (!streamTimer) streamTimer = setTimeout(flushStream, 150);
        const now = Date.now(); if (now - last > 400) { last = now; send('progress', { id, text: chunk.slice(-400) }); }
      };
      const runStarted = Date.now();
      agentUse(route.harness, 'start', isPrivate ? 'private task' : title);
      journal.logHandoff({ from: i === 0 ? 'sherlock' : tried[tried.length - 2], to: option.id, kind, tier: a.tier, family: familyOf(option), ok: null, note: i === 0 ? 'first choice' : `one step up: ${reason}`.slice(0, 160) });
      try {
        // (2026-12-05, from rakazo: do not repeat an action that failed the same way) Two tries stopped by the same
        // problem: the next AI is told to change its approach, not just to try harder.
        const sameTwice = failures.length >= 2 && !!failures[failures.length - 1] && failures[failures.length - 1] === failures[failures.length - 2];
        const failed = i > 0 ? `${reason}${sameTwice ? '. The last two tries failed in exactly this way: use a different approach, do not repeat theirs' : ''}` : '';
        result = await runRoute(route, briefFor(task, a.cwd, { lessons: recalled, failed, reset: wasReset, brief: String(brief || '').slice(0, 8000) }), a.cwd, onChunk, id, pick, tag);
      } finally { if (streamTimer) { clearTimeout(streamTimer); flushStream(); } if (watch) clearInterval(watch); release(); agentUse(route.harness, 'end', isPrivate ? 'private task' : title); }
      used = tokensUsed(route, result, tag, task);
      dirty = true;
      // (2026-11-30) A normal AI refused: remember the kind of task and hand it to an uncensored model (one extra try).
      if (result.ok && !uncensoredMode && !refusedOnce && refused(result.output)) {
        refusedOnce = true;
        journal.logOutcome({ harness: route.harness, route: route.id, option: option.id, model: pick.label, family: familyOf(option), kind, tier: a.tier, ok: false, refused: true, grade: null, tokens: used.tokens, secs: result.secs, private: isPrivate, title });
        journal.logHandoff({ from: option.id, to: 'uncensored', kind, tier: a.tier, family: familyOf(option), ok: false, note: 'refused the task' });
        if (!a.privateWords.length) refusals.add(task);
        const up = planFor(Object.keys(avail), true);
        if (up.first) {
          uncensoredMode = true; lp = up; tried.length = 0; step = up.first; i -= 1;   // the refusal does not use up a try
          reason = `${label} refused the task`;
          send('progress', { id, text: `${label} refused, so an uncensored model (${up.first.o.label}) takes over.` });
          continue;
        }
      }
      if (route.model === 'openrouter') ctx.recordUsage('openrouter', {}, !result.ok);
      if (result.cancelled) break;
      mark = null; let reviewerFail = false; let problem = '';
      if (result.ok) { send('check', { id, label, judge: { harness: 'hermes', node: 'smart', name: 'Cloud AI, checking' } });
        // The real changes from the snapshot (a git diff); the old file-time check only when there is no snapshot.
        // Private tasks never send file contents to a cloud checker.
        const diff = cp?.ok ? await checkpoints.changes(id, { patchChars: a.privateWords.length ? 0 : 6000 }) : null;
        const WORD = { A: 'new', M: 'changed', D: 'deleted' };
        const changed = !a.needs.edit ? null : diff ? diff.files.map((f) => `${f.file} (${WORD[f.status] || f.status}${f.add != null ? `, +${f.add} -${f.del}` : ''})`) : changedFiles(a.cwd, runStarted);
        const patch = diff?.patch || '';
        // (2026-12-05, from vibestack) Sherlock runs the checks itself: syntax of changed code files, then the
        // project's own check/typecheck/test/build. Private tasks send only pass/fail to the cloud grader.
        let chk = { hard: '', soft: '', evidence: '', summary: '' };
        if (a.needs.edit && changed?.length) {
          send('progress', { id, text: 'Sherlock is checking the work itself (syntax, build, tests)…' });
          chk = await checks.runChecks(a.cwd, changed, { shared, baseline, signal: job.stopChecks.signal }).catch(() => chk);
          if (chk.soft) send('progress', { id, text: `Note: ${chk.soft.split('\n')[0].slice(0, 200)}` });
        }
        if (job.cancelled) { result = { ...result, ok: false, cancelled: true }; break; }
        const evidence = a.privateWords.length ? chk.summary : chk.evidence;   // private: only what ran and pass/fail
        // (2026-11-30) Uncensored work on Heretic is graded by its coach (Kaggle Spy) when that is on; else the usual grader.
        mark = uncensoredMode && option.route !== 'kaggle/spy' && ctx.coachReview ? await ctx.coachReview(task, result.output).catch(() => null) : null;
        if (mark == null) { const g = await grade(task, result.output, changed, patch, judge, evidence); mark = g.mark; if (!judge && g.by) judge = g.by; }
        problem = (a.needs.edit ? hardCheck(task, a.cwd, changed) : '') || (chk.hard ? `Sherlock's own check failed: ${chk.hard.slice(0, 500)}` : '');
        if (problem) { mark = Math.min(mark ?? 2, 2); reason = problem; send('progress', { id, text: `Check failed: ${problem}` }); }
        // A coding result is checked once by an AI from another family.
        // If the free reviewer says FAIL, the task climbs one step, like a low grade would.
        if (!problem && (mark == null || mark >= PASS_GRADE) && kind === 'code' && a.tier !== 'easy' && !isPrivate && !reviewed) {
          reviewed = true;
          send('progress', { id, text: 'A different AI is checking the code…' });
          const rv = await review(task, result.output, changed, option, kind, a.tier, patch + (evidence ? `\n\nCHECKS SHERLOCK RAN ITSELF (facts):\n${evidence.slice(0, 2000)}` : ''));
          if (rv?.verdict === false) { mark = Math.min(mark ?? 2, 2); reason = `a second AI (${rv.provider}) found a problem: ${rv.reason}`; reviewerFail = true; send('progress', { id, text: `Second AI says: ${rv.reason}` }); }
        }
      }
      const quality = !result.ok ? 0 : mark == null ? 0.7 : (mark - 1) / 4;
      // A tool that could not even start (missing program, no permission) says nothing about the model.
      const broken = !result.ok && (result.secs < 2 || /ENOENT|EACCES|EPERM|spawn /i.test(result.error || ''));
      if (!broken) learner.record(lp.bucket, option.id, { quality, weight: result.ok && mark == null ? 0.5 : reviewerFail ? 0.6 : 1, tokens: used.tokens });
      journal.logOutcome({ harness: route.harness, route: route.id, option: option.id, model: pick.label, family: familyOf(option), kind, tier: a.tier, ok: result.ok, grade: mark, reviewerFail, tokens: used.tokens, secs: result.secs, private: isPrivate, title, broken });
      if (!(result.ok && (mark == null || mark >= PASS_GRADE))) journal.logHandoff({ from: option.id, to: 'next step', kind, tier: a.tier, family: familyOf(option), ok: false, note: (reviewerFail ? reason : !result.ok ? 'did not finish' : `graded ${mark}/5`).slice(0, 160) });
      attempts.push({ option: option.id, label, ok: result.ok, grade: mark, tokens: used.tokens, secs: result.secs });
      logTask({ task, private: isPrivate, label, kind, tier: a.tier, ok: result.ok, grade: mark, tokens: used.tokens, exact: used.exact, secs: result.secs, cwd: a.cwd, output: result.output });
      if (result.ok && (mark == null || mark >= PASS_GRADE)) break;
      // This try's own reason only (an old reason must not stick to a later try).
      reason = !result.ok ? 'it did not finish' : problem ? `${problem}, graded ${mark}/5` : reviewerFail ? reason : `AI reviewer graded the result ${mark}/5`;
      failures.push(problem ? problem.slice(0, 160) : reviewerFail ? reason.slice(0, 160) : '');
      step = learner.next(lp, tried);
    }
    running.delete(id);
    if (cp?.ok) await checkpoints.finish(id);
    const passed = !!result?.ok && (mark == null || mark >= PASS_GRADE);
    if (!result?.cancelled) lessons.used(recalled.map((l) => l.id), passed);
    // Needed a stronger AI and then it worked: write ONE reusable lesson (free brain, never for private work).
    if (passed && attempts.length > 1 && !isPrivate && ctx.freeBrain) learnLesson(task, kind, reason, result.output).catch(() => {});
    writeWhoDoesWhat();
    const totalTokens = attempts.reduce((s, x) => s + x.tokens, 0);
    return { action: 'delegate', id, key: lp.bucket, route: option?.id, harness: route?.harness, model: route?.model, modelName: pick?.label || '',
      label: route ? `${route.label} (${pick?.label || option?.label})` : '', kind, tier: a.tier, cwd: a.cwd,
      ok: !!result?.ok, cancelled: !!result?.cancelled, grade: mark, canUndo: !!cp?.ok, tokens: totalTokens, exact: used.exact, attempts,
      output: (result?.output || '').slice(-6000), error: result?.error || reason, secs: attempts.reduce((s, x) => s + x.secs, 0) };
  }

  // (Claude Code, 2026-12-05, idea from CowAgent's self-evolution reviewer) Silent by default: most retries teach
  // nothing reusable, and junk lessons crowd out good ones. "NONE" saves nothing.
  async function learnLesson(task, kind, why, output) {
    const r = await ctx.freeBrain({ system: 'You write ONE short reusable lesson (max 25 words) for AI agents, or the word NONE. Plain English. No names, no secrets.', prompt: `TASK:\n${task.slice(0, 1200)}\n\nFIRST TRY FAILED BECAUSE: ${why}\n\nTHE TRY THAT WORKED SAID:\n${String(output || '').slice(-1500)}\n\nWrite one lesson that would help the first try succeed next time on SIMILAR tasks.\nReply NONE (nothing else) when the cause was: a one-off glitch (network, timeout, rate limit, crash, busy GPU), an error that simply went away on retry, a claim that some tool or model "does not work", or something true only for this one task.\nReply with the lesson or NONE only.`, tier: 'easy', kind: 'easy' });
    const text = String(r?.text || '').trim();
    if (!text || /^\W*none\b/i.test(text)) return;
    lessons.learn({ task, kind, text });
  }

  // Undo a whole task (again = redo the undo). Not while another task works in that folder.
  async function undo(id, again = false) {
    const info = checkpoints.info(String(id || ''));
    if (!info) throw new Error('This task has no snapshot, so it cannot be undone.');
    if ([...running.values()].some((j) => j.cwd && overlaps(j.cwd, info.cwd))) throw new Error('A task is working in that folder now. Try again when it ends.');
    return again ? checkpoints.redo(String(id)) : checkpoints.undo(String(id));
  }

  function stop(id) { const job = running.get(id); if (!job) return false; job.cancelled = true; try { job.child?.kill(); } catch {} job.stopChecks?.abort(); return true; }

  function feedback({ key, route, good }) {
    if (typeof key !== 'string' || !/^[a-z|]+$/.test(key) || !learner.byId[route]) throw new Error('Unknown task.');
    learner.feedback(key, route, !!good);
    journal.logRating({ key, option: route, good: !!good });
    writeWhoDoesWhat();
    return true;
  }

  // (2026-11-18) Also feeds the Sherlock HQ page: recent tasks, which helpers are ready, the Hermes-first rule.
  async function table() {
    const options = learner.OPTIONS.map(({ needsModel, ...o }) => ({ ...o, needsModel: needsModel ? String(needsModel) : '' }));
    let ready = [];
    try { ready = Object.keys(await available()); } catch {}
    const outs = journal.outcomesSince(Date.now() - 7 * 86400000);
    const recent = outs.filter((x) => x.type === 'outcome').slice(-20).reverse()
      .map((x) => ({ ts: x.ts, title: x.private ? '(private task)' : x.title, harness: x.harness, model: x.model, kind: x.kind, tier: x.tier, ok: x.ok, grade: x.grade, tokens: x.tokens, secs: x.secs }));
    return { routes: ROUTES, options, learned: learner.summary(), lessons: lessons.summary(), ready, recent, agyModels: agyModels.list,
      avoid: journal.prefs().avoid || [], reflection: journal.reflection() };
  }

  writeWhoDoesWhat();
  // (2026-11-30) For Sherlock's own chat answers: is this uncensored work, and remember a refusal.
  const uncensored = { wants: (t) => WANTS_UNCENSORED.test(String(t || '')) || refusals.match(t), remember: (t) => refusals.add(t), refused };
  return { plan, shape, split, runTask, stop, undo, feedback, table, analyse, available, modelFor, commandFor, ROUTES, intent, confirm, allow, reflect, review, journal, claudeState, uncensored, askTier };
}

module.exports = { createMaster, ROUTES, refused, WANTS_UNCENSORED };
