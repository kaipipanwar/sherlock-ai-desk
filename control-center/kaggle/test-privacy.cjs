'use strict';
// Proves the privacy gate rejects bad uploads and accepts a clean allowlisted params.json.
// Run: node test-privacy.cjs   (no network, no Kaggle calls)
const fs = require('fs');
const os = require('os');
const path = require('path');
const gate = require('./privacy-gate.cjs');

let fails = 0;
function expect(name, cond, detail) {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? '  -> ' + detail : ''}`);
  if (!cond) fails++;
}
function mk(files, manifestFiles) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'gate-test-'));
  for (const [n, c] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(d, n)), { recursive: true });
    fs.writeFileSync(path.join(d, n), c);
  }
  fs.writeFileSync(path.join(d, 'share-manifest.json'),
    JSON.stringify({ files: manifestFiles.map((n) => ({ name: n, shareable: true })) }));
  return d;
}

// 1. fake key file (even though it is allowlisted)
const fakeKey = 'sk-' + 'abcdefghijklmnopqrstuvwx1234567890';
let d = mk({ 'params.json': JSON.stringify({ spread: 0.3 }), 'notes.txt': 'key=' + fakeKey }, ['params.json', 'notes.txt']);
let r = gate.check(d);
expect('rejects a file containing a fake API key', r.some((x) => /secret pattern/.test(x)), r.join(' | '));

// 2. non-allowlisted file next to a good one
d = mk({ 'params.json': '{"spread":0.3}', 'extra.csv': 'a,b\n1,2' }, ['params.json']);
r = gate.check(d);
expect('rejects a file not in the allowlist', r.some((x) => /not in allowlist: extra\.csv/.test(x)), r.join(' | '));

// 3. vault path
d = mk({ 'second-brain/note.md': 'hello' }, ['second-brain/note.md']);
r = gate.check(d);
expect('rejects a vault (second-brain) path', r.some((x) => /blocked path/.test(x)), r.join(' | '));
r = gate.check(path.join(__dirname, '..', '..', 'second-brain'));
expect('rejects the real vault folder', r.length > 0, r[0]);

// 4. telegram.json and health words
d = mk({ 'telegram.json': '{}' }, ['telegram.json']);
expect('rejects telegram.json', gate.check(d).some((x) => /blocked path/.test(x)));
d = mk({ 'params.json': '{"note":"patient symptoms"}' }, ['params.json']);
expect('rejects health words', gate.check(d).some((x) => /health/.test(x)));

// 5. missing manifest
d = fs.mkdtempSync(path.join(os.tmpdir(), 'gate-test-'));
fs.writeFileSync(path.join(d, 'params.json'), '{}');
expect('rejects a folder with no share-manifest.json', gate.check(d).length > 0);

// 6. good allowlisted params.json is accepted
d = mk({ 'params.json': JSON.stringify({ fast: [5, 10], slow: [50, 100], spread: 0.3, holdout_start: '2024-01-01' }) }, ['params.json']);
r = gate.check(d);
expect('accepts an allowlisted params.json', r.length === 0, r.join(' | '));

console.log(fails ? `\n${fails} test(s) FAILED` : '\nAll tests passed');
process.exit(fails ? 1 : 0);
