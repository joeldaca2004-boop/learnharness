'use strict';
// Klausurpfad core: pure functions, no host or filesystem access.
// Stages (decided with Joel, 09.12.2026):
//   0 offen    – nothing yet
//   1 erklärt  – explained (graph propositions or attempts exist), does not count as learned
//   2 geübt    – exercises solved reliably: >= 2 secure solves and the latest attempt secure
//   3 sicher   – additionally repeated: secure solves on >= 2 different days, latest secure
// A "sicher" topic whose review is due drops back to stage 2 (never to grey).

const DAY = 24 * 60 * 60 * 1000;
const SECURE_RUNGS = new Set([null, undefined, 'R0', 'R1']);
const REVIEW_INTERVALS = [0, 1, 3, 7, 14, 30]; // days, indexed by distinct secure days (capped)
const STAGE_LABELS = ['offen', 'erklärt', 'geübt', 'sicher'];

function normalize(text) {
  return String(text ?? '').toLowerCase().normalize('NFC');
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Keywords match at a word start; short ones (<= 4 chars, e.g. "irr", "npv") must be whole words,
// so "irrelevant" never counts as IRR.
function keywordPattern(keyword) {
  const k = normalize(keyword).trim();
  const tail = k.length <= 4 ? '(?![\\p{L}\\p{N}])' : '';
  return new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(k)}${tail}`, 'u');
}

function compileMatcher(path) {
  const entries = [];
  for (const topic of path.topics) {
    for (const keyword of topic.keywords ?? []) {
      if (!String(keyword).trim()) continue;
      entries.push({ topicId: topic.id, length: normalize(keyword).trim().length, re: keywordPattern(keyword) });
    }
  }
  // The longest (most specific) matching keyword wins: "modifizierter interner zinsfuß" beats "interner zinsfuß".
  entries.sort((a, b) => b.length - a.length);
  return (proposition) => {
    const text = normalize(`${proposition.name ?? ''} \n ${proposition.statement ?? ''} \n ${(proposition.aliases ?? []).join(' \n ')}`);
    for (const e of entries) if (e.re.test(text)) return e.topicId;
    return null;
  };
}

/** Assign each graph proposition to at most one topic (manual assignment first, then keywords). */
function assignPropositions(path, propositions, manual = {}) {
  const match = compileMatcher(path);
  const topicIds = new Set(path.topics.map(t => t.id));
  const byProposition = {};
  for (const p of propositions) {
    const fixed = Object.hasOwn(manual, p.id) ? manual[p.id] : undefined;
    const topicId = fixed !== undefined ? (fixed && topicIds.has(fixed) ? fixed : null) : match(p);
    byProposition[p.id] = topicId;
  }
  return byProposition;
}

function isCleanResult(messages) {
  const failed = new Set();
  for (const m of messages) {
    if (m && m.role === 'toolResult' && m.isError) failed.add(m.toolCallId);
  }
  return id => !failed.has(id);
}

/**
 * Practice attempts from one saved session: a pose is any clean tool call with a non-empty
 * `target` array (native `problem` and plugin problem types), closed by the next clean `conclude`.
 */
function attemptsFromMessages(messages, chatId = '') {
  const clean = isCleanResult(messages);
  const attempts = [];
  let open = null;
  for (const m of messages) {
    if (!m || m.role !== 'assistant' || !Array.isArray(m.content)) continue;
    for (const block of m.content) {
      if (!block || block.type !== 'toolCall' || !clean(block.id)) continue;
      const args = block.arguments ?? {};
      if (block.name === 'conclude') {
        if (open) {
          attempts.push({ chatId, targets: open.targets, posedAt: open.at, at: m.timestamp ?? open.at, outcome: args.outcome ?? null, rung: args.rung ?? null });
          open = null;
        }
        continue;
      }
      if (Array.isArray(args.target) && args.target.length > 0) {
        open = { targets: args.target.map(String), at: m.timestamp ?? 0 };
      }
    }
  }
  return attempts;
}

// Secure = solved on your own or with at most a small hint (rung R0/R1).
function isSecure(attempt) {
  return (attempt.outcome === 'solved' || attempt.outcome === 'solvedWithHints') && SECURE_RUNGS.has(attempt.rung);
}

function localDay(ms, offsetMinutes = 0) {
  return Math.floor((ms - offsetMinutes * 60000) / DAY);
}

function reviewIntervalDays(secureDays) {
  return REVIEW_INTERVALS[Math.min(secureDays, REVIEW_INTERVALS.length - 1)];
}

function depthOf(path) {
  const byId = new Map(path.topics.map(t => [t.id, t]));
  const depth = new Map();
  const visit = (id, seen = new Set()) => {
    if (depth.has(id)) return depth.get(id);
    if (seen.has(id)) return 0; // cycle guard
    seen.add(id);
    const t = byId.get(id);
    const d = !t || !t.prereqs?.length ? 0 : 1 + Math.max(...t.prereqs.filter(p => byId.has(p)).map(p => visit(p, seen)), -1);
    depth.set(id, d);
    return d;
  };
  for (const t of path.topics) visit(t.id);
  return depth;
}

/**
 * Compute every topic's stage.
 * input: { path, propositions, attempts, manual, now, tzOffsetMinutes }
 */
function computeProgress({ path, propositions = [], attempts = [], manual = {}, now = Date.now(), tzOffsetMinutes = 0 }) {
  const assignment = assignPropositions(path, propositions, manual);
  const today = localDay(now, tzOffsetMinutes);
  const perTopic = new Map(path.topics.map(t => [t.id, { propositions: [], attempts: [] }]));
  for (const p of propositions) {
    const topicId = assignment[p.id];
    if (topicId && perTopic.has(topicId)) perTopic.get(topicId).propositions.push({ id: p.id, name: p.name });
  }
  for (const a of attempts) {
    const topics = new Set(a.targets.map(id => assignment[id]).filter(Boolean));
    for (const topicId of topics) perTopic.get(topicId)?.attempts.push(a);
  }

  const topics = path.topics.map(topic => {
    const evidence = perTopic.get(topic.id);
    const list = [...evidence.attempts].sort((a, b) => a.at - b.at);
    const secure = list.filter(isSecure);
    const latest = list[list.length - 1] ?? null;
    const latestSecure = latest ? isSecure(latest) : false;
    const secureDays = new Set(secure.map(a => localDay(a.at, tzOffsetMinutes))).size;
    const practiced = secure.length >= 2 && latestSecure;
    const mastered = practiced && secureDays >= 2;
    let stage = 0;
    if (evidence.propositions.length > 0 || list.length > 0) stage = 1;
    if (practiced) stage = 2;
    if (mastered) stage = 3;
    let due = false;
    let nextReview = null;
    if (mastered) {
      const lastSecureDay = localDay(secure[secure.length - 1].at, tzOffsetMinutes);
      const reviewDay = lastSecureDay + reviewIntervalDays(secureDays);
      nextReview = (reviewDay * DAY) + tzOffsetMinutes * 60000;
      if (today >= reviewDay) { due = true; stage = 2; }
    }
    const upcoming = Boolean(topic.availableFrom) && Date.parse(`${topic.availableFrom}T00:00:00Z`) > now;
    return {
      id: topic.id,
      stage,
      stageLabel: due ? 'Wiederholung fällig' : STAGE_LABELS[stage],
      due,
      upcoming,
      nextReview,
      propositionCount: evidence.propositions.length,
      propositions: evidence.propositions.slice(0, 30),
      attemptCount: list.length,
      secureCount: secure.length,
      secureDays,
      latestOutcome: latest ? { outcome: latest.outcome, rung: latest.rung, at: latest.at } : null,
    };
  });

  const byId = new Map(topics.map(t => [t.id, t]));
  for (const t of topics) {
    const topic = path.topics.find(x => x.id === t.id);
    t.missingPrereqs = (topic.prereqs ?? []).filter(p => (byId.get(p)?.stage ?? 0) < 2);
    t.ready = !t.upcoming && t.missingPrereqs.length === 0;
  }

  const rank = { hoch: 0, mittel: 1, niedrig: 2 };
  const depth = depthOf(path);
  const order = new Map(path.topics.map((t, i) => [t.id, i]));
  const meta = new Map(path.topics.map(t => [t.id, t]));
  const due = topics.filter(t => t.due);
  const open = topics
    .filter(t => t.ready && !t.due && t.stage < 2)
    .sort((a, b) => (depth.get(a.id) - depth.get(b.id))
      || ((rank[meta.get(a.id).relevance] ?? 3) - (rank[meta.get(b.id).relevance] ?? 3))
      || (order.get(a.id) - order.get(b.id)));
  const next = [...due, ...open].slice(0, 3).map(t => ({ id: t.id, reason: t.due ? 'Wiederholung fällig' : (t.stage === 1 ? 'erklärt, jetzt üben' : 'als Nächstes dran') }));

  const counts = [0, 0, 0, 0];
  for (const t of topics) counts[t.stage]++;
  const unassignedList = propositions.filter(p => !assignment[p.id]).map(p => ({ id: p.id, name: p.name }));
  const unassigned = unassignedList.length;
  const examMs = path.examDate ? Date.parse(`${path.examDate}T00:00:00Z`) : NaN;
  const daysToExam = Number.isFinite(examMs) ? Math.ceil((examMs - now) / DAY) : null;
  return { topics, next, counts, total: topics.length, unassigned, unassignedList: unassignedList.slice(0, 200), daysToExam, depth: Object.fromEntries(depth) };
}

/** Short system-prompt text so teacher and practice agents know the path. */
function instructionsText(path, progress) {
  const meta = new Map(path.topics.map(t => [t.id, t]));
  const line = t => `- ${meta.get(t.id).title} (${meta.get(t.id).chapter}): ${t.stageLabel}`;
  const next = progress.next.map(n => {
    const t = meta.get(n.id);
    return `- ${t.title}: ${n.reason}. Lernziele: ${(t.goals ?? []).join('; ')}. Übungen: ${(t.exercises ?? []).join('; ')}.`;
  });
  return [
    `Klausurpfad (Plugin): Der Lernende bereitet sich auf die Klausur „${path.title}“ vor${path.examDate ? `, Klausur ${path.examDateNote ? path.examDateNote : path.examDate}` : ''}.`,
    'Wenn die Session zu diesem Fach gehört, richte dich nach dem Pfad: Voraussetzungen vor darauf aufbauenden Themen, fällige Wiederholungen zuerst.',
    'Ein Thema gilt erst als gelernt, wenn der Lernende Aufgaben dazu sicher selbst löst; Erklären allein reicht nicht. Übe im Klausurstil.',
    path.hint ? `Prüfungshinweis: ${path.hint}` : '',
    'Aktueller Stand:',
    ...progress.topics.map(line),
    next.length ? 'Empfohlen als Nächstes:' : '',
    ...next,
    'Gehört die Session nicht zu diesem Fach, ignoriere diesen Abschnitt.',
  ].filter(Boolean).join('\n');
}

function validatePath(path) {
  if (!path || typeof path !== 'object' || !Array.isArray(path.topics) || !path.topics.length) throw new Error('Invalid path.');
  const ids = new Set();
  for (const t of path.topics) {
    if (!t || typeof t.id !== 'string' || !t.id || ids.has(t.id)) throw new Error('Invalid or duplicate topic id.');
    ids.add(t.id);
    if (typeof t.title !== 'string' || !t.title) throw new Error(`Topic ${t.id} needs a title.`);
  }
  for (const t of path.topics) for (const p of t.prereqs ?? []) if (!ids.has(p)) throw new Error(`Topic ${t.id} has unknown prerequisite ${p}.`);
  return path;
}

module.exports = {
  STAGE_LABELS,
  assignPropositions,
  attemptsFromMessages,
  computeProgress,
  depthOf,
  instructionsText,
  isSecure,
  keywordPattern,
  reviewIntervalDays,
  validatePath,
};
