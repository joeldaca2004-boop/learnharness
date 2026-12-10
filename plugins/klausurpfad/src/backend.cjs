'use strict';
const fs = require('node:fs');
const path = require('node:path');
const core = require('./core.cjs');
const defaultPath = require('./corporate-finance.json');

const STATE_VERSION = 1;

function openStore(dir) {
  const file = path.join(dir, 'state.json');
  const read = () => {
    try {
      const state = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (state.version > STATE_VERSION) throw new Error('Klausurpfad data was written by a newer plugin version.');
      return state;
    } catch (error) {
      if (error.code === 'ENOENT') return null;
      throw error;
    }
  };
  const write = (state) => {
    fs.mkdirSync(dir, { recursive: true });
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2));
    fs.renameSync(tmp, file);
  };
  let state = read();
  if (!state) {
    state = { version: STATE_VERSION, path: core.validatePath(structuredClone(defaultPath)), manual: {} };
    write(state);
  }
  return {
    get: () => state,
    change(update) { const next = structuredClone(state); update(next); write(next); state = next; return state; },
  };
}

function collectAttempts(learning) {
  const attempts = [];
  for (const item of learning.listSessions()) {
    let record = null;
    try { record = learning.getSession(item.id); } catch { record = null; }
    if (!record || !Array.isArray(record.messages)) continue;
    attempts.push(...core.attemptsFromMessages(record.messages, record.id));
  }
  return attempts;
}

function activate(ctx) {
  if (!ctx.learning?.graph || !ctx.registerInstructions) throw new Error('This app build does not provide the capabilities Klausurpfad needs.');
  const store = openStore(ctx.dataDirectory);
  const alive = () => { if (ctx.signal.aborted) throw new Error('Klausurpfad is disabled.'); };

  function progressNow(tzOffsetMinutes = 0) {
    const state = store.get();
    const graph = ctx.learning.graph();
    const propositions = Array.isArray(graph.propositions) ? graph.propositions : [];
    const attempts = collectAttempts(ctx.learning);
    const progress = core.computeProgress({ path: state.path, propositions, attempts, manual: state.manual, now: Date.now(), tzOffsetMinutes });
    return { path: state.path, progress };
  }

  // Keep the teacher/practice instructions in step with the learner's stage.
  let unregisterInstructions = null;
  let lastText = '';
  function refreshInstructions() {
    if (ctx.signal.aborted) return;
    let text;
    try {
      const { path: p, progress } = progressNow(-60); // Europe/Berlin (UTC+1) for day boundaries
      text = core.instructionsText(p, progress);
    } catch (error) {
      console.error('[klausurpfad] could not compute progress:', error);
      return;
    }
    if (text === lastText) return;
    unregisterInstructions?.();
    unregisterInstructions = ctx.registerInstructions({ agents: ['teacher', 'practice'], text });
    lastText = text;
  }
  refreshInstructions();
  let timer = null;
  const offEvents = ctx.events.on(() => {
    clearTimeout(timer);
    timer = setTimeout(refreshInstructions, 3000);
  });
  ctx.cleanup(() => { clearTimeout(timer); offEvents(); unregisterInstructions?.(); });

  const handle = (name, fn) => ctx.handle(name, (input = {}) => {
    alive();
    if (input === null || typeof input !== 'object' || Array.isArray(input)) throw new Error('Invalid input.');
    return fn(input);
  });

  handle('get-progress', ({ tzOffsetMinutes }) => progressNow(Number.isFinite(tzOffsetMinutes) ? tzOffsetMinutes : 0));
  handle('set-exam-date', ({ examDate }) => {
    if (examDate !== null && !/^\d{4}-\d{2}-\d{2}$/.test(String(examDate))) throw new Error('Datum im Format JJJJ-MM-TT angeben.');
    store.change(s => { s.path.examDate = examDate; if (examDate) delete s.path.examDateNote; });
    refreshInstructions();
    ctx.events.emit('changed');
    return { ok: true };
  });
  handle('assign', ({ propositionId, topicId }) => {
    if (typeof propositionId !== 'string' || !propositionId) throw new Error('Missing proposition.');
    const topics = new Set(store.get().path.topics.map(t => t.id));
    if (topicId !== null && topicId !== 'auto' && !topics.has(topicId)) throw new Error('Unknown topic.');
    store.change(s => { if (topicId === 'auto') delete s.manual[propositionId]; else s.manual[propositionId] = topicId; });
    refreshInstructions();
    ctx.events.emit('changed');
    return { ok: true };
  });
}

module.exports = { activate, openStore, collectAttempts };
