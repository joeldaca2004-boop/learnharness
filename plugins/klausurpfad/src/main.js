// Klausurpfad frontend: one view that draws the exam path, grey to white.
const SVG = 'http://www.w3.org/2000/svg';
const NODE_W = 220;
const NODE_H = 58;
const COL_GAP = 28;
const ROW_GAP = 34;
const STAGE_TEXT = ['offen', 'erklärt', 'geübt', 'sicher'];
const STAGE_HELP = [
  'Noch nicht behandelt.',
  'Erklärt bekommen. Zählt noch nicht als gelernt.',
  'Aufgaben sicher gelöst (mindestens zwei ohne große Hilfe, die letzte richtig).',
  'Zusätzlich an mindestens zwei Tagen sicher gelöst. Ganz weiß.',
];

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of children.flat()) if (c !== null && c !== undefined && c !== false) node.append(c instanceof Node ? c : String(c));
  return node;
}

function svg(tag, attrs = {}) {
  const node = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  return node;
}

function formatDate(ms) {
  return new Date(ms).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

// Top-to-bottom: each prerequisite level is one row, so the path stays readable without scaling.
export function layout(path, depth) {
  const rows = new Map();
  for (const t of path.topics) {
    const d = depth[t.id] ?? 0;
    if (!rows.has(d)) rows.set(d, []);
    rows.get(d).push(t.id);
  }
  const maxCols = Math.max(...[...rows.values()].map(r => r.length));
  const width = maxCols * NODE_W + (maxCols - 1) * COL_GAP;
  const pos = {};
  for (const [d, ids] of rows) {
    const rowWidth = ids.length * NODE_W + (ids.length - 1) * COL_GAP;
    const left = (width - rowWidth) / 2;
    ids.forEach((id, i) => { pos[id] = { x: left + i * (NODE_W + COL_GAP), y: d * (NODE_H + ROW_GAP) }; });
  }
  const height = (Math.max(...rows.keys()) + 1) * (NODE_H + ROW_GAP) - ROW_GAP;
  return { pos, width, height };
}

function wrap(text, max = 25) {
  const words = text.split(/\s+/);
  const lines = [''];
  for (const w of words) {
    const cur = lines[lines.length - 1];
    if (!cur) lines[lines.length - 1] = w;
    else if ((cur + ' ' + w).length <= max) lines[lines.length - 1] = cur + ' ' + w;
    else lines.push(w);
  }
  if (lines.length > 2) { lines.length = 2; lines[1] = lines[1].replace(/.{0,2}$/, '…'); }
  return lines;
}

function drawGraph(data, selectedId, onSelect) {
  const { path, progress } = data;
  const { pos, width, height } = layout(path, progress.depth);
  const pad = 12;
  const root = svg('svg', { class: 'kp-graph', viewBox: `${-pad} ${-pad} ${width + 2 * pad} ${height + 2 * pad}`, width: width + 2 * pad, height: height + 2 * pad, role: 'img', 'aria-label': 'Klausurpfad' });
  const stateById = new Map(progress.topics.map(t => [t.id, t]));
  for (const t of path.topics) {
    for (const p of t.prereqs ?? []) {
      const a = pos[p], b = pos[t.id];
      if (!a || !b) continue;
      const x1 = a.x + NODE_W / 2, y1 = a.y + NODE_H, x2 = b.x + NODE_W / 2, y2 = b.y;
      const mid = (y1 + y2) / 2;
      const done = (stateById.get(p)?.stage ?? 0) >= 2;
      root.append(svg('path', { d: `M${x1},${y1} C${x1},${mid} ${x2},${mid} ${x2},${y2}`, class: `kp-edge${done ? ' kp-edge-done' : ''}` }));
    }
  }
  for (const t of path.topics) {
    const s = stateById.get(t.id);
    const p = pos[t.id];
    const classes = ['kp-node', `kp-stage-${s.stage}`];
    if (s.due) classes.push('kp-due');
    if (s.upcoming) classes.push('kp-upcoming');
    if (s.ready && s.stage < 2) classes.push('kp-ready');
    if (t.id === selectedId) classes.push('kp-selected');
    const g = svg('g', { class: classes.join(' '), transform: `translate(${p.x},${p.y})`, tabindex: 0, role: 'button', 'aria-label': `${t.title}: ${s.stageLabel}` });
    g.append(svg('rect', { width: NODE_W, height: NODE_H, rx: 10, class: 'kp-node-box' }));
    const lines = wrap(t.title);
    lines.forEach((line, i) => {
      const text = svg('text', { x: 12, y: 21 + i * 16, class: 'kp-node-title' });
      text.textContent = line;
      g.append(text);
    });
    const sub = svg('text', { x: 12, y: NODE_H - 8, class: 'kp-node-sub' });
    sub.textContent = s.upcoming ? `ab ${t.availableFrom.split('-').reverse().join('.')}` : `${t.chapter} · ${s.stageLabel}`;
    g.append(sub);
    const title = svg('title');
    title.textContent = `${t.title}\n${s.stageLabel}`;
    g.append(title);
    const pick = () => onSelect(t.id);
    g.addEventListener('click', pick);
    g.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); } });
    root.append(g);
  }
  return root;
}

function topicOptions(path, current) {
  return [
    el('option', { value: 'auto', selected: current === 'auto' }, 'automatisch'),
    el('option', { value: '', selected: current === '' }, 'keinem Thema'),
    ...path.topics.map(t => el('option', { value: t.id, selected: current === t.id }, t.title)),
  ];
}

function details(context, data, topicId, refresh) {
  const { path, progress } = data;
  const t = path.topics.find(x => x.id === topicId);
  const s = progress.topics.find(x => x.id === topicId);
  if (!t || !s) return el('div');
  const byId = new Map(path.topics.map(x => [x.id, x]));
  const reassign = async (propositionId, value) => {
    await context.call('assign', { propositionId, topicId: value === '' ? null : value });
    refresh();
  };
  return el('div', { class: 'kp-details' },
    el('h3', {}, t.title),
    el('p', { class: 'kp-muted' }, `${t.chapter} · Klausurrelevanz ${t.relevance}`),
    el('p', {}, el('strong', {}, `Stand: ${s.stageLabel}. `), s.due ? 'Die Wiederholung ist fällig. Nach einer sicheren Wiederholung wird das Thema wieder weiß.' : STAGE_HELP[s.stage]),
    s.nextReview && !s.due ? el('p', { class: 'kp-muted' }, `Nächste Wiederholung ab ${formatDate(s.nextReview)}.`) : null,
    s.missingPrereqs.length && s.stage < 2 ? el('p', { class: 'kp-warn' }, `Erst sicher üben: ${s.missingPrereqs.map(id => byId.get(id)?.title ?? id).join(', ')}.`) : null,
    el('h4', {}, 'Das musst du können'),
    el('ul', {}, (t.goals ?? []).map(g => el('li', {}, g))),
    el('h4', {}, 'Übungen'),
    el('ul', {}, (t.exercises ?? []).map(g => el('li', {}, g))),
    el('h4', {}, 'Dein Nachweis'),
    el('p', { class: 'kp-muted' }, `${s.propositionCount} Aussagen im Wissensgraphen · ${s.attemptCount} Übungsaufgaben, davon ${s.secureCount} sicher gelöst an ${s.secureDays} Tag(en).`),
    s.propositions.length ? el('details', {},
      el('summary', {}, 'Zugeordnete Aussagen'),
      el('ul', { class: 'kp-props' }, s.propositions.map(p => el('li', {},
        el('span', {}, p.name),
        el('select', { class: 'kp-select', 'aria-label': `Thema für ${p.name}`, onchange: e => reassign(p.id, e.target.value) }, topicOptions(path, t.id)),
      ))),
    ) : null,
  );
}

function render(context, root, data, state, refresh) {
  const { path, progress } = data;
  const byId = new Map(path.topics.map(x => [x.id, x]));
  const pct = Math.round(((progress.counts[2] * 0.75 + progress.counts[3]) / progress.total) * 100);
  const exam = path.examDate ? `${formatDate(Date.parse(`${path.examDate}T00:00:00Z`))}${path.examDateNote ? ` (${path.examDateNote})` : ''}` : 'offen';
  const examInput = el('input', { type: 'date', class: 'kp-input', value: path.examDate ?? '', 'aria-label': 'Klausurdatum' });
  examInput.addEventListener('change', async () => {
    await context.call('set-exam-date', { examDate: examInput.value || null });
    refresh();
  });
  const header = el('div', { class: 'kp-header' },
    el('div', {},
      el('h2', {}, path.title),
      el('p', { class: 'kp-muted' }, `Klausur: ${exam}${progress.daysToExam !== null && progress.daysToExam >= 0 ? ` · noch ${progress.daysToExam} Tage` : ''}`),
    ),
    el('label', { class: 'kp-exam' }, 'Klausurdatum ', examInput),
  );
  const summary = el('div', { class: 'kp-summary' },
    el('div', { class: 'kp-bar', role: 'progressbar', 'aria-valuenow': pct, 'aria-valuemin': 0, 'aria-valuemax': 100 }, el('div', { class: 'kp-bar-fill', style: `width:${pct}%` })),
    el('span', {}, `${progress.counts[3]} sicher · ${progress.counts[2]} geübt · ${progress.counts[1]} erklärt · ${progress.counts[0]} offen`),
  );
  const next = el('div', { class: 'kp-next' },
    el('strong', {}, 'Als Nächstes: '),
    progress.next.length
      ? progress.next.map((n, i) => el('button', { class: 'kp-chip', onclick: () => { state.selected = n.id; render(context, root, data, state, refresh); } }, `${i + 1}. ${byId.get(n.id).title} (${n.reason})`))
      : el('span', {}, 'Alles erledigt oder noch nicht freigeschaltet.'),
  );
  const legend = el('div', { class: 'kp-legend' }, STAGE_TEXT.map((label, i) => el('span', { class: 'kp-legend-item' }, el('span', { class: `kp-swatch kp-stage-${i}` }), label)),
    el('span', { class: 'kp-legend-item' }, el('span', { class: 'kp-swatch kp-stage-2 kp-due' }), 'Wiederholung fällig'),
    el('span', { class: 'kp-legend-item' }, el('span', { class: 'kp-swatch kp-stage-0 kp-upcoming' }), 'kommt noch'));
  const graphWrap = el('div', { class: 'kp-graph-wrap' }, drawGraph(data, state.selected, id => { state.selected = id; render(context, root, data, state, refresh); }));
  const side = state.selected ? details(context, data, state.selected, refresh) : el('div', { class: 'kp-details kp-muted' }, 'Tippe auf ein Thema für Lernziele, Übungen und deinen Nachweis.');
  const unassigned = progress.unassigned ? el('details', { class: 'kp-unassigned' },
    el('summary', {}, `${progress.unassigned} Aussagen im Wissensgraphen gehören zu keinem Thema dieses Pfads`),
    el('p', { class: 'kp-muted' }, 'Normal für Aussagen aus anderen Fächern. Gehört eine zu Corporate Finance, ordne sie hier zu.'),
    el('ul', { class: 'kp-props' }, progress.unassignedList.map(p => el('li', {},
      el('span', {}, p.name),
      el('select', { class: 'kp-select', 'aria-label': `Thema für ${p.name}`, onchange: async e => { await context.call('assign', { propositionId: p.id, topicId: e.target.value === '' ? null : e.target.value }); refresh(); } }, topicOptions(path, 'auto')),
    ))),
  ) : null;
  const how = el('details', { class: 'kp-how' },
    el('summary', {}, 'Wie füllt sich der Pfad?'),
    el('ul', {},
      el('li', {}, 'Erklärt: Eine Teach-Session hat Aussagen zu dem Thema in deinen Wissensgraphen gebracht.'),
      el('li', {}, 'Geübt: In Practice-Sessions mindestens zwei Aufgaben zum Thema sicher gelöst (ohne oder mit kleinem Tipp), die letzte richtig.'),
      el('li', {}, 'Sicher (weiß): Das an mindestens zwei verschiedenen Tagen geschafft.'),
      el('li', {}, 'Wiederholung fällig: Nach 3, 7, 14, dann 30 Tagen fällt ein weißes Thema auf „geübt“ zurück, bis du es wieder sicher löst.'),
      el('li', {}, 'Der Tutor kennt den Pfad und schlägt das nächste Thema vor.'),
    ));
  root.replaceChildren(header, summary, next, legend, el('div', { class: 'kp-main' }, graphWrap, side), unassigned ?? '', how);
}

export function activate(context) {
  context.registerView({
    id: 'path',
    name: 'Klausurpfad',
    mount(container, signal) {
      const root = el('div', { class: 'kp-root' }, el('p', { class: 'kp-muted' }, 'Lade Klausurpfad …'));
      container.append(root);
      const state = { selected: null };
      let timer = null;
      let seq = 0;
      const refresh = async () => {
        const mine = ++seq;
        try {
          const data = await context.call('get-progress', { tzOffsetMinutes: new Date().getTimezoneOffset() });
          if (signal.aborted || mine !== seq) return;
          render(context, root, data, state, refresh);
        } catch (error) {
          if (signal.aborted) return;
          root.replaceChildren(el('p', { class: 'kp-error' }, `Klausurpfad konnte nicht geladen werden: ${error.message}`));
        }
      };
      const soon = () => { clearTimeout(timer); timer = setTimeout(refresh, 1500); };
      const offApp = context.onAppEvent(soon);
      const offNote = context.onNotification(soon);
      const offResync = context.onResync(refresh);
      refresh();
      return () => { clearTimeout(timer); offApp(); offNote(); offResync(); container.replaceChildren(); };
    },
  });
  const icon = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="5" cy="6" r="2.5"/><circle cx="19" cy="6" r="2.5"/><circle cx="12" cy="18" r="2.5"/><path d="M7.5 6h9M6.5 8l4.3 8M17.5 8l-4.3 8"/></svg>';
  context.registerAction({ id: 'open', name: 'Klausurpfad', icon, run: () => context.app.openView('path') });
  context.placeAction({ id: 'sidebar-open', actionId: 'open', location: 'sidebar' });
  context.placeAction({ id: 'graph-open', actionId: 'open', location: 'graph' });
}
