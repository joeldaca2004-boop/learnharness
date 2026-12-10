# Klausurpfad

Community plugin for LearnHarness: a fixed learning path for one exam, here Corporate Finance WS 26/27.
Topics are laid out by prerequisites and fill from grey to white as you learn.

## Stages

| Stage | Meaning |
| --- | --- |
| offen | Nothing yet. |
| erklärt | Propositions for the topic are in the knowledge graph (teach session or import). Does not count as learned. |
| geübt | In practice sessions at least two problems on the topic solved securely (solved, or solved with at most hint rung R1), the latest attempt secure. |
| sicher (white) | Additionally solved securely on at least two different days. |
| Wiederholung fällig | A white topic falls back to "geübt" (never grey) once its review is due: 3, 7, 14, then 30 days after the last secure solve. |

Evidence comes from read-only learning data: graph propositions (`ctx.learning.graph()`) and practice
problems whose `target` lists proposition ids, closed by `conclude`. Propositions are matched to topics
by keywords (the most specific keyword wins); any proposition can be reassigned by hand in the view.

The plugin also adds the path, stages and next topics to the teacher and practice agents' instructions.

## Build, test, install

```sh
npm run build   # copies src/ into dist/
npm test
```

Copy `dist/` to `<plugins-directory>/klausurpfad/dist/` (shown in Settings → Community plugins),
refresh the list and enable **Klausurpfad**. Data lives in the sibling `data/state.json`.

The path itself is `src/corporate-finance.json` (from the course's LERNÜBERSICHT.md).
