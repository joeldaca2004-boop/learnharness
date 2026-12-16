import type { PluginFrontendContext } from "learnharness-plugin-api";
import { eraseAlong, paintSegment, paintStroke, round, shouldAppend, strokeColor, MARKER_COLORS, PEN_COLORS } from "./ink.ts";
import { INK_COLORS, PAGE_HEIGHT, PAGE_WIDTH, MAX_PAGES, type InkColor, type InkStroke, type Note, type NoteContent, type NotePage } from "./model.ts";
import type { SaveResult } from "./backend.ts";
import { ERASER, MARKER, PEN, PLUS, REDO, TRASH, UNDO, FINGER, PAPER, EXPAND, SHRINK } from "./icons.ts";

export type Tool = "pen" | "marker" | "eraser";
export type Paper = "lined" | "grid" | "blank";
export interface Tools { tool: Tool; color: InkColor; size: 0 | 1 | 2; fingerDraws: boolean; paper: Paper }
const PEN_SIZES = [1.6, 2.6, 4.4] as const;
const MARKER_SIZES = [12, 18, 28] as const;
const LINE_SPACING = 36; // page units
const TOOLS_KEY = "lh-notes:tools";

export function loadTools(): Tools {
  const fallback: Tools = { tool: "pen", color: "ink", size: 1, fingerDraws: false, paper: "lined" };
  try {
    const saved = JSON.parse(localStorage.getItem(TOOLS_KEY) ?? "{}") as Partial<Tools>;
    return {
      tool: saved.tool === "marker" || saved.tool === "eraser" ? saved.tool : "pen",
      color: INK_COLORS.includes(saved.color as InkColor) ? saved.color as InkColor : "ink",
      size: saved.size === 0 || saved.size === 2 ? saved.size : 1,
      fingerDraws: saved.fingerDraws === true,
      paper: saved.paper === "grid" || saved.paper === "blank" ? saved.paper : fallback.paper,
    };
  } catch { return fallback; }
}
function storeTools(tools: Tools): void { try { localStorage.setItem(TOOLS_KEY, JSON.stringify(tools)); } catch { /* private mode */ } }

type Change =
  | { kind: "strokes"; page: number; before: InkStroke[]; after: InkStroke[] }
  | { kind: "add-page"; index: number }
  | { kind: "remove-page"; index: number; page: NotePage };

export interface EditorEvents {
  /** The server accepted a save. */
  saved(note: Pick<Note, "id" | "revision" | "updated"> & NoteContent): void;
  /** Another device saved first: the local edits were kept as a copy. */
  conflict(server: Note, copy: Note): void;
  deleted(id: string): void;
}
export interface MountedEditor {
  readonly id: string;
  revision(): number;
  dirty(): boolean;
  flush(): Promise<void>;
  undo(): void;
  redo(): void;
  canUndo(): boolean;
  dispose(): void;
}

const SAVE_DELAY = 900;
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};
const message = (error: unknown) => error instanceof Error ? error.message : String(error);

export function mountEditor(container: HTMLElement, ctx: PluginFrontendContext, initial: Note, events: EditorEvents,
  signal: AbortSignal): MountedEditor {
  const id = initial.id;
  let title = initial.title, text = initial.text, pages: NotePage[] = initial.pages.map(page => ({ strokes: page.strokes }));
  let revision = initial.revision, dirty = false, disposed = false, saving: Promise<void> | undefined, saveTimer: number | undefined;
  let failure: string | undefined;
  const undoStack: Change[] = [], redoStack: Change[] = [];
  const tools = loadTools();

  const root = el("div", "notes-editor");
  const head = el("div", "notes-editor-head");
  const titleInput = el("input", "notes-title");
  titleInput.type = "text"; titleInput.placeholder = "Titel"; titleInput.value = title; titleInput.maxLength = 300;
  titleInput.setAttribute("aria-label", "Titel der Notiz");
  const status = el("span", "notes-status"); status.setAttribute("role", "status");
  const deleteSlot = el("span");
  head.append(titleInput, status, deleteSlot);

  const textArea = el("textarea", "notes-text");
  textArea.placeholder = "Tippen … (die Handschrift-Seiten sind unten)";
  textArea.value = text; textArea.rows = 3; textArea.setAttribute("aria-label", "Text der Notiz");

  const toolbar = el("div", "notes-toolbar"); toolbar.setAttribute("role", "toolbar"); toolbar.setAttribute("aria-label", "Stift-Werkzeuge");
  const pageList = el("div", "notes-pages");
  const addPage = el("button", "notes-add-page"); addPage.type = "button";
  addPage.innerHTML = PLUS; addPage.append(" Seite hinzufügen");
  root.append(head, textArea, toolbar, pageList, addPage);
  container.append(root);

  ctx.ui.mountButton(deleteSlot, { label: "Notiz löschen", icon: TRASH, iconOnly: true, variant: "ghost", size: "icon-sm", title: "Notiz löschen",
    onClick: () => confirmDelete() }, { signal });
  function confirmDelete() {
    const body = el("div", "notes-dialog");
    body.append(el("h2", "notes-dialog-title", `„${title.trim() || "Unbenannte Notiz"}“ löschen?`),
      el("p", "notes-muted", "Die Notiz wird in den Papierkorb-Ordner des Plugins verschoben und lässt sich von dort zurückholen."));
    const actions = el("div", "notes-dialog-actions"), cancelSlot = el("span"), confirmSlot = el("span");
    actions.append(cancelSlot, confirmSlot); body.append(actions);
    const scope = new AbortController(), stop = () => scope.abort();
    signal.addEventListener("abort", stop, { once: true });
    const close = () => { dialog.dispose(); stop(); signal.removeEventListener("abort", stop); };
    ctx.ui.mountButton(cancelSlot, { label: "Abbrechen", variant: "outline", onClick: close }, { signal: scope.signal });
    ctx.ui.mountButton(confirmSlot, { label: "Löschen", variant: "destructive", onClick: async () => {
      cancelSave(); dirty = false;
      await ctx.call("delete", { id });
      close();
      events.deleted(id);
    } }, { signal: scope.signal });
    const dialog = ctx.ui.openDialog({ title: "Notiz löschen", content: body, onClose: stop }, { signal: scope.signal });
  }

  // ---------- toolbar ----------
  const toolButton = (label: string, icon: string, onClick: () => void) => {
    const button = el("button", "notes-tool"); button.type = "button"; button.title = label;
    button.setAttribute("aria-label", label); button.innerHTML = icon; button.addEventListener("click", onClick);
    toolbar.append(button); return button;
  };
  const separator = () => toolbar.append(el("span", "notes-sep"));
  const penButton = toolButton("Stift", PEN, () => setTool("pen"));
  const markerButton = toolButton("Textmarker", MARKER, () => setTool("marker"));
  const eraserButton = toolButton("Radierer (ganze Striche)", ERASER, () => setTool("eraser"));
  separator();
  const colorButtons = INK_COLORS.map(color => {
    const button = el("button", "notes-swatch"); button.type = "button";
    const label = { ink: "Schwarz", blue: "Blau", red: "Rot", green: "Grün" }[color];
    button.title = label; button.setAttribute("aria-label", label); button.dataset.color = color;
    button.addEventListener("click", () => { tools.color = color; if (tools.tool === "eraser") tools.tool = "pen"; toolsChanged(); });
    toolbar.append(button); return button;
  });
  separator();
  const sizeButtons = ([0, 1, 2] as const).map(size => {
    const button = el("button", "notes-size"); button.type = "button";
    const label = ["Dünn", "Mittel", "Dick"][size]!;
    button.title = label; button.setAttribute("aria-label", label);
    const dot = el("span"); dot.style.width = dot.style.height = `${4 + size * 4}px`; button.append(dot);
    button.addEventListener("click", () => { tools.size = size; toolsChanged(); });
    toolbar.append(button); return button;
  });
  separator();
  const undoButton = toolButton("Rückgängig", UNDO, () => undo());
  const redoButton = toolButton("Wiederholen", REDO, () => redo());
  separator();
  const fingerButton = toolButton("Mit dem Finger zeichnen", FINGER, () => { tools.fingerDraws = !tools.fingerDraws; toolsChanged(); });
  const paperButton = toolButton("Papier: liniert / kariert / blanko", PAPER, () => {
    tools.paper = tools.paper === "lined" ? "grid" : tools.paper === "grid" ? "blank" : "lined"; toolsChanged();
  });
  separator();
  // Focus mode: list and text field hide, pages use the whole width (and the
  // whole screen where the browser allows it). The view shell owns the layout.
  const focusButton = toolButton("Große Schreibfläche", EXPAND, () => {
    root.dispatchEvent(new CustomEvent("notes-toggle-focus", { bubbles: true }));
  });
  const syncFocus = () => {
    const on = !!root.closest(".notes-focus");
    focusButton.setAttribute("aria-pressed", String(on));
    focusButton.title = on ? "Große Schreibfläche beenden" : "Große Schreibfläche";
    focusButton.setAttribute("aria-label", focusButton.title);
    focusButton.innerHTML = on ? SHRINK : EXPAND;
  };
  document.addEventListener("notes-focus-changed", syncFocus, { signal });
  function setTool(tool: Tool) { tools.tool = tool; toolsChanged(); }
  function toolsChanged() { storeTools(tools); renderToolbar(); for (const view of views) applyPaper(view); }
  function renderToolbar() {
    for (const [button, tool] of [[penButton, "pen"], [markerButton, "marker"], [eraserButton, "eraser"]] as const)
      button.setAttribute("aria-pressed", String(tools.tool === tool));
    colorButtons.forEach(button => {
      const color = button.dataset.color as InkColor;
      button.style.setProperty("--swatch", tools.tool === "marker" ? MARKER_COLORS[color].replace(/0\.38\)/, "0.9)")
        : color === "ink" ? "var(--foreground, #111)" : PEN_COLORS[color]);
      button.setAttribute("aria-pressed", String(tools.tool !== "eraser" && tools.color === color));
    });
    sizeButtons.forEach((button, size) => button.setAttribute("aria-pressed", String(tools.size === size)));
    fingerButton.setAttribute("aria-pressed", String(tools.fingerDraws));
    paperButton.title = `Papier: ${{ lined: "liniert", grid: "kariert", blank: "blanko" }[tools.paper]} (tippen zum Wechseln)`;
    undoButton.disabled = !undoStack.length; redoButton.disabled = !redoStack.length;
    root.classList.toggle("notes-finger-draws", tools.fingerDraws);
  }

  // ---------- pages ----------
  interface PageView { box: HTMLDivElement; canvas: HTMLCanvasElement; context: CanvasRenderingContext2D; scale: number; remove: HTMLButtonElement }
  let views: PageView[] = [];
  const foreground = () => getComputedStyle(root).color || "#111";
  const pixelRatio = () => Math.min(window.devicePixelRatio || 1, 2);
  function applyPaper(view: PageView) {
    view.box.dataset.paper = tools.paper;
    view.box.style.setProperty("--notes-line", `${LINE_SPACING * view.scale}px`);
  }
  function buildPages() {
    pageList.replaceChildren();
    views = pages.map((_, index) => {
      const box = el("div", "notes-page");
      const canvas = el("canvas", "notes-canvas");
      canvas.setAttribute("aria-label", `Seite ${index + 1}: mit Stift oder Maus schreiben`);
      const number = el("span", "notes-page-number", `${index + 1}`);
      const remove = el("button", "notes-page-remove"); remove.type = "button"; remove.innerHTML = TRASH;
      remove.title = remove.ariaLabel = `Seite ${index + 1} entfernen`;
      remove.addEventListener("click", () => removePage(index));
      box.append(canvas, number, remove);
      pageList.append(box);
      const context = canvas.getContext("2d");
      if (!context) throw new Error("Zeichenfläche konnte nicht erstellt werden.");
      const view: PageView = { box, canvas, context, scale: 1, remove };
      wirePointer(view, index);
      return view;
    });
    layout();
  }
  function layout() {
    for (const view of views) {
      const width = view.box.clientWidth || PAGE_WIDTH;
      view.scale = width / PAGE_WIDTH;
      const ratio = pixelRatio();
      const pixelsWide = Math.round(width * ratio), pixelsHigh = Math.round(width * PAGE_HEIGHT / PAGE_WIDTH * ratio);
      if (view.canvas.width !== pixelsWide || view.canvas.height !== pixelsHigh) { view.canvas.width = pixelsWide; view.canvas.height = pixelsHigh; }
      applyPaper(view);
    }
    paintAll();
  }
  function paintPage(index: number, live?: InkStroke) {
    const view = views[index], page = pages[index];
    if (!view || !page) return;
    const { context, canvas } = view, color = foreground();
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.clearRect(0, 0, canvas.width, canvas.height);
    const factor = canvas.width / PAGE_WIDTH;
    context.setTransform(factor, 0, 0, factor, 0, 0);
    // Markers first, so they sit under the writing like on paper.
    for (const stroke of page.strokes) if (stroke.kind === "marker") paintStroke(context, stroke, color);
    if (live?.kind === "marker") paintStroke(context, live, color);
    for (const stroke of page.strokes) if (stroke.kind === "pen") paintStroke(context, stroke, color);
    if (live?.kind === "pen") paintStroke(context, live, color);
    view.remove.hidden = pages.length <= 1;
  }
  function paintAll() { pages.forEach((_, index) => paintPage(index)); }

  // ---------- pointer input ----------
  let activePointer: number | undefined;
  function wirePointer(view: PageView, index: number) {
    const { canvas } = view;
    let stroke: InkStroke | undefined, eraseBefore: InkStroke[] | undefined, last: { x: number; y: number } | undefined;
    let liveFrame: number | undefined, rect: DOMRect | undefined;
    const position = (event: PointerEvent) => {
      rect ??= canvas.getBoundingClientRect();
      return { x: round((event.clientX - rect.left) / rect.width * PAGE_WIDTH, 1), y: round((event.clientY - rect.top) / rect.height * PAGE_HEIGHT, 1),
        pressure: round(event.pointerType === "pen" && event.pressure > 0 ? event.pressure : 0.5, 2) };
    };
    const accepts = (event: PointerEvent) =>
      event.pointerType === "pen" || (event.pointerType === "mouse" && event.button === 0) || (event.pointerType === "touch" && tools.fingerDraws);
    // Safari: a stylus touch must not start scrolling or the text magnifier.
    // Finger touches scroll the page unless finger drawing is on.
    canvas.addEventListener("touchstart", event => {
      if (tools.fingerDraws || [...event.touches].some(touch => (touch as Touch & { touchType?: string }).touchType === "stylus")) event.preventDefault();
    }, { passive: false, signal });
    canvas.addEventListener("pointerdown", event => {
      if (activePointer !== undefined || !accepts(event)) return;
      event.preventDefault();
      activePointer = event.pointerId; rect = undefined;
      try { canvas.setPointerCapture(event.pointerId); } catch { /* synthetic events */ }
      const at = position(event);
      if (tools.tool === "eraser") {
        eraseBefore = pages[index]!.strokes; last = at;
        erase(at.x, at.y, at.x, at.y);
      } else {
        stroke = { kind: tools.tool, color: tools.color, width: (tools.tool === "marker" ? MARKER_SIZES : PEN_SIZES)[tools.size], points: [at.x, at.y, at.pressure] };
        paintPage(index, stroke);
      }
    }, { signal });
    const erase = (ax: number, ay: number, bx: number, by: number) => {
      const page = pages[index]!, kept = eraseAlong(page.strokes, ax, ay, bx, by);
      if (kept !== page.strokes) { pages[index] = { strokes: kept }; paintPage(index); }
    };
    canvas.addEventListener("pointermove", event => {
      if (event.pointerId !== activePointer) return;
      event.preventDefault();
      const samples = typeof event.getCoalescedEvents === "function" ? event.getCoalescedEvents() : [];
      for (const sample of samples.length ? samples : [event]) {
        const at = position(sample);
        if (eraseBefore && last) { erase(last.x, last.y, at.x, at.y); last = at; continue; }
        if (!stroke || !shouldAppend(stroke.points, at.x, at.y)) continue;
        stroke.points.push(at.x, at.y, at.pressure);
        if (stroke.kind === "pen") {
          const n = stroke.points.length;
          const factor = canvas.width / PAGE_WIDTH;
          view.context.setTransform(factor, 0, 0, factor, 0, 0);
          paintSegment(view.context, stroke, n - 6, n - 3, strokeColor(stroke, foreground()));
        }
      }
      if (stroke?.kind === "marker" && liveFrame === undefined)
        liveFrame = requestAnimationFrame(() => { liveFrame = undefined; paintPage(index, stroke); });
    }, { signal });
    const finish = (event: PointerEvent) => {
      if (event.pointerId !== activePointer) return;
      activePointer = undefined;
      if (liveFrame !== undefined) { cancelAnimationFrame(liveFrame); liveFrame = undefined; }
      if (stroke) {
        const before = pages[index]!.strokes, after = [...before, stroke];
        stroke = undefined;
        record({ kind: "strokes", page: index, before, after });
      } else if (eraseBefore) {
        const before = eraseBefore, after = pages[index]!.strokes;
        eraseBefore = undefined; last = undefined;
        if (after !== before) record({ kind: "strokes", page: index, before, after }, false);
      }
    };
    canvas.addEventListener("pointerup", finish, { signal });
    canvas.addEventListener("pointercancel", finish, { signal });
    canvas.addEventListener("contextmenu", event => event.preventDefault(), { signal });
  }

  // ---------- history ----------
  function apply(change: Change, forward: boolean) {
    if (change.kind === "strokes") {
      pages[change.page] = { strokes: forward ? change.after : change.before };
      paintPage(change.page);
    } else if ((change.kind === "add-page") === forward) {
      pages.splice(change.index, 0, change.kind === "remove-page" ? change.page : { strokes: [] });
      buildPages();
    } else {
      pages.splice(change.index, 1);
      buildPages();
    }
  }
  function record(change: Change, applyNow = true) {
    if (applyNow) apply(change, true);
    undoStack.push(change); if (undoStack.length > 300) undoStack.shift();
    redoStack.length = 0;
    changed();
  }
  function undo() { const change = undoStack.pop(); if (!change || activePointer !== undefined) { if (change) undoStack.push(change); return; } apply(change, false); redoStack.push(change); changed(); }
  function redo() { const change = redoStack.pop(); if (!change || activePointer !== undefined) { if (change) redoStack.push(change); return; } apply(change, true); undoStack.push(change); changed(); }
  function removePage(index: number) {
    if (pages.length <= 1) return;
    record({ kind: "remove-page", index, page: pages[index]! });
  }
  addPage.addEventListener("click", () => {
    if (pages.length >= MAX_PAGES) return;
    record({ kind: "add-page", index: pages.length });
    views.at(-1)?.box.scrollIntoView({ behavior: "smooth", block: "start" });
  }, { signal });

  // ---------- text ----------
  const grow = () => { textArea.style.height = "auto"; textArea.style.height = `${Math.max(textArea.scrollHeight, 80)}px`; };
  textArea.addEventListener("input", () => { text = textArea.value; grow(); changed(); }, { signal });
  titleInput.addEventListener("input", () => { title = titleInput.value; changed(); }, { signal });

  // ---------- saving ----------
  function renderStatus() {
    status.textContent = failure ? `Nicht gespeichert: ${failure}` : saving ? "Speichert …" : dirty ? "Ungespeichert" : "Gespeichert";
    status.classList.toggle("notes-status-error", !!failure);
    addPage.disabled = pages.length >= MAX_PAGES;
  }
  function changed() {
    dirty = true; renderToolbar(); renderStatus();
    cancelSave();
    saveTimer = window.setTimeout(() => { saveTimer = undefined; void save(); }, SAVE_DELAY);
  }
  function cancelSave() { if (saveTimer !== undefined) { clearTimeout(saveTimer); saveTimer = undefined; } }
  async function save(): Promise<void> {
    if (saving) { await saving; if (dirty) return save(); return; }
    if (!dirty) return;
    const content: NoteContent = { title, text, pages: pages.map(page => ({ strokes: page.strokes })) };
    dirty = false; failure = undefined;
    saving = (async () => {
      try {
        const result = await ctx.call<SaveResult>("save", { id, baseRevision: revision, content });
        if (result.ok) {
          revision = result.revision;
          events.saved({ id, revision, updated: result.updated, ...content });
        } else {
          // Never lose work: keep this version as its own note, then show the server's.
          const copy = await ctx.call<Note>("create", { content: { ...content, title: `${content.title.trim() || "Unbenannte Notiz"} (Konflikt-Kopie)` } });
          events.conflict(result.conflict, copy);
        }
      } catch (error) {
        failure = message(error); dirty = true;
      }
    })();
    renderStatus();
    try { await saving; } finally { saving = undefined; if (!disposed) renderStatus(); }
    if (dirty && !failure && !disposed) return save();
  }
  async function flush() { cancelSave(); await save(); }

  const resize = new ResizeObserver(() => layout());
  resize.observe(pageList);
  // Repaint black ink when the app switches between light and dark theme.
  const theme = new MutationObserver(() => paintAll());
  theme.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "style", "data-theme"] });
  const onHide = () => { if (document.visibilityState === "hidden") void flush(); };
  document.addEventListener("visibilitychange", onHide, { signal });

  buildPages(); renderToolbar(); renderStatus(); syncFocus();
  requestAnimationFrame(grow);

  return {
    id,
    revision: () => revision,
    dirty: () => dirty || !!saving || saveTimer !== undefined,
    flush,
    undo, redo,
    canUndo: () => undoStack.length > 0,
    dispose() {
      if (disposed) return;
      void flush().finally(() => { disposed = true; });
      resize.disconnect(); theme.disconnect();
      root.remove();
    },
  };
}
