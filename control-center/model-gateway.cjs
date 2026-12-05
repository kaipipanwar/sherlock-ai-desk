// Sherlock's model door (2026-12-01; written by Claude Code).
// Other programs on THIS PC ask Sherlock for one answer at a level, and Sherlock picks the model:
//   easy    -> Free Brains (free clouds: Groq, Gemini Flash, Mistral, OpenRouter...)          quick jobs, summaries
//   medium  -> Free Brains with their bigger models (longer answers)                           normal analysis, debates
//   hard    -> strong models through the harnesses: Gemini 3.8 Flash High, Sonnet, GPT-6.1-Sol  multi-step reasoning
//   top     -> the high-end advisors: Gemini Argon, GPT-6-Astra, Claude Opus                    final money decisions
//   auto    -> Laya (the small decision model) picks the level. The caller's "min" level is a floor Laya never goes under.
// Private words (word list + Laya) never leave the PC: MiMo answers them, whatever level was asked.
//
// Safety: listens on 127.0.0.1 only, checks the Host header (no DNS-rebinding from web pages), and needs the key in
// <userData>\gateway.json (made on first start; never in a project, chat or git). Advice only: the harnesses are told
// not to touch files. OpenAI-style, so any OpenAI client works:
//   GET  /health                      -> { ok, port, busy }
//   POST /v1/chat/completions         { model: "sherlock-auto|easy|medium|hard|top", messages, sherlock: { min, job } }
//                                     -> { choices: [{ message: { content } }], sherlock: { tier, by, label, secs, laya } }
//   POST /v1/feedback                 { option, good, job } -> Sherlock's journal learns which model's calls made money
'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const PORT = Number(process.env.SHERLOCK_GATEWAY_PORT || 4793);
const TIERS = ['easy', 'medium', 'hard', 'top'];
const MAX_BUSY = 4;                  // answers being made at once; more callers wait their turn
const rank = (t) => Math.max(0, TIERS.indexOf(t));

/** The higher of two levels ('hard' vs 'medium' -> 'hard'). Unknown names count as 'easy'. */
function atLeast(tier, min) { return TIERS[Math.max(rank(tier), rank(min))]; }

/** "sherlock-hard" -> "hard"; anything else -> "auto". */
function tierOf(model) { const m = String(model || '').replace(/^sherlock-/, ''); return TIERS.includes(m) ? m : 'auto'; }

/** OpenAI messages -> one plain prompt for the harnesses (they take one task text). */
function flatten(messages) {
  return messages.map((m) => `${m.role === 'system' ? 'INSTRUCTIONS' : m.role === 'assistant' ? 'EARLIER ANSWER' : 'TASK'}:\n${m.content}`).join('\n\n');
}

function cleanMessages(list) {
  return (Array.isArray(list) ? list : []).slice(-40).map((m) => ({
    role: ['system', 'user', 'assistant'].includes(m?.role) ? m.role : 'user',
    content: Array.isArray(m?.content) ? m.content.map((p) => (typeof p === 'string' ? p : p?.text || '')).join('\n') : String(m?.content ?? ''),
  })).filter((m) => m.content.trim()).map((m) => ({ ...m, content: m.content.slice(0, 60000) }));
}

/**
 * deps: { userData, sherlockChat(request), askTier({prompt, tier, title}), layaTier(text), privacyHits(text),
 *         chatLocal(messages, model, timeout), localModel, logOutcome(entry), log }
 */
function createModelGateway(deps) {
  const file = path.join(deps.userData, 'gateway.json');
  let key = '';
  try { key = JSON.parse(fs.readFileSync(file, 'utf8')).key || ''; } catch {}
  if (!/^[A-Za-z0-9_-]{32,}$/.test(key)) {
    key = crypto.randomBytes(24).toString('base64url');
    fs.mkdirSync(deps.userData, { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ port: PORT, key }), 'utf8');
  }
  const log = deps.log || (() => {});
  let server = null, busy = 0;
  const waiting = [];
  const same = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };
  const goodHost = (h) => /^(127\.0\.0\.1|localhost)(:\d+)?$/i.test(String(h || ''));
  const local = (a) => ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(String(a || ''));

  function send(res, code, obj) {
    res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
    res.end(JSON.stringify(obj));
  }
  function body(req, max = 600000) {
    return new Promise((resolve, reject) => {
      let size = 0; const parts = [];
      req.on('data', (d) => { size += d.length; if (size > max) { reject(new Error('too big')); req.destroy(); } else parts.push(d); });
      req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(parts).toString('utf8') || '{}')); } catch { reject(new Error('bad json')); } });
    });
  }
  async function turn() {
    if (busy < MAX_BUSY) { busy += 1; return; }
    await new Promise((r) => waiting.push(r));
    busy += 1;
  }
  function done() { busy = Math.max(0, busy - 1); const next = waiting.shift(); if (next) next(); }

  /** One answer. Returns { text, tier, by, label, option, laya }. Throws when no model could answer. */
  async function answer(messages, wanted, min, job) {
    const userText = messages.filter((m) => m.role === 'user').map((m) => m.content).join('\n');
    const hits = await deps.privacyHits(userText).catch(() => []);
    if (hits.length) {                                   // private: MiMo on this PC only, whatever level was asked
      const r = await deps.chatLocal(messages, deps.localModel, 240000, { noBrain: true });
      if (!String(r?.text || '').trim()) throw new Error('MiMo gave no answer');
      return { text: r.text, tier: 'private', by: 'local', label: 'MiMo (this PC, private)', option: 'local/mimo' };
    }
    let tier = wanted, laya = null;
    if (tier === 'auto') {
      const lastUser = [...messages].reverse().find((m) => m.role === 'user')?.content || '';
      laya = await deps.layaTier(`${job ? `Job: ${job}. ` : ''}${lastUser}`.slice(-2000)).catch(() => null);
      tier = laya && laya.confidence >= 0.3 ? laya.choice : 'medium';
    }
    tier = atLeast(tier, min || 'easy');
    // hard and top: the harnesses' strong models. When none is ready, step down one level instead of failing.
    if (tier === 'top' || tier === 'hard') {
      const order = tier === 'top' ? ['top', 'hard'] : ['hard'];
      for (const t of order) {
        const r = await deps.askTier({ prompt: flatten(messages), tier: t, title: job || `${t} question` }).catch(() => null);
        if (r?.text) return { text: r.text, tier: t, by: 'harness', label: r.label, option: r.option, laya, secs: r.secs };
      }
    }
    const free = tier === 'easy' ? 'medium' : 'hard';    // Free Brains: 'hard' picks their bigger models and longer answers
    const r = await deps.sherlockChat({ messages, route: 'auto', noBrain: true, raw: true, forceTier: free, forceKind: 'medium' });
    if (!String(r?.text || '').trim()) throw new Error('no model answered');
    return { text: r.text, tier: tier === 'hard' || tier === 'top' ? `${tier}->free` : tier, by: 'free', label: r.label, option: `free/${r.provider}`, laya };
  }

  async function handle(req, res) {
    if (!local(req.socket.remoteAddress) || !goodHost(req.headers.host)) return send(res, 403, { error: 'This PC only.' });
    const auth = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    if (!auth || !same(auth, key)) return send(res, 401, { error: 'Wrong key.' });
    const url = new URL(req.url, 'http://x');
    if (req.method === 'GET' && url.pathname === '/health') return send(res, 200, { ok: true, port: PORT, busy, waiting: waiting.length });
    if (req.method !== 'POST') return send(res, 404, { error: 'Unknown.' });
    let b; try { b = await body(req); } catch (e) { return send(res, 400, { error: e.message }); }
    if (url.pathname === '/v1/feedback') {
      const option = String(b.option || '').slice(0, 80);
      if (!option) return send(res, 400, { error: 'No option.' });
      try { deps.logOutcome?.({ harness: 'result', route: option, option, kind: 'work', tier: 'hard', ok: b.good === true, title: `result: ${String(b.job || '').slice(0, 60)}` }); } catch {}
      return send(res, 200, { ok: true });
    }
    if (url.pathname !== '/v1/chat/completions') return send(res, 404, { error: 'Unknown.' });
    const messages = cleanMessages(b.messages);
    if (!messages.length) return send(res, 400, { error: 'No messages.' });
    const opts = b.sherlock || {};
    const job = String(opts.job || '').replace(/[^\w .,:;()'/+-]/g, '').slice(0, 80);
    const min = TIERS.includes(opts.min) ? opts.min : 'easy';
    const wanted = tierOf(b.model);
    const t0 = Date.now();
    await turn();
    try {
      const r = await answer(messages, wanted, min, job);
      const secs = Math.round((Date.now() - t0) / 1000);
      log(`[model door] ${job || 'job'}: ${wanted}${min !== 'easy' ? ` (min ${min})` : ''} -> ${r.tier} by ${r.label} in ${secs} s`);
      return send(res, 200, {
        id: `sherlock-${Date.now()}`, object: 'chat.completion', created: Math.floor(Date.now() / 1000), model: `sherlock-${r.tier}`,
        choices: [{ index: 0, message: { role: 'assistant', content: r.text }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 },
        sherlock: { tier: r.tier, by: r.by, label: r.label, option: r.option, secs, laya: r.laya ? { choice: r.laya.choice, confidence: Math.round(r.laya.confidence * 100) / 100 } : null },
      });
    } catch (e) {
      log(`[model door] ${job || 'job'}: failed (${e.message})`);
      return send(res, 503, { error: { message: `Sherlock could not answer: ${e.message}` } });
    } finally { done(); }
  }

  return {
    start() {
      if (server) return;
      server = http.createServer((req, res) => { handle(req, res).catch(() => { try { send(res, 500, { error: 'Server error.' }); } catch {} }); });
      server.requestTimeout = 0;                         // a top model can think for several minutes
      server.on('error', (e) => { log(`[model door] ${e.message}`); server = null; });
      server.listen(PORT, '127.0.0.1', () => log(`[model door] on 127.0.0.1:${PORT}`));
    },
    stop() { try { server?.close(); } catch {} server = null; },
  };
}

module.exports = { createModelGateway, atLeast, tierOf, flatten, TIERS };
