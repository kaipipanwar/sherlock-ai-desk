const { spawn } = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');

const root = path.resolve(__dirname, '..');
const viteEntry = path.join(root, 'node_modules', 'vite', 'bin', 'vite.js');
if (!fs.existsSync(viteEntry)) {
  console.error('Vite is missing. Install dependencies in this folder first.');
  process.exit(1);
}

const env = {
  ...process.env,
  SHERLOCK_HOME: process.env.SHERLOCK_HOME || path.resolve(__dirname, '..', '..'),   // the Sherlock folder
  SHERLOCK_DEV_SERVER_URL: 'http://127.0.0.1:4188',
};
const vite = spawn(process.execPath, [viteEntry], { cwd: root, env, stdio: 'inherit' });
let electron = null;
let stopping = false;

async function waitForVite() {
  for (let i = 0; i < 80; i += 1) {
    if (vite.exitCode !== null) throw new Error('Vite exited before it became ready.');
    try {
      const response = await fetch(env.SHERLOCK_DEV_SERVER_URL);
      if (response.ok) return;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error('Vite did not become ready on 127.0.0.1:4188.');
}

function stop() {
  if (stopping) return;
  stopping = true;
  if (electron && electron.exitCode === null) electron.kill();
  if (vite.exitCode === null) vite.kill();
}

process.on('SIGINT', stop);
process.on('SIGTERM', stop);

waitForVite()
  .then(() => {
    const electronBin = require('electron');
    electron = spawn(electronBin, [root], { cwd: root, env, stdio: 'inherit' });
    electron.on('exit', (code) => {
      stop();
      process.exitCode = code || 0;
    });
  })
  .catch((error) => {
    console.error(error.message);
    stop();
    process.exitCode = 1;
  });
