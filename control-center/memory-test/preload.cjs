// Test-only preload: fakes window.sherlock so the real Sherlock screen runs without its main process,
// and feeds a terminal tab with Claude-Code-like output (full-screen colour redraws) for the burst test.
const { contextBridge, ipcRenderer } = require('electron');
const fs = require('fs');
const arg = (k, d) => (process.argv.find((a) => a.startsWith(`--${k}=`)) || '').split('=')[1] || d;
const MODE = arg('feed', 'redraw');        // redraw = 60 full screens a second; flood = as fast as possible
const SECS = Number(arg('secs', '120'));

const src = fs.readFileSync(require('path').join(__dirname, '..', 'preload.cjs'), 'utf8');
const names = [...new Set([...src.matchAll(/^\s*([a-zA-Z]+)\s*:/gm)].map((m) => m[1]))];
let onData = null; let fed = 0;

// One full screen like Claude Code's: move to each row, clear it, write coloured words, a spinner and a box.
const words = 'Reading file Edit Bash grep renderer.js main.cjs const function return await tokens thinking'.split(' ');
let frame = 0;
function screen(rows = 40, cols = 150) {
  frame++;
  let s = '\x1b[?2026h\x1b[H';
  for (let r = 1; r <= rows; r++) {
    s += `\x1b[${r};1H\x1b[2K`;
    let line = '';
    while (line.length < cols - 20) {
      const w = words[(r * 7 + frame + line.length) % words.length];
      const c = (r * 40 + frame * 3 + line.length) % 255;
      line += `\x1b[38;2;${c};${255 - c};${(c * 3) % 255}m${w} \x1b[2m${frame % 997}\x1b[22m `;
    }
    s += line + '\x1b[0m';
  }
  s += `\x1b[${rows + 1};1H\x1b[2K\x1b[38;2;255;138;61m${'⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏'[frame % 10]} Working… (${frame} frames)\x1b[0m\x1b[?2026l`;
  return s;
}
function startFeed(id) {
  const t0 = Date.now();
  const tick = () => {
    if (Date.now() - t0 > SECS * 1000) { console.log(`FEED DONE ${(fed / 1048576).toFixed(1)} MB`); return; }
    if (MODE === 'flood') { let chunk = ''; for (let i = 0; i < 8; i++) chunk += screen(); fed += chunk.length; onData?.({ id, data: chunk }); setTimeout(tick, 0); }
    else { const d = screen(); fed += d.length; onData?.({ id, data: d }); setTimeout(tick, 16); }
  };
  setTimeout(tick, 500);
}

const special = {
  ollamaModels: async () => [], brainGraph: async () => ({ exists: true, nodes: [], edges: [] }),
  memoryRead: async () => [], agents: async () => [], customList: async () => [], reports: async () => [],
  kaggleSpyStatus: async () => ({ on: false }), terminalList: async () => [], terminalPlanList: async () => [],
  profileGet: async () => ({ name: 'Test', setupDone: true }),
  snapshot: async () => ({ platform: 'Windows 11', cpu: { load: 23 }, memory: { used: 11e9, total: 16e9 } }),
  // ipc mode: the harness's main process sends the output, like Sherlock's main.cjs does (no waiting for the window).
  terminalStart: async () => { if (MODE === 'ipc') ipcRenderer.send('feed-start'); else setTimeout(() => startFeed('t1'), 300); return { id: 't1', cwd: 'C:\\test', title: 'PowerShell' }; },
  onTerminalData: (cb) => { onData = cb; ipcRenderer.on('terminal:data', (_e, d) => cb(d)); return () => {}; },
  terminalAck: (n) => ipcRenderer.send('terminal:ack', n),
};
const api = {};
for (const k of names) api[k] = special[k] || (k.startsWith('on') ? () => () => {} : async () => ({}));
contextBridge.exposeInMainWorld('sherlock', api);
