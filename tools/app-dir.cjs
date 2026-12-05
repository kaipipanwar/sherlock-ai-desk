// Where Sherlock's app code is (user-profile.cjs, deep-think.cjs, ...), for the tools in this folder (2026-12-05).
// From the source: the control-center folder next to tools. Installed: the app is elsewhere, and it writes its folder
// into <work folder>\.sherlock-app on every start. SHERLOCK_APP_DIR wins when set.
'use strict';
const fs = require('node:fs');
const path = require('node:path');

module.exports = function appDir() {
  const ok = (d) => d && fs.existsSync(path.join(d, 'user-profile.cjs'));
  if (ok(process.env.SHERLOCK_APP_DIR)) return process.env.SHERLOCK_APP_DIR;
  const sibling = path.resolve(__dirname, '..', 'control-center');
  if (ok(sibling)) return sibling;
  try { const d = fs.readFileSync(path.join(__dirname, '..', '.sherlock-app'), 'utf8').trim(); if (ok(d)) return d; } catch {}
  return sibling;
};
