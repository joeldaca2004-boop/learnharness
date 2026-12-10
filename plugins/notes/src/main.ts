import type { PluginFrontendContext } from "learnharness-plugin-api";
import { mountEditor, type MountedEditor } from "./editor.ts";
import { BACK, NOTES, PLUS } from "./icons.ts";
import { displayTitle, matches, summarize, type Note, type NoteSummary } from "./model.ts";

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};
const message = (error: unknown) => error instanceof Error ? error.message : String(error);
const LAST_KEY = "lh-notes:last";
const dateFormat = new Intl.DateTimeFormat("de-DE", { day: "2-digit", month: "2-digit", year: "2-digit", hour: "2-digit", minute: "2-digit" });

export function activate(ctx: PluginFrontendContext): () => void {
  const cleanups: (() => void)[] = [];
  let current: MountedEditor | undefined;

  cleanups.push(ctx.registerView({ id: "notes", name: "Notizen", mount: (container, signal) => mountNotes(container, signal) }));
  cleanups.push(ctx.registerAction({ id: "open", name: "Notizen", icon: NOTES, run: () => ctx.app.openView("notes") }));
  cleanups.push(ctx.placeAction({ id: "open-sidebar", actionId: "open", location: "sidebar" }));
  cleanups.push(ctx.registerAction({
    id: "undo", name: "Notizen: Rückgängig (Handschrift)",
    shortcut: { scope: { views: ["notes"] }, defaultBinding: "mod+z" },
    disabled: () => !current?.canUndo(),
    run: () => current?.undo(),
  }));
  cleanups.push(ctx.registerAction({
    id: "redo", name: "Notizen: Wiederholen (Handschrift)",
    shortcut: { scope: { views: ["notes"] }, defaultBinding: "mod+shift+z" },
    run: () => current?.redo(),
  }));

  function mountNotes(container: HTMLElement, signal: AbortSignal): () => void {
    const root = el("div", "notes-root");
    const side = el("aside", "notes-side");
    const sideHead = el("div", "notes-side-head");
    const newSlot = el("span");
    const search = el("input", "notes-search");
    search.type = "search"; search.placeholder = "Notizen durchsuchen"; search.setAttribute("aria-label", "Notizen durchsuchen");
    sideHead.append(newSlot, search);
    const list = el("ul", "notes-list"); list.setAttribute("aria-label", "Notizen");
    const error = el("p", "notes-error"); error.setAttribute("role", "alert");
    side.append(sideHead, error, list);
    const main = el("section", "notes-main");
    const back = el("button", "notes-back"); back.type = "button"; back.innerHTML = BACK; back.append(" Alle Notizen");
    const editorSlot = el("div", "notes-editor-slot");
    const empty = el("div", "notes-empty");
    empty.append(el("p", undefined, "Noch keine Notiz geöffnet."), el("p", "notes-muted",
      "Auf dem iPad schreibst du mit dem Apple Pencil, am Laptop tippst du oben in das Textfeld oder zeichnest mit Maus/Trackpad."));
    main.append(back, empty, editorSlot);
    root.append(side, main);
    const shell = el("div", "notes-shell");
    shell.append(root);
    container.append(shell);

    let summaries: NoteSummary[] = [], openId: string | undefined, editorScope: AbortController | undefined;
    const showError = (text: string) => { if (!signal.aborted) error.textContent = text; };
    const guarded = <T extends unknown[]>(action: (...args: T) => Promise<void>) => async (...args: T) => {
      try { await action(...args); } catch (cause) { showError(message(cause)); }
    };

    ctx.ui.mountButton(newSlot, { label: "Neue Notiz", icon: PLUS, size: "sm", onClick: guarded(async () => {
      const note = await ctx.call<Note>("create", {});
      upsert(summarize(note));
      await open(note);
      (root.querySelector(".notes-title") as HTMLInputElement | null)?.focus();
    }) }, { signal });

    function renderList() {
      const query = search.value;
      list.replaceChildren(...summaries.filter(summary => matches(summary, query)).map(summary => {
        const item = el("li");
        const button = el("button", "notes-item"); button.type = "button";
        if (summary.id === openId) button.setAttribute("aria-current", "true");
        const meta = [dateFormat.format(summary.updated), summary.inked ? "✎ Handschrift" : ""].filter(Boolean).join(" · ");
        button.append(el("span", "notes-item-title", displayTitle(summary)), el("span", "notes-item-preview", summary.preview || " "),
          el("span", "notes-item-meta", meta));
        button.addEventListener("click", guarded(async () => { if (summary.id !== openId) await open(await ctx.call<Note>("get", { id: summary.id })); }));
        item.append(button);
        return item;
      }));
      if (!list.children.length) list.append(el("li", "notes-muted notes-list-empty", summaries.length ? "Keine Treffer." : "Noch keine Notizen."));
      root.classList.toggle("notes-has-open", !!openId);
    }
    function upsert(summary: NoteSummary) {
      summaries = [summary, ...summaries.filter(other => other.id !== summary.id)].sort((a, b) => b.updated - a.updated);
      renderList();
    }
    async function refresh() {
      summaries = await ctx.call<NoteSummary[]>("list");
      if (signal.aborted) return;
      error.textContent = "";
      renderList();
    }
    async function close() {
      const editor = current;
      if (editor) await editor.flush();
      editor?.dispose(); editorScope?.abort();
      if (current === editor) { current = undefined; editorScope = undefined; openId = undefined; }
    }
    async function open(note: Note) {
      await close();
      if (signal.aborted) return;
      openId = note.id;
      try { localStorage.setItem(LAST_KEY, note.id); } catch { /* ignore */ }
      editorScope = new AbortController();
      const scope = editorScope;
      signal.addEventListener("abort", () => scope.abort(), { once: true });
      empty.hidden = true;
      current = mountEditor(editorSlot, ctx, note, {
        saved: saved => upsert(summarize({ ...note, ...saved })),
        conflict: (server, copy) => {
          showError("Diese Notiz wurde auf einem anderen Gerät geändert. Deine Version liegt als „Konflikt-Kopie“ in der Liste.");
          upsert(summarize(copy));
          void open(server).catch(cause => showError(message(cause)));
        },
        deleted: id => {
          summaries = summaries.filter(summary => summary.id !== id);
          current?.dispose(); scope.abort(); current = undefined; openId = undefined;
          empty.hidden = false; renderList();
        },
      }, scope.signal);
      renderList();
    }

    search.addEventListener("input", renderList, { signal });
    back.addEventListener("click", guarded(async () => { await close(); empty.hidden = false; renderList(); }), { signal });

    // Live updates from the other device (desktop app and iPad share one server).
    const offNotification = ctx.onNotification(event => {
      if (event.topic !== "note-changed") return;
      const data = event.data as { id?: string; revision?: number | null } | undefined;
      void refresh().catch(cause => showError(message(cause)));
      if (data?.id && data.id === openId && current && !current.dirty() && typeof data.revision === "number" && data.revision > current.revision())
        void ctx.call<Note>("get", { id: data.id }).then(note => open(note)).catch(cause => showError(message(cause)));
    });
    const offResync = ctx.onResync(() => { void refresh().catch(cause => showError(message(cause))); });

    void (async () => {
      await refresh();
      let last: string | null = null;
      try { last = localStorage.getItem(LAST_KEY); } catch { /* ignore */ }
      const wide = window.matchMedia("(min-width: 820px)").matches;
      if (wide && last && summaries.some(summary => summary.id === last)) await open(await ctx.call<Note>("get", { id: last }));
    })().catch(cause => showError(message(cause)));

    return () => {
      offNotification(); offResync();
      const editor = current;
      current = undefined;
      editor?.dispose(); editorScope?.abort();
      shell.remove();
    };
  }

  return () => { for (const cleanup of cleanups.splice(0).reverse()) cleanup(); };
}
