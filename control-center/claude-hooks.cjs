// Exact status lights for Claude Code tabs (Claude Code, 2026-12-05; idea from the botmux repo).
// Claude Code itself tells Sherlock what it is doing, through HTTP hooks (no extra program per event):
//   UserPromptSubmit -> working, PermissionRequest / a question form -> needs you, a tool finished after that
//   (PostToolUse, also when approved from the phone) -> working again, Stop -> done,
//   StopFailure -> "limit" (usage limit or billing) or needs you (other API errors).
// A tiny server on 127.0.0.1 (random port) takes the events. Each tab gets its own id and the run's secret
// token in its environment; the hooks put them in request headers. The hook body (prompt, answer text) is
// read only for the event name and error type and is never stored. An empty 200 reply means "no decision",
// so Claude's own permission dialog still shows. If Sherlock does not answer, Claude Code just goes on.
// Tabs started with --bare (Gemini, free and local models) cannot run hooks; they keep the screen-reading lights.
'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const MAX_BODY = 4 * 1024 * 1024;   // a Stop event carries Claude's last answer; bigger bodies are not parsed
// SessionStart is not here: it does not take HTTP hooks (review by GPT-6-Astra).
const EVENTS = ['UserPromptSubmit', 'PermissionRequest', 'Notification', 'PostToolUse', 'PostToolUseFailure', 'Stop', 'StopFailure'];
const LIMIT_ERRORS = new Set(['rate_limit', 'billing_error', 'account_on_hold']);

// One hook event -> the light it means (null = no change).
function lightFor(body) {
  switch (body.hook_event_name) {
    case 'UserPromptSubmit': case 'PostToolUse': case 'PostToolUseFailure': return 'working';
    case 'PermissionRequest': return 'needs';
    case 'Notification': return /^elicitation/.test(String(body.notification_type || '')) ? 'needs' : null;
    case 'Stop': return 'done';
    case 'StopFailure': return LIMIT_ERRORS.has(body.error) ? 'limited' : 'needs';
    default: return null;
  }
}

// ── Plan approval gate (2026-12-05, idea from the plannotator repo) ──
// When Claude Code finishes a plan (ExitPlanMode), its PermissionRequest hook goes to /plan and WAITS while the user
// reads the plan in Sherlock (window or phone). His answer goes back as Claude Code's decision:
//   approve -> allow (the plan input is echoed back, Claude Code needs it), approveEdits -> allow + auto-accept edits,
//   revise -> deny with his comment, so Claude rewrites the plan, terminal -> no decision: Claude's own question shows.
// Safe default: no answer in PLAN_WAIT, Claude stopped waiting, or Sherlock closing -> no decision (never an approval).
// Each plan has a one-time id; a second or late answer is ignored.
const PLAN_WAIT = 9 * 60 * 1000;      // the hook timeout is 10 min; we always answer first
const PLAN_MAX = 200000;             // longer plans go to Claude's own dialog: never approve text that was not shown (review fix)

function planText(input) {
  if (typeof input?.plan === 'string' && input.plan.trim()) return input.plan.length <= PLAN_MAX ? input.plan : '';
  const f = input?.planFilePath;   // newer Claude Code keeps the plan in a file
  if (typeof f === 'string' && /\.md$/i.test(f)) { try { if (fs.statSync(f).size < 2e6) { const t = fs.readFileSync(f, 'utf8'); return t.length <= PLAN_MAX ? t : ''; } } catch {} }
  return '';
}

function planDecision(choice, input, comment) {
  const out = (decision) => JSON.stringify({ hookSpecificOutput: { hookEventName: 'PermissionRequest', decision } });
  if (choice === 'approve') return out({ behavior: 'allow', updatedInput: input });
  if (choice === 'approveEdits') return out({ behavior: 'allow', updatedInput: input, updatedPermissions: [{ type: 'setMode', mode: 'acceptEdits', destination: 'session' }] });
  if (choice === 'revise') {
    const note = String(comment || '').trim().slice(0, 4000) || 'Please improve the plan.';
    return out({ behavior: 'deny', message: `${require('./user-profile.cjs').who().replace(/^t/, 'T')} read the plan in Sherlock and wants changes before you start:
${note}
Revise the plan and present it again.` });
  }
  return '';   // terminal / timeout: no decision
}

function createClaudeHooks({ userData, isTab, onEvent, onPlan = () => {}, onPlanClosed = () => {} }) {
  const plans = new Map();   // pid -> { pid, id, plan, input, res, timer, at }
  const token = crypto.randomBytes(24).toString('hex');
  const want = Buffer.from(`Bearer ${token}`);
  let settingsFile = '';
  let server = null;

  function handle(req, res) {
    const done = (code) => { if (!res.headersSent) { res.writeHead(code); res.end(); } };
    const auth = Buffer.from(String(req.headers.authorization || ''));
    const id = String(req.headers['x-sherlock-tab'] || '');
    if (req.method !== 'POST' || (req.url !== '/hook' && req.url !== '/plan') || auth.length !== want.length || !crypto.timingSafeEqual(auth, want) || !isTab(id)) {
      req.resume(); return done(403);
    }
    const parts = []; let size = 0;
    req.on('data', (c) => { size += c.length; if (size <= MAX_BODY) parts.push(c); });
    req.on('error', () => done(400));
    if (req.url === '/plan') {
      req.on('end', () => {
        let body = null;
        try { if (size <= MAX_BODY) body = JSON.parse(Buffer.concat(parts).toString('utf8')); } catch {}
        const input = body && typeof body.tool_input === 'object' && body.tool_input ? body.tool_input : null;
        const plan = input ? planText(input) : '';
        if (!plan) return done(200);   // nothing to show: Claude's own question
        for (const old of plans.values()) if (old.id === id) finish(old.pid, 'terminal');   // one open plan per tab
        const pid = crypto.randomBytes(9).toString('base64url');
        const p = { pid, id, plan, input, res, at: Date.now(), timer: setTimeout(() => finish(pid, 'timeout'), PLAN_WAIT) };
        plans.set(pid, p);
        res.on('close', () => { if (plans.has(pid)) finish(pid, 'gone'); });   // Claude stopped waiting (Esc, tab closed)
        onPlan({ pid, id, plan, at: p.at });
      });
      return;
    }
    req.on('end', () => {
      done(200);   // empty body: no decision, Claude goes on as normal
      if (size > MAX_BODY) return;
      let body;
      try { body = JSON.parse(Buffer.concat(parts).toString('utf8')); } catch { return; }
      if (!body || typeof body !== 'object' || typeof body.hook_event_name !== 'string') return;
      const light = lightFor(body);
      if (light) onEvent(id, { event: body.hook_event_name, light, error: body.error ? String(body.error).slice(0, 40) : '' });
    });
  }

  function start() {
    return new Promise((resolve) => {
      server = http.createServer(handle);
      server.on('error', () => resolve(false));
      server.listen(0, '127.0.0.1', () => {
        const url = `http://127.0.0.1:${server.address().port}/hook`;
        const hook = { type: 'http', url, timeout: 3, headers: { Authorization: 'Bearer $SHERLOCK_HOOK_TOKEN', 'X-Sherlock-Tab': '$SHERLOCK_TAB_ID' }, allowedEnvVars: ['SHERLOCK_HOOK_TOKEN', 'SHERLOCK_TAB_ID'] };
        const hooks = {};
        for (const e of EVENTS) hooks[e] = [e === 'Notification' ? { matcher: 'elicitation_dialog|elicitation_url_dialog', hooks: [hook] } : { hooks: [hook] }];
        // The plan gate: same headers, its own address, and time to read.
        hooks.PermissionRequest.push({ matcher: 'ExitPlanMode', hooks: [{ ...hook, url: url.replace(/\/hook$/, '/plan'), timeout: 600 }] });
        try {
          settingsFile = path.join(userData, 'claude-tab-hooks.json');
          fs.writeFileSync(settingsFile, JSON.stringify({ hooks }, null, 1), 'utf8');   // holds no secret: the token stays in the tab's environment
          resolve(true);
        } catch { settingsFile = ''; resolve(false); }
      });
    });
  }

  // For a Claude tab: the extra command-line part and environment, or null when hooks are not ready.
  function forTab(id) {
    if (!settingsFile) return null;
    return { arg: ` --settings "${settingsFile}"`, env: { SHERLOCK_HOOK_TOKEN: token, SHERLOCK_TAB_ID: id } };
  }

  // Answer a waiting plan once. Returns false for an unknown or already answered plan.
  function finish(pid, choice, comment = '') {
    const p = plans.get(String(pid || ''));
    if (!p) return false;
    plans.delete(p.pid);
    clearTimeout(p.timer);
    const body = planDecision(choice, p.input, comment);
    try { if (!p.res.headersSent && !p.res.destroyed) { p.res.writeHead(200, body ? { 'content-type': 'application/json' } : {}); p.res.end(body); } } catch {}
    onPlanClosed({ pid: p.pid, id: p.id, choice });
    return true;
  }
  function decide(pid, choice, comment) {
    if (!['approve', 'approveEdits', 'revise', 'terminal'].includes(choice)) return false;
    return finish(pid, choice, comment);
  }
  const openPlans = () => [...plans.values()].map(({ pid, id, plan, at }) => ({ pid, id, plan, at }));

  function stop() { for (const pid of [...plans.keys()]) finish(pid, 'terminal'); try { server?.close(); } catch {} }
  return { start, forTab, stop, decide, openPlans };
}

module.exports = { createClaudeHooks, lightFor, planDecision };
