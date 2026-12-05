// Launcher for "Open in Windows Terminal" (Claude Code, 2026-12-04).
// Windows Terminal runs this with Electron as plain Node. It starts the real command with its exact arguments,
// taken from SHERLOCK_WT_LAUNCH (JSON: { file, args, verbatim }), so Windows Terminal never re-splits or re-quotes them.
// Keys and settings arrive as normal environment values, the same as in Sherlock's own tab.
const { spawn } = require('node:child_process');

let launch;
try { launch = JSON.parse(process.env.SHERLOCK_WT_LAUNCH || ''); } catch { launch = null; }
if (!launch || !launch.file) { console.error('Sherlock: nothing to start.'); process.exit(1); }

const env = { ...process.env };
delete env.SHERLOCK_WT_LAUNCH;
delete env.ELECTRON_RUN_AS_NODE;   // only this launcher runs as Node; the real program must not

process.on('SIGINT', () => {});    // Ctrl+C is for the program, not for this launcher
const child = spawn(launch.file, launch.verbatim ? [launch.args.join(' ')] : launch.args, {
  stdio: 'inherit', env, windowsVerbatimArguments: !!launch.verbatim,
});
child.on('error', (e) => { console.error('Sherlock could not start it: ' + e.message); process.exitCode = 1; });
child.on('exit', (code) => { process.exitCode = code ?? 0; });
