const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('sherlock', {
  snapshot: () => ipcRenderer.invoke('system:snapshot'),
  providers: () => ipcRenderer.invoke('providers:list'),
  profileGet: () => ipcRenderer.invoke('profile:get'),
  profileSave: (patch) => ipcRenderer.invoke('profile:save', patch && typeof patch === 'object' ? patch : {}),
  hardwareCheck: () => ipcRenderer.invoke('hardware:check'),
  setupInfo: () => ipcRenderer.invoke('setup:info'),
  setupTools: () => ipcRenderer.invoke('setup:tools'),
  pickFolder: (start) => ipcRenderer.invoke('dialog:folder', String(start || '')),
  usage: () => ipcRenderer.invoke('usage:summary'),
  usageDaily: () => ipcRenderer.invoke('usage:daily'),
  memoryRead: () => ipcRenderer.invoke('memory:read'),
  memoryWrite: (notes) => ipcRenderer.invoke('memory:write', notes),
  reports: () => ipcRenderer.invoke('sherlock:reports'),
  resources: () => ipcRenderer.invoke('sherlock:resources'),
  ollamaModels: () => ipcRenderer.invoke('ollama:models'),
  hermesModels: () => ipcRenderer.invoke('hermes:models'),
  chatLocal: (messages, model) => ipcRenderer.invoke('ollama:chat', { messages, model }),
  transcribe: (audio, filename) => ipcRenderer.invoke('speech:transcribe', { audio, filename }),
  speechStatus: () => ipcRenderer.invoke('speech:status'),
  voiceSpeak: (text) => ipcRenderer.invoke('voice:speak', text),
  voiceSettings: () => ipcRenderer.invoke('voice:settings'),
  voiceSet: (value) => ipcRenderer.invoke('voice:set', value),
  brainGraph: () => ipcRenderer.invoke('brain:graph'),
  brainOpen: (id) => ipcRenderer.invoke('brain:open', id ? String(id) : ''),
  brainNote: (id) => ipcRenderer.invoke('brain:note', String(id || '')),
  brainCapture: (text) => ipcRenderer.invoke('brain:capture', String(text || '')),
  inboxAdd: (kind, text) => ipcRenderer.invoke('inbox:add', { kind: String(kind || ''), text: String(text || '') }),
  inboxStatus: () => ipcRenderer.invoke('inbox:status'),
  onBrainTouch: (callback) => { const listener = (_event, value) => callback(value); ipcRenderer.on('brain:touch', listener); return () => ipcRenderer.removeListener('brain:touch', listener); },
  onInboxNow:(callback) => { const listener = (_event, value) => callback(value); ipcRenderer.on('inbox:now', listener); return () => ipcRenderer.removeListener('inbox:now', listener); },
  secretsStatus: () => ipcRenderer.invoke('secrets:status'),
  secretsSet: (name, value) => ipcRenderer.invoke('secrets:set', { name: String(name || ''), value: String(value || '') }),
  customList: () => ipcRenderer.invoke('custom:list'),
  keysHealth: (live) => ipcRenderer.invoke('keys:health', { live: !!live }),
  keysRemove: (id) => ipcRenderer.invoke('keys:remove', String(id || '')),
  customAdd: (key, desc) => ipcRenderer.invoke('custom:add', { key: String(key || ''), desc: String(desc || '') }),
  customUpdate: (id, desc, retry) => ipcRenderer.invoke('custom:update', { id: String(id || ''), desc: desc == null ? undefined : String(desc), retry: !!retry }),
  customRemove: (id) => ipcRenderer.invoke('custom:remove', String(id || '')),
  sherlockChat: (request) => ipcRenderer.invoke('sherlock:chat', request),
  onSherlockChatStep: (cb) => { const f = (_e, d) => cb(d); ipcRenderer.on('sherlock:chat-step', f); return () => ipcRenderer.removeListener('sherlock:chat-step', f); },
  sherlockRoutes: () => ipcRenderer.invoke('sherlock:routes'),
  agents: () => ipcRenderer.invoke('agents:list'),
  createAgent: (body) => ipcRenderer.invoke('agents:create', body),
  hub: () => ipcRenderer.invoke('hub:get'),
  hubAction: (body) => ipcRenderer.invoke('hub:action', body),
  networkInterfaces: () => ipcRenderer.invoke('network:interfaces'),
  scanNetwork: (name) => ipcRenderer.invoke('network:scan', name),
  scanAllNetworks: () => ipcRenderer.invoke('network:all'),
  deepseekStart: (model) => ipcRenderer.invoke('deepseek:start', String(model || '')),
  terminalStart: (profile, cols, rows, model) => ipcRenderer.invoke('terminal:start', { profile, cols, rows, model }),
  terminalWrite: (id, data) => ipcRenderer.invoke('terminal:write', { id, data }),
  terminalResize: (id, cols, rows) => ipcRenderer.invoke('terminal:resize', { id, cols, rows }),
  terminalStop: (id) => ipcRenderer.invoke('terminal:stop', { id }),
  onTerminalData: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('terminal:data', listener);
    return () => ipcRenderer.removeListener('terminal:data', listener);
  },
  onTerminalHook: (callback) => {   // status lights reported by Claude Code itself (claude-hooks.cjs)
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('terminal:hook', listener);
    return () => ipcRenderer.removeListener('terminal:hook', listener);
  },
  // Plan approval gate (2026-12-05): a plan waiting for the user, and its answer.
  onTerminalPlan: (callback) => {
    const show = (_event, payload) => callback('show', payload);
    const closed = (_event, payload) => callback('closed', payload);
    ipcRenderer.on('terminal:plan', show); ipcRenderer.on('terminal:plan-closed', closed);
    return () => { ipcRenderer.removeListener('terminal:plan', show); ipcRenderer.removeListener('terminal:plan-closed', closed); };
  },
  terminalPlanList: () => ipcRenderer.invoke('terminal:planList'),
  terminalPlanDecide: (pid, choice, comment) => ipcRenderer.invoke('terminal:planDecide', { pid, choice, comment }),
  onTerminalExit: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('terminal:exit', listener);
    return () => ipcRenderer.removeListener('terminal:exit', listener);
  },
  // (Claude Code, 2026-12-02) OS upgrade: terminals list, resources and GPU, vault, tray commands, memory log.
  terminalList: () => ipcRenderer.invoke('terminal:list'),
  terminalOpenExternal: (id) => ipcRenderer.invoke('terminal:openExternal', { id }),   // (2026-12-04) Open in Windows Terminal
  terminalNotify: (id, title, body) => ipcRenderer.invoke('terminal:notify', { id, title, body }),
  resourceStatus: () => ipcRenderer.invoke('resource:status'),
  freeGpu: () => ipcRenderer.invoke('gpu:free'),
  stopVoice: () => ipcRenderer.invoke('voice:stop'),
  vaultBackup: () => ipcRenderer.invoke('vault:backup'),
  vaultOrganize: () => ipcRenderer.invoke('vault:organize'),
  vaultStatus: () => ipcRenderer.invoke('vault:status'),
  memoryLog: () => ipcRenderer.invoke('memory:log'),
  reportPage: (page) => { ipcRenderer.invoke('page:report', String(page || '')).catch(() => {}); },
  onUiCommand: (callback) => { const listener = (_event, payload) => callback(payload); ipcRenderer.on('ui:command', listener); return () => ipcRenderer.removeListener('ui:command', listener); },
  sherlockPlan: (text) => ipcRenderer.invoke('sherlock:plan', text),
  sherlockShape: (request) => ipcRenderer.invoke('sherlock:shape', request),
  sherlockTask: (request) => ipcRenderer.invoke('sherlock:task', request),
  sherlockTaskStop: (id) => ipcRenderer.invoke('sherlock:task-stop', id),
  sherlockTaskUndo: (request) => ipcRenderer.invoke('sherlock:task-undo', request),
  sherlockFeedback: (value) => ipcRenderer.invoke('sherlock:feedback', value),
  sherlockWho: () => ipcRenderer.invoke('sherlock:who'),
  onSherlockTask: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('sherlock:task-event', listener);
    return () => ipcRenderer.removeListener('sherlock:task-event', listener);
  },
  // (2026-11-17) Sherlock master: voice safety (understand, ask, confirm), daily lessons, and the live "agent in use" signal.
  sherlockIntent: (request) => ipcRenderer.invoke('sherlock:intent', request),
  sherlockConfirm: (request) => ipcRenderer.invoke('sherlock:confirm', request),
  sherlockReflect: (request) => ipcRenderer.invoke('sherlock:reflect', request),
  onSherlockAgentUse: (cb) => { const f = (_e, d) => cb(d); ipcRenderer.on('sherlock:agent-use', f); return () => ipcRenderer.removeListener('sherlock:agent-use', f); },
  openSherlockPath: (key) => ipcRenderer.invoke('sherlock:open-path', key),
  openSherlockResource: (target) => ipcRenderer.invoke('sherlock:open-resource', target),
  openUsageLink: (key) => ipcRenderer.invoke('usage:open-link', key),
  // Sherlock on the phone (2026-11-18).
  mobileInfo: () => ipcRenderer.invoke('mobile:info'),
  // Quick laptop actions said to Sherlock (2026-11-18): "open YouTube", "volume up", "take a screenshot".
  pcTry: (text) => ipcRenderer.invoke('pc:try', String(text || '').slice(0, 300)),
  mobileNewKey: () => ipcRenderer.invoke('mobile:new-key'),
  mobileOpenOnPhone: () => ipcRenderer.invoke('mobile:open-on-phone'),
  mobileChatLine: (role, content) => ipcRenderer.invoke('mobile:chat-line', { role: String(role || ''), content: String(content || '').slice(0, 4000) }),
  onMobileCommand: (cb) => { const f = (_e, d) => cb(d); ipcRenderer.on('mobile:command', f); return () => ipcRenderer.removeListener('mobile:command', f); },
  // Kaggle Spy (2026-11-29): uncensored model on Kaggle's GPUs. Videos were dropped the same day.
  kaggleSpyStatus: () => ipcRenderer.invoke('kaggle:spy:status'),
  kaggleSpyStart: (mode) => ipcRenderer.invoke('kaggle:spy:start', { mode: mode === 'fast' ? 'fast' : 'best' }),
  kaggleSpyStop: () => ipcRenderer.invoke('kaggle:spy:stop'),
  kaggleSpyChat: (id, messages) => ipcRenderer.invoke('kaggle:spy:chat', { id: String(id || ''), messages: (Array.isArray(messages) ? messages : []).slice(-24).map((m) => ({ role: m?.role === 'assistant' ? 'assistant' : 'user', content: String(m?.content || '').slice(0, 8000) })) }),
  kaggleQuota: () => ipcRenderer.invoke('kaggle:quota'),
  onKaggleSpy: (cb) => { const f = (_e, d) => cb(d); ipcRenderer.on('kaggle:spy:update', f); return () => ipcRenderer.removeListener('kaggle:spy:update', f); },
  onKaggleSpyDelta: (cb) => { const f = (_e, d) => cb(d); ipcRenderer.on('kaggle:spy:delta', f); return () => ipcRenderer.removeListener('kaggle:spy:delta', f); },
});
