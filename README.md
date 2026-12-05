# Sherlock AI Desk

One desk for all your AIs on Windows. Sherlock runs Claude Code, Codex, Gemini CLI and local models side by side in one
window, gives them **one shared memory** (an Obsidian notes folder every AI reads and writes), and picks the cheapest AI
that can do each job well. Free, open source (MIT).

**[Website](https://kaipipanwar.github.io/sherlock-ai-desk/)** · **[Download for Windows](https://github.com/kaipipanwar/sherlock-ai-desk/releases/latest)** · **[Guide (PDF)](https://kaipipanwar.github.io/sherlock-ai-desk/Sherlock-AI-Desk-Guide.pdf)** · **[40-second tour](https://kaipipanwar.github.io/sherlock-ai-desk/Sherlock-AI-Desk-tour.mp4)**

![Sherlock's main screen](docs/img/9-main.png)

## What it does
- **AI terminals in tabs**: Claude Code, Codex, Gemini CLI and a plain PowerShell, with a status light that shows when an
  AI needs you.
- **Shared memory**: every AI reads the same notes before it works and saves what it learned after. Open the folder in
  Obsidian to see it all as a graph.
- **Free Brains**: free cloud AIs (Gemini, Groq, Mistral, NVIDIA, OpenRouter) answer everyday questions. You only need
  their free keys; the setup wizard shows where to get them.
- **Private stays private**: messages with your private words (health, your surname, anything you choose) go only to a
  model on your own PC, never to the cloud.
- **Light on every PC**: Sherlock checks your hardware and picks a level (Lite, Standard, Plus, Workstation). On small
  PCs it turns off glass effects and animations and frees its window when you close it to the tray.
- **Phone**: talk to Sherlock and watch your terminals from your phone on the same Wi-Fi (Android app in `phone-app/`).
- **Telegram (optional)**: send notes and videos to Sherlock from anywhere through your own free bot.

## What you need
- Windows 10 or 11.
- [Node.js](https://nodejs.org/en/download) (LTS) to install and start Sherlock.
- At least one AI: a free key from one of the Free Brains sites, and/or one AI terminal
  ([Claude Code](https://code.claude.com/docs/en/setup), [Gemini CLI](https://github.com/google-gemini/gemini-cli),
  [Codex](https://developers.openai.com/codex)).
- Helpful, not required: [Obsidian](https://obsidian.md/download) (to read the notes),
  [Ollama](https://ollama.com/download) (AI on your own PC), [Python](https://www.python.org/downloads/windows/) (voice and
  video watching), [Git for Windows](https://git-scm.com/downloads/win).

You do not have to collect these first. The setup wizard checks your PC and gives you a Download button (and a "Make an
account" button where one is needed) for everything that is missing.

## Start it
**Easiest:** download `Sherlock-AI-Desk-Setup-<version>.exe` from the Releases page and run it. It installs for your
Windows user only (no admin password) and puts Sherlock on the Desktop and in the Start menu. The installer is not
signed yet, so Windows may say "Windows protected your PC": click **More info**, then **Run anyway**.

**From the code:** install [Node.js](https://nodejs.org/en/download) (LTS), then double-click `Start Sherlock.cmd` in
this folder. The first start installs and builds (a few minutes); after that it opens at once. Or, in PowerShell:

```powershell
cd sherlock-ai-desk\control-center
npm install
npm run build
npm start
```

The first time, the **setup wizard** opens: your name, folders, what this PC can run, the programs to get, free AI keys,
your phone and Telegram. Every answer is saved as you go, and you can run it again any time with `Ctrl+K`, "setup".

## Your data
- Keys are kept in a file locked by Windows (DPAPI), never in the notes and never in this repository.
- The notes folder is plain Markdown on your disk. Back it up like any other folder.
- Nothing is sent anywhere unless you use a cloud AI; private messages never are.

## Privacy policy
Sherlock has no account, no analytics and no usage reports; nothing is sent to its author. It goes online only for what
you ask: your tasks go to the AIs that answer them (a model on your PC, the cloud AIs you added keys for, or free no-key
AI services such as Kilo, Blockrun, Vireonix, free.ai, Pollinations, APIsFreeLLM and LLM7, which get only your message,
not your notes). A message with one of your private words never leaves your PC. Claude Code, Codex and Gemini CLI are
separate programs with their own privacy policies. Telegram is used only if you set up your own bot; the phone app talks
only to your own PC; the setup wizard downloads programs and models only when you click a button.

## Code signing policy
Free code signing provided by [SignPath.io](https://signpath.io), certificate by [SignPath Foundation](https://signpath.org)
(applied for; until it is approved, the installer is not signed).
- Committers and reviewers: [Khayam Panwar](https://github.com/kaipipanwar). Pull requests from others are reviewed before merging.
- Approvers: [Khayam Panwar](https://github.com/kaipipanwar) approves every release by hand before it is signed.
- Every release file is built from this repository on GitHub Actions (`.github/workflows/build.yml`), and only Sherlock
  AI Desk's own files are signed.

## Folders
- `control-center/` - the Sherlock app (Electron)
- `phone-app/` - the Android app
- `voice/` - the local voice
- `tools/` - the note linker and helpers the AIs use
- `second-brain/` - your starter notes (the shared memory)
- `AGENTS.md`, `CLAUDE.md`, `GEMINI.md` - the rules every AI reads first

## Licence
MIT. See `LICENSE`. Other projects Sherlock uses keep their own licences: see `control-center/THIRD-PARTY-NOTICES.md`.
