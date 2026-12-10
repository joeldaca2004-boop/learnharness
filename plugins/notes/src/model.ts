/** Shared note format (frontend and backend). Coordinates are page units, so a
 * note drawn on the iPad looks the same on the laptop at any window width. */
export const PAGE_WIDTH = 800;
export const PAGE_HEIGHT = 1132; // A4 proportions
export const MAX_PAGES = 200;
export const MAX_TITLE = 300;
export const MAX_TEXT = 1_000_000;
export const MAX_STROKES_PER_PAGE = 20_000;
export const MAX_POINTS_PER_STROKE = 20_000;
export const FORMAT = 1;

export const INK_COLORS = ["ink", "blue", "red", "green"] as const;
export type InkColor = typeof INK_COLORS[number];
export type StrokeKind = "pen" | "marker";

export interface InkStroke {
  kind: StrokeKind;
  color: InkColor;
  /** Base width in page units. */
  width: number;
  /** Flat [x, y, pressure, x, y, pressure, …]. */
  points: number[];
}
export interface NotePage { strokes: InkStroke[] }
export interface Note {
  format: typeof FORMAT;
  id: string;
  title: string;
  text: string;
  pages: NotePage[];
  created: number;
  updated: number;
  revision: number;
}
export interface NoteSummary { id: string; title: string; preview: string; pages: number; inked: boolean; updated: number }
export interface NoteContent { title: string; text: string; pages: NotePage[] }

export const ID_PATTERN = /^[A-Za-z0-9-]{1,64}$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
function fail(message: string): never { throw new Error(message); }

export function parseId(value: unknown): string {
  if (typeof value !== "string" || !ID_PATTERN.test(value)) fail("Ungültige Notiz-ID.");
  return value;
}

export function parseStroke(value: unknown): InkStroke {
  if (!isRecord(value)) fail("Ungültiger Strich.");
  const { kind, color, width, points } = value;
  if (kind !== "pen" && kind !== "marker") fail("Ungültige Strichart.");
  if (typeof color !== "string" || !(INK_COLORS as readonly string[]).includes(color)) fail("Ungültige Farbe.");
  if (typeof width !== "number" || !Number.isFinite(width) || width < 0.5 || width > 60) fail("Ungültige Strichstärke.");
  if (!Array.isArray(points) || points.length < 3 || points.length % 3 !== 0 || points.length > MAX_POINTS_PER_STROKE * 3)
    fail("Ungültige Strichpunkte.");
  for (const n of points) if (typeof n !== "number" || !Number.isFinite(n)) fail("Ungültige Strichpunkte.");
  return { kind, color: color as InkColor, width, points: points as number[] };
}

export function parsePages(value: unknown): NotePage[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > MAX_PAGES) fail("Ungültige Seitenzahl.");
  return value.map(page => {
    if (!isRecord(page) || !Array.isArray(page.strokes) || page.strokes.length > MAX_STROKES_PER_PAGE) fail("Ungültige Seite.");
    return { strokes: page.strokes.map(parseStroke) };
  });
}

export function parseContent(value: unknown): NoteContent {
  if (!isRecord(value)) fail("Ungültige Notiz.");
  const { title, text, pages } = value;
  if (typeof title !== "string" || title.length > MAX_TITLE) fail("Ungültiger Titel.");
  if (typeof text !== "string" || text.length > MAX_TEXT) fail("Text ist zu lang.");
  return { title, text, pages: parsePages(pages) };
}

export function parseNote(value: unknown): Note {
  if (!isRecord(value)) fail("Ungültige Notizdatei.");
  if (value.format !== FORMAT) fail(`Unbekanntes Notizformat ${String(value.format)}.`);
  const content = parseContent(value);
  const { created, updated, revision } = value;
  for (const n of [created, updated, revision]) if (typeof n !== "number" || !Number.isSafeInteger(n) || n < 0) fail("Ungültige Notizdatei.");
  return { format: FORMAT, id: parseId(value.id), ...content, created: created as number, updated: updated as number, revision: revision as number };
}

export function emptyNote(id: string, now: number): Note {
  return { format: FORMAT, id, title: "", text: "", pages: [{ strokes: [] }], created: now, updated: now, revision: 0 };
}

export function summarize(note: Note): NoteSummary {
  const preview = note.text.replace(/\s+/g, " ").trim().slice(0, 140);
  return { id: note.id, title: note.title, preview, pages: note.pages.length,
    inked: note.pages.some(page => page.strokes.length > 0), updated: note.updated };
}

/** Title shown in lists: the title, else the first text line, else a fallback. */
export function displayTitle(note: { title: string; preview?: string; text?: string }): string {
  const title = note.title.trim();
  if (title) return title;
  const first = (note.text ?? note.preview ?? "").trim().split("\n")[0]?.trim();
  return first ? first.slice(0, 80) : "Unbenannte Notiz";
}

export function matches(summary: NoteSummary, query: string): boolean {
  const q = query.trim().toLocaleLowerCase("de");
  if (!q) return true;
  return `${summary.title}\n${summary.preview}`.toLocaleLowerCase("de").includes(q);
}
