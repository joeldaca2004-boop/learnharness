import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { NoteStore } from "../src/backend.ts";
import { displayTitle, matches, parseContent, summarize } from "../src/model.ts";

const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), "notes-test-"));
const stroke = { kind: "pen", color: "ink", width: 2.6, points: [10, 10, 0.5, 20, 30, 0.7] };

test("create, save, list and get a note", () => {
  let now = 1000;
  const store = new NoteStore(temp(), () => now);
  const note = store.create();
  assert.equal(note.revision, 0);
  assert.deepEqual(note.pages, [{ strokes: [] }]);
  now = 2000;
  const result = store.save(note.id, 0, { title: "IRR", text: "Interner Zinsfuß\nzweite Zeile", pages: [{ strokes: [stroke] }, { strokes: [] }] });
  assert.deepEqual(result, { ok: true, revision: 1, updated: 2000 });
  const loaded = store.get(note.id);
  assert.equal(loaded.title, "IRR");
  assert.equal(loaded.pages.length, 2);
  assert.deepEqual(loaded.pages[0]!.strokes[0], stroke);
  const [summary] = store.list();
  assert.equal(summary!.inked, true);
  assert.equal(summary!.pages, 2);
});

test("a stale revision returns the server copy instead of overwriting", () => {
  const store = new NoteStore(temp());
  const note = store.create();
  assert.equal(store.save(note.id, 0, { title: "iPad", text: "", pages: [{ strokes: [] }] }).ok, true);
  const stale = store.save(note.id, 0, { title: "Mac", text: "", pages: [{ strokes: [] }] });
  assert.equal(stale.ok, false);
  if (!stale.ok) assert.equal(stale.conflict.title, "iPad");
  assert.equal(store.get(note.id).title, "iPad");
});

test("delete moves the file to trash, never removes it", () => {
  const dir = temp(), store = new NoteStore(dir);
  const note = store.create();
  store.trash(note.id);
  assert.deepEqual(store.list(), []);
  assert.equal(fs.readdirSync(path.join(dir, "trash")).length, 1);
  assert.throws(() => store.get(note.id), /gibt es nicht mehr/);
});

test("invalid input is rejected", () => {
  const store = new NoteStore(temp());
  const note = store.create();
  assert.throws(() => store.get("../etc/passwd"), /Ungültige Notiz-ID/);
  assert.throws(() => store.save(note.id, 0, { title: "", text: "", pages: [] }), /Seitenzahl/);
  assert.throws(() => parseContent({ title: "", text: "", pages: [{ strokes: [{ ...stroke, color: "pink" }] }] }), /Farbe/);
  assert.throws(() => parseContent({ title: "", text: "", pages: [{ strokes: [{ ...stroke, points: [1, 2] }] }] }), /Strichpunkte/);
});

test("unreadable files are skipped in the list", () => {
  const dir = temp(), store = new NoteStore(dir);
  store.create();
  fs.writeFileSync(path.join(dir, "notes", "broken.json"), "{");
  assert.equal(store.list().length, 1);
});

test("titles and search", () => {
  const store = new NoteStore(temp());
  const note = store.create({ title: "", text: "Kapitalwert\nmehr", pages: [{ strokes: [] }] });
  const summary = summarize(note);
  assert.equal(displayTitle(summary), "Kapitalwert mehr".slice(0, 80));
  assert.equal(displayTitle({ title: "", preview: "" }), "Unbenannte Notiz");
  assert.equal(matches(summary, "kapital"), true);
  assert.equal(matches(summary, "WACC"), false);
});
