// Quick laptop actions for Sherlock (2026-11-18).
// "Open YouTube", "take a screenshot", "volume up", "lock the laptop" - done at once, no AI needed.
// Safety: only things from the fixed lists below can run. Spoken words never become a command line:
// they only pick an entry from a list, or become a search word inside a web address (encoded).
// Nothing here deletes, sends, pays or changes files. Bigger jobs still go to Sherlock and the agents.
'use strict';
const { spawn, execFile } = require('node:child_process');
const path = require('node:path');
const profile = require('./user-profile.cjs');   // the user's own projects (2026-12-05, Sherlock AI Desk)

// name said -> what Windows starts. Values are fixed here, never taken from what was said.
const APPS = {
  chrome: 'chrome', 'google chrome': 'chrome', browser: 'chrome', edge: 'msedge', 'microsoft edge': 'msedge',
  notepad: 'notepad', calculator: 'calc', calc: 'calc', 'file explorer': 'explorer', explorer: 'explorer', files: 'explorer',
  'task manager': 'taskmgr', settings: 'ms-settings:', 'wifi settings': 'ms-settings:network-wifi', 'bluetooth settings': 'ms-settings:bluetooth',
  'sound settings': 'ms-settings:sound', 'display settings': 'ms-settings:display', 'vs code': 'code', vscode: 'code', 'visual studio code': 'code',
  obsidian: 'obsidian://open', 'second brain': 'obsidian://open', spotify: 'spotify:', 'command prompt': 'cmd', powershell: 'powershell',
  'snipping tool': 'ms-screenclip:', camera: 'microsoft.windows.camera:', photos: 'ms-photos:', paint: 'mspaint', word: 'winword', excel: 'excel',
};
const SITES = {
  youtube: 'https://www.youtube.com', gmail: 'https://mail.google.com', email: 'https://mail.google.com', mail: 'https://mail.google.com',
  google: 'https://www.google.com', 'google calendar': 'https://calendar.google.com', calendar: 'https://calendar.google.com',
  'google drive': 'https://drive.google.com', drive: 'https://drive.google.com', github: 'https://github.com', chatgpt: 'https://chatgpt.com',
  'claude ai': 'https://claude.ai', 'claude website': 'https://claude.ai', whatsapp: 'https://web.whatsapp.com', 'whatsapp web': 'https://web.whatsapp.com',
  tradingview: 'https://www.tradingview.com', 'trading view': 'https://www.tradingview.com', instagram: 'https://www.instagram.com',
  netflix: 'https://www.netflix.com', 'google maps': 'https://maps.google.com', maps: 'https://maps.google.com', linkedin: 'https://www.linkedin.com',
  'google docs': 'https://docs.google.com', 'google sheets': 'https://sheets.google.com', perplexity: 'https://www.perplexity.ai', gemini: 'https://gemini.google.com',
};
const BASE_FOLDERS = {
  downloads: '%USERPROFILE%\\Downloads', documents: '%USERPROFILE%\\Documents', desktop: '%USERPROFILE%\\Desktop', pictures: '%USERPROFILE%\\Pictures',
};
// Fixed Windows folders + Sherlock's own folder + the user's projects from profile.json (paths checked there).
const folders = () => ({ ...BASE_FOLDERS, sherlock: profile.get().homeDir || process.env.SHERLOCK_HOME || path.join(__dirname, '..'), ...profile.get().projects });
// One button per folder (a project can have several spoken names for the same folder: the first one is shown).
function oneNamePerFolder() {
  const seen = new Set();
  return Object.entries(folders()).filter(([k, dir]) => {
    const key = String(dir).toLowerCase();
    if (['documents', 'desktop', 'pictures'].includes(k) || seen.has(key)) return false;
    seen.add(key); return true;
  }).map(([k]) => k);
}
// The names of Sherlock's AIs: "start Codex" is for Sherlock, not for Windows.
const HARNESS = /^(claude( code)?|codex|hermes|deepseek|antigravity|sherlock|mimo)$/i;

// Windows virtual keys, pressed by a tiny PowerShell line (no extra tools).
const KEYS = { volup: 175, voldown: 174, mute: 173, playpause: 179, next: 176, prev: 177 };

function createPcActions({ shell, desktopCapturer, screen, log = () => {} }) {
  const start = (target) => new Promise((resolve) => {
    // cmd's "start" finds apps by name (chrome, code...) and opens ms-settings: / spotify: links.
    // target always comes from the fixed lists above.
    const p = spawn('cmd.exe', ['/d', '/s', '/c', `start "" ${target}`], { windowsVerbatimArguments: true, windowsHide: true, detached: true, stdio: 'ignore' });
    p.on('error', () => resolve(false)); p.on('exit', (code) => resolve(code === 0)); p.unref();
  });
  const ps = (command) => new Promise((resolve) => execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], { windowsHide: true, timeout: 8000 }, (err, out) => resolve(err ? '' : String(out || '').trim())));
  const press = (key, times = 1) => ps(`$w=New-Object -ComObject WScript.Shell; 1..${times} | % { $w.SendKeys([char]${KEYS[key]}) }`);

  async function screenshot(maxWidth = 1600) {
    const d = screen.getPrimaryDisplay();
    const w = Math.round(d.size.width * d.scaleFactor), h = Math.round(d.size.height * d.scaleFactor);
    const k = Math.min(1, maxWidth / w);
    const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: Math.round(w * k), height: Math.round(h * k) } });
    const src = sources.find((s) => String(s.display_id) === String(d.id)) || sources[0];
    if (!src) throw new Error('No screen found.');
    return src.thumbnail.toJPEG(72);
  }

  async function battery() {
    const out = await ps('$b=Get-CimInstance Win32_Battery | Select-Object -First 1; if($b){"$($b.EstimatedChargeRemaining)|$($b.BatteryStatus)"}');
    const [pct, st] = out.split('|');
    if (!pct) return 'This laptop did not report a battery.';
    return `The laptop battery is at ${pct} percent${st === '2' ? ', and it is charging' : ''}.`;
  }

  // Button presses from the phone's Laptop tab. Returns { ok, reply }.
  async function run(action, arg = '') {
    const say = (ok, reply, extra = {}) => ({ ok, reply, ...extra });
    switch (action) {
      case 'app': { const t = APPS[String(arg).toLowerCase()]; if (!t) return say(false, 'I do not know that app.'); return say(await start(t), `Opening ${arg}.`); }
      case 'site': { const u = SITES[String(arg).toLowerCase()]; if (!u) return say(false, 'I do not know that website.'); await shell.openExternal(u); return say(true, `Opening ${arg} in the browser.`); }
      case 'folder': { const f = folders()[String(arg).toLowerCase()]; if (!f) return say(false, 'I do not know that folder.'); return say(await start(`explorer "${f}"`), `Opening the ${arg} folder.`); }
      case 'search': { const q = String(arg).trim().slice(0, 200); if (!q) return say(false, 'What should I search for?'); await shell.openExternal(`https://www.google.com/search?q=${encodeURIComponent(q)}`); return say(true, `Searching Google for ${q}.`); }
      case 'youtube': { const q = String(arg).trim().slice(0, 200); if (!q) return say(false, 'What should I look for on YouTube?'); await shell.openExternal(`https://www.youtube.com/results?search_query=${encodeURIComponent(q)}`); return say(true, `Searching YouTube for ${q}.`); }
      case 'volup': await press('volup', 5); return say(true, 'Volume up.');
      case 'voldown': await press('voldown', 5); return say(true, 'Volume down.');
      case 'mute': await press('mute'); return say(true, 'Sound muted or unmuted.');
      case 'playpause': await press('playpause'); return say(true, 'Play or pause.');
      case 'next': await press('next'); return say(true, 'Next track.');
      case 'prev': await press('prev'); return say(true, 'Previous track.');
      case 'lock': await start('rundll32.exe user32.dll,LockWorkStation'); return say(true, 'The laptop is locked.');
      case 'battery': return say(true, await battery());
      case 'screen': return say(true, 'Here is your laptop screen.', { screen: true });
      default: return say(false, 'Unknown action.');
    }
  }

  // Spoken or typed words -> one action, or null (then Sherlock handles it as usual).
  function match(text) {
    let t = String(text || '').toLowerCase().replace(/[.!?,]+$/g, '').replace(/^\s*(hey\s+)?sherlock[, ]+/, '').replace(/^\s*(please|can you|could you|would you)\s+/, '').replace(/\s+please$/, '').trim();
    t = t.replace(/\s+(on|in)\s+(the|my)\s+(laptop|computer|pc)$/, '').trim();
    if (!t || t.split(/\s+/).length > 14) return null;
    if (/^(take|grab|send)( me)? (a )?screen ?shot|^show( me)? (my |the )?(laptop )?screen|^what('?s| is) on (my |the )?(laptop|screen)/.test(t)) return { action: 'screen' };
    if (/^(lock)( the| my)? (laptop|computer|pc|screen)$/.test(t)) return { action: 'lock' };
    if (/battery/.test(t) && t.split(/\s+/).length <= 8) return { action: 'battery' };
    if (/^(turn |put )?(the )?volume up$|^(turn it|turn the sound) up$|^louder$|^increase (the )?volume$/.test(t)) return { action: 'volup' };
    if (/^(turn |put )?(the )?volume down$|^(turn it|turn the sound) down$|^quieter$|^(decrease|lower) (the )?volume$/.test(t)) return { action: 'voldown' };
    if (/^(mute|unmute)( the)?( sound| volume| laptop)?$/.test(t)) return { action: 'mute' };
    if (/^(pause|play|resume|stop)( the)?( music| song| video| media)?$/.test(t)) return { action: 'playpause' };
    if (/^(next|skip)( the)?( song| track| video)?$/.test(t)) return { action: 'next' };
    if (/^previous( song| track| video)?$/.test(t)) return { action: 'prev' };
    let m = t.match(/^(?:play|search|find|look for)\s+(.+?)\s+on youtube$/) || t.match(/^(?:search )?youtube (?:for )?(.+)$/);
    if (m) return { action: 'youtube', arg: m[1] };
    m = t.match(/^(?:google|search(?: google)?(?: for)?)\s+(.+)$/);
    if (m && !/^(my |the )?(files?|folders?|code|notes?)\b/.test(m[1])) return { action: 'search', arg: m[1].replace(/^for\s+/, '') };
    m = t.match(/^(?:open|launch|start|run|show)\s+(?:the\s+|my\s+)?(.+?)(?:\s+(?:app|website|site|page))?$/);
    if (m) {
      let name = m[1].trim();
      if (HARNESS.test(name)) return null;
      const folder = name.match(/^(.+?)\s+folder$/);
      if (folder && folders()[folder[1]]) return { action: 'folder', arg: folder[1] };
      if (SITES[name]) return { action: 'site', arg: name };
      if (APPS[name]) return { action: 'app', arg: name };
      if (folders()[name]) return { action: 'folder', arg: name };
    }
    return null;
  }

  async function tryText(text) {
    const m = match(text);
    if (!m) return { handled: false };
    try { const r = await run(m.action, m.arg); return { handled: true, ...r }; }
    catch (e) { log(`PC action failed: ${e.message}`); return { handled: true, ok: false, reply: `I could not do that on the laptop. ${e.message}` }; }
  }

  const lists = () => ({ apps: ['chrome', 'vs code', 'obsidian', 'file explorer', 'spotify', 'notepad', 'calculator', 'task manager', 'settings'], sites: ['youtube', 'gmail', 'calendar', 'drive', 'github', 'chatgpt', 'whatsapp', 'tradingview'], folders: oneNamePerFolder() });   // Sherlock, Downloads and the user's projects
  return { run, match, tryText, screenshot, lists };
}

module.exports = { createPcActions };
