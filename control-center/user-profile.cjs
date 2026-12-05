// Sherlock AI Desk (Claude Code, 2026-12-05): one settings file for the person who uses Sherlock.
// userData\profile.json is written by the installer / first-run setup. The code reads the user's name,
// language and folders from here, never from fixed paths, so Sherlock works on any PC.
// No secrets here: keys stay in secrets.json, locked by Windows.
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const FILE = 'profile.json';
const LEVELS = ['lite', 'standard', 'plus', 'workstation'];   // hardware levels, see hardware.cjs
const DEFAULTS = Object.freeze({
  name: '',              // what Sherlock calls the user; '' = "you" / "the user"
  secondLanguage: false, // true = English is the user's second language: plainer words
  homeDir: '',           // Sherlock's work folder (AGENTS.md, tools, voice...); '' = chosen by main.cjs
  vaultDir: '',          // Obsidian vault (the second brain); '' = <homeDir>\second-brain
  agentsDir: '',         // optional folder of shared Claude agents (and its ..\Council); '' = none
  projects: {},          // spoken name -> folder, for "open the X folder"
  privateWords: [],      // extra words that keep a message on this PC (surname, town...); the name is always one
  allowUncensored: false, // the user said yes to uncensored models (offered only when one fits this PC)
  setupDone: false,      // the first-run setup wizard was finished (or skipped)
  tier: '',              // hardware level found on this PC (hardware.cjs tier): lite, standard, plus, workstation
  tierChoice: '',        // the level the user picked instead; '' = use the one found
});

let file = '';
let data = { ...DEFAULTS, projects: {} };

const text = (v, max = 400) => String(v ?? '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, max);
function clean(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const projects = {};
  if (r.projects && typeof r.projects === 'object') {
    for (const [k, v] of Object.entries(r.projects).slice(0, 50)) {
      const key = text(k, 60).toLowerCase(); const dir = text(v);
      if (key && dir && path.isAbsolute(dir) && !/["&|<>^%]/.test(dir)) projects[key] = dir;   // no cmd.exe tricks: these reach explorer
    }
  }
  const dir = (v) => { const d = text(v); return d && path.isAbsolute(d) ? d : ''; };
  return {
    name: text(r.name, 60),
    secondLanguage: r.secondLanguage === true,
    homeDir: dir(r.homeDir), vaultDir: dir(r.vaultDir), agentsDir: dir(r.agentsDir),
    projects,
    allowUncensored: r.allowUncensored === true,
    setupDone: r.setupDone === true,
    tier: LEVELS.includes(r.tier) ? r.tier : '',
    tierChoice: LEVELS.includes(r.tierChoice) ? r.tierChoice : '',
    privateWords: (Array.isArray(r.privateWords) ? r.privateWords : []).map((w) => text(w, 40).toLowerCase()).filter((w) => w.length >= 2).slice(0, 100),
  };
}

// Call once at start with Electron's userData folder.
function init(userData) {
  file = path.join(userData, FILE);
  try { data = clean(JSON.parse(fs.readFileSync(file, 'utf8'))); } catch { data = clean({}); }
  return data;
}
// Tools that run on their own (the Kaggle command, engine-chat) never call init(): read the app's own file then.
function ready() {
  if (!file && process.env.APPDATA) init(path.join(process.env.APPDATA, 'sherlock-control-center'));
  return data;
}
const get = () => ready();
function save(patch) {
  ready();
  if (!file) throw new Error('Profile not ready yet.');
  const next = clean({ ...data, ...(patch || {}), projects: { ...data.projects, ...(patch?.projects || {}) } });
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(next, null, 2), 'utf8');
  data = next;
  return data;
}

// Words for AI instructions.
const who = () => ready().name || 'the user';                    // "Talk to Sam" / "Talk to the user"
const whose = () => (ready().name ? `${data.name}’s` : 'the user’s');
// One sentence about how to write for this user.
const plainLine = () => (ready().secondLanguage
  ? `English is ${whose()} second language: use plain words, short sentences and short paragraphs.`
  : 'Use plain words, short sentences and short paragraphs.');
// The vault note about the user: "About Sam.md" when that note exists, else "About me.md" (the starter vault's note).
function aboutNote() {
  const p = ready();
  if (!p.name) return 'About me';
  const vault = p.vaultDir || (p.homeDir ? path.join(p.homeDir, 'second-brain') : '');
  if (!vault) return `About ${p.name}`;   // no folder known: keep the old answer
  return fs.existsSync(path.join(vault, `About ${p.name}.md`)) || !fs.existsSync(path.join(vault, 'About me.md')) ? `About ${p.name}` : 'About me';
}

// Words that mark a message as private: every part of the name plus privateWords.
const privateWords = () => [...new Set([...ready().name.toLowerCase().split(/\s+/).filter((w) => w.length >= 2), ...data.privateWords])];

module.exports = { init, get, save, who, whose, plainLine, aboutNote, privateWords, clean, DEFAULTS };
