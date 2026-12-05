// node --test hardware.test.cjs  (Sherlock AI Desk, 2026-12-05)
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { recommend } = require('./hardware.cjs');
const { clean } = require('./user-profile.cjs');

const pc = (ramGB, vramGB, vendor = 'nvidia', diskFreeGB = 200) => ({ ramGB, diskFreeGB, gpu: vramGB ? { vramGB, vendor } : null });

test('8 GB NVIDIA laptop card (RTX 5060) -> 9B on the card', () => {
  const r = recommend(pc(32, 8));
  assert.equal(r.sizeB, 9); assert.equal(r.level, 'good'); assert.equal(r.onGpu, true); assert.equal(r.kaggle.worth, true);
});
test('12 GB -> 14B, 24 GB -> 32B and no Kaggle needed', () => {
  assert.equal(recommend(pc(32, 12)).sizeB, 14);
  const big = recommend(pc(64, 24));
  assert.equal(big.sizeB, 32); assert.equal(big.level, 'big'); assert.equal(big.kaggle.worth, false);
});
test('no graphics card: 16 GB RAM -> 8B on the processor, 8 GB RAM -> cloud only', () => {
  const cpu = recommend(pc(16, 0));
  assert.equal(cpu.level, 'cpu'); assert.equal(cpu.sizeB, 8); assert.equal(cpu.onGpu, false);
  const none = recommend(pc(8, 0));
  assert.equal(none.level, 'cloud'); assert.equal(none.sizeB, 0); assert.equal(none.uncensored, null);
});
test('small shared Intel graphics do not count as a card', () => {
  assert.equal(recommend(pc(16, 2, 'intel')).onGpu, false);
});
test('low disk is reported', () => {
  assert.equal(recommend(pc(32, 8, 'nvidia', 5)).diskOk, false);
});
test('empty or broken input does not throw', () => {
  assert.equal(recommend(undefined).level, 'cloud');
  assert.equal(recommend({}).level, 'cloud');
});

const { tier } = require('./hardware.cjs');
test('levels: 8 GB laptop -> Lite, 16 GB no card -> Standard, 16 GB + 8 GB card -> Plus, 64 GB + 24 GB -> Workstation', () => {
  assert.equal(tier(pc(7.8, 0)).id, 'lite');
  assert.equal(tier(pc(7.8, 0)).effects, 'off');
  assert.equal(tier(pc(15.4, 0)).id, 'standard');
  assert.equal(tier(pc(15.4, 2, 'intel')).id, 'standard');      // shared Intel graphics are not a card
  assert.equal(tier(pc(15.4, 8)).id, 'plus');                    // a gaming laptop (RTX 5060)
  assert.equal(tier(pc(15.4, 8)).localAgents, true);
  assert.equal(tier(pc(64, 24)).id, 'workstation');
  assert.equal(tier(pc(8, 8)).id, 'lite');                       // a card, but too little RAM to load the model
  assert.equal(tier(undefined).id, 'lite');                      // unknown PC: start at the bottom
});

test('profile: bad project paths are dropped (no cmd.exe tricks, no relative paths)', () => {
  const p = clean({ name: 'Ana Silva', projects: { good: 'C:\\Work\\App', bad: 'C:\\x" & calc', rel: 'work\\app' }, privateWords: ['Silva', 'x'] });
  assert.deepEqual(p.projects, { good: 'C:\\Work\\App' });
  assert.deepEqual(p.privateWords, ['silva']);
  assert.equal(p.secondLanguage, false);
});
test('profile: empty file gives safe defaults', () => {
  const p = clean(null);
  assert.equal(p.name, ''); assert.deepEqual(p.projects, {}); assert.equal(p.homeDir, '');
});
