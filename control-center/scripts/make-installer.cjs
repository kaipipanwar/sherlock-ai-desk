// Sherlock AI Desk (Claude Code, 2026-12-05): build the Windows installer.  npm run installer
// Only from the PUBLIC copy (the sherlock-ai-desk folder, made by tools/public-copy/make-public-copy.cjs): the installer
// takes the work-folder files (tools, voice, starter notes...) from the folder above, and in the private source that
// folder holds the owner's own vault. So it refuses to run anywhere without the public-copy mark.
// Output: control-center\release\Sherlock-AI-Desk-Setup-<version>.exe
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execSync } = require('node:child_process');

const APP = path.resolve(__dirname, '..');
const ROOT = path.resolve(APP, '..');
if (!fs.existsSync(path.join(ROOT, '.sherlock-public-copy'))) {
  console.error('Stopped: build the installer from the public copy only (it would pack your private vault).\n'
    + 'Run: node tools/public-copy/make-public-copy.cjs, then npm install and npm run installer in sherlock-ai-desk\\control-center.');
  process.exit(1);
}
// A "#private-" marker left in a file means it was copied by hand from the private source, past the cutting step
// (happened once on 2026-12-05). Rebuild the copy with the tool instead.
const scan = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
  const p = path.join(dir, e.name);
  if (e.isDirectory()) return ['node_modules', 'release', 'dist', '.git'].includes(e.name) ? [] : scan(p);
  return /\.(cjs|js|mjs|html|css|py|md|ps1|Modelfile)$/.test(e.name) && fs.readFileSync(p, 'utf8').includes('#private-') && !/public-copy|make-installer/.test(p) ? [p] : [];
});
const leaked = scan(ROOT);
// Leaked keys (API keys, bot tokens, key files): stop before and check again after packing.
const { scanFolder } = require(path.join(ROOT, 'tools', 'public-copy', 'find-secrets.cjs'));
const keyCheck = (dir) => { const hits = scanFolder(dir); if (hits.length) { console.error(`Stopped: possible secret(s) in ${dir}:\n  ${hits.map((h) => `${h.file}:${h.line} ${h.what}`).join('\n  ')}`); process.exit(1); } };
keyCheck(ROOT);
if (leaked.length) { console.error(`Stopped: private code in the public copy (copied by hand?):\n  ${leaked.join('\n  ')}\nRebuild it: node tools/public-copy/make-public-copy.cjs`); process.exit(1); }
const bin = (name) => path.join(APP, 'node_modules', '.bin', process.platform === 'win32' ? `${name}.cmd` : name);
const run = (name, args) => execSync(`"${bin(name)}" ${args.join(' ')}`, { cwd: APP, stdio: 'inherit' });   // fixed words only
// The phone app, built from the public source (public app ID), so the installer can hand it to the user's phone.
// Needs Gradle 8.7 and the Android SDK (ANDROID_HOME); without them the installer is made without the APK.
function buildPhoneApp() {
  const phone = path.join(ROOT, 'phone-app');
  const dists = path.join(os.homedir(), '.gradle', 'wrapper', 'dists', 'gradle-8.7-bin');
  const gradle = process.env.GRADLE || (fs.existsSync(dists) ? fs.readdirSync(dists).map((d) => path.join(dists, d, 'gradle-8.7', 'bin', 'gradle.bat')).find((f) => fs.existsSync(f)) : null);
  try {
    if (!gradle) throw new Error('Gradle 8.7 not found (set GRADLE to gradle.bat)');
    execSync(`"${gradle}" --no-daemon -q assembleDebug`, { cwd: phone, stdio: 'inherit' });
    fs.copyFileSync(path.join(phone, 'app', 'build', 'outputs', 'apk', 'debug', 'app-debug.apk'), path.join(phone, 'Sherlock.apk'));
    console.log('Phone app built: phone-app\\Sherlock.apk');
  } catch (e) { console.warn(`WARNING: no phone app in this installer: ${e.message}`); }
}
buildPhoneApp();
run('vite', ['build']);
run('electron-builder', ['--win', 'nsis', '--x64']);
keyCheck(path.join(APP, 'release', 'win-unpacked', 'resources'));
console.log('No keys or secret files in the installer.');
