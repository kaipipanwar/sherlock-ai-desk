// Gemini bridge: lets Claude Code and Codex use Gemini.
// Claude Code speaks Anthropic "messages"; Codex speaks OpenAI "responses".
// Gemini only speaks OpenAI "chat completions". This small server translates both ways.
// It listens on 127.0.0.1 only and answers only Sherlock's own children (a random token per session),
// so the Gemini key never leaves Sherlock's main process.
'use strict';
const http = require('node:http');
const crypto = require('node:crypto');

const GEMINI_CHAT = 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions';
// Gemini 3+ needs the "thought signature" of each tool call sent back. If one is lost
// (for example after a restart), Google documents this stand-in value.
const DUMMY_SIGNATURE = 'context_engineering_is_the_way_to_go';
const MAX_BODY = 60 * 1024 * 1024;
const rid = (prefix) => `${prefix}${crypto.randomBytes(12).toString('hex')}`;

// ── JSON schema → the subset Gemini accepts ─────────────────────────────────
const KEEP = new Set(['type', 'description', 'properties', 'required', 'items', 'enum', 'nullable', 'anyOf', 'minimum', 'maximum', 'minItems', 'maxItems', 'minLength', 'maxLength', 'format', 'title']);
function cleanSchema(s) {
  if (Array.isArray(s)) return s.map(cleanSchema);
  if (!s || typeof s !== 'object') return s;
  const src = { ...s };
  if (src.oneOf && !src.anyOf) src.anyOf = src.oneOf;
  if (src.const !== undefined && !src.enum) src.enum = [src.const];
  const out = {};
  for (const [k, v] of Object.entries(src)) {
    if (!KEEP.has(k)) continue;
    if (k === 'properties') out.properties = Object.fromEntries(Object.entries(v || {}).map(([n, p]) => [n, cleanSchema(p)]));
    else if (k === 'items' || k === 'anyOf') out[k] = cleanSchema(v);
    else if (k === 'type' && Array.isArray(v)) { const t = v.filter((x) => x !== 'null'); out.type = t[0] || 'string'; if (v.includes('null')) out.nullable = true; }
    else if (k === 'format') { if (['enum', 'date-time'].includes(v)) out.format = v; }
    else if (k === 'enum') out.enum = v.map(String);
    else out[k] = v;
  }
  if (out.enum && !out.type) out.type = 'string';
  if (out.properties && !Object.keys(out.properties).length) delete out.properties;
  if (out.required) { out.required = out.required.filter((r) => out.properties && out.properties[r]); if (!out.required.length) delete out.required; }
  if (out.anyOf && out.type) delete out.anyOf;
  return out;
}
const safeJson = (t) => { try { const v = JSON.parse(t || '{}'); return v && typeof v === 'object' ? v : { value: v }; } catch { return { raw: String(t || '') }; } };
const textOf = (v) => {
  if (v == null) return '';
  if (typeof v === 'string') return v;
  if (Array.isArray(v)) return v.map((b) => (typeof b === 'string' ? b : b?.text ?? (b?.type === 'image' || b?.type === 'input_image' ? '[image]' : ''))).join('\n');
  if (typeof v === 'object') return v.text ?? v.content ?? JSON.stringify(v);
  return String(v);
};

// How long a "quota exceeded" lasts: Google says "retry in 1h58m3s"; a daily limit with no time waits 6 hours.
function quotaWait(message) {
  const m = String(message || '').match(/retry in\s+(?:(\d+)h)?(?:(\d+)m)?(?:([\d.]+)s)?/i);
  if (m && (m[1] || m[2] || m[3])) return ((+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + (+m[3] || 0)) * 1000;
  return /per day|daily/i.test(message) ? 6 * 3600000 : 60000;
}

// fallbacks: free models to switch to when the asked one hit its daily limit (in order).
function createGeminiBridge({ getKey, defaultModel = 'gemini-3.5-flash', fallbacks = [], onRequest = () => {}, log = null }) {
  const token = crypto.randomBytes(24).toString('hex');
  const signatures = new Map(); // tool call id -> thought signature
  const usage = new Map();      // run tag -> { input, output, requests, models: { name: requests } }
  const exhausted = new Map();  // model -> time it can be used again
  let server = null; let port = 0; let starting = null;

  const remember = (id, sig) => { if (!sig) return; signatures.set(id, sig); if (signatures.size > 5000) signatures.delete(signatures.keys().next().value); };
  function toolCall(id, name, args, first) {
    const sig = signatures.get(id) || (first ? DUMMY_SIGNATURE : '');
    return { id, type: 'function', function: { name, arguments: args }, ...(sig ? { extra_content: { google: { thought_signature: sig } } } : {}) };
  }
  // "gemini-3.5-flash@low" = that model with low thinking (fewer tokens).
  function pickModel(requested) {
    const [name, effort] = String(requested || '').split('@');
    const model = /^gemini-[a-z0-9.-]+$/i.test(name) ? name : defaultModel;
    return { model, effort: ['none', 'low', 'medium', 'high'].includes(effort) ? effort : '' };
  }

  const usable = (m) => (exhausted.get(m) || 0) <= Date.now();
  async function post(key, body) {
    let response; let data = {};
    // Google sometimes answers "high demand" (503/500) or "too many per minute". Wait and try again.
    for (const wait of [0, 3000, 8000]) {
      if (wait) await new Promise((r) => setTimeout(r, wait));
      response = await fetch(GEMINI_CHAT, {
        method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
        body: JSON.stringify(body), signal: AbortSignal.timeout(300000),
      });
      const text = await response.text();
      data = {}; try { data = JSON.parse(text); } catch {}
      if (Array.isArray(data)) data = data[0] || {};
      const perMinute = response.status === 429 && /per minute/i.test(data?.error?.message || '');
      if (response.status !== 503 && response.status !== 500 && !perMinute) break;
    }
    return { response, data };
  }
  async function callGemini(body, tag) {
    const key = getKey();
    if (!key) { const e = new Error('Add your Gemini key in Sherlock first (This PC > Connections).'); e.status = 401; throw e; }
    // The asked model first, then the free fallbacks that still have quota today.
    const chain = [...new Set([body.model, ...fallbacks])].filter(usable);
    if (!chain.length) { const e = new Error('Every free Gemini model has used its daily limit. Try again later.'); e.status = 429; throw e; }
    let response; let data = {}; let served = '';
    for (const model of chain) {
      onRequest(model);
      ({ response, data } = await post(key, { ...body, model }));
      // A different model cannot read another model's thought signatures: use Google's stand-in.
      if (response.status === 400 && /signature/i.test(data?.error?.message || '')) {
        const plain = body.messages.map((m) => (m.tool_calls ? { ...m, tool_calls: m.tool_calls.map((c, i) => ({ ...c, ...(i === 0 ? { extra_content: { google: { thought_signature: DUMMY_SIGNATURE } } } : {}) })) } : m));
        ({ response, data } = await post(key, { ...body, model, messages: plain }));
      }
      if (response.status === 429) { exhausted.set(model, Date.now() + quotaWait(data?.error?.message)); continue; }
      served = model;
      break;
    }
    if (log && !response.ok) log({ error: response.status, message: String(data?.error?.message || '').slice(0, 300) });
    if (!response.ok) {
      const e = new Error(data?.error?.message || `Gemini returned ${response.status}`);
      e.status = response.status === 503 ? 529 : response.status; // 529 = "overloaded": the tools retry by themselves
      throw e;
    }
    data.servedModel = served;
    if (log) {
      const m = data.choices?.[0]?.message || {};
      log({ sent: body.messages.slice(-3).map((x) => `${x.role}${x.tool_calls ? `[calls:${x.tool_calls.map((c) => c.function.name).join(',')}]` : ''}: ${textOf(x.content).slice(0, 160)}`), tools: (body.tools || []).length,
        got: { finish: data.choices?.[0]?.finish_reason, text: textOf(m.content).slice(0, 200), calls: (m.tool_calls || []).map((c) => `${c.function?.name}(${String(c.function?.arguments).slice(0, 160)})`) } });
    }
    const u = usage.get(tag) || { input: 0, output: 0, requests: 0, models: {} };
    u.input += Number(data.usage?.prompt_tokens || 0); u.output += Number(data.usage?.completion_tokens || 0); u.requests += 1;
    u.models[served] = (u.models[served] || 0) + 1;
    usage.set(tag, u); if (usage.size > 200) usage.delete(usage.keys().next().value);
    return data;
  }
  function chatBody(model, effort, messages, tools, toolChoice, maxTokens, temperature) {
    const body = { model, messages };
    if (tools.length) { body.tools = tools; if (toolChoice) body.tool_choice = toolChoice; }
    if (maxTokens) body.max_tokens = Math.min(Number(maxTokens) || 8192, 65536);
    if (typeof temperature === 'number') body.temperature = temperature;
    if (effort) body.reasoning_effort = effort;
    return body;
  }

  // ── Anthropic messages (Claude Code) ──────────────────────────────────────
  function fromAnthropic(body) {
    const messages = [];
    const sys = typeof body.system === 'string' ? body.system : (body.system || []).map((b) => b.text || '').join('\n\n');
    if (sys) messages.push({ role: 'system', content: sys });
    const names = new Map();
    for (const m of body.messages || []) {
      const blocks = typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : (m.content || []);
      if (m.role === 'assistant') {
        const text = blocks.filter((b) => b.type === 'text').map((b) => b.text).join('');
        const calls = blocks.filter((b) => b.type === 'tool_use').map((b, i) => { names.set(b.id, b.name); return toolCall(b.id, b.name, JSON.stringify(b.input || {}), i === 0); });
        if (text || calls.length) messages.push({ role: 'assistant', content: text || null, ...(calls.length ? { tool_calls: calls } : {}) });
        continue;
      }
      for (const b of blocks) {
        if (b.type !== 'tool_result') continue;
        const out = textOf(b.content);
        messages.push({ role: 'tool', tool_call_id: b.tool_use_id, name: names.get(b.tool_use_id) || 'tool', content: (b.is_error ? `Error: ${out}` : out) || '(no output)' });
      }
      const parts = [];
      for (const b of blocks) {
        if (b.type === 'text' && b.text) parts.push({ type: 'text', text: b.text });
        else if (b.type === 'image' && b.source?.type === 'base64') parts.push({ type: 'image_url', image_url: { url: `data:${b.source.media_type};base64,${b.source.data}` } });
      }
      if (parts.length) messages.push({ role: 'user', content: parts.every((p) => p.type === 'text') ? parts.map((p) => p.text).join('\n') : parts });
    }
    const tools = (body.tools || []).filter((t) => t.input_schema && t.name).map((t) => ({ type: 'function', function: { name: t.name, description: t.description || '', parameters: cleanSchema(t.input_schema) } }));
    const tc = body.tool_choice;
    const toolChoice = !tc ? '' : tc.type === 'any' ? 'required' : tc.type === 'tool' ? { type: 'function', function: { name: tc.name } } : tc.type === 'none' ? 'none' : 'auto';
    return { messages, tools, toolChoice };
  }
  function toAnthropic(data, model) {
    const choice = data.choices?.[0] || {}; const msg = choice.message || {};
    const content = [];
    if (msg.content) content.push({ type: 'text', text: textOf(msg.content) });
    for (const c of msg.tool_calls || []) {
      const id = c.id || rid('toolu_'); remember(id, c.extra_content?.google?.thought_signature);
      content.push({ type: 'tool_use', id, name: c.function?.name || 'tool', input: safeJson(c.function?.arguments) });
    }
    const stop = (msg.tool_calls || []).length ? 'tool_use' : choice.finish_reason === 'length' ? 'max_tokens' : 'end_turn';
    return { id: rid('msg_'), type: 'message', role: 'assistant', model, content, stop_reason: stop, stop_sequence: null,
      usage: { input_tokens: Number(data.usage?.prompt_tokens || 0), output_tokens: Number(data.usage?.completion_tokens || 0) } };
  }
  function streamAnthropic(res, msg) {
    const send = (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify({ type: event, ...data })}\n\n`);
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
    send('message_start', { message: { ...msg, content: [], stop_reason: null, usage: { input_tokens: msg.usage.input_tokens, output_tokens: 0 } } });
    msg.content.forEach((b, index) => {
      if (b.type === 'text') {
        send('content_block_start', { index, content_block: { type: 'text', text: '' } });
        send('content_block_delta', { index, delta: { type: 'text_delta', text: b.text } });
      } else {
        send('content_block_start', { index, content_block: { type: 'tool_use', id: b.id, name: b.name, input: {} } });
        send('content_block_delta', { index, delta: { type: 'input_json_delta', partial_json: JSON.stringify(b.input) } });
      }
      send('content_block_stop', { index });
    });
    send('message_delta', { delta: { stop_reason: msg.stop_reason, stop_sequence: null }, usage: { output_tokens: msg.usage.output_tokens } });
    send('message_stop', {});
    res.end();
  }

  // ── OpenAI responses (Codex) ──────────────────────────────────────────────
  function fromResponses(body) {
    const system = [];
    if (body.instructions) system.push(body.instructions);
    const messages = [];
    const names = new Map();
    const custom = new Set();
    let pending = null; // consecutive tool calls form one assistant step
    const flush = () => { if (pending) { messages.push(pending); pending = null; } };
    const input = typeof body.input === 'string' ? [{ type: 'message', role: 'user', content: body.input }] : (body.input || []);
    for (const it of input) {
      const type = it.type || 'message';
      if (type === 'function_call' || type === 'custom_tool_call') {
        if (!pending) {
          const last = messages[messages.length - 1];
          pending = last && last.role === 'assistant' && !last.tool_calls ? messages.pop() : { role: 'assistant', content: null };
          pending.tool_calls = [];
        }
        const args = type === 'custom_tool_call' ? JSON.stringify({ input: it.input ?? '' }) : (it.arguments || '{}');
        names.set(it.call_id, it.name);
        pending.tool_calls.push(toolCall(it.call_id, it.name, args, pending.tool_calls.length === 0));
      } else if (type === 'function_call_output' || type === 'custom_tool_call_output') {
        flush();
        messages.push({ role: 'tool', tool_call_id: it.call_id, name: names.get(it.call_id) || 'tool', content: textOf(it.output) || '(no output)' });
      } else if (type === 'message') {
        flush();
        const parts = typeof it.content === 'string' ? [{ type: 'text', text: it.content }] : (it.content || []).map((c) => (
          c.type === 'input_image' ? { type: 'image_url', image_url: { url: c.image_url } } : { type: 'text', text: c.text || '' })).filter((p) => p.type !== 'text' || p.text);
        if (!parts.length) continue;
        if (it.role === 'system' || it.role === 'developer') { system.push(parts.map((p) => p.text || '').join('\n')); continue; }
        const content = parts.every((p) => p.type === 'text') ? parts.map((p) => p.text).join('\n') : parts;
        messages.push({ role: it.role === 'assistant' ? 'assistant' : 'user', content });
      } // reasoning items and others are dropped
    }
    flush();
    if (system.length) messages.unshift({ role: 'system', content: system.join('\n\n') });
    const tools = [];
    for (const t of body.tools || []) {
      if (t.type === 'function' && t.name) tools.push({ type: 'function', function: { name: t.name, description: t.description || '', parameters: cleanSchema(t.parameters || { type: 'object' }) } });
      else if (t.type === 'custom' && t.name) {
        custom.add(t.name);
        tools.push({ type: 'function', function: { name: t.name, description: `${t.description || ''}\nPut the whole raw text in "input".`.trim(), parameters: { type: 'object', properties: { input: { type: 'string', description: 'The raw input text' } }, required: ['input'] } } });
      }
    }
    const tc = body.tool_choice;
    const toolChoice = !tc ? '' : typeof tc === 'string' ? tc : tc.name ? { type: 'function', function: { name: tc.name } } : 'auto';
    return { messages, tools, toolChoice, custom };
  }
  function toResponses(data, model, custom) {
    const msg = data.choices?.[0]?.message || {};
    const output = [];
    const text = textOf(msg.content);
    if (text) output.push({ type: 'message', id: rid('msg_'), role: 'assistant', status: 'completed', content: [{ type: 'output_text', text, annotations: [] }] });
    for (const c of msg.tool_calls || []) {
      const callId = c.id || rid('call_'); remember(callId, c.extra_content?.google?.thought_signature);
      const name = c.function?.name || 'tool';
      if (custom.has(name)) output.push({ type: 'custom_tool_call', id: rid('ctc_'), call_id: callId, name, input: String(safeJson(c.function?.arguments).input ?? c.function?.arguments ?? ''), status: 'completed' });
      else output.push({ type: 'function_call', id: rid('fc_'), call_id: callId, name, arguments: c.function?.arguments || '{}', status: 'completed' });
    }
    const input = Number(data.usage?.prompt_tokens || 0); const out = Number(data.usage?.completion_tokens || 0);
    return { id: rid('resp_'), object: 'response', created_at: Math.floor(Date.now() / 1000), status: 'completed', model, output,
      usage: { input_tokens: input, output_tokens: out, total_tokens: input + out, input_tokens_details: { cached_tokens: 0 }, output_tokens_details: { reasoning_tokens: 0 } } };
  }
  function streamResponses(res, resp) {
    let seq = 0;
    const send = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, sequence_number: seq++, ...data })}\n\n`);
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
    send('response.created', { response: { ...resp, status: 'in_progress', output: [] } });
    resp.output.forEach((item, output_index) => {
      if (item.type === 'message') {
        send('response.output_item.added', { output_index, item: { ...item, status: 'in_progress', content: [] } });
        const part = item.content[0];
        send('response.content_part.added', { item_id: item.id, output_index, content_index: 0, part: { ...part, text: '' } });
        send('response.output_text.delta', { item_id: item.id, output_index, content_index: 0, delta: part.text });
        send('response.output_text.done', { item_id: item.id, output_index, content_index: 0, text: part.text });
        send('response.content_part.done', { item_id: item.id, output_index, content_index: 0, part });
      } else {
        send('response.output_item.added', { output_index, item: { ...item, status: 'in_progress' } });
        if (item.type === 'function_call') send('response.function_call_arguments.done', { item_id: item.id, output_index, arguments: item.arguments });
      }
      send('response.output_item.done', { output_index, item });
    });
    send('response.completed', { response: resp });
    res.end();
  }

  // ── HTTP ──────────────────────────────────────────────────────────────────
  function authTag(req) {
    const raw = String(req.headers['x-api-key'] || req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    const [t, tag = 'chat'] = raw.split('.');
    const a = Buffer.from(t || ''); const b = Buffer.from(token);
    return a.length === b.length && crypto.timingSafeEqual(a, b) ? tag.slice(0, 64) : null;
  }
  function readBody(req) {
    return new Promise((resolve, reject) => {
      const chunks = []; let size = 0;
      req.on('data', (c) => { size += c.length; if (size > MAX_BODY) { reject(Object.assign(new Error('Request too large'), { status: 413 })); req.destroy(); } else chunks.push(c); });
      req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); } catch { reject(Object.assign(new Error('Bad JSON'), { status: 400 })); } });
      req.on('error', reject);
    });
  }
  async function handle(req, res) {
    const url = new URL(req.url, 'http://127.0.0.1');
    const p = url.pathname.replace(/\/+$/, '');
    const isAnthropic = p.endsWith('/messages') || p.endsWith('/messages/count_tokens');
    // chat path: "/v1/chat/completions"
    const fail = (status, message) => {
      if (res.headersSent) { res.end(); return; }
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(isAnthropic ? { type: 'error', error: { type: status === 429 ? 'rate_limit_error' : status === 529 ? 'overloaded_error' : status === 401 ? 'authentication_error' : 'api_error', message } } : { error: { message, type: 'api_error', code: status } }));
    };
    const tag = authTag(req);
    if (!tag) return fail(401, 'Not allowed.');
    try {
      if (req.method === 'GET' && p.endsWith('/models')) {
        res.writeHead(200, { 'content-type': 'application/json' });
        return res.end(JSON.stringify({ object: 'list', data: [{ id: defaultModel, object: 'model', type: 'model', display_name: defaultModel }] }));
      }
      if (req.method !== 'POST') return fail(404, 'Not found.');
      const body = await readBody(req);
      if (p.endsWith('/messages/count_tokens')) {
        res.writeHead(200, { 'content-type': 'application/json' });
        return res.end(JSON.stringify({ input_tokens: Math.ceil(JSON.stringify(body).length / 4) }));
      }
      const { model, effort } = pickModel(body.model);
      if (p.endsWith('/messages')) {
        const { messages, tools, toolChoice } = fromAnthropic(body);
        const data = await callGemini(chatBody(model, effort, messages, tools, toolChoice, body.max_tokens, body.temperature), tag);
        const msg = toAnthropic(data, body.model || model);
        if (body.stream) return streamAnthropic(res, msg);
        res.writeHead(200, { 'content-type': 'application/json' });
        return res.end(JSON.stringify(msg));
      }
      if (p.endsWith('/chat/completions')) {
        // Hermes speaks Gemini's own format already; the bridge adds quota fallback and signatures.
        const messages = (body.messages || []).map((m) => (m.role === 'assistant' && m.tool_calls ? { ...m, tool_calls: m.tool_calls.map((c, i) => (c.extra_content ? c : toolCall(c.id, c.function?.name, c.function?.arguments || '{}', i === 0))) } : m));
        const tools = (body.tools || []).map((t) => (t.function ? { ...t, function: { ...t.function, parameters: cleanSchema(t.function.parameters || { type: 'object' }) } } : t));
        const data = await callGemini(chatBody(model, effort, messages, tools, body.tool_choice, body.max_tokens || body.max_completion_tokens, body.temperature), tag);
        const msg = data.choices?.[0]?.message || {};
        for (const c of msg.tool_calls || []) { if (!c.id) c.id = rid('call_'); remember(c.id, c.extra_content?.google?.thought_signature); }
        if (!body.stream) { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify(data)); }
        res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
        const base = { id: data.id || rid('chatcmpl-'), object: 'chat.completion.chunk', created: Math.floor(Date.now() / 1000), model: data.model || model };
        const delta = { role: 'assistant', content: msg.content || '', ...(msg.tool_calls ? { tool_calls: msg.tool_calls.map((c, index) => ({ index, ...c })) } : {}) };
        res.write(`data: ${JSON.stringify({ ...base, choices: [{ index: 0, delta, finish_reason: null }] })}\n\n`);
        res.write(`data: ${JSON.stringify({ ...base, choices: [{ index: 0, delta: {}, finish_reason: data.choices?.[0]?.finish_reason || 'stop' }], usage: data.usage })}\n\n`);
        res.write('data: [DONE]\n\n');
        return res.end();
      }
      if (p.endsWith('/responses')) {
        const { messages, tools, toolChoice, custom } = fromResponses(body);
        const data = await callGemini(chatBody(model, effort, messages, tools, toolChoice, body.max_output_tokens, body.temperature), tag);
        const resp = toResponses(data, body.model || model, custom);
        if (body.stream !== false) return streamResponses(res, resp);
        res.writeHead(200, { 'content-type': 'application/json' });
        return res.end(JSON.stringify(resp));
      }
      return fail(404, 'Not found.');
    } catch (e) {
      return fail(e.status && e.status >= 400 && e.status < 600 ? e.status : 502, e.message || 'Gemini bridge error');
    }
  }

  function start() {
    if (server && port) return Promise.resolve(port);
    if (starting) return starting;
    starting = new Promise((resolve, reject) => {
      server = http.createServer((req, res) => { handle(req, res).catch(() => { try { res.end(); } catch {} }); });
      server.requestTimeout = 0; server.headersTimeout = 60000;
      server.once('error', (e) => { starting = null; server = null; reject(e); });
      server.listen(0, '127.0.0.1', () => { port = server.address().port; starting = null; resolve(port); });
    });
    return starting;
  }
  function stop() { try { server?.close(); } catch {} server = null; port = 0; }

  return {
    start, stop,
    url: () => (port ? `http://127.0.0.1:${port}` : ''),
    tokenFor: (tag = 'chat') => `${token}.${String(tag).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64) || 'chat'}`,
    usage: (tag) => usage.get(String(tag).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64)) || { input: 0, output: 0, requests: 0, models: {} },
    // Can this model (or one of the fallbacks) still answer today?
    available: (model = defaultModel) => [model, ...fallbacks].some(usable),
    exhausted: () => Object.fromEntries([...exhausted].filter(([, t]) => t > Date.now())),
    defaultModel,
    // exposed for tests
    _internal: { cleanSchema, fromAnthropic, toAnthropic, fromResponses, toResponses },
  };
}

module.exports = { createGeminiBridge };
