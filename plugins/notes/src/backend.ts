import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { PluginBackendContext } from "learnharness-plugin-api";
import { emptyNote, parseContent, parseId, parseNote, summarize, type Note, type NoteSummary } from "./model.ts";

export type SaveResult = { ok: true; revision: number; updated: number } | { ok: false; conflict: Note };

/** One JSON file per note under data/notes/. Deleted notes move to data/trash/,
 * never removed. Both the desktop app and the iPad (browser mode) reach the same
 * server, so this is the single shared copy. */
export class NoteStore {
  readonly notesDir: string;
  readonly trashDir: string;
  constructor(dataDirectory: string, private readonly now: () => number = Date.now) {
    this.notesDir = path.join(dataDirectory, "notes");
    this.trashDir = path.join(dataDirectory, "trash");
  }
  private file(id: string): string { return path.join(this.notesDir, `${parseId(id)}.json`); }
  private read(id: string): Note | undefined {
    let raw: string;
    try { raw = fs.readFileSync(this.file(id), "utf8"); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined; throw error; }
    return parseNote(JSON.parse(raw));
  }
  private write(note: Note): void {
    fs.mkdirSync(this.notesDir, { recursive: true });
    const temporary = path.join(this.notesDir, `.${note.id}-${randomUUID()}.tmp`);
    try {
      fs.writeFileSync(temporary, JSON.stringify(note), { flag: "wx", mode: 0o600 });
      fs.renameSync(temporary, this.file(note.id));
    } finally { fs.rmSync(temporary, { force: true }); }
  }
  list(): NoteSummary[] {
    let names: string[];
    try { names = fs.readdirSync(this.notesDir); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return []; throw error; }
    const notes: NoteSummary[] = [];
    for (const name of names) {
      if (!name.endsWith(".json") || name.startsWith(".")) continue;
      try { const note = this.read(name.slice(0, -5)); if (note) notes.push(summarize(note)); }
      catch { /* An unreadable file is skipped, never rewritten. */ }
    }
    return notes.sort((a, b) => b.updated - a.updated);
  }
  get(id: string): Note {
    const note = this.read(id);
    if (!note) throw new Error("Diese Notiz gibt es nicht mehr.");
    return note;
  }
  create(content?: unknown): Note {
    const now = this.now();
    const note = { ...emptyNote(randomUUID(), now), ...(content === undefined ? {} : parseContent(content)) };
    this.write(note);
    return note;
  }
  save(id: string, baseRevision: unknown, content: unknown): SaveResult {
    if (typeof baseRevision !== "number" || !Number.isSafeInteger(baseRevision)) throw new Error("Ungültige Revision.");
    const parsed = parseContent(content);
    const current = this.get(id);
    if (current.revision !== baseRevision) return { ok: false, conflict: current };
    const next: Note = { ...current, ...parsed, revision: current.revision + 1, updated: Math.max(this.now(), current.updated) };
    this.write(next);
    return { ok: true, revision: next.revision, updated: next.updated };
  }
  trash(id: string): void {
    const source = this.file(id);
    fs.mkdirSync(this.trashDir, { recursive: true });
    try { fs.renameSync(source, path.join(this.trashDir, `${id}-${this.now()}.json`)); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
  }
}

function field(input: unknown, key: string): unknown {
  return input && typeof input === "object" && !Array.isArray(input) ? (input as Record<string, unknown>)[key] : undefined;
}

export function activate(ctx: PluginBackendContext): () => void {
  const store = new NoteStore(ctx.dataDirectory);
  const assertActive = () => { if (ctx.signal.aborted) throw new Error("Notizen ist deaktiviert."); };
  const changed = (id: string, revision: number | null) => ctx.events.emit("note-changed", { id, revision });
  const handles = [
    ctx.handle("list", () => { assertActive(); return store.list(); }),
    ctx.handle("get", input => { assertActive(); return store.get(parseId(field(input, "id"))); }),
    ctx.handle("create", input => {
      assertActive();
      const note = store.create(field(input, "content"));
      changed(note.id, note.revision);
      return note;
    }),
    ctx.handle("save", input => {
      assertActive();
      const id = parseId(field(input, "id"));
      const result = store.save(id, field(input, "baseRevision"), field(input, "content"));
      if (result.ok) changed(id, result.revision);
      return result;
    }),
    ctx.handle("delete", input => {
      assertActive();
      const id = parseId(field(input, "id"));
      store.trash(id);
      changed(id, null);
      return { ok: true };
    }),
  ];
  return () => { for (const dispose of handles.splice(0)) dispose(); };
}
