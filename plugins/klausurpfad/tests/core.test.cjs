'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const core = require('../src/core.cjs');
const cf = require('../src/corporate-finance.json');

const DAY = 86400000;
const T0 = Date.parse('2026-12-10T10:00:00Z');
const prop = (id, name, statement = '') => ({ id, name, statement, aliases: [] });
const pose = (id, target, at) => ({ id: `m-${id}`, role: 'assistant', timestamp: at, content: [{ type: 'toolCall', id, name: 'problem', arguments: { target } }] });
const result = (id, isError = false) => ({ role: 'toolResult', toolCallId: id, isError, content: [] });
const conclude = (id, outcome, rung, at) => ({ id: `m-${id}`, role: 'assistant', timestamp: at, content: [{ type: 'toolCall', id, name: 'conclude', arguments: { outcome, rung, verdict: '', missClass: null, retest: false } }] });

function session(entries) {
  const messages = [];
  entries.forEach(([target, outcome, rung, at], i) => {
    messages.push(pose(`p${i}`, target, at), result(`p${i}`), conclude(`c${i}`, outcome, rung, at + 60000), result(`c${i}`));
  });
  return messages;
}

test('the Corporate Finance path is valid and has no unknown prerequisites', () => {
  assert.doesNotThrow(() => core.validatePath(structuredClone(cf)));
});

test('keywords: the most specific topic wins and short acronyms need whole words', () => {
  const a = core.assignPropositions(cf, [
    prop('1', 'Modifizierter interner Zinsfuß', 'Der modifizierte IZF nach Baldwin ...'),
    prop('2', 'Interner Zinsfuß', 'Der IZF ist der Zins, bei dem C0 = 0'),
    prop('3', 'Irrelevanz der Ergänzungsinvestition', 'Die Ergänzungsinvestition ist irrelevant für den Kapitalwert'),
    prop('4', 'Barwert', 'Abzinsen einer Zahlung mit q^-n'),
    prop('5', 'Photosynthese', 'Pflanzen wandeln Licht um'),
  ]);
  assert.equal(a['1'], 'mizf');
  assert.equal(a['2'], 'izf');
  assert.equal(a['3'], 'ergaenzung');
  assert.equal(a['4'], 'zeitwert');
  assert.equal(a['5'], null);
});

test('manual assignment overrides keywords, null removes', () => {
  const a = core.assignPropositions(cf, [prop('1', 'Kapitalwert'), prop('2', 'Kapitalwert')], { 1: 'izf', 2: null });
  assert.equal(a['1'], 'izf');
  assert.equal(a['2'], null);
});

test('attempts: only clean poses with targets count, closed by a clean conclude', () => {
  const messages = [
    pose('a', ['n1'], T0), result('a', true), // errored pose ignored
    pose('b', ['n1'], T0 + 1), result('b'), conclude('c', 'solved', null, T0 + 2), result('c'),
    pose('d', [], T0 + 3), result('d'), // no target
  ];
  const attempts = core.attemptsFromMessages(messages, 'chat');
  assert.equal(attempts.length, 1);
  assert.deepEqual(attempts[0].targets, ['n1']);
  assert.equal(attempts[0].outcome, 'solved');
});

function progress(entries, now, propositions = [prop('k', 'Kapitalwert', 'C0')]) {
  const attempts = core.attemptsFromMessages(session(entries));
  return core.computeProgress({ path: cf, propositions, attempts, now }).topics.find(t => t.id === 'kapitalwert');
}

test('stage 1: explained only (graph proposition, no exercises)', () => {
  const t = progress([], T0);
  assert.equal(t.stage, 1);
  assert.equal(t.stageLabel, 'erklärt');
});

test('stage 2: two secure solves, latest secure; hints above R1 do not count', () => {
  assert.equal(progress([[['k'], 'solved', 'R3', T0], [['k'], 'solved', null, T0 + 1000]], T0 + DAY / 4).stage, 1);
  assert.equal(progress([[['k'], 'solved', null, T0], [['k'], 'solved', 'R1', T0 + 1000]], T0 + DAY / 4).stage, 2);
});

test('a failed latest attempt drops back from geübt', () => {
  assert.equal(progress([[['k'], 'solved', null, T0], [['k'], 'solved', null, T0 + 1000], [['k'], 'surrendered', 'R5', T0 + 2000]], T0 + DAY / 4).stage, 1);
});

test('stage 3: secure on two different days, then due after the interval falls to geübt (not grey)', () => {
  const entries = [[['k'], 'solved', null, T0], [['k'], 'solved', null, T0 + DAY]];
  const fresh = progress(entries, T0 + DAY + 1000);
  assert.equal(fresh.stage, 3);
  assert.equal(fresh.due, false);
  const later = progress(entries, T0 + DAY + 3 * DAY);
  assert.equal(later.due, true);
  assert.equal(later.stage, 2);
  assert.equal(later.stageLabel, 'Wiederholung fällig');
});

test('next: due reviews first, then ready topics by prerequisite depth; upcoming topics are locked', () => {
  const p = core.computeProgress({ path: cf, propositions: [], attempts: [], now: T0 });
  assert.deepEqual(p.next.map(n => n.id), ['grundlagen', 'zeitwert', 'kap1']);
  const fin = p.topics.find(t => t.id === 'finanzierung');
  assert.equal(fin.upcoming, true);
  assert.equal(fin.ready, false);
  const izf = p.topics.find(t => t.id === 'izf');
  assert.deepEqual(izf.missingPrereqs, ['kapitalwert']);
});

test('instructions mention the path and the next topics', () => {
  const p = core.computeProgress({ path: cf, propositions: [], attempts: [], now: T0 });
  const text = core.instructionsText(cf, p);
  assert.match(text, /Corporate Finance/);
  assert.match(text, /Empfohlen als Nächstes/);
  assert.match(text, /Rechenweg/);
});

test('solvedWithHints counts as secure only with a small hint (R0/R1)', () => {
  assert.equal(core.isSecure({ outcome: 'solvedWithHints', rung: 'R1' }), true);
  assert.equal(core.isSecure({ outcome: 'solvedWithHints', rung: 'R2' }), false);
  assert.equal(core.isSecure({ outcome: 'movedOn', rung: null }), false);
});
