// Sherlock AI Desk (Claude Code, 2026-12-05): the programs a new user may need, for the setup wizard's "Tools" step.
// For each: what it is for (plain words), how Sherlock finds it, where to download it, and where to make an account.
// Links checked 2026-12-05 (all answered). Install commands from the official pages:
//   Claude Code  https://code.claude.com/docs/en/setup              irm https://claude.ai/install.ps1 | iex
//   Gemini CLI   github.com/google-gemini/gemini-cli README          npm install -g @google/gemini-cli
//   Codex        github.com/openai/codex README                       npm install -g @openai/codex
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const LOCAL = process.env.LOCALAPPDATA || '';
const PF = process.env.ProgramFiles || 'C:\\Program Files';
// Sherlock's own voice folder (SHERLOCK_HOME is set by main.cjs before the wizard asks).
const voiceDir = () => path.join(process.env.SHERLOCK_HOME || path.join(__dirname, '..'), 'voice');

// need: 'start' = needed to get going, 'helpful' = makes Sherlock better, 'ai' = an AI terminal (pick one or more)
const TOOLS = [
  { id: 'obsidian', name: 'Obsidian', need: 'helpful', why: 'Opens your notes folder (the second brain every AI shares) as a clean app. Free, no account needed.',
    download: 'https://obsidian.md/download', files: [path.join(LOCAL, 'Programs', 'Obsidian', 'Obsidian.exe'), path.join(PF, 'Obsidian', 'Obsidian.exe')] },
  { id: 'ollama', name: 'Ollama', need: 'helpful', why: 'Runs AI models on this PC, so private questions never leave it. Free. An account is only for its cloud models.',
    download: 'https://ollama.com/download', account: 'https://ollama.com/signup', command: 'ollama', files: [path.join(LOCAL, 'Programs', 'Ollama', 'ollama.exe')] },
  { id: 'python', name: 'Python', need: 'helpful', why: 'Sherlock\'s voice and video watching run on it. While installing, tick "Add python.exe to PATH".',
    download: 'https://www.python.org/downloads/windows/', version: ['python', '--version'] },
  { id: 'voice', name: 'Sherlock voice', need: 'helpful', why: 'Lets Sherlock speak and hear you, all on this PC. Downloads about 500 MB once (and its own Python if needed).',
    download: 'https://github.com/thewh1teagle/kokoro-onnx',
    files: () => { const d = voiceDir(); return fs.existsSync(path.join(d, 'kokoro-v1.0.onnx')) ? [path.join(d, '.venv', 'Scripts', 'python.exe')] : []; },
    install: () => `powershell -NoProfile -ExecutionPolicy Bypass -File "${path.join(voiceDir(), 'setup-voice.ps1')}"` },
  { id: 'node', name: 'Node.js', need: 'start', why: 'Gemini CLI and Codex install with it (npm). Take the LTS version.',
    download: 'https://nodejs.org/en/download', version: ['node', '--version'] },
  { id: 'git', name: 'Git for Windows', need: 'helpful', why: 'Claude Code works best with it (Git Bash), and it keeps the history of your code.',
    download: 'https://git-scm.com/downloads/win', command: 'git', files: [path.join(PF, 'Git', 'cmd', 'git.exe')] },
  { id: 'claude', name: 'Claude Code', need: 'ai', why: 'Anthropic\'s AI that writes and fixes code in a terminal. Needs a paid Claude plan or an API key.',
    download: 'https://code.claude.com/docs/en/setup', account: 'https://claude.ai/login', command: 'claude',
    files: [path.join(process.env.USERPROFILE || '', '.local', 'bin', 'claude.exe')], install: 'irm https://claude.ai/install.ps1 | iex', after: 'claude' },
  { id: 'gemini', name: 'Gemini CLI', need: 'ai', why: 'Google\'s AI in a terminal. Free with a Google account. Needs Node.js first.',
    download: 'https://github.com/google-gemini/gemini-cli', account: 'https://accounts.google.com/signup', command: 'gemini',
    install: 'npm install -g @google/gemini-cli', after: 'gemini', needs: 'node' },
  { id: 'codex', name: 'Codex', need: 'ai', why: 'OpenAI\'s AI in a terminal. Sign in with a ChatGPT account or use an API key. Needs Node.js first.',
    download: 'https://developers.openai.com/codex', account: 'https://chatgpt.com/auth/login', command: 'codex',
    install: 'npm install -g @openai/codex', after: 'codex', needs: 'node' },
];

// Every page the wizard may open (main.cjs lets only these out to the browser).
const links = () => TOOLS.flatMap((t) => [t.download, t.account]).filter(Boolean);

// helpers from main.cjs: findCommand(name) -> path|null, runFile(cmd, args) -> { stdout }, extra: { codex: path|null }
async function check({ findCommand, runFile, extra = {} }) {
  return Promise.all(TOOLS.map(async (t) => {
    const files = typeof t.files === 'function' ? t.files() : t.files || [];
    let found = extra[t.id] || files.find((f) => f && fs.existsSync(f)) || null;
    if (!found && t.command) found = await findCommand(t.command).catch(() => null);
    if (!found && t.version) {   // Windows has a fake "python" that only opens the Store: it prints no version
      try { const { stdout } = await runFile(t.version[0], [t.version[1]], { timeout: 5000 }); if (/\d+\.\d+/.test(stdout)) found = stdout.trim().split(/\s+/).pop(); } catch {}
    }
    const { files: _files, version, ...rest } = t;
    if (typeof rest.install === 'function') rest.install = rest.install();   // a plain string can cross IPC
    return { ...rest, found: found ? String(found) : '' };
  }));
}

module.exports = { TOOLS, links, check };
