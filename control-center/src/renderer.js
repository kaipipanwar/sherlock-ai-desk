import { openSetupWizard } from './setup-wizard.js';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
// (Claude Code, 2026-12-04) The WebGL add-on is loaded only when it is switched on (see gpuText): a smaller start.
import '@fontsource-variable/sora';
import '@fontsource-variable/jetbrains-mono';
import '@fontsource/rajdhani/500.css';
import '@fontsource/rajdhani/600.css';
import '@fontsource/rajdhani/700.css';
import './styles.css';
import './hud.css';
import './glass.css';
import './tech.css';
import './tactical.css';
import './glass-all.css';
import './os.css'; // (Claude Code, 2026-12-02) Sherlock OS layer: tabs, dock, palette, rest mode
import './perf.css'; // (2026-12-05) light looks by hardware level
import { clock } from './breath.js';

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const esc = (value = '') => String(value).replace(/[&<>"']/g, (char) => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[char]));
const fmtBytes = (n) => {
  if (!Number.isFinite(Number(n))) return '—';
  const value = Number(n);
  if (value < 1024 ** 3) return `${(value / 1024 ** 2).toFixed(0)} MB`;
  return `${(value / 1024 ** 3).toFixed(1)} GB`;
};
const fmtReading = (value, suffix = '') => {
  if (value === '' || value == null || !Number.isFinite(Number(value))) return '—';
  return `${Number(value).toLocaleString(undefined,{maximumFractionDigits:1})}${suffix}`;
};
const relative = (stamp) => {
  if (!stamp) return 'not recorded';
  const mins = Math.max(0, Math.round((Date.now() - Date.parse(stamp)) / 60000));
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  if (mins < 1440) return `${Math.floor(mins / 60)}h ago`;
  return `${Math.floor(mins / 1440)}d ago`;
};

// xterm colours: the Sherlock palette (--term-bg, --ink, --inhale and the state colours).
const XTERM_THEME = { background:'#05080A', foreground:'#E9F2F1', cursor:'#7FE3D0', cursorAccent:'#05080A', selectionBackground:'rgba(127,227,208,0.25)',
  black:'#0B1115', red:'#FF7A85', green:'#8FE0A0', yellow:'#FFB454', blue:'#6FB8FF', magenta:'#B9A4FF', cyan:'#7FE3D0', white:'#A9BBBD',
  brightBlack:'#566A70', brightRed:'#FF7A85', brightGreen:'#8FE0A0', brightYellow:'#FFB454', brightBlue:'#6FB8FF', brightMagenta:'#B9A4FF', brightCyan:'#7FE3D0', brightWhite:'#E9F2F1' };
const LOCAL_MODEL = 'mimo-v2.6:9b-q4_K_M'; // Xiaomi MiMo v2.6 9B (Nov 2026), fits the 8 GB GPU

const state = {
  page: 'overview',
  homeSection: 'hq',
  route: 'local',
  provider: 'claude',
  providers: [],
  models: [],
  installedModels: [],
  installedRaw: [],
  selectedModel: localStorage.getItem('sherlock-model') || '',
  hermesModels: [],
  spy: false, // spy mode (Heretic, incognito); never saved, always off at start
  deep: false, // (2026-12-01) Deep Think: Qwen 27B on this PC answers; always off at start
  hermesDefaultModel: '',
  hermesModelSelection: '',
  runningModel: '',
  claudeModel: localStorage.getItem('sherlock-claude-model') || 'cloud',
  codexModel: localStorage.getItem('sherlock-codex-model') || 'cloud',
  choices: {}, // nothing is connected when Sherlock starts (2026-11-17)
  deepseekModel: '',
  keys: {},
  orFree: [],
  sherlockRoutes: null,
  sherlockAuto: false, // Smart for Sherlock: only when the user picks Smart
  sherlockLastModel: '',
  sherlockLastInfo: '',
  hermesConnected: [],
  brain: null,
  snapshot: null,
  usage: null,
  reports: [],
  resources: [],
  agents: [],
  agentsAvailable: false,
  agentCreationAvailable: false,
  interfaces: [],
  selectedInterface: '',
  scan: null,
  scanning: false,
  terminal: null,
  terminalId: null,
  terminalProfile: 'shell',
  runningProfile: null,
  terminalUnlisten: null,
  audio: null,
  mediaRecorder: null,
  recorderChunks: [],
  chart: [],
  chat: [],
  hqAnswerError: '',
  busy: false,
  memoryNotes: JSON.parse(localStorage.getItem('sherlock-memory-notes') || '[]'),
  speakReplies: localStorage.getItem('sherlock-speak') !== 'false',
  runningSince: 0,
  sherlockOn: true,
  sherlockTasks: localStorage.getItem('sherlock-sherlock-tasks') !== 'false', // Sherlock may hand work to the other AIs
  liveTasks: new Map(), // Sherlock tasks running now: tag -> { harness, model, modelName, models, judge, label }
  sherlockTerminal: false, // the terminal shows the Sherlock terminal (no PowerShell behind it)
  smartHarness: '', // Claude Code, Codex or Hermes in Smart mode (runs in the Sherlock-style terminal)
  smartFlash: null, // { model, until }: the model Smart just answered with, glows a short time
  feed: [], // the Reports log: { t, who, text, kind, model }
  daily: {}, // today's usage per AI: { pct, note } // { harness, model } while Sherlock has handed a task to another AI
};

function provider(id) { return state.providers.find((item) => item.id === id); }
function modelLabel() { return state.selectedModel || 'Local model unavailable'; }
function modelBadge(name = '') { return /mimo/i.test(name) ? 'M' : (name.match(/[a-z0-9]/i)?.[0] || 'M').toUpperCase(); }
function activeRouteName() { return state.route === 'local' ? 'Sherlock · local' : (provider(state.route)?.label || state.route); }
// ── The Sherlock mark (2026-11-17) ──────────────────────────────────
// ONE mark for Sherlock everywhere: a glowing orange circle with thin rings, turning segmented arcs
// and a faint tick ring around it, in the style of the Iron-Man SHERLOCK screens. No letters in it.
// sherlockMark(size) gives HTML (rail, cards, lists); sherlockMarkG(r) gives an SVG <g> for the brain graph.
// The look and the motion live in glass.css (.jm). The colour follows the data-state of its parent.
function sherlockMarkParts() {
  return '<circle class="jm-glow" cx="50" cy="50" r="34" fill="url(#jm-glow)"/>'
    + '<circle class="jm-ring jm-ring-out" cx="50" cy="50" r="46"/>'
    + '<circle class="jm-ticks" cx="50" cy="50" r="42" pathLength="120"/>'
    + '<circle class="jm-arc jm-arc-a" cx="50" cy="50" r="37" pathLength="100"/>'
    + '<circle class="jm-arc jm-arc-b" cx="50" cy="50" r="31.5" pathLength="100"/>'
    + '<circle class="jm-ring jm-ring-in" cx="50" cy="50" r="26"/>'
    + '<circle class="jm-core-halo" cx="50" cy="50" r="20" fill="url(#jm-core)"/>'
    + '<circle class="jm-core" cx="50" cy="50" r="16"/>'
    + '<circle class="jm-spark" cx="50" cy="50" r="7"/>';
}
function sherlockMark(size = 28) {
  return '<svg class="jm" width="' + size + '" height="' + size + '" viewBox="0 0 100 100" aria-hidden="true" focusable="false">' + sherlockMarkParts() + '</svg>';
}
// The same mark as an SVG group centred on (0,0), about "r" wide from the middle to the outer ring.
// The inner circle is the only part that takes clicks (class jm-hit), so only it opens Sherlock.
function sherlockMarkG(r) {
  const k = (r / 46).toFixed(4);
  return '<g class="jm jm-g" transform="scale(' + k + ') translate(-50 -50)">' + sherlockMarkParts() + '<circle class="jm-hit" cx="50" cy="50" r="22"/></g>';
}
// Shared gradients for every mark, put in the page once (hidden, takes no space).
function sherlockMarkDefs() {
  if (document.getElementById('jm-defs')) return;
  const host = document.createElement('div');
  host.id = 'jm-defs';
  host.setAttribute('aria-hidden', 'true');
  host.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden';
  host.innerHTML = '<svg width="0" height="0" focusable="false"><defs>'
    + '<radialGradient id="jm-glow"><stop offset="0" stop-color="#FFB27A" stop-opacity=".9"/><stop offset=".45" stop-color="#FF7A2F" stop-opacity=".45"/><stop offset="1" stop-color="#E2531B" stop-opacity="0"/></radialGradient>'
    + '<radialGradient id="jm-core"><stop offset="0" stop-color="#FFF3E8"/><stop offset=".35" stop-color="#FFB27A"/><stop offset=".8" stop-color="#FF7A2F"/><stop offset="1" stop-color="#FF7A2F" stop-opacity=".0"/></radialGradient>'
    + '</defs></svg>';
  (document.body || document.documentElement).appendChild(host);
}
if (document.body) sherlockMarkDefs(); else document.addEventListener('DOMContentLoaded', sherlockMarkDefs);
// The small picture for an AI (harness): Sherlock gets the mark, the others their logo file.
const harnessImg = (item, size = 22) => (item.id === 'local' ? sherlockMark(size) : '<img src="./assets/logos/' + item.logo + '" alt="">');

// Grouped: the three that run on this PC first, then the cloud tools.
// Keeping each group together stops the model threads from crossing.
const harnesses = [
  { id:'local', label:'Sherlock', logo:'sherlock.svg', color:'#bafbe2' },
  { id:'hermes', label:'Hermes', logo:'real/hermesagent.svg', color:'#f0a33a' },
  { id:'claude', label:'Claude Code', logo:'real/claudecode-color.svg', color:'#d97757' },
  { id:'codex', label:'Codex', logo:'real/codex-color.svg', color:'#10a37f' },
  // (2026-11-18) Sherlock uses Antigravity now, so it has its own tile (Gemini Pro plan, through agy.exe).
  { id:'antigravity', label:'Antigravity', logo:'real/antigravity-color.svg', color:'#4f8cff' },
];
// Sherlock is the master: he sits on top in the middle of the board, not in the numbered AI list (2026-11-18).
const SHERLOCK_ID = 'local';
const boardHarnesses = () => harnesses.filter((h) => h.id !== SHERLOCK_ID);
const harnessById = (id) => harnesses.find((item) => item.id === id);

// ── Models ──────────────────────────────────────────────────────────────
// One node per model. `launch` says, for each harness that can really run it,
// the exact model value that harness is started with ('' = the tool's own default).
// Ollama names must be installed in Ollama; cloud ones need `ollama signin` (free).
const CLAUDE_LOCAL_MODEL = 'mimo-claude'; // MiMo, 32k context, for Claude Code
const CODEX_LOCAL_MODEL = 'mimo-codex';   // MiMo, 40k context, for Codex and DeepSeek
const HERETIC_MODEL = 'heretic';                // Heretic, 8k, for spy mode
const HERETIC_HERMES_MODEL = 'heretic-hermes';  // Heretic, 64k, for Hermes (it needs 64k)
const HERETIC_CLAUDE_MODEL = 'heretic-claude';  // Heretic, 32k, for Claude Code
const HERETIC_CODEX_MODEL = 'heretic-codex';    // Heretic, 64k, for Codex and DeepSeek (Codex starts with ~57k tokens)
const OLLAMA_HARNESSES = ['local', 'hermes', 'claude', 'codex'];
const viaOllama = (name) => Object.fromEntries(OLLAMA_HARNESSES.map((h) => [h, name]));
const MODEL_NODES = [
  { id:'gemma', label:'MiMo', logo:'real/xiaomimimo.svg', color:'#ff6900', where:'this PC',
    launch:{ local:LOCAL_MODEL, hermes:LOCAL_MODEL, claude:CLAUDE_LOCAL_MODEL, codex:CODEX_LOCAL_MODEL } },
  // (Claude Code, 2026-11-28) Heretic: uncensored Qwen3.5-9B on this PC. Harnesses use it like MiMo; Sherlock uses it only
  // through the spy button (no 'local' entry). Only one local model runs at a time (main.cjs oneLocalModel).
  { id:'heretic', label:'Heretic', logo:'spy.svg', color:'#c084fc', where:'this PC, uncensored',
    launch:{ hermes:HERETIC_HERMES_MODEL, claude:HERETIC_CLAUDE_MODEL, codex:HERETIC_CODEX_MODEL, deepseek:HERETIC_CODEX_MODEL } },
  { id:'deepseek', label:'DeepSeek', logo:'real/deepseek-color.svg', color:'#4d6bfe', where:'cloud',
    launch:{ ...viaOllama('deepseek-v4.1-flash:cloud'), deepseek:'' } },
  { id:'kimi', label:'Kimi', logo:'real/kimi-color.svg', color:'#c7d2fe', where:'free cloud', launch:viaOllama('kimi-k3:cloud') },
  { id:'glm', label:'GLM', logo:'real/zhipu-color.svg', color:'#3859ff', where:'free cloud', launch:viaOllama('glm-5.3-flash:cloud') },
  { id:'gptoss', label:'GPT-OSS', logo:'real/openai.svg', color:'#7fd6b4', where:'free cloud', launch:{ ...viaOllama('gpt-oss:120b-cloud'), antigravity:'agy:gpt-oss' } },
  { id:'claude', label:'Claude', logo:'real/claude-color.svg', color:'#d97757', where:'cloud', launch:{ claude:'', antigravity:'agy:claude' } },
  { id:'gpt', label:'GPT', logo:'real/openai.svg', color:'#10a37f', where:'cloud', launch:{ codex:'', hermes:'gpt-5.6-sol' } },
  // hidden:true = the free cloud brains now live inside "Free Brains" (2026-11-17): no node of their own.
  // (2026-11-18) Gemini has its own tile again: Sherlock, Hermes, Claude Code and Codex (free key) and Antigravity (Pro plan) use it.
  { id:'gemini', label:'Gemini', logo:'real/gemini-color.svg', color:'#4285f4', where:'cloud', launch:{ hermes:'gemini-3.5-flash', local:'gemini:gemini-3.5-flash', claude:'gemini-bridge', codex:'gemini-bridge', antigravity:'agy:gemini' } },
  { id:'openrouter', hidden:true, label:'OpenRouter', logo:'real/openrouter.svg', color:'#a5b4fc', where:'free cloud', launch:{ local:'OR', hermes:'OR', claude:'OR' } },
  // Free Brains (internal id 'smart'): the AI picks a free brain for each task by how hard it is
  // (easy on this PC, harder in the free cloud: OpenRouter, Gemini, Groq, Mistral, NVIDIA...). (2026-11-17)
  { id:'smart', label:'Free Brains', logo:'smart.svg', color:'#ffd166', where:'free cloud, picks per task', launch:{ local:'smart', hermes:'smart', claude:'smart', codex:'smart' } },
  // (Claude Code, 2026-11-30) Kaggle Spy: a TOOL, not a model you link. An uncensored AI on Kaggle's free GPUs
  // (main: kaggle/spy.cjs). Clicking the tile opens the Kaggle Spy page. Videos were dropped on 2026-11-29.
  // (Claude Code, 2026-12-02) Qwen 27B (Deep Think, colibri on this PC): a TOOL like Kaggle Spy. Click = its own terminal tab.
  { id:'qwen27', tool:true, engine:'qwen', label:'Qwen 27B', logo:'qwen-local.svg', color:'#9fb4ff', where:'this PC, deep think',
    launch:Object.fromEntries(['local', 'hermes', 'claude', 'codex', 'antigravity'].map((h) => [h, 'tool:qwen'])) },
  { id:'kaggle-spy', tool:true, engine:'kspy', label:'Kaggle Spy', logo:'spy.svg', color:'#20beff', where:'free GPU, uncensored',
    launch:Object.fromEntries(['local', 'hermes', 'claude', 'codex', 'antigravity'].map((h) => [h, 'tool:spy'])) },
];
const isToolNode = (id) => !!nodeById(id)?.tool;
// Who started the Kaggle Spy session that is on now ('you', 'phone', or a harness id such as 'claude').
const kspyOn = () => !!state.kspy?.on;
const kspyBy = () => (kspyOn() ? [String(state.kspy.by || 'you').toLowerCase()] : []);
// The line under the Kaggle Spy tile: off, starting (with progress) or ready.
// The line under the Qwen 27B tile (Claude Code, 2026-12-02).
function qwenSub() {
  if (/qwen/i.test(state.resources?.gpuOwner || '')) return 'on the GPU now';
  if (typeof tabs !== 'undefined' && [...tabs.values()].some((t) => t.live && t.profile === 'qwen')) return 'tab open';
  return 'click to open · private';
}
function kaggleSub() {
  const k = state.kspy;
  if (!k?.on) return 'off · click to start';
  return k.ready ? 'ready · uncensored' : (k.text || 'starting');
}
// How many free cloud brains have a key (Free Brains sub-label). (2026-11-17)
const FREE_KEY_NAMES = ['openrouter', 'gemini', 'groq', 'mistral', 'nvidia', 'freellm'];
// Built-in free keys plus the working ones pasted in Settings > Any free AI.
// keylessCount (2026-11-22): Pollinations and LLM7 need no key, so they always count.
const freeBrainCount = () => FREE_KEY_NAMES.filter((k) => !!state.keys?.[k]).length + (state.customReady || 0) + (Number(state.keys?.keylessCount) || 0);
const freeBrainSub = () => {
  const n = freeBrainCount();
  const hit = state.smartFlash && state.smartFlash.until > Date.now() ? nodeById(state.smartFlash.model) : null;
  const last = hit ? `answered: ${hit.label}` : '';
  return last ? last : n ? `${n} free brain${n === 1 ? '' : 's'}` : 'free cloud';
};
// The free OpenRouter model Sherlock uses for every harness (from the live free list).
function orChoice() {
  const list = state.orFree || [];
  const saved = localStorage.getItem('sherlock-or-model') || '';
  if (list.some((m) => m.id === `openrouter:${saved}`)) return saved;
  const pick = list.find((m) => /gemma-4-31b/i.test(m.id)) || list[0];
  return pick ? pick.id.slice(11) : '';
}
const resolveLaunch = (value) => (value === 'OR' ? (orChoice() ? `openrouter:${orChoice()}` : '') : value);
const HERMES_ACCOUNT = { 'gpt-5.6-sol':'openai-codex', 'gemini-3.5-flash':'gemini' };
const DEFAULT_MODEL = { local:'gemma', hermes:'gemma', claude:'claude', codex:'gpt' };
const nodeById = (id) => MODEL_NODES.find((node) => node.id === id);
const installedBase = () => new Set(state.installedModels.map((name) => name.replace(/:latest$/, '')));
const isOllamaName = (value) => !!value && !HERMES_ACCOUNT[value];

// Can this harness really start this model right now (installed / configured)?
function canRun(harnessId, node) {
  const value = node.launch[harnessId];
  if (value === undefined) return false;
  if (value === '') return true; // the tool's own account/model
  if (value === 'smart') return true;
  if (value.startsWith('tool:')) return true; // a tool every AI can call (Kaggle Spy)
  if (value.startsWith('agy:')) { const p = provider('antigravity'); return !!p && p.state !== 'missing'; }
  if (value === 'OR') return !!(state.keys?.openrouter && orChoice());
  if (value.startsWith('gemini:') || value === 'gemini-bridge') return !!state.keys?.gemini;
  if (value === 'freellm:auto') return !!state.keys?.freellm;
  if (harnessId === 'hermes') return HERMES_ACCOUNT[value] ? true : state.hermesModels.includes(value) && (value !== HERETIC_HERMES_MODEL || installedBase().has(value));
  return installedBase().has(value.replace(/:latest$/, ''));
}
function modelCatalog() {
  const usage = state.usage?.providers || {};
  // Only models some AI here can really use (paid-only ones stay hidden).
  return MODEL_NODES.filter((node) => !node.hidden && harnesses.some((h) => canRun(h.id, node))).map((node) => ({
    ...node,
    installed: harnesses.some((h) => canRun(h.id, node)),
    sub: node.id === 'claude' ? (usage.claude?.currentModel || 'cloud') : node.id === 'gpt' ? (usage.codex?.currentModel || 'cloud') : node.id === 'smart' ? freeBrainSub() : node.id === 'qwen27' ? qwenSub() : node.id === 'kaggle-spy' ? kaggleSub() : node.where,
  }));
}
// Every model a harness can really run. Drawn as threads; only the live one glows.
function harnessOptions(harnessId) {
  return MODEL_NODES.filter((node) => !node.hidden && canRun(harnessId, node)).map((node) => node.id);
}
function loadChoices() { try { return JSON.parse(localStorage.getItem('sherlock-model-choice') || '{}') || {}; } catch { return {}; } }
// The model each harness is set to use.
function linkedModel(harnessId) {
  // No default any more (2026-11-17): an AI has a model only after he picks one.
  let chosen = state.choices?.[harnessId];
  // An old link to OpenRouter / Gemini now shows as Free Brains (2026-11-17).
  if (nodeById(chosen)?.hidden) chosen = 'smart';
  return chosen && harnessOptions(harnessId).includes(chosen) ? chosen : '';
}
function launchModel(harnessId) {
  // A hidden free brain (OpenRouter, Gemini) still launches as itself; only the display says Free Brains. (2026-11-17)
  const raw = state.choices?.[harnessId];
  const node = nodeById(nodeById(raw)?.hidden && harnessOptions(harnessId).includes('smart') ? raw : linkedModel(harnessId));
  return node ? resolveLaunch(node.launch[harnessId] || '') : '';
}
// Harnesses that can be switched to this model (more than one choice).
function linkableHarnesses(model) {
  if (!model) return [];
  const brains = (id) => harnessOptions(id).filter((m) => !isToolNode(m));
  return harnesses.filter((item) => brains(item.id).length > 1 && brains(item.id).includes(model.id)).map((item) => item.id);
}
// The one thing that is live: the AI running in the terminal; otherwise Sherlock.
function liveHarness() {
  const firstTask = [...state.liveTasks.values()].find((t) => harnessById(t.harness));
  if (firstTask) return firstTask.harness;
  if (state.runningProfile && harnessById(state.runningProfile)) return state.runningProfile;
  // DeepSeek counts as live only after it really started in this session.
  if (state.route === 'deepseek' && state.deepseekRunning) return 'deepseek';
  // The Sherlock terminal: Sherlock, or the AI that runs there in Smart mode.
  if (state.sherlockTerminal && state.terminal) return state.smartHarness || 'local';
  return ''; // nothing is connected
}
function nodeForLaunch(harnessId, value) {
  if (String(value || '').startsWith('openrouter:')) return 'smart';
  const hit = MODEL_NODES.find((node) => node.launch[harnessId] !== undefined && resolveLaunch(node.launch[harnessId] || '').replace(/:latest$/, '') === (value || '').replace(/:latest$/, ''))?.id || '';
  return nodeById(hit)?.hidden ? 'smart' : hit;
}
function liveModel() {
  const firstTask = [...state.liveTasks.values()].find((t) => harnessById(t.harness) && nodeById(t.model));
  if (firstTask) return firstTask.model;
  const id = liveHarness();
  if (!id) return '';
  if (id === state.runningProfile) return nodeForLaunch(id, state.runningModel) || linkedModel(id);
  if (id === 'deepseek') return nodeForLaunch('deepseek', state.deepseekModel) || linkedModel(id);
  return linkedModel(id);
}
function modelName(modelId) { return nodeById(modelId)?.label || 'no model'; }
// Everything running right now, each with its exact model:
// the AI in the terminal, and the AI Sherlock handed a task to. Both can run at once.
function livePairs() {
  const list = [];
  if (state.runningProfile && harnessById(state.runningProfile)) {
    const value = String(state.runningModel || '');
    list.push({ harness: state.runningProfile, model: nodeForLaunch(state.runningProfile, value) || linkedModel(state.runningProfile),
      name: value.startsWith('openrouter:') ? value.slice(11).replace(/:free$/, '').split('/').pop() : '' });
  }
  // The Sherlock terminal: its AI -> the model picked (or Smart). In Smart mode the model
  // that answered a moment ago glows too.
  const sh = state.sherlockTerminal && state.terminal ? (state.smartHarness || 'local') : '';
  if (sh && linkedModel(sh)) list.push({ harness: sh, model: linkedModel(sh), name: '' });
  if (sh && linkedModel(sh) === 'smart' && state.smartFlash && state.smartFlash.until > Date.now() && nodeById(state.smartFlash.model)) list.push({ harness: sh, model: state.smartFlash.model, name: '' });
  // Every model every Sherlock task is using right now (one task can use several, e.g. a main
  // model plus a small one for background jobs), and MiMo while it grades a result.
  for (const t of state.liveTasks.values()) {
    if (!harnessById(t.harness)) continue;
    const models = t.models?.length ? t.models : [{ node: t.model, name: t.modelName }];
    models.forEach((m) => { if (nodeById(m.node)) list.push({ harness: t.harness, model: m.node, name: m.name || '', bySherlock: true }); });
    if (t.judge && nodeById(t.judge.node)) list.push({ harness: t.judge.harness, model: t.judge.node, name: t.judge.name, bySherlock: true });
  }
  // An AI that started Kaggle Spy (CLI with SHERLOCK_AGENT=claude/codex/...) is wired to the Kaggle Spy tile while it is on.
  kspyBy().forEach((by) => { if (harnessById(by)) list.push({ harness: by, model: 'kaggle-spy', name: '' }); });
  // Free cloud brains show as Free Brains; the exact brain that answered stays as the name (2026-11-17).
  list.forEach((p) => { const n = nodeById(p.model); if (n?.hidden) { p.name = p.name || n.label; p.model = 'smart'; } });
  // One entry per wire: the same harness + model family only once, with all exact names.
  const merged = new Map();
  list.forEach((p) => {
    const key = `${p.harness}>${p.model}`;
    const had = merged.get(key);
    if (!had) merged.set(key, { ...p });
    else if (p.name && !String(had.name).split(' + ').includes(p.name)) had.name = had.name ? `${had.name} + ${p.name}` : p.name;
  });
  return [...merged.values()];
}
const livePairsFor = (harnessId) => livePairs().filter((p) => p.harness === harnessId);
// What Sherlock uses right now (2026-11-18): the AIs he handed a task to (left wires) and the models
// he uses himself to answer, understand a request, check or grade work (right wires).
function sherlockUsing() {
  const ais = new Set();
  const addAi = (h) => { if (h && h !== SHERLOCK_ID && harnessById(h)) ais.add(h); };
  for (const t of state.liveTasks.values()) { addAi(t.harness); addAi(t.judge?.harness); } // the AI doing it, and the one checking it
  (state.sherlockAgents || new Set()).forEach(addAi);
  // (Claude Code, 2026-11-22) Sherlock also uses an AI when he opened it from the chat ("ask Codex to…")
  // and while he drives one in the Free Brains terminal. Before, those wires stayed dark.
  if (state.sherlockOpened && state.runningProfile === state.sherlockOpened && state.terminalId) addAi(state.sherlockOpened);
  if (state.sherlockTerminal && state.terminal) addAi(state.smartHarness);
  const models = new Set();
  const add = (id) => { const n = nodeById(id); if (n) models.add(n.hidden ? 'smart' : n.id); };
  livePairs().filter((p) => p.harness === SHERLOCK_ID).forEach((p) => add(p.model));
  if (state.sherlockFlash && state.sherlockFlash.until > Date.now()) add(state.sherlockFlash.model);
  // Thinking in the chat, or understanding / checking a task in the background.
  if (state.busy || state.sherlockShaping || state.sherlockAgents?.has(SHERLOCK_ID)) add(state.sherlockAuto || !linkedModel(SHERLOCK_ID) ? 'smart' : linkedModel(SHERLOCK_ID));
  // Kaggle Spy is on (started by you or the phone): Sherlock's wire to the Kaggle Spy tile glows.
  if (kspyBy().some((by) => !harnessById(by))) add('kaggle-spy');
  return { harnesses: ais, models };
}
function livePairFor(harnessId) {
  const ps = livePairsFor(harnessId);
  if (ps.length < 2) return ps[0];
  return { ...ps[0], name: ps.map((p) => pairText(p)).join(' + '), many: ps.length };
}
// "Claude · Opus, high effort" — the family and the exact model in use.
function pairText(pair) { if (pair.many) return pair.name; return pair.name ? `${modelName(pair.model)} · ${pair.name}` : modelName(pair.model); }

function modelLogo(model) {
  if (model.logo) return `<img src="./assets/logos/${model.logo}" alt="">`;
  return `<b>${esc((model.label.match(/[a-z0-9]/i)?.[0] || 'M').toUpperCase())}</b>`;
}

// The one word under each glass. Colour is never the only signal.
function harnessStatus(id) {
  if (liveHarness() === id) return { word:'Live', kind:'live' };
  const ollamaOn = !!state.snapshot?.ollama || !!state.installedModels.length;
  if (id === 'local' || id === 'deepseek') return ollamaOn ? { word:'Ready', kind:'ready' } : { word:'MiMo is off', kind:'warn' };
  const item = provider(id);
  if (!item || item.state === 'missing') return { word:'Not installed', kind:'missing' };
  if (item.state === 'repair') return { word:'Needs repair', kind:'repair' };
  if (['hermes', 'claude', 'codex'].includes(id) && linkedModel(id) === 'gemma' && !ollamaOn) return { word:'MiMo is off', kind:'warn' };
  return { word:'Ready', kind:'ready' };
}
const whereLabel = (modelId) => nodeById(modelId)?.where || '';

// State chips: a word and a shape, never colour alone (idle ring, thinking dots, working dot, sync half ring, error square).
const CHIP = { live:['st-working', 'Live'], ready:['st-idle', 'Ready'], missing:['st-idle', 'Missing'], repair:['st-error', 'Repair'], warn:['st-error', 'Model off'] };
const stateChip = (kind, word) => { const [cls, w] = CHIP[kind] || CHIP.ready; return `<span class="chip ${cls}">${word || w}</span>`; };
// The note a model is working on now (lit wire), shown under its card.
function liveNoteName(modelId) {
  const id = brainLitTargets().get(modelId);
  const hit = id && (state.brain?.nodes || []).find((n) => n.id === id);
  return hit ? hit.name : '';
}

function harnessStage() {
  const catalog = modelCatalog();
  const live = liveHarness();
  const liveModelId = liveModel();
  let sherlockTile = '';
  let rowNo = 0;
  const glasses = harnesses.map((item) => {
    const isSherlock = item.id === SHERLOCK_ID;
    const index = isSherlock ? -1 : rowNo++;
    const options = harnessOptions(item.id);
    const pair = (!armedHarness || armedHarness === item.id) ? livePairFor(item.id) : null;
    const isLive = (!armedHarness || armedHarness === item.id) && (live === item.id || !!pair);
    const status = isLive ? { word:'Live', kind:'live' } : harnessStatus(item.id);
    const modelId = pair ? pair.model : isLive ? liveModelId : linkedModel(item.id);
    const model = catalog.find((entry) => entry.id === modelId) || nodeById(modelId);
    const name = pair ? pairText(pair) : modelId ? modelName(modelId) : 'No model set';
    const chipText = modelId ? `${name} · ${whereLabel(modelId)}` : name;
    const chipInner = `<span class="chip-logo" aria-hidden="true">${model ? modelLogo(model) : ''}</span><span class="chip-text">${esc(modelId ? name : chipText)}${modelId ? `<span class="chip-where"> · ${esc(whereLabel(modelId))}</span>` : ''}</span>`;
    // No dropdown any more (2026-11-17): pick the AI, then click a model on the right.
    // The user, 2026-11-18 (v2): the AI name is back on the button, but no lower line under it (no model chip,
    // no "No model set"). The wire to the model already shows which model it uses.
    void chipInner;
    const chip = '';
    const stateWord = { live:'live', ready:'available', missing:'not installed', repair:'needs repair', warn:status.word.toLowerCase() }[status.kind] || status.word.toLowerCase();
    const aria = armedHarness === item.id ? `${item.label} selected. Now pick a model on the right.` : isLive ? `${item.label}, live on ${name}. Click to select.` : `${item.label}, ${stateWord}. Uses ${modelId ? `${name}, ${whereLabel(modelId)}` : 'no model yet'}. Click to select it, then pick a model.`;
    const empty = status.kind === 'missing';
    const day = state.daily?.[item.id];
    // KP: the glass starts full each day and empties as the AI is used.
    const fill = Math.max(4, 100 - Math.min(100, Number(day?.pct) || 0));
    const dayNote = day?.note || 'No usage yet today';
    // What this AI does right now: the note it reads or writes (its wire), or its running task.
    const use = brainUses().find((u) => u.harness === item.id);
    const task = [...state.liveTasks.values()].find((t) => t.harness === item.id);
    const nowText = use ? `${use.step} · ${noteTitle(use.id)}` : task ? `task · ${task.label || 'working'}` : '';
    const nowKind = use ? use.kind : task ? 'task' : '';
    // A reel-style agent row: index, a small outline mark, the name, a status badge; the model under it;
    // a thin meter for what is left of today's use.
    // Sherlock: the master tile on top in the middle. No number; a port on each end: the left one wires to every
    // AI (harness), the right one to every model. They glow while Sherlock really uses that AI or model.
    const sherlockBusy = isSherlock && (sherlockUsing().harnesses.size > 0 || sherlockUsing().models.size > 0);
    const cell = `<div class="harness-cell ${isSherlock?'sherlock-hub':''} ${armedHarness===item.id?'armed':''} ${isLive||sherlockBusy?'live':''} ${nowKind?`using using-${nowKind}`:''} ${empty?'empty':''} ${['missing','repair','warn'].includes(status.kind)?'unavailable':''} " id="cell-${item.id}" style="--brand:${item.color};--fill:${fill}%">
      <button class="harness-orb ${isLive||sherlockBusy?'active':''}" data-provider="${item.id}" id="provider-${item.id}" style="--brand:${item.color}" aria-label="${esc(isSherlock ? `Sherlock, the master agent. ${sherlockBusy ? 'Working now.' : 'Ready.'} Click to open Sherlock HQ.` : `${aria} ${dayNote}.`)}" title="${esc(isSherlock ? 'Sherlock, the master agent. Type to him in Sherlock HQ; he hands work to the AIs.' : `${item.label}: ${stateWord}. ${dayNote}.`)}" ${isLive?'aria-current="true"':''}>
        ${isSherlock ? '' : `<span class="row-index" aria-hidden="true">${String(index + 1).padStart(2, '0')}</span>`}
        <i class="provider-state missing" id="state-${item.id}" hidden></i>
        <span class="harness-globe"><span class="glass-logo">${harnessImg(item, 34)}</span></span>
        <span class="harness-name">${esc(item.label)}</span>
      </button>${chip}
      ${isSherlock
        ? `<span class="port port-jl${sherlockUsing().harnesses.size ? ' on' : ''}" data-port-sherlock="ais" title="Sherlock to the AIs" aria-hidden="true"></span><span class="port port-jr${sherlockUsing().models.size ? ' on' : ''}" data-port-sherlock="models" title="Sherlock to the models" aria-hidden="true"></span>`
        : port('out', item.id, isLive || !!nowKind, ['missing', 'repair', 'warn'].includes(status.kind), `${item.label}: ${status.word}`)}
      ${nowText ? `<span class="cell-now ${nowKind}" title="${esc(nowText)}">${esc(nowText)}</span>` : ''}
      <i class="row-meter" aria-hidden="true" title="${esc(dayNote)}"></i>
    </div>`;
    if (isSherlock) { sherlockTile = cell; return ''; }
    return cell;
  }).join('');
  const pairsNow = livePairs().filter((p) => !armedHarness || p.harness === armedHarness);
  // A model a live AI uses must show as a node, even if it is not in the usual list.
  pairsNow.forEach((p) => { if (!catalog.some((m) => m.id === p.model) && nodeById(p.model)) catalog.push({ ...nodeById(p.model), installed: true, sub: nodeById(p.model).where }); });
  const nodes = catalog.map((model) => {
    const linked = harnesses.filter((item) => linkedModel(item.id) === model.id).map((item) => item.label);
    const users = pairsNow.filter((p) => p.model === model.id);
    const isLive = ((!armedHarness || armedHarness === live) && model.id === liveModelId) || users.length > 0;
    if (users.length && users[users.length - 1].name) model = { ...model, sub: users[users.length - 1].name };
    const title = isLive ? `In use right now${users.length ? ` by ${users.map((p) => harnessById(p.harness).label).join(' and ')}` : ''}` : !model.installed ? 'Not on this PC yet' : linked.length ? `Set for ${linked.join(', ')}` : 'Not in use. Click to choose who uses it.';
    const sub = model.installed ? model.sub : 'Not installed';
    // No AI tiles on Home any more (2026-11-16): the model itself says which AI uses it and on what note.
    const who = users.map((p) => harnessById(p.harness)?.label).filter(Boolean);
    const use = brainUses().find((u) => u.harness && modelOfHarness(u.harness) === model.id);
    const note = isLive ? [who.join(' + ') || (use?.who || ''), use ? `${use.step} ${noteTitle(use.id)}` : liveNoteName(model.id)].filter(Boolean).join(' · ') : '';
    const fit = armedHarness ? (harnessOptions(armedHarness).includes(model.id) ? (linkedModel(armedHarness) === model.id ? 'compatible chosen' : 'compatible') : 'incompatible') : '';
    const smartCls = model.id === 'smart' ? 'smart-node' : '';
    return `<button class="model-node ${fit} ${smartCls} ${linked.length?'linked':''} ${isLive?'live':''} ${note?'has-note':''} ${model.installed?'':'unavailable'}" data-model-node="${esc(model.id)}" style="--brand:${model.color}" title="${esc(title)}" aria-label="${esc(`${modelName(model.id)}, ${sub}. ${title}`)}" aria-haspopup="menu" aria-expanded="false">
      <span class="model-logo">${modelLogo(model)}</span><span class="model-label">${esc(modelName(model.id))}</span><span class="model-sub">${esc(note || sub)}</span>
      ${port('in', model.id, isLive, !model.installed, `${modelName(model.id)}: ${isLive ? 'in use' : model.installed ? 'ready' : 'not installed'}`)}
    </button>`;
  }).join('');
  // Wiring board (2026-11-16 v6): AIs on the left with a port on their right side, models on the right
  // with a port on their left side, like nodes in ComfyUI. No headings above the columns.
  // Sherlock on top in the middle, between the AIs and the models (2026-11-18).
  return `<div class="stage-sherlock">${sherlockTile}</div>
    <div class="stage-col col-ais"><div class="stage-glasses" style="--harness-count:${harnesses.length - 1}">${glasses}</div></div>
    <div class="stage-col col-models"><div class="stage-models" style="--model-count:${catalog.length}">${nodes}</div></div>`;
}
// A wire port on a tile's edge. It is the status light too: orange glow = in use, red = not working, dim = resting.
// AI ports are "+" (the wire goes out), model ports are "−" (the wire comes in).
const port = (side, id, on, bad, word) => `<span class="port port-${side}${bad ? ' bad' : on ? ' on' : ''}" ${side === 'out' ? 'data-port-harness' : 'data-port-model'}="${esc(id)}" title="${esc(word)}" aria-hidden="true">${side === 'out' ? '+' : '−'}</span>`;
// A small status light instead of words: orange glow = in use, red = not working, dim = resting.
const stLight = (on, bad, word) => `<span class="st-light${bad ? ' bad' : on ? ' on' : ''}" title="${esc(word || '')}" aria-hidden="true"></span>`;

// Top strip: Sherlock · 3 MODELS AWAKE · 2 HARNESSES · VAULT 412 NOTES
let tide = '';
const hms = () => new Date().toLocaleTimeString('en-GB', { hour12:false });
// RAM and who holds the graphics card, in the header (Claude Code, 2026-12-02).
function stripRes() {
  const r = state.resources;
  if (!r?.ram) return '';
  const hot = r.ram.usedGB / r.ram.totalGB > 0.88;
  return `<span class="${hot ? 'hot' : ''}">RAM <b>${r.ram.usedGB.toFixed(1)}/${Math.round(r.ram.totalGB)} GB</b></span><span class="sep">·</span><span>GPU <b>${esc(gpuWord(r))}</b></span><span class="sep">·</span>`;
}
const renderStripMeter = () => updateStrip();
function updateStrip() {
  const el = $('#home-strip');
  if (!el) return;
  const awake = modelCatalog().filter((m) => m.installed).length;
  const ready = harnesses.filter((h) => ['ready', 'live'].includes(harnessStatus(h.id).kind)).length;
  const notes = state.brain?.exists ? (state.brain.nodes || []).length : '—';
  // Reel-style header: a big tracked name, a status line under it, live counts and a clock on the right.
  const working = state.liveTasks.size + (state.terminalId && state.runningProfile && state.runningProfile !== 'shell' ? 1 : 0);
  const html = `<div class="hud-title"><i class="hud-dot" aria-hidden="true"></i><b class="hud-name">Sherlock</b><span class="hud-sub">Orchestrator<span class="sep">·</span><span class="hud-online">${working ? `${working} working` : 'Ready'}</span></span></div>
    <div class="hud-stats"><span><b>${awake}</b> ${awake === 1 ? 'model' : 'models'}</span><span class="sep">·</span><span><b>${ready}</b> ${ready === 1 ? 'AI' : 'AIs'} ready</span><span class="sep">·</span><span><b>${notes}</b> notes</span><span class="sep">·</span>${stripRes()}<span class="strip-tide" id="strip-tide" data-tide="${tide}">${tide === 'inhale' ? 'Reading' : tide === 'exhale' ? 'Writing' : 'Still'}</span><span class="sep">·</span><span class="hud-clock" id="hud-clock">${hms()}</span></div>`;
  if (html !== updateStrip.last) { updateStrip.last = html; el.innerHTML = html; }
}

let stageMarkup = '';
// While the mouse button is down on the board, background updates wait, so the click lands.
let stagePressed = false, stageRedrawLater = false;
document.addEventListener('pointerdown', (event) => { stagePressed = !!event.target.closest?.('#harness-stage'); }, true);
document.addEventListener('pointerup', () => { if (!stagePressed) return; stagePressed = false; if (stageRedrawLater) { stageRedrawLater = false; setTimeout(() => renderHarnessDeck(), 0); } }, true);
// The AI picked on the wiring board (step 1). Step 2 is a click on a model it can use.
let armedHarness = '';
function armHarness(id) {
  armedHarness = id || '';
  $('#harness-stage')?.classList.toggle('arming', !!armedHarness);
  if (armedHarness) $('#harness-stage')?.style.setProperty('--arm', harnessById(armedHarness)?.color || '#FF7A2F');
  renderHarnessDeck(true);
}
function pickModel(node) {
  const modelId = node.dataset.modelNode;
  // A tool (Kaggle Spy) is used, not linked: open its page. Every AI already has a wire to it.
  if (isToolNode(modelId)) { armedHarness = ''; $('#harness-stage')?.classList.remove('arming'); if (nodeById(modelId).engine === 'qwen') void openEngine('qwen'); else setPage('kaggle'); return; }
  if (!armedHarness) { toast(`First click an AI on the left, then click ${modelName(modelId)}.`); return; }
  const id = armedHarness;
  const h = harnessById(id);
  if (!harnessOptions(id).includes(modelId)) { toast(`${h.label} cannot use ${modelName(modelId)}.`, 'error'); return; }
  armedHarness = '';
  state.sherlockOpened = ''; // picked by hand, not by Sherlock
  $('#harness-stage')?.classList.remove('arming');
  // Inside a project (entered from Projects): start this AI on this model right in the project's folder.
  const proj = state.enteredProject;
  if (proj && id !== SHERLOCK_ID) {
    state.choices = { [id]: modelId };
    state.smartFlash = null;
    renderHarnessDeck(true);
    if (modelId === 'smart') toast(`${h.label} uses its own model inside a project folder (Free Brains runs only in the Sherlock terminal).`, 'info');
    void startInProject(proj.path, id, modelId === 'smart' ? '' : modelId);
    return;
  }
  if (proj && id === SHERLOCK_ID) toast('Sherlock works from Sherlock HQ. For the project, pick Claude Code, Codex, Hermes or Antigravity.', 'info');
  if (proj && id === SHERLOCK_ID) return;
  // One AI at a time: linkModel forgets every other choice, and starting it stops what ran before.
  toast(modelId === 'smart' ? `${h.label} on Free Brains: it picks a free brain for each task.` : `${h.label} connected to ${modelName(modelId)}. Opening the terminal…`);
  linkModel(id, modelId, true);
}
function renderHarnessDeck(force = false) {
  const stage = $('#harness-stage');
  updateLiveBar();
  if (!stage) return;
  const html = harnessStage();
  // Re-render only when something changed, so the light keeps flowing smoothly.
  if (force || html !== stageMarkup) {
    if (!force && stagePressed) { stageRedrawLater = true; return; }
    stageMarkup = html;
    closeModelPopover();
    stage.innerHTML = html;
    requestAnimationFrame(drawThreads);
  }
  setProviderIndicators();
  updateSherlockChip();
  updateStrip();
  syncBreathRate();
}

// Top bar: the one thing that is live, plus a Stop button while a tool runs.
function updateLiveBar() {
  const text = $('#route-mode');
  if (!text) return;
  const id = liveHarness();
  const item = harnessById(id);
  const label = id === 'local' ? 'Sherlock' : (item?.label || id);
  const none = !id;
  const pair = livePairFor(id);
  const tasks = [...state.liveTasks.values()].filter((t) => harnessById(t.harness));
  const taskText = (t) => `${harnessById(t.harness).label} on ${(t.models?.length ? t.models : [{ node: t.model, name: t.modelName }]).map((m) => pairText({ model: m.node, name: m.name })).join(' + ')}`;
  const line = tasks.length > 1 ? `Live: Sherlock → ${tasks.length} tasks · ${tasks.map(taskText).join(' · ')}`
    : tasks.length ? `Live: Sherlock → ${taskText(tasks[0])}`
    : none ? (openTabCount() ? `${openTabCount()} ${openTabCount() === 1 ? 'tab' : 'tabs'} open` : 'No AI is running') : `Live: ${label} on ${pair ? pairText(pair) : modelName(liveModel())}`;
  text.textContent = line;
  const running = !!(state.terminalId && state.runningProfile && state.runningProfile !== 'shell');
  const stop = $('#live-stop');
  if (stop) stop.hidden = !running;
  $('.top-mode')?.style.setProperty('--brand', item?.color || '#bafbe2');
  // Home: the live bar says the same thing in one line, with the actions.
  const bar = $('#live-bar');
  if (!bar) return;
  bar.style.setProperty('--brand', item?.color || '#bafbe2');
  const mins = state.runningSince ? Math.max(0, Math.round((Date.now() - state.runningSince) / 60000)) : 0;
  $('#live-bar-text').textContent = running || state.liveTasks.size || !none ? line : 'Nothing is connected. Pick an AI on the left, then a model.';
  $('#live-bar-time').textContent = running ? `Running ${mins < 1 ? 'under a minute' : `${mins} min`}` : none ? '' : line;
  $('#live-bar-stop').hidden = !(running || state.sherlockTerminal);
}

// ---------- Home: the second brain as a CIRCUIT sphere (reel 4) between glass tiles (reel 2) ----------
// Every dot is a real note; nothing is drawn only for looks.
// - Direction = its master folder. Each top folder owns a slice of the circle, named on the outer
//   segmented ring (reel 2's radial ring) with how many notes it holds.
// - Distance from the middle = age. The newest notes sit next to the hot core, the oldest at the rim.
//   Faint rings mark the last hour, the last 24 hours and the last 7 days.
// - Size = links. A note with more links is a bigger dot.
// - The core in the middle is Sherlock. It glows with the notes written in the last hour, and changes
//   colour while Sherlock listens, thinks or speaks. Click it to chat.
// - Hover a master (its labelled dot or its ring segment) to open it: its notes light up with names.
//   It closes when the mouse leaves its slice or you click elsewhere. Click it to keep it open.
// - A straight wire runs from an AI's tile to the exact note it reads (blue) or writes (orange) now.

// Kept under the old name: everything that redrew the wires still calls this.
function drawThreads() {
  const map = $('#ai-map');
  if (!map || !map.offsetParent) return;
  fitBoardColumns();
  drawBrainThreads();
}
// (2026-11-22) The layout stays as it is, but a column that is too tall for the board (more models, or a
// shorter window) gets smaller gaps between its tiles, so the last tile is never cut off at the bottom.
// (2026-11-30) The gaps alone were not enough: the Kaggle tile at the bottom was still cut off. When the
// smallest gap still does not fit, the tiles get slimmer ('tight'), then lose their second line ('tighter').
function fitBoardColumns() {
  $$('#harness-stage .stage-col').forEach((col) => {
    const list = col.querySelector('.stage-models, .stage-glasses');
    if (!list || list.children.length < 2) return;
    list.style.gap = '';
    col.classList.remove('tight', 'tighter');
    const cs = getComputedStyle(col);
    const room = col.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom) - 8;
    if (room <= 0) return;
    const fit = () => {
      list.style.gap = '';
      const over = list.scrollHeight - room;
      if (over <= 0) return true;
      const gap = parseFloat(getComputedStyle(list).rowGap) || 0;
      const want = gap - over / (list.children.length - 1);
      list.style.gap = `${Math.max(4, want).toFixed(1)}px`;
      return want >= 4;
    };
    if (fit()) return;
    col.classList.add('tight');
    if (fit()) return;
    col.classList.add('tighter');
    fit();
  });
}

// Loops pause when the window is hidden or Home is not shown.
function updateIdle() {
  // The map animations also sleep while Sherlock HQ or the terminal fills the screen.
  const idle = document.hidden || !(shown('usage') || (state.page === 'overview' && state.homeSection === 'map'));
  document.body.classList.toggle('is-idle', idle);
  clock.setResting(idle);
  if (!idle) playWorkspaceIntroOnce();
}

// (2026-12-04) The Workspace motion (current in the wires, arcs turning round the circle) plays only
// once: the first time the map is shown after Sherlock starts. After 6 s it freezes for good (see ws-still in glass.css).
let workspaceIntroTimer = 0;
function playWorkspaceIntroOnce() {
  if (workspaceIntroTimer || state.page !== 'overview') return;
  workspaceIntroTimer = setTimeout(() => document.body.classList.add('ws-still'), 6000);
}
// The decorative loops elsewhere (logo rings, glowing lights and ports) rest 6 s after Sherlock starts (os.css).
setTimeout(() => document.body.classList.add('motion-still'), 6000);

let BRAIN_W = 800, BRAIN_H = 600, BRAIN_CX = 400, BRAIN_CY = 300, BRAIN_R = 260;
const TAU = Math.PI * 2;
const BRAIN_LABELS = { '':'Core' };
const BRAIN_ALWAYS = ['Sherlock_Bot', 'Sherlock_Bot/Instagram', 'Sherlock_Bot/YouTube', 'Sherlock_Bot/Other videos', 'Raw ideas', 'Shaped ideas'];
const brainSim = { nodes:[], edges:[], sig:'', layoutKey:'', tree:null, sectors:new Map(), ages:[] };
const brainCam = { k:1, x:0, y:0, size:'', drag:null, moved:false }; // the zoom lens
const brainOpen = new Set();   // folder paths kept open by a click
let brainHover = null;         // folder path opened by the mouse (null = none; '' is the Core folder)
const parentPath = (p) => (p && p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : null); // a top folder has no parent
const ancestors = (p) => { const out = []; for (let q = p; q != null && q !== ''; q = parentPath(q)) out.push(q); return out; };
const normId = (id) => String(id || '').replace(/\\/g, '/').toLowerCase();
const undated = (t) => String(t).replace(/^\d{4}-\d{2}-\d{2}\s+/, '');
const noteTitle = (id) => String(id || '').split(/[\\/]/).pop().replace(/\.md$/i, '');

// Notes written or read right now. Filled by the vault watcher (main.cjs) and by Sherlock.
const TOUCH_MS = 120000;       // a write keeps its wire for 2 minutes
const brainTouches = [];       // newest first: { id, who, harness, kind, t }
let brainExpect = null;        // { who, until }: a note Sherlock itself is about to save
const WHO_HARNESS = { sherlock:'local', hermes:'hermes', 'claude code':'claude', codex:'codex', antigravity:'antigravity' };

async function refreshBrain() {
  if (!window.sherlock?.brainGraph) return;
  let data;
  try { data = await window.sherlock.brainGraph(); }
  catch (error) { console.warn('Second brain unavailable', error); data = { exists:false, error:true }; }
  const sig = data?.exists ? `${(data.nodes || []).map((n) => `${n.id}@${n.modified || ''}`).join('|')}#${(data.edges || []).length}` : `none:${data?.path || ''}`;
  if (sig === brainSim.sig && $('#brain-graph')?.childElementCount) return;
  brainSim.sig = sig;
  state.brain = data;
  renderBrain();
  updateStrip();
}

function openBrain(id = '') {
  if (!window.sherlock?.brainOpen) return;
  window.sherlock.brainOpen(typeof id === 'string' ? id : '').catch((error) => toast(`Obsidian did not open. ${error.message || ''}`.trim(), 'error'));
}

// Click a master: it stays open until it is clicked again (closing it also closes the masters inside).
function toggleBrainGroup(path) {
  if (brainOpen.has(path)) {
    [...brainOpen].forEach((p) => { if (p === path || p.startsWith(`${path}/`)) brainOpen.delete(p); });
    if (brainHover != null && (brainHover === path || brainHover.startsWith(`${path}/`))) brainHover = parentPath(path);
  } else brainOpen.add(path);
  renderBrain();
  requestAnimationFrame(() => $(`#brain-graph .brain-master[data-group="${CSS.escape(path)}"]`)?.focus?.());
}

// What each AI reads or writes right now: one entry per AI and note.
function brainUses() {
  const notes = state.brain?.nodes || [];
  const find = (id) => notes.find((n) => normId(n.id) === normId(id));
  const out = [];
  const now = state.inboxNow;
  const inbox = now?.id && find(now.id);
  if (inbox) out.push({ harness:'local', who:'Sherlock', id:inbox.id, kind:'read', step:now.step || 'reading' });
  const t = Date.now();
  brainTouches.forEach((x) => {
    if (t - x.t > TOUCH_MS) return;
    const n = find(x.id);
    if (!n || out.some((u) => u.id === n.id || (x.harness && u.harness === x.harness))) return;
    out.push({ harness:x.harness, who:x.who, id:n.id, kind:x.kind, step:x.kind === 'read' ? 'reading' : 'writing' });
  });
  return out;
}
// The note each model works on now (the model list shows it under the model's name).
function brainLitTargets() {
  const out = new Map();
  brainUses().forEach((u) => { if (u.harness) { const m = modelOfHarness(u.harness); if (m) out.set(m, u.id); } });
  return out;
}

// The folder tree with a weight for every folder (notes inside, plus their links).
const isSherlockMaster = (id) => /^(\.\/)?sherlock master(\.md)?$/i.test(String(id || '').replace(/\\/g, '/'));
function brainTree(data) {
  const degree = new Map();
  (data.edges || []).forEach((e) => { degree.set(e.from, (degree.get(e.from) || 0) + 1); degree.set(e.to, (degree.get(e.to) || 0) + 1); });
  const folders = new Map();
  const folder = (p) => {
    if (!folders.has(p)) {
      folders.set(p, { path:p, name:BRAIN_LABELS[p] ?? p.split('/').pop(), subs:[], notes:[], weight:0 });
      if (p !== '' && p !== '\u0000') { const up = p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '\u0000'; folder(up).subs.push(folders.get(p)); }
    }
    return folders.get(p);
  };
  folder('\u0000'); // the top: holds the top folders and the Core folder
  folder('');
  folders.get('\u0000').subs.push(folders.get(''));
  BRAIN_ALWAYS.forEach(folder);
  (data.nodes || []).forEach((n) => {
    // The user, 2026-11-18: the Sherlock Master note IS the core in the middle, so it gets no second dot of its own.
    if (isSherlockMaster(n.id)) return;
    const f = folder(n.dir ?? n.folder ?? '');
    if (f.path && n.name.toLowerCase() === f.name.toLowerCase()) { f.hub = n.id; f.hubNote = n; return; } // the folder's own note = the master
    f.notes.push({ ...n, deg:degree.get(n.id) || 0 });
  });
  const weigh = (f) => { f.count = f.notes.length + f.subs.reduce((s, x) => s + weigh(x), 0); f.weight = f.notes.reduce((s, n) => s + 1 + n.deg * 0.25, 0) + f.subs.reduce((s, x) => s + x.weight, 0); return f.count; };
  weigh(folders.get('\u0000'));
  folders.forEach((f) => { f.subs.sort((a, b) => b.count - a.count); });
  return { root:folders.get('\u0000'), folders, degree };
}
const allNotes = (f) => [...f.notes, ...f.subs.flatMap(allNotes)];
const brainPt = (r, a) => ({ x:BRAIN_CX + Math.cos(a) * r, y:BRAIN_CY + Math.sin(a) * r });
const angleIn = (a, a0, a1) => { const span = a1 - a0; const d = (((a - a0) % TAU) + TAU) % TAU; return d <= span; };
const AGE_MARKS = [[3600e3, '1 h'], [86400e3, '24 h'], [7 * 86400e3, '7 d']];

// Build the sphere: positions only change when notes change or the window changes size.
function brainLayout(data) {
  const tree = brainTree(data);
  brainSim.tree = tree;
  const R = BRAIN_R;
  // Importance (2026-11-18): the most important notes sit close to the Sherlock core, the least important
  // at the edge. Important = many links (it connects much) + recently changed. Rebuilt whenever notes change,
  // so the circle sorts and organises itself.
  const now = Date.now();
  const importance = (n) => (tree.degree.get(n.id) || 0) + 3 * Math.exp(-Math.max(0, now - (Date.parse(n.modified || '') || 0)) / (10 * 86400e3));
  const ranked = (data.nodes || []).map((n) => ({ id:n.id, s:importance(n), name:n.name })).sort((a, b) => b.s - a.s || a.name.localeCompare(b.name));
  const N = Math.max(1, ranked.length - 1);
  const rankR = (i) => R * (0.3 + 0.66 * Math.pow(i / N, 0.8));
  const rOf = new Map(ranked.map((n, i) => [n.id, rankR(i)]));
  const sOf = new Map(ranked.map((n) => [n.id, n.s]));
  const sMax = Math.max(1, ...ranked.map((n) => n.s));
  // Size follows the room: fewer notes in a big circle = bigger dots, many notes = smaller dots.
  const density = Math.max(0.55, Math.min(1.5, Math.sqrt((Math.PI * R * R) / Math.max(1, ranked.length)) / 26));
  brainSim.ages = []; // no age rings any more: distance now means importance

  // Slices: each top folder gets a share of the circle by its notes (empty folders still get a thin slice).
  const top = tree.root.subs.filter((f) => f.count > 0 || f.hub || BRAIN_ALWAYS.includes(f.path));
  const gap = 0.022;
  const raw = top.map((f) => Math.max(f.count + (f.hub ? 1 : 0), 0.5));
  const sum = raw.reduce((s, x) => s + x, 0) || 1;
  let shares = raw.map((x) => Math.max(x / sum, 0.045));
  const k = shares.reduce((s, x) => s + x, 0);
  shares = shares.map((x) => x / k);
  const nodes = [];
  const sectors = new Map();
  let a = -Math.PI / 2;
  // Top masters ranked by importance too: the heaviest group sits nearest the core.
  const topRank = new Map([...top].sort((p, q) => q.weight - p.weight || q.count - p.count).map((f, i) => [f.path, i]));
  const topR = (f) => R * (0.44 + 0.36 * (top.length > 1 ? (topRank.get(f.path) || 0) / (top.length - 1) : 0));
  const wMax = Math.max(1, ...top.map((f) => f.weight));
  const place = (f, a0, a1, depth, parent, topPath, parentRad = 0) => {
    sectors.set(f.path, { a0, a1, depth, top:topPath, name:f.name, count:f.count });
    const mine = allNotes(f);
    const mid = (a0 + a1) / 2;
    // Top masters: by importance. A folder inside one sits a step closer to the core than its parent.
    const mr = depth === 0 ? topR(f) : Math.max(R * 0.3, parentRad - R * 0.12);
    const at = brainPt(mr, mid);
    const newest = mine.reduce((m, n) => Math.max(m, Date.parse(n.modified || '') || 0), Date.parse(f.hubNote?.modified || '') || 0);
    // A master's size: its weight, the room its slice has, and how crowded the circle is.
    const room = Math.max(6, (a1 - a0) * mr * 0.32);
    const size = Math.min(room, (depth ? 7 : 9) + (depth ? 4 : 8) * Math.sqrt(f.weight / wMax)) * Math.max(0.75, Math.min(1.3, density));
    nodes.push({ id:`group:${f.path}`, master:true, path:f.path, parent, top:topPath, depth, name:f.name, count:f.count, hub:f.hub || "", newest, r:Math.max(6, Math.min(22, size)), x:at.x, y:at.y, a:mid, rad:mr });
    // Inside the slice: the folder's own notes first, then a sub-slice for every folder inside it.
    const parts = [{ notes:f.notes }, ...f.subs.filter((s) => s.count > 0 || s.hub || BRAIN_ALWAYS.includes(s.path)).map((s) => ({ sub:s }))];
    const w = parts.map((p) => Math.max(p.sub ? p.sub.count + (p.sub.hub ? 1 : 0) : p.notes.length, 0.6));
    const ws = w.reduce((s, x) => s + x, 0) || 1;
    let b = a0;
    parts.forEach((p, i) => {
      const span = (a1 - a0) * (w[i] / ws);
      const b0 = b, b1 = b + span;
      b = b1;
      if (p.sub) { place(p.sub, b0, b1, depth + 1, f.path, topPath, mr); return; }
      const pad = Math.min(span * 0.12, 0.04);
      const list = [...p.notes].sort((x, y) => (rOf.get(x.id) || 0) - (rOf.get(y.id) || 0));
      list.forEach((n, j) => {
        const frac = ((j + 0.5) * 0.6180339887) % 1;
        const na = b0 + pad + frac * Math.max(0.001, span - pad * 2);
        const rr = rOf.get(n.id) || R * 0.6;
        const pt = brainPt(rr, na);
        const nr = (2.4 + Math.sqrt(n.deg) * 0.8 + 1.6 * ((sOf.get(n.id) || 0) / sMax)) * density;
        nodes.push({ id:n.id, master:false, path:f.path, parent:f.path, top:topPath, depth:depth + 1, name:n.name || n.id, deg:n.deg, modified:n.modified, r:Math.max(2, Math.min(9, nr)), x:pt.x, y:pt.y, a:na, rad:rr });
      });
    });
  };
  top.forEach((f, i) => {
    const span = TAU * shares[i];
    place(f, a + gap / 2, a + span - gap / 2, 0, null, f.path);
    a += span;
  });
  // Labels: in each folder, only the most linked notes carry a name when it opens (the rest on hover).
  const byFolder = new Map();
  nodes.filter((n) => !n.master).forEach((n) => { if (!byFolder.has(n.parent)) byFolder.set(n.parent, []); byFolder.get(n.parent).push(n); });
  byFolder.forEach((list) => list.sort((p, q) => q.deg - p.deg || (p.rad - q.rad)).forEach((n, i) => { n.label = i < 9; }));
  // Masters last, so they are drawn on top of their notes.
  nodes.sort((p, q) => Number(p.master) - Number(q.master) || p.depth - q.depth);
  brainSim.nodes = nodes;
  brainSim.sectors = sectors;

  // Links between notes, drawn as stepped circuit traces: out along the radius, then round the ring.
  const index = new Map(nodes.map((n, i) => [n.id, i]));
  const hubs = new Map([...tree.folders.values()].filter((f) => f.hub).map((f) => [f.hub, `group:${f.path}`]));
  const at = (id) => (index.has(id) ? index.get(id) : hubs.has(id) ? index.get(hubs.get(id)) : undefined);
  const seen = new Set();
  brainSim.edges = [];
  (data.edges || []).forEach((e) => {
    const i = at(e.from), j = at(e.to);
    if (i == null || j == null || i === j) return;
    const key = i < j ? `${i}-${j}` : `${j}-${i}`;
    if (seen.has(key)) return;
    seen.add(key); brainSim.edges.push([i, j]);
  });
}

// Straight links inside the circle (2026-11-16 v5: no bent or curved lines, only real connections).
function edgePath(p, q) {
  return `M${p.x.toFixed(1)} ${p.y.toFixed(1)}L${q.x.toFixed(1)} ${q.y.toFixed(1)}`;
}
const swirl = (p, q) => edgePath(p, q);
// An annulus slice for the outer ring, and an arc for its label (flipped on the lower half so it reads left to right).
function ringSlice(r0, r1, a0, a1) {
  const p0 = brainPt(r1, a0), p1 = brainPt(r1, a1), p2 = brainPt(r0, a1), p3 = brainPt(r0, a0);
  const big = a1 - a0 > Math.PI ? 1 : 0;
  return `M${p0.x.toFixed(1)} ${p0.y.toFixed(1)}A${r1} ${r1} 0 ${big} 1 ${p1.x.toFixed(1)} ${p1.y.toFixed(1)}L${p2.x.toFixed(1)} ${p2.y.toFixed(1)}A${r0} ${r0} 0 ${big} 0 ${p3.x.toFixed(1)} ${p3.y.toFixed(1)}Z`;
}
function ringLabelArc(r, a0, a1) {
  const mid = (((a0 + a1) / 2) % TAU + TAU) % TAU;
  const lower = mid > 0.15 && mid < Math.PI - 0.15;
  const s = brainPt(r, lower ? a1 : a0), e = brainPt(r, lower ? a0 : a1);
  return `M${s.x.toFixed(1)} ${s.y.toFixed(1)}A${r} ${r} 0 0 ${lower ? 0 : 1} ${e.x.toFixed(1)} ${e.y.toFixed(1)}`;
}

function sherlockCoreState() { return ($('#sherlock-status')?.textContent || 'ready').toLowerCase(); }
function writesLastHour() {
  const t = Date.now();
  const recent = new Set((state.brain?.nodes || []).filter((n) => t - (Date.parse(n.modified || '') || 0) < 3600e3).map((n) => normId(n.id)));
  brainTouches.forEach((x) => { if (x.kind === 'write' && t - x.t < 3600e3) recent.add(normId(x.id)); });
  return recent.size;
}

// The user, 2026-11-18: the outer circle of the second brain moves like the Sherlock mark: a thin outer ring,
// a tick ring turning slowly one way, segmented arcs turning the other way. Same parts, same motion (glass.css .rim-jm).
function rimSherlock(R) {
  const c = (cls, r, len) => `<circle class="${cls}" cx="${BRAIN_CX}" cy="${BRAIN_CY}" r="${r.toFixed(1)}" pathLength="${len}"/>`;
  return `<g class="rim-jm" aria-hidden="true">${c('rj-ring', R + 16, 100)}${c('rj-ticks', R + 10, 240)}${c('rj-arc-a', R + 4.5, 100)}${c('rj-arc-b', R - 3, 100)}</g>`;
}
function renderBrain() {
  const svg = $('#brain-graph');
  const empty = $('#brain-empty');
  if (!svg || !empty) return;
  const data = state.brain;
  if (!data?.exists) {
    svg.innerHTML = '';
    brainSim.nodes = []; brainSim.edges = []; brainSim.layoutKey = '';
    empty.hidden = false;
    empty.textContent = data?.error ? 'The second brain could not be read right now.' : `No second brain found yet. Sherlock looks in ${data?.path || 'the second-brain folder'}.`;
    renderBrainSide();
    drawBrainThreads();
    return;
  }
  empty.hidden = true;
  const field = $('#brain-field')?.getBoundingClientRect();
  if (field && field.width > 80 && field.height > 60) { BRAIN_W = field.width; BRAIN_H = field.height; }
  const key = `${BRAIN_W.toFixed(0)}x${BRAIN_H.toFixed(0)}|${brainSim.sig}`;
  if (key === brainSim.layoutKey && svg.childElementCount) { brainApplyState(); return; }
  brainSim.layoutKey = key;
  if (brainCam.size !== `${BRAIN_W.toFixed(0)}x${BRAIN_H.toFixed(0)}`) { brainCam.size = `${BRAIN_W.toFixed(0)}x${BRAIN_H.toFixed(0)}`; brainCam.k = 1; brainCam.x = 0; brainCam.y = 0; }
  BRAIN_CX = BRAIN_W / 2; BRAIN_CY = BRAIN_H / 2;
  BRAIN_R = Math.max(90, Math.min(BRAIN_W, BRAIN_H) / 2 - 44);
  svg.setAttribute('viewBox', `0 0 ${BRAIN_W.toFixed(0)} ${BRAIN_H.toFixed(0)}`);
  brainLayout(data);
  const R = BRAIN_R, nodes = brainSim.nodes;
  const total = (data.nodes || []).length;
  const tops = [...brainSim.sectors.entries()].filter(([, s]) => s.depth === 0);
  const bc = $('#brain-count'); if (bc) bc.textContent = `${total} notes · ${tops.length} groups`;
  svg.setAttribute('aria-label', `Second brain: ${total} notes around Sherlock. Most important in the middle, least important at the edge. Point at a group to open it, click it to keep it open, click a note to read it.`);
  const short = (t, n = 24) => (t.length > n ? `${t.slice(0, n - 1)}…` : t);
  // Age rings only, no words on them; the outer folder ring is gone (2026-11-16 v5).
  const ages = brainSim.ages.map((m) => `<circle class="age-ring" cx="${BRAIN_CX}" cy="${BRAIN_CY}" r="${m.r.toFixed(1)}"/>`).join('');
  const masterAt = new Map(nodes.filter((n) => n.master).map((n) => [n.path, n]));
  // Folded: a note (or an inner group) lives inside its group's circle until the group opens.
  // --x/--y = its own place, --hx/--hy = its group's centre, --d = a small delay so they bloom out one by one.
  const order = new Map();
  const pos = (n) => {
    const h = (n.parent != null && masterAt.get(n.parent)) || n;
    const j = order.get(n.parent) || 0; order.set(n.parent, j + 1);
    return `--x:${n.x.toFixed(1)}px;--y:${n.y.toFixed(1)}px;--hx:${h.x.toFixed(1)}px;--hy:${h.y.toFixed(1)}px;--d:${Math.min(320, j * 9)}ms`;
  };
  const edges = brainSim.edges.map(([i, j]) => `<path class="brain-edge" d="${edgePath(nodes[i], nodes[j])}"/>`).join('');
  const tethers = nodes.filter((n) => n.parent != null && !n.master).map((n) => { const m = masterAt.get(n.parent); return m ? `<path class="brain-tether" data-in="${esc(n.parent)}" data-note="${esc(n.id)}" d="${swirl(m, n, 0.14)}"/>` : ''; }).join('');
  // Names point outward at first; brainPlaceLabels() moves any name that would cover another one.
  const side = (n, gap) => (n.x < BRAIN_CX - 2 ? `x="${(-(n.r + gap)).toFixed(1)}" text-anchor="end"` : `x="${(n.r + gap).toFixed(1)}"`);
  // Every node is a small copy of the core: a soft glow, a thin ring and a bright heart.
  const masterSvg = (n) => `<g class="brain-note brain-master depth-${Math.min(n.depth, 2)}${n.count ? '' : ' empty'}" data-group="${esc(n.path)}" style="${pos(n)}" role="button" tabindex="0" aria-expanded="false" aria-label="${esc(`${n.name}: ${n.count} notes. Open group`)}"><title>${esc(`${n.name} · ${n.count} notes${n.newest ? ` · last change ${relative(new Date(n.newest).toISOString())}` : ''} · double-click to open in Obsidian`)}</title><circle class="hit" r="${(n.r + 8).toFixed(1)}"/><circle class="glow" r="${(n.r * 2.4).toFixed(1)}" fill="url(#brain-core-glow)"/><circle class="ring" r="${n.r.toFixed(1)}"/><circle class="dot" r="${(n.r * 0.3).toFixed(1)}"/><text class="master-label" ${side(n, 8)} y="4">${esc(n.name.toUpperCase())}</text></g>`;
  const noteSvg = (n) => `<g class="brain-note brain-leaf" data-note="${esc(n.id)}" data-in="${esc(n.parent)}" style="${pos(n)}" role="button" tabindex="-1" aria-label="${esc(`Note: ${n.name}`)}"><title>${esc(`${n.name} · ${relative(n.modified)} · ${n.deg} links · double-click to open in Obsidian`)}</title><circle class="hit" r="${(n.r + 5).toFixed(1)}"/><circle class="glow" r="${(n.r * 2.6).toFixed(1)}" fill="url(#brain-core-glow)"/><circle class="halo" r="${(n.r * 3).toFixed(1)}"/><circle class="ring" r="${n.r.toFixed(1)}"/><circle class="dot" r="${(n.r * 0.4).toFixed(1)}"/><text ${side(n, 5)} y="3.5"${n.label ? '' : ' class="hide"'}>${esc(short(undated(n.name)))}</text></g>`;
  // The user, 2026-11-18: the core is Sherlock, the master of every master note. It is bigger, carries the name,
  // and has a spoke to EVERY top master (even an empty one). Sherlock is its inner circle.
  const coreR = R * 0.2;
  const spokes = nodes.filter((n) => n.master && (n.count || n.parent == null)).map((n) => {
    const from = n.parent == null ? brainPt(coreR, n.a) : masterAt.get(n.parent);
    return from ? `<path class="brain-spoke" data-to="${esc(n.path)}" data-in="${esc(n.parent ?? '')}" d="${swirl(from, n, n.parent == null ? 0.22 : 0.18)}"/>` : '';
  }).join('');
  // The outer boundary is drawn as one dashed circle: its dashes are whole at rest, and split into turning arcs
  // when Sherlock wakes. Everything inside sits in a zoom lens, clipped to the circle.
  const C = TAU * R;
  svg.innerHTML = `<defs><radialGradient id="brain-core-glow"><stop offset="0" stop-color="#FFB27A" stop-opacity=".95"/><stop offset=".18" stop-color="#FF7A2F" stop-opacity=".75"/><stop offset=".5" stop-color="#E2531B" stop-opacity=".22"/><stop offset="1" stop-color="#E2531B" stop-opacity="0"/></radialGradient><clipPath id="brain-clip"><circle cx="${BRAIN_CX}" cy="${BRAIN_CY}" r="${(R + 1).toFixed(1)}"/></clipPath></defs>
    <g class="rim-scale"><circle class="sphere-rim rim-arcs" cx="${BRAIN_CX}" cy="${BRAIN_CY}" r="${R.toFixed(1)}" style="--full:${C.toFixed(1)}px;--arc:${(C / 5 - 70).toFixed(1)}px;--gap:70px"/></g>
    ${rimSherlock(R)}
    <g class="brain-lens" clip-path="url(#brain-clip)"><g id="brain-cam">
    <g class="brain-ages">${ages}</g>
    <g class="brain-core sherlock-core" id="brain-core" role="button" tabindex="0" data-state="${esc(sherlockCoreState())}" transform="translate(${BRAIN_CX} ${BRAIN_CY})" aria-label="Sherlock, the master of all master notes. Double-click to open the Sherlock Master note in Obsidian. Rest on the inner circle to talk to Sherlock."><title>Sherlock · double-click: open the master note · rest on the inner circle: Sherlock</title><g class="core-body"><circle class="sherlock-disc" r="${coreR.toFixed(1)}"/><circle class="sherlock-ring" r="${(coreR * 0.93).toFixed(1)}" pathLength="120"/><g class="core-pulse"><circle class="core-glow" r="${(coreR * 1.6).toFixed(1)}" fill="url(#brain-core-glow)"/>${sherlockMarkG(coreR * 0.7)}</g></g></g>
    <g class="brain-spokes">${spokes}</g><g class="brain-edges">${edges}</g><g class="brain-tethers">${tethers}</g>
    <g class="brain-notes">${nodes.map((n) => (n.master ? masterSvg(n) : noteSvg(n))).join('')}</g></g></g>`;
  brainCamApply(false);
  brainApplyState();
  brainRestoreHighlight();
}

// Open, pinned, lit: only classes change, the dots never move.
function brainApplyState() {
  const svg = $('#brain-graph');
  if (!svg || !brainSim.nodes.length) { renderBrainSide(); drawBrainThreads(); return; }
  const uses = brainUses();
  const lit = new Map(uses.map((u) => [u.id, u.kind]));
  const open = new Set();
  const addOpen = (p) => { if (p == null) return; open.add(p); ancestors(p).forEach((q) => open.add(q)); };
  brainOpen.forEach(addOpen);
  addOpen(brainHover);
  // The user, 2026-11-18 (v2): a note in use does NOT open its whole group any more. Only that one note shows,
  // with the masters on the path to it (as a trail), so the other notes in the group stay folded.
  const trail = new Set();
  const addTrail = (p) => { if (p == null) return; trail.add(p); ancestors(p).forEach((q) => trail.add(q)); };
  brainSim.nodes.forEach((n) => {
    if (!n.master && lit.has(n.id)) addTrail(n.parent);
    if (n.master && n.hub && [...lit.keys()].some((id) => normId(id) === normId(n.hub))) { addTrail(n.parent); n.inUse = true; } else if (n.master) n.inUse = false;
  });
  svg.classList.toggle('has-open', open.size > 0);
  const litTops = new Set(brainSim.nodes.filter((n) => lit.has(n.id)).map((n) => n.top));
  const gs = $$('.brain-note', svg);
  brainSim.nodes.forEach((n, k) => {
    const g = gs[k];
    if (!g) return;
    if (n.master) {
      const isOpen = open.has(n.path);
      g.classList.toggle('open', isOpen);
      g.classList.toggle('pinned', brainOpen.has(n.path));
      g.classList.toggle('shown', n.parent == null || open.has(n.parent) || trail.has(n.path));
      g.classList.toggle('busy', !!n.inUse || brainSim.nodes.some((x) => !x.master && lit.has(x.id) && (x.parent === n.path || (n.path !== '' && x.parent.startsWith(`${n.path}/`)))));
      g.setAttribute('aria-expanded', String(isOpen));
      g.setAttribute('tabindex', n.parent == null || open.has(n.parent) ? '0' : '-1');
      g.setAttribute('aria-label', `${n.name}: ${n.count} notes. ${isOpen ? 'Close' : 'Open'} group`);
    } else {
      g.classList.toggle('shown', open.has(n.parent) || lit.has(n.id));
      g.classList.toggle('lit', lit.has(n.id));
      g.classList.toggle('lit-read', lit.get(n.id) === 'read');
      g.classList.toggle('lit-write', lit.get(n.id) === 'write');
      g.setAttribute('tabindex', open.has(n.parent) ? '0' : '-1');
    }
  });
  brainPlaceLabels(gs, open, lit);
  $$('.brain-spoke', svg).forEach((l) => l.classList.toggle('on', l.dataset.in === '' || open.has(l.dataset.in)));
  $$('.brain-spoke', svg).forEach((l) => l.classList.toggle('open', open.has(l.dataset.to)));
  $$('.ring-seg', svg).forEach((g) => {
    const p = g.dataset.group;
    g.classList.toggle('open', open.has(p));
    g.classList.toggle('busy', litTops.has(p));
  });
  $$('.brain-tether', svg).forEach((l) => l.classList.toggle('on', open.has(l.dataset.in) || lit.has(l.dataset.note)));
  $$('.brain-spoke', svg).forEach((l) => { if (trail.has(l.dataset.to)) l.classList.add('on'); });
  const shownIds = new Set(brainSim.nodes.filter((n) => !n.master && open.has(n.parent)).map((n) => n.id));
  $$('.brain-edge', svg).forEach((el, k) => {
    const [i, j] = brainSim.edges[k] || [];
    const a = brainSim.nodes[i], b = brainSim.nodes[j];
    // Bright only inside the open group; a link that leaves it stays very faint (no web across the sphere).
    el.classList.toggle('near', !!a && !!b && shownIds.has(a.id) && shownIds.has(b.id));
    el.classList.toggle('out', !!a && !!b && shownIds.has(a.id) !== shownIds.has(b.id));
    el.classList.toggle('busy', !!a && !!b && (lit.has(a.id) || lit.has(b.id)));
  });
  const core = $('#brain-core');
  if (core) {
    const w = writesLastHour();
    core.style.setProperty('--heat', String(w ? Math.min(1, 0.45 + w / 10) : 0.38));
    core.classList.toggle('busy', [...lit.keys()].some(isSherlockMaster));
  }
  renderBrainSide();
  drawBrainThreads();
}
function brainPaint() { brainApplyState(); }

// Names never cover each other. Each name tries: outward, inward, above, below, then a step up or down.
// Live notes and top groups always keep a name (in the least crowded spot); other names hide if there is no room
// (they still show on hover). A name also stays inside the sphere, so it never runs into the outer ring.
const labelCtx = document.createElement('canvas').getContext('2d');
function labelWidth(text, size, weight, spacing) {
  labelWidth.fam ||= getComputedStyle(document.documentElement).getPropertyValue('--font-display').trim() || 'sans-serif';
  labelCtx.font = `${weight} ${size}px ${labelWidth.fam}`;
  return labelCtx.measureText(text).width + text.length * size * spacing + 2;
}
function brainPlaceLabels(gs, open, lit) {
  // Zoomed in, names keep their size on screen (each text is scaled by 1/k), so more of them find room.
  const k = brainCam.k, z = 1 / k;
  const boxes = [];
  const overlap = (b) => boxes.reduce((s, o) => s + Math.max(0, Math.min(b.x + b.w, o.x + o.w) - Math.max(b.x, o.x)) * Math.max(0, Math.min(b.y + b.h, o.y + o.h) - Math.max(b.y, o.y)), 0);
  // "Outside" = outside the lens on screen (the circle), wherever the zoom has moved the notes.
  const outside = (b) => [[b.x, b.y], [b.x + b.w, b.y], [b.x, b.y + b.h], [b.x + b.w, b.y + b.h]].some(([x, y]) => Math.hypot(x * k + brainCam.x - BRAIN_CX, y * k + brainCam.y - BRAIN_CY) > BRAIN_R + 2);
  const dot = (n, pad = 2) => boxes.push({ x:n.x - n.r - pad * z, y:n.y - n.r - pad * z, w:(n.r + pad * z) * 2, h:(n.r + pad * z) * 2 });
  // The core and every visible group circle are obstacles too.
  const coreR = BRAIN_R * 0.13;
  boxes.push({ x:BRAIN_CX - coreR, y:BRAIN_CY - coreR, w:coreR * 2, h:coreR * 2 });
  // The clicked note and the notes linked to it count as shown, and always try to carry a name.
  const sel = state.brainSelected, near = new Set(sel ? [sel] : []);
  if (sel) (state.brain?.edges || []).forEach((e) => { if (e.from === sel) near.add(e.to); if (e.to === sel) near.add(e.from); });
  const visible = (n) => (n.master ? n.count > 0 && (n.parent == null || open.has(n.parent)) : open.has(n.parent) || lit.has(n.id) || near.has(n.id));
  brainSim.nodes.forEach((n) => { if (visible(n) && (n.master || lit.has(n.id))) dot(n); });
  // Every name first gets the zoom scale and a plain spot (used when it only shows on hover).
  brainSim.nodes.forEach((n, i) => {
    const t = gs[i]?.querySelector('text');
    if (!t) return;
    const dir = n.x < BRAIN_CX - 2 ? -1 : 1;
    t.setAttribute('transform', `scale(${z.toFixed(4)})`);
    t.setAttribute('x', (dir * (n.r * k + (n.master ? 8 : 5))).toFixed(1));
    t.setAttribute('y', n.master ? '4' : '3.5');
    t.setAttribute('text-anchor', dir < 0 ? 'end' : 'start');
  });
  const items = brainSim.nodes.map((n, i) => ({ n, t:gs[i]?.querySelector('text') })).filter(({ n, t }) => t && visible(n));
  const rank = ({ n }) => (lit.has(n.id) ? 0 : n.master ? 1 + n.depth : 10);
  items.sort((p, q) => rank(p) - rank(q) || (q.n.deg || 0) - (p.n.deg || 0));
  items.forEach(({ n, t }) => {
    const must = lit.has(n.id) || n.id === sel || (n.master && n.depth === 0);
    const want = n.master || lit.has(n.id) || near.has(n.id) || n.label || k > 1.6;
    if (!want) { t.classList.add('hide'); return; }
    // Master names are about 22% smaller now, and fade in only when needed (2026-11-17).
    const base = n.master ? (n.depth ? 7.8 : 8.6) : lit.has(n.id) ? 11.5 : 10.5;
    const size = base * z;
    const text = n.master ? n.name.toUpperCase() : undated(n.name).slice(0, 24);
    const w = labelWidth(text, base, 600, n.master ? 0.16 : 0.06) * z, h = size * 1.2, gap = (n.master ? 6 : 4) * z;
    const out = n.x < BRAIN_CX - 2 ? -1 : 1;
    const side = (dir, dy = 0) => ({ anchor:dir < 0 ? 'end' : 'start', tx:dir * (n.r + gap), ty:size * 0.36 + dy });
    const tries = [side(out), side(-out), { anchor:'middle', tx:0, ty:-(n.r + gap) }, { anchor:'middle', tx:0, ty:n.r + gap + size * 0.8 }, side(out, -h), side(out, h), side(-out, -h), side(-out, h)];
    const boxOf = (c) => ({ x:n.x + c.tx - (c.anchor === 'end' ? w : c.anchor === 'middle' ? w / 2 : 0), y:n.y + c.ty - size * 0.85, w, h });
    let best = null, bestCost = Infinity;
    for (const c of tries) {
      const b = boxOf(c);
      const cost = overlap(b) + (outside(b) ? 5000 : 0);
      if (cost < bestCost) { best = { c, b }; bestCost = cost; }
      if (!cost) break;
    }
    const ok = must || bestCost === 0;
    t.classList.toggle('hide', !ok);
    if (!ok) return;
    // The text is scaled by z, so its x/y are written in the larger (unscaled) units.
    t.setAttribute('x', (best.c.tx * k).toFixed(1));
    t.setAttribute('y', (best.c.ty * k).toFixed(1));
    t.setAttribute('text-anchor', best.c.anchor);
    boxes.push(best.b);
  });
}

// Hover: the master under the mouse opens (the masters above it stay open).
function brainPointer(event) {
  const m = event.target.closest?.('[data-group]');
  const note = event.target.closest?.('[data-note]');
  const path = m ? m.dataset.group : note ? note.dataset.in : null;
  if (path != null && path !== brainHover) { brainHover = path; brainApplyState(); }
}
// The mouse left the open master's slice: close it (or step back to the master around it).
let brainFarTick = 0;
function brainFar(event) {
  if (brainHover == null || brainFarTick) return;
  brainFarTick = requestAnimationFrame(() => {
    brainFarTick = 0;
    const svg = $('#brain-graph');
    if (!svg) return;
    const box = svg.getBoundingClientRect();
    if (!box.width) return;
    const sx = (event.clientX - box.left) * (BRAIN_W / box.width), sy = (event.clientY - box.top) * (BRAIN_H / box.height);
    const px = (sx - brainCam.x) / brainCam.k, py = (sy - brainCam.y) / brainCam.k;
    const r = Math.hypot(px - BRAIN_CX, py - BRAIN_CY), ang = Math.atan2(py - BRAIN_CY, px - BRAIN_CX);
    const overNote = event.target?.closest?.('#brain-graph [data-note], #brain-graph [data-group]');
    let p = brainHover;
    while (p != null) {
      const s = brainSim.sectors.get(p);
      if (s && r < BRAIN_R + 60 && r > BRAIN_R * 0.08 && angleIn(ang, s.a0 - 0.1, s.a1 + 0.1)) break;
      if (overNote && (overNote.dataset.in === p || overNote.dataset.group === p)) break;
      p = parentPath(p);
    }
    if (p !== brainHover) { brainHover = p; brainApplyState(); }
  });
}
// ---------- Zoom lens: scroll inside the circle to zoom, drag to look around, Esc or a click outside resets ----------
function brainSvgPt(event) {
  const r = $('#brain-graph')?.getBoundingClientRect();
  if (!r?.width) return [-1e4, -1e4];
  return [(event.clientX - r.left) * (BRAIN_W / r.width), (event.clientY - r.top) * (BRAIN_H / r.height)];
}
const inCircle = ([x, y], pad = 0) => Math.hypot(x - BRAIN_CX, y - BRAIN_CY) <= BRAIN_R + pad;
// The core may move at most so far that the lens still shows the inside of the circle.
function brainCamClamp() {
  const c = brainCam;
  c.k = Math.min(8, Math.max(1, c.k));
  const ox = BRAIN_CX * (c.k - 1) + c.x, oy = BRAIN_CY * (c.k - 1) + c.y;
  const max = BRAIN_R * (c.k - 1), d = Math.hypot(ox, oy);
  if (d > max) { const f = d ? max / d : 0; c.x -= ox * (1 - f); c.y -= oy * (1 - f); }
}
function brainCamApply(relabel = true, ease = false) {
  const cam = $('#brain-cam');
  const svg = $('#brain-graph');
  if (!cam || !svg) return;
  cam.classList.toggle('cam-ease', ease);
  cam.style.transform = `translate(${brainCam.x.toFixed(2)}px, ${brainCam.y.toFixed(2)}px) scale(${brainCam.k.toFixed(4)})`;
  svg.classList.toggle('zoomed', brainCam.k > 1.01);
  renderZoomHint();
  drawBrainThreads();
  clearTimeout(brainCamApply.t);
  if (relabel) brainCamApply.t = setTimeout(() => { brainApplyState(); }, ease ? 560 : 90);
}
function renderZoomHint() {
  const el = $('#brain-zoom');
  if (!el) return;
  const k = brainCam.k;
  const html = k > 1.01 ? `<b>${k.toFixed(1)}×</b><span>Drag to look around · Esc to go back</span><button type="button" class="button-soft">Reset</button>` : '<span>Scroll inside the circle to zoom</span>';
  if (html !== renderZoomHint.last) { renderZoomHint.last = html; el.innerHTML = html; }
}
function brainWheel(event) {
  if (state.page !== 'overview' || !brainSim.nodes.length) return;
  const pt = brainSvgPt(event);
  if (!inCircle(pt, 26)) return; // outside the circle the page scrolls as before
  event.preventDefault(); event.stopPropagation();
  const k0 = brainCam.k, k1 = Math.min(8, Math.max(1, k0 * Math.exp(-event.deltaY * 0.0018)));
  if (k1 === k0) return;
  // Zoom around the mouse: the point under it stays under it.
  brainCam.x = pt[0] - (pt[0] - brainCam.x) * (k1 / k0);
  brainCam.y = pt[1] - (pt[1] - brainCam.y) * (k1 / k0);
  brainCam.k = k1;
  brainCamClamp();
  brainCamApply();
}
function brainDragStart(event) {
  if (event.button !== 0 || brainCam.k <= 1.01 || !inCircle(brainSvgPt(event))) return;
  brainCam.drag = { id:event.pointerId, sx:event.clientX, sy:event.clientY, x:brainCam.x, y:brainCam.y, on:false };
}
function brainDragMove(event) {
  const d = brainCam.drag;
  if (!d || d.id !== event.pointerId) return;
  const dx = event.clientX - d.sx, dy = event.clientY - d.sy;
  if (!d.on && Math.hypot(dx, dy) < 5) return;
  const svg = $('#brain-graph');
  if (!d.on) { d.on = true; svg.setPointerCapture?.(event.pointerId); svg.classList.add('panning'); }
  const s = BRAIN_W / svg.getBoundingClientRect().width;
  brainCam.x = d.x + dx * s; brainCam.y = d.y + dy * s;
  brainCamClamp();
  brainCamApply(false);
}
function brainDragEnd(event) {
  const d = brainCam.drag;
  if (!d || d.id !== event.pointerId) return;
  brainCam.drag = null;
  if (!d.on) return;
  $('#brain-graph')?.classList.remove('panning');
  brainCam.moved = true; // the click that ends a drag must not open a note
  setTimeout(() => { brainCam.moved = false; }, 0);
  brainCamApply();
}
// Back to normal: no zoom, every group folded, Sherlock asleep.
function brainReset() {
  brainCam.k = 1; brainCam.x = 0; brainCam.y = 0; brainCam.drag = null;
  brainHover = null; brainOpen.clear();
  if (sherlockOpen()) setSherlockOpen(false);
  brainCamApply(true, true);
  brainApplyState();
  setTimeout(drawBrainThreads, 600);
}
const brainBusy = () => brainCam.k > 1.01 || brainHover != null || brainOpen.size > 0 || !!$('#brain-graph')?.classList.contains('awake');
function brainEscape(event) {
  if (event.key !== 'Escape' || state.page !== 'overview' || state.homeSection === 'terminal') return;
  if ($('#reports')?.open || $('#model-pop') || $('#sherlock-pop') || $('.modal') || !$('#note-panel')?.hidden) return;
  if (brainBusy()) brainReset();
}
// A click outside the circle (on Home) puts the brain back to normal. Outside Home it only closes the hovered group.
function brainClickAway(event) {
  const t = event.target;
  if (t.closest?.('#note-panel, #brain-readout, #brain-zoom, #home-bar, #harness-stage, #sherlock-card, .model-pop, .modal, .sidebar, .topbar')) return;
  if (t.closest?.('#ai-map')) {
    if (!inCircle(brainSvgPt(event), 28) && brainBusy()) brainReset();
    return;
  }
  if (brainHover != null) { brainHover = null; brainApplyState(); }
}
function brainHoverEnd() {}

// A small readout in the brain's top-left corner: the totals, or what the open group holds.
function renderBrainSide() {
  const box = $('#brain-readout');
  if (!box) return;
  const tree = brainSim.tree;
  const path = brainHover ?? [...brainOpen].pop() ?? null;
  const f = path != null && tree?.folders.get(path);
  const degree = tree?.degree || new Map();
  let html;
  if (f) {
    const mine = allNotes(f);
    const newest = [...mine].sort((a, b) => (Date.parse(b.modified || '') || 0) - (Date.parse(a.modified || '') || 0))[0];
    const linked = [...mine].sort((a, b) => (degree.get(b.id) || 0) - (degree.get(a.id) || 0))[0];
    html = `<div class="ro-head"><b class="ro-name">${esc(f.name)}</b><span class="ro-meta">${f.count} notes${brainOpen.has(path) ? ' · pinned' : ''}</span></div>
      ${newest ? `<button type="button" class="ro-link" data-brain-link="${esc(newest.id)}"><span>Newest</span><b>${esc(undated(newest.name))}</b></button>` : ''}
      ${linked && (degree.get(linked.id) || 0) ? `<button type="button" class="ro-link" data-brain-link="${esc(linked.id)}"><span>Most linked</span><b>${esc(undated(linked.name))}</b></button>` : ''}`;
  } else {
    const total = (state.brain?.nodes || []).length;
    const groups = [...brainSim.sectors.values()].filter((s) => s.depth === 0 && s.count).length;
    html = state.brain?.exists ? `<div class="ro-head"><b class="ro-name">Second brain</b><span class="ro-meta">${total} notes · ${groups} groups</span></div>` : '';
  }
  box.classList.toggle('open', !!f);
  if (html !== renderBrainSide.last) { renderBrainSide.last = html; box.innerHTML = html; }
}

// Wires, all curved and thin (a galaxy web):
// - every model has a faint thread into the circle (brighter, in the AI's colour, while an AI uses it);
// - AI tile -> its model, and Sherlock -> the AI it handed a task to;
// - model -> the exact note it reads (blue) or writes (orange) now, with a light flowing the way the data moves.
const wireGeom = new Map(); // harness id -> [[x, y], ...] in #ai-map coordinates, along the curve: model -> note
const f1 = (v) => v.toFixed(1);
const wireSvg = (cls, d, color, ends = '') => `<g class="live-wire ${cls}"${color ? ` style="--c:${color}"` : ''}><path class="glow" d="${d}"/><path class="line" d="${d}"/><path class="flow" pathLength="100" d="${d}"/><path class="spark" pathLength="100" d="${d}"/>${ends}</g>`;
const bezD = (p) => `M${f1(p[0][0])} ${f1(p[0][1])}C${p.slice(1).map(([x, y]) => `${f1(x)} ${f1(y)}`).join(' ')}`;
// A port's centre in #ai-map coordinates, and a ComfyUI-style wire: flat out of one port, flat into the other.
const portAt = (el, box) => { const b = el.getBoundingClientRect(); return [b.left + b.width / 2 - box.left, b.top + b.height / 2 - box.top]; };
const wireCurve = (a, b) => { const k = Math.max(24, Math.abs(b[0] - a[0]) * 0.5); return [a, [a[0] + k, a[1]], [b[0] - k, b[1]], b]; };
const bezPts = (p, n = 16) => Array.from({ length:n + 1 }, (_, i) => { const t = i / n, u = 1 - t; return [0, 1].map((k) => u * u * u * p[0][k] + 3 * u * u * t * p[1][k] + 3 * u * t * t * p[2][k] + t * t * t * p[3][k]); });
function drawBrainThreads() {
  const map = $('#ai-map');
  const svg = $('#brain-threads');
  const graph = $('#brain-graph');
  if (!map || !svg || !graph || !map.offsetParent) return;
  const box = map.getBoundingClientRect();
  const g = graph.getBoundingClientRect();
  if (!box.width || !g.width) return;
  const sx = g.width / BRAIN_W, gx = g.left - box.left, gy = g.top - box.top;
  const cx = gx + BRAIN_CX * sx, cy = gy + BRAIN_CY * sx;
  const byId = new Map(brainSim.nodes.map((n) => [n.id, n]));
  // A note's place on screen, through the zoom. A note outside the lens gives null: no wire may end
  // on the circle's edge where there is no node (2026-11-17).
  const toMap = (n) => {
    const X = n.x * brainCam.k + brainCam.x, Y = n.y * brainCam.k + brainCam.y;
    if (Math.hypot(X - BRAIN_CX, Y - BRAIN_CY) > BRAIN_R - 2) return null;
    return [gx + X * sx, gy + Y * sx];
  };
  const anchor = (el) => { const b = el.getBoundingClientRect(); return [b.right - box.left, b.top + b.height / 2 - box.top]; };
  const leftAt = (el) => { const b = el.getBoundingClientRect(); return [b.left - box.left, b.top + b.height / 2 - box.top]; };
  // A bow out to one side: AI tile -> its model (both in the left column) bows right, Sherlock -> an AI bows left.
  const bow = ([x1, y1], [x2, y2], dx) => [[x1, y1], [x1 + dx, y1], [x2 + dx, y2], [x2, y2]];
  // An S-curve: it leaves the model flat, then swings into its target.
  const sCurve = ([x1, y1], [x2, y2]) => { const dx = x2 - x1; return [[x1, y1], [x1 + dx * 0.55, y1], [x2 - dx * 0.2, y2 + (y1 - y2) * 0.45], [x2, y2]]; };
  wireGeom.clear();

  // Which AI uses which model right now (the live AI, every running task, and every AI that reads or writes a note).
  let pairs = livePairs().map((p) => ({ harness:p.harness, model:p.model }));
  const lh = liveHarness(), lm = liveModel();
  if (lh && lm && !pairs.some((p) => p.harness === lh)) pairs.push({ harness:lh, model:lm });
  // The AI picked on the board glows to the model it is set to (step 2 of picking).
  const am = armedHarness && linkedModel(armedHarness);
  if (am && !pairs.some((p) => p.harness === armedHarness && p.model === am)) pairs.push({ harness:armedHarness, model:am });
  brainUses().forEach((u) => { const m = u.harness && modelOfHarness(u.harness); if (m && !pairs.some((p) => p.harness === u.harness)) pairs.push({ harness:u.harness, model:m }); });
  // One AI at a time: while an AI is picked, the others show no wire.
  if (armedHarness) pairs = pairs.filter((p) => p.harness === armedHarness);
  const wired = new Map();
  pairs.forEach((p) => { if (!wired.has(p.model)) wired.set(p.model, harnessById(p.harness)?.color || '#FF7A2F'); });

  // 1. No idle lines into the circle any more (2026-11-16 v6): a line reaches the circle only
  //    while an AI really reads or writes a note (step 2 below).
  const ringR = BRAIN_R * sx;
  const tiles = $$('#harness-stage [data-model-node]');
  const web = '';
  // A model tile that an AI uses lights up in that AI's colour.
  tiles.forEach((el) => {
    const c = wired.get(el.dataset.modelNode);
    el.classList.toggle('wired', !!c);
    if (c) el.style.setProperty('--wire', c); else el.style.removeProperty('--wire');
  });

  // 1b. The wiring board: every AI's "+" port -> the "−" port of the model it is connected to.
  //     A wire in use glows and flows in the AI's colour; a connected wire at rest is quiet.
  //     1c. Sherlock -> an AI it handed a task to (dashed).
  // The user, 2026-11-16 v7: every AI has a line to EVERY model it can use. Only the selected pair
  // (the live AI and its model, plus any pair a running task really uses) is lit; the rest stay unlit.
  const aiCurve = new Map();
  const litPair = new Set(pairs.map((p) => `${p.harness}>${p.model}`));
  const dim = [], lit = [];
  $$('#harness-stage .harness-cell').forEach((cell) => {
    const h = cell.id.replace(/^cell-/, '');
    const out = cell.querySelector('[data-port-harness]');
    if (!out) return;
    const a = portAt(out, box);
    harnessOptions(h).forEach((modelId) => {
      const inp = $(`#harness-stage [data-model-node="${CSS.escape(modelId)}"] [data-port-model]`);
      if (!inp) return;
      const curve = wireCurve(a, portAt(inp, box));
      if (litPair.has(`${h}>${modelId}`)) {
        aiCurve.set(h, curve);
        lit.push(wireSvg('to-model plug on', bezD(curve), harnessById(h)?.color || '#FF7A2F'));
      } else {
        // The user, 2026-11-18: back to every possible pair having a wire. Unlit, solid (never dotted);
        // the wires of the AI being picked are a little brighter so its choices are easy to see.
        dim.push(wireSvg(`to-model plug h-${h}${armedHarness === h ? ' armed' : ''}`, bezD(curve), '')); // h-<id>: lit on hover (2026-12-02)
      }
    });
  });
  // Unlit lines first, so the lit one is always drawn on top.
  const aiWires = dim.join('') + lit.join('');
  // Sherlock, the master, sits on top in the middle (2026-11-18). Unlike the AI "+" -> model "−" wires,
  // his wires leave from his two ENDS: the left port wires to the left edge of every AI, the right port to the
  // right edge of every model. A wire glows and flows while Sherlock really uses that AI or model.
  const jl = $('#harness-stage [data-port-sherlock="ais"]'), jr = $('#harness-stage [data-port-sherlock="models"]');
  const using = sherlockUsing();
  const rightAt = (el) => { const b = el.getBoundingClientRect(); return [b.right - box.left, b.top + b.height / 2 - box.top]; };
  // An "L" with round corners: out sideways from Sherlock, down the outside lane, into the tile's outer edge.
  // (2026-11-18) A real L, not one smooth curve: the curve cut back over the tiles. The lane runs fully
  // outside every tile, so a wire never passes behind a glass tile; it is always seen in front.
  // (2026-11-18, later) No straight lines: two smooth curves, both pulled toward the lane's corners,
  // so the cable flows like a real wire but still hugs the outside lane and stays off the tiles.
  // First choice: one hanging cable (a single smooth curve). It is tested against every tile and kept only
  // when no point falls on a tile and it stays inside the map; else the softest shape that hugs the lane.
  const tileRects = [...$$('#harness-stage .harness-cell'), ...$$('#harness-stage [data-model-node]'), ...$$('#harness-stage [data-port-sherlock]').map((p) => p.parentElement)]
    .filter(Boolean).map((el) => { const r = el.getBoundingClientRect(); return [r.left - box.left - 3, r.top - box.top - 3, r.right - box.left + 3, r.bottom - box.top + 3]; });
  const hits = (pts, a, b) => pts.some(([x, y]) => x < 1 || x > box.width - 1
    || (Math.hypot(x - a[0], y - a[1]) > 8 && Math.hypot(x - b[0], y - b[1]) > 8 && tileRects.some(([l, t, r, btm]) => x > l && x < r && y > t && y < btm)));
  const laneD = (a, b, x) => {
    const side = Math.sign(x - a[0]) || 1;
    for (const k1 of [0.2, 0.5, 0.8, 1.1]) for (const k2 of [0.9, 0.6, 0.3]) {
      const c = [a, [x + side * k1 * Math.abs(x - a[0]), a[1]], [x + side * k2 * Math.abs(x - b[0]) , b[1]], b];
      if (!hits(bezPts(c, 40), a, b)) return bezD(c);
    }
    const m = (a[1] + b[1]) / 2;
    return `M${f1(a[0])} ${f1(a[1])}C${f1(x)} ${f1(a[1])} ${f1(x)} ${f1(a[1])} ${f1(x)} ${f1(m)}C${f1(x)} ${f1(b[1])} ${f1(x)} ${f1(b[1])} ${f1(b[0])} ${f1(b[1])}`;
  };
  const sherlockWires = [];
  if (jl && jr && !armedHarness) {
    const ais = boardHarnesses().filter((x) => $(`#cell-${x.id}`));
    const mTiles = $$('#harness-stage [data-model-node]');
    // The outer lanes: left of the leftmost AI tile, right of the rightmost model tile (kept inside the map).
    const leftEdge = Math.min(...ais.map((x) => leftAt($(`#cell-${x.id}`))[0]));
    const rightEdge = Math.max(...mTiles.map((el) => rightAt(el)[0]));
    const gap = (n) => Math.max(2, Math.min(6, 12 / Math.max(1, n)));
    ais.forEach((x, i) => {
      const a = portAt(jl, box), b = leftAt($(`#cell-${x.id}`));
      const on = using.harnesses.has(x.id);
      const d = laneD(a, b, Math.max(2, leftEdge - 6 - i * gap(ais.length)));
      sherlockWires.push({ on, svg: wireSvg(`handoff sherlock-link solid${on ? ' on' : ''}`, d, on ? '#FF7A2F' : '', `<circle class="dot" cx="${f1(b[0])}" cy="${f1(b[1])}" r="2"/>`) });
    });
    mTiles.forEach((el, i) => {
      const id = el.dataset.modelNode;
      const a = portAt(jr, box), b = rightAt(el);
      const on = using.models.has(id);
      const d = laneD(a, b, Math.min(box.width - 2, rightEdge + 6 + i * gap(mTiles.length)));
      sherlockWires.push({ on, svg: wireSvg(`handoff sherlock-link solid${on ? ' on' : ''}`, d, on ? '#FF7A2F' : '', `<circle class="dot" cx="${f1(b[0])}" cy="${f1(b[1])}" r="2"/>`) });
    });
  }
  // Unlit first, so a lit wire is always drawn on top.
  const handWires = sherlockWires.filter((w) => !w.on).map((w) => w.svg).join('') + sherlockWires.filter((w) => w.on).map((w) => w.svg).join('');

  // 2. The AI -> the exact note it reads or writes now. Outside the circle the wire may curve; inside it runs
  //    in straight steps through every master that holds the note (top group -> inner group -> note).
  const noteWires = brainUses().map((u) => {
    const n = byId.get(u.id) || brainSim.nodes.find((x) => x.master && x.hub && normId(x.hub) === normId(u.id));
    const cell = u.harness && $(`#cell-${u.harness}`);
    if (!n || !cell) return '';
    const chain = n.parent == null ? [] : n.parent === '' ? [''] : ancestors(n.parent).reverse();
    const end = toMap(n);
    if (!end) return '';
    const stops = [...chain.map((p) => byId.get(`group:${p}`)).filter(Boolean).map(toMap).filter(Boolean), end];
    // Enter the circle where the straight line from the AI tile to the first stop crosses the edge.
    const mUse = modelOfHarness(u.harness);
    const mTile = mUse && $(`#harness-stage [data-model-node="${CSS.escape(mUse)}"]`);
    const start = anchor(mTile || cell), first = stops[0];
    const dx = first[0] - start[0], dy = first[1] - start[1];
    const ox = start[0] - cx, oy = start[1] - cy;
    const qa = dx * dx + dy * dy, qb = 2 * (ox * dx + oy * dy), qc = ox * ox + oy * oy - ringR * ringR;
    const disc = qb * qb - 4 * qa * qc;
    const t = qa && disc >= 0 ? Math.max(0, Math.min(1, (-qb - Math.sqrt(disc)) / (2 * qa))) : 0.5;
    const entry = [start[0] + dx * t, start[1] + dy * t];
    const curve = sCurve(start, entry);
    const d = `${bezD(curve)}${stops.map(([x, y]) => `L${f1(x)} ${f1(y)}`).join('')}`;
    // The whole route for the light that runs along it: model -> AI -> masters -> note.
    wireGeom.set(u.harness, [...(aiCurve.has(u.harness) ? bezPts(aiCurve.get(u.harness)) : []), ...bezPts(curve), ...stops]);
    const [x2, y2] = stops[stops.length - 1];
    const ends = `<circle class="dot" cx="${f1(curve[0][0])}" cy="${f1(curve[0][1])}" r="2.4"/>${stops.slice(0, -1).map(([x, y]) => `<circle class="dot" cx="${f1(x)}" cy="${f1(y)}" r="2.4"/>`).join('')}<circle class="end" cx="${f1(x2)}" cy="${f1(y2)}" r="7"/>`;
    return wireSvg(`to-note ${u.kind}`, d, '', ends);
  }).join('');
  const parts = web + aiWires + handWires + noteWires;
  const html = `${box.width.toFixed(0)}x${box.height.toFixed(0)}|${parts}`;
  if (html === drawBrainThreads.last) return;
  drawBrainThreads.last = html;
  svg.setAttribute('viewBox', `0 0 ${box.width.toFixed(0)} ${box.height.toFixed(0)}`);
  svg.innerHTML = parts;
}

// ---------- One Breath: pulses, the Reports log, the breath rate ----------
// Read = a mint dot travels note -> model. Write = a saffron dot travels model -> note.
// 600 ms, never more than 6 at once (the log still records the rest). Reduced motion: the wire
// changes colour for 240 ms instead.
let pulseCount = 0;
let tideTimer = 0;
function setTide(kind) {
  tide = kind;
  const el = $('#strip-tide');
  if (el) { el.dataset.tide = kind; el.textContent = kind === 'inhale' ? 'Reading' : kind === 'exhale' ? 'Writing' : 'Still'; }
  clearTimeout(tideTimer);
  tideTimer = setTimeout(() => { if (tide) setTide(''); }, 1400);
}
// A real read or write: the AI's tile edge flashes, and one light runs along its wire (if it has one).
// Write = tile -> note (orange). Read = note -> tile (blue). Never more than 6 at once.
function pulseWho(who, kind) {
  if (kind !== 'read' && kind !== 'write') return;
  setTide(kind === 'read' ? 'inhale' : 'exhale');
  const id = WHO_HARNESS[String(who || '').toLowerCase()];
  const pm = id && modelOfHarness(id);
  const cell = pm && $(`#harness-stage [data-model-node="${CSS.escape(pm)}"]`);
  [cell, id && $(`#cell-${id}`)].filter(Boolean).forEach((el) => { el.classList.remove('ping-read', 'ping-write'); void el.offsetWidth; el.classList.add(`ping-${kind}`); setTimeout(() => el.classList.remove(`ping-${kind}`), 1200); });
  const w = id && wireGeom.get(id);
  if (!w || document.hidden || !$('#ai-map')?.offsetParent || clock.reduced()) return;
  const layer = $('#pulse-layer');
  if (!layer || pulseCount >= 6) return;
  pulseCount += 1;
  const dot = document.createElement('i');
  dot.className = `pulse ${kind}`;
  const route = kind === 'write' ? w : [...w].reverse();
  dot.style.offsetPath = `path("${route.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join(' ')}")`;
  layer.append(dot);
  const done = () => { dot.remove(); pulseCount = Math.max(0, pulseCount - 1); };
  const anim = dot.animate([{ offsetDistance:'0%', opacity:0 }, { opacity:1, offset:.12 }, { opacity:1, offset:.85 }, { offsetDistance:'100%', opacity:0 }], { duration:700, easing:'cubic-bezier(.45,0,.55,1)' });
  anim.onfinish = done; anim.oncancel = done;
}
// Which model an AI is working with (for a pulse).
function modelOfHarness(id) {
  const pair = livePairFor(id);
  return pair?.model || (id === liveHarness() ? liveModel() : '');
}
const HH = (d) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
// kind: read (inhale), write (exhale), info, error. A real event only: nothing here is made up.
function report(who, text, kind = 'info', model = '') {
  state.feed.unshift({ t:new Date(), who, text:String(text).replace(/\s+/g, ' ').trim().slice(0, 140), kind, model });
  state.feed.length = Math.min(state.feed.length, 40);
  renderReports();
  if (kind === 'read' || kind === 'write') pulseWho(who, kind);
}
function renderReports() {
  const box = $('#report-lines');
  if (!box) return;
  const count = $('#reports-count');
  if (count) count.textContent = state.feed.length ? String(state.feed.length) : '';
  // Closed, the dropdown shows only the newest line; open, the last 8.
  const latest = $('#reports-latest');
  const top = state.feed[0];
  if (latest) latest.textContent = top ? `${HH(top.t)} · ${top.who} · ${top.text}` : 'Nothing yet';
  const dotEl = $('#reports-dot');
  if (dotEl) dotEl.dataset.kind = top?.kind || '';
  if (!state.feed.length) { box.innerHTML = '<span class="report-empty">Nothing yet. When an AI reads or writes, you will see it here.</span>'; return; }
  const colorOf = (who) => harnesses.find((h) => h.label.toLowerCase() === String(who).toLowerCase())?.color || '';
  const mark = { read:'↓ read', write:'↑ wrote', error:'✕ error', info:'✓' };
  box.innerHTML = state.feed.slice(0, 8).map((e, i) => `<button type="button" class="report-line ${e.kind}" data-report="${i}" title="Light up the wire" ${colorOf(e.who) ? `style="--who:${colorOf(e.who)}"` : ''}><span class="who">${esc(e.who)}</span><span class="when">${HH(e.t)} <b>${mark[e.kind] || '✓'}</b></span><span class="what">${esc(e.text)}</span></button>`).join('');
}
// The breath is calm (10 s) and gets quicker (4 s) while an AI is working.
function syncBreathRate() {
  const c = $('#sherlock-card')?.classList;
  const busy = !!(state.liveTasks.size || state.busy || c?.contains('orb-thinking') || (state.terminalId && state.runningProfile && state.runningProfile !== 'shell'));
  clock.setPeriod(busy ? 4 : 10);
  clock.setHot(!!(c?.contains('orb-listening') || c?.contains('orb-speaking')));
}

// Instagram sign-in button under the brain: Sherlock needs it to watch reels.
async function refreshInboxStatus() {
  const button = $('#brain-insta');
  if (!button || !window.sherlock?.inboxStatus) return;
  try {
    const s = await window.sherlock.inboxStatus();
    state.inboxNow = s.now || state.inboxNow || null;
    // Signed in once = remembered on disk (persist:instagram), so the button hides itself.
    // It only comes back if Instagram ends the session. No answer at all (public copy: no Instagram sign-in) = hidden.
    button.hidden = s.instagram !== false;
    button.textContent = `Sign in to Instagram${s.instagramWaiting ? ` · ${s.instagramWaiting} reel${s.instagramWaiting > 1 ? 's' : ''} waiting` : ''}`;
    button.title = 'Sherlock needs this to watch Instagram reels. You only sign in once.';
  } catch {}
}

function closeModelPopover() {
  const pop = $('#model-pop');
  if (!pop) return;
  const back = pop.dataset.returnFocus && document.querySelector(pop.dataset.returnFocus);
  const hadFocus = pop.contains(document.activeElement);
  pop.remove();
  back?.setAttribute('aria-expanded', 'false');
  // Esc or a click outside: focus goes back to the chip or node that opened the menu.
  if (back && hadFocus) back.focus?.();
}

function showPopover(anchor, returnSelector, title, items, footer = '') {
  const stage = $('#harness-stage');
  if (!stage) return;
  closeModelPopover();
  const pop = document.createElement('div');
  pop.className = 'model-pop';
  pop.id = 'model-pop';
  pop.setAttribute('role', 'menu');
  pop.setAttribute('aria-label', title);
  pop.dataset.returnFocus = returnSelector;
  pop.innerHTML = `<b>${esc(title)}</b>${items.map((it) => `<button role="menuitemradio" aria-checked="${it.on?'true':'false'}" data-link-harness="${it.harness}" data-link-model="${esc(it.model)}" class="${it.on?'on':''}" style="--brand:${it.color}">${it.icon}<em>${esc(it.label)}</em><span>${esc(it.state)}</span></button>`).join('')}${footer ? `<small>${esc(footer)}</small>` : ''}`;
  stage.append(pop);
  anchor.setAttribute('aria-expanded', 'true');
  const s = stage.getBoundingClientRect();
  const n = anchor.getBoundingClientRect();
  pop.style.left = `${Math.max(0, Math.min(s.width - pop.offsetWidth, n.left - s.left + n.width / 2 - pop.offsetWidth / 2))}px`;
  pop.style.top = `${n.bottom - s.top + 6}px`;
  const area = $('#page-area').getBoundingClientRect();
  if (n.bottom + 6 + pop.offsetHeight > area.bottom - 8 && n.top - 6 - pop.offsetHeight > area.top) pop.style.top = `${n.top - s.top - 6 - pop.offsetHeight}px`;
  pop.addEventListener('keydown', (event) => {
    const rows = $$('button', pop);
    const at = rows.indexOf(document.activeElement);
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      rows[(at + (event.key === 'ArrowDown' ? 1 : rows.length - 1)) % rows.length]?.focus();
    } else if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      rows[event.key === 'Home' ? 0 : rows.length - 1]?.focus();
    }
  });
  (pop.querySelector('button.on') || pop.querySelector('button'))?.focus();
}

function itemState(harnessId, modelId) {
  if (linkedModel(harnessId) !== modelId) return 'Use';
  return liveHarness() === harnessId && liveModel() === modelId ? 'Live' : 'In use';
}

// From a model node: which tools can switch to this model?
function openModelPopover(node) {
  if (isToolNode(node.dataset.modelNode)) { if (nodeById(node.dataset.modelNode).engine === 'qwen') void openEngine('qwen'); else setPage('kaggle'); return; }
  const model = modelCatalog().find((entry) => entry.id === node.dataset.modelNode);
  if (!model) return;
  const linkable = linkableHarnesses(model);
  if (!linkable.length) {
    const owners = harnesses.filter((h) => canRun(h.id, model)).map((h) => h.label);
    if (owners.length) { toast(`${owners.join(' and ')} ${owners.length > 1 ? 'use' : 'uses'} ${model.label}. You change it inside ${owners.join(' / ')}.`); }
    else if (!model.installed) toast(`${modelName(model.id)} is not on this PC yet.`, 'error');
    else toast(`Nothing else can switch to ${modelName(model.id)} yet.`);
    return;
  }
  const fixed = harnesses.filter((item) => linkedModel(item.id) === model.id && !linkable.includes(item.id));
  showPopover(node, `[data-model-node="${CSS.escape(model.id)}"]`, `Use ${modelName(model.id)} for:`, linkable.map((id) => {
    const item = harnessById(id);
    return { harness:id, model:model.id, on:linkedModel(id) === model.id, color:item.color, icon:harnessImg(item, 20), label:item.label, state:itemState(id, model.id) };
  }), fixed.length ? `${fixed.map((item) => item.label).join(' and ')} always ${fixed.length > 1 ? 'use' : 'uses'} ${modelName(model.id)}.` : '');
}

// From the chip under a glass: which models can this tool use?
function openHarnessModels(chip) {
  const id = chip.dataset.harnessModels;
  const catalog = modelCatalog();
  const running = !!(state.terminalId && state.runningProfile === id);
  showPopover(chip, `[data-harness-models="${id}"]`, `${harnessById(id).label} uses:`, harnessOptions(id).filter((modelId) => !isToolNode(modelId)).map((modelId) => {
    const model = catalog.find((entry) => entry.id === modelId);
    const on = linkedModel(id) === modelId;
    const label = running && !on ? `Restart on ${modelName(modelId)}` : `${modelName(modelId)} · ${whereLabel(modelId)}`;
    return { harness:id, model:modelId, on, color:model?.color || '#888', icon:`<span class="pop-logo">${model ? modelLogo(model) : ''}</span>`, label, state:itemState(id, modelId) };
  }));
}

function linkModel(harnessId, modelId, open = false) {
  const item = harnessById(harnessId);
  const node = nodeById(modelId);
  if (!item || !node || node.tool || !harnessOptions(harnessId).includes(modelId)) return;
  const value = resolveLaunch(node.launch[harnessId] || '');
  if (harnessId === 'hermes' && HERMES_ACCOUNT[value] && !state.hermesConnected.includes(HERMES_ACCOUNT[value])) {
    $('#model-pop')?.remove();
    toast(HERMES_ACCOUNT[value] === 'gemini' ? 'Hermes needs your free Gemini key first. Add it in This PC > Connections.' : 'Hermes needs your ChatGPT sign-in first. Double-click "Connect Hermes to ChatGPT" on the Desktop.', 'error');
    return;
  }
  // Only one AI is connected at a time (2026-11-17), and nothing is saved for the next start.
  state.choices = { [harnessId]: modelId };
  state.smartFlash = null;
  if (harnessId === 'hermes' && value !== 'smart') { state.hermesModelSelection = value; localStorage.setItem('sherlock-hermes-model', value); }
  state.sherlockAuto = harnessId === 'local' && modelId === 'smart';
  if (harnessId === 'local' && value !== 'smart' && !value.includes(':free') && !value.startsWith('gemini:') && !value.startsWith('freellm:') && value !== 'OR') {
    state.selectedModel = value;
    state.models = state.installedRaw.filter((model) => model.name.replace(/:latest$/, '') === value);
    localStorage.setItem('sherlock-model', value);
    $('#chat-model-tag').textContent = `On ${node.label}`;
  }
  $('#model-pop')?.remove();
  renderHarnessDeck(true);
  // Connected on the wiring board (or picked from a tile's menu): open it in the terminal right away.
  // selectHarness starts it, restarts it on the new model if it was running, or just focuses it.
  if (open) { void selectHarness(harnessId); return; }
  // If this tool is running on another model right now, restart it on the new one (it asks first).
  if (state.terminalId && state.runningProfile === harnessId && (state.runningModel || '') !== value) {
    startTerminal(harnessId, value);
    return;
  }
  if (harnessId === 'deepseek' && state.deepseekRunning && state.deepseekModel !== value) { void selectHarness('deepseek'); return; }
  toast(`${item.label} will use ${node.label} next time.`);
}

// Toasts live in one polite region; errors are alerts and stay 8 s (KP may be listening, not looking).
const TOAST_ICONS = { ok:'✓', error:'✕', warn:'!', info:'i' };
function toast(message, kind = '') {
  let region = $('#toast-region');
  if (!region) {
    region = document.createElement('div');
    region.id = 'toast-region';
    region.className = 'toast-region';
    region.setAttribute('aria-live', 'polite');
    document.body.append(region);
  }
  region.querySelector('.toast')?.remove();
  const node = document.createElement('div');
  const type = kind === 'error' ? 'error' : kind || 'info';
  node.className = `toast ${type}`;
  if (type === 'error') node.setAttribute('role', 'alert');
  node.innerHTML = `<i aria-hidden="true">${TOAST_ICONS[type] || 'i'}</i><span></span><button class="toast-close" aria-label="Close message">×</button>`;
  node.querySelector('span').textContent = message;
  node.querySelector('.toast-close').addEventListener('click', () => node.remove());
  region.append(node);
  setTimeout(() => node.remove(), type === 'error' ? 8000 : 4000);
}

// The app's own confirm box: the buttons say what happens. Focus starts on the safe button; Esc keeps things as they are.
function confirmModal({ title, body, okLabel, cancelLabel }) {
  return new Promise((resolve) => {
    const back = document.activeElement;
    const modal = document.createElement('div');
    modal.className = 'modal-backdrop';
    modal.innerHTML = `<div class="modal" role="alertdialog" aria-modal="true" aria-labelledby="confirm-title" aria-describedby="confirm-body"><h2 id="confirm-title"></h2><p id="confirm-body"></p><div class="modal-actions"><button class="button-soft" data-cancel></button><button class="button-danger" data-ok></button></div></div>`;
    modal.querySelector('h2').textContent = title;
    modal.querySelector('p').textContent = body;
    modal.querySelector('[data-ok]').textContent = okLabel;
    modal.querySelector('[data-cancel]').textContent = cancelLabel;
    const done = (value) => { modal.remove(); back?.focus?.(); resolve(value); };
    modal.addEventListener('click', (event) => {
      if (event.target === modal || event.target.closest('[data-cancel]')) done(false);
      else if (event.target.closest('[data-ok]')) done(true);
    });
    modal.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') { event.stopPropagation(); done(false); }
      if (event.key === 'Tab') {
        const buttons = $$('button', modal);
        const i = buttons.indexOf(document.activeElement);
        event.preventDefault();
        buttons[(i + (event.shiftKey ? buttons.length - 1 : 1)) % buttons.length].focus();
      }
    });
    document.body.append(modal);
    modal.querySelector('[data-cancel]').focus();
  });
}

async function persistMemoryNotes() {
  localStorage.setItem('sherlock-memory-notes', JSON.stringify(state.memoryNotes));
  try { state.memoryNotes = await window.sherlock.memoryWrite(state.memoryNotes); }
  catch (error) { console.warn('Shared memory file could not be updated', error); }
}

// Simple line icons for the nav (18px box, currentColor).
const NAV_ICON = {
  overview:'<path d="M4 11.5 12 5l8 6.5V19a1 1 0 0 1-1 1h-4.5v-5h-5v5H5a1 1 0 0 1-1-1z"/>',
  sherlock:'<circle cx="12" cy="12" r="3"/><circle cx="12" cy="12" r="7.5"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2"/>',
  terminal:'<rect x="3.5" y="5" width="17" height="14" rx="2.5"/><path d="m7.5 10 2.5 2-2.5 2M12.5 15h4"/>',
  agents:'<circle cx="9" cy="9" r="3"/><circle cx="16.5" cy="10.5" r="2.3"/><path d="M3.8 19c.6-3 2.7-4.6 5.2-4.6s4.6 1.6 5.2 4.6M14.6 15.2c2.6-.5 4.8.8 5.6 3.8"/>',
  repos:'<path d="M6 3.5v13"/><circle cx="6" cy="18.5" r="2"/><circle cx="18" cy="6" r="2"/><path d="M18 8c0 5-6 4.5-10.6 9"/>',
  projects:'<rect x="3.5" y="4" width="7" height="7" rx="1.5"/><rect x="13.5" y="4" width="7" height="7" rx="1.5"/><rect x="3.5" y="14" width="7" height="6" rx="1.5"/><path d="M14 17h6M17 14v6"/>',
  memory:'<path d="M6 4h9l3.5 3.5V20H6z"/><path d="M9 11h6M9 14.5h6M9 8h3"/>',
  usage:'<path d="M5 19V11M10 19V5M15 19v-6M20 19V8"/>',
  network:'<rect x="3.5" y="5" width="17" height="11" rx="2"/><path d="M9 20h6M12 16v4"/>',
  devices:'<path d="M2.5 9.5a14 14 0 0 1 19 0M5.5 12.8a9.5 9.5 0 0 1 13 0M8.6 16a5 5 0 0 1 6.8 0"/><circle cx="12" cy="19" r="1"/>',
  library:'<path d="M3.5 7.5a2 2 0 0 1 2-2H10l2 2h6.5a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z"/>',
  // Kaggle Spy: a cloud with spy glasses (an uncensored AI on Kaggle's free cloud GPUs).
  kaggle:'<path d="M7 18.5h10a4 4 0 0 0 .6-7.95A5.5 5.5 0 0 0 7 9.6 4.5 4.5 0 0 0 7 18.5z"/><circle cx="10" cy="14.2" r="1.6"/><circle cx="14.6" cy="14.2" r="1.6"/><path d="M11.6 14.1h1.4"/>',
};
// The user, 2026-11-22: Sherlock HQ shows the real Sherlock mark, like the rail button and the brain's core.
const navIcon = (id) => id === 'sherlock' ? sherlockMark(20) : `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${NAV_ICON[id]}</svg>`;
const PAGE_TITLES = {
  overview:['Workspace','Your AIs, and what is live now'],
  sherlock:['Sherlock HQ','The master: what Sherlock is doing and learning'],
  terminal:['Terminal','What Sherlock and your AIs are doing, live'],
  agents:['Agents','Every agent and council, and the builder.'],
  repos:['Repos','The common repos every AI, agent and model can use.'],
  projects:['Projects','Every project in one place. Start an AI right inside it.'],
  memory:['Notes','Sherlock and your agents can read these.'],
  usage:['Usage','Last 30 days, counted on this PC'],
  network:['This PC','Readings from this computer'],
  library:['Files','Guides, reports and tools in your Sherlock folder'],
  devices:['Network','Every device on your Wi-Fi and LAN'],
  kaggle:['Kaggle Spy','An uncensored AI on Kaggle’s free GPUs. Chat or talk.'],
};
// The Sherlock mark: a small sunflower seed head (the same spiral as the brain).
const seedMark = () => {
  const dots = Array.from({ length: 21 }, (_, i) => { const a = i * 2.39996, r = 1.55 * Math.sqrt(i + 0.5); return `<circle cx="${(16 + Math.cos(a) * r).toFixed(2)}" cy="${(16 + Math.sin(a) * r).toFixed(2)}" r="${(0.9 + i * 0.03).toFixed(2)}"/>`; }).join('');
  return `<svg class="brand-mark" viewBox="0 0 32 32" aria-hidden="true" fill="currentColor">${dots}</svg>`;
};

function shellMarkup() {
  const groups = [
    ['Work', [['sherlock','Sherlock HQ'],['overview','Workspace'],['terminal','Terminal'],['projects','Projects'],['agents','Agents'],['repos','Repos']]],
    ['Check', [['usage','Usage'],['network','This PC'],['devices','Network']]],
    // (Claude Code, 2026-11-29) Kaggle is a whole different system (Google's cloud), so it has its own group and page.
    ['Cloud', [['kaggle','Kaggle Spy']]],
  ];
  return `<a class="skip-link" href="#page-area">Skip to content</a><div class="app-frame">
    <aside class="sidebar">
      <nav class="side-nav" aria-label="Pages">${groups.map(([group, items]) => `<div class="side-label">${group}</div>${items.map(([id,label]) => `<button class="nav-item ${id===state.page?'active':''}" data-page="${id}" title="${label}" ${id===state.page?'aria-current="page"':''}><span class="nav-icon">${navIcon(id)}</span><span>${label}</span></button>`).join('')}`).join('')}</nav>
      <div class="sidebar-spacer"></div>
      <button class="rail-sherlock" id="rail-sherlock" type="button" data-state="ready" aria-expanded="false" aria-controls="sherlock-card" title="Talk to Sherlock (Ctrl+J)"><span class="rail-ring" aria-hidden="true">${sherlockMark(32)}</span><span>Sherlock</span></button>
    </aside>
    <section class="sherlock-orb-card" id="sherlock-card" aria-label="Sherlock">
      <div class="sherlock-hero">
        <div class="sherlock-top">
          <span class="sherlock-badge" aria-hidden="true">${sherlockMark(30)}</span><b class="sherlock-name">Sherlock</b>
          <span class="sherlock-word" data-state="ready"><i class="led" id="sherlock-led"></i><span id="sherlock-status">Checking</span></span>
          <button class="icon-button sherlock-close" id="sherlock-close" type="button" aria-label="Close Sherlock">×</button>
        </div>
        <div class="sherlock-options">
          <button class="sherlock-model-chip" id="sherlock-model-chip" type="button" aria-haspopup="menu" aria-expanded="false"><span id="chat-model-tag">Auto (Free Brains)</span><span class="chip-caret" aria-hidden="true">▾</span></button>
          <button class="voice-toggle" id="tasks-toggle" type="button" aria-pressed="true" title="When on, Sherlock hands real work to Claude Code, Codex and Hermes.">Tasks: on</button>
          <button class="voice-toggle" id="voice-toggle" type="button" aria-pressed="true">Voice: on</button>
          <button class="voice-toggle spy-toggle" id="spy-toggle" type="button" aria-pressed="false" title="Spy mode: uncensored and incognito. Heretic on this PC answers. Nothing goes to the cloud, the phone or the notes, and the talk is wiped when you leave."><svg viewBox="0 0 64 64" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="M14 30c3-12 7-18 18-18s15 6 18 18z"/><rect fill="currentColor" x="6" y="29" width="52" height="5" rx="2.5"/><g fill="none" stroke="currentColor" stroke-width="4" stroke-linecap="round"><circle cx="21" cy="45" r="7"/><circle cx="43" cy="45" r="7"/><path d="M28 44c2.4-1.6 5.6-1.6 8 0"/></g></svg><span id="spy-label">Spy</span></button>
          <button class="voice-toggle deep-toggle" id="deep-toggle" type="button" aria-pressed="false" title="Deep Think: Qwen 27B on this PC answers. The smartest local model, but slow (one to ten minutes). Private: nothing leaves this laptop."><svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9 4a3 3 0 0 0-3 3 3 3 0 0 0-2 5 3 3 0 0 0 2 5 3 3 0 0 0 3 3h1V4z"/><path d="M15 4a3 3 0 0 1 3 3 3 3 0 0 1 2 5 3 3 0 0 1-2 5 3 3 0 0 1-3 3h-1V4z"/></svg><span id="deep-label">Deep think</span></button>
        </div>
      </div>
      <div class="chat-messages" id="chat-messages" role="log" aria-live="polite"></div>
      <form class="chat-compose" id="chat-form"><button class="mic-button" id="mic-button" type="button" aria-label="Press and speak to Sherlock" title="Press the mic and speak."><svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><rect x="9" y="3.5" width="6" height="11" rx="3"/><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v2.5"/></svg></button><input id="chat-input" autocomplete="off" aria-label="Message Sherlock, or give it a task" placeholder="Ask, or give a task"><button class="send-button" type="submit" aria-label="Send message"><svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h13M13 6l6 6-6 6"/></svg></button></form>
      <span class="mic-help" id="mic-help" aria-live="polite"></span>
    </section>
    <main class="main-shell">
      <header class="topbar"><div class="top-title"><b id="page-title">Workspace</b><span id="page-sub">Your AIs, and what is live now</span></div><div class="top-actions"><span class="top-clock" id="clock"></span><button class="top-mode" data-nav="terminal" title="Open the terminal"><i class="led"></i><span id="route-mode">Nothing is connected</span></button><button class="button-soft top-open" data-nav="terminal">Open terminal</button></div></header>
      <div class="page-area home-mode" id="page-area" tabindex="-1">
        <section class="page" id="page-sherlock"><div id="sherlock-content"></div></section>
        <section class="page" id="page-overview">
          <div class="ai-map" id="ai-map">
            <div class="home-strip" id="home-strip" role="status" aria-label="Sherlock summary"></div>
            <div class="project-banner" id="project-banner" role="status" aria-live="polite" hidden></div>
            <div class="harness-stage" id="harness-stage" aria-label="Your AIs and models"></div>
            <section class="brain-stage" id="brain-stage" aria-label="Second brain, shared memory for all your AIs. Newest notes in the middle.">
              <div class="brain-field" id="brain-field">
                <svg class="brain-graph" id="brain-graph" viewBox="0 0 800 600" role="group" aria-label="Notes in your second brain"></svg>
                <div class="brain-empty" id="brain-empty" hidden></div></div>
              <div class="brain-readout" id="brain-readout" aria-live="polite"></div>
              <div class="brain-zoom" id="brain-zoom" aria-live="polite"></div>
            </section>
            <div class="home-bar" id="home-bar">
              <details class="reports" id="reports" aria-label="Reports: what the AIs just did"><summary class="reports-sum"><i class="rep-dot" id="reports-dot" aria-hidden="true"></i><span class="hud-label">Agent reports</span><span class="hud-count" id="reports-count"></span><span class="reports-latest" id="reports-latest"></span><span class="chev" aria-hidden="true">▾</span></summary><div class="report-lines" id="report-lines" role="log" aria-live="off"></div></details>
              <div class="brain-tools"><button class="button-soft brain-insta" id="brain-insta" type="button" hidden>Sign in to Instagram</button><label class="sr-only" for="brain-search">Find a note</label><input id="brain-search" class="brain-search" type="search" placeholder="Find a note…" autocomplete="off">
                <form class="brain-capture" id="brain-capture"><label class="sr-only" for="brain-capture-kind">What is it</label><select id="brain-capture-kind" class="brain-capture-kind"><option value="thought">Thought</option><option value="idea">Raw idea</option><option value="reel">Reel / video</option></select><label class="sr-only" for="brain-capture-input">Capture a thought</label><input id="brain-capture-input" maxlength="2000" placeholder="Capture a thought…" autocomplete="off"><button class="button-soft" type="submit">Save</button></form></div>
            </div>
            <svg class="brain-threads" id="brain-threads" aria-hidden="true"></svg>
            <div class="pulse-layer" id="pulse-layer" aria-hidden="true"></div>
            <aside class="note-panel" id="note-panel" role="dialog" aria-modal="false" hidden></aside></div>
          </section>
        <section class="page" id="page-terminal"><div class="sherlock-work" id="sherlock-work" hidden></div><div id="terminal-content"></div></section>
        <section class="page" id="page-projects"><div id="projects-content"></div></section>
        <section class="page" id="page-agents"><div id="agents-content"></div></section>
        <section class="page" id="page-repos"><div id="repos-content"></div></section>
        <!-- (2026-11-22) Notes removed: the same tools sit at the bottom of the Workspace. --><section class="page hidden" id="page-memory"><div id="memory-content"></div></section>
        <section class="page" id="page-usage"><div id="usage-content"></div></section>
        <section class="page" id="page-network"><div id="network-content"></div></section>
        <section class="page hidden" id="page-library"><div id="library-content"></div></section>
        <section class="page" id="page-devices"><div id="devices-content"></div></section>
        <section class="page hidden" id="page-kaggle"><div id="kaggle-content"></div></section>
      </div>
      <div class="jump-buttons" aria-label="Jump"><button type="button" class="jump-btn" id="jump-top" title="Jump to the very top (Ctrl+Home)" aria-label="Jump to the very top">⤒</button><button type="button" class="jump-btn" id="jump-bottom" title="Jump to the very bottom (Ctrl+End)" aria-label="Jump to the very bottom">⤓</button></div>
    </main>
  </div>`;
}

// Sherlock drawer: opens from the rail (or the orb, or Ctrl+J).
function setSherlockOpen(open) {
  const card = $('#sherlock-card');
  if (!card) return;
  card.classList.toggle('open', open);
  // The brain's core wakes with the chat: it grows and breathes, and the outer ring opens and turns.
  $('#brain-graph')?.classList.toggle('awake', open);
  $('#rail-sherlock')?.setAttribute('aria-expanded', String(open));
  if (open) requestAnimationFrame(() => $('#chat-input')?.focus());
  else if (card.contains(document.activeElement)) $('#rail-sherlock')?.focus();
}
const sherlockOpen = () => !!$('#sherlock-card')?.classList.contains('open');
let sherlockByHover = false; // true while Sherlock is open only because the pointer rests on the Sherlock core's inner circle

// (2026-11-18) Three full screens in one scroll: Sherlock HQ on top, the Workspace (AI map + second brain)
// in the middle, the terminal at the bottom. "sherlock", "overview" and "terminal" are the same page, scrolled.
// (2026-11-18) Projects, Agents, Repos and Notes joined the stack: every Work page is one screen of the same scroll.
// (2026-11-22) Usage, This PC and Network joined too: the wheel moves through every section, top to bottom.
const STACK = ['hq', 'map', 'terminal', 'projects', 'agents', 'repos', 'usage', 'network', 'devices'];
const STACK_OF = { sherlock:'hq', overview:'map', terminal:'terminal', projects:'projects', agents:'agents', repos:'repos', usage:'usage', network:'network', devices:'devices' };
const STACK_EL = { hq:'page-sherlock', map:'page-overview', terminal:'page-terminal', projects:'page-projects', agents:'page-agents', repos:'page-repos', usage:'page-usage', network:'page-network', devices:'page-devices' };
const NAV_OF = { hq:'sherlock', map:'overview', terminal:'terminal', projects:'projects', agents:'agents', repos:'repos', usage:'usage', network:'network', devices:'devices' };
// Draw a lower screen the first time it scrolls into view (they were separate pages before).
const stackDrawn = {};
function drawStackScreen(name) {
  if (!['usage', 'network', 'devices'].includes(name) || Date.now() - (stackDrawn[name] || 0) < 600) return;
  stackDrawn[name] = Date.now();
  if (name === 'usage') { refreshUsage(); refreshSherlockRoutes().then(() => { if (onScreen('usage')) renderUsage(); }); }
  else if (name === 'network') { if (!state.interfaces.length) loadNetworkInterfaces(); else renderNetwork(); }
  else if (name === 'devices') renderDevices();
}
// True when a page is on screen: opened alone, or as a screen of the stack.
// True only when that screen is the one in view (for refresh loops).
function shown(name) { return state.page === name || (state.page === 'overview' && state.homeSection === STACK_OF[name]); }
const onScreen = (page) => state.page === page || (state.page === 'overview' && !!STACK_OF[page]);
function setPage(page) {
  const section = STACK_OF[page];
  try { window.sherlock.reportPage?.(section || page); } catch {} // for the memory log (Claude Code, 2026-12-02)
  if (section) page = 'overview';
  const wasHome = state.page === 'overview';
  // Already on the stack: just scroll, do not redraw everything.
  if (section && wasHome) { goHomeSection(section); return; }
  state.page = page;
  document.body.classList.toggle('page-terminal', page === 'terminal');   // no glass blur behind live terminal text
  $('#page-area').classList.toggle('home-mode', page === 'overview');
  const inStack = new Set(Object.values(STACK_EL));
  $$('#page-area > .page').forEach((item) => item.classList.toggle('hidden', page === 'overview' ? !inStack.has(item.id) : item.id !== `page-${page}`));
  markNav(section ? NAV_OF[section] : page);
  updateIdle();
  if (page === 'agents' || page === 'projects' || page === 'repos') { if (page === 'projects') renderProjects(); if (page === 'repos') renderRepos(); refreshAgents(); }
  else if (page === 'usage') { refreshUsage(); refreshSherlockRoutes().then(() => { if (shown('usage')) renderUsage(); }); }
  else if (page === 'library') refreshLibrary();
  else if (page === 'devices') renderDevices();
  else if (page === 'network') { if (!state.interfaces.length) loadNetworkInterfaces(); else renderNetwork(); }
  else if (page === 'overview') {
    renderOverview(); renderTerminal(); renderSherlockHQ(); requestAnimationFrame(drawThreads); refreshBrain();
    renderProjects(); renderRepos(); renderMemory(); refreshAgents();
    goHomeSection(section || 'map', false);
    drawStackScreen(section);
  }
  else if (page === 'memory') renderMemory();
  else if (page === 'kaggle') { renderKaggle(); void refreshKaggle(true); setTimeout(() => $('#ks-input')?.focus(), 60); }
  if (page !== 'overview') { closeModelPopover(); $('#page-area').scrollTo({ top: 0 }); }
}

function markNav(id) {
  $$('.nav-item').forEach((item) => {
    const on = item.dataset.page === id;
    item.classList.toggle('active', on);
    if (on) item.setAttribute('aria-current', 'page'); else item.removeAttribute('aria-current');
  });
  const [title, sub] = PAGE_TITLES[id] || ['Sherlock', ''];
  const tag = $('#page-title');
  const changed = tag.textContent !== title;
  tag.textContent = title;
  // The orange tag shows the section number too (its place in the left panel): "03 / Projects".
  const idx = $$('.nav-item').findIndex((item) => item.dataset.page === id);
  if (idx >= 0) tag.dataset.idx = String(idx + 1).padStart(2, '0'); else delete tag.dataset.idx;
  if (changed) { tag.classList.remove('tag-in'); void tag.offsetWidth; tag.classList.add('tag-in'); }
  $('#page-sub').textContent = sub;
}

// ---------- Home scroll: one small wheel step moves a whole screen ----------
const homeScroll = { lockUntil: 0 };
function goHomeSection(name, smooth = true) {
  if (state.page !== 'overview') { setPage(NAV_OF[name] || 'overview'); return; }
  const area = $('#page-area');
  const target = $(`#${STACK_EL[name] || 'page-overview'}`);
  if (!area || !target) return;
  homeScroll.lockUntil = Date.now() + 750;
  area.scrollTo({ top: target.offsetTop, behavior: smooth && !matchMedia('(prefers-reduced-motion: reduce)').matches ? 'smooth' : 'auto' });
  setHomeSection(name);
}
function setHomeSection(name) {
  if (state.page !== 'overview') return;
  const was = state.homeSection;
  state.homeSection = name;
  markNav(NAV_OF[name] || 'overview');
  const open = $('.top-open');
  if (open) { open.textContent = name === 'terminal' ? 'Back to Workspace' : 'Open terminal'; open.dataset.nav = name === 'terminal' ? 'overview' : 'terminal'; }
  if (name === 'terminal') { scheduleTerminalFit(); fitWorkPanes(); }
  if (name === 'map' && was !== 'map') requestAnimationFrame(drawThreads);
  if (name === 'hq' && was && was !== 'hq') void renderSherlockHQ();
  if (was !== name) drawStackScreen(name);
  updateIdle();
}
// True when the wheel should scroll a box inside the screen (Sherlock HQ list, a task pane, the terminal history)
// instead of moving to the next screen. At the box's top or bottom edge, the screen moves.
// (2026-11-22) Usage would not hand over to the next screen. Two fixes: on a 175% screen the scroll
// position is a fraction (384.57), so "at the bottom" now allows 4px; and a box that did not move on the last
// wheel step counts as being at its edge, whatever the reason, so the next step moves the screen.
const wheelStuck = { el: null, top: 0, down: true };
function scrollsInside(el, down) {
  const area = $('#page-area');
  for (let n = el; n && n !== area; n = n.parentElement) {
    if (n.scrollHeight <= n.clientHeight + 4) continue;
    const oy = getComputedStyle(n).overflowY;
    if (oy !== 'auto' && oy !== 'scroll') continue;
    if (!(down ? n.scrollTop + n.clientHeight < n.scrollHeight - 4 : n.scrollTop > 4)) continue;
    if (wheelStuck.el === n && wheelStuck.down === down && Math.abs(wheelStuck.top - n.scrollTop) < 1) { wheelStuck.el = null; continue; }
    const top = n.scrollTop;
    setTimeout(() => { if (Math.abs(n.scrollTop - top) < 1) Object.assign(wheelStuck, { el: n, top, down }); else if (wheelStuck.el === n) wheelStuck.el = null; }, 180);
    return true;
  }
  return false;
}
function wireHomeScroll() {
  const area = $('#page-area');
  area.addEventListener('wheel', (event) => {
    if (state.page !== 'overview' || event.ctrlKey || !event.deltaY) return;
    // Panels with their own scroll keep it.
    if (event.target.closest('.note-panel, .model-pop')) return;
    const down = event.deltaY > 0;
    // A running terminal always keeps the wheel (2026-11-28: Hermes jumped to another screen).
    // Claude Code and Codex use the full-screen buffer, but Hermes prints in the normal buffer. xterm's scrolling box
    // (.xterm-viewport) is a sibling of the canvas, not a parent, so scrollsInside() never saw it and the screen moved.
    // To leave the terminal: wheel over its top bar, or use "Back to Workspace".
    if (event.target.closest('#term-canvas .xterm') && state.terminalId) return;
    if (scrollsInside(event.target, down)) return;
    event.preventDefault();
    if (Date.now() < homeScroll.lockUntil) return;
    const i = STACK.indexOf(state.homeSection);
    const next = STACK[Math.max(0, Math.min(STACK.length - 1, i + (down ? 1 : -1)))];
    if (next !== state.homeSection) goHomeSection(next);
  }, { passive: false });
  // Scrollbar drags and keys: snap decides the screen, then the title follows.
  area.addEventListener('scrollend', () => {
    if (state.page !== 'overview') return;
    let best = 'map', gap = Infinity;
    for (const name of STACK) { const el = $(`#${STACK_EL[name]}`); const d = el ? Math.abs(el.offsetTop - area.scrollTop) : Infinity; if (d < gap) { gap = d; best = name; } }
    if (best !== state.homeSection) setHomeSection(best);
  });
  // Jump to the very top or bottom, on every page (2026-11-18).
  const jump = (top) => {
    if (state.page === 'overview') {
      if (top) { const hq = $('#page-sherlock'); if (hq) hq.scrollTop = 0; goHomeSection('hq'); }
      else { goHomeSection(STACK[STACK.length - 1]); }
      return;
    }
    area.scrollTo({ top: top ? 0 : area.scrollHeight, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  };
  $('#jump-top')?.addEventListener('click', () => jump(true));
  $('#jump-bottom')?.addEventListener('click', () => jump(false));
  document.addEventListener('keydown', (event) => {
    if (!event.ctrlKey || (event.key !== 'Home' && event.key !== 'End')) return;
    if (event.target.closest?.('input, textarea, select, .xterm, [contenteditable="true"]')) return;
    event.preventDefault();
    jump(event.key === 'Home');
  });
}

function routeTo(route, animate = true) {
  state.route = route;
  if (route !== 'local') state.provider = route;
  const local = route === 'local';
  const selectedProvider = provider(route);
  // Only the live AI looks active; the route alone never lights a glass.
  $$('.harness-orb').forEach((tab) => tab.classList.toggle('active', tab.dataset.provider === liveHarness()));
  if (animate) document.querySelector(`[data-provider="${route}"]`)?.classList.add('route-pulse');
  if (animate) setTimeout(() => document.querySelector(`[data-provider="${route}"]`)?.classList.remove('route-pulse'), 900);
  if (local && animate) {
    $('#sherlock-card').classList.add('orb-thinking');
    setTimeout(() => $('#sherlock-card')?.classList.remove('orb-thinking'), 1200);
  }
  localStorage.setItem('sherlock-route', route);
  renderHarnessDeck();
}

function setProviderIndicators(providers = state.providers) {
  const localLed = $('#state-local');
  if (localLed) {
    const ready = !!state.models.length;
    localLed.className = `provider-state ${ready ? '' : 'missing'}`;
  }
  for (const item of providers) {
    const led = $(`#state-${item.id}`);
    if (!led) continue;
    led.className = `provider-state ${item.state === 'ready' ? '' : item.state === 'repair' ? 'repair' : 'missing'}`;
  }
  const deepLed = $('#state-deepseek');
  if (deepLed) deepLed.className = `provider-state ${state.snapshot?.ollama || state.installedModels.length ? '' : 'missing'}`;
}

function sparkline(points, key) {
  const values = (points || []).map((point) => Number(point[key])).filter(Number.isFinite);
  if (values.length < 2) return '';
  const max = Math.max(...values, 1);
  const min = Math.min(...values, 0);
  const span = Math.max(max - min, 1);
  return values.map((value, index) => `${(index / (values.length - 1)) * 300},${56 - ((value - min) / span) * 48}`).join('L');
}

// Home is only the AI map now; the four numbers moved to This PC (renderSystem).
function renderOverview() {}

function quietNumbers(s) {
  const memory = s.memory || {};
  const readyCount = harnesses.filter((item) => ['ready', 'live'].includes(harnessStatus(item.id).kind)).length;
  return `<div class="grid quiet-numbers" aria-label="This PC at a glance">
      ${metricCard('Memory', `${memory.percent ?? '—'}%`, `${fmtBytes(memory.usedBytes)} of ${fmtBytes(memory.totalBytes)} used`, memory.percent > 85 ? ['warn', 'High'] : ['ok', 'Normal'])}
      ${metricCard('Processor', s.cpuPercent == null ? '—' : `${s.cpuPercent}%`, `${s.cpuCount || '—'} processors`, s.cpuPercent > 85 ? ['warn', 'Busy'] : ['ok', 'Normal'])}
      ${metricCard('MiMo', s.ollama ? 'On' : 'Off', s.ollama ? 'Running on this PC' : 'Start Ollama to use it', s.ollama ? ['ok', 'Ready'] : ['crit', 'Off'])}
      ${metricCard('AIs ready', `${readyCount} of 6`, 'Open Workspace to start one', readyCount >= 4 ? ['ok', 'Good'] : ['warn', 'Some need care'], 'overview')}
    </div>`;
}

function osLabel() { return state.snapshot?.platform?.split(' ')[0] || 'Windows'; }
function metricCard(title, value, detail, [kind, word], nav = '') {
  const inner = `<span class="metric-label">${esc(title)}</span><span class="metric-value">${esc(value)}</span><span class="metric-foot"><i class="dot ${kind}" aria-hidden="true"></i><b>${esc(word)}</b><span>${esc(detail)}</span></span>`;
  return nav ? `<button class="metric-card span-3" data-nav="${nav}" aria-label="${esc(`${title}: ${value}. ${word}. ${detail}. Open Workspace`)}">${inner}</button>` : `<div class="metric-card span-3">${inner}</div>`;
}
function toolState(item) {
  if (item.state === 'ready') return ['ok', 'Ready'];
  if (item.state === 'repair') return ['warn', 'Needs repair'];
  return ['muted', 'Not installed'];
}
function renderToolRows(providers) {
  return providers.map((item) => { const [kind, word] = toolState(item); return `<div class="device-row"><div class="device-main"><b>${esc(item.label)}</b><small>${esc(item.state === 'ready' ? item.path : item.state === 'repair' ? 'Installed, but it needs a repair' : 'Not on this PC')}</small></div><span class="status-chip"><i class="dot ${kind}" aria-hidden="true"></i>${word}</span></div>`; }).join('');
}
const chartPath = (key) => { const p = sparkline(state.chart.slice(-36), key); return p ? `M ${p}` : ''; };
function lineChart(key, label) {
  const d = chartPath(key);
  return `<svg class="line-chart" viewBox="0 0 300 68" preserveAspectRatio="none" role="img" aria-label="${esc(label)}"><g class="chart-grid"><line x1="0" y1="8" x2="300" y2="8"/><line x1="0" y1="34" x2="300" y2="34"/><line x1="0" y1="60" x2="300" y2="60"/></g>${d ? `<path class="chart-area" d="${d} L300,68 L0,68 Z"/><path class="chart-line" d="${d}"/>` : ''}</svg>`;
}


// The big logo above the terminal: the harness that runs (or will run) in it.
function terminalLogo(profile) {
  const id = profile === 'sherlock' ? 'local' : profile;
  const item = harnessById(id);
  if (item) return harnessImg(item, 20);
  // PowerShell has no logo file, so draw a simple prompt sign.
  return `<svg viewBox="0 0 48 48" aria-hidden="true"><rect x="3" y="7" width="42" height="34" rx="7" fill="#1f2a44"/><path d="M13 18l8 6-8 6" stroke="#9ecbff" stroke-width="3.2" fill="none" stroke-linecap="round" stroke-linejoin="round"/><path d="M24 31h11" stroke="#9ecbff" stroke-width="3.2" stroke-linecap="round"/></svg>`;
}

// ── Terminal page (Claude Code, 2026-12-02) ─────────────────────────────
// Design: the terminal fills the page. Above it one slim dock:
//   [tool ▾] [model ▾] [Open]   |   ENGINES  [Qwen 27B · this PC] [Kaggle Spy · cloud GPU]   |   RAM / GPU readout
// and a row of tabs under it. Built once; only the dock and the tab row are redrawn after that.
const DOCK_TOOLS = ['claude', 'codex', 'hermes', 'antigravity', 'shell'];
const dockModels = (tool) => (tool === 'shell' ? [] : harnessOptions(tool).filter((id) => !isToolNode(id)));
function dockTool() {
  const saved = localStorage.getItem('sherlock-dock-tool');
  return DOCK_TOOLS.includes(saved) ? saved : 'claude';
}
function renderTerminal() {
  const host = $('#terminal-content');
  if (!host) return;
  if (!$('#term2')) {
    host.innerHTML = `<section class="term2" id="term2" aria-label="Terminal">
      <header class="dock" id="dock">
        <div class="dock-group dock-launch" role="group" aria-label="Open a new tab">
          <span class="dock-logo" id="dock-logo" aria-hidden="true"></span>
          <label class="sr-only" for="dock-tool">AI tool</label>
          <select class="dock-select" id="dock-tool"></select>
          <label class="sr-only" for="dock-model">Model</label>
          <select class="dock-select" id="dock-model"></select>
          <button class="dock-go" id="dock-open" type="button">Open</button>
        </div>
        <span class="dock-rule" aria-hidden="true"></span>
        <div class="dock-group dock-engines" role="group" aria-label="Engines">
          <span class="dock-kicker">Engines</span>
          ${Object.entries(ENGINES).map(([id, e]) => `<button class="engine" type="button" data-engine="${id}" title="${esc(`${e.label}: ${e.note}`)}"><span class="engine-ico">${engineIcon(id)}</span><span class="engine-txt"><b>${esc(e.label)}</b><small data-engine-sub="${id}">${esc(e.where)}</small></span><i class="engine-dot" data-engine-dot="${id}" aria-hidden="true"></i></button>`).join('')}
        </div>
        <span class="dock-fill"></span>
        <div class="dock-meter" id="dock-meter" aria-live="off" title="Memory and graphics card right now"></div>
      </header>
      <div class="term-body">
        <aside class="term-side" id="term-side" aria-label="Running terminals" hidden></aside>
        <div class="term-main">
          <nav class="tabbar" id="tabbar" role="tablist" aria-label="Open terminals"></nav>
          <div class="terminal-canvas" id="term-canvas" data-split="1"><div class="terminal-empty"><div><b>No terminal is open.</b><span>Pick an AI tool and a model above and press Open, or start Qwen 27B or Kaggle Spy. Each one opens in its own tab, and the others keep running.</span></div></div></div>
        </div>
      </div>
    </section>`;
    $('#term-side').addEventListener('click', (event) => { const row = event.target.closest('[data-side-tab]'); if (row) activateTab(row.dataset.sideTab); });
    $('#dock-tool').addEventListener('change', (event) => { localStorage.setItem('sherlock-dock-tool', event.target.value); updateDock(); });
    $('#dock-open').addEventListener('click', dockOpen);
    $('#dock').addEventListener('click', (event) => { const b = event.target.closest('[data-engine]'); if (b) void openEngine(b.dataset.engine); });
    $('#tabbar').addEventListener('click', (event) => {
      const x = event.target.closest('[data-close-tab]');
      if (x) { event.stopPropagation(); closeTab(x.dataset.closeTab); return; }
      if (event.target.closest('#tab-new')) { void startTerminal('shell'); return; }
      const lay = event.target.closest('[data-layout]');
      if (lay) { setLayout(Number(lay.dataset.layout)); return; }
      if (event.target.closest('#tab-list')) { state.sideOpen = !state.sideOpen; localStorage.setItem('sherlock-term-side', state.sideOpen ? 'on' : 'off'); renderTabBar(); requestAnimationFrame(fitTerminalNow); return; }
      if (event.target.closest('#tab-external')) {
        // (2026-12-04) Same AI, model and folder, started fresh in Windows Terminal. Sherlock cannot watch it there.
        const t = tabs.get(state.activeTab);
        if (!t?.live || t.local) return;
        window.sherlock.terminalOpenExternal(t.id)
          .then((r) => toast(`${r?.title || 'It'} opened in Windows Terminal. Sherlock does not watch that window. You can close this tab.`))
          .catch((e) => toast(String(e?.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''), 'error'));
        return;
      }
      if (event.target.closest('#tab-sound')) { const off = localStorage.getItem('sherlock-term-sound') === 'off'; localStorage.setItem('sherlock-term-sound', off ? 'on' : 'off'); renderTabBar(); if (off) chime(); return; }
      const tab = event.target.closest('.tab[data-tab]');
      if (tab) activateTab(tab.dataset.tab);
    });
    $('#tabbar').addEventListener('auxclick', (event) => { const tab = event.target.closest('.tab[data-tab]'); if (event.button === 1 && tab) closeTab(tab.dataset.tab); });
    $('#tabbar').addEventListener('keydown', tabKeys);
  }
  updateDock();
  renderTabBar();
  mountTerminal();
}
function updateDock() {
  const toolSel = $('#dock-tool');
  if (!toolSel) return;
  const tool = dockTool();
  toolSel.innerHTML = DOCK_TOOLS.map((id) => {
    const p = id === 'shell' ? { state: 'ready' } : provider(id);
    const missing = id !== 'shell' && (!p || p.state === 'missing');
    return `<option value="${id}" ${id === tool ? 'selected' : ''} ${missing ? 'disabled' : ''}>${esc(itemName(id))}${missing ? ' (not on this PC)' : ''}</option>`;
  }).join('');
  const models = dockModels(tool);
  const pick = linkedModel(tool) || localStorage.getItem(`sherlock-dock-model-${tool}`) || models[0] || '';
  const modelSel = $('#dock-model');
  modelSel.hidden = tool === 'shell';
  modelSel.innerHTML = models.length
    ? models.map((id) => `<option value="${id}" ${id === pick ? 'selected' : ''}>${esc(modelName(id))} · ${esc(whereLabel(id) || '')}</option>`).join('')
    : '<option value="">No model ready</option>';
  modelSel.disabled = !models.length;
  const item = harnessById(tool);
  $('#dock-logo').innerHTML = item ? harnessImg(item, 18) : terminalLogo('shell');
  $('#dock-open').disabled = tool !== 'shell' && !models.length;
  // Engine chips: off / open / starting / on.
  for (const id of Object.keys(ENGINES)) {
    const open = [...tabs.values()].some((t) => t.live && t.profile === id);
    let sub = ENGINES[id].where, kind = 'off';
    if (id === 'kspy' && state.kspy?.on) { kind = state.kspy.ready ? 'on' : 'busy'; sub = state.kspy.ready ? 'ready · uncensored' : (state.kspy.text || 'starting'); }
    if (id === 'qwen' && /qwen/i.test(state.resources?.gpuOwner || '')) { kind = 'on'; sub = 'loaded on the GPU'; }
    if (open && kind === 'off') { kind = 'open'; sub = 'tab open'; }
    const s = document.querySelector(`[data-engine-sub="${id}"]`); if (s) s.textContent = sub;
    const d = document.querySelector(`[data-engine-dot="${id}"]`); if (d) d.dataset.kind = kind;
  }
  renderMeter();
}
function dockOpen() {
  const tool = $('#dock-tool')?.value || 'shell';
  if (tool === 'shell') { void startTerminal('shell'); return; }
  const modelId = $('#dock-model')?.value;
  if (!modelId) { toast('Pick a model first.', 'error'); return; }
  localStorage.setItem(`sherlock-dock-model-${tool}`, modelId);
  linkModel(tool, modelId, true); // the same path the Workspace map uses (Free Brains, Gemini bridge, Hermes accounts...)
}
async function openEngine(id) {
  const open = [...tabs.values()].find((t) => t.live && t.profile === id);
  if (open) { activateTab(open.id); return; }
  await startTerminal(id);
}
function renderTabBar() {
  const bar = $('#tabbar');
  if (!bar) return;
  const list = [...tabs.values()];
  bar.hidden = !list.length;
  bar.innerHTML = list.map((t) => {
    const on = t.id === state.activeTab;
    const kind = tabStatus(t);
    return `<div class="tab ${on ? 'on' : ''}" role="tab" tabindex="${on ? 0 : -1}" aria-selected="${on}" data-tab="${esc(t.id)}" data-status="${kind}" title="${esc(t.title)} · ${esc(STATUS_TEXT[kind])}${t.cwd ? ` · ${esc(t.cwd)}` : ''}"><span class="tab-ico">${tabLogo(t)}</span><span class="tab-name">${esc(t.title)}</span><i class="tab-dot" data-kind="${kind}" aria-label="${esc(STATUS_TEXT[kind])}"></i><button class="tab-x" type="button" data-close-tab="${esc(t.id)}" aria-label="Close ${esc(t.title)}" title="Close (stops it)">×</button></div>`;
  }).join('') + (list.length < MAX_TABS ? '<button class="tab-new" id="tab-new" type="button" title="New PowerShell tab" aria-label="New PowerShell tab">+</button>' : '')
    + tabTools(list.length);
  updateDockEngines();
  renderSide();
}
// Right side of the tab bar: how many terminals to show at once, the list on the left, and the alert sound.
const LAYOUT_ICONS = {
  1: '<rect x="4" y="5" width="16" height="14" rx="2"/>',
  2: '<rect x="4" y="5" width="16" height="14" rx="2"/><path d="M12 5v14"/>',
  4: '<rect x="4" y="5" width="16" height="14" rx="2"/><path d="M12 5v14M4 12h16"/>',
};
const svgIco = (inner) => `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${inner}</svg>`;
function tabTools(count) {
  const names = { 1: 'One terminal', 2: 'Two side by side', 4: 'Four at once' };
  const layouts = [1, 2, 4].map((n) => `<button class="tool-btn ${state.layout === n ? 'on' : ''}" type="button" data-layout="${n}" aria-pressed="${state.layout === n}" title="${names[n]}${n > 1 && count < 2 ? ' (open 2 or more tabs first)' : ''}" aria-label="${names[n]}">${svgIco(LAYOUT_ICONS[n])}</button>`).join('');
  const soundOff = localStorage.getItem('sherlock-term-sound') === 'off';
  const act = tabs.get(state.activeTab);
  const canOut = !!(act?.live && !act.local && act.profile !== 'qwen' && act.profile !== 'kspy');
  const outBtn = `<button class="tool-btn" id="tab-external" type="button" ${canOut ? '' : 'disabled'} title="${canOut ? 'Open this AI fresh in Windows Terminal (lightest; Sherlock does not watch it there)' : 'Open a running AI tab first (not Sherlock, Qwen or Kaggle Spy)'}" aria-label="Open in Windows Terminal">${svgIco('<rect x="3" y="5" width="13" height="12" rx="2"/><path d="M6 9l2.5 2L6 13M14 3h7v7M21 3l-8 8"/>')}</button>`;
  return `<span class="tab-fill"></span><div class="tab-tools" role="group" aria-label="View">${outBtn}<span class="tool-rule" aria-hidden="true"></span>
    <button class="tool-btn ${state.sideOpen ? 'on' : ''}" id="tab-list" type="button" aria-pressed="${state.sideOpen}" title="Show the list of running AIs" aria-label="List of running AIs">${svgIco('<rect x="4" y="5" width="16" height="14" rx="2"/><path d="M9 5v14"/>')}</button>
    <span class="tool-rule" aria-hidden="true"></span>${layouts}<span class="tool-rule" aria-hidden="true"></span>
    <button class="tool-btn ${soundOff ? '' : 'on'}" id="tab-sound" type="button" aria-pressed="${!soundOff}" title="${soundOff ? 'Alert sound is off. Click to turn on' : 'A soft chime when an AI needs you. Click to mute'}" aria-label="Alert sound">${svgIco(soundOff ? '<path d="M6 9h3l4-3.5v13L9 15H6z"/><path d="m16.5 9.5 4 5M20.5 9.5l-4 5"/>' : '<path d="M6 9h3l4-3.5v13L9 15H6z"/><path d="M16.5 9a4.5 4.5 0 0 1 0 6M18.8 6.8a8 8 0 0 1 0 10.4"/>')}</button>
  </div>`;
}
const updateDockEngines = () => { if ($('#dock')) for (const id of Object.keys(ENGINES)) { const open = [...tabs.values()].some((t) => t.live && t.profile === id); const d = document.querySelector(`[data-engine-dot="${id}"]`); if (d && open && d.dataset.kind === 'off') d.dataset.kind = 'open'; } };
function tabKeys(event) {
  if (!['ArrowLeft', 'ArrowRight', 'Delete'].includes(event.key)) return;
  const ids = [...tabs.keys()];
  const i = ids.indexOf(state.activeTab);
  if (event.key === 'Delete' && i >= 0) { closeTab(ids[i]); return; }
  const next = ids[(i + (event.key === 'ArrowRight' ? 1 : ids.length - 1)) % ids.length];
  if (next) { activateTab(next); document.querySelector(`.tab[data-tab="${CSS.escape(next)}"]`)?.focus(); }
}
// Ctrl+Tab / Ctrl+Shift+Tab cycle tabs, Ctrl+Shift+W closes the active one, while the terminal page is shown.
document.addEventListener('keydown', (event) => {
  if (!event.ctrlKey || !shown('terminal') || !tabs.size) return;
  if (event.key === 'Tab') {
    event.preventDefault();
    const ids = [...tabs.keys()]; const i = ids.indexOf(state.activeTab);
    activateTab(ids[(i + (event.shiftKey ? ids.length - 1 : 1)) % ids.length]);
  } else if (event.shiftKey && (event.key === 'W' || event.key === 'w') && state.activeTab) { event.preventDefault(); closeTab(state.activeTab); }
}, true);

// ── Resource readout (Claude Code, 2026-12-02) ──────────────────────────
// One quiet line: RAM used, and who holds the graphics card. Asked from main every 10 s, only while you look.
state.resources = null;
async function refreshResources() {
  if (document.hidden || !window.sherlock.resourceStatus) return;
  try { state.resources = await window.sherlock.resourceStatus(); } catch { return; }
  renderMeter();
  if (typeof renderStripMeter === 'function') renderStripMeter();
}
function gpuWord(r) {
  if (!r) return 'unknown';
  if (r.gpuOwner) return r.gpuOwner;
  if (r.ollamaLoaded?.length) return r.ollamaLoaded.map((n) => (/heretic/i.test(n) ? 'Heretic' : /mimo/i.test(n) ? 'MiMo' : n.replace(/:latest$/, ''))).join(', ');
  return 'free';
}
function renderMeter() {
  const m = $('#dock-meter');
  if (!m) return;
  const r = state.resources;
  if (!r) { m.innerHTML = ''; return; }
  if (!r.ram) { m.innerHTML = ''; return; }
  const ram = `${r.ram.usedGB.toFixed(1)} / ${Math.round(r.ram.totalGB)} GB`;
  const pct = r.ram ? r.ram.usedGB / r.ram.totalGB : 0;
  m.innerHTML = `<span class="meter-item ${pct > 0.88 ? 'hot' : ''}"><small>RAM</small><b>${ram}</b></span><span class="meter-item"><small>GPU</small><b>${esc(gpuWord(r))}</b></span>${r.app ? `<span class="meter-item"><small>Sherlock</small><b>${Math.round(r.app.totalMB)} MB</b></span>` : ''}`;
}
setInterval(refreshResources, 20000); // (Claude Code, 2026-12-04) was 10 s: the dock meter does not need more
setTimeout(refreshResources, 1500);

// ── Agent avatars (2026-11-18): a round badge whose symbol fits the agent's character ──
const AVATAR_KINDS = [
  [/secur|guard|safe|privacy/, 'M12 3.5l7 2.8v5c0 4.4-3 7.8-7 9.7-4-1.9-7-5.3-7-9.7v-5z|M9 12l2.2 2.2L15.5 10'],
  [/design|ui-|ux-|visual|brand|taste/, 'M12 3.5a8.5 8.5 0 1 0 0 17c1.4 0 1.9-.9 1.9-1.8s-.9-1.4-.9-2.3.9-1.4 1.9-1.4h1.9a3.7 3.7 0 0 0 3.7-3.7c0-4.3-3.8-7.8-8.5-7.8z|M8 11h.01M10.5 7.5h.01M15 8h.01'],
  [/film|director|video|motion|movie/, 'M4 10h16v9.5H4z|M4 10l2.6-4.6h13L17 10|M9 5.5 7.5 10M14 5.5 12.5 10'],
  [/writ|copy|story|room|word/, 'M5 19.5l3.8-.9L19.2 8.2l-2.9-2.9L5.9 15.7z|M14.5 7l2.9 2.9'],
  [/research|desk|search|study|reverse|inspect/, 'M10.5 4.5a6 6 0 1 0 0 12 6 6 0 0 0 0-12z|M15 15l5 5'],
  [/review|qa|test|check|audit/, 'M5 12.5l4 4L19 6.5'],
  [/voice|speech|audio|listen|sound/, 'M4 12h1.5M8 8.5v7M12 5v14M16 8.5v7M20 12h-1.5'],
  [/watch|ble|wear|device|bluetooth/, 'M8 7h8a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2z|M9 7l1-3h4l1 3M9 17l1 3h4l1-3'],
  [/pharma|medic|drug|chem|molec|bio|scien/, 'M9.5 3.5h5M10.5 3.5v5.5L5.6 17.6A2 2 0 0 0 7.3 20.5h9.4a2 2 0 0 0 1.7-2.9L13.5 9V3.5|M7.5 14.5h9'],
  [/nutri|food|diet|fitness|health|doctor|mind|biohack|body/, 'M12 19.5s-7-4.3-7-9.6A3.9 3.9 0 0 1 12 7.6a3.9 3.9 0 0 1 7 2.3c0 5.3-7 9.6-7 9.6z'],
  [/mentor|lead|guide|alive|coach|father/, 'M12 3.5l2.5 5.3 5.8.7-4.3 3.9 1.2 5.8L12 16.3l-5.2 2.9 1.2-5.8-4.3-3.9 5.8-.7z'],
  [/architect|devops|infra|system|it-/, 'M4 6h16v4H4zM4 14h16v4H4z|M7 8h.01M7 16h.01'],
  [/agent|ai-|engineer|dev|code|front|back|junior/, 'M8.5 7.5 4 12l4.5 4.5M15.5 7.5 20 12l-4.5 4.5|M13.2 5.5l-2.4 13'],
];
const hueOf = (s) => { let h = 0; for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) % 360; return h; };
function agentAvatar(agent, size = 40) {
  const key = `${agent.name} ${agent.description || ''} ${agent.lab || ''}`.toLowerCase();
  const kind = AVATAR_KINDS.find(([re]) => re.test(key));
  const color = agent.color || `hsl(${hueOf(agent.name)} 70% 66%)`;
  const glyph = kind ? kind[1].split('|').map((d) => `<path d="${d}"/>`).join('') : `<text x="12" y="16" text-anchor="middle" font-size="10" fill="currentColor" stroke="none">${esc((agent.name.match(/[a-z0-9]/i)?.[0] || 'A').toUpperCase())}</text>`;
  return `<span class="agent-avatar" style="--av:${esc(color)};width:${size}px;height:${size}px" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${glyph}</svg></span>`;
}
// Call an agent or council: Sherlock opens with the request started, ready for the task.
function callInSherlock(text) {
  sherlockByHover = false;
  setSherlockOpen(true);
  const input = $('#chat-input');
  if (input) { input.value = text; requestAnimationFrame(() => { input.focus(); input.setSelectionRange(input.value.length, input.value.length); }); }
}
async function hubDo(body, ok) {
  try { const r = await window.sherlock.hubAction(body); if (ok) toast(ok, 'ok'); await refreshAgents(); return r; }
  catch (error) { toast(String(error.message || error).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''), 'error'); return null; }
}
const repoRow = (r, removeAttrs) => `<li class="repo-row"><div><b>${esc(r.name)}${r.kind ? ` <span class="repo-kind">${esc(r.kind)}</span>` : ''}${r.source ? ` <span class="repo-source">${esc(r.source)}</span>` : ''}</b><p class="repo-desc">${esc(r.note || 'No description yet.')}</p><a href="#" data-repo-open="${esc(r.url)}" title="${esc(r.url)}">${esc(r.url)}</a></div>${removeAttrs ? `<button class="panel-action" ${removeAttrs} aria-label="Remove ${esc(r.name)}">Remove</button>` : ''}</li>`;
// (2026-11-22) Repo categories for the Repos page drop-downs. Guessed from the name, link and note when not chosen.
const REPO_CATS = [
  ['Design', /design|\bui\b|ui[-_ ]|ux|figma|pen ?pot|pencil|grida|graphite|canvas|layout|component|motion|shader|cursor|cursif|taste|kit|css|tailwind|font|icon|animation/i],
  ['Free AI & models', /llm|free ?ai|model|gpt|gemini|claude|ollama|inference|openrouter|\bapi key|bytez|mimo|deepseek/i],
  ['Agents & tools', /agent|mcp|skill|automation|workflow|tool|cli|harness|sherlock|hermes/i],
  ['Voice & video', /voice|speech|tts|whisper|audio|video|reel|camera|stream/i],
  ['Trading & data', /trad|gold|chart|market|stock|crypto|finance|data/i],
  ['Web & apps', /web|site|app|react|vite|electron|next\.?js|android|mobile/i],
];
const repoCategory = (r) => (r.category && String(r.category).trim()) || (REPO_CATS.find(([, re]) => re.test(`${r.name} ${r.note || ''} ${r.url}`)) || ['Other'])[0];
const repoForm = (id, extra = '', withCategory = false) => `<form class="repo-form" data-repo-form="${esc(id)}">${extra}<input name="url" required placeholder="Paste a repo link (https://github.com/...) or a folder path" aria-label="Repo link or folder"><input name="name" placeholder="Short name (optional)" aria-label="Repo name">${withCategory ? `<select name="category" aria-label="Category"><option value="">Category: auto</option>${[...REPO_CATS.map(([c]) => c), 'Other'].map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join('')}</select>` : ''}<button class="button-primary" type="submit">Add repo</button></form>`;

function renderAgents() {
  const hub = state.hub || {};
  const tab = state.agentsTab || 'agents';
  const agents = state.agents;
  const councils = hub.councils || [];
  const byName = new Map(agents.map((a) => [a.name, a]));
  const tabs = [['agents', `Agents · ${agents.length}`], ['councils', `Councils · ${councils.length}`], ['build', 'Build an agent']];
  if (tab === 'repos') state.agentsTab = 'agents'; // the common repos have their own page now
  const cards = agents.map((a) => `<article class="agent-card ${state.agentOpen === a.name ? 'expanded' : ''}" data-agent-card data-agent-name="${esc(a.name)}">
      <div class="agent-card-top">${agentAvatar(a)}<div class="agent-id"><b>${esc(a.name)}</b><span>${esc((a.places || [a.source]).join(' · '))}${a.model ? ` · ${esc(a.model)}` : ''}</span></div></div>
      <p>${esc(a.description || 'No description yet.')}</p>
      <div class="agent-actions"><button class="button-primary" data-agent-call="${esc(a.name)}">Call</button><button class="button-soft" data-agent-repos="${esc(a.name)}" aria-expanded="${state.agentOpen === a.name}">Repos${a.repos?.length ? ` · ${a.repos.length}` : ''}</button></div>
      ${state.agentOpen === a.name ? `<div class="agent-repos"><h3>Repos ${esc(a.name)} uses · ${(a.repos || []).length}</h3><ul class="repo-list">${(a.repos || []).map((r) => repoRow(r, r.source === 'Sherlock' ? `data-agent-repo-remove="${esc(r.id)}" data-agent="${esc(a.name)}"` : '')).join('') || '<li class="small-note">No repos for this agent yet. Add one below.</li>'}</ul>${repoForm(`agent:${a.name}`)}</div>` : ''}
    </article>`).join('');
  const councilCards = councils.map((c) => {
    const lead = byName.get(c.lead) || { name:c.lead };
    return `<article class="council-card" style="--council:${esc(c.color || '#FF7A2F')}">
      <div class="council-top">${agentAvatar({ ...lead, color:c.color }, 52)}<div><b>${esc(c.name)}</b><span>${esc(c.project ? `${c.project} · ` : '')}led by ${esc(c.lead)}</span></div></div>
      <p>${esc(c.goal)}</p>
      <div class="council-members">${c.members.map((m) => `<span class="member" title="${esc(byName.get(m)?.description || m)}">${agentAvatar(byName.get(m) || { name:m }, 28)}<small>${esc(m)}</small></span>`).join('')}</div>
      <div class="agent-actions"><button class="button-primary" data-council-call="${esc(c.id)}">Call the council</button></div>
    </article>`;
  }).join('');
  const projects = (hub.projects || []).filter((p) => p.exists);
  const build = `<form class="agent-build" id="agent-build">
      <label>Name<input name="name" required maxlength="40" placeholder="e.g. trade-checker"></label>
      <label>What it does (one line)<input name="role" required maxlength="300" placeholder="e.g. Checks every trade idea against the rules before it goes live."></label>
      <label>How it should work (its instructions)<textarea name="instructions" rows="6" placeholder="Write it in your own words. Plain words are fine."></textarea></label>
      <div class="build-row"><label>Where it lives<select name="project"><option value="">Sherlock (every AI here can use it)</option>${projects.map((p) => `<option value="${esc(p.path)}">${esc(p.name)} only</option>`).join('')}</select></label>
      <label>Model<select name="model"><option value="">Same as the AI that calls it</option><option value="haiku">Haiku (cheap)</option><option value="sonnet">Sonnet</option><option value="opus">Opus (hard work)</option></select></label></div>
      <label>Its repos (one link or folder per line, optional)<textarea name="repos" rows="3" placeholder="https://github.com/..."></textarea></label>
      <button class="button-primary" type="submit">Build the agent</button>
      <p class="small-note">Sherlock writes a real agent file (.claude/agents). Claude Code finds it at once; Sherlock can hand it work.</p>
    </form>`;
  const body = tab === 'councils' ? `<div class="council-grid">${councilCards || '<div class="empty-state">No councils found.</div>'}</div>`
    : tab === 'build' ? build
    : `<input id="agent-search" class="memory-search" placeholder="Search agents…" aria-label="Search agents"><div class="section-caption" id="agent-result-count">${agents.length} shown</div><div class="agent-grid">${cards || '<div class="empty-state">No agents found.</div>'}</div>`;
  $('#agents-content').innerHTML = `<div class="page-head"><div><div class="page-kicker">Sherlock${state.hub?.sharedName && state.hub.sharedName !== 'Shared' ? `, ${esc(state.hub.sharedName)}` : ''} and your projects</div><h1>Agents</h1><p>Every agent and council you have, in one place. Calling one opens Sherlock with the request started. Looking runs nothing.</p></div><div class="page-meta">${agents.length} agents<br>${councils.length} councils</div></div>
    <div class="hub-tabs" role="tablist">${tabs.map(([id, label]) => `<button role="tab" class="hub-tab ${tab === id ? 'active' : ''}" data-agents-tab="${id}" aria-selected="${tab === id}">${esc(label)}</button>`).join('')}<button class="panel-action" id="agents-refresh">Refresh</button></div>
    <section class="panel hub-body">${body}</section>`;
  wireAgents();
}
function wireAgents() {
  const root = $('#agents-content');
  $('#agents-refresh')?.addEventListener('click', refreshAgents);
  $('#agent-search')?.addEventListener('input', (event) => {
    const query = event.target.value.trim().toLowerCase();
    let visible = 0;
    $$('[data-agent-card]').forEach((card) => { const show = !query || card.textContent.toLowerCase().includes(query); card.classList.toggle('hidden', !show); if (show) visible += 1; });
    $('#agent-result-count').textContent = `${visible} shown`;
  });
  root.onclick = async (event) => {
    const t = event.target;
    const tab = t.closest('[data-agents-tab]');
    if (tab) { state.agentsTab = tab.dataset.agentsTab; renderAgents(); return; }
    const call = t.closest('[data-agent-call]');
    if (call) { callInSherlock(`Use the ${call.dataset.agentCall} agent to `); return; }
    const council = t.closest('[data-council-call]');
    if (council) {
      const c = (state.hub?.councils || []).find((x) => x.id === council.dataset.councilCall);
      if (c) callInSherlock(`Ask the ${c.name} (lead: ${c.lead}; members: ${c.members.join(', ')}) to `);
      return;
    }
    const reposBtn = t.closest('[data-agent-repos]');
    if (reposBtn) {
      state.agentOpen = state.agentOpen === reposBtn.dataset.agentRepos ? '' : reposBtn.dataset.agentRepos;
      renderAgents();
      if (state.agentOpen) requestAnimationFrame(() => [...$$('[data-agent-name]')].find((c) => c.dataset.agentName === state.agentOpen)?.scrollIntoView({ block:'nearest', behavior:'smooth' }));
      return;
    }
    const open = t.closest('[data-repo-open]');
    if (open) { event.preventDefault(); if (/^https?:/i.test(open.dataset.repoOpen)) window.open(open.dataset.repoOpen, '_blank', 'noopener'); return; }
    const rm = t.closest('[data-repo-remove]');
    if (rm) { await hubDo({ action:'remove-repo', id:rm.dataset.repoRemove }, 'Repo removed.'); return; }
    const arm = t.closest('[data-agent-repo-remove]');
    if (arm) { await hubDo({ action:'remove-agent-repo', agent:arm.dataset.agent, id:arm.dataset.agentRepoRemove }, 'Repo removed.'); }
  };
  root.onsubmit = async (event) => {
    event.preventDefault();
    const form = event.target;
    const data = Object.fromEntries(new FormData(form));
    const button = form.querySelector('button[type="submit"]');
    if (button) button.disabled = true;
    try {
      if (form.id === 'agent-build') {
        const made = await hubDo({ action:'create-agent', name:data.name, role:data.role, instructions:data.instructions, project:data.project, model:data.model });
        if (!made) return;
        for (const url of String(data.repos || '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean)) await hubDo({ action:'add-agent-repo', agent:made.name, url });
        toast(`Agent ${made.name} is built.`, 'ok');
        state.agentsTab = 'agents'; state.agentOpen = made.name;
        await refreshAgents();
        return;
      }
      const where = form.dataset.repoForm || '';
      if (where === 'common') await hubDo({ action:'add-repo', ...data }, 'Repo added for everyone.');
      else if (where.startsWith('agent:')) await hubDo({ action:'add-agent-repo', agent:where.slice(6), ...data }, 'Repo added for this agent.');
    } finally { if (button?.isConnected) button.disabled = false; }
  };
}

// ── Repos page (2026-11-18): the common Sherlock repos in their own section, not under Agents ──
function renderRepos() {
  const box = $('#repos-content');
  if (!box) return;
  const hub = state.hub || {};
  const common = hub.repos || [];
  const alive = hub.aliveRepos || [];
  const aliveGroups = [...new Set(alive.map((r) => r.group))];
  const usedBy = (g) => ((alive.find((r) => r.group === g) || {}).usedBy || []).join(', ');
  // (2026-11-22) Common repos sit in one drop-down per category, so the page does not grow; the add form is at the end.
  const cats = [...new Set(common.map(repoCategory))].sort((a, b) => (a === 'Other') - (b === 'Other') || a.localeCompare(b));
  const keep = box.querySelectorAll('details.repo-cat[open]');
  const openCats = new Set([...keep].map((d) => d.dataset.cat));
  box.innerHTML = `<div class="page-head"><div><div class="page-kicker">Shared by every AI</div><h1>Repos</h1><p>Common repos are for every AI, agent and model. Repos added for one agent (Agents page, its Repos button) belong to that agent. Sherlock may use every repo: common, each agent's and ${esc(hub.sharedName || 'Shared')}'s, and he can hand any of them to the AI doing a task. All of them are listed in your second brain (Repos.md).</p></div><div class="page-meta">${common.length} common<br>${alive.length} from ${esc(hub.sharedName || 'Shared')}</div></div>
    <section class="panel hub-body"><h2>Common repos for Sherlock · ${common.length}</h2>
      ${cats.map((c) => { const list = common.filter((r) => repoCategory(r) === c); return `<details class="alive-repos repo-cat" data-cat="${esc(c)}" ${openCats.has(c) ? 'open' : ''}><summary><span class="cat-name">${esc(c)}</span><span class="cat-count">${list.length}</span></summary><ul class="repo-list">${list.map((r) => repoRow(r, `data-repo-remove="${esc(r.id)}"`)).join('')}</ul></details>`; }).join('') || '<p class="small-note">No common repos yet. Paste the first one below.</p>'}
      <h3 class="repo-add-title">Add a repo</h3>
      ${repoForm('common', '', true)}
      <p class="small-note">Sherlock finds what it is for (from GitHub or the folder's README) and picks the drop-down by itself. Choose a category only if its guess is wrong.</p></section>
    ${alive.length ? `<section class="panel hub-body"><h2>From ${esc(hub.sharedName || 'Shared')}'s own list · ${alive.length}</h2>${aliveGroups.map((g) => `<details class="alive-repos"><summary><span class="cat-name">${esc(g.replace(/_/g, ' '))}</span><span class="cat-count">${alive.filter((r) => r.group === g).length}</span>${usedBy(g) ? ` <small>used by ${esc(usedBy(g))}</small>` : ''}</summary><ul class="repo-list">${alive.filter((r) => r.group === g).map((r) => repoRow(r, '')).join('')}</ul></details>`).join('')}</section>` : ''}`;
  box.onclick = async (event) => {
    const open = event.target.closest('[data-repo-open]');
    if (open) { event.preventDefault(); if (/^https?:/i.test(open.dataset.repoOpen)) window.open(open.dataset.repoOpen, '_blank', 'noopener'); return; }
    const rm = event.target.closest('[data-repo-remove]');
    if (rm) await hubDo({ action:'remove-repo', id:rm.dataset.repoRemove }, 'Repo removed.');
  };
  box.onsubmit = async (event) => {
    event.preventDefault();
    const form = event.target;
    const button = form.querySelector('button[type="submit"]');
    if (button) { button.disabled = true; button.textContent = 'Adding…'; }
    try { await hubDo({ action:'add-repo', ...Object.fromEntries(new FormData(form)) }, 'Repo added for everyone.'); }
    finally { if (button?.isConnected) { button.disabled = false; button.textContent = 'Add repo'; } }
  };
}

// ── Projects (2026-11-18): every project in one place; start an AI right inside it ──
const PROJECT_STATUS_WORDS = { idea:'Idea', building:'Being built', working:'Working', paused:'Paused' };
const PROJECT_AIS = [['claude', 'Claude Code'], ['codex', 'Codex'], ['hermes', 'Hermes'], ['shell', 'PowerShell']];
// Model per project (2026-11-18): pick the AI, then the model it should use there.
function loadProjectModels() { try { return JSON.parse(localStorage.getItem('sherlock-project-models') || '{}') || {}; } catch { return {}; } }
function saveProjectModels() { try { localStorage.setItem('sherlock-project-models', JSON.stringify(state.projectModels || {})); } catch {} }
function projectModelOptions(ai, dir) {
  if (ai === 'shell') return '<option value="">No model (PowerShell)</option>';
  const saved = (state.projectModels ||= loadProjectModels())[`${dir}|${ai}`] ?? linkedModel(ai);
  const ids = harnessOptions(ai).filter((id) => id !== 'smart' && !isToolNode(id));
  return `<option value="">Its usual model</option>${ids.map((id) => `<option value="${esc(id)}" ${saved === id ? 'selected' : ''}>${esc(modelName(id))} · ${esc(whereLabel(id))}</option>`).join('')}`;
}
function renderProjects() {
  const box = $('#projects-content');
  if (!box) return;
  const list = state.hub?.projects;
  const running = (p) => p.current && !!state.terminalId;
  const cards = (list || []).map((p) => `<article class="project-card ${running(p) ? 'running' : ''} ${p.exists ? '' : 'missing'}" data-project="${esc(p.path)}">
      <div class="project-top"><b>${esc(p.name)}</b>${running(p) ? `<span class="chip st-working">Running · ${esc(itemName(state.runningProfile || 'shell'))}</span>` : p.current ? '<span class="chip st-idle">Current folder</span>' : ''}</div>
      <code class="project-path">${esc(p.path)}</code>
      ${p.note ? `<p>${esc(p.note)}</p>` : ''}
      <div class="project-facts"><label class="project-status">Status <select data-project-status aria-label="Status of ${esc(p.name)}">${Object.entries(PROJECT_STATUS_WORDS).map(([k, w]) => `<option value="${k}" ${p.status === k ? 'selected' : ''}>${w}</option>`).join('')}</select></label>
        <span>${p.exists ? (p.lastChange ? `changed ${esc(relative(p.lastChange))}` : 'no changes read') : 'folder not found'}</span>${p.kind ? `<span>${esc(p.kind)}</span>` : ''}${p.git ? '<span>git</span>' : ''}</div>
      ${p.exists ? `<div class="project-actions"><button class="button-primary" data-project-enter aria-label="Enter ${esc(p.name)}: then pick an AI and a model on Workspace">Enter</button><button class="button-soft" data-project-open>Open folder</button><button class="panel-action" data-project-hide>Hide</button></div>` : '<div class="project-actions"><button class="panel-action" data-project-hide>Hide</button></div>'}
    </article>`).join('');
  box.innerHTML = `<div class="page-head"><div><div class="page-kicker">Running, being built, or working</div><h1>Projects</h1><p>Press Enter on a project. Workspace opens: click an AI, then a model. It starts right inside that project's folder.</p></div><div class="page-meta">${list ? list.length : '…'} projects${state.hub?.projectCwd ? `<br><button class="panel-action" id="project-reset">Back to the Sherlock folder</button>` : ''}</div></div>
    <section class="panel"><form class="repo-form" id="project-add"><input name="name" required maxlength="60" placeholder="New project name" aria-label="Project name"><input name="path" placeholder="Folder (optional; empty = Sherlock makes a new one)" aria-label="Project folder, optional"><input name="note" placeholder="What it is (optional)" aria-label="What the project is"><select name="status" aria-label="Status">${Object.entries(PROJECT_STATUS_WORDS).map(([k, w]) => `<option value="${k}" ${k === 'building' ? 'selected' : ''}>${w}</option>`).join('')}</select><button class="button-primary" type="submit">Add project</button></form>
      <p class="small-note">Leave the folder empty and Sherlock makes a new folder named after the project, on the drive with the most free room that is not Windows or Backup.</p></section>
    <div class="project-grid">${list ? cards || '<div class="empty-state">No projects yet. Add one above.</div>' : '<div class="empty-state">Reading your projects…</div>'}</div>`;
  box.onchange = async (event) => {
    const card = event.target.closest('[data-project]');
    if (event.target.matches('[data-project-status]') && card) await hubDo({ action:'project-status', path:card.dataset.project, status:event.target.value }, 'Status saved.');
  };
  box.onclick = async (event) => {
    if (event.target.closest('#project-reset')) { await leaveProject(); return; }
    const card = event.target.closest('[data-project]');
    if (!card) return;
    const dir = card.dataset.project;
    if (event.target.closest('[data-project-open]')) { await hubDo({ action:'open-project', path:dir }); return; }
    if (event.target.closest('[data-project-hide]')) { await hubDo({ action:'remove-project', path:dir }, 'Hidden from the list. The folder is not touched.'); return; }
    if (event.target.closest('[data-project-enter]')) await enterProject(dir, card.querySelector('.project-top b')?.textContent || '');
  };
  box.onsubmit = async (event) => {
    event.preventDefault();
    const form = event.target;
    const data = Object.fromEntries(new FormData(form));
    const button = form.querySelector('button[type="submit"]');
    if (button) { button.disabled = true; button.textContent = 'Adding…'; }
    try {
      const made = await hubDo({ action:'add-project', ...data });
      if (!made) return;
      form.reset?.();
      toast(made.created ? `New project folder made: ${made.path} (${made.why}).` : 'Project added.', 'ok');
    } finally { if (button?.isConnected) { button.disabled = false; button.textContent = 'Add project'; } }
  };
}
// (2026-11-22) Enter a project: new AIs work in its folder. Workspace opens with a banner; the AI and
// model picked there start right inside the folder. No AI or model menus on the Projects page any more.
async function enterProject(dir, name = '') {
  const used = await hubDo({ action:'use-project', path:dir });
  if (!used) return;
  state.enteredProject = { path: used.cwd || dir, name: name || String(dir).split(/[\\/]/).filter(Boolean).pop() };
  renderProjectBanner();
  setPage('overview');
  goHomeSection('map');
  toast(`In ${state.enteredProject.name}. Click an AI on the left, then a model.`);
}
async function leaveProject() {
  state.enteredProject = null;
  renderProjectBanner();
  await hubDo({ action:'use-project', path:'' }, 'New AIs start in the Sherlock folder again.');
}
function renderProjectBanner() {
  const el = $('#project-banner');
  if (!el) return;
  const p = state.enteredProject;
  el.hidden = !p;
  if (!p) { el.innerHTML = ''; return; }
  el.innerHTML = `<span class="pb-kicker">Project</span><b>${esc(p.name)}</b><span class="pb-hint">Click an AI on the left, then a model. It works in <code>${esc(p.path)}</code></span><button type="button" class="panel-action" id="project-leave">Leave</button>`;
  $('#project-leave').onclick = () => { void leaveProject(); };
}
async function startInProject(dir, ai, modelId = '') {
  const used = await hubDo({ action:'use-project', path:dir });
  if (!used) return;
  const picked = modelId && harnessOptions(ai).includes(modelId) ? resolveLaunch(nodeById(modelId)?.launch?.[ai] || '') : '';
  let model = ai === 'shell' ? '' : (picked || launchModel(ai));
  if (model === 'smart') model = ''; // Free Brains runs in the Sherlock terminal; in a project folder the AI uses its own model
  if (ai === 'hermes') model = model || state.hermesModelSelection || state.hermesDefaultModel;
  toast(`Starting ${ai === 'shell' ? 'PowerShell' : itemName(ai)} in ${used.cwd}…`);
  // Same AI already running elsewhere: restart it in the new folder (startTerminal would only focus it).
  if (state.terminalId && state.runningProfile === ai) { setPage('terminal'); state.terminalProfile = ai; renderTerminal(); await startPty(ai, model); }
  else await startTerminal(ai, model);
  refreshAgents();
}

// This PC: system readings (moved here from Home and Notes) plus the Wi-Fi scan.
function renderSystem() {
  const box = $('#pc-system');
  if (!box) return;
  const s = state.snapshot || { time:new Date().toISOString(), memory:{ usedBytes:0, totalBytes:0, freeBytes:0, percent:0 }, gpu:{}, cpuPercent:null, cpuCount:0, platform:'System readings unavailable', health:{ latest:{} } };
  const m = s.memory || { usedBytes:0, totalBytes:0, freeBytes:0, percent:0 };
  const g = s.gpu || {};
  box.innerHTML = `${state.snapshot ? quietNumbers(s) : ''}<div class="grid">
    <section class="panel span-6"><div class="panel-head"><div><small>Memory</small><h2>${fmtBytes(m.usedBytes)} of ${fmtBytes(m.totalBytes)}</h2></div><span class="status-chip"><i class="dot ${m.percent > 82 ? 'warn' : 'ok'}" aria-hidden="true"></i>${esc(fmtReading(m.percent, '% used'))}</span></div><div class="bar-meter ${m.percent > 82 ? 'amber' : ''}"><i style="width:${Math.min(100, Number(m.percent) || 0)}%"></i></div><div class="data-row"><div class="health-reading"><b>${fmtBytes(m.freeBytes)}</b><span>Free</span></div><div class="health-reading"><b>${fmtBytes(m.totalBytes - m.freeBytes)}</b><span>In use</span></div></div></section>
    <section class="panel span-6"><div class="panel-head"><div><small>Processor</small><h2>${fmtReading(s.cpuPercent, '%')}</h2></div><span class="status-chip"><i class="dot ${s.cpuPercent > 82 ? 'warn' : 'ok'}" aria-hidden="true"></i>${s.cpuPercent > 82 ? 'Busy' : 'Normal'}</span></div><div class="bar-meter ${s.cpuPercent > 82 ? 'amber' : ''}"><i style="width:${Math.min(100, Number(s.cpuPercent) || 0)}%"></i></div><div class="section-caption">${esc(s.platform)} · ${s.cpuCount || '—'} processors</div></section>
    <section class="panel span-12"><div class="panel-head"><div><small>Graphics</small><h2>${esc(g.available ? g.name : 'No graphics readings')}</h2></div><span class="status-chip"><i class="dot ${g.available ? 'ok' : 'muted'}" aria-hidden="true"></i>${g.available ? 'Reading' : 'Unavailable'}</span></div>${g.available ? `<div class="data-row"><div class="health-reading"><b>${esc(fmtReading(g.temperature, '°C'))}</b><span>Temperature</span></div><div class="health-reading"><b>${esc(fmtReading(g.load, '%'))}</b><span>In use</span></div><div class="health-reading"><b>${fmtBytes(g.memoryUsedMiB * 1024 * 1024)}</b><span>Video memory used</span></div><div class="health-reading"><b>${fmtBytes(g.memoryTotalMiB * 1024 * 1024)}</b><span>Video memory total</span></div></div>` : '<div class="empty-state">The graphics card sent no readings. Sherlock does not guess missing values.</div>'}</section>
    <section class="panel span-12"><div class="panel-head"><div><small>Memory</small><h2>Memory use, recent samples</h2></div></div>${lineChart('memory', 'Memory use, recent samples')}</section>
    <section class="panel span-12"><div class="panel-head"><div><small>Installed tools</small><h2>AI tools on this PC</h2></div></div>${renderToolRows(s.providers || [])}</section>
    <section class="panel span-12"><div class="panel-head"><div><small>MiMo and other local models</small><h2>Models on this PC</h2></div><span class="status-chip"><i class="dot ${state.installedModels.length ? 'ok' : 'crit'}" aria-hidden="true"></i>Ollama ${state.installedModels.length ? 'on' : 'off'}</span></div><div class="model-list">${state.installedModels.map((name) => `<span class="model-pill installed"><i aria-hidden="true"></i>${esc(name)}</span>`).join('') || '<span class="small-note">No local models found. Start Ollama, then check again.</span>'}</div></section>
  </div>`;
}

function renderMemory() {
  const notes = state.memoryNotes.filter((n) => n.text);
  $('#memory-content').innerHTML = `<div class="page-head"><div><div class="page-kicker">Private, on this PC</div><h1>Notes</h1><p>Sherlock and your agents can read these. Each note is also saved into your second brain, in Memory/Sherlock notes.md.</p></div></div><div class="grid"><section class="panel span-12"><div class="panel-head"><div><small>Shared notes</small><h2>Your notes</h2></div><button class="panel-action" id="memory-export">Export notes</button></div><form id="memory-form" class="memory-capture"><input id="memory-input" maxlength="2000" placeholder="Write a note…" aria-label="New note" required><button class="button-primary" type="submit">Save note</button></form><input id="memory-search" class="memory-search" placeholder="Search your notes…" aria-label="Search notes"><div id="memory-notes" class="memory-notes">${notes.length ? notes.slice().reverse().map((n) => `<article class="memory-note"><span>${esc(new Date(n.created).toLocaleString())}</span><p>${esc(n.text)}</p><button class="panel-action button-danger" data-memory-delete="${esc(n.id)}">Delete</button></article>`).join('') : '<div class="empty-state">No notes yet. Write your first one above.</div>'}</div></section><section class="panel span-12 pc-link"><div><h2>Looking for memory and processor readings?</h2><p>They moved to This PC.</p></div><button class="button-soft" data-nav="network">Open This PC</button></section></div>`;
  $('#memory-form')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const input = $('#memory-input');
    const text = input.value.trim();
    if (!text) return;
    state.memoryNotes.push({ id:crypto.randomUUID(), text, created:new Date().toISOString() });
    input.disabled = true;
    await persistMemoryNotes();
    renderMemory();
    toast('Note saved.', 'ok');
  });
  $('#memory-search')?.addEventListener('input', (event) => { const q = event.target.value.trim().toLowerCase(); $$('.memory-note').forEach((note) => note.classList.toggle('hidden', !!q && !note.textContent.toLowerCase().includes(q))); });
  $('#memory-notes')?.addEventListener('click', async (event) => { const id = event.target.closest('[data-memory-delete]')?.dataset.memoryDelete; if (!id) return; state.memoryNotes = state.memoryNotes.filter((n) => n.id !== id); await persistMemoryNotes(); renderMemory(); toast('Note deleted.'); });
  $('#memory-export')?.addEventListener('click', () => { const text = '# Sherlock second brain\n\n' + state.memoryNotes.map((n) => `- ${n.text} (${n.created})`).join('\n'); const url = URL.createObjectURL(new Blob([text], { type:'text/markdown' })); const a = document.createElement('a'); a.href = url; a.download = 'sherlock-second-brain.md'; a.click(); setTimeout(() => URL.revokeObjectURL(url), 0); });
}

// ---------- Sherlock HQ (2026-11-18) ----------
// Sherlock is the master, not one more AI in a terminal. This page shows what he is doing and learning:
// a command box, the tasks running now, the savings, which helpers are ready, recent tasks and lessons.
const HQ_HARNESS = { hermes:'Hermes', claude:'Claude Code', codex:'Codex', deepseek:'DeepSeek', antigravity:'Antigravity' };
let hqTimer = 0;
function hqLiveMarkup() {
  const tasks = [...state.liveTasks.values()];
  if (!tasks.length) return '<div class="empty-state">Nothing is running. Give Sherlock a task above.</div>';
  return tasks.map((t) => `<div class="hq-live-row"><i class="dot ok" aria-hidden="true"></i><div><b>${esc(t.label || 'Working')}</b><span>${esc((t.models || []).map((m) => m.name).join(' + ') || t.modelName || '')}${t.judge ? ' · cloud AI checking' : ''}</span></div>${t.id ? `<button class="button-danger" data-hq-stop="${esc(t.id)}">Stop</button>` : ''}</div>`).join('');
}
async function renderSherlockHQ() {
  const box = $('#sherlock-content'); if (!box) return;
  if (!box.dataset.drawn) box.innerHTML = '<div class="empty-state">Loading Sherlock…</div>';
  let t = {};
  try { t = (await window.sherlock.sherlockWho()) || {}; } catch (error) { console.warn('Sherlock HQ data unavailable', error); }
  if (state.page !== 'overview') return;
  const typed = $('#hq-input')?.value || ''; const typing = document.activeElement?.id === 'hq-input';
  const learned = t.learned || {}; const tot = learned.totals || {};
  const ready = t.ready || []; const routes = t.routes || {};
  const byHarness = {};
  for (const id of ready) { const r = routes[id]; if (r) (byHarness[r.harness] ||= []).push(r.label.replace(/^.* on /, '')); }
  const argon = (t.agyModels || []).find((m) => /argon/i.test(m));
  const helper = (h) => { const on = byHarness[h]; return `<div class="hq-helper ${on ? 'on' : ''}"><b>${HQ_HARNESS[h]}</b>${h === 'hermes' ? '<span class="hq-badge">goes first</span>' : ''}<span>${on ? esc(on.join(' · ')) : 'not ready'}</span></div>`; };
  const recent = (t.recent || []).slice(0, 12);
  const rows = (learned.rows || []).sort((a, b) => b.runs - a.runs || b.quality - a.quality).slice(0, 10);
  const lessons = t.lessons || {};
  const when = (ts) => { const d = new Date(ts); return d.toDateString() === new Date().toDateString() ? d.toLocaleTimeString([], { hour:'2-digit', minute:'2-digit' }) : d.toLocaleDateString([], { day:'numeric', month:'short' }); };
  box.dataset.drawn = '1';
  box.innerHTML = `<div class="page-head"><div><div class="page-kicker">The master</div><h1>Sherlock HQ</h1></div></div>
  <div class="grid">
    <section class="panel span-12 hq-answer-panel" aria-label="Sherlock answers"><div class="panel-head"><div><small>Readable answers</small><h2>Sherlock answers</h2></div><div class="hq-answer-actions"><button class="icon-button" id="hq-copy-answer" type="button" aria-label="Copy Sherlock's latest answer" title="Copy latest answer" disabled><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"/></svg></button><button class="icon-button" id="hq-speak-answer" type="button" aria-label="Read Sherlock's latest answer aloud with Kokoro" title="Read latest answer aloud" disabled><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 10v4h4l5 4V6l-5 4H4Z"/><path d="M17 9a5 5 0 0 1 0 6M19.5 6.5a9 9 0 0 1 0 11"/></svg></button></div></div><div class="hq-answer-list" id="hq-answer-list" aria-live="polite"></div></section>
    <section class="panel span-12 hq-command"><form id="hq-form"><label class="sr-only" for="hq-input">Task or question for Sherlock</label><textarea id="hq-input" rows="2" placeholder="Give Sherlock a task or ask a question. A list runs as separate jobs side by side."></textarea><div class="hq-actions"><button class="button-primary" type="submit">Give to Sherlock</button><button class="button-soft" type="button" id="hq-chat">Open chat</button><button class="button-soft hq-kspy" type="button" id="hq-kspy" title="Kaggle Spy: an uncensored AI on Kaggle's free GPUs. Chat or talk to it."><span class="ks-led" aria-hidden="true"></span>Kaggle Spy</button></div></form></section>
    <div class="metric-card span-3"><small>Tasks done</small><b>${tot.tasks || 0}</b><span>checked by Sherlock</span></div>
    <div class="metric-card span-3"><small>Tokens used</small><b>${fmtTokens(tot.tokens || 0)}</b><span>all helpers together</span></div>
    <div class="metric-card span-3"><small>Saved</small><b>${learned.savedPercent || 0}%</b><span>compared with always using the top model</span></div>
    <div class="metric-card span-3"><small>Lessons</small><b>${lessons.active || 0}</b><span>in use · ${lessons.retired || 0} retired</span></div>
    <section class="panel span-6"><div class="panel-head"><div><small>Right now</small><h2>Running tasks</h2></div></div><div id="hq-live">${hqLiveMarkup()}</div></section>
    <section class="panel span-6"><div class="panel-head"><div><small>Who Sherlock can use</small><h2>Helpers</h2></div></div><div class="hq-helpers">${['hermes','antigravity','codex','claude','deepseek'].map(helper).join('')}</div><p class="hq-note">Antigravity uses your Gemini Pro plan. ${argon ? `Argon is ready (${esc(argon)}) for the hardest work.` : 'Argon is not in your Antigravity model list yet; Sherlock will use it by itself when it appears.'}</p></section>
    <section class="panel span-6"><div class="panel-head"><div><small>Last 7 days</small><h2>Recent tasks</h2></div></div>${recent.length ? `<div class="hq-list">${recent.map((r) => `<div class="hq-row"><i class="dot ${r.ok && (r.grade == null || r.grade >= 3) ? 'ok' : 'bad'}" aria-hidden="true"></i><div><b>${esc(r.title || 'Task')}</b><span>${esc(HQ_HARNESS[r.harness] || r.harness || '')} · ${esc(r.model || '')}${r.grade ? ` · ${r.grade}/5` : ''}${r.tokens ? ` · ${fmtTokens(r.tokens)} tokens` : ''}</span></div><time>${when(r.ts)}</time></div>`).join('')}</div>` : '<div class="empty-state">No tasks in the last 7 days.</div>'}</section>
    <section class="panel span-6"><div class="panel-head"><div><small>What Sherlock learned</small><h2>Best helper per kind of work</h2></div><button class="panel-action" id="hq-reflect">Daily review now</button></div>${rows.length ? `<div class="hq-list">${rows.map((r) => `<div class="hq-row"><div><b>${esc(r.bucket.replace('|', ' · '))}</b><span>${esc(r.label)}</span></div><time>${Math.round(r.quality * 100)}% · ${r.runs || 0}×</time></div>`).join('')}</div>` : '<div class="empty-state">Sherlock has not learned anything yet. It starts after the first tasks.</div>'}
      ${lessons.best?.length ? `<div class="section-caption">Best lessons:</div><ul class="hq-lessons">${lessons.best.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>` : ''}</section>
  </div>`;
  if (typed) $('#hq-input').value = typed;
  if (typing) $('#hq-input').focus();
  // Typed in Sherlock HQ = "Sherlock, do this": he may hand it to an AI even when he is not on Free Brains (2026-11-18).
  $('#hq-form').onsubmit = (e) => { e.preventDefault(); const v = $('#hq-input').value.trim(); if (!v) return; if (state.busy) { toast('Sherlock is still answering. Your text is kept; send it in a moment.', 'info'); return; } state.hqAnswerError = ''; renderHQAnswers(); $('#hq-input').value = ''; void sendChat(v, { hq: true }); setTimeout(() => { if (state.page === 'overview') renderSherlockHQ(); }, 1500); };
  renderHQAnswers();
  $('#hq-copy-answer').onclick = async () => { const answer = latestSherlockAnswer(); if (!answer) return; try { await navigator.clipboard.writeText(answer); toast('Answer copied.', 'ok'); } catch { toast('Could not copy the answer.', 'error'); } };
  $('#hq-speak-answer').onclick = () => { const answer = latestSherlockAnswer(); if (answer) void speakText(answer, true); };
  $('#hq-input').onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('#hq-form').requestSubmit(); } };
  $('#hq-chat').onclick = () => setSherlockOpen(true);
  $('#hq-kspy').onclick = () => setPage('kaggle'); updateKspyLed();
  $('#hq-reflect').onclick = async (e) => { e.target.disabled = true; e.target.textContent = 'Reviewing…'; try { const r = await window.sherlock.sherlockReflect({ force: true }); toast(r?.skipped ? `Nothing to review (${r.skipped}).` : 'Daily review done. New lessons saved.', 'ok'); } catch (err) { toast(err.message, 'error'); } renderSherlockHQ(); };
  box.querySelectorAll('[data-hq-stop]').forEach((b) => { b.onclick = () => window.sherlock.sherlockTaskStop(b.dataset.hqStop); });
  clearInterval(hqTimer);
  // While the page is open, the running list updates every 2 seconds (cheap: no call to the main process).
  hqTimer = setInterval(() => {
    if (state.page !== 'overview') { clearInterval(hqTimer); return; }
    if (state.homeSection !== 'hq' || document.hidden) return; // off screen: skip the work
    const live = $('#hq-live'); if (!live) return;
    const html = hqLiveMarkup(); if (live.innerHTML !== html) { live.innerHTML = html; live.querySelectorAll('[data-hq-stop]').forEach((b) => { b.onclick = () => window.sherlock.sherlockTaskStop(b.dataset.hqStop); }); }
  }, 2000);
}

function renderHealthRows(h) {
  const rows = [['Processor in use', h.cpu_load, '%'], ['Processor temperature', h.cpu_temp, '°C'], ['Graphics in use', h.gpu_load, '%'], ['Graphics temperature', h.gpu_temp, '°C'], ['C: drive free', h.c_free_pct, '% free']];
  return rows.map(([label, value, suffix]) => `<div class="device-row"><div class="device-main"><b>${label}</b><small>Saved reading, shown as reported</small></div><span class="device-val">${esc(fmtReading(value, suffix))}</span></div>`).join('');
}


// One entry per harness. `left` is a percent only when a real limit was read
// from local logs; otherwise null, and the glass says so instead of guessing.
function usageGlassData() {
  const p = state.usage?.providers || {};
  const rl = p.codex?.rateLimit;
  let codexLeft = null;
  let codexNote = 'Codex did not save a limit here. Check it online.';
  if (rl && Number.isFinite(rl.usedPercent)) {
    const mins = Number(rl.windowMinutes) || 0;
    const windowName = !mins ? 'current' : mins % 1440 === 0 ? `${mins / 1440}-day` : mins % 60 === 0 ? `${mins / 60}-hour` : `${mins}-minute`;
    const resetMs = Number(rl.resetsAt) * 1000;
    if (resetMs > 0 && resetMs < Date.now()) {
      codexLeft = 100;
      codexNote = `The ${windowName} limit has reset since your last Codex session`;
    } else {
      codexLeft = Math.max(0, Math.min(100, 100 - rl.usedPercent));
      codexNote = `${Math.round(rl.usedPercent)}% of the ${windowName} limit used${resetMs > 0 ? ` · resets ${new Date(resetMs).toLocaleTimeString([], { hour:'2-digit', minute:'2-digit' })}` : ''}`;
    }
  }
  const hermesModel = state.hermesModelSelection || state.hermesDefaultModel || LOCAL_MODEL;
  const local = (model) => ({ used:null, left:100, leftLabel:'No limit', note:`Runs on this PC, on ${/mimo/i.test(model) ? 'MiMo' : model}` });
  return {
    local: local(modelLabel()),
    hermes: local(hermesModel),
    deepseek: local(LOCAL_MODEL),
    claude: { used:p.claude?.total, left:null, leftLabel:'Limit unknown', note:'Claude Code does not save its limit here. Check it online.', link:'claude' },
    codex: { used:p.codex?.total, left:codexLeft, leftLabel:codexLeft == null ? 'Limit unknown' : `${Math.round(codexLeft)}% left`, note:codexNote, link:'codex' },
    antigravity: { used:null, left:null, leftLabel:'Limit unknown', note:'Antigravity keeps no usage log on this PC' },
  };
}

const CUP = 'M5 4H79L72.5 141Q72 148 65 148H19Q12 148 11.5 141Z';
const WAVE = 'M-84 0Q-73.5 -2.4 -63 0T-42 0T-21 0T0 0T21 0T42 0T63 0T84 0T105 0T126 0T147 0T168 0V200H-84Z';
// A round gauge (reel 1): 120 ticks, an orange arc for what is LEFT, the number in the middle.
function tumbler(item, data) {
  const known = Number.isFinite(data.left);
  const left = known ? Math.max(0, Math.min(100, data.left)) : 0;
  const R = 52, C = 2 * Math.PI * R;
  let ticks = '';
  for (let i = 0; i < 60; i += 1) {
    const a = (i / 60) * Math.PI * 2 - Math.PI / 2, long = i % 5 === 0, r1 = 62, r2 = r1 + (long ? 5 : 2.5);
    ticks += `M${(76 + Math.cos(a) * r1).toFixed(1)} ${(76 + Math.sin(a) * r1).toFixed(1)}L${(76 + Math.cos(a) * r2).toFixed(1)} ${(76 + Math.sin(a) * r2).toFixed(1)}`;
  }
  return `<svg class="tumbler gauge" viewBox="0 0 152 152" style="--brand:${item.color}" role="img" aria-label="${esc(item.label)}: ${esc(data.leftLabel)}">
    <path class="gauge-ticks" d="${ticks}"/>
    <circle class="gauge-track" cx="76" cy="76" r="${R}"/>
    ${known ? `<circle class="gauge-arc" cx="76" cy="76" r="${R}" stroke-dasharray="${(C * left / 100).toFixed(1)} ${C.toFixed(1)}" transform="rotate(-90 76 76)"/>` : ''}
    <circle class="gauge-inner" cx="76" cy="76" r="40"/>
    <text class="gauge-num" x="76" y="${known ? 80 : 84}" text-anchor="middle">${known ? `${Math.round(left)}<tspan class="gauge-pct">%</tspan>` : '?'}</text>
    <text class="gauge-cap" x="76" y="98" text-anchor="middle">${known ? 'left' : 'unknown'}</text>
  </svg>`;
}

function usageGlasses() {
  const data = usageGlassData();
  return `<section class="usage-glasses" aria-label="Tokens used and tokens left">${harnesses.map((item) => {
    const d = data[item.id];
    const used = Number.isFinite(Number(d.used)) && d.used != null ? `${fmtWords(d.used)} tokens` : 'not counted';
    return `<article class="usage-glass">
      ${tumbler(item, d)}
      <div class="usage-glass-name">${harnessImg(item, 20)}${esc(item.label)}</div>
      <div class="usage-glass-left ${Number.isFinite(d.left)?'':'unknown'}">${esc(d.leftLabel)}</div>
      <div class="usage-glass-used">Used, 30 days: <b>${esc(used)}</b></div>
      <div class="usage-glass-note">${esc(d.note)}</div>
      ${d.link ? `<button class="panel-action" data-usage-link="${d.link}">Check limit online ↗</button>` : ''}
    </article>`;
  }).join('')}</section>`;
}

// One number format on this page: "18.4 million".
function fmtWords(n) {
  const v = Number(n) || 0;
  const one = (x) => x.toFixed(1).replace(/\.0$/, '');
  if (v >= 1e9) return `${one(v / 1e9)} billion`;
  if (v >= 1e6) return `${one(v / 1e6)} million`;
  if (v >= 1e3) return `${one(v / 1e3)} thousand`;
  return String(v);
}
function renderUsage() {
  const providers = state.usage?.providers || {};
  const claude = providers.claude || {};
  const codex = providers.codex || {};
  const providerCard = (title,logo,usage,link,caption) => `<section class="panel span-6"><div class="panel-head"><div><small><img class="small-logo" src="./assets/logos/${logo}" alt=""> From the logs on this PC</small><h2>${title}</h2></div><button class="panel-action" data-usage-link="${link}">Check limit online ↗</button></div><div class="usage-total">${fmtWords(usage.total)} <span>tokens</span></div><div class="data-row"><div class="health-reading"><b>${fmtWords(usage.input)}</b><span>Input, with cache writes</span></div><div class="health-reading"><b>${fmtWords(usage.output)}</b><span>Output</span></div><div class="health-reading"><b>${fmtWords(usage.cache)}</b><span>Read from cache</span></div><div class="health-reading"><b>${fmtWords(usage.calls)}</b><span>Messages</span></div></div><div class="section-caption">${esc(usage.currentModel || caption)}</div><div class="quota-unavailable">The plan limit is not in these logs. Check it online.</div></section>`;
  $('#usage-content').innerHTML = `<div class="page-head"><div><div class="page-kicker">Last 30 days</div><h1>Usage, last 30 days</h1><p>Counted from the logs on this PC. Limits only where the app saves them.</p></div><div class="page-meta">${state.usage?`Updated ${new Date(state.usage.generated).toLocaleTimeString([], { hour:'2-digit', minute:'2-digit' })}`:'Waiting for the logs'}</div></div>${usageGlasses()}<div class="grid">${sherlockTodayPanel()}${providerCard('Claude Code','real/claudecode-color.svg',claude,'claude','Model not in the logs')}${providerCard('Codex','real/codex-color.svg',codex,'codex','Model not in the logs')}<section class="panel span-12"><div class="panel-head"><div><small>On this PC</small><h2>Local models</h2></div><button class="panel-action" data-usage-link="openai">OpenAI API usage ↗</button></div><div class="model-list">${state.models.map((model)=>`<span class="model-pill installed"><i aria-hidden="true"></i>${esc(model.name)}</span>`).join('')||'<span class="small-note">No local models found.</span>'}</div><p class="panel-note">${esc(state.usage?.limitsNote || 'Plan limits live in each provider’s own account page.')}</p></section></div>`;
}

// ── Kaggle Spy page (Claude Code, 2026-11-30) ─────────────────────────────────────────────────────────────
// An uncensored (abliterated) model on Kaggle's 2x T4 GPUs (main: kaggle/spy.cjs). Connect starts a private
// notebook (5-10 min), then chat by typing or by voice. Voice stays on this PC: Whisper hears, Kokoro speaks;
// only the typed or heard words go to Kaggle. The chat lives only in this window (never saved) and Clear wipes it.
state.kspyChat = [];
let kspyBusy = false, kspySeq = 0, kspyVoice = false, kspyRec = null;
async function refreshKaggle(withQuota = false) {
  if (!window.sherlock?.kaggleSpyStatus) return;
  try { state.kspy = await window.sherlock.kaggleSpyStatus(); } catch (e) { console.warn('Kaggle Spy status failed', e); }
  if (withQuota) { try { state.kaggleQuota = await window.sherlock.kaggleQuota(); } catch { state.kaggleQuota = null; } }
  if (state.page === 'kaggle') renderKaggleLive();
  updateKspyLed();
}
function updateKspyLed() {
  const k = state.kspy || {};
  document.querySelectorAll('.ks-led').forEach((el) => { el.dataset.state = !k.on ? 'off' : k.ready ? 'ready' : 'starting'; });
}
function renderKaggle() {
  const box = $('#kaggle-content');
  if (!box) return;
  if (!$('#ks-form')) {
    box.innerHTML = `<div class="page-head"><div><div class="page-kicker">Uncensored · Kaggle GPU</div><h1>Kaggle Spy</h1><p>A big uncensored AI on Kaggle’s free GPUs. Press Connect, wait until it says Ready, then type or talk. It turns itself off after 7 quiet minutes.</p></div><div class="page-meta" id="ks-meta"></div></div>
      <div class="grid ks-grid">
        <section class="panel span-4 ks-side" aria-labelledby="ks-status-title"><div class="panel-head"><div><small>Connection</small><h2 id="ks-status-title">Kaggle Spy</h2></div></div>
          <div class="ks-status" id="ks-status" aria-live="polite"></div>
          <fieldset class="ks-models" id="ks-models"><legend>Model</legend>
            <label><input type="radio" name="ks-mode" value="best" checked> <span><b>Best</b><small>Qwen 3.8 27B Heretic · smartest</small></span></label>
            <label><input type="radio" name="ks-mode" value="fast"> <span><b>Fast</b><small>Qwen 3.6 35B-A3B Heretic · quicker</small></span></label>
          </fieldset>
          <div class="ks-buttons"><button class="button-primary" type="button" id="ks-connect">Connect</button><button class="button-soft" type="button" id="ks-stop" hidden>Stop</button></div>
          <p class="small-note">Your words go to Kaggle (Google). Health words and passwords are blocked: use Spy mode in the Sherlock card for those, it stays on this laptop. Nothing is saved.</p>
        </section>
        <section class="panel span-8 ks-chat-panel" aria-label="Kaggle Spy chat"><div class="panel-head"><div><small>Not saved anywhere</small><h2>Chat</h2></div><div class="ks-head-actions"><button class="panel-action" type="button" id="ks-voice" aria-pressed="false" title="Voice mode: talk, and Kaggle Spy answers out loud, then listens again">Voice mode: off</button><button class="panel-action" type="button" id="ks-clear">Clear</button></div></div>
          <div class="ks-log" id="ks-log" aria-live="polite"></div>
          <form id="ks-form" class="ks-form"><label class="sr-only" for="ks-input">Message for Kaggle Spy</label>
            <textarea id="ks-input" rows="2" placeholder="Ask Kaggle Spy anything…"></textarea>
            <div class="ks-form-actions"><button class="icon-button ks-mic" type="button" id="ks-mic" aria-label="Talk: press, speak, it stops when you stop talking" title="Talk (it stops when you stop talking)"><svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21"/></svg></button><button class="button-primary" type="submit" id="ks-send">Send</button></div>
          </form>
        </section>
      </div>`;
    $('#ks-connect').onclick = () => void kspyConnect();
    $('#ks-stop').onclick = () => void kspyStop();
    $('#ks-clear').onclick = () => { kspySeq++; stopSpeaking(); state.kspyChat = []; renderKspyLog(); };
    $('#ks-voice').onclick = () => { kspyVoice = !kspyVoice; renderKaggleLive(); if (kspyVoice && state.kspy?.ready && !kspyBusy) void kspyListen(); else if (!kspyVoice) { kspyRec?.stop(); stopSpeaking(); } };
    $('#ks-mic').onclick = () => { if (kspyRec) kspyRec.stop(); else void kspyListen(); };
    $('#ks-form').onsubmit = (e) => { e.preventDefault(); const v = $('#ks-input').value.trim(); if (v) { $('#ks-input').value = ''; void kspySend(v); } };
    $('#ks-input').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('#ks-form').requestSubmit(); } });
    renderKspyLog();
  }
  renderKaggleLive();
}
function renderKaggleLive() {
  const k = state.kspy || { on:false, text:'Off' };
  const q = state.kaggleQuota;
  const meta = $('#ks-meta');
  if (meta) meta.innerHTML = q ? `<span>GPU hours left this week: <b>${q.remaining}</b> of ${q.total}</span>` : '';
  const st = $('#ks-status');
  if (st) {
    const stage = !k.on ? 'off' : k.ready ? 'ready' : k.stage === 'error' ? 'error' : 'starting';
    const pct = typeof k.pct === 'number' && !k.ready ? Math.max(2, Math.min(100, k.pct)) : null;
    st.innerHTML = `<div class="ks-line" data-state="${stage}"><span class="ks-led" data-state="${stage === 'error' ? 'off' : stage}" aria-hidden="true"></span><b>${esc(!k.on ? (k.error ? 'Off · last session: ' + k.error : 'Off') : k.text || 'Starting')}</b></div>
      ${pct !== null ? `<div class="kg-bar" role="progressbar" aria-valuenow="${Math.round(pct)}" aria-valuemin="0" aria-valuemax="100"><i style="width:${pct}%"></i></div>` : ''}
      ${k.on ? `<small>${esc(k.model)} · on for ${k.minutes} min · stops after ${k.idleLimit} quiet min${k.mtp ? ' · fast-draft on' : ''}</small>` : '<small>Starting takes about 5 to 10 minutes.</small>'}`;
  }
  const connect = $('#ks-connect'), stop = $('#ks-stop');
  if (connect) { connect.hidden = !!k.on; connect.disabled = false; }
  if (stop) stop.hidden = !k.on;
  const models = $('#ks-models'); if (models) models.disabled = !!k.on;
  if (k.on && k.mode) { const r = $(`input[name="ks-mode"][value="${k.mode}"]`); if (r) r.checked = true; }
  const send = $('#ks-send'); if (send) send.disabled = kspyBusy;
  const voice = $('#ks-voice'); if (voice) { voice.textContent = `Voice mode: ${kspyVoice ? 'on' : 'off'}`; voice.setAttribute('aria-pressed', String(kspyVoice)); }
  updateKspyLed();
}
function renderKspyLog() {
  const log = $('#ks-log');
  if (!log) return;
  log.innerHTML = state.kspyChat.length ? state.kspyChat.map((m) => `<div class="ks-msg ${m.role}${m.error ? ' error' : ''}"><span class="ks-who">${m.role === 'user' ? 'You' : 'Kaggle Spy'}</span><div class="ks-text">${esc(m.content || (m.role === 'assistant' ? '…' : ''))}</div></div>`).join('')
    : '<p class="empty-state">No messages yet. Connect, then ask anything. Press the microphone to talk.</p>';
  log.scrollTop = log.scrollHeight;
}
async function kspyConnect() {
  const mode = $('input[name="ks-mode"]:checked')?.value === 'fast' ? 'fast' : 'best';
  const b = $('#ks-connect'); if (b) b.disabled = true;
  try { state.kspy = await window.sherlock.kaggleSpyStart(mode); toast('Asked Kaggle for two GPUs. It says Ready in about 5 to 10 minutes.', 'info'); }
  catch (e) { toast(`Could not start Kaggle Spy: ${e.message}`, 'error'); }
  renderKaggleLive();
}
async function kspyStop() {
  kspyVoice = false; kspyRec?.stop(); stopSpeaking();
  try { state.kspy = await window.sherlock.kaggleSpyStop(); toast('Kaggle Spy stopped. No more GPU time is used.', 'ok'); }
  catch (e) { toast(e.message, 'error'); }
  renderKaggleLive();
}
async function kspySend(text) {
  if (kspyBusy) { toast('Kaggle Spy is still answering.', 'info'); return; }
  if (!state.kspy?.ready) { toast(state.kspy?.on ? 'Kaggle Spy is still starting. Wait for Ready.' : 'Press Connect first.', 'info'); return; }
  kspyBusy = true; const seq = ++kspySeq;
  state.kspyChat.push({ role:'user', content:text });
  const reply = { role:'assistant', content:'' };
  state.kspyChat.push(reply); renderKspyLog(); renderKaggleLive();
  const id = `ks${Date.now()}`;
  const off = window.sherlock.onKaggleSpyDelta?.((d) => { if (d.id !== id || seq !== kspySeq) return; reply.content += d.d; const last = $('#ks-log .ks-msg:last-child .ks-text'); if (last) { last.textContent = reply.content; $('#ks-log').scrollTop = $('#ks-log').scrollHeight; } });
  try {
    const history = state.kspyChat.filter((m) => m !== reply && !m.error);
    const r = await window.sherlock.kaggleSpyChat(id, history);
    if (seq !== kspySeq) return;
    if (!r.ok) { reply.content = r.error; reply.error = true; if (r.blocked) state.kspyChat.splice(state.kspyChat.length - 2, 1); }
    else reply.content = r.text || reply.content || '(no answer)';
  } catch (e) { reply.content = e.message; reply.error = true; }
  finally { off?.(); kspyBusy = false; renderKspyLog(); renderKaggleLive(); }
  if (seq !== kspySeq) return;
  if (kspyVoice && !reply.error) { await speakText(reply.content, true); if (kspyVoice && seq === kspySeq && state.page === 'kaggle') void kspyListen(); }
  else if (kspyVoice && reply.error) { await speakText(reply.content, true); }
}
// Talk: record until about 1.3 s of quiet after speech (or 25 s), then local Whisper writes it down and it is sent.
async function kspyListen() {
  if (kspyRec || kspyBusy) return;
  if (!state.kspy?.ready) { toast(state.kspy?.on ? 'Kaggle Spy is still starting.' : 'Press Connect first.', 'info'); return; }
  let status; try { status = await window.sherlock.speechStatus(); } catch { status = { available:false }; }
  if (!status?.available) { toast(status?.reason || 'Voice input is not ready. Type instead.', 'error'); kspyVoice = false; renderKaggleLive(); return; }
  stopSpeaking();
  const mic = $('#ks-mic');
  let stream;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio:true }); }
  catch (e) { toast(`The microphone did not open. ${e.message}`, 'error'); kspyVoice = false; renderKaggleLive(); return; }
  const chunks = []; const rec = new MediaRecorder(stream); kspyRec = rec;
  const ctx = new AudioContext(); const an = ctx.createAnalyser(); an.fftSize = 1024; ctx.createMediaStreamSource(stream).connect(an);
  const buf = new Uint8Array(an.fftSize); let heard = false, quietSince = 0; const t0 = Date.now();
  const tick = setInterval(() => {
    an.getByteTimeDomainData(buf); let peak = 0; for (const v of buf) peak = Math.max(peak, Math.abs(v - 128));
    const now = Date.now();
    if (peak > 14) { heard = true; quietSince = 0; } else if (heard && !quietSince) quietSince = now;
    if ((heard && quietSince && now - quietSince > 1300) || now - t0 > 25000 || (!heard && now - t0 > 8000)) { if (rec.state === 'recording') rec.stop(); }
  }, 80);
  rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
  rec.onstop = async () => {
    clearInterval(tick); stream.getTracks().forEach((t) => t.stop()); ctx.close().catch(() => {});
    kspyRec = null; mic?.classList.remove('recording'); renderKaggleLive();
    if (!heard) { if (kspyVoice) { kspyVoice = false; renderKaggleLive(); toast('I heard nothing, so voice mode is off. Press it to talk again.', 'info'); } return; }
    try {
      const r = await window.sherlock.transcribe(await new Blob(chunks, { type: rec.mimeType || 'audio/webm' }).arrayBuffer(), 'voice.webm');
      const words = String(r?.text || '').trim();
      if (!words) { toast('I did not catch that. Please try again.'); if (kspyVoice) void kspyListen(); return; }
      await kspySend(words);
    } catch (e) { toast(e.message, 'error'); }
  };
  rec.start(); mic?.classList.add('recording');
}

// This PC = system readings + the Wi-Fi scan. The page frame is built once so a
// scan or a 12-second reading refresh only redraws its own part.
function renderNetwork() {
  if (!$('#pc-system')) {
    $('#network-content').innerHTML = `<div class="page-head"><div><div class="page-kicker">Private, on this PC</div><h1>This PC</h1><p>Readings from this computer. Your Wi-Fi and LAN devices are on the Network page. These are computer readings, not body or health measurements.</p></div><div class="page-meta" id="pc-updated"></div></div><div id="pc-phone"></div><div id="pc-keys"></div><div id="pc-system"></div>`;
    renderSystem();
    renderKeys();
    renderPhone();
  }
  $('#pc-updated').textContent = state.snapshot ? `Updated ${new Date(state.snapshot.time).toLocaleTimeString([], { hour:'2-digit', minute:'2-digit' })}` : '';
}

// Phone (2026-11-18): Sherlock in the phone's browser. Home Wi-Fi = full control, Tailscale = watch only.
async function renderPhone() {
  const box = $('#pc-phone');
  if (!box || !window.sherlock?.mobileInfo) return;
  let info; try { info = await window.sherlock.mobileInfo(); } catch { return; }
  const link = (u) => `<code class="project-path" style="user-select:all">${esc(u)}</code>`;
  box.innerHTML = `<section class="panel"><div class="panel-head"><div><small>Sherlock on your phone</small><h2>${info.running ? `Ready · ${info.phones} phone${info.phones === 1 ? '' : 's'} watching` : 'Not running'}</h2></div><div class="project-actions"><button class="button-primary" id="phone-open" title="Installs the Sherlock app on the phone and connects it">Open on my phone (USB)</button><button class="panel-action" id="phone-key">New pairing key</button></div></div>
    <p>The phone can talk to Sherlock by voice, control this laptop and type in the terminal, at home on the same Wi-Fi or away through Tailscale (switch Tailscale on in the phone). The link holds a private key: do not share it.</p>
    <div class="section-caption">Home Wi-Fi: full control</div>${info.home.map(link).join('') || '<div class="empty-state">No home Wi-Fi address found.</div>'}
    <div class="section-caption">Away, through Tailscale: full control</div>${info.away.map(link).join('') || '<div class="empty-state">Tailscale is not connected on this PC.</div>'}</section>`;
  $('#phone-open').onclick = async () => { const r = await window.sherlock.mobileOpenOnPhone(); toast(r.ok ? (r.app ? 'Sherlock app installed and connected on your phone.' : 'Opened on your phone.') : r.error); };
  $('#phone-key').onclick = async () => { await window.sherlock.mobileNewKey(); toast('New key made. Old phone links stop working.'); renderPhone(); };
}
// Commands from the phone (home Wi-Fi or Tailscale, always with the pairing key).
window.sherlock?.onMobileCommand?.(async (cmd) => {
  try {
    if (cmd?.type === 'chat' && cmd.text) {
      // Busy with another answer: wait (up to 90 s) instead of dropping the phone's message.
      if (state.busy) { appendChat('system', 'One moment, I am finishing the last answer. Yours is next.'); const until = Date.now() + 90000; while (state.busy && Date.now() < until) await new Promise((r) => setTimeout(r, 300)); }
      if (state.busy) { appendChat('sherlock', 'Sorry, I am still busy. Please ask again in a minute.'); return; }
      await sendChat(cmd.text, { source:'phone', voice: cmd.voice === true });
    }
    else if (cmd?.type === 'refit') { fitTerminalNow(); if (state.terminalId && state.terminal) await window.sherlock.terminalResize(state.terminalId, state.terminal.cols, state.terminal.rows); }
    else if (cmd?.type === 'start' && ['claude', 'codex', 'hermes', 'shell'].includes(cmd.profile)) { let m = cmd.profile === 'shell' ? '' : launchModel(cmd.profile); if (m === 'smart') m = ''; if (cmd.profile === 'hermes') m = m || state.hermesModelSelection || state.hermesDefaultModel; await startTerminal(cmd.profile, m); }
    else if (cmd?.type === 'stop-terminal' && state.terminalId) await window.sherlock.terminalStop(state.terminalId);
  } catch (e) { toast(`Phone: ${e.message || e}`); }
});

// Network page (replaces Files, 2026-11-17): every device on every Wi-Fi and LAN adapter.
// Real readings only. MAC addresses never leave this PC, so there is no online maker lookup.
const netState = { scan:null, busy:false, filter:'all', open:'' };
const sinceText = (iso) => { const d = (Date.now() - new Date(iso)) / 86400000; return d < 1 ? 'today' : d < 2 ? 'yesterday' : `${Math.floor(d)} days ago`; };
const KIND_ICON = { 'This PC':'▣', Router:'⌂', 'iPhone / iPad':'▯', 'Apple device':'◆', 'TV / Cast device':'▭', Printer:'⎙', Camera:'◉', 'Android device':'▯', 'Windows PC':'▣', 'Windows device':'▣', 'Phone or tablet':'▯', 'Network device':'⌂' };
function renderDevices() {
  const box = $('#devices-content');
  if (!box) return;
  const s = netState.scan;
  const all = s?.devices || [];
  const list = all.filter((d) => netState.filter === 'all' || d.adapterType === netState.filter);
  const chip = (kind, word) => `<span class="status-chip"><i class="dot ${kind}" aria-hidden="true"></i>${esc(word)}</span>`;
  const adapters = (s?.adapters || []).map((a) => {
    const w = a.wifi;
    const rows = [['Address', `${a.address}/${a.prefix}`], ['Router', a.gateway || '—'], ['This PC MAC', a.mac || '—'],
      ...(w ? [['Network name', w.ssid || 'Hidden'], ['Signal', [w.signal, w.rssi && `${w.rssi} dBm`].filter(Boolean).join(' · ') || '—'], ['Band · channel', [w.band, w.channel && `ch ${w.channel}`].filter(Boolean).join(' · ') || '—'], ['Wi-Fi type', w.radio || '—'], ['Speed down / up', w.rx ? `${w.rx} / ${w.tx} Mbps` : '—'], ['Security', [w.auth, w.cipher].filter(Boolean).join(' · ') || '—']] : [])];
    const count = all.filter((d) => d.adapter === a.name).length;
    return `<section class="panel span-6"><div class="panel-head"><div><small>${esc(a.type)} adapter · ${esc(a.name)}</small><h2>${esc(w?.ssid || a.name)}</h2></div>${chip('ok', `${count} device${count === 1 ? '' : 's'}`)}</div><div class="data-row net-facts">${rows.map(([k, v]) => `<div class="health-reading"><b class="mono">${esc(v)}</b><span>${esc(k)}</span></div>`).join('')}</div></section>`;
  }).join('');
  const kinds = all.reduce((m, d) => m.set(d.kind, (m.get(d.kind) || 0) + 1), new Map());
  const newOnes = all.filter((d) => d.isNew).length;
  const summary = s ? `<section class="panel span-12"><div class="data-row">${[[all.length, 'Devices now'], [all.filter((d) => d.adapterType === 'Wi-Fi').length, 'On Wi-Fi'], [all.filter((d) => d.adapterType === 'LAN').length, 'On LAN'], [newOnes, 'New since last scan'], [all.filter((d) => d.privateMac).length, 'Private (random) MAC'], [s.knownCount, 'Ever seen here']].map(([v, k]) => `<div class="health-reading"><b>${v}</b><span>${k}</span></div>`).join('')}</div><div class="model-list net-kinds">${[...kinds].map(([k, n]) => `<span class="model-pill"><i aria-hidden="true"></i>${esc(k)} · ${n}</span>`).join('')}</div></section>` : '';
  const filters = ['all', 'Wi-Fi', 'LAN'].map((f) => `<button class="button-soft ${netState.filter === f ? 'on' : ''}" data-net-filter="${f}" aria-pressed="${netState.filter === f}">${f === 'all' ? 'All' : f}</button>`).join('');
  const row = (d) => {
    const open = netState.open === d.ip;
    const badges = [d.self && 'This PC', d.gateway && 'Router', d.isNew && 'New', d.privateMac && 'Private MAC'].filter(Boolean).map((b) => `<span class="net-badge ${b === 'New' ? 'new' : ''}">${b}</span>`).join('');
    const detail = open ? `<tr class="net-detail"><td colspan="7"><div class="data-row">${[['Name on the network', d.hostname || 'Not shared'], ['Guess', d.kind], ['System (from TTL)', d.os || 'No reply to ping'], ['TTL', d.ttl ?? '—'], ['Reply time', d.ms != null ? `${d.ms} ms` : 'No reply'], ['MAC type', d.mac ? (d.privateMac ? 'Private (random) — phones and new laptops do this' : 'Factory address') : 'Not known'], ['Adapter', `${d.adapterType} · ${d.adapter}`], ['First seen here', `${new Date(d.firstSeen).toLocaleString()} (${sinceText(d.firstSeen)})`]].map(([k, v]) => `<div class="health-reading"><b>${esc(String(v))}</b><span>${esc(k)}</span></div>`).join('')}</div><div class="section-caption">Open services</div><div class="model-list">${d.ports.length ? d.ports.map((p) => `<span class="model-pill installed"><i aria-hidden="true"></i>${esc(p.name)} · ${p.port}</span>`).join('') : `<span class="small-note">${d.self ? 'Not checked on this PC.' : 'None of the common ports are open.'}</span>`}</div></td></tr>` : '';
    return `<tr class="net-row ${open ? 'open' : ''}" data-net-device="${esc(d.ip)}" tabindex="0" aria-expanded="${open}"><td><span class="net-kind" aria-hidden="true">${KIND_ICON[d.kind] || '?'}</span><strong>${esc(d.hostname || d.kind)}</strong>${badges}${d.hostname ? `<small>${esc(d.kind)}</small>` : ""}</td><td class="mono">${esc(d.ip)}</td><td class="mono">${esc(d.mac || '—')}</td><td>${esc(d.adapterType)}</td><td class="mono">${d.ms != null ? `${d.ms} ms` : '—'}</td><td>${d.ports.length || '—'}</td><td>${chip(d.answersPing ? 'ok' : 'muted', d.answersPing ? 'Online' : 'Quiet')}</td></tr>${detail}`;
  };
  box.innerHTML = `<div class="page-head"><div><div class="page-kicker">Private, on this PC</div><h1>Network</h1><p>Every device on your Wi-Fi and LAN right now. Scans only when you click. Nothing is sent outside this PC.</p></div><div class="page-meta">${s ? `Scanned ${new Date(s.scannedAt).toLocaleTimeString([], { hour:'2-digit', minute:'2-digit' })} · DNS ${esc((s.dns || []).join(', ') || '—')}` : ''}</div></div>
    <div class="grid">
      <section class="panel span-12"><div class="panel-head"><div><small>${s ? `${all.length} devices on ${s.adapters.length} adapter${s.adapters.length === 1 ? '' : 's'}` : 'No scan yet'}</small><h2>Devices on your network</h2></div><div class="network-toolbar">${filters}<button class="button-primary" id="net-scan" ${netState.busy ? 'disabled' : ''}>${netState.busy ? '<span class="spinner" aria-hidden="true"></span> Scanning…' : s ? 'Scan again' : 'Scan now'}</button></div></div>
        <p class="panel-note">A scan takes about 20 seconds. Sleeping phones may not show. Click a device for all its details.</p>
        ${netState.busy && !s ? '<div class="empty-state"><span class="spinner" aria-hidden="true"></span> Checking every address on Wi-Fi and LAN…</div>' : list.length ? `<div class="table-wrap"><table class="net-table"><thead><tr><th>Device</th><th>IP address</th><th>MAC address</th><th>Via</th><th>Reply</th><th>Services</th><th>State</th></tr></thead><tbody>${list.map(row).join('')}</tbody></table></div>` : s ? '<div class="empty-state">No devices on this adapter.</div>' : '<div class="empty-state">Click “Scan now” to see every device on your Wi-Fi and LAN.</div>'}
      </section>
      ${summary}${adapters}
    </div>`;
}
async function scanDevices() {
  if (netState.busy) return;
  netState.busy = true; renderDevices();
  try { netState.scan = await window.sherlock.scanAllNetworks(); }
  catch (error) { toast(error.message || 'Network scan failed.', 'error'); }
  finally { netState.busy = false; if (shown('devices')) renderDevices(); }
}
document.addEventListener('click', (event) => {
  if (!event.target.closest?.('#devices-content')) return;
  if (event.target.closest('#net-scan')) { scanDevices(); return; }
  const f = event.target.closest('[data-net-filter]');
  if (f) { netState.filter = f.dataset.netFilter; renderDevices(); return; }
  const r = event.target.closest('[data-net-device]');
  if (r) { netState.open = netState.open === r.dataset.netDevice ? '' : r.dataset.netDevice; renderDevices(); }
});
document.addEventListener('keydown', (event) => {
  const r = (event.key === 'Enter' || event.key === ' ') && event.target.closest?.('#devices-content [data-net-device]');
  if (r) { event.preventDefault(); netState.open = netState.open === r.dataset.netDevice ? '' : r.dataset.netDevice; renderDevices(); $(`[data-net-device="${CSS.escape(r.dataset.netDevice)}"]`)?.focus(); }
});

function renderLibrary() {
  const resources = state.resources;
  $('#library-content').innerHTML = `<div class="page-head"><div><div class="page-kicker">Your Sherlock folder</div><h1>Files</h1><p>Guides, reports and tools in your Sherlock folder.</p></div><button class="button-soft" data-open-path="root">Open Sherlock folder</button></div><div class="grid"><section class="panel span-12"><div class="panel-head"><div><small>Guides, exercises, offline reading</small><h2>Library</h2></div><button class="panel-action" data-open-path="guidebook">Open guidebook</button></div>${resources.length?resources.map((item)=>`<div class="resource-card"><div><b>${esc(item.name)}</b><small>${esc(item.group)} · ${fmtBytes(item.size)} · ${esc(new Date(item.modified).toLocaleDateString())}</small></div><button class="button-soft" data-resource="${esc(item.path)}">Open</button></div>`).join(''):'<div class="empty-state">No library files found.</div>'}<div class="section-caption">More Sherlock folders</div><div class="model-list"><button class="model-pill" data-open-path="reports"><i aria-hidden="true"></i>Reports</button></div></section></div>`;
}


function showPageContent() {
  if (state.page==='overview') renderOverview();
  if (state.page==='overview') renderTerminal();
  if (onScreen('agents')) renderAgents();
  if (onScreen('memory')) renderMemory();
  if (shown('usage')) renderUsage();
  if (shown('network')) renderNetwork();
  if (state.page==='library') renderLibrary();
}

// Sherlock status word: Listening / Speaking / Thinking win over Ready / Off.
function setSherlockWord() {
  const card = $('#sherlock-card');
  const word = $('#sherlock-status');
  if (!card || !word) return;
  const on = state.sherlockOn !== false;
  const text = card.classList.contains('orb-listening') ? 'Listening' : card.classList.contains('orb-speaking') ? 'Speaking' : card.classList.contains('orb-thinking') ? 'Thinking' : on ? 'Ready' : 'Off';
  if (word.textContent !== text) word.textContent = text;
  word.parentElement.dataset.state = text.toLowerCase();
  $('#sherlock-led')?.classList.toggle('off', !on);
  const rail = $('#rail-sherlock');
  if (rail) rail.dataset.state = text.toLowerCase();
  const brainCore = $('#brain-core');
  if (brainCore) brainCore.dataset.state = text.toLowerCase();
  // Keep Sherlock ready independently of the optional local model service.
  card.classList.toggle('orb-error', !on && !card.classList.contains('orb-listening') && !card.classList.contains('orb-speaking') && !card.classList.contains('orb-thinking'));
  syncBreathRate();
}
function renderNetworkStamp() {
  const stamp = $('#pc-updated');
  if (stamp && state.snapshot) stamp.textContent = `Updated ${new Date(state.snapshot.time).toLocaleTimeString([], { hour:'2-digit', minute:'2-digit' })}`;
}
// The model a restart would use, for the confirm text.
function liveModelFor(profile, model) {
  if (profile === 'claude') return model === CLAUDE_LOCAL_MODEL ? `local:${LOCAL_MODEL}` : model === HERETIC_CLAUDE_MODEL ? `local:${HERETIC_MODEL}` : 'claude';
  if (profile === 'hermes' && model) return `local:${model}`;
  return linkedModel(profile);
}

async function refreshSnapshot() {
  if (refreshSnapshot.running || document.hidden) return;
  refreshSnapshot.running = true;
  refreshSnapshot.at = Date.now();
  try {
    state.snapshot = await window.sherlock.snapshot();
    state.providers = state.snapshot.providers || state.providers;
    state.chart.push({ cpu: state.snapshot.cpuPercent || 0, memory: state.snapshot.memory.percent || 0 });
    state.chart = state.chart.slice(-60);
    setProviderIndicators();
    renderHarnessDeck();
    state.sherlockOn = state.snapshot.sherlock !== false;
    setSherlockWord();
    // (Claude Code, 2026-12-04) Rebuild the Workspace only when something it shows changed, not every 12 s.
    const seen = JSON.stringify([state.snapshot.providers, state.snapshot.ollama, state.snapshot.sherlock, state.snapshot.health]);
    if (state.page==='overview' && seen !== refreshSnapshot.seen) renderOverview();
    refreshSnapshot.seen = seen;
    if (shown('network')) { renderSystem(); renderNetworkStamp(); }
  } catch (error) { console.warn('System snapshot unavailable', error); }
  finally { refreshSnapshot.running = false; }
}

async function refreshModels() {
  try {
    const installed = await window.sherlock.ollamaModels();
    state.installedRaw = installed;
    state.installedModels = installed.map((model)=>model.name);
    // Keep the model you connected last; otherwise Sherlock's one default local model.
    const saved = localStorage.getItem('sherlock-model') || '';
    void saved;
    // Local models remain available to other app tools; Sherlock uses cloud providers during this phase.
    const picked = launchModel('local');
    const have = (name) => state.installedModels.some((m) => m.replace(/:latest$/, '') === name);
    state.selectedModel = picked && have(picked) ? picked : have(LOCAL_MODEL) ? LOCAL_MODEL : '';
    state.models = installed.filter((model)=>model.name.replace(/:latest$/, '')===state.selectedModel);
    localStorage.setItem('sherlock-model', state.selectedModel);
    $('#chat-model-tag').textContent = state.selectedModel ? `On ${modelName(linkedModel('local') || 'gemma')}` : 'MiMo is off';
    routeTo(state.route, false);
    renderHarnessDeck();
    if (state.page==='overview') renderOverview();
  } catch (error) {
    state.models = [];
    state.installedModels = [];
    state.installedRaw = [];
    state.selectedModel = '';
    $('#chat-model-tag').textContent = 'MiMo is off';
    console.warn('Local model discovery failed', error);
    renderHarnessDeck();
  }
}


// ---------- Second brain: notes you can read, link, search and capture ----------
// A small, safe Markdown view: everything is escaped first, then a few patterns are turned into tags.
function brainInline(text) {
  return esc(text)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*])\*([^*\s][^*]*)\*/g, '$1<em>$2</em>')
    .replace(/\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|([^\]]+))?\]\]/g, (_, target, alias) => `<button type="button" class="note-link" data-brain-link="${target.trim()}">${(alias || target).trim()}</button>`)
    .replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '$1');
}
function renderMarkdown(md = '') {
  const lines = String(md).replace(/^---\n[\s\S]*?\n---\n?/, '').split(/\r?\n/);
  let html = '', list = '', code = null;
  const closeList = () => { if (list) { html += `</${list}>`; list = ''; } };
  for (const line of lines) {
    if (code !== null) {
      if (/^```/.test(line)) { html += `<pre><code>${esc(code)}</code></pre>`; code = null; } else code += `${line}\n`;
      continue;
    }
    if (/^```/.test(line)) { closeList(); code = ''; continue; }
    const h = line.match(/^(#{1,4})\s+(.*)/);
    const ul = line.match(/^\s*[-*+]\s+(?:\[( |x)\]\s+)?(.*)/i);
    const ol = line.match(/^\s*\d+[.)]\s+(.*)/);
    if (h) { closeList(); html += `<h${Math.min(6, h[1].length + 2)}>${brainInline(h[2])}</h${Math.min(6, h[1].length + 2)}>`; }
    else if (ul) { if (list !== 'ul') { closeList(); html += '<ul>'; list = 'ul'; } html += `<li>${ul[1] ? (ul[1].toLowerCase() === 'x' ? '☑ ' : '☐ ') : ''}${brainInline(ul[2])}</li>`; }
    else if (ol) { if (list !== 'ol') { closeList(); html += '<ol>'; list = 'ol'; } html += `<li>${brainInline(ol[1])}</li>`; }
    else if (/^>\s?/.test(line)) { closeList(); html += `<blockquote>${brainInline(line.replace(/^>\s?/, ''))}</blockquote>`; }
    else if (!line.trim()) closeList();
    else { closeList(); html += `<p>${brainInline(line)}</p>`; }
  }
  if (code !== null) html += `<pre><code>${esc(code)}</code></pre>`;
  closeList();
  return html || '<p class="note-empty">This note is empty.</p>';
}

function brainFindId(name) {
  const key = String(name || '').trim().toLowerCase().replace(/\.md$/, '');
  const nodes = state.brain?.nodes || [];
  return (nodes.find((n) => n.id.toLowerCase().replace(/\.md$/, '') === key)
    || nodes.find((n) => (n.name || '').toLowerCase() === key)
    || nodes.find((n) => n.id.toLowerCase().replace(/\.md$/, '').endsWith(`/${key}`)))?.id || '';
}

// Highlight a set of notes and the links touching them; everything else dims.
function brainHighlight(ids, focus = '') {
  const svg = $('#brain-graph');
  if (!svg) return;
  const on = ids && ids.size;
  svg.classList.toggle('has-focus', !!on);
  $$('.brain-note', svg).forEach((g, k) => {
    const n = brainSim.nodes[k];
    g.classList.toggle('match', !!on && ids.has(n?.id));
    g.classList.toggle('selected', !!focus && n?.id === focus);
  });
  $$('.brain-edge', svg).forEach((line, k) => {
    const [i, j] = brainSim.edges[k] || [];
    const a = brainSim.nodes[i]?.id, b = brainSim.nodes[j]?.id;
    line.classList.toggle('lit', !!on && (ids.has(a) || ids.has(b)) && (!focus || a === focus || b === focus));
  });
}

// Click a note in the brain: no side panel (2026-11-16 v4). The note and the notes linked to it light up
// and show their names, like its own sub nodes. Click it again to let go.
function selectBrainNote(id) {
  if (!id) return;
  if (state.brainSelected === id) { state.brainSelected = ''; brainHighlight(null); brainApplyState(); return; }
  closeNotePanel();
  state.brainSelected = id;
  const near = new Set([id]);
  (state.brain?.edges || []).forEach((e) => { if (e.from === id) near.add(e.to); if (e.to === id) near.add(e.from); });
  brainHighlight(near, id);
  brainApplyState();
}

async function openNotePanel(id) {
  const panel = $('#note-panel');
  if (!panel || !id) return;
  state.brainSelected = id;
  const neighbours = new Set([id]);
  (state.brain?.edges || []).forEach((e) => { if (e.from === id) neighbours.add(e.to); if (e.to === id) neighbours.add(e.from); });
  brainHighlight(neighbours, id);
  const meta = (state.brain?.nodes || []).find((n) => n.id === id) || { id, name:id.replace(/^.*\//, '').replace(/\.md$/, '') };
  panel.hidden = false;
  panel.innerHTML = `<div class="note-head"><div><small>${esc(meta.folder || 'Vault')}</small><h3 id="note-title">${esc(meta.name || id)}</h3></div><button class="icon-button" data-note-close aria-label="Close note">×</button></div><div class="note-body"><div class="empty-state"><span class="spinner" aria-hidden="true"></span> Opening the note…</div></div>`;
  panel.setAttribute('aria-labelledby', 'note-title');
  let note;
  try { note = await window.sherlock.brainNote(id); }
  catch (error) { note = null; panel.querySelector('.note-body').innerHTML = `<p class="note-error">Error: this note could not be read. ${esc(error.message || '')}</p>`; }
  if (!note || state.brainSelected !== id) return;
  state.brainNoteData = note;
  const backlinks = (note.backlinks || []).map((b) => (typeof b === 'string' ? b : b.id || b.name)).filter(Boolean);
  const when = note.modified ? new Date(note.modified).toLocaleString([], { day:'numeric', month:'short', hour:'2-digit', minute:'2-digit' }) : '';
  panel.innerHTML = `<div class="note-head"><div><small>${esc(meta.folder || 'Vault')}${when ? ` · changed ${esc(when)}` : ''}</small><h3 id="note-title">${esc(note.name || meta.name)}</h3></div><button class="icon-button" data-note-close aria-label="Close note">×</button></div>
    <div class="note-body">${renderMarkdown(note.text)}
      <div class="note-backlinks"><b>Linked from</b>${backlinks.length ? backlinks.map((b) => `<button type="button" class="note-link" data-brain-link="${esc(b)}">${esc(String(b).replace(/^.*\//, '').replace(/\.md$/, ''))}</button>`).join('') : '<span>No other note links here yet.</span>'}</div></div>
    <div class="note-actions"><button class="button-primary" data-note-obsidian>Open in Obsidian</button><button class="button-soft" data-note-ask>Ask Sherlock about this</button><button class="button-soft" data-note-close>Close</button></div>`;
  panel.querySelector('.note-actions .button-primary')?.focus();
}

function closeNotePanel() {
  const panel = $('#note-panel');
  if (!panel || panel.hidden) return;
  panel.hidden = true;
  state.brainSelected = '';
  brainHighlight(null);
  const q = $('#brain-search')?.value.trim();
  if (q) brainSearch(q);
}

function brainSearch(query) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) { brainHighlight(state.brainSelected ? new Set([state.brainSelected]) : null, state.brainSelected); return []; }
  const found = (state.brain?.nodes || []).filter((n) => n.name.toLowerCase().includes(q) || n.id.toLowerCase().includes(q));
  // Open the folders that hold the notes found, so they can be seen.
  const closed = [...new Set(found.map((n) => n.dir ?? n.folder ?? ''))].filter((g) => !brainOpen.has(g));
  if (closed.length && closed.length <= 3) { closed.forEach((g) => brainOpen.add(g)); renderBrain(); }
  const hits = found.map((n) => n.id);
  brainHighlight(new Set(hits));
  // A found note shows its label even if it was hidden to avoid a clash.
  $$('#brain-graph .brain-note').forEach((g, k) => { if (hits.includes(brainSimNodeId(k))) g.querySelector('text')?.classList.remove('hide'); });
  return hits;
}
const brainSimNodeId = (k) => brainSim.nodes[k]?.id;

// "Ask Sherlock about this": the note goes into the Sherlock box with a short lead-in; KP adds his
// question and presses Enter. Nothing is sent (and no tokens are spent) until he does.
function askSherlockAboutNote() {
  const note = state.brainNoteData;
  if (!note) return;
  const body = String(note.text || '').replace(/^---\n[\s\S]*?\n---\n?/, '').replace(/\s+/g, ' ').trim().slice(0, 1500);
  const input = $('#chat-input');
  input.value = `About my note "${note.name}": ${body} — My question: `;
  input.focus();
  input.setSelectionRange(input.value.length, input.value.length);
  toast('The note is in the Sherlock box. Type your question, then press Enter.');
}

async function captureThought(event) {
  event.preventDefault();
  const input = $('#brain-capture-input');
  const text = input.value.trim();
  if (!text) return;
  const button = $('#brain-capture button');
  const kind = $('#brain-capture-kind')?.value || 'thought';
  button.disabled = true;
  try {
    brainExpect = { who:'Sherlock', until:Date.now() + 6000 };
    const saved = kind === 'thought' ? await window.sherlock.brainCapture(text) : await window.sherlock.inboxAdd(kind, text);
    input.value = '';
    report('Sherlock', kind === 'reel' ? 'saved a reel to the vault' : kind === 'idea' ? 'saved a raw idea to the vault' : 'saved a thought to the vault', 'write', liveModel());
    toast(kind === 'reel' ? 'Saved in Reels. Sherlock will research it.' : kind === 'idea' ? 'Saved in Raw ideas. Sherlock will shape it.' : 'Saved to your second brain.', 'ok');
    if (kind !== 'thought') brainOpen.add(kind === 'idea' ? 'Raw ideas' : /instagram\.com/i.test(text) ? 'Sherlock_Bot/Instagram' : /youtu\.?be/i.test(text) ? 'Sherlock_Bot/YouTube' : 'Sherlock_Bot/Other videos');
    brainSim.sig = '';
    await refreshBrain();
    if (saved?.id && brainFindId(saved.id)) openNotePanel(brainFindId(saved.id));
  } catch (error) { toast(`The thought was not saved. ${error.message || ''}`.trim(), 'error'); }
  finally { button.disabled = false; }
}

function wireBrain() {
  // The reports dropdown closes on a click anywhere else, or with Escape.
  document.addEventListener('click', (event) => { const r = $('#reports'); if (r?.open && !event.target.closest('#reports')) r.open = false; });
  document.addEventListener('keydown', (event) => { const r = $('#reports'); if (event.key === 'Escape' && r?.open) { r.open = false; r.querySelector('summary')?.focus(); } });
  // Double-click a master, an inner group or a note: open it in Obsidian, where it really is.
  // A group opens its own note (the note named like the folder), or else its newest note.
  $('#brain-graph').addEventListener('dblclick', (event) => {
    // The Sherlock core opens the master of all master notes (2026-11-18).
    if (event.target.closest('#brain-core')) { openBrain('Sherlock Master.md'); return; }
    const g = event.target.closest('[data-note]');
    if (g) { openBrain(g.dataset.note); return; }
    const m = event.target.closest('[data-group]');
    if (!m) return;
    const f = brainSim.tree?.folders.get(m.dataset.group);
    const newest = f && [...allNotes(f)].sort((a, b) => (Date.parse(b.modified || '') || 0) - (Date.parse(a.modified || '') || 0))[0];
    openBrain(f?.hub || newest?.id || '');
  });
  // A click on Sherlock (the inner circle) keeps the chat open; the rest of the Sherlock core waits for a double-click.
  $('#brain-graph').addEventListener('click', (event) => { if (event.target.closest('#brain-core')) { if (event.target.closest('.jm-hit')) { sherlockByHover = false; setSherlockOpen(true); } return; } const m = event.target.closest('[data-group]'); if (m) { toggleBrainGroup(m.dataset.group); return; } const g = event.target.closest('[data-note]'); if (g) selectBrainNote(g.dataset.note); });
  $('#ai-map').addEventListener('click', (event) => {
    const link = event.target.closest('[data-brain-link]');
    if (link) { const id = brainFindId(link.dataset.brainLink); if (id) openNotePanel(id); else toast(`"${link.dataset.brainLink}" is not a note yet.`); return; }
    if (event.target.closest('[data-note-close]')) { closeNotePanel(); return; }
    if (event.target.closest('[data-note-obsidian]')) { openBrain(state.brainSelected); return; }
    if (event.target.closest('[data-note-ask]')) askSherlockAboutNote();
  });
  $('#note-panel').addEventListener('keydown', (event) => { if (event.key === 'Escape') { event.stopPropagation(); const back = $(`[data-note="${CSS.escape(state.brainSelected || '')}"]`); closeNotePanel(); back?.focus?.(); } });
  $('#brain-search').addEventListener('input', (event) => brainSearch(event.target.value));
  $('#brain-search').addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); const hit = brainSearch(event.target.value)[0]; if (hit) openNotePanel(hit); } });
  $('#brain-capture').addEventListener('submit', captureThought);
  $('#brain-graph').addEventListener('pointerover', brainPointer);
  // Sherlock hover (2026-11-18): resting on the INNER circle opens Sherlock after about 300 ms, and moving
  // the pointer off it turns Sherlock off again. It stays on only if he clicked it, moved into the chat, or is typing.
  let coreHoverTimer = 0, coreLeaveTimer = 0;
  const brainGraphEl = $('#brain-graph');
  const card = $('#sherlock-card');
  const hoverClose = () => {
    clearTimeout(coreLeaveTimer);
    coreLeaveTimer = setTimeout(() => {
      const typing = card?.contains(document.activeElement) && ($('#chat-input')?.value || '').trim();
      if (sherlockByHover && sherlockOpen() && !card?.matches(':hover') && !typing && !state.busy) { sherlockByHover = false; setSherlockOpen(false); }
    }, 250);
  };
  brainGraphEl.addEventListener('pointerover', (event) => {
    if (!event.target.closest?.('.jm-hit')) return;
    clearTimeout(coreLeaveTimer);
    if (coreHoverTimer || sherlockOpen()) return;
    coreHoverTimer = setTimeout(() => { coreHoverTimer = 0; if (!sherlockOpen()) { sherlockByHover = true; setSherlockOpen(true); } }, 300);
  });
  brainGraphEl.addEventListener('pointerout', (event) => {
    if (!event.target.closest?.('.jm-hit') || event.relatedTarget?.closest?.('.jm-hit')) return;
    clearTimeout(coreHoverTimer); coreHoverTimer = 0;
    hoverClose();
  });
  // In the chat: he is using it, so it stays. Leaving the chat without typing turns a hover-opened Sherlock off.
  card?.addEventListener('pointerenter', () => clearTimeout(coreLeaveTimer));
  card?.addEventListener('pointerleave', (event) => { if (!event.relatedTarget?.closest?.('.jm-hit')) hoverClose(); });
  card?.addEventListener('pointerdown', () => { sherlockByHover = false; });
  card?.addEventListener('input', () => { sherlockByHover = false; });
  // Master names show while the pointer is inside the brain circle (a live wire also shows its own, see glass.css).
  const brainInside = (event) => { const on = inCircle(brainSvgPt(event)); if (brainGraphEl.classList.contains('in-brain') !== on) brainGraphEl.classList.toggle('in-brain', on); };
  brainGraphEl.addEventListener('pointermove', brainInside, { passive:true });
  brainGraphEl.addEventListener('pointerleave', () => brainGraphEl.classList.remove('in-brain'));
  // Zoom lens: wheel inside the circle zooms, a drag looks around, Esc or a click outside goes back.
  const lens = $('#brain-graph');
  lens.addEventListener('wheel', brainWheel, { passive:false });
  lens.addEventListener('pointerdown', brainDragStart);
  lens.addEventListener('pointermove', brainDragMove);
  lens.addEventListener('pointerup', brainDragEnd);
  lens.addEventListener('pointercancel', brainDragEnd);
  lens.addEventListener('click', (event) => { if (brainCam.moved) { event.stopPropagation(); event.preventDefault(); brainCam.moved = false; } }, true);
  document.addEventListener('keydown', brainEscape);
  $('#brain-zoom')?.addEventListener('click', (event) => { if (event.target.closest('button')) brainReset(); });
  document.addEventListener('pointermove', brainFar, { passive:true });
  document.addEventListener('pointerdown', brainClickAway);
  // Sherlock starts or ends using an agent: its wire on the Home board glows while it works. (2026-11-17)
  // Guarded with ?. so it works before the main process sends this event.
  window.sherlock?.onSherlockAgentUse?.((e) => {
    const h = e?.harness;
    if (!h) return;
    state.sherlockAgents ||= new Set();
    clearTimeout(state.sherlockAgentTimers?.get(h));
    state.sherlockAgentTimers ||= new Map();
    if (e.state === 'start') {
      state.sherlockAgents.add(h);
      // Safety: if the "end" never comes, the wire rests again after 10 minutes.
      state.sherlockAgentTimers.set(h, setTimeout(() => { state.sherlockAgents.delete(h); renderHarnessDeck(); drawBrainThreads(); }, 600000));
    } else state.sherlockAgents.delete(h);
    renderHarnessDeck(); drawBrainThreads();
  });
  $('#brain-insta')?.addEventListener('click', () => { window.sherlock.instagramLogin?.().catch((error) => toast(`Instagram did not open. ${error.message || ''}`.trim(), 'error')); });
  window.sherlock?.onInboxNow?.((now) => {
    const before = state.inboxNow;
    state.inboxNow = now || null;
    if (now?.id && now.id !== before?.id) report('Sherlock', `${now.step || 'reading'}: ${String(now.id).split(/[\\/]/).pop().replace(/\.md$/, '')}`, 'read', now.model || liveModel());
    else if (!now && before?.id) report('Sherlock', 'finished a note', 'write', before.model || liveModel());
    renderBrain(); renderHarnessDeck(); void refreshInboxStatus();
  });
  void refreshInboxStatus();
  setInterval(() => { if (!document.hidden) void refreshInboxStatus(); }, 60000);
  // The vault watcher: a note was written (or removed). Light the wire from the AI that wrote it.
  let touchRefresh = 0;
  const pending = [];
  window.sherlock?.onBrainTouch?.((t) => {
    if (!t?.id) return;
    const now = Date.now();
    const expected = brainExpect && brainExpect.until > now ? brainExpect : null;
    const inbox = state.inboxNow?.id && normId(state.inboxNow.id) === normId(t.id);
    const tasks = [...state.liveTasks.values()];
    const running = state.runningProfile && state.runningProfile !== 'shell' ? state.runningProfile : '';
    const label = t.who || (expected || inbox ? 'Sherlock' : '') || (tasks.length === 1 ? harnessById(tasks[0].harness)?.label : '') || (running ? harnessById(running)?.label : '') || 'Obsidian';
    const harness = WHO_HARNESS[String(label).toLowerCase()] || '';
    // A task from Sherlock HQ uses the second brain: show the Workspace (see workGuide).
    if (tasks.length && (harness === SHERLOCK_ID || tasks.some((x) => x.harness === harness))) workGuide('brain');
    if (t.kind === 'write') {
      const i = brainTouches.findIndex((x) => normId(x.id) === normId(t.id));
      if (i >= 0) brainTouches.splice(i, 1);
      brainTouches.unshift({ id:t.id, who:label, harness, kind:'write', t:t.t || now });
      brainTouches.length = Math.min(brainTouches.length, 30);
    }
    if (!expected && !pending.some((x) => x.id === t.id)) pending.push({ id:t.id, kind:t.kind, label });
    clearTimeout(touchRefresh);
    touchRefresh = setTimeout(async () => {
      brainSim.sig = '';
      await refreshBrain();
      renderHarnessDeck();
      brainApplyState();
      pending.splice(0).forEach((x) => report(x.label, `${x.kind === 'delete' ? 'removed' : 'wrote'}: ${noteTitle(x.id)}`, x.kind === 'delete' ? 'info' : 'write'));
    }, 450);
  });
  // A write keeps its wire for 2 minutes, then the wire goes out by itself.
  setInterval(() => {
    if (document.hidden || !brainTouches.length) return;
    const live = brainTouches.filter((x) => Date.now() - x.t < TOUCH_MS + 20000);
    const sig = brainUses().map((u) => u.id).join('|');
    if (sig !== brainUses.lastSig) { brainUses.lastSig = sig; brainApplyState(); renderHarnessDeck(); }
    brainTouches.length = 0; brainTouches.push(...live);
  }, 10000);
  $('#brain-capture-kind')?.addEventListener('change', (event) => { $('#brain-capture-input').placeholder = { thought:'Capture a thought…', idea:'Write your raw idea…', reel:'Paste the reel link, then your note…' }[event.target.value] || ''; });
}

// ---------- Free model keys (This PC) ----------
// Best free first (checked 17 Nov 2026). "spot" tells which provider a pasted key belongs to.
const KEY_INFO = [
  { name:'groq', label:'Groq key', url:'https://console.groq.com/keys', hint:'Top pick. Fastest. About 1,000 requests and 200K tokens a day for each model.', spot:/^gsk_/ },
  { name:'nvidia', label:'NVIDIA key', url:'https://build.nvidia.com', hint:'Biggest free models (DeepSeek, Kimi, Qwen). 40 requests a minute, no daily cap.', spot:/^nvapi-/ },
  { name:'mistral', label:'Mistral key', url:'https://console.mistral.ai/api-keys', hint:'Free plan, a very large monthly allowance, good for code. Free-plan messages may be used to train Mistral.', spot:/^[A-Za-z0-9]{32}$/ },
  { name:'gemini', label:'Gemini key', url:'https://aistudio.google.com/apikey', hint:'Google AI Studio, free tier.', spot:/^(AIza|AQ\.)/ },
  { name:'openrouter', label:'OpenRouter key', url:'https://openrouter.ai/keys', hint:'Free models, about 50 requests a day.', spot:/^sk-or-/ },
];
const keyLabel = (name) => KEY_INFO.find((k) => k.name === name)?.label.replace(/ key$/, '') || name;
// Split pasted text into keys and say which provider each belongs to.
function spotKeys(text) {
  const found = {}; const unknown = [];
  for (const word of String(text || '').split(/[\s,;"'`=:]+/).filter((w) => w.length >= 20)) {
    const hit = KEY_INFO.find((k) => k.spot.test(word));
    if (hit && !found[hit.name]) found[hit.name] = word; else if (!hit) unknown.push(word);
  }
  return { found, unknown: unknown.length };
}
// Setup wizard (2026-12-05): opens by itself on a new PC (no name, never finished), and from Ctrl+K.
function runSetupWizard() {
  return openSetupWizard({ keyInfo: KEY_INFO, spotKeys, toast,
    afterKeys: async () => { await refreshSherlockRoutes(); updateSherlockChip(); },
    runInShell: async (command) => {
      await startTerminal('shell', '', true);
      const id = state.activeTab;
      if (id && !String(id).startsWith('starting-')) await window.sherlock.terminalWrite(id, command + '\r');
    } }).then(applyPerf).catch((error) => toast(`Setup could not open: ${error.message}`, 'error'));
}
// ---------- API keys (2026-11-18): ONE section for every key ----------
// One box to add any key (Sherlock spots known ones by their first letters; for any other site write what it is),
// and one list of every key Sherlock uses now, with a light: working, resting (free limit), failing, broken.
const KEY_STATE = {
  working: ['ok', 'Working'], resting: ['muted', 'Resting'], failing: ['warn', 'Failing'],
  broken: ['bad', 'Not working'], setup: ['warn', 'Needs setup'], unknown: ['muted', 'Not tested'],
};
async function addAnyKeys(box) {
  const area = $('#keys-add-text', box), desc = $('#keys-add-desc', box).value.trim();
  const out = $('#keys-add-result', box);
  const words = String(area.value || '').split(/[\s,;"'`=]+/).filter((w) => w.length >= 20);
  area.value = ''; // keys leave the screen at once
  if (!words.length) { out.textContent = 'No key found. Paste the key itself (one long word, like gsk_… or nvapi-…).'; return; }
  out.textContent = `Testing ${words.length} key(s)…`;
  const lines = [];
  for (const word of words) {
    const known = KEY_INFO.find((k) => k.spot.test(word));
    try {
      if (known && !desc) { await window.sherlock.secretsSet(known.name, word); lines.push(`✓ ${keyLabel(known.name)} works and is saved`); }
      else {
        const r = await window.sherlock.customAdd(word, desc);
        lines.push(r.status && r.status !== 'ready' ? `! ${r.saved} saved, but needs setup: ${r.note}` : `✓ ${r.saved} works and is saved`);
      }
    } catch (err) { lines.push(`✗ ${known ? keyLabel(known.name) : 'Key'}: ${err.message || 'not saved'}`); }
  }
  $('#keys-add-desc', box).value = '';
  await refreshSherlockRoutes();
  updateSherlockChip();
  await renderKeys();
  const fresh = $('#keys-add-result');
  if (fresh) fresh.innerHTML = lines.map((l) => `<div>${esc(l)}</div>`).join('');
  toast(lines.some((l) => l.startsWith('✓')) ? 'Keys saved.' : 'No key was saved.', lines.some((l) => !l.startsWith('✓')) ? 'warn' : 'ok');
}
function keyRowHtml(k) {
  const [dot, word] = KEY_STATE[k.state] || KEY_STATE.unknown;
  const used = k.requests ? `${k.requests} of ~${k.cap} uses today` : 'Not used yet today';
  const last = k.lastOkAt ? `last worked ${relative(new Date(k.lastOkAt).toISOString())}` : '';
  const fix = k.kind === 'custom' && ['setup', 'broken'].includes(k.state)
    ? `<div class="key-input"><input type="text" data-key-desc value="${esc(k.desc)}" spellcheck="false" aria-label="What is ${esc(k.label)}? Site name or API address"><button class="button-soft" type="button" data-key-fix>Save and test</button></div>` : '';
  return `<li class="api-key-row state-${esc(k.state)}" data-key-id="${esc(k.id)}">
    <i class="dot ${dot}" aria-hidden="true"></i>
    <div class="api-key-main"><b>${esc(k.label)}${k.from ? ` <small>(${esc(k.from)})</small>` : ''}</b>
      <span class="api-key-state">${word}${k.note ? ` · ${esc(k.note)}` : ''}</span>
      <small>${esc([used, last].filter(Boolean).join(' · '))}</small>${fix}</div>
    <div class="api-key-actions"><button class="button-soft" type="button" data-key-test>Test</button><button class="button-danger" type="button" data-key-remove aria-label="Remove the ${esc(k.label)} key">Remove</button></div>
  </li>`;
}
async function renderKeys(live = false) {
  const box = $('#pc-keys');
  if (!box) return;
  let health = { list: [], checkedAt: 0 };
  try { health = (await window.sherlock.keysHealth?.(live)) || health; } catch (error) { console.warn('Key list unavailable', error); }
  const list = health.list || [];
  const bad = list.filter((k) => ['broken', 'failing', 'setup'].includes(k.state));
  const good = list.filter((k) => k.state === 'working').length;
  // Not working first, so a broken key is the first thing the user sees.
  const order = { broken: 0, failing: 1, setup: 2, resting: 3, unknown: 4, working: 5 };
  list.sort((a, b) => (order[a.state] ?? 9) - (order[b.state] ?? 9) || a.label.localeCompare(b.label));
  box.innerHTML = `<section class="panel keys-panel api-keys-panel"><div class="panel-head"><div><small>Every key Sherlock uses</small><h2>API keys</h2></div>
      <span class="status-chip">${good} working${bad.length ? ` · <b class="bad-count">${bad.length} not working</b>` : ''}</span></div>
    <p class="panel-note">Keys stay on this PC, locked by Windows. Sherlock never shows a saved key again.</p>
    <form class="key-row keys-add" id="keys-add-form">
      <label for="keys-add-text">Add a key</label>
      <textarea id="keys-add-text" rows="2" autocomplete="off" spellcheck="false" placeholder="Paste one or many keys. Sherlock spots Groq, NVIDIA, Mistral, Gemini and OpenRouter by themselves." style="width:100%;resize:vertical;font-family:monospace;-webkit-text-security:disc"></textarea>
      <div class="key-input"><input id="keys-add-desc" type="text" autocomplete="off" spellcheck="false" placeholder="Other site? Write its name or API address (e.g. Cerebras)"><button class="button-primary" type="submit">Test and add</button></div>
      <div class="key-error" id="keys-add-result" role="status" aria-live="polite"></div></form>
    <div class="api-keys-head"><b>Keys in use (${list.length})</b><span>${health.checkedAt ? `Tested ${relative(new Date(health.checkedAt).toISOString())}` : 'Not tested live yet'}</span><button class="button-soft" type="button" id="keys-test-all">Test all now</button></div>
    <ul class="api-key-list">${list.length ? list.map(keyRowHtml).join('') : '<li class="panel-note">No keys yet. Add one above.</li>'}</ul></section>`;
  $('#keys-add-form', box).addEventListener('submit', (event) => { event.preventDefault(); const b = event.submitter; if (b) b.disabled = true; addAnyKeys(box).finally(() => { if (b) b.disabled = false; }); });
  $('#keys-test-all', box).addEventListener('click', async (event) => { event.target.disabled = true; event.target.textContent = 'Testing…'; await renderKeys(true); });
  $('.api-key-list', box).addEventListener('click', async (event) => {
    const row = event.target.closest('[data-key-id]'); const btn = event.target.closest('button');
    if (!row || !btn) return;
    const id = row.dataset.keyId;
    btn.disabled = true;
    try {
      if (btn.matches('[data-key-remove]')) { await window.sherlock.keysRemove(id); toast('Key removed.', 'ok'); await refreshSherlockRoutes(); updateSherlockChip(); await renderKeys(); }
      else if (btn.matches('[data-key-fix]')) { await window.sherlock.customUpdate(id.slice(7), row.querySelector('[data-key-desc]').value, true); await refreshSherlockRoutes(); await renderKeys(true); }
      else if (btn.matches('[data-key-test]')) { btn.textContent = 'Testing…'; if (id.startsWith('custom_')) await window.sherlock.customUpdate(id.slice(7), null, true); await renderKeys(true); }
    } catch (err) { toast(err.message || 'That did not work.', 'error'); btn.disabled = false; }
  });
  if (!live && Date.now() - (health.checkedAt || 0) > 15 * 60e3 && !renderKeys.testing) {
    // A quiet live test when the page opens (at most every 15 minutes), so a dead key shows up by itself.
    renderKeys.testing = true;
    renderKeys(true).finally(() => { renderKeys.testing = false; });
    return;
  }
  await renderVoicePanel(box);
}

// ---------- Sherlock voice (Sherlock Voice, Kokoro, male voices) ----------
const MALE_VOICES = [
  ['bm_george', 'George (British, deep)'], ['bm_lewis', 'Lewis (British)'], ['bm_daniel', 'Daniel (British)'], ['bm_fable', 'Fable (British, storyteller)'],
  ['am_michael', 'Michael (American, warm)'], ['am_adam', 'Adam (American)'], ['am_onyx', 'Onyx (American, deep)'], ['am_fenrir', 'Fenrir (American, strong)'],
  ['am_eric', 'Eric (American)'], ['am_liam', 'Liam (American)'], ['am_echo', 'Echo (American)'], ['am_puck', 'Puck (American, lively)'],
  ['hm_omega', 'Omega (Hindi)'], ['hm_psi', 'Psi (Hindi)'],
];
async function renderVoicePanel(box) {
  if (!window.sherlock?.voiceSettings) return;
  let cur = { voice: 'bm_george', speed: 1 };
  try { cur = (await window.sherlock.voiceSettings()) || cur; } catch {}
  const section = document.createElement('section');
  section.className = 'panel keys-panel voice-panel';
  box.querySelector('.voice-panel')?.remove();
  section.innerHTML = `<div class="panel-head"><div><small>How Sherlock sounds</small><h2>Sherlock voice</h2></div></div>
    <p class="panel-note">Sherlock Voice runs on this PC (about 0.6 GB). It starts when Sherlock speaks and stops after 10 quiet minutes.</p>
    <div class="key-row"><div class="key-input">
      <select id="voice-pick" aria-label="Sherlock voice">${MALE_VOICES.map(([id, label]) => `<option value="${id}" ${id === cur.voice ? 'selected' : ''}>${esc(label)}</option>`).join('')}</select>
      <select id="voice-speed" aria-label="Speaking speed">${[0.8, 0.9, 1, 1.1, 1.2].map((v) => `<option value="${v}" ${Number(cur.speed) === v ? 'selected' : ''}>${v === 1 ? 'Normal speed' : `${v}× speed`}</option>`).join('')}</select>
      <button class="button-soft" type="button" id="voice-test">Test</button><button class="button-primary" type="button" id="voice-save">Save</button>
    </div><div class="key-error" id="voice-error" role="alert"></div></div>`;
  box.append(section);
  const pick = () => ({ voice: $('#voice-pick').value, speed: Number($('#voice-speed').value) });
  $('#voice-save').addEventListener('click', async () => {
    try { await window.sherlock.voiceSet(pick()); toast('Sherlock voice saved.', 'ok'); } catch (err) { $('#voice-error').textContent = `Error: ${err.message}`; }
  });
  $('#voice-test').addEventListener('click', async () => {
    const button = $('#voice-test');
    button.disabled = true; $('#voice-error').textContent = '';
    try {
      await window.sherlock.voiceSet(pick());
      const hindi = pick().voice.startsWith('hm_');
      const bytes = await window.sherlock.voiceSpeak(hindi ? 'नमस्ते, मैं जार्विस हूँ। आपका दिन शुभ हो।' : 'Hello, I am Sherlock. This is how I will sound when I answer you.');
      const url = URL.createObjectURL(new Blob([bytes], { type: 'audio/wav' }));
      const audio = new Audio(url);
      audio.onended = () => URL.revokeObjectURL(url);
      await audio.play();
    } catch (err) { $('#voice-error').textContent = `Error: ${err.message || 'the voice did not start.'}`; }
    button.disabled = false;
  });
}
// Sherlock orb look: Core (default), Seed, Lung or Reed. Saved on this PC.
function renderOrbPanel(box) {
  const cur = window.__sherlockOrb?.style?.() || localStorage.getItem('sherlock-orb-look') || 'core';
  const section = document.createElement('section');
  section.className = 'panel keys-panel voice-panel';
  section.innerHTML = `<div class="panel-head"><div><small>How Sherlock looks</small><h2>Sherlock orb</h2></div></div>
    <p class="panel-note">The orb breathes with Sherlock. Core is a galaxy of coloured points. Seed is a ball of points. Lung is a soft shell. Reed is a ring of thin lines.</p>
    <div class="key-row"><div class="key-input"><select id="orb-style" aria-label="Orb style">${[['core', 'Core (galaxy)'], ['seed', 'Seed (points)'], ['lung', 'Lung (soft shell)'], ['reed', 'Reed (lines)']].map(([id, label]) => `<option value="${id}" ${id === cur ? 'selected' : ''}>${label}</option>`).join('')}</select></div></div>`;
  box.append(section);
  $('#orb-style', section).addEventListener('change', (event) => { window.__sherlockOrb?.setStyle(event.target.value); });
}
async function saveKey(name, value) {
  const error = $(`#key-${name}-error`);
  if (error) error.textContent = '';
  if (value === undefined) return;
  try {
    await window.sherlock.secretsSet(name, value);
    toast(value ? `${keyLabel(name)} key saved.` : 'Key removed.', 'ok');
    await refreshSherlockRoutes();
    await renderKeys();
    updateSherlockChip();
  } catch (err) {
    if (error) error.textContent = `Error: ${err.message || 'the key was not saved.'}`;
  }
}

// ---------- Sherlock model chip (Auto or a chosen model) ----------
const SHERLOCK_TIERS = 'Auto: ordinary tasks start with medium models · coding, advice and system improvements start with the strongest ready models';
function updateSherlockChip() {
  const tag = $('#chat-model-tag');
  if (!tag) return;
  const chosen = nodeById(linkedModel('local'));
  tag.textContent = state.sherlockAuto ? 'Free Brains' : (chosen?.label || (state.selectedModel ? 'MiMo' : 'MiMo is off'));
  $('#sherlock-model-chip')?.setAttribute('aria-label', `Sherlock model: ${tag.textContent}. Change`);
}
function closeSherlockMenu() {
  const pop = $('#sherlock-pop');
  if (!pop) return;
  const hadFocus = pop.contains(document.activeElement);
  pop.remove();
  $('#sherlock-model-chip')?.setAttribute('aria-expanded', 'false');
  if (hadFocus) $('#sherlock-model-chip')?.focus();
}
function openJarvisMenu() {
  if ($('#sherlock-pop')) { closeSherlockMenu(); return; }
  const chip = $('#sherlock-model-chip');
  // This menu still lists each free brain by name, even though the Home board shows one Free Brains node.
  const options = MODEL_NODES.filter((n) => canRun('local', n)).map((n) => n.id);
  const current = state.sherlockAuto ? 'auto' : (state.choices?.local || linkedModel('local'));
  const orSaved = orChoice();
  const row = (value, label, sub, on, extra = '') => `<button role="menuitemradio" aria-checked="${on}" class="${on ? 'on' : ''}" data-sherlock-pick="${esc(value)}" ${extra}><em>${esc(label)}</em>${sub ? `<span>${esc(sub)}</span>` : ''}</button>`;
  let html = `<b>Sherlock answers with</b>${row('auto', 'Auto (Free Brains)', SHERLOCK_TIERS, current === 'auto')}`;
  options.filter((id) => id !== 'smart').forEach((id) => {
    const node = nodeById(id);
    if (id === 'openrouter') {
      html += `<div class="sherlock-pop-group">OpenRouter, free</div>`;
      (state.orFree || []).forEach((m) => { const short = m.id.slice(11); html += row(`or:${short}`, m.label || short, m.context ? `${Math.round(m.context / 1000)}k context` : 'free', current === 'openrouter' && orSaved === short); });
    } else html += row(id, node.label, node.where, current === id);
  });
  if (!state.keys?.openrouter || !state.keys?.gemini) html += `<button role="menuitem" data-sherlock-pick="keys"><em>Add a free key…</em><span>On the This PC page</span></button>`;
  const pop = document.createElement('div');
  pop.id = 'sherlock-pop';
  pop.className = 'model-pop sherlock-pop';
  pop.setAttribute('role', 'menu');
  pop.setAttribute('aria-label', 'Sherlock model');
  pop.innerHTML = html;
  document.body.append(pop);
  const r = chip.getBoundingClientRect();
  pop.style.left = `${Math.max(8, Math.min(innerWidth - pop.offsetWidth - 8, r.left))}px`;
  pop.style.top = `${Math.max(8, r.top - pop.offsetHeight - 6)}px`;
  chip.setAttribute('aria-expanded', 'true');
  pop.addEventListener('keydown', (event) => {
    const rows = $$('button', pop);
    const at = rows.indexOf(document.activeElement);
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); rows[(at + (event.key === 'ArrowDown' ? 1 : rows.length - 1)) % rows.length]?.focus(); }
    if (event.key === 'Escape') { event.stopPropagation(); closeSherlockMenu(); }
  });
  pop.addEventListener('click', (event) => {
    const pick = event.target.closest('[data-sherlock-pick]')?.dataset.sherlockPick;
    if (!pick) return;
    closeSherlockMenu();
    if (pick === 'keys') { setPage('network'); return; }
    if (pick === 'auto') { linkModel('local', 'smart', true); return; }
    if (pick.startsWith('or:')) { localStorage.setItem('sherlock-or-model', pick.slice(3)); linkModel('local', 'openrouter'); return; }
    linkModel('local', pick);
  });
  (pop.querySelector('button.on') || pop.querySelector('button'))?.focus();
}

// ---------- Usage: what Sherlock spent today ----------
function sherlockTodayPanel() {
  const routes = state.sherlockRoutes;
  const ledger = routes?.ledger?.providers || {};
  const caps = routes?.caps || {};
  const rows = [['ollama', 'MiMo (this PC)', null, 'real/xiaomimimo.svg'], ['gemini', 'Gemini', caps.gemini, 'real/gemini-color.svg'], ['openrouter', 'OpenRouter free', caps.openrouter, 'real/openrouter.svg']];
  return `<section class="panel span-12 sherlock-today"><div class="panel-head"><div><small>${esc(routes?.ledger?.date || 'Today')}</small><h2>Sherlock today</h2></div></div>
    <p class="panel-note">${esc(SHERLOCK_TIERS)}. When a free limit is used up, Sherlock moves to the next model.</p>
    <div class="today-rows">${rows.map(([id, label, cap, logo]) => {
      const p = ledger[id] || {};
      const req = Number(p.requests) || 0;
      const pct = cap ? Math.min(100, (req / cap) * 100) : 0;
      const blocked = p.blockedUntil && Date.parse(p.blockedUntil) > Date.now();
      return `<div class="today-row"><div class="today-name"><img src="./assets/logos/${logo}" alt="">${esc(label)}</div>
        <div class="today-bar ${pct > 85 ? 'high' : ''}" role="img" aria-label="${esc(cap ? `${req} of ${cap} requests used` : `${req} requests, no daily limit`)}"><i style="width:${cap ? pct : Math.min(100, req)}%"></i></div>
        <div class="today-num"><b>${req}</b>${cap ? ` / ${cap}` : ''} requests</div>
        <div class="today-tokens">${fmtWords(p.tokensIn || 0)} in · ${fmtWords(p.tokensOut || 0)} out${p.failures ? ` · ${p.failures} failed` : ''}${blocked ? ' · <span class="warn-word">paused until the limit resets</span>' : ''}</div></div>`;
    }).join('')}</div></section>`;
}

function brainRestoreHighlight() {
  if (state.brainSelected) { const set = new Set([state.brainSelected]); (state.brain?.edges || []).forEach((e) => { if (e.from === state.brainSelected) set.add(e.to); if (e.to === state.brainSelected) set.add(e.from); }); brainHighlight(set, state.brainSelected); }
  else if ($('#brain-search')?.value.trim()) brainSearch($('#brain-search').value);
}

async function refreshSherlockRoutes() {
  if (!window.sherlock?.sherlockRoutes) return;
  try {
    const info = await window.sherlock.sherlockRoutes();
    state.sherlockRoutes = info;
    state.keys = info.keys || {};
    state.orFree = info.openrouter || [];
    renderHarnessDeck();
  } catch (error) { console.warn('Model routes unavailable', error); }
}

async function refreshHermesModels() {
  try {
    const info = await window.sherlock.hermesModels();
    state.hermesModels = info.models || [];
    state.hermesConnected = info.connected || [];
    state.hermesDefaultModel = info.defaultModel || state.hermesModels[0] || '';
    const saved = localStorage.getItem('sherlock-hermes-model') || '';
    void saved;
    state.hermesModelSelection = launchModel('hermes') || state.hermesDefaultModel;
    renderHarnessDeck();
  } catch (error) {
    state.hermesModels = [];
    state.hermesDefaultModel = '';
    console.warn('Hermes models unavailable', error);
  }
}

async function refreshDaily() {
  if (!window.sherlock?.usageDaily) return;
  try { state.daily = (await window.sherlock.usageDaily()) || {}; renderHarnessDeck(); } catch (error) { console.warn('Daily usage unavailable', error); }
}

async function refreshUsage() {
  try { state.usage = await window.sherlock.usage(); }
  catch (error) { state.usage = null; toast(`Usage logs could not be read: ${error.message}`, 'error'); }
  if (shown('usage')) renderUsage();
  renderHarnessDeck();
}

async function refreshLibrary() {
  const [reports,resources] = await Promise.allSettled([window.sherlock.reports(),window.sherlock.resources()]);
  state.reports = reports.status==='fulfilled' ? reports.value : [];
  state.resources = resources.status==='fulfilled' ? resources.value : [];
  if(reports.status==='rejected'||resources.status==='rejected') console.warn('Some Sherlock library items could not be read');
  if (state.page==='library') renderLibrary();
  if (shown('network')) renderSystem();
}

async function refreshAgents() {
  try {
    const result = await (window.sherlock.hub ? window.sherlock.hub() : window.sherlock.agents());
    state.hub = result;
    state.agents = result.agents || [];
    state.agentsAvailable = !!result.available;
    state.agentCreationAvailable = !!result.createAvailable;
  } catch(error) {
    state.agents=[];state.agentsAvailable=false;state.agentCreationAvailable=false;
    console.warn('Agent roster unavailable',error);
  }
  if (onScreen('agents')) renderAgents();
  if (onScreen('projects')) renderProjects();
  if (onScreen('repos')) renderRepos();
}

async function createAgentFromForm(event) {
  event.preventDefault();
  const form = new FormData(event.currentTarget);
  const button = $('#agent-form button[type="submit"]');
  button.disabled = true; button.textContent = 'Creating…';
  try {
    await window.sherlock.createAgent({ name: form.get('name'), instruction: form.get('instruction') });
    toast('Agent made. It has no tools and never runs on its own.', 'ok');
    event.currentTarget.reset();
    await refreshAgents();
  } catch (error) { toast(error.message || 'The agent could not be created.', 'error'); }
  finally { if (button.isConnected) { button.disabled = false; button.textContent = 'Create agent'; } }
}

function requestedHarness(message) {
  if (!/\b(switch|route|use|go|open|start|take me)\b/i.test(message)) return '';
  const aliases = [
    ['claude', /\bclaude\b/i], ['codex', /\b(codex|chatgpt|openai)\b/i],
    ['hermes', /\bhermes\b/i], ['local', /\b(local|ollama|gemma|mimo)\b/i],
  ];
  return aliases.find(([, pattern]) => pattern.test(message))?.[0] || '';
}

async function selectHarness(id, announce = true) {
  if (!harnesses.some((item) => item.id === id)) return;
  if (!linkedModel(id)) { armHarness(id); toast(`Now pick a model for ${harnessById(id).label} on the right.`); return; }
  if (id === 'local' && linkedModel('local') === 'gemma' && !state.selectedModel) {
    const message='MiMo is not running. Start Ollama, then try again.';
    if(announce)appendChat('system',message);
    toast(message,'error');
    return;
  }
  const item = id === 'local' ? null : provider(id);
  if (id !== 'local' && id !== 'deepseek' && (!item || item.state === 'missing')) {
    const message=`${harnesses.find((entry)=>entry.id===id)?.label || id} is not on this PC.`;
    if(announce)appendChat('system',message);
    toast(message,'error');
    return;
  }
  state.provider = id === 'local' ? state.provider : id;
  state.terminalProfile = id === 'local' ? 'shell' : id;
  routeTo(id);
  const label = harnesses.find((item) => item.id === id)?.label || id;
  const announceSelection = () => {
    if (!announce) return;
    const line = id === 'local' ? `Local AI is ready, on ${modelName(linkedModel('local'))}.` : `${label} started, on ${modelName(linkedModel(id))}.`;
    appendChat('system', line);
    try { speakText(line); } catch (error) { console.warn('Voice confirmation unavailable', error); }
  };
  if (id === 'local') { setPage('sherlock'); return; } // (2026-11-18) the Sherlock glass opens Sherlock HQ; Sherlock has no terminal any more
  if (linkedModel(id) === 'smart') {
    void startSherlockTerminal(id).then(() => report(label, 'opened Free Brains', 'info')).catch((error) => {
      report(label, `Free Brains could not open: ${error.message}`, 'error');
      toast(`Free Brains could not open. ${error.message}`, 'error');
    });
    return;
  }
  if (id === 'deepseek') {
    try { const wanted = launchModel('deepseek'); const url = await window.sherlock.deepseekStart(wanted); state.deepseekRunning = true; state.deepseekModel = wanted; renderHarnessDeck(); toast(`DeepSeek is running on ${modelName(linkedModel('deepseek'))}`, 'ok'); }
    catch (error) { toast(error.message, 'error'); }
    announceSelection();
    return;
  }
  if (item?.state === 'repair') { showHermesRepair(); announceSelection(); return; }
  startTerminal(id, launchModel(id));
  report(label, `started on ${modelName(linkedModel(id))}`, 'read', linkedModel(id));
  announceSelection();
}

const THINKING = 'Thinking…';
// ---------- Live thinking steps (2026-11-21) ----------
// The main process says which AI Sherlock is asking, which one was too slow, and who answered.
// The same steps show in the chat's "Thinking…" line and in Sherlock HQ's answer panel.
let thinkingTicker = null;
function thinkingStepText(s) {
  if (!s) return 'choosing the best free AI';
  if (s.step === 'start') return `choosing an AI for a ${s.tier} question`;
  if (s.step === 'trying') return s.hedge ? `still waiting, also asking ${s.label}` : s.local ? `asking ${s.label} on this PC (last chance)` : `asking ${s.label}`;
  if (s.step === 'failed') return `${s.label}: ${s.why}, trying the next AI`;
  if (s.step === 'answered') return `answered by ${s.label} in ${Math.max(1, Math.round((s.ms || 0) / 1000))}s`;
  if (s.step === 'gave-up') return 'no AI could answer';
  return '';
}
function thinkingSummary() {
  const t = state.thinking; if (!t) return '';
  const secs = Math.round((Date.now() - t.started) / 1000);
  return `${THINKING} ${secs}s · ${thinkingStepText(t.steps[t.steps.length - 1])}`;
}
function paintThinking() {
  const line = document.querySelector('#chat-messages .chat-line[data-thinking]');
  if (line && state.thinking) line.textContent = thinkingSummary();
  renderHQAnswers();
}
// The 1-second tick only changes the seconds (Claude Code, 2026-12-04). Before, it rebuilt all 10 HQ answers every
// second while Sherlock was thinking. A new step still redraws everything (paintThinking).
function tickThinking() {
  const line = document.querySelector('#chat-messages .chat-line[data-thinking]');
  if (line) line.textContent = thinkingSummary();
  const head = document.querySelector('#hq-answer-list .hq-thinking-head');
  if (!head) { renderHQAnswers(); return; }   // the box is not drawn yet: draw it once
  if (head.lastChild?.nodeType === Node.TEXT_NODE) head.lastChild.textContent = `${THINKING} ${Math.round((Date.now() - state.thinking.started) / 1000)}s`;
}
function startThinking() {
  state.thinking = { id: `c${Date.now()}${Math.random().toString(36).slice(2, 6)}`, started: Date.now(), steps: [] };
  clearInterval(thinkingTicker);
  thinkingTicker = setInterval(() => { if (state.thinking) tickThinking(); else clearInterval(thinkingTicker); }, 1000);
  return state.thinking.id;
}
function stopThinking() { state.thinking = null; clearInterval(thinkingTicker); renderHQAnswers(); }
window.sherlock?.onSherlockChatStep?.((s) => {
  if (!state.thinking || s?.id !== state.thinking.id) return;
  state.thinking.steps.push(s);
  if (state.thinking.steps.length > 20) state.thinking.steps.shift();
  paintThinking();
});
// Which model Sherlock answers with: its smart auto choice, or the model set on its glass.
function sherlockRoute() {
  if (state.sherlockAuto) return 'auto';
  const value = launchModel('local');
  if (value.startsWith('openrouter:') || value.startsWith('gemini:') || value.startsWith('freellm:')) return value;
  return 'auto'; // MiMo is paused while Sherlock learns with the other models.
}
// ---------- Voice safety: understand, ask, then act (2026-11-17) ----------
// Before Sherlock does an ACTION (start an AI, change files, send, delete, pay, trade) it says in one short
// sentence what it understood and asks "Shall I do that?". Plain questions are answered at once.
// If the words are too short, unclear, or Whisper was not sure, Sherlock asks ONE short question instead of guessing.
// The main process checks this too (sherlock:task needs the one-time token that a "yes" creates).
const YES_RE = /^\s*(yes|yeah|yep|yup|sure|ok|okay|correct|right|do it|go ahead|please do|confirm|confirmed|that'?s right|affirmative)\b/i;
const NO_RE = /^\s*(no|nope|nah|stop|cancel|don'?t|do not|never ?mind|wrong|negative|not that)\b/i;
let pendingAsk = null; // { kind: 'do' | 'heard' | 'local', message, token, opts, until }
// ---------- Understand first, then hand over a clear brief (2026-11-18) ----------
// The user types to Sherlock instead of into a terminal. Before work goes to an AI, Sherlock checks he understood it:
// if something important is missing he asks (up to 3 short questions, at most 3 rounds); then he rewrites the
// request as a clear brief (Goal, Context, What to do, Rules, Done when) so the agent cannot misread it.
// "just do it" skips the questions; "cancel" drops the task.
let pendingShape = null; // { message, plan, opts, qa, questions, rounds, until }
async function shapeAndRun(message, plan, opts = {}, qa = [], rounds = 0) {
  const force = rounds >= 3;
  appendChat('system', qa.length ? 'Thanks. Checking I have it right now…' : 'Let me make sure I understand this before I hand it over…');
  state.sherlockShaping = true; renderHarnessDeck(true);
  let s = null;
  try { s = await window.sherlock.sherlockShape({ text: message, answers: qa, force }); }
  catch (error) { console.warn('Sherlock could not check the request', error); }
  finally { state.sherlockShaping = false; removeLastSystemMessage(); renderHarnessDeck(true); }
  if (s && !s.ready && s.questions?.length && !force) {
    pendingShape = { message, plan, opts, qa, questions: s.questions, rounds: rounds + 1, until: Date.now() + 30 * 60 * 1000 };
    const lines = [s.summary ? `So far I understand: ${s.summary}` : '', s.questions.length === 1 ? 'Before I hand this over, one question:' : 'Before I hand this over, please tell me:',
      ...s.questions.map((q, i) => (s.questions.length === 1 ? q : `${i + 1}. ${q}`)), '(Answer in one message. Say "just do it" to skip, or "cancel".)'].filter(Boolean);
    appendChat('sherlock', lines.join('\n'));
    if (opts.source !== 'phone') { try { speakText(`${s.questions.length === 1 ? 'One question' : `${s.questions.length} questions`} before I start. ${s.questions[0]}`); } catch {} }
    return true;
  }
  const brief = String(s?.brief || '');
  if (brief) {
    // Show exactly what the agent will get, so the user can see Sherlock understood him.
    const box = document.createElement('details');
    box.className = 'chat-line sherlock sherlock-brief';
    box.innerHTML = `<summary>${esc(s.summary ? `I understood: ${s.summary}` : 'Here is the brief I hand over')}</summary><pre></pre>`;
    box.querySelector('pre').textContent = brief;
    $('#chat-messages')?.append(box);
    const list = $('#chat-messages'); if (list) list.scrollTop = list.scrollHeight;
  }
  taskAuth = { token: opts.token || '', source: opts.authSource || opts.source || 'typed' };
  try { if (await runSherlockTask(message, plan, chatSink(), '', brief)) return true; }
  finally { taskAuth = { token: '', source: 'typed' }; }
  if (plan?.note) appendChat('system', plan.note);
  return false;
}
let taskAuth = { token: '', source: 'typed' }; // handed to the main process with the task
// Say a short question and show Yes / No buttons. The answer can also be spoken (the mic, then "yes" or "no").
function askYesNo(question) {
  appendChat('sherlock', question);
  const box = document.createElement('div');
  box.className = 'task-rate';
  box.innerHTML = '<button type="button" data-yes="1" aria-label="Yes">Yes</button><button type="button" data-yes="0" aria-label="No">No</button>';
  box.querySelectorAll('button').forEach((button) => button.addEventListener('click', () => { box.remove(); appendChat('user', button.dataset.yes === '1' ? 'Yes' : 'No'); void resolvePendingAsk(button.dataset.yes === '1'); }));
  $('#chat-messages')?.append(box);
  const list = $('#chat-messages'); if (list) list.scrollTop = list.scrollHeight;
  try { speakText(question); } catch {}
}
async function resolvePendingAsk(yes) {
  const p = pendingAsk; pendingAsk = null;
  if (!p || Date.now() > p.until) { appendChat('system', 'That question timed out. Please ask again.'); return; }
  if (!yes) { if (p.token) { try { await window.sherlock.sherlockConfirm({ token: p.token, answer: false }); } catch {} } appendChat('sherlock', p.kind === 'heard' ? 'Okay. Please say it again.' : 'Okay, I will not do that.'); return; }
  if (p.kind === 'heard') { await sendChat(p.message, { ...p.opts, confidence: 1, heardOk: true, replay: true }); return; }
  if (p.kind === 'do') {
    let r = null;
    try { r = await window.sherlock.sherlockConfirm({ token: p.token, answer: true }); } catch {}
    if (!r?.confirmed) { appendChat('system', r?.reason || 'I could not confirm that. Please ask again.'); return; }
  }
  await sendChat(p.message, { ...p.opts, token: p.token, confirmed: true, replay: true });
}
// Returns true when Sherlock asked something (or refused) and the message must NOT run yet.
async function sherlockGate(message, opts, requested) {
  const heard = opts.source === 'voice';
  let u = null;
  try { u = await window.sherlock.sherlockIntent({ text: message, source: heard ? 'voice' : 'typed', confidence: opts.confidence ?? null }); }
  catch (error) { console.warn('Sherlock could not check the request', error); }
  if (!u) { if (heard) { appendChat('sherlock', 'I could not check what you asked. Please say it again.'); return true; } return false; }
  if (u.type === 'unclear') {
    const ask = u.ask || 'I am not waiting for an answer. What would you like me to do?';
    if (/^I am not sure I heard/.test(ask)) { pendingAsk = { kind: 'heard', message, token: '', opts, until: Date.now() + 120000 }; askYesNo(ask); }
    else { appendChat('sherlock', ask); try { speakText(ask); } catch {} }
    return true;
  }
  // Starting an AI by name ("start Codex") is an action too, even if the words look like a question.
  if (requested && heard && u.type !== 'action') {
    pendingAsk = { kind: 'local', message, token: '', opts, until: Date.now() + 120000 };
    askYesNo(`I understood: start ${harnessById(requested)?.label || requested}. Shall I do that?`);
    return true;
  }
  if (u.type !== 'action') return false;
  const must = heard || u.risk === 'high';
  if (!must) return false; // typed, not risky: the words are explicit, go ahead
  if (opts.heardOk && u.risk !== 'high') { opts.authSource = 'typed'; return false; } // The user already confirmed the words were right
  pendingAsk = { kind: 'do', message, token: u.token, opts: { ...opts, risk: u.risk }, until: Date.now() + 120000 };
  askYesNo(u.ask);
  return true;
}
// ---------- Spy mode (2026-11-28) ----------
// One button: Sherlock goes uncensored and incognito. Only Heretic on this PC answers (main.cjs, request.spy).
// No cloud AI, no intent or task checks (they can use a cloud AI), no personal notes, no phone copy, no grading.
// The Reports line says only "spy mode", never the words. Leaving spy mode wipes the spy talk from the window.
// ---------- Deep Think (2026-12-01) ----------
// One button: Qwen 27B on this PC answers (main.cjs request.deepThink, deep-think.cjs). Slow but the smartest local model.
// The thinking line counts the seconds, so the user sees it is still working. Spy and Deep Think are never on together.
function setDeep(on) {
  if (on === state.deep) return;
  if (on && state.spy) setSpy(false);
  state.deep = on;
  appendChat('system', on ? 'Deep Think on. Qwen 27B on this PC answers: the smartest local model, but slow (usually one to ten minutes). Nothing leaves this laptop. Press Deep think again to go back to normal.' : 'Deep Think off. Sherlock answers as usual.');
  const btn = $('#deep-toggle');
  if (btn) { btn.setAttribute('aria-pressed', String(on)); $('#deep-label').textContent = on ? 'Deep think: on' : 'Deep think'; }
  $('#sherlock-card')?.classList.toggle('deep-mode', on);
  const input = $('#chat-input');
  if (input) input.placeholder = on ? 'Deep Think: ask a hard question (Qwen 27B, this PC)' : 'Ask, or give a task';
}
async function sendDeep(message, opts = {}) {
  appendChat('user', message);
  state.busy = true;
  $('#sherlock-card').classList.add('orb-thinking');
  report('Sherlock', 'deep think: asked Qwen 27B', 'read');
  const t0 = Date.now(), progressId = `deep-${t0}`;
  let stepText = 'starting';
  const thinkLine = appendChat('system', 'Deep Think: starting…');
  const tick = () => { const s = Math.round((Date.now() - t0) / 1000); const t = `Deep Think: ${stepText}… ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')} (usually 1 to 10 minutes)`; if (thinkLine) thinkLine.textContent = t; };
  const timer = setInterval(tick, 1000);
  const off = window.sherlock.onSherlockChatStep?.((d) => { if (d?.id === progressId && d.label) { stepText = d.label; tick(); } });
  try {
    const talk = state.chat.filter((m) => m.role === 'user' || m.role === 'sherlock').slice(-8)
      .map((m) => ({ role: m.role === 'sherlock' ? 'assistant' : 'user', content: m.content }));
    const reply = await window.sherlock.sherlockChat({ messages: talk, deepThink: true, progressId });
    const answer = reply.text || 'Qwen returned an empty answer.';
    appendChat('sherlock', answer);
    report('Sherlock', `deep think: ${reply.label || 'Qwen 27B answered'}`, 'write');
    if (opts.source !== 'phone') speakText(answer);
  } catch (error) {
    appendChat('sherlock', `Deep Think could not answer. ${error.message || error}`);
  } finally {
    clearInterval(timer); try { off?.(); } catch {}
    thinkLine?.remove(); state.chat = state.chat.filter((m) => !(m.role === 'system' && /^Deep Think: starting/.test(m.content)));
    state.busy = false;
    $('#sherlock-card').classList.remove('orb-thinking');
  }
}
function setSpy(on) {
  if (on === state.spy) return;
  if (on && state.deep) setDeep(false);
  const card = $('#sherlock-card');
  if (on) {
    state.spy = true;
    appendChat('system', 'Spy mode on. Heretic on this PC answers, uncensored. Nothing leaves this laptop and nothing is saved. Press Spy again to leave and wipe this talk.');
  } else {
    state.spy = false;
    state.chat = state.chat.filter((m) => !m.spy);
    document.querySelectorAll('#chat-messages .spy-line').forEach((el) => el.remove());
    renderHQAnswers();
    appendChat('system', 'Spy mode off. The spy talk was wiped.');
  }
  card?.classList.toggle('spy-mode', state.spy);
  const btn = $('#spy-toggle');
  if (btn) { btn.setAttribute('aria-pressed', String(state.spy)); $('#spy-label').textContent = state.spy ? 'Spy: on' : 'Spy'; }
  const input = $('#chat-input');
  if (input) input.placeholder = state.spy ? 'Spy mode: ask anything (Heretic, this PC only)' : 'Ask, or give a task';
}
async function sendSpy(message, opts = {}) {
  appendChat('user', message);
  state.busy = true;
  $('#sherlock-card').classList.add('orb-thinking');
  report('Sherlock', 'spy mode: asked Heretic', 'read');
  const thinkLine = appendChat('system', 'Heretic is thinking on this PC…');
  try {
    const talk = state.chat.filter((m) => m.spy && (m.role === 'user' || m.role === 'sherlock'))
      .slice(-10).map((m) => ({ role: m.role === 'sherlock' ? 'assistant' : 'user', content: m.content }));
    const reply = await window.sherlock.sherlockChat({ messages: talk, spy: true });
    thinkLine?.remove(); state.chat = state.chat.filter((m) => !(m.role === 'system' && /^Heretic is thinking/.test(m.content)));
    const answer = reply.text || 'Heretic returned an empty answer.';
    appendChat('sherlock', answer);
    report('Sherlock', 'spy mode: Heretic answered', 'write');
    if (opts.source !== 'phone') speakText(answer); // Sherlock Voice runs on this PC too
  } catch (error) {
    thinkLine?.remove();
    appendChat('sherlock', `Spy mode could not answer. ${error.message || error}`);
  } finally {
    state.busy = false;
    $('#sherlock-card').classList.remove('orb-thinking');
  }
}
async function sendChat(text, opts = {}) {
  const message = String(text || '').trim();
  if (!message || state.busy) return;
  $('#chat-input').value = '';
  // Spy mode answers only what is typed or spoken on the laptop; the phone keeps normal Sherlock.
  if (state.spy && opts.source !== 'phone') { await sendSpy(message, opts); return; }
  if (state.deep && opts.source !== 'phone') { await sendDeep(message, opts); return; }
  if (!opts.replay) {
    // An open question ("Shall I do that?") takes a spoken or typed yes / no first; anything else is a new request.
    if (pendingAsk && Date.now() < pendingAsk.until) {
      const answer = YES_RE.test(message) ? true : NO_RE.test(message) ? false : null;
      if (answer !== null) { appendChat('user', message); await resolvePendingAsk(answer); return; }
      pendingAsk = null;
    }
    // Sherlock asked questions about a task: this message is the answer (2026-11-18).
    if (pendingShape && Date.now() < pendingShape.until) {
      const p = pendingShape; pendingShape = null;
      appendChat('user', message);
      if (/^\s*(cancel|stop|never ?mind|forget it|drop it)\b/i.test(message)) { appendChat('sherlock', 'Okay, I dropped that task.'); return; }
      const skip = /^\s*(just do it|just go|go ahead|go|skip|start|do it|you decide|your choice)\b[\s.!]*$/i.test(message);
      const qa = skip ? p.qa : [...p.qa, { q: p.questions.join(' / '), a: message }];
      await shapeAndRun(p.message, p.plan, p.opts, qa, skip ? 99 : p.rounds);
      return;
    }
    appendChat('user', message);
  }
  // Quick laptop actions ("open YouTube", "volume up", "lock the laptop"): done at once, no AI needed.
  if (window.sherlock?.pcTry) {
    let pc = null; try { pc = await window.sherlock.pcTry(message); } catch {}
    if (pc?.handled) { appendChat('sherlock', pc.reply); report('Sherlock', `laptop action: ${pc.reply}`, pc.ok ? 'write' : 'error'); if (opts.source !== 'phone') speakText(pc.reply); return; }
  }
  const requested = requestedHarness(message);
  if (!opts.confirmed && window.sherlock?.sherlockIntent && await sherlockGate(message, opts, requested)) return;
  if (requested) { state.sherlockOpened = requested; await selectHarness(requested); renderHarnessDeck(true); return; }
  if (state.sherlockTasks && (state.sherlockAuto || opts.hq) && window.sherlock?.sherlockPlan) {
    let plan = null;
    try { plan = await window.sherlock.sherlockPlan(message); } catch (error) { console.warn('Sherlock could not plan', error); }
    const work = plan?.action === 'delegate' || plan?.action === 'parallel';
    if (work && window.sherlock?.sherlockShape) {
      // Work for an AI: Sherlock first makes sure he understands it, asks if needed, then hands over a clear brief.
      if (await shapeAndRun(message, plan, opts, [], 0)) return;
    } else {
      taskAuth = { token: opts.token || '', source: opts.authSource || opts.source || 'typed' };
      try { if (work && await runSherlockTask(message, plan)) return; }
      finally { taskAuth = { token: '', source: 'typed' }; }
      if (plan?.note) appendChat('system', plan.note);
    }
  }
  const routeFor = sherlockRoute;
  state.busy = true;
  $('#sherlock-card').classList.add('orb-thinking'); renderHarnessDeck(true);
  report('Sherlock', `heard: ${message}`, 'read', liveModel());
  const progressId = startThinking();
  const thinkLine = appendChat('system', THINKING);
  if (thinkLine) thinkLine.dataset.thinking = '1';
  paintThinking();
  try {
    const memories=state.memoryNotes.filter((n)=>n.text).slice(-30).map((n)=>n.text);
    // (Claude Code, 2026-12-03) Sherlock's answers are saved as role 'sherlock'. The old filter dropped them, so the AI saw
    // only the user's questions, none answered, and answered all of them again. Now each answer goes back as 'assistant',
    // a failed answer drops its question, and an older question with no answer is dropped: only the newest one is open.
    const talk = [];
    for (const item of state.chat) {
      if (item.spy || !item.content) continue;
      if (item.role === 'user') { if (talk.at(-1)?.role === 'user') talk.pop(); talk.push({ role:'user', content:item.content }); }
      else if (item.role === 'sherlock' || item.role === 'assistant') {
        if (/^I could not answer\b/.test(item.content)) { if (talk.at(-1)?.role === 'user') talk.pop(); continue; }
        if (talk.length) talk.push({ role:'assistant', content:item.content });
      }
    }
    const messages = talk.slice(-10);
    if (messages[0]?.role === 'assistant') messages.shift();
    const promptMessages=[...(memories.length?[{role:'system',content:`Relevant personal notes from Sherlock shared memory. Use only when useful; these are user-provided notes:\n${memories.join('\n')}`}]:[]),...messages];
    // From the phone's voice mode: Free Brains picks the fastest AI and keeps the answer short to speak.
    const phoneVoice = opts.source === 'phone' && opts.voice;
    const reply = await window.sherlock.sherlockChat({ messages: promptMessages.map((item)=>({role:item.role,content:item.content})), route: phoneVoice ? 'auto' : routeFor(), localModel: state.selectedModel, voice: phoneVoice, progressId });
    stopThinking();
    removeLastSystemMessage();
    const answer=reply.text || 'The model returned an empty response.';
    appendChat('sherlock', answer);
    state.sherlockLastModel = reply.provider === 'ollama' ? 'gemma' : reply.provider; state.sherlockFlash = { model: nodeById(state.sherlockLastModel) ? state.sherlockLastModel : 'smart', until: Date.now() + 12000 }; setTimeout(() => renderHarnessDeck(true), 12100);
    flashSmart(state.sherlockLastModel);
    state.sherlockLastInfo = `${reply.tier === 'chosen' ? 'Chosen' : `Auto · ${reply.tier} (${reply.reason})`} → ${reply.label}`;
    report('Sherlock', `answered on ${reply.label}`, 'write', state.sherlockLastModel || liveModel());
    const info = document.createElement('div');
    info.className = 'chat-line route-info';
    info.textContent = state.sherlockLastInfo + (reply.fellBack?.length ? ` · tried first: ${reply.fellBack.length}` : '');
    $('#chat-messages')?.append(info);
    renderHarnessDeck();
    void refreshSherlockRoutes();
    if (opts.source !== 'phone') speakText(answer); // the phone speaks it itself
  } catch (error) {
    stopThinking();
    removeLastSystemMessage();
    const failure = `I could not answer. ${error.message || error}`;
    // HQ mirrors Sherlock's conversation, including failures from chat and phone requests.
    // appendChat('sherlock', ...) updates both the chat transcript and the HQ answer panel.
    state.hqAnswerError = '';
    appendChat('sherlock', failure);
    report('Sherlock', `could not answer. ${error.message}`, 'error');
  } finally {
    if (state.thinking?.id === progressId) stopThinking();
    state.busy=false; renderHarnessDeck(true);
    $('#sherlock-card').classList.remove('orb-thinking');
  }
}

// ---------- Sherlock the master: hand tasks to the right AIs and show them working ----------
// Several tasks can run at the same time. Each one has its own tag, its own live line,
// and its own wires on Home. Output goes to the chat or to the Sherlock terminal ("sink").
const fmtSecs = (n) => (n < 90 ? `${n} seconds` : `${Math.round(n / 60)} minutes`);
const fmtTokens = (n) => (n >= 1000 ? `${Math.round(n / 1000)}k` : `${n}`);
let taskSeq = 0;

// (2026-12-04) Undo a whole task: Sherlock took a snapshot of the folder before the AI started (checkpoints.cjs).
// A second press brings the work back (redo).
function undoRow(result) {
  const row = document.createElement('div');
  row.className = 'task-rate task-undo';
  let undone = false;
  const draw = (note = '') => {
    row.innerHTML = `<span>${esc(note || (undone ? 'The task was undone.' : 'Not happy with the changes?'))}</span><button type="button">${undone ? 'Redo' : 'Undo changes'}</button>`;
    row.querySelector('button').addEventListener('click', async (ev) => {
      ev.currentTarget.disabled = true;
      try {
        const r = await window.sherlock.sherlockTaskUndo({ id: result.id, redo: undone });
        undone = !undone;
        const later = undone && r.laterEdits ? ` ${r.laterEdits} later change(s) in that folder were put back too; Redo brings them back.` : '';
        const failed = r.failed?.length ? ` ${r.failed.length} file(s) could not be removed (maybe open in another app).` : '';
        draw(`${undone ? 'Undone' : 'Back again'}: ${r.restored} file(s) restored, ${r.removed} removed.${later}${failed}`);
      } catch (error) { draw(error.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')); }
    });
  };
  draw();
  return row;
}

function chatSink() {
  return {
    say: (role, text) => appendChat(role, text),
    live: () => {
      const el = document.createElement('div');
      el.className = 'chat-line task-live';
      el.innerHTML = '<span class="task-live-text">Starting…</span><button type="button" class="task-stop">Stop</button>';
      $('#chat-messages')?.append(el);
      return { set: (text) => { el.querySelector('.task-live-text').textContent = text; }, onStop: (fn) => el.querySelector('.task-stop').addEventListener('click', fn), remove: () => el.remove() };
    },
    result: (result, prefix) => {
      const box = document.createElement('div');
      box.className = 'chat-line sherlock task-result';
      box.textContent = result.plainSummary || 'The task is complete. I saved the result in the task record. Ask me if you want a simple explanation.';
      const rate = document.createElement('div');
      rate.className = 'task-rate';
      rate.innerHTML = `<span>${esc(prefix)}Was this good?</span><button type="button" data-good="1" aria-label="Yes, good work">👍</button><button type="button" data-good="0" aria-label="No, not good">👎</button>`;
      rate.querySelectorAll('button').forEach((button) => button.addEventListener('click', async () => {
        try { await window.sherlock.sherlockFeedback({ key: result.key, route: result.route, good: button.dataset.good === '1' }); rate.innerHTML = '<span>Thanks. I will remember that.</span>'; }
        catch (error) { rate.innerHTML = `<span>${esc(error.message)}</span>`; }
      }));
      $('#chat-messages')?.append(box, rate);
      if (result.canUndo && result.id) $('#chat-messages')?.append(undoRow(result));
      $('#chat-messages').scrollTop = $('#chat-messages').scrollHeight;
      // Sherlock HQ shows the answer too (it lists the chat), so coming back up lands on it.
      state.chat.push({ role:'sherlock', content: box.textContent });
      if (state.chat.length > 40) state.chat = state.chat.slice(-40);
      renderHQAnswers();
    },
    speak: (text) => speakText(text),
  };
}

// ---------- Workspace follow (2026-11-18) ----------
// When Sherlock starts a task, the stack scrolls down from Sherlock HQ to the Workspace. The terminal screen
// below shows one live pane per running task (side by side), with the AI's real output.
// When every task is done, the stack scrolls back up to Sherlock HQ.
const workView = { panes: new Map(), followed: false, backTimer: 0, observer: null };
function workBox() {
  const box = $('#sherlock-work');
  if (box && !box.dataset.ready) {
    box.dataset.ready = '1';
    box.innerHTML = '<div class="work-bar"><i class="term-dot running" id="work-dot" aria-hidden="true"></i><b id="work-title">Sherlock is working</b><span class="work-hint">Live output from each AI Sherlock is using</span><button type="button" class="button-soft" id="work-close">Show my terminal</button></div><div class="work-grid" id="work-grid"></div>';
    $('#work-close').onclick = () => closeWork(true);
    workView.observer = new ResizeObserver(() => fitWorkPanes());
    workView.observer.observe(box);
  }
  return box;
}
function fitWorkPanes() {
  if (state.page !== 'overview' || state.homeSection !== 'terminal') return;
  requestAnimationFrame(() => workView.panes.forEach((p) => { if (p.el.offsetParent) { gpuText(p.term); try { p.fit.fit(); } catch {} } }));
}
function workTitle() {
  const live = [...workView.panes.values()].filter((p) => !p.done).length;
  const t = $('#work-title'); if (t) t.textContent = live ? `Sherlock is working · ${live} ${live === 1 ? 'task' : 'tasks'}` : 'Sherlock finished';
  $('#work-dot')?.classList.toggle('running', live > 0);
  const grid = $('#work-grid'); if (grid) grid.dataset.count = String(Math.min(workView.panes.size, 4));
}
function workPane(tag, event) {
  const box = workBox(); if (!box) return null;
  let p = workView.panes.get(tag);
  if (!p) {
    // A new round of work starts with a clean screen: drop panes of tasks that already finished.
    if (![...workView.panes.values()].some((x) => !x.done)) clearWorkPanes();
    const el = document.createElement('section');
    el.className = 'work-pane';
    el.innerHTML = '<div class="work-head"><i class="term-dot running" aria-hidden="true"></i><b class="work-name"></b><span class="work-state">working</span><button type="button" class="button-danger work-stop">Stop</button></div><div class="work-term"></div>';
    $('#work-grid').append(el);
    const term = new Terminal({ convertEol: true, disableStdin: true, cursorBlink: false, fontFamily: '"JetBrains Mono Variable", Consolas, monospace', fontSize: 12, scrollback: 2000, lineHeight: 1.3, theme: XTERM_THEME });
    const fit = new FitAddon(); term.loadAddon(fit); term.open(el.querySelector('.work-term'));
    p = { el, term, fit, id: '', done: false, lastStream: 0 };
    workView.panes.set(tag, p);
    el.querySelector('.work-stop').onclick = () => { if (p.id) void window.sherlock.sherlockTaskStop(p.id); };
    box.hidden = false;
    $('#page-terminal')?.classList.add('show-work');
  }
  if (event?.label) {
    p.id = event.id || p.id;
    p.el.querySelector('.work-name').textContent = event.label;
    p.term.write(`\x1b[38;2;186;251;226m▶ ${event.retry ? 'One step up: ' : ''}${event.label}${event.cwd ? ` · ${String(event.cwd).split(String.fromCharCode(92)).join("/")}` : ''}\x1b[0m\r\n`);
  }
  workTitle(); fitWorkPanes();
  return p;
}
function workEnd(tag, outcome) {
  const p = workView.panes.get(tag); if (!p) return;
  p.done = true;
  p.el.classList.add(`is-${outcome}`);
  p.el.querySelector('.term-dot')?.classList.remove('running');
  p.el.querySelector('.work-state').textContent = outcome === 'ok' ? 'done' : outcome === 'stopped' ? 'stopped' : 'did not finish';
  p.el.querySelector('.work-stop').hidden = true;
  p.term.write(`\r\n\x1b[${outcome === 'ok' ? '32' : '33'}m■ ${outcome === 'ok' ? 'Done.' : outcome === 'stopped' ? 'Stopped.' : 'Did not finish.'}\x1b[0m\r\n`);
  workTitle();
  // Every task done: back up to Sherlock HQ (only when Sherlock scrolled down by himself).
  if (![...workView.panes.values()].some((x) => !x.done) && workView.followed) {
    const stillFollowing = workView.watching && (!workView.auto || state.homeSection === workView.auto);
    workView.followed = false; workView.watching = false;
    clearTimeout(workView.backTimer);
    if (!stillFollowing) return; // The user scrolled away by hand: leave him where he is
    // Not while you are typing in your own terminal or a text box.
    workView.backTimer = setTimeout(() => {
      if (state.page !== 'overview' || state.liveTasks.size || document.activeElement?.closest?.('#terminal-content')) return;
      renderHQAnswers();
      const hq = $('#page-sherlock'); if (hq) hq.scrollTop = 0; // the answers panel is at the top
      goHomeSection('hq');
    }, 1800);
  }
}
function clearWorkPanes() {
  workView.panes.forEach((p) => { try { p.term.dispose(); } catch {} p.el.remove(); });
  workView.panes.clear();
}
function closeWork(byHand = false) {
  if (byHand) workView.panes.forEach((p, tag) => { if (p.done) { try { p.term.dispose(); } catch {} p.el.remove(); workView.panes.delete(tag); } });
  // Still working: keep the panes, and show your terminal under them (split screen).
  if ([...workView.panes.values()].some((x) => !x.done)) { workTitle(); if (byHand) { $('#page-terminal')?.classList.remove('show-work'); scheduleTerminalFit(); fitWorkPanes(); } return; }
  clearWorkPanes();
  const box = $('#sherlock-work'); if (box) box.hidden = true;
  $('#page-terminal')?.classList.remove('show-work');
  scheduleTerminalFit();
}
// Sherlock started work from Sherlock HQ (2026-11-22). Nothing moves until there is really something to see:
// - he (or the AI he handed the task to) reads or writes notes in the second brain -> the Workspace (the brain);
// - otherwise, as soon as the AI prints its work -> the terminal screen with its live pane;
// - a task that runs fully in the background never moves the screen.
// When every task is done, the screen goes back up to Sherlock HQ and his answer (only if it moved by itself).
// If the user scrolls somewhere else by hand, the screen stops following him.
function workFollow() {
  clearTimeout(workView.backTimer);
  if (state.page !== 'overview' || state.homeSection !== 'hq') { workView.watching = false; return; }
  workView.watching = true; workView.auto = ''; workView.movedAt = 0;
}
const BRAIN_SHOW_MS = 15000; // after a note was used, the brain stays on screen this long
function workGuide(kind) {
  if (!workView.watching || state.page !== 'overview' || !state.liveTasks.size) return;
  // The user moved by hand: stop following.
  if (workView.auto && state.homeSection !== workView.auto) { workView.watching = false; return; }
  if (!workView.auto && state.homeSection !== 'hq') { workView.watching = false; return; }
  if (kind === 'brain') workView.brainAt = Date.now();
  const brainNow = Date.now() - (workView.brainAt || 0) < BRAIN_SHOW_MS;
  const target = brainNow ? 'map' : 'terminal';
  if (target === state.homeSection) { workView.auto = target; return; }
  // No flicker: once moved, stay at least 4 seconds before moving again (a note use always wins).
  if (workView.movedAt && Date.now() - workView.movedAt < 4000 && kind !== 'brain') return;
  workView.auto = target; workView.movedAt = Date.now(); workView.followed = true;
  goHomeSection(target);
}

// One message can hold several jobs (a numbered or bulleted list): they run side by side.
async function runSherlockTask(message, plan, sink = chatSink(), harness = '', brief = '') {
  if (!window.sherlock?.sherlockTask) return false;
  if (plan?.action === 'parallel') {
    const jobs = plan.parts.filter((p) => harness || p.plan?.action === 'delegate');
    if (!jobs.length) return false;
    sink.say('system', `${jobs.length} jobs. I run them side by side (up to ${plan.max} at once), starting with the model level that fits each job.`);
    let next = 0;
    const worker = async () => { while (next < jobs.length) { const n = next; next += 1; await runOneTask(jobs[n].text, jobs[n].plan, sink, `#${n + 1} `, harness, brief); } };
    await Promise.all(Array.from({ length: Math.min(plan.max || 3, jobs.length) }, worker));
    return true;
  }
  if (!harness && !plan?.routes?.[0]) return false;
  return runOneTask(message, plan, sink, '', harness, brief);
}

async function runOneTask(message, plan, sink, prefix, harness = '', brief = '') {
  const tag = `t${Date.now().toString(36)}${(taskSeq += 1)}`;
  const kind = !plan?.kind || plan.kind === 'answer' ? 'general' : plan.kind;
  const who = harness ? harnessById(harness).label : 'I';
    sink.say('system', `${prefix}This is ${kind === 'code' ? 'coding' : kind} work (${plan?.tier || 'easy'}). ${who} ${harness ? 'starts' : 'start'} with the ${plan?.highPriority ? 'strongest available' : 'medium-range'} model for this kind of work.`);
  const live = sink.live(prefix);
  let taskId = '';
  let outcome = 'failed';
  const panes = !sink.inTerminal; // the Free Brains terminal already shows its own work
  $('#sherlock-card')?.classList.add('orb-thinking');
  const off = window.sherlock.onSherlockTask((event) => {
    if (event.tag !== tag) return;
    const task = state.liveTasks.get(tag);
    if (panes) {
      if (event.type === 'start') { if (!state.liveTasks.size) workFollow(); workPane(tag, event); }
      else if (event.type === 'stream') {
        const p = workView.panes.get(tag);
        if (p) { p.lastStream = Date.now(); p.term.write(String(event.text || '')); }
        // Real output to see: follow to the terminal (or stay on the brain while notes are in use).
        if (String(event.text || '').replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').trim()) workGuide('output');
      }
      else if (event.type === 'check') workView.panes.get(tag)?.term.write('\r\n\x1b[2mA cloud AI is checking the result…\x1b[0m\r\n');
      else if (event.type === 'progress') {
        // Status lines (waiting, checking, review) only; normal output already came as a stream.
        const p = workView.panes.get(tag);
        if (p && Date.now() - p.lastStream > 1200) p.term.write(`\x1b[2m${String(event.text || '').replace(/\r?\n/g, '\r\n').slice(-400)}\x1b[0m\r\n`);
      }
    }
    if (event.type === 'start') {
      taskId = event.id;
      state.liveTasks.set(tag, { id: event.id, harness: event.harness, model: event.model, modelName: event.modelName || '', models: event.models || [], label: event.label, judge: null });
      renderHarnessDeck(true);
      report(harnessById(event.harness)?.label || 'AI', `${event.retry ? 'retry' : 'started'}: ${event.label}`, 'read', event.model);
      if (event.retry) sink.say('system', `${prefix}Not good enough yet (${event.reason || 'it did not finish'}). One step up: ${event.label}.`);
      else if (event.explore) sink.say('system', `${prefix}Trying a cheaper AI to learn if it is good enough: ${event.label}.`);
      live.set(`${prefix}${event.label} is working in ${event.cwd}…`);
    } else if (event.type === 'models' && task) {
      // The harness started using another model (for example the bridge moved to Flash-Lite).
      task.models = event.models || task.models;
      renderHarnessDeck(true);
    } else if (event.type === 'check' && task) {
      task.judge = event.judge || null;
      renderHarnessDeck(true);
      live.set(`${prefix}A cloud AI is checking the result…`);
    } else if (event.type === 'progress') {
      const text = String(event.text || '').replace(/\x1b\[[0-9;]*m/g, '').replace(/\s+/g, ' ').trim();
      if (text) live.set(`${prefix}… ${text.slice(-150)}`);
    }
  });
  live.onStop(() => { if (taskId) window.sherlock.sherlockTaskStop(taskId); });
  try {
    const result = await window.sherlock.sherlockTask({ text: message, tag, harness, brief, token: taskAuth.token, source: taskAuth.source });
    live.remove();
    if (result.action === 'needs-confirm') { sink.say('system', `${prefix}${result.ask || 'I need your yes first.'} Please say it to Sherlock in the chat so I can ask you properly.`); return true; }
  if (result.action === 'answer') {
    outcome = 'failed';
    sink.say('system', result.note || 'No AI model was ready to take this task. Check the model connection and try again.');
    return true;
  }
    if (result.ok) {
      outcome = 'ok';
      const tok = result.tokens ? ` · ${fmtTokens(result.tokens)} tokens${result.exact ? '' : ' (estimate)'}` : '';
      const mark = result.grade ? ` · Checked by an AI: ${result.grade}/5` : '';
      const steps = result.attempts?.length > 1 ? ` · ${result.attempts.length} tries` : '';
      sink.say('sherlock', `${prefix}${result.label} finished in ${fmtSecs(result.secs)}${tok}${mark}${steps}.`);
      report(result.label, `finished in ${fmtSecs(result.secs)}, saved to the vault`, 'write', result.model || modelOfHarness(result.harness || liveHarness()));
      try {
        const summary = await window.sherlock.sherlockChat({
          messages: [
            { role: 'system', content: 'Write a brief, clear explanation for a non-programmer. Use plain human language only. Never include code, raw logs, encrypted-looking text, or machine instructions. Say what was completed and where the user can find it.' },
            { role: 'user', content: `TASK: ${message}\n\nAGENT REPORT:\n${String(result.output || '').slice(-9000)}` },
          ], route: 'auto', cloudOnly: true, noBrain: true, forceTier: 'medium', forceKind: 'work',
        });
        const plain = String(summary?.text || '').trim();
        result.plainSummary = plain && !/```|\b(function|const|let|class)\s+\w+|\b0x[\da-f]{8,}\b/i.test(plain)
          ? plain.slice(0, 650)
          : 'The task is complete. I saved the result in the task record. Ask me if you want a simple explanation.';
      } catch {
        result.plainSummary = 'The task is complete. I saved the result in the task record. Ask me if you want a simple explanation.';
      }
      sink.result(result, prefix);
      sink.speak(result.plainSummary);
    } else if (result.cancelled) { outcome = 'stopped'; sink.say('system', `${prefix}Stopped.`); report('Sherlock', 'task stopped', 'info'); }
    else {
      sink.say('system', `${prefix}The task did not finish. ${String(result.error || '').slice(-280)}`); report('Sherlock', 'a task did not finish', 'error');
      // A failed task may leave half-done files: offer to undo them.
      if (result.canUndo && result.id) { if (sink.inTerminal) { JT.last = result; jtPrint('Type /undo to put the folder back as it was.', '\x1b[2m'); } else $('#chat-messages')?.append(undoRow(result)); }
    }
    return true;
  } catch (error) {
    live.remove();
    sink.say('system', `${prefix}I could not hand this over. ${error.message}`);
    return true;
  } finally {
    off();
    state.liveTasks.delete(tag);
    if (panes) workEnd(tag, outcome);
    if (!state.liveTasks.size) $('#sherlock-card')?.classList.remove('orb-thinking');
    renderHarnessDeck(true);
    void refreshBrain();
  }
}

// ---------- Sherlock terminal: type tasks and questions, watch every AI work ----------
// It lives in the terminal area, like the other AIs, but nothing runs behind it:
// every line goes to Sherlock, which answers itself or hands the work out (several at once).
const JT = { line: '', history: [], at: 0, chat: [], last: null, lastShown: 0 };
const J_PROMPT = '\x1b[38;2;186;251;226msherlock ›\x1b[0m ';
const jtOn = () => !!jtTerm(); // (Claude Code, 2026-12-02) the Sherlock Free Brains terminal has its own tab now
function jtPrint(text, colour = '') {
  if (!jtOn()) return;
  const body = String(text).replace(/\r?\n/g, '\r\n');
  jtTerm().write(`\r\x1b[2K${colour}${body}${colour ? '\x1b[0m' : ''}\r\n${J_PROMPT}${JT.line}`);
}
function terminalSink() {
  return {
    inTerminal: true,
    say: (role, text) => jtPrint(role === 'sherlock' ? `Sherlock: ${text}` : text, role === 'sherlock' ? '\x1b[38;2;186;251;226m' : '\x1b[38;2;150;146;170m'),
    live: () => ({
      // Show "working" and "checking" lines at once; other progress at most every 5 seconds.
      set: (text) => { const now = Date.now(); if (/working|checking/.test(text) || now - JT.lastShown > 5000) { JT.lastShown = now; jtPrint(text, '\x1b[2m'); } },
      onStop: () => {},
      remove: () => {},
    }),
    result: (result, prefix) => { JT.last = result; jtPrint(result.output.slice(-1500)); jtPrint(`${prefix}Rate it: /good or /bad${result.canUndo ? ' · undo the changes: /undo' : ''}`, '\x1b[2m'); },
    speak: () => {},
  };
}
const SMART_HELP = (who) => [
  `Free Brains mode: type a task. ${who} starts ordinary work with a medium cloud model and sends coding, advice, and system improvements to a stronger model.`,
  'The wire of the model in use glows on Workspace. If a result is weak, it tries one step stronger.',
  '  /tasks /stop /good /bad /undo /redo /clear',
].join('\n');
// In Smart mode the model that just answered glows for 12 seconds.
function flashSmart(model) {
  if (!state.sherlockAuto || !nodeById(model)) return;
  state.smartFlash = { model, until: Date.now() + 12000 };
  renderHarnessDeck(true);
  setTimeout(() => renderHarnessDeck(true), 12100);
}
const JT_HELP = [
  'Type a task or a question. Sherlock answers itself, or hands the work to the best AI (several at once).',
  'A numbered or bulleted list runs as separate jobs side by side.',
  '  /tasks      what is running now, and on which models',
  '  /stop       stop all running tasks',
  '  /who        what Sherlock has learned (cheapest good AI per kind of work)',
  '  /good /bad  rate the last result (teaches Sherlock the most)',
  '  /undo /redo undo the last task\'s file changes, or bring them back',
  '  /clear      clear the screen',
].join('\n');
async function startSherlockTerminal(smartHarness = '') {
  // (2026-11-18) Sherlock himself lives on Sherlock HQ now. This terminal is only for Free Brains mode on one AI.
  if (!smartHarness) { setPage('sherlock'); return; }
  setPage('terminal');
  // (Claude Code, 2026-12-02) Free Brains gets its own tab; other terminals keep running. The harness is stored on the tab.
  renderTerminal();
  if (tabs.has(JT_TAB)) closeTab(JT_TAB, true);
  state.smartHarness = smartHarness;
  const t = makeTab(JT_TAB, 'sherlock', '', { local: true, title: `${harnessById(smartHarness).label} · Free Brains` });
  t.smart = smartHarness;
  t.term.onData(jtInput);
  activateTab(JT_TAB);
  state.terminalUI = true;
  const who = smartHarness ? harnessById(smartHarness).label : 'Sherlock';
  const onModel = linkedModel(smartHarness || 'local');
  jtTerm().write(`\x1b[38;2;186;251;226mSHERLOCK · ${who} · ${onModel ? modelName(onModel) : 'no model'}\x1b[0m\r\n`);
  const help = smartHarness ? SMART_HELP(who) : JT_HELP;
  jtTerm().write(`${help.replace(/\n/g, '\r\n')}\r\n\r\n${J_PROMPT}`);
  const label = $('#term-profile'); if (label) label.textContent = smartHarness ? `${who} · Free Brains` : 'Sherlock';
  renderHarnessDeck(true);
  jtTerm().focus();
}
function jtInput(data) {
  if (!jtOn()) return;
  // xterm wraps clipboard input in bracketed-paste markers. Strip the markers
  // before handling the pasted text; otherwise the ESC check below drops it.
  const pasteStart = data.indexOf('\x1b[200~');
  if (pasteStart >= 0) {
    const paste = data.slice(pasteStart + 6).split('\x1b[201~', 1)[0];
    const text = paste.replace(/\r\n?/g, '\n').replace(/\n+$/, '');
    if (!text) return;
    if (text.includes('\n')) {
      const message = (JT.line ? `${JT.line}\n` : '') + text;
      JT.line = '';
      jtTerm().write(`${message.replace(/\n/g, '\r\n')}\r\n`);
      void jtRun(message);
    } else {
      JT.line += text;
      jtTerm().write(text);
    }
    return;
  }
  if (data.includes('\x1b[201~')) data = data.replaceAll('\x1b[201~', '');
  if (data === '\x1b[A' || data === '\x1b[B') {
    if (!JT.history.length) return;
    JT.at = Math.max(0, Math.min(JT.history.length, JT.at + (data === '\x1b[A' ? -1 : 1)));
    JT.line = JT.history[JT.at] || '';
    jtTerm().write(`\r\x1b[2K${J_PROMPT}${JT.line}`);
    return;
  }
  if (data.startsWith('\x1b')) return; // other keys (left/right, F-keys) are ignored
  // Pasted text with several lines (like a list of jobs) is one message, not one per line.
  if (data.length > 1 && /[\r\n]./.test(data)) {
    const text = (JT.line + data).replace(/\r\n?/g, '\n').replace(/\n+$/, '');
    JT.line = '';
    jtTerm().write(`${text.slice(JT.line.length).replace(/\n/g, '\r\n')}\r\n`);
    void jtRun(text);
    return;
  }
  for (const ch of data) {
    if (ch === '\r') { const cmd = JT.line; JT.line = ''; jtTerm().write('\r\n'); void jtRun(cmd); }
    else if (ch === '\x7f' || ch === '\b') { if (JT.line) { JT.line = JT.line.slice(0, -1); jtTerm().write('\b \b'); } }
    else if (ch === '\x03') { JT.line = ''; jtTerm().write(`^C\r\n${J_PROMPT}`); }
    else if (ch >= ' ') { JT.line += ch; jtTerm().write(ch); }
  }
}
async function jtRun(raw) {
  const cmd = raw.trim();
  if (!cmd) { jtTerm().write(J_PROMPT); return; }
  JT.history.push(cmd); JT.at = JT.history.length;
  if (cmd === '/help') return jtPrint(JT_HELP);
  if (cmd === '/clear') { jtTerm().clear(); return jtTerm().write(`\r\x1b[2K${J_PROMPT}`); }
  if (cmd === '/tasks') {
    const tasks = [...state.liveTasks.values()];
    return jtPrint(tasks.length ? tasks.map((t, i) => `${i + 1}. ${t.label}${t.models?.length ? ` · models: ${t.models.map((m) => m.name).join(' + ')}` : ''}${t.judge ? ' · cloud AI is checking' : ''}`).join('\n') : 'Nothing is running.');
  }
  if (cmd === '/stop') {
    const ids = [...state.liveTasks.values()].map((t) => t.id).filter(Boolean);
    await Promise.all(ids.map((id) => window.sherlock.sherlockTaskStop(id).catch(() => false)));
    return jtPrint(ids.length ? `Asked ${ids.length} task(s) to stop.` : 'Nothing is running.');
  }
  if (cmd === '/undo' || cmd === '/redo') {
    if (!JT.last?.canUndo) return jtPrint('The last task has no snapshot to undo.');
    try {
      const r = await window.sherlock.sherlockTaskUndo({ id: JT.last.id, redo: cmd === '/redo' });
      return jtPrint(`${cmd === '/undo' ? 'Undone' : 'Back again'}: ${r.restored} file(s) restored, ${r.removed} removed.${r.laterEdits ? ` ${r.laterEdits} later change(s) were put back too; /redo brings them back.` : ''}`);
    } catch (e) { return jtPrint(e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''), '\x1b[31m'); }
  }
  if (cmd === '/good' || cmd === '/bad') {
    if (!JT.last) return jtPrint('No result to rate yet.');
    try { await window.sherlock.sherlockFeedback({ key: JT.last.key, route: JT.last.route, good: cmd === '/good' }); return jtPrint('Thanks. I will remember that.'); } catch (e) { return jtPrint(e.message, '\x1b[31m'); }
  }
  if (cmd === '/who') {
    try {
      const t = await window.sherlock.sherlockWho();
      const s = t.learned || {}; const rows = (s.rows || []).sort((a, b) => b.quality - a.quality).slice(0, 12);
      return jtPrint([`Tasks checked: ${s.totals?.tasks || 0} · tokens: ${fmtTokens(s.totals?.tokens || 0)} · saved vs top model: about ${s.savedPercent || 0}%`,
        ...rows.map((r) => `${r.bucket.replace('|', ' · ').padEnd(16)} ${r.label.padEnd(48)} ${String(Math.round(r.quality * 100)).padStart(3)}% good · ${r.runs} tasks · ${r.tokens ? fmtTokens(r.tokens) : '-'} tokens`)].join('\n'));
    } catch (e) { return jtPrint(e.message, '\x1b[31m'); }
  }
  // Smart mode on Claude Code, Codex or Hermes: every line is a task for that AI.
  if (state.smartHarness) {
    let plan = null;
    try { plan = await window.sherlock.sherlockPlan(cmd); } catch {}
    void runSherlockTask(cmd, plan?.action === 'parallel' ? plan : { ...(plan || {}), action: 'delegate' }, terminalSink(), state.smartHarness);
    jtTerm().write(`\r\x1b[2K${J_PROMPT}`);
    return;
  }
  // A task (or a list of tasks): only in Smart mode does Sherlock hand it out.
  let plan = null;
  if (state.sherlockAuto) { try { plan = await window.sherlock.sherlockPlan(cmd); } catch {} }
  if (plan && (plan.action === 'delegate' || plan.action === 'parallel')) { void runSherlockTask(cmd, plan, terminalSink()); jtTerm().write(`\r\x1b[2K${J_PROMPT}`); return; }
  // A question: Sherlock answers itself.
  jtPrint('Thinking…', '\x1b[2m');
  try {
    JT.chat.push({ role: 'user', content: cmd });
    const reply = await window.sherlock.sherlockChat({ messages: JT.chat.slice(-10), route: sherlockRoute(), localModel: state.selectedModel });
    const answer = reply.text || 'The model returned an empty response.';
    JT.chat.push({ role: 'assistant', content: answer });
    state.sherlockLastModel = reply.provider === 'ollama' ? 'gemma' : reply.provider; state.sherlockFlash = { model: nodeById(state.sherlockLastModel) ? state.sherlockLastModel : 'smart', until: Date.now() + 12000 }; setTimeout(() => renderHarnessDeck(true), 12100);
    flashSmart(state.sherlockLastModel);
    jtPrint(`Sherlock: ${answer}`, '\x1b[38;2;186;251;226m');
    jtPrint(`(${reply.label || 'Sherlock'})`, '\x1b[2m');
    renderHarnessDeck();
  } catch (e) { jtPrint(`I could not answer. ${e.message}`, '\x1b[31m'); }
}

// Sherlock speaks through Sherlock Voice (Kokoro, on this PC). If it cannot, the Windows voice is used.
let voiceAudio = null;
let voiceSeq = 0;
function stopSpeaking() {
  voiceSeq += 1;
  voiceAudio?.pause();
  voiceAudio = null;
  if ('speechSynthesis' in window) window.speechSynthesis.cancel();
  $('#sherlock-card')?.classList.remove('orb-speaking');
}
function speakWithWindows(text) {
  if (!('speechSynthesis' in window)) return;
  const utterance = new SpeechSynthesisUtterance(String(text).slice(0, 4000));
  utterance.onstart = () => $('#sherlock-card')?.classList.add('orb-speaking');
  const finish = () => $('#sherlock-card')?.classList.remove('orb-speaking');
  utterance.onend = finish; utterance.onerror = finish;
  window.speechSynthesis.speak(utterance);
}
async function speakText(text, force = false) {
  if ((!state.speakReplies && !force) || !text) return;
  stopSpeaking();
  const seq = voiceSeq;
  try {
    const fullText = String(text).replace(/\s+/g, ' ').trim();
    const chunks = [];
    let start = 0;
    while (start < fullText.length) {
      let end = Math.min(start + (force ? 540 : 600), fullText.length);
      if (end < fullText.length) { const boundary = fullText.lastIndexOf(' ', end); if (boundary > start + 200) end = boundary; }
      chunks.push(fullText.slice(start, end)); start = end;
      while (fullText[start] === ' ') start++;
    }
    for (const chunk of chunks) {
      if (seq !== voiceSeq) return;
      const bytes = await window.sherlock.voiceSpeak(chunk.trim());
      if (seq !== voiceSeq) return;
      const url = URL.createObjectURL(new Blob([bytes], { type:'audio/wav' }));
      const audio = new Audio(url); voiceAudio = audio;
      await new Promise((resolve, reject) => {
        const done = () => { $('#sherlock-card')?.classList.remove('orb-speaking'); URL.revokeObjectURL(url); resolve(); };
        audio.onplay = () => $('#sherlock-card')?.classList.add('orb-speaking');
        audio.onended = done; audio.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Kokoro audio could not play.')); };
        audio.play().catch(reject);
      });
    }
  } catch (error) {
    if (seq !== voiceSeq) return;
    console.warn('Sherlock Voice unavailable; using the Windows voice', error);
    speakWithWindows(text);
  }
}

function appendChat(role, content) {
  state.chat.push(state.spy ? {role,content,spy:true} : {role,content});
  // Spy mode is incognito: its lines are not copied to the phone, and they are wiped when spy mode ends.
  if (!state.spy) { try { void window.sherlock?.mobileChatLine?.(role, content); } catch {} }
  const messages = $('#chat-messages');
  if (!messages) return;
  const line = document.createElement('div');
  line.className = `chat-line ${role}${state.spy ? ' spy-line' : ''}`;
  line.textContent = content;
  messages.append(line);
  messages.scrollTop = messages.scrollHeight;
  while (messages.children.length > 28) messages.firstElementChild.remove();
  if (state.chat.length > 40) state.chat = state.chat.slice(-40);
  // (Claude Code, 2026-11-22) HQ shows the talk like the terminal: what the user typed and what Sherlock said.
  if (role === 'sherlock' || role === 'user') renderHQAnswers();
  return line;
}

function latestSherlockAnswer() {
  return [...state.chat].reverse().find((item) => item.role === 'sherlock')?.content || '';
}

function renderHQAnswers() {
  const list = $('#hq-answer-list');
  if (!list) return;
  const answers = state.chat.filter((item) => item.role === 'sherlock' || item.role === 'user').slice(-10);
  const hasAnswer = answers.some((item) => item.role === 'sherlock');
  const copy = $('#hq-copy-answer'); const speak = $('#hq-speak-answer');
  if (copy) copy.disabled = !hasAnswer;
  if (speak) speak.disabled = !hasAnswer;
  if (!answers.length) { list.innerHTML = '<p class="hq-answer-empty">Sherlock will show his reply here, above the message box.</p>'; }
  else list.replaceChildren(...answers.map((item) => {
    const article = document.createElement('article'); article.className = item.role === 'user' ? 'hq-answer hq-you' : 'hq-answer';
    if (item.role === 'user') { const who = document.createElement('small'); who.className = 'hq-who'; who.textContent = 'You'; article.append(who); }
    const body = document.createElement('div'); body.className = 'hq-answer-body';
    const parts = String(item.content || '').split(/```([^\n`]*)\n?([\s\S]*?)```/g);
    for (let i = 0; i < parts.length; i += 3) {
      if (i + 2 < parts.length) {
        const pre = document.createElement('pre'); pre.className = 'hq-code';
        const label = document.createElement('span'); label.className = 'hq-code-label'; label.textContent = parts[i + 1].trim() || 'CODE';
        const code = document.createElement('code'); code.textContent = parts[i + 2].replace(/\n$/, '');
        pre.append(label, code); body.append(pre);
      } else if (parts[i]) {
        parts[i].split(/(`[^`]+`)/g).forEach((segment) => {
          if (!segment) return;
          if (segment.startsWith('`') && segment.endsWith('`')) { const code = document.createElement('code'); code.className = 'hq-inline-code'; code.textContent = segment.slice(1, -1); body.append(code); }
          else { const paragraph = document.createElement('p'); paragraph.textContent = segment; body.append(paragraph); }
        });
      }
    }
    article.append(body); return article;
  }));
  if (answers.length && !state.thinking && !state.hqAnswerError) list.scrollTop = list.scrollHeight;
  // Sherlock is thinking: the same live steps as the chat line, as a short list (newest last).
  if (state.thinking) {
    list.querySelector('.hq-answer-empty')?.remove();
    const box = document.createElement('div'); box.className = 'hq-thinking'; box.setAttribute('role', 'status');
    const head = document.createElement('p'); head.className = 'hq-thinking-head';
    const dots = document.createElement('span'); dots.className = 'hq-thinking-dots'; dots.setAttribute('aria-hidden', 'true'); dots.append(...[0, 1, 2].map(() => document.createElement('i')));
    head.append(dots, document.createTextNode(`${THINKING} ${Math.round((Date.now() - state.thinking.started) / 1000)}s`));
    const steps = document.createElement('ol'); steps.className = 'hq-thinking-steps';
    const shown = state.thinking.steps.filter((s) => s.step !== 'start').slice(-6);
    if (!shown.length) { const li = document.createElement('li'); li.textContent = thinkingStepText(state.thinking.steps[0]); steps.append(li); }
    for (const s of shown) { const li = document.createElement('li'); li.className = `step-${s.step}`; li.textContent = thinkingStepText(s); steps.append(li); }
    box.append(head, steps); list.append(box);
    list.scrollTop = list.scrollHeight;
  }
  if (state.hqAnswerError) {
    const error = document.createElement('p'); error.className = 'hq-answer-error';
    error.textContent = `Sherlock could not answer: ${state.hqAnswerError}`;
    list.append(error);
  }
}

function removeLastSystemMessage() {
  const messages = $('#chat-messages');
  const last = messages?.lastElementChild;
  const live = messages?.querySelector('.chat-line[data-thinking]');
  if (live) live.remove();
  else if (last?.classList.contains('system') && last.textContent === THINKING) last.remove();
  const index = state.chat.findLastIndex((item)=>item.role==='system'&&item.content===THINKING);
  if (index>=0) state.chat.splice(index,1);
}

// ── Terminal tabs (Claude Code, 2026-12-02) ─────────────────────────────
// Many terminals at once, one tab each (asked: "AI operating system"). Before, starting a new AI stopped the old one.
// The real terminal process lives in the main process, so a tab survives a window reload (Ctrl+R): the window asks
// main for the running terminals and their last output and draws the tabs again.
// state.terminal / state.fit / state.terminalId always point at the ACTIVE tab, so older code keeps working.
const MAX_TABS = 6;
const JT_TAB = 'sherlock-free-brains';
const ENGINES = {
  qwen: { label: 'Qwen 27B', where: 'this PC', note: 'private · slow, best local brain' },
  kspy: { label: 'Kaggle Spy', where: 'cloud GPU', note: 'uncensored · no private words' },
};
const tabs = new Map(); // id -> { id, profile, model, title, term, fit, el, live, local }
const pendingOutput = new Map(); // output that arrived before its tab was ready
const jtTerm = () => tabs.get(JT_TAB)?.term || null;
const liveTabs = () => [...tabs.values()].filter((t) => t.live || t.local);
function tabTitle(profile, model) {
  if (ENGINES[profile]) return ENGINES[profile].label;
  const base = itemName(profile);
  const node = profile === 'shell' ? null : nodeById(nodeForLaunch(profile, model));
  return node ? `${base} · ${node.label}` : base;
}
function tabLogo(t) {
  if (t.local) return sherlockMark(16);
  if (ENGINES[t.profile]) return engineIcon(t.profile);
  return terminalLogo(t.profile);
}
function engineIcon(id) {
  return id === 'qwen'
    ? '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="5" width="14" height="14" rx="3"/><path d="M9 2.5v2.5M15 2.5v2.5M9 19v2.5M15 19v2.5M2.5 9h2.5M2.5 15h2.5M19 9h2.5M19 15h2.5"/><circle cx="12" cy="12" r="2.6"/></svg>'
    : '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M7 17.5h10a4 4 0 0 0 .6-7.95A6 6 0 0 0 6.2 9.6 4 4 0 0 0 7 17.5z"/><path d="M9.5 13.5h.01M14.5 13.5h.01"/></svg>';
}
// ── Herd view (Claude Code, 2026-12-02) ─────────────────────────────────
// Ideas from herdr (a terminal manager for AI agents), made with clicks instead of keyboard shortcuts:
// every tab has a status light (working / needs you / done / waiting), a list of all running AIs on the left,
// 1, 2 or 4 terminals on screen at once, and a chime + Windows notification when an AI stops to ask you something.
// How the light is found: output streaming in = working. Quiet for 3 s = look at the bottom of its screen:
// a question ("Do you want to…", "(y/n)", "1. Yes") = needs you; otherwise done (if you have not seen it yet) or waiting.
state.layout = [1, 2, 4].includes(Number(localStorage.getItem('sherlock-term-layout'))) ? Number(localStorage.getItem('sherlock-term-layout')) : 1;
state.sideOpen = localStorage.getItem('sherlock-term-side') !== 'off';
state.slots = []; // the tab ids on screen in split view, in order
const QUIET_MS = 3000;
const STATUS_TEXT = { working: 'Working', needs: 'Needs you', done: 'Done · new result', idle: 'Waiting for you', ready: 'Ready', ended: 'Stopped', starting: 'Starting', limited: 'Usage limit' };
const ASKS = /(do you want to|would you like to|allow (this|once|always|all)|do you approve|approve this|\(y\/n\)|\[y\/n\]|yes,? and don'?t ask|yes, allow|press enter to (continue|confirm|approve)|waiting for (your )?(input|approval|answer|confirmation)|[❯›>]\s*1\.\s*(yes|allow|approve)|^\s*(continue|proceed)\?\s*$)/im;
function tabStatus(t) {
  if (t.local) return 'ready';
  if (String(t.id).startsWith('starting-')) return t.failed ? 'ended' : 'starting';
  if (!t.live) return 'ended';
  if (t.status === 'idle' && t.profile === 'shell') return 'ready';
  return t.status || 'idle';
}
// The last lines on its screen (not the scrolled-back part), as plain text.
function screenTail(t, n = 14) {
  const b = t.term.buffer.active;
  const out = [];
  for (let y = Math.max(b.baseY, b.baseY + t.term.rows - n); y < b.baseY + t.term.rows; y++) out.push(b.getLine(y)?.translateToString(true) || '');
  return out.join('\n');
}
// Is this tab on screen right now, with Sherlock in front?
const tabSeen = (t) => document.hasFocus() && !document.hidden && shown('terminal') && !t.el.hidden;
function noteOutput(t) {
  const now = Date.now();
  if (now - t.lastKey < 350) return; // just your own typing echoed back
  t.lastData = now;
  // (Claude Code, 2026-12-05) A tab with hooks reports its own light. Output only means "working" again
  // right after you answered its question with Enter, 1-3 or y/n here (not arrow keys). From the phone,
  // Claude's own "tool finished" event does it.
  if (t.hooked) { if (t.status === 'needs' && now - (t.lastAnswer || 0) < 5000) { t.workStart = now; setTabStatus(t, 'working'); } return; }
  if (t.status !== 'working') { t.workStart = now; setTabStatus(t, 'working'); }
}
// A light reported by Claude Code itself (claude-hooks.cjs in main): exact, no guessing from the screen.
const pendingHook = new Map(); // events that came before the tab knew its id
function onTabHook(h) {
  const t = tabs.get(h.id);
  if (!t) { pendingHook.set(h.id, h); if (pendingHook.size > 12) pendingHook.delete(pendingHook.keys().next().value); return; }
  applyHook(t, h);
}
// ── Plan approval gate (2026-12-05, idea from plannotator) ──
// Claude Code finished a plan (plan mode) and waits for the user. The plan is shown as plain text (never HTML).
// The tab's orange "needs you" light and chime come from its PermissionRequest hook, so none are added here.
const planQueue = new Map();
function onPlanEvent(kind, p) {
  if (!p?.pid) return;
  if (kind === 'show') planQueue.set(p.pid, p); else planQueue.delete(p.pid);
  drawPlanCard();
}
function drawPlanCard() {
  let el = $('#plan-card');
  const p = planQueue.values().next().value;
  if (!p) { el?.remove(); return; }
  const kicker = `${p.title || 'Claude Code'}${planQueue.size > 1 ? ` · ${planQueue.size} plans waiting` : ''}`;
  if (el?.dataset.pid === p.pid) { el.querySelector('.page-kicker').textContent = kicker; return; }
  el?.remove();
  el = document.createElement('div');
  el.id = 'plan-card'; el.className = 'modal-backdrop'; el.dataset.pid = p.pid;
  el.innerHTML = '<div class="modal plan-modal" role="dialog" aria-modal="true" aria-labelledby="plan-title"><div class="page-kicker"></div>'
    + '<h2 id="plan-title">Plan to approve</h2><p>Claude Code wants to start this plan. Nothing changes until you answer.</p>'
    + '<pre class="plan-text" tabindex="0"></pre>'
    + '<textarea class="plan-comment" rows="3" placeholder="What should change? (for Ask for changes)" aria-label="Changes you want"></textarea>'
    + '<div class="modal-actions"><button class="button-soft" data-c="terminal">Answer in the terminal</button><button class="button-soft" data-c="revise">Ask for changes</button>'
    + '<button class="button-soft" data-c="approveEdits">Approve + auto-accept edits</button><button class="button-primary" data-c="approve">Approve</button></div></div>';
  el.querySelector('.page-kicker').textContent = kicker;
  el.querySelector('.plan-text').textContent = p.plan;
  const btns = [...el.querySelectorAll('[data-c]')];
  btns.forEach((b) => b.addEventListener('click', async () => {
    const choice = b.dataset.c, comment = el.querySelector('.plan-comment').value;
    if (choice === 'revise' && !comment.trim()) { toast('Write what should change first.'); el.querySelector('.plan-comment').focus(); return; }
    btns.forEach((x) => (x.disabled = true));
    let ok = false;
    try { ok = await window.sherlock.terminalPlanDecide(p.pid, choice, comment); } catch {}
    if (!ok) toast('That plan was already answered or Claude stopped waiting.');
    else toast(choice === 'revise' ? 'Sent back to Claude for changes.' : choice === 'terminal' ? 'Answer it in its terminal tab.' : 'Plan approved.');
    planQueue.delete(p.pid); drawPlanCard();
  }));
  document.body.append(el);
  el.querySelector('.plan-text').focus();
}
function applyHook(t, h) {
  t.hooked = true;
  if (!t.live) return;
  const now = Date.now();
  if (/^PostToolUse/.test(h.event || '') && t.status !== 'needs') return; // only ends a "needs you"
  if (h.light === 'working') { t.workStart = now; t.lastData = now; }
  if (h.light === 'done') { setTabStatus(t, now - (t.workStart || now) > 8000 && !tabSeen(t) ? 'done' : 'idle'); return; }
  setTabStatus(t, h.light);
}
function setTabStatus(t, s) {
  if (t.status === s) return;
  t.status = s;
  paintStatus(t);
  if (s === 'needs' || s === 'done' || s === 'limited') alertTab(t, s);
}
// Change only the lights (no full redraw, so nothing flickers).
function paintStatus(t) {
  const kind = tabStatus(t);
  const tab = document.querySelector(`.tab[data-tab="${CSS.escape(t.id)}"]`);
  if (tab) { tab.dataset.status = kind; tab.querySelector('.tab-dot')?.setAttribute('data-kind', kind); tab.querySelector('.tab-dot')?.setAttribute('aria-label', STATUS_TEXT[kind]); }
  t.el.dataset.status = kind;
  const st = t.el.querySelector('.pane-state'); if (st) st.textContent = STATUS_TEXT[kind];
  renderSide();
}
function checkTabStates() {
  const now = Date.now();
  for (const t of tabs.values()) {
    if (!t.live || t.local) continue;
    // Hooked tabs: the screen is only a safety net (e.g. you pressed Esc and no Stop came), after 20 quiet
    // seconds and only when Claude's "esc to interrupt" footer is gone.
    if (t.status === 'working' && now - t.lastData > (t.hooked ? 20000 : QUIET_MS)) {
      if (t.hooked && /esc to interrupt/i.test(screenTail(t, 6))) continue;
      if (t.profile !== 'shell' && ASKS.test(screenTail(t))) setTabStatus(t, 'needs');
      else setTabStatus(t, now - t.workStart > 8000 && !tabSeen(t) ? 'done' : 'idle');
    } else if (t.status === 'done' && tabSeen(t)) setTabStatus(t, 'idle');
  }
  if (++checkTabStates.n % 5 === 0 && shown('terminal')) renderSide(); // keeps the "2 min" times fresh
}
checkTabStates.n = 0;
setInterval(checkTabStates, 1000);
// A soft two-note chime (made here, no sound file needed).
let chimeCtx = null;
function chime() {
  if (localStorage.getItem('sherlock-term-sound') === 'off') return;
  try {
    chimeCtx ||= new AudioContext();
    void chimeCtx.resume();
    const now = chimeCtx.currentTime;
    for (const [freq, at] of [[660, 0], [880, 0.16]]) {
      const o = chimeCtx.createOscillator(), g = chimeCtx.createGain();
      o.type = 'sine'; o.frequency.value = freq;
      g.gain.setValueAtTime(0.0001, now + at);
      g.gain.exponentialRampToValueAtTime(0.16, now + at + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, now + at + 0.38);
      o.connect(g).connect(chimeCtx.destination);
      o.start(now + at); o.stop(now + at + 0.42);
    }
  } catch {}
}
function alertTab(t, kind) {
  const now = Date.now();
  if (now - (t.alertedAt || 0) < 20000) return; // not more than once in 20 s per tab
  t.alertedAt = now;
  if (kind === 'needs') {
    chime();
    if (!tabSeen(t)) toast(`${t.title} needs your answer.`);
    void window.sherlock.terminalNotify?.(t.id, `${t.title} needs you`, 'It stopped to ask you something. Click to open its tab.');
    report(t.title, 'needs your answer', 'info');
  } else if (kind === 'limited') {
    if (!tabSeen(t)) toast(`${t.title} hit its usage limit.`);
    void window.sherlock.terminalNotify?.(t.id, `${t.title} hit its usage limit`, 'It stopped until the limit resets. Try another AI or wait.');
    report(t.title, 'hit its usage limit', 'info');
  } else {
    void window.sherlock.terminalNotify?.(t.id, `${t.title} is done`, 'It finished and is waiting. Click to see the result.');
  }
}
const ago = (ms) => { const m = Math.floor(ms / 60000); return m < 1 ? 'just now' : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`; };
// The list on the left: every terminal, its light, and how long it has been like that.
function renderSide() {
  const side = $('#term-side');
  if (!side) return;
  const list = [...tabs.values()];
  side.hidden = !state.sideOpen || !list.length;
  $('#term2')?.classList.toggle('with-side', !side.hidden);
  if (side.hidden) return;
  const now = Date.now();
  const needs = list.filter((t) => tabStatus(t) === 'needs').length;
  const working = list.filter((t) => tabStatus(t) === 'working').length;
  const head = needs ? `<div class="side-alert" role="status">${needs} need${needs > 1 ? '' : 's'} you</div>` : '';
  side.innerHTML = `<div class="side-head"><span>Running</span><b>${list.length}</b>${working ? `<small>${working} working</small>` : ''}</div>${head}<div class="side-list">${list.map((t) => {
    const kind = tabStatus(t);
    const since = kind === 'working' ? now - (t.workStart || now) : now - (t.lastData || t.since || now);
    const when = kind === 'ended' || kind === 'starting' ? '' : ` · ${ago(since)}`;
    const folder = t.cwd ? String(t.cwd).split(/[\\/]/).filter(Boolean).pop() : '';
    return `<button type="button" class="side-row ${t.id === state.activeTab ? 'on' : ''}" data-side-tab="${esc(t.id)}" data-status="${kind}" title="${esc(t.title)}${t.cwd ? ` · ${esc(t.cwd)}` : ''}">
      <span class="side-ico">${tabLogo(t)}</span>
      <span class="side-txt"><b>${esc(t.title)}</b><small><i class="side-dot" data-kind="${kind}" aria-hidden="true"></i>${esc(STATUS_TEXT[kind])}${esc(when)}</small>${folder ? `<em>${esc(folder)}</em>` : ''}</span>
    </button>`;
  }).join('')}</div>`;
}
// Which tabs are on screen in split view. A tab you pick that is not shown takes the place of the active one.
function placeInSlots(id) {
  const n = state.layout;
  const s = (state.slots || []).filter((x) => tabs.has(x));
  if (!s.includes(id)) {
    if (s.length < n) s.push(id);
    else { const i = s.indexOf(state.activeTab); s[i >= 0 ? i : s.length - 1] = id; }
  }
  for (const x of tabs.keys()) { if (s.length >= n) break; if (!s.includes(x)) s.push(x); }
  state.slots = s.slice(0, n);
}
function layoutPanes() {
  const canvas = $('#term-canvas');
  if (!canvas) return;
  placeInSlots(state.activeTab || [...tabs.keys()][0] || '');
  const show = state.layout > 1 && tabs.size > 1 ? state.slots : [state.activeTab];
  canvas.dataset.split = String(show.length > 2 ? 4 : show.length > 1 ? 2 : 1);
  tabs.forEach((x) => {
    const i = show.indexOf(x.id);
    x.el.hidden = i < 0;
    x.el.style.order = String(Math.max(i, 0));
    x.el.classList.toggle('on', x.id === state.activeTab);
  });
}
function setLayout(n) {
  state.layout = [1, 2, 4].includes(n) ? n : 1;
  localStorage.setItem('sherlock-term-layout', String(state.layout));
  state.slots = [];
  layoutPanes();
  renderTabBar();
  requestAnimationFrame(() => { fitTerminalNow(); state.terminal?.focus(); });
}

function makeTab(id, profile, model = '', opts = {}) {
  const el = document.createElement('div');
  el.className = 'term-pane';
  el.dataset.tab = id;
  el.hidden = true;
  // A small name bar (shown only in split view) and the terminal itself.
  el.innerHTML = '<div class="pane-head"><span class="pane-ico"></span><span class="pane-name"></span><i class="pane-dot" aria-hidden="true"></i><span class="pane-state"></span></div><div class="pane-body"></div>';
  const term = new Terminal({
    cursorBlink: true, convertEol: !!opts.local,
    fontFamily: '"JetBrains Mono Variable", Consolas, monospace', fontSize: 13, lineHeight: 1.32,
    scrollback: 2500, // was 6000; 2,500 lines is plenty and keeps each tab light
    theme: XTERM_THEME,
  });
  const fit = new FitAddon();
  term.loadAddon(fit);
  const t = { id, profile, model: model || '', title: opts.title || tabTitle(profile, model), term, fit, el, live: false, local: !!opts.local, cwd: opts.cwd || '', since: Date.now(), status: 'idle', lastData: 0, lastKey: 0, workStart: 0 };
  tabs.set(id, t);
  $('#term-canvas')?.append(el);
  term.open(el.querySelector('.pane-body'));
  paneHead(t);
  // In split view, clicking or typing in a pane makes it the active one.
  el.addEventListener('mousedown', () => { if (state.activeTab !== t.id && tabs.get(t.id) === t) activateTab(t.id); });
  term.textarea?.addEventListener('focus', () => { if (state.activeTab !== t.id && tabs.get(t.id) === t) activateTab(t.id); });
  return t;
}
function paneHead(t) {
  const ico = t.el.querySelector('.pane-ico'); if (ico) ico.innerHTML = tabLogo(t);
  const name = t.el.querySelector('.pane-name'); if (name) name.textContent = t.title;
  const kind = tabStatus(t);
  t.el.dataset.status = kind;
  const st = t.el.querySelector('.pane-state'); if (st) st.textContent = STATUS_TEXT[kind];
}
// Wire a tab to its real terminal in main (keys in, size changes).
function wireTab(t) {
  t.term.onData((data) => { t.lastKey = Date.now(); if (/^(\r|[1-3]|[yYnN])$/.test(data)) t.lastAnswer = t.lastKey; if (t.live) void window.sherlock.terminalWrite(t.id, data); });
  t.term.onResize(({ cols, rows }) => { if (t.live) void window.sherlock.terminalResize(t.id, cols, rows); });
  const early = pendingOutput.get(t.id);
  if (early) { t.term.write(early); pendingOutput.delete(t.id); }
  const hook = pendingHook.get(t.id);
  if (hook) { pendingHook.delete(t.id); applyHook(t, hook); }
}
function activateTab(id) {
  const t = tabs.get(id);
  if (!t) return;
  if (state.layout > 1) placeInSlots(id); // before activeTab changes: it takes the old active pane's place
  state.activeTab = id;
  state.terminal = t.term;
  state.fit = t.fit;
  state.terminalId = t.live && !t.local ? t.id : null;
  state.runningProfile = t.live && !t.local ? t.profile : null;
  state.runningModel = t.live && !t.local ? t.model : '';
  state.runningSince = t.since;
  state.sherlockTerminal = t.local;
  state.smartHarness = t.local ? (t.smart || '') : '';
  state.terminalProfile = t.local ? 'sherlock' : t.profile;
  state.terminalUI = true;
  mountTerminal();
  layoutPanes();
  $('#term-canvas')?.classList.toggle('has-tabs', tabs.size > 0);
  if (t.status === 'done') t.status = 'idle'; // you are looking at it now
  paneHead(t);
  renderTabBar();
  renderHarnessDeck();
  requestAnimationFrame(() => { fitTerminalNow(); if (document.activeElement !== t.term.textarea) t.term.focus(); });
}
function closeTab(id, quiet = false) {
  const t = tabs.get(id);
  if (!t) return;
  if (t.live && !t.local) void window.sherlock.terminalStop(t.id);
  if (t.local) { state.sherlockTerminal = false; state.smartHarness = ''; state.sherlockAuto = false; state.smartFlash = null; }
  try { t.term.dispose(); } catch {}
  t.el.remove();
  tabs.delete(id);
  if (state.activeTab === id) {
    const next = [...tabs.keys()].pop();
    if (next) activateTab(next);
    else {
      state.activeTab = ''; state.terminal = null; state.fit = null; state.terminalId = null;
      state.runningProfile = null; state.runningModel = ''; state.sherlockTerminal = false; state.terminalUI = false;
      $('#term-canvas')?.classList.remove('has-tabs');
      state.slots = [];
      renderTabBar(); renderHarnessDeck();
    }
  } else { layoutPanes(); renderTabBar(); requestAnimationFrame(fitTerminalNow); } // another tab fills the empty pane
  if (!quiet) renderHarnessDeck();
}

async function startTerminal(profile, model = '', forceNew = false) {
  if (profile === 'sherlock') { setPage('sherlock'); return; }
  const item = profile === 'shell' ? { label: 'PowerShell', state: 'ready' } : ENGINES[profile] ? { label: ENGINES[profile].label, state: 'ready' } : provider(profile);
  if (!item) { toast('This AI cannot start here.', 'error'); return; }
  if (item.state === 'missing') { toast(`${item.label} is not on this PC.`, 'error'); return; }
  if (item.state === 'repair') { showHermesRepair(); return; }
  if (profile === 'hermes') {
    model = model || state.hermesModelSelection;
    if (!model) { toast('Hermes has no model set. Install MiMo first.', 'error'); return; }
    state.hermesModelSelection = model;
    localStorage.setItem('sherlock-hermes-model', model);
  }
  setPage('terminal');
  state.terminalProfile = profile;
  // The same tool on the same model is already open: go to its tab instead of starting a second copy.
  const same = !forceNew && profile !== 'shell' && [...tabs.values()].find((t) => t.live && !t.local && t.profile === profile && (t.model || '') === (model || ''));
  if (same) { activateTab(same.id); return; }
  if (liveTabs().length >= MAX_TABS) { toast(`${MAX_TABS} tabs are open. Close one first.`, 'error'); return; }
  await startPty(profile, model);
}

async function startPty(profile, model = '') {
  renderTerminal();
  if (!$('#term-canvas')) return;
  closeWork(true); // your own terminal comes back to the front (Sherlock panes stay only while he works)
  const tempId = `starting-${Date.now()}`;
  const t = makeTab(tempId, profile, model);
  activateTab(tempId);
  fitTerminalNow();
  t.term.write(`\x1b[90mStarting ${t.title}…\x1b[0m\r\n`);
  try {
    const result = await window.sherlock.terminalStart(profile, t.term.cols, t.term.rows, model);
    if (tabs.get(tempId) !== t) { void window.sherlock.terminalStop(result.id); return; } // closed while starting
    tabs.delete(tempId);
    t.id = result.id; t.live = true; t.cwd = result.cwd || ''; t.since = Date.now();
    if (result.title) t.title = result.title;
    t.el.dataset.tab = t.id;
    tabs.set(t.id, t);
    state.slots = state.slots.map((x) => (x === tempId ? t.id : x)); // keep its place in split view
    if (state.activeTab === tempId) state.activeTab = t.id;
    paneHead(t);
    wireTab(t);
    activateTab(t.id);
    t.term.write(`\x1b[38;2;255;138;61mSHERLOCK · ${t.title} is ready\x1b[0m\r\n`);
    if (exitedEarly.delete(t.id)) onTabExit({ id: t.id }); // it already stopped before its tab was ready
  } catch (error) {
    if (tabs.get(tempId) !== t) return;
    t.live = false; t.failed = true; paneHead(t);
    t.term.write(`\r\n\x1b[31m${error.message}\x1b[0m\r\n\x1b[90mClose this tab with × and try again.\x1b[0m\r\n`);
    toast(error.message, 'error');
    if (state.activeTab === tempId) { state.terminalId = null; state.runningProfile = null; state.runningModel = ''; }
    renderTabBar(); renderHarnessDeck();
  }
}

// After a window reload (Ctrl+R) the terminals are still running in main: draw their tabs again.
async function reattachTerminals() {
  let list = null;
  try { list = await window.sherlock.terminalList?.(); } catch {}
  if (!Array.isArray(list) || !list.length) return;
  renderTerminal();
  for (const item of list) {
    if (tabs.has(item.id)) continue;
    const t = makeTab(item.id, item.profile, item.model, { title: item.title, cwd: item.cwd });
    t.live = true; t.since = Number(item.startedAt) || Date.parse(item.startedAt) || Date.now();
    if (item.backlog) t.term.write(item.backlog); // older saved output first
    pendingOutput.delete(item.id); // already inside the backlog
    // The light Claude last reported (kept in main), set quietly: no chime again for an old "done".
    if (item.hook?.light) { t.hooked = true; t.status = item.hook.light === 'done' ? 'idle' : item.hook.light; t.lastData = Date.now(); paintStatus(t); }
    wireTab(t);
    if (exitedEarly.delete(item.id)) onTabExit({ id: item.id });
  }
  const last = list[list.length - 1];
  if (last && tabs.has(last.id)) activateTab(last.id);
}

function onTabData({ id, data }) {
  const t = tabs.get(id);
  if (t) { t.term.write(data); noteOutput(t); return; }
  // The output came before the tab knew its id: keep a little of it until the tab is ready.
  pendingOutput.set(id, ((pendingOutput.get(id) || '') + data).slice(-256 * 1024));
  if (pendingOutput.size > 12) pendingOutput.delete(pendingOutput.keys().next().value);
}
const exitedEarly = new Set(); // exits that came before the tab knew its id
function onTabExit({ id }) {
  const t = tabs.get(id);
  if (!t) { exitedEarly.add(id); if (exitedEarly.size > 20) exitedEarly.delete(exitedEarly.values().next().value); return; }
  pendingOutput.delete(id);
  t.live = false;
  paneHead(t);
  const wasAi = t.profile !== 'shell';
  t.term.write(`\r\n\x1b[90m${t.title} stopped. Close this tab with ×, or start it again from the bar above.\x1b[0m\r\n`);
  if (id === state.activeTab) {
    state.terminalId = null; state.runningProfile = null; state.runningModel = ''; state.runningSince = 0;
    if (wasAi) state.choices = {};
  }
  renderTabBar();
  renderHarnessDeck();
  if (wasAi && !ENGINES[t.profile]) { appendChat('system', `${t.title} stopped.`); report(t.title, 'stopped', 'info'); }
}

let terminalFitFrame = 0;
// Fit the terminal to its box, and never keep more rows than really fit (the user, 2026-11-17:
// the bottom of Claude Code was cut off because rows were counted before the font had loaded).
function fitTerminalNow() {
  const canvas = $('#term-canvas');
  if (!state.terminal || !state.fit || !canvas || !canvas.clientWidth || !canvas.clientHeight) return;
  for (const t of tabs.values()) if (!t.el.hidden) fitTab(t); // every pane on screen (split view: 2 or 4)
}
// Terminal text drawn by the graphics card (Claude Code, 2026-12-04). xterm's default draws every letter as a page
// element, which cost about one CPU core while agent sessions redraw on this 2560x1600, 240 Hz screen.
// Loaded the first time a terminal is on screen (it must have a size). If the graphics card drops it (sleep,
// driver reset, too many), it is disposed and that terminal goes back to the normal drawing by itself.
// At most 10 at once: Chromium allows about 16 WebGL screens per window, and the orb needs one.
const gpuTerms = new Set();
// OFF by default: on 2026-12-04 the user saw very small terminal text with it on (cause not found yet).
// To test again: localStorage.setItem('sherlock-term-gpu', 'on') in the window's console, then reload.
function gpuText(term) {
  if (localStorage.getItem('sherlock-term-gpu') !== 'on') return;
  if (!term || term._gpuTried || !term.element?.isConnected) return;
  for (const x of gpuTerms) if (!x.element?.isConnected) gpuTerms.delete(x);   // closed tabs free their place
  if (gpuTerms.size >= 10) return;
  term._gpuTried = true;
  gpuTerms.add(term); // hold its place while the add-on loads
  import('@xterm/addon-webgl').then(({ WebglAddon }) => {
    if (!term.element?.isConnected) { gpuTerms.delete(term); return; }
    const addon = new WebglAddon();
    addon.onContextLoss(() => { gpuTerms.delete(term); try { addon.dispose(); } catch {} });
    term.loadAddon(addon);
  }).catch((error) => { gpuTerms.delete(term); console.warn('[terminal] graphics-card text not available, normal drawing kept', error); });
}
function fitTab(t) {
  const body = t.el.querySelector('.pane-body');
  if (!body || !body.clientWidth || !body.clientHeight) return;
  gpuText(t.term);
  try { t.fit.fit(); } catch { return; }
  const room = body.clientHeight;
  const screen = t.term.element?.querySelector('.xterm-screen');
  const rowH = screen && t.term.rows ? screen.getBoundingClientRect().height / t.term.rows : 0;
  if (rowH > 0 && screen.getBoundingClientRect().height > room + 1) {
    const rows = Math.max(4, Math.floor(room / rowH));
    if (rows < t.term.rows) t.term.resize(t.term.cols, rows);
  }
}
// Load the terminal font first, so the letter size is measured right.
const terminalFontReady = (document.fonts?.load?.('13px "JetBrains Mono Variable"') || Promise.resolve()).catch(() => {});
terminalFontReady.then(() => {
  // A terminal opened before the font arrived: make it measure the letters again.
  if (state.terminal) { const f = state.terminal.options.fontFamily; state.terminal.options.fontFamily = 'monospace'; state.terminal.options.fontFamily = f; }
  requestAnimationFrame(fitTerminalNow);
});
function scheduleTerminalFit() {
  if (terminalFitFrame || state.page !== 'overview' || !state.terminal || !state.fit) return;
  terminalFitFrame = requestAnimationFrame(() => {
    terminalFitFrame = 0;
    const canvas = $('#term-canvas');
    if (state.page !== 'overview' || !canvas || !canvas.clientWidth || !canvas.clientHeight) return;
    fitTerminalNow();
  });
}

const TOOL_NAMES = { claude:'Claude Code', codex:'Codex', hermes:'Hermes', antigravity:'Antigravity', deepseek:'DeepSeek', qwen:'Qwen 27B', kspy:'Kaggle Spy' };
const openTabCount = () => (typeof tabs === 'undefined' ? 0 : [...tabs.values()].filter((t) => t.live || t.local).length);
function itemName(profile) { return profile==='shell'?'PowerShell':profile==='sherlock'?'Sherlock':provider(profile)?.label||TOOL_NAMES[profile]||profile; }
function mountTerminal() {
  const canvas=$('#term-canvas');
  if(!canvas) return;
  // Every tab keeps its own box; only the active one is shown (Claude Code, 2026-12-02).
  canvas.querySelector('.terminal-empty')?.toggleAttribute('hidden', tabs.size > 0);
  tabs.forEach((t) => { if (t.el.parentNode !== canvas) canvas.append(t.el); });
  if (state.terminal) requestAnimationFrame(fitTerminalNow);
}

function showHermesRepair() {
  const modal=document.createElement('div');
  modal.className='modal-backdrop';
  const back=document.activeElement;
  modal.innerHTML='<div class="modal" role="dialog" aria-modal="true" aria-labelledby="repair-title"><div class="page-kicker">Hermes Agent</div><h2 id="repair-title">Hermes needs a repair.</h2><p>Open a terminal and type: <span class="kbd">hermes pm repair</span>. It may install software, so Sherlock will not run it for you.</p><div class="modal-actions"><button class="button-soft" data-close>Not now</button><button class="button-primary" data-repair>Open terminal</button></div></div>';
  document.body.append(modal);
  const close=()=>{modal.remove();back?.focus?.();};
  modal.addEventListener('click',(event)=>{if(event.target===modal||event.target.closest('[data-close]'))close();if(event.target.closest('[data-repair]')){modal.remove();startTerminal('shell');}});
  modal.addEventListener('keydown',(event)=>{if(event.key==='Escape'){event.stopPropagation();close();}});
  modal.querySelector('[data-close]').focus();
}

async function loadNetworkInterfaces() {
  state.interfaces = await window.sherlock.networkInterfaces();
  state.selectedInterface = state.interfaces[0]?.name || '';
  renderNetwork();
}

async function scanNetwork() {
  const name=$('#network-interface')?.value||state.selectedInterface;
  if(!name)return;
  state.selectedInterface=name;
  state.scanning=true; state.scan=null; renderNetwork();
  try { state.scan=await window.sherlock.scanNetwork(name); }
  catch(error) { toast(error.message||'Network scan failed.','error'); }
  finally { state.scanning=false; renderNetwork(); }
}

const MIC_HELP = ''; // KP: no instructions; the mic only says something while it listens
async function openMicrophone() {
  const button=$('#mic-button');
  if(state.mediaRecorder?.state==='recording') { state.mediaRecorder.stop(); return; }
  let status;
  try { status=await window.sherlock.speechStatus(); }
  catch { status={available:false}; }
  if(!status?.available) { toast(status?.reason||'Voice input is not ready. Type to Sherlock, or start the OpenJarvis speech service.','error'); return; }
  try {
    state.audio=await navigator.mediaDevices.getUserMedia({audio:true});
    state.recorderChunks=[]; window.__sherlockOrb?.setMic(state.audio);
    state.mediaRecorder=new MediaRecorder(state.audio);
    state.mediaRecorder.ondataavailable=(event)=>{if(event.data.size)state.recorderChunks.push(event.data);};
    state.mediaRecorder.onstop=async()=>{
      window.__sherlockOrb?.setMic(null); button.classList.remove('recording'); $('#sherlock-card').classList.remove('orb-listening'); $('#mic-help').textContent='Writing down what you said…';
      state.audio?.getTracks().forEach((track)=>track.stop());
      const blob=new Blob(state.recorderChunks,{type:state.mediaRecorder.mimeType||'audio/webm'});
      try {
        const result=await window.sherlock.transcribe(await blob.arrayBuffer(),'voice.webm');
        const words=String(result.text||'').trim();
        $('#mic-help').textContent=MIC_HELP;
        if(!words){toast('I did not catch that. Please try again.');return;}
        // Heard words: Sherlock asks "Shall I do that?" before any action (2026-11-17). confidence = how sure Whisper was.
        await sendChat(words,{source:'voice',confidence:typeof result.confidence==='number'?result.confidence:null});
      } catch(error) { $('#mic-help').textContent=MIC_HELP; toast(error.message,'error'); }
    };
    state.mediaRecorder.start();
    button.classList.add('recording'); $('#sherlock-card').classList.add('orb-listening'); $('#mic-help').textContent='Listening. Click to stop.';
    setTimeout(()=>{if(state.mediaRecorder?.state==='recording')state.mediaRecorder.stop();},9000);
  } catch(error) {
    state.audio?.getTracks().forEach((track)=>track.stop());
    button?.classList.remove('recording');
    $('#sherlock-card')?.classList.remove('orb-listening');
    $('#mic-help').textContent=MIC_HELP;
    toast(`The microphone did not open. ${error.message}`,'error');
  }
}

function attachEvents() {
  document.addEventListener('keydown',(event)=>{ if(event.key==='Escape' && armedHarness) armHarness(''); });
  document.addEventListener('click',(event)=>{
    const link=event.target.closest('[data-link-harness]'); if(link){linkModel(link.dataset.linkHarness,link.dataset.linkModel,true);return;}
    const modelNode=event.target.closest('[data-model-node]'); if(modelNode){pickModel(modelNode);return;}
    const chip=event.target.closest('[data-harness-models]'); if(chip){openHarnessModels(chip);return;}
    if(!event.target.closest('#model-pop')) closeModelPopover();
    const nav=event.target.closest('[data-page]'); if(nav){setPage(nav.dataset.page);return;}
    // The whole AI row is the button (it lights up as one), not only its name. Ports keep their own job.
    const providerTab=event.target.closest('[data-provider]') || (!event.target.closest('.port') && event.target.closest('.harness-cell')?.querySelector('[data-provider]')); if(providerTab){
      const id=providerTab.dataset.provider;
      // First click selects the AI; a second click on the selected AI starts it.
      if(armedHarness===id){ if(linkedModel(id)){ armHarness(''); void selectHarness(id); } else toast(`Pick a model for ${harnessById(id).label} on the right.`); } else armHarness(id);
      return;
    }
    if(armedHarness && !event.target.closest('#harness-stage, .toast, .modal')) armHarness('');
    const navLink=event.target.closest('[data-nav]');if(navLink){setPage(navLink.dataset.nav);return;}
    const openPath=event.target.closest('[data-open-path]');if(openPath){window.sherlock.openSherlockPath(openPath.dataset.openPath).catch((e)=>toast(e.message,'error'));return;}
    const resource=event.target.closest('[data-resource]');if(resource){window.sherlock.openSherlockResource(resource.dataset.resource).catch((e)=>toast(e.message,'error'));return;}
    const usageLink=event.target.closest('[data-usage-link]');if(usageLink){window.sherlock.openUsageLink(usageLink.dataset.usageLink).catch((e)=>toast(e.message,'error'));return;}
  });
  $('#chat-form').addEventListener('submit',(event)=>{event.preventDefault();sendChat($('#chat-input').value);});
  // Sherlock drawer: rail button, orb, close button, Ctrl+J, Escape.
  $('#rail-sherlock').addEventListener('click',()=>setSherlockOpen(!sherlockOpen()));
  $('#sherlock-close').addEventListener('click',()=>setSherlockOpen(false));
  document.addEventListener('keydown',(event)=>{
    if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='j'){event.preventDefault();setSherlockOpen(!sherlockOpen());}
    else if(event.key==='Escape'&&sherlockOpen()&&!$('#model-pop')&&!$('#sherlock-pop')&&$('#sherlock-card').contains(document.activeElement))setSherlockOpen(false);
  });
  // A line in Reports lights its wire again.
  $('#report-lines').addEventListener('click',(event)=>{const line=event.target.closest('[data-report]');const e=line&&state.feed[Number(line.dataset.report)];if(!e)return;pulseWho(e.who,e.kind==='write'?'write':'read');});
  const tasksToggle = $('#tasks-toggle');
  const showTasks = () => { tasksToggle.textContent = `Tasks: ${state.sherlockTasks ? 'on' : 'off'}`; tasksToggle.setAttribute('aria-pressed', String(state.sherlockTasks)); };
  showTasks();
  tasksToggle.addEventListener('click', () => { state.sherlockTasks = !state.sherlockTasks; localStorage.setItem('sherlock-sherlock-tasks', String(state.sherlockTasks)); showTasks(); });
  // Spy mode is never remembered: Sherlock always starts in normal mode.
  $('#spy-toggle').addEventListener('click', () => { if (!state.busy) setSpy(!state.spy); });
  $('#deep-toggle')?.addEventListener('click', () => { if (!state.busy) setDeep(!state.deep); });
  $('#mic-button').addEventListener('click',openMicrophone);
  const voiceBtn=$('#voice-toggle');
  const showVoice=()=>{voiceBtn.textContent=state.speakReplies?'Voice: on':'Voice: off';voiceBtn.setAttribute('aria-pressed',String(state.speakReplies));};
  showVoice();
  voiceBtn.addEventListener('click',()=>{state.speakReplies=!state.speakReplies;localStorage.setItem('sherlock-speak',String(state.speakReplies));showVoice();if(!state.speakReplies)stopSpeaking();});
  window.sherlock.onTerminalData(onTabData);
  window.sherlock.onTerminalHook?.(onTabHook);
  window.sherlock.onTerminalPlan?.(onPlanEvent);
  void window.sherlock.terminalPlanList?.().then((l) => (l || []).forEach((p) => onPlanEvent('show', p))).catch(() => {});
  // Kaggle Spy: live status from main (kaggle/spy.cjs) for its page, the HQ button light and the Workspace tile.
  window.sherlock.onKaggleSpy?.((s) => { state.kspy = s; if (state.page === 'kaggle') renderKaggleLive(); updateKspyLed(); renderHarnessDeck(); updateDock(); });
  void refreshKaggle();
  window.sherlock.onTerminalExit(onTabExit);
  const stopLive=()=>{
    if(state.terminalId){void window.sherlock.terminalStop(state.terminalId);return;}
    if(state.sherlockTerminal&&tabs.has(JT_TAB)){closeTab(JT_TAB);return;}
    if(state.sherlockTerminal){
      const who=state.smartHarness?harnessById(state.smartHarness).label:'Sherlock';
      jtPrint(`${who} disconnected.`,'\x1b[90m');
      state.sherlockTerminal=false;state.smartHarness='';state.sherlockAuto=false;state.choices={};state.smartFlash=null;
      renderHarnessDeck(true);
    }
  };
  $('#live-stop')?.addEventListener('click',stopLive);
  $('#live-bar-stop')?.addEventListener('click',stopLive);
  // The Sherlock status word follows the card's state classes.
  new MutationObserver(setSherlockWord).observe($('#sherlock-card'),{attributes:true,attributeFilter:['class']});
  document.addEventListener('visibilitychange',updateIdle);
  window.addEventListener('resize',scheduleTerminalFit);
  new ResizeObserver(()=>{const c=$('#term-canvas');if(c&&state.terminal)requestAnimationFrame(fitTerminalNow);}).observe($('#page-area'));
  document.addEventListener('keydown',(event)=>{if(event.key==='Escape')closeModelPopover();});
  let threadFrame=0;
  const redrawThreads=()=>{if(threadFrame)return;threadFrame=requestAnimationFrame(()=>{threadFrame=0;drawThreads();});};
  new ResizeObserver(redrawThreads).observe($('#ai-map'));
  wireHomeScroll();
  wireBrain();
  $('#brain-graph').addEventListener('keydown', (event) => { if (event.key !== 'Enter' && event.key !== ' ') return; if (event.target.closest?.('#brain-core')) { event.preventDefault(); setSherlockOpen(!sherlockOpen()); return; } const m = event.target.closest?.('[data-group]'); if (m) { event.preventDefault(); toggleBrainGroup(m.dataset.group); return; } const g = event.target.closest?.('[data-note]'); if (g) { event.preventDefault(); selectBrainNote(g.dataset.note); } });
  $('#sherlock-model-chip').addEventListener('click', (event) => { event.stopPropagation(); openJarvisMenu(); });
  document.addEventListener('click', (event) => { if ($('#sherlock-pop') && !event.target.closest('#sherlock-pop')) closeSherlockMenu(); });
  // The brain band changes shape with the window: lay the notes out again for the new size.
  new ResizeObserver(() => {
    const r = $('#brain-field')?.getBoundingClientRect();
    if (!r || r.width < 80 || r.height < 60 || !state.brain?.exists) return;
    if (Math.abs(r.width - BRAIN_W) > 24 || Math.abs(r.height - BRAIN_H) > 24) renderBrain();
  }).observe($('#brain-field'));
  document.fonts?.ready.then(redrawThreads);
}

// ── Command palette (Claude Code, 2026-12-02) ───────────────────────────
// Ctrl+K (or Ctrl+Shift+P, or Ctrl+Alt+Space from anywhere in Windows): type a few letters to open a page, start any
// AI on any model, start Qwen 27B or Kaggle Spy, find a note, or run an action (free the GPU, back up the vault...).
const PAL_ICON = {
  page: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><rect x="4" y="4" width="16" height="16" rx="2"/><path d="M4 9h16"/></svg>',
  act: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M13 3 5 14h6l-1 7 8-11h-6z"/></svg>',
  note: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M6 3h9l4 4v14H6z"/><path d="M14 3v5h5"/></svg>',
};
async function palAction(name, call, okText) {
  try {
    const r = await call();
    if (r && r.ok === false) { toast(r.refused || r.message || `${name} did not work.`, 'error'); return; }
    toast(okText(r || {}), 'ok');
    void refreshResources();
  } catch (error) { toast(`${name}: ${error.message || 'not available yet. Restart Sherlock once.'}`, 'error'); }
}
function paletteItems() {
  const items = [];
  const pages = [['sherlock', 'Sherlock HQ'], ['overview', 'Workspace'], ['terminal', 'Terminal'], ['projects', 'Projects'], ['agents', 'Agents'], ['repos', 'Repos'], ['usage', 'Usage'], ['network', 'This PC'], ['devices', 'Network'], ['kaggle', 'Kaggle Spy page']];
  for (const [id, label] of pages) items.push({ kind: 'page', name: `Go to ${label}`, run: () => setPage(id) });
  items.push({ kind: 'act', name: 'Talk to Sherlock', run: () => setSherlockOpen(true) });
  items.push({ kind: 'act', name: 'Run the setup wizard (name, folders, free AI keys, phone, Telegram)', run: () => void runSetupWizard() });
  // Hardware level (2026-12-05): '' = the level Sherlock found on this PC.
  for (const [id, note] of [['', 'what this PC fits'], ['lite', 'lightest: no blur, no animations'], ['standard', 'no blur'], ['plus', 'full look'], ['workstation', 'full look, most kept in memory']]) {
    items.push({ kind: 'act', name: `Look and memory: ${id ? id[0].toUpperCase() + id.slice(1) : 'Automatic'} (${note})`, run: () => void window.sherlock.profileSave({ tierChoice: id }).then(applyPerf) });
  }
  for (const [id, e] of Object.entries(ENGINES)) items.push({ kind: 'engine', icon: engineIcon(id), name: `Open ${e.label} (${e.where}, ${e.note})`, run: () => void openEngine(id) });
  items.push({ kind: 'tab', icon: terminalLogo('shell'), name: 'New PowerShell tab', run: () => void startTerminal('shell') });
  for (const h of harnesses) {
    if (h.id === SHERLOCK_ID) continue;
    const p = provider(h.id);
    if (!p || p.state === 'missing') continue;
    for (const m of harnessOptions(h.id).filter((x) => !isToolNode(x))) {
      items.push({ kind: 'tab', icon: harnessImg(h, 16), name: `${h.label} on ${modelName(m)}`, run: () => { setPage('terminal'); linkModel(h.id, m, true); } });
    }
  }
  for (const t of tabs.values()) items.push({ kind: 'tab', icon: tabLogo(t), name: `Switch to tab: ${t.title}`, run: () => { setPage('terminal'); activateTab(t.id); } });
  const sb = window.sherlock;
  items.push({ kind: 'act', name: 'Free the graphics card (unload local models)', run: () => palAction('Free GPU', () => sb.freeGpu(), (r) => (r.freed?.length ? `Freed: ${r.freed.join(', ')}` : 'The graphics card is free.')) });
  items.push({ kind: 'act', name: 'Back up the vault to GitHub now', run: () => palAction('Vault backup', () => sb.vaultBackup(), (r) => r.message || (r.pushed ? 'Vault saved to GitHub.' : 'Nothing new to back up.')) });
  items.push({ kind: 'act', name: 'Organize the vault (links, health report, memory index)', run: () => palAction('Vault Keeper', () => sb.vaultOrganize(), (r) => r.summary || 'The vault is tidy.') });
  items.push({ kind: 'act', name: 'Open the vault in Obsidian', run: () => openBrain('') });
  items.push({ kind: 'act', name: 'Stop the voice server (frees about 450 MB)', run: () => palAction('Stop voice', () => sb.stopVoice(), () => 'Voice server stopped. It starts again when Sherlock speaks.') });
  items.push({ kind: 'act', name: 'Reload the window (terminals keep running)', run: () => location.reload() });
  for (const n of (state.brain?.nodes || [])) items.push({ kind: 'note', name: n.name, sub: n.dir, run: () => openBrain(n.id) });
  return items;
}
// Small fuzzy match: every typed word must appear; earlier and word-start hits rank higher.
function palScore(item, q) {
  if (!q) return item.kind === 'note' ? -1 : 1;
  const hay = `${item.name} ${item.sub || ''} ${item.kind}`.toLowerCase();
  let score = 0;
  for (const w of q.toLowerCase().split(/\s+/).filter(Boolean)) {
    const i = hay.indexOf(w);
    if (i < 0) return -1;
    score += 10 - Math.min(9, i / 6) + (i === 0 || hay[i - 1] === ' ' ? 4 : 0);
  }
  return score + (item.kind === 'note' ? -2 : 0);
}
let palState = null;
function openPalette(prefill = '') {
  if (palState) { palState.input.focus(); return; }
  const back = document.activeElement;
  const scrim = document.createElement('div');
  scrim.className = 'palette-scrim';
  scrim.innerHTML = `<div class="palette" role="dialog" aria-modal="true" aria-label="Command palette"><input type="text" id="pal-input" placeholder="Type a command, an AI, a model or a note…" autocomplete="off" spellcheck="false" role="combobox" aria-expanded="true" aria-controls="pal-list"><ul class="palette-list" id="pal-list" role="listbox"></ul><div class="palette-foot"><span><kbd>↑↓</kbd> choose</span><span><kbd>Enter</kbd> run</span><span><kbd>Esc</kbd> close</span></div></div>`;
  document.body.append(scrim);
  const input = scrim.querySelector('input');
  const list = scrim.querySelector('ul');
  const all = paletteItems();
  palState = { scrim, input, list, shown: [], sel: 0, back };
  const draw = () => {
    const q = input.value.trim();
    palState.shown = all.map((it) => [palScore(it, q), it]).filter(([s]) => s >= 0).sort((a, b) => b[0] - a[0]).slice(0, 40).map(([, it]) => it);
    palState.sel = Math.min(palState.sel, Math.max(0, palState.shown.length - 1));
    list.innerHTML = palState.shown.length
      ? palState.shown.map((it, i) => `<li class="palette-item" role="option" id="pal-${i}" data-i="${i}" aria-selected="${i === palState.sel}"><span class="pi-ico">${it.icon || PAL_ICON[it.kind] || PAL_ICON.act}</span><span class="pi-name">${esc(it.name)}</span><span class="pi-kind">${esc(it.kind === 'act' ? 'action' : it.kind)}</span></li>`).join('')
      : '<li class="palette-empty">Nothing matches. Try fewer letters.</li>';
    input.setAttribute('aria-activedescendant', palState.shown.length ? `pal-${palState.sel}` : '');
    list.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  };
  const run = (i) => { const it = palState.shown[i]; closePalette(false); if (it) it.run(); };
  input.addEventListener('input', () => { palState.sel = 0; draw(); });
  input.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowDown') { event.preventDefault(); palState.sel = Math.min(palState.shown.length - 1, palState.sel + 1); draw(); }
    else if (event.key === 'ArrowUp') { event.preventDefault(); palState.sel = Math.max(0, palState.sel - 1); draw(); }
    else if (event.key === 'Enter') { event.preventDefault(); run(palState.sel); }
    else if (event.key === 'Escape') { event.preventDefault(); closePalette(); }
  });
  list.addEventListener('click', (event) => { const li = event.target.closest('[data-i]'); if (li) run(Number(li.dataset.i)); });
  scrim.addEventListener('mousedown', (event) => { if (event.target === scrim) closePalette(); });
  input.value = prefill;
  draw();
  input.focus();
}
function closePalette(restore = true) {
  if (!palState) return;
  const back = palState.back;
  palState.scrim.remove();
  palState = null;
  if (restore) back?.focus?.();
}
document.addEventListener('keydown', (event) => {
  const k = event.key.toLowerCase();
  // Ctrl+K is left to a terminal that has the focus (shells use it); Ctrl+Shift+P always opens the palette.
  const inTerm = !!event.target.closest?.('.xterm');
  if (event.ctrlKey && !event.altKey && ((k === 'k' && !event.shiftKey && !inTerm) || (k === 'p' && event.shiftKey))) { event.preventDefault(); openPalette(); }
}, true);

// Commands from the main process: the global hotkeys, the tray menu, and "rest" while the window is hidden.
// Hardware level (2026-12-05): Lite PCs get no blur and no animations, Standard PCs no blur (src/perf.css).
async function applyPerf() {
  try {
    const p = await window.sherlock.profileGet();
    const fx = p.perf?.effects || 'full';
    document.body.classList.toggle('fx-light', fx === 'light');
    document.body.classList.toggle('fx-off', fx === 'off');
    return p;
  } catch { return null; }
}
window.sherlock.onUiCommand?.(({ cmd, id } = {}) => {
  if (cmd === 'palette') openPalette();
  else if (cmd === 'tab' && id && tabs.has(id)) { setPage('terminal'); activateTab(id); } // clicked a "needs you" notification
  else if (cmd === 'chat') setSherlockOpen(true);
  else if (cmd === 'perf') void applyPerf();   // the hardware level changed
  else if (cmd === 'rest') { document.body.classList.add('at-rest'); clearBrainForRest(); }
  else if (cmd === 'wake') { document.body.classList.remove('at-rest'); if (state.brainRested) { state.brainRested = false; renderBrain(); } void refreshResources(); }
});
// While hidden, drop the brain drawing (hundreds of SVG nodes); it is drawn again on wake.
function clearBrainForRest() {
  const svg = $('#brain-graph');
  if (!svg || !svg.childNodes.length) return;
  svg.replaceChildren();
  state.brainRested = true;
}

async function init() {
  $('#app').innerHTML=shellMarkup();
  attachEvents();
  window.__sherlockOrb = null; // the orb is gone: Sherlock is the core of the brain now
  renderReports();
  // Memory IPC can touch disk. Load it after the first screen is already usable.
  void window.sherlock.memoryRead().then(async (shared) => {
    if (shared.length) state.memoryNotes = shared;
    else if (state.memoryNotes.length) await persistMemoryNotes();
  }).catch((error) => console.warn('Shared memory file unavailable', error));
  $('#clock').textContent=new Date().toLocaleString(undefined,{weekday:'short',hour:'2-digit',minute:'2-digit'});
  setInterval(() => { if (!document.hidden) { const c = $('#hud-clock'); if (c) c.textContent = hms(); } }, 1000);
  setInterval(()=>{if(document.hidden)return;$('#clock').textContent=new Date().toLocaleString(undefined,{weekday:'short',hour:'2-digit',minute:'2-digit'});updateLiveBar();},30000);   // (Claude Code, 2026-12-05) not while hidden
  const requestedRoute=localStorage.getItem('sherlock-route')||'local';
  // Show Home at once and make it clickable; the checks fill it in as they answer
  // (2026-11-17: the first clicks did nothing while Sherlock waited for all of them).
  routeTo(requestedRoute,false);
  renderOverview();
  renderTerminal();
  // (2026-11-18) Sherlock opens on Sherlock HQ, the top of the stack; the other Work screens fill in below it.
  renderSherlockHQ(); renderProjects(); renderRepos(); renderMemory();
  void reattachTerminals(); // tabs that kept running while the window reloaded
  goHomeSection('hq', false);
  updateIdle();
  // These checks fill in the screen as they finish; Sherlock HQ does not wait for them.
  void Promise.allSettled([refreshModels(), refreshHermesModels(), refreshSherlockRoutes(), refreshSnapshot()])
    .then(() => renderHarnessDeck());
  // Slow, not needed for the first click: read in the background.
  void Promise.allSettled([refreshLibrary(),refreshUsage(),refreshAgents()]);
  // (Claude Code, 2026-12-04) Every 12 s only while This PC (the CPU and memory chart) is open; otherwise once a minute.
  // Each check starts nvidia-smi and asks Ollama, so fewer checks = less work in the background.
  setInterval(()=>{if(shown('network')||Date.now()-(refreshSnapshot.at||0)>=58000)refreshSnapshot();},12000);
  refreshDaily();
  setInterval(()=>{if(!document.hidden)refreshDaily();},60000);
  refreshBrain();
  void applyPerf().then((p) => { if (p && !p.setupDone && !p.name) void runSetupWizard(); });
  setInterval(()=>{if(state.page==='overview'&&!document.hidden)refreshBrain();},60000);
  setInterval(()=>{if(shown('usage'))refreshUsage();},60000);
  document.addEventListener('visibilitychange',()=>{if(!document.hidden){refreshSnapshot();$('#clock').textContent=new Date().toLocaleString(undefined,{weekday:'short',hour:'2-digit',minute:'2-digit'});updateLiveBar();}});
}

init().catch((error)=>{console.error(error);toast(`Sherlock could not start. ${error.message} Close it and open it again.`,'error');});
