// (Claude Code, 2026-11-22) Rebuild the window code when any source file is newer than the last build.
// Before, the launcher built only once (when dist was missing), so later fixes in src/ never reached the app.
// If the build fails, the old build is kept and Sherlock still starts.
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const built = path.join(root, 'dist', 'index.html');

function newest(dir) {
  let t = 0;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) t = Math.max(t, newest(full));
    else if (/\.(js|css|html|svg|png)$/i.test(e.name)) t = Math.max(t, fs.statSync(full).mtimeMs);
  }
  return t;
}

let builtAt = 0;
try { builtAt = fs.statSync(built).mtimeMs; } catch {}
const sources = Math.max(newest(path.join(root, 'src')), newest(path.join(root, 'public')), fs.statSync(path.join(root, 'index.html')).mtimeMs);

if (builtAt && sources <= builtAt) {
  console.log('Sherlock build is up to date.');
  process.exit(0);
}
console.log('Sherlock code changed since the last build. Building...');
const vite = path.join(root, 'node_modules', 'vite', 'bin', 'vite.js');
const r = spawnSync(process.execPath, [vite, 'build'], { cwd: root, stdio: 'inherit' });
if (r.status !== 0) {
  console.error('Build failed. Starting Sherlock with the previous build.');
  process.exit(builtAt ? 0 : 1);
}
