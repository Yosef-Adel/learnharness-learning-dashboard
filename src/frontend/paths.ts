/** Learning paths UI: the list on the home page, the new-path form and the path page with its node inspector. */
import type { PluginFrontendContext } from "learnharness-plugin-api";
import type { ModelChoice } from "../shared/types.ts";
import {
  ARTIFACT_INFO, ERROR_INFO, NODE_TYPE_INFO, STATUS_LABEL, allNodes, findNode, moduleProgress, pathProgress,
  type ChatKind, type ChatRef, type LearningPath, type NodeStatus, type PathNode, type PathPage, type PathSummary,
} from "../shared/paths.ts";
import { button, errorBox, h, lazyDetails, percent, progressBar, relative } from "./dom.ts";

export interface PathHandlers {
  openPath(id: string): void;
  newPath(): void;
  back(): void;
  /** Re-fetch the current page. */
  reload(): void;
}

export interface NewPathDraft {
  title: string;
  goal: string;
  background: string;
  sourceTitle: string;
  sourceText: string;
}

export interface PathViewState {
  selected: string | null;
  noteTitle: string;
  noteBody: string;
  feedback: string;
}

const OPENING_PROMPT_PREFIX = "lh.openingPrompt.";
const CHAT_ID = /^[A-Za-z0-9_-]+$/;

/** Create a native chat the same way LearnHarness does, and stage its first message. */
async function createNativeChat(title: string, kind: ChatKind, prompt: string): Promise<string> {
  const response = await fetch("/api/chats", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(kind === "practice" ? { title, kind: "practice" } : { title }),
  });
  if (!response.ok) throw new Error(`Could not create the chat (HTTP ${response.status}).`);
  const payload = await response.json() as { id?: unknown };
  if (typeof payload.id !== "string" || !CHAT_ID.test(payload.id)) throw new Error("LearnHarness returned no chat id.");
  try {
    sessionStorage.setItem(`${OPENING_PROMPT_PREFIX}${payload.id}`, JSON.stringify({ text: prompt, attempted: false }));
  } catch {
    // The chat still opens; the learner can paste the brief request themselves.
  }
  return payload.id;
}

function report(slot: HTMLElement, error: unknown) {
  slot.replaceChildren(errorBox((error as Error).message || String(error)));
}

/* ---------- Home: list of paths ---------- */

export function pathsList(ctx: PluginFrontendContext, paths: readonly PathSummary[], handlers: PathHandlers, signal: AbortSignal): HTMLElement {
  const section = h("div", { class: "lhd-stack" });
  const head = h("div", { class: "lhd-row" },
    h("p", { class: "lhd-muted lhd-small lhd-grow", text: "Structured curricula grounded in a real source. Each node opens its own teaching and practice chats." }),
    button(ctx, "New path", handlers.newPath, signal, { size: "sm" }).element);
  section.append(head);
  if (!paths.length) {
    section.append(h("div", { class: "lhd-empty-card" },
      h("h3", { text: "No learning paths yet" }),
      h("p", { class: "lhd-muted", text: "Tell the Path Architect what you want to learn and, optionally, which book or course to follow. It designs modules and nodes; you study each node in its own chat, and progress, mistakes and suggestions flow back here." })));
    return section;
  }
  section.append(h("ul", { class: "lhd-topics" }, ...paths.map(path => {
    const pct = path.nodes ? percent(path.consolidated * 2 + path.inProgress, path.nodes * 2) : 0;
    const meta = path.job.state === "designing" ? "Architect is designing…"
      : path.job.state === "failed" && !path.nodes ? "Design failed — open to retry"
        : [path.completedAt ? "Marked done" : null, `${path.consolidated}/${path.nodes} consolidated`, `${path.modules} modules`, path.source || null, relative(path.updatedAt)].filter(Boolean).join(" · ");
    const flags = [path.pendingPivots ? `${path.pendingPivots} suggestion${path.pendingPivots === 1 ? "" : "s"}` : null, path.openErrors ? `${path.openErrors} watchpoint${path.openErrors === 1 ? "" : "s"}` : null].filter(Boolean);
    return h("li", { class: "lhd-topic" },
      h("button", { type: "button", class: "lhd-topic-main", onclick: () => handlers.openPath(path.id), "aria-label": `${path.title}, ${pct}% complete` },
        h("div", { class: "lhd-topic-line" },
          h("span", { class: "lhd-topic-title", dir: "auto", text: path.title }),
          h("span", { class: `lhd-topic-pct${path.nodes ? "" : " lhd-muted"}`, text: path.completedAt ? "Done" : path.nodes ? `${pct}%` : "—" })),
        progressBar(pct, "Path progress"),
        h("div", { class: "lhd-topic-meta lhd-muted lhd-small" },
          h("span", { dir: "auto", text: meta }),
          flags.length ? h("span", { class: "lhd-flag", text: flags.join(" · ") }) : null)));
  })));
  return section;
}

/* ---------- New path form ---------- */

export function renderNewPath(ctx: PluginFrontendContext, root: HTMLElement, draft: NewPathDraft, model: ModelChoice | null, handlers: PathHandlers, signal: AbortSignal): void {
  const status = h("div");
  const field = (label: string, hint: string, mount: (slot: HTMLElement) => void) => {
    const slot = h("div");
    mount(slot);
    return h("div", { class: "lhd-field" }, h("label", { class: "lhd-field-label", text: label }), hint ? h("p", { class: "lhd-muted lhd-small", text: hint }) : null, slot);
  };
  const textArea = (key: keyof NewPathDraft, label: string, rows: number, placeholder: string) => (slot: HTMLElement) =>
    ctx.ui.mountTextarea(slot, { label, rows, placeholder, value: draft[key], onChange: value => { draft[key] = value; } }, { signal });
  const input = (key: keyof NewPathDraft, label: string, placeholder: string) => (slot: HTMLElement) =>
    ctx.ui.mountInput(slot, { label, placeholder, value: draft[key], onChange: value => { draft[key] = value; } }, { signal });

  let chosen = model;
  const modelSlot = h("div");
  const picker = ctx.ui.mountModelPicker(modelSlot, {
    value: chosen ?? undefined,
    onChange: async value => {
      chosen = await ctx.call<ModelChoice | null>("cheatsheet.setModel", { model: value });
      picker.update({ value: chosen ?? undefined });
    },
  }, { signal });

  const create = button(ctx, "Design my path", async () => {
    if (!draft.goal.trim()) { status.replaceChildren(errorBox("Tell the Architect what you want to learn.")); return; }
    if (!chosen) { status.replaceChildren(errorBox("Choose a model for the Architect.")); return; }
    status.replaceChildren();
    create.handle.update({ disabled: true, label: "Starting…" });
    try {
      const { id } = await ctx.call<{ id: string }>("paths.create", { ...draft });
      Object.assign(draft, { title: "", goal: "", background: "", sourceTitle: "", sourceText: "" });
      handlers.openPath(id);
    } catch (error) {
      report(status, error);
      create.handle.update({ disabled: false, label: "Design my path" });
    }
  }, signal);

  root.replaceChildren(
    h("button", { type: "button", class: "lhd-text-button lhd-back", text: "← All paths", onclick: handlers.back }),
    h("header", { class: "lhd-hero" },
      h("h1", { text: "New learning path" }),
      h("p", { class: "lhd-muted", text: "The Path Architect turns your goal into modules and typed nodes, each anchored to a chapter of a real source. You can refine it afterwards." })),
    h("div", { class: "lhd-form" },
      field("What do you want to learn?", "Be specific about the goal and why — it shapes the whole path.", textArea("goal", "Goal", 3, "e.g. Understand Kubernetes well enough to run production workloads and pass the CKA")),
      field("Your background", "What you already know, and what feels shaky.", textArea("background", "Background", 3, "e.g. Comfortable with Docker and Linux; never used Kubernetes")),
      field("Source to follow (optional)", "A textbook, course or official docs. Leave empty and the Architect will choose reputable references.", input("sourceTitle", "Source", "e.g. Kubernetes Up & Running, 3rd ed.")),
      field("Table of contents or excerpt (optional)", "Paste the book's contents page so nodes line up with its chapters.", textArea("sourceText", "Source contents", 5, "Chapter 1 …")),
      field("Path title (optional)", "", input("title", "Title", "The Architect will name it if you leave this empty")),
      field("Architect model", "Shared with cheat-sheets. Designing a path makes one or two model calls.", slot => slot.append(modelSlot)),
      h("div", { class: "lhd-row" }, create.element),
      status));
}

/* ---------- Path page ---------- */

function marker(status: NodeStatus): HTMLElement {
  return h("span", { class: `lhd-node-marker lhd-node-${status}`, "aria-hidden": "true" });
}

function definition(label: string, value: Node | string | null): HTMLElement | null {
  if (!value) return null;
  return h("div", { class: "lhd-def" }, h("dt", { text: label }), h("dd", { dir: "auto" }, value));
}

function inspector(ctx: PluginFrontendContext, page: PathPage, node: PathNode, state: PathViewState, handlers: PathHandlers, signal: AbortSignal): HTMLElement {
  const { path } = page;
  const status = h("div");
  const call = async (op: string, input: Record<string, unknown>) => {
    try {
      await ctx.call(op, { pathId: path.id, nodeId: node.id, ...input });
      handlers.reload();
    } catch (error) {
      report(status, error);
    }
  };

  const statusSlot = h("div");
  const statusControl = ctx.ui.mountSegmentedControl(statusSlot, {
    label: "Node status",
    value: node.status,
    options: (["unstarted", "in_progress", "consolidated"] as const).map(value => ({ value, label: STATUS_LABEL[value] })),
    onChange: value => { statusControl.update({ value }); void call("paths.setStatus", { status: value }); },
  }, { signal });

  const start = (kind: ChatKind) => async () => {
    status.replaceChildren();
    try {
      const prepared = await ctx.call<{ title: string; prompt: string }>("paths.prepareChat", { pathId: path.id, nodeId: node.id, kind });
      const chatId = await createNativeChat(prepared.title, kind, prepared.prompt);
      await ctx.call("paths.linkChat", { pathId: path.id, nodeId: node.id, chatId });
      ctx.app.openSession(chatId);
    } catch (error) {
      report(status, error);
    }
  };

  const titles = new Map(page.sessions.map(session => [session.id, session]));
  const linkedElsewhere = new Set(allNodes(path).flatMap(item => item.chats.map(chat => chat.chatId)));
  const linkable = page.sessions.filter(session => !linkedElsewhere.has(session.id)).sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt)).slice(0, 50);
  const linkSlot = h("div", { class: "lhd-link-select" });
  if (linkable.length) {
    ctx.ui.mountSelect(linkSlot, {
      label: "Link an existing chat",
      value: "",
      options: [{ value: "", label: "Link an existing chat…" }, ...linkable.map(session => ({ value: session.id, label: `${session.kind === "practice" ? "Practice" : "Teaching"} · ${session.title}` }))],
      onChange: value => { if (value) void call("paths.linkChat", { chatId: value }); },
    }, { signal });
  }

  const chats = node.chats.map(chat => {
    const session: ChatRef | undefined = titles.get(chat.chatId);
    return h("li", { class: "lhd-chat-row" },
      h("button", { type: "button", class: "lhd-text-button lhd-grow lhd-left", dir: "auto", disabled: !session, onclick: () => ctx.app.openSession(chat.chatId),
        text: session ? session.title : "Deleted chat" }),
      h("span", { class: "lhd-muted lhd-small", text: chat.kind === "practice" ? "Practice" : "Teaching" }),
      h("button", { type: "button", class: "lhd-text-button lhd-muted", text: "Unlink", onclick: () => void call("paths.unlinkChat", { chatId: chat.chatId }) }));
  });

  const openErrors = node.errors.filter(error => !error.resolved);
  const watchpoints = node.errors.length ? h("ul", { class: "lhd-watch-list" }, ...[...openErrors, ...node.errors.filter(error => error.resolved)].map(error =>
    h("li", { class: error.resolved ? "lhd-resolved" : "" },
      h("div", { class: "lhd-grow" },
        h("div", { class: "lhd-small lhd-flag-label", text: ERROR_INFO[error.category] }),
        h("div", { dir: "auto", text: error.description })),
      h("button", { type: "button", class: "lhd-text-button", text: error.resolved ? "Reopen" : "Resolved", onclick: () => void call("paths.resolveError", { errorId: error.id, resolved: !error.resolved }) })))) : null;

  const notes = h("div", { class: "lhd-stack lhd-notes" },
    ...node.notes.map(note => {
      const details = lazyDetails(ctx, `${note.title}${note.by === "you" ? "" : " · saved by a session"}`, note.markdown, signal);
      details.append(h("button", { type: "button", class: "lhd-text-button lhd-muted", text: "Delete note", onclick: () => void call("paths.deleteNote", { noteId: note.id }) }));
      return details;
    }));
  const noteTitle = h("div");
  const noteBody = h("div");
  ctx.ui.mountInput(noteTitle, { label: "Note title", placeholder: "Note title", value: state.noteTitle, onChange: value => { state.noteTitle = value; } }, { signal });
  ctx.ui.mountTextarea(noteBody, { label: "Note", rows: 4, placeholder: "Paste or write Markdown — stored exactly as written", value: state.noteBody, onChange: value => { state.noteBody = value; } }, { signal });
  const saveNote = button(ctx, "Add note", async () => {
    if (!state.noteTitle.trim() || !state.noteBody.trim()) { status.replaceChildren(errorBox("A note needs a title and some text.")); return; }
    const title = state.noteTitle, markdown = state.noteBody;
    state.noteTitle = ""; state.noteBody = "";
    await call("paths.addNote", { title, markdown });
  }, signal, { size: "sm", variant: "outline" });

  const interleave = node.interleave.length ? h("span", {}, ...node.interleave.flatMap((id, index) => {
    const target = findNode(path, id);
    const link = h("button", { type: "button", class: "lhd-text-button lhd-inline", dir: "auto", text: target?.title ?? id, onclick: () => { state.selected = id; handlers.reload(); } });
    return index ? [", ", link] : [link];
  })) : null;

  return h("aside", { class: "lhd-inspector" },
    h("div", { class: "lhd-row lhd-wrap" }, h("span", { class: "lhd-type-tag", title: NODE_TYPE_INFO[node.type].hint, text: NODE_TYPE_INFO[node.type].label })),
    h("h2", { dir: "auto", text: node.title }),
    node.goal ? h("p", { dir: "auto", text: node.goal }) : null,
    statusSlot,
    node.statusNote ? h("p", { class: "lhd-muted lhd-small", dir: "auto", text: node.statusNote }) : null,
    h("div", { class: "lhd-row lhd-wrap" },
      button(ctx, "Start teaching chat", start("teach"), signal, { size: "sm" }).element,
      button(ctx, "Start practice chat", start("practice"), signal, { size: "sm", variant: "outline" }).element),
    status,
    h("dl", { class: "lhd-defs" },
      definition("Source", [path.source.title, node.anchor].filter(Boolean).join(" — ") || null),
      definition("Skim first", node.preReading || null),
      definition("Hook", node.priming || null),
      definition("Pulls back in", interleave),
      definition("Make", node.artifact.type === "none" ? null : `${ARTIFACT_INFO[node.artifact.type].label} — ${node.artifact.why}`)),
    h("section", { class: "lhd-insp-block" },
      h("h3", { text: `Chats${node.chats.length ? ` · ${node.chats.length}` : ""}` }),
      chats.length ? h("ul", { class: "lhd-chat-list" }, ...chats) : h("p", { class: "lhd-muted lhd-small", text: "No chats yet. Starting one sends the tutor this node's brief." }),
      linkable.length ? linkSlot : null),
    h("section", { class: "lhd-insp-block" },
      h("h3", { text: `Watchpoints${openErrors.length ? ` · ${openErrors.length} open` : ""}` }),
      watchpoints ?? h("p", { class: "lhd-muted lhd-small", text: "Mistakes your tutor diagnoses in this node's chats appear here and follow you into later nodes." })),
    h("section", { class: "lhd-insp-block" },
      h("h3", { text: `Notes${node.notes.length ? ` · ${node.notes.length}` : ""}` }),
      node.notes.length ? notes : null,
      h("details", { class: "lhd-details", open: !!(state.noteTitle || state.noteBody) || undefined },
        h("summary", { text: "Add a note" }),
        h("div", { class: "lhd-stack" }, noteTitle, noteBody, h("div", {}, saveNote.element)))));
}

export function renderPath(ctx: PluginFrontendContext, root: HTMLElement, page: PathPage, state: PathViewState, handlers: PathHandlers, signal: AbortSignal): void {
  const { path } = page;
  const progress = pathProgress(path);
  const nodes = allNodes(path);
  if (state.selected && !findNode(path, state.selected)) state.selected = null;
  if (!state.selected && nodes.length) state.selected = (nodes.find(node => node.status === "in_progress") ?? nodes.find(node => node.status === "unstarted") ?? nodes[0]!).id;
  const designing = path.job.state === "designing";

  const doneButton = button(ctx, path.completedAt ? "Reopen path" : "Mark path as done", async () => {
    try { await ctx.call("paths.setCompleted", { pathId: path.id, completed: !path.completedAt }); handlers.reload(); } catch (error) { report(banners, error); }
  }, signal, { size: "sm", variant: "outline" });

  const header = h("header", { class: "lhd-session-header" },
    h("button", { type: "button", class: "lhd-text-button lhd-back", text: "← All paths", onclick: handlers.back }),
    h("div", { class: "lhd-session-title-row" },
      h("div", { class: "lhd-grow" },
        h("h1", { dir: "auto", text: path.title }),
        h("p", { class: "lhd-muted lhd-small", dir: "auto", text: [path.source.title, nodes.length ? `${path.modules.length} modules · ${nodes.length} nodes` : null, `updated ${relative(path.updatedAt)}`].filter(Boolean).join(" · ") })),
      nodes.length ? h("div", { class: "lhd-session-progress" },
        h("div", { class: "lhd-session-pct", text: path.completedAt ? "Done" : `${progress.percent}%` }),
        h("div", { class: "lhd-muted lhd-small", text: `${progress.consolidated}/${progress.total} consolidated` }),
        doneButton.element) : null),
    nodes.length ? progressBar(progress.percent, "Path progress") : null);

  const banners = h("div", { class: "lhd-stack" });
  if (designing) banners.append(h("div", { class: "lhd-banner" }, h("span", { class: "lhd-spinner", "aria-hidden": "true" }), h("span", { text: path.modules.length ? "The Architect is revising your path…" : "The Architect is designing your path. This usually takes under a minute." })));
  if (path.job.state === "failed") {
    const retry = button(ctx, "Try again", async () => { try { await ctx.call("paths.retry", { pathId: path.id }); handlers.reload(); } catch (error) { report(banners, error); } }, signal, { size: "sm", variant: "outline" });
    banners.append(h("div", { class: "lhd-banner lhd-banner-bad" }, h("span", { class: "lhd-grow", text: path.job.error ?? "The Architect failed." }), retry.element));
  }
  for (const pivot of path.pivots.filter(item => item.state === "pending")) {
    const after = findNode(path, pivot.afterNodeId);
    const act = (action: "accept" | "dismiss") => async () => { try { await ctx.call("paths.pivot", { pathId: path.id, pivotId: pivot.id, action }); handlers.reload(); } catch (error) { report(banners, error); } };
    banners.append(h("div", { class: "lhd-banner lhd-pivot" },
      h("div", { class: "lhd-grow" },
        h("div", { class: "lhd-small lhd-flag-label", text: `Suggested ${NODE_TYPE_INFO[pivot.type].label.toLowerCase()} node${after ? ` after “${after.title}”` : ""}` }),
        h("div", { dir: "auto" }, h("strong", { text: pivot.title }), ` — ${pivot.goal}`),
        h("div", { class: "lhd-muted lhd-small", dir: "auto", text: `Why: ${pivot.diagnosis}` })),
      button(ctx, "Add to path", act("accept"), signal, { size: "sm" }).element,
      button(ctx, "Dismiss", act("dismiss"), signal, { size: "sm", variant: "ghost" }).element));
  }

  const tree = h("div", { class: "lhd-path-tree" },
    path.summary ? h("p", { class: "lhd-muted", dir: "auto", text: path.summary }) : null,
    ...path.modules.map((module, index) => h("section", { class: "lhd-module" },
      h("div", { class: "lhd-module-head" },
        h("div", { class: "lhd-grow" },
          h("div", { class: "lhd-muted lhd-small", text: `Module ${index + 1}` }),
          h("h3", { dir: "auto", text: module.title })),
        h("span", { class: "lhd-module-pct", text: `${moduleProgress(module)}%` })),
      module.summary ? h("p", { class: "lhd-muted lhd-small", dir: "auto", text: module.summary }) : null,
      h("ol", { class: "lhd-node-list" }, ...module.nodes.map(node => {
        const open = node.errors.filter(error => !error.resolved).length;
        return h("li", {},
          h("button", { type: "button", class: `lhd-node-row${node.id === state.selected ? " lhd-node-selected" : ""}`, "aria-pressed": node.id === state.selected ? "true" : "false", onclick: () => { state.selected = node.id; state.noteTitle = ""; state.noteBody = ""; handlers.reload(); } },
            marker(node.status),
            h("span", { class: "lhd-grow lhd-node-title", dir: "auto", text: node.title }),
            open ? h("span", { class: "lhd-flag lhd-small", title: "Open watchpoints", text: `${open} watchpoint${open === 1 ? "" : "s"}` }) : null,
            node.chats.length ? h("span", { class: "lhd-muted lhd-small", title: "Linked chats", text: `${node.chats.length} chat${node.chats.length === 1 ? "" : "s"}` }) : null,
            h("span", { class: "lhd-type-tag", text: NODE_TYPE_INFO[node.type].label })));
      })))));

  const selected = state.selected ? findNode(path, state.selected) : null;

  // Refine: a short conversation with the Architect.
  const feedbackSlot = h("div");
  ctx.ui.mountTextarea(feedbackSlot, { label: "Ask the Architect", rows: 2, placeholder: "e.g. Add more on networking, skip the history chapter, make module 2 shorter…", value: state.feedback, disabled: designing, onChange: value => { state.feedback = value; } }, { signal });
  const refineStatus = h("div");
  const send = button(ctx, "Send", async () => {
    if (!state.feedback.trim()) return;
    try {
      await ctx.call("paths.refine", { pathId: path.id, feedback: state.feedback });
      state.feedback = "";
      handlers.reload();
    } catch (error) {
      report(refineStatus, error);
    }
  }, signal, { size: "sm", disabled: designing });
  const history = path.history.slice(-6);
  const architect = h("section", { class: "lhd-card lhd-architect" },
    h("h3", { text: "Path Architect" }),
    history.length ? h("ul", { class: "lhd-architect-log" }, ...history.map(turn => h("li", { class: `lhd-turn-${turn.role}` }, h("span", { class: "lhd-small lhd-muted", text: turn.role === "you" ? "You" : "Architect" }), h("span", { dir: "auto", text: turn.text })))) : null,
    feedbackSlot,
    h("div", { class: "lhd-row" }, send.element, h("span", { class: "lhd-muted lhd-small", text: "Progress, chats, watchpoints and notes stay attached to nodes the Architect keeps." })),
    refineStatus);

  const remove = h("button", {
    type: "button", class: "lhd-text-button lhd-muted lhd-danger", text: "Delete this path",
    onclick: () => {
      const dialogScope = new AbortController();
      signal.addEventListener("abort", () => dialogScope.abort(), { once: true });
      const close = () => dialogScope.abort();
      const content = h("div", { class: "lhd-dialog lhd-root-font" },
        h("h3", { dir: "auto", text: `Delete “${path.title}”?` }),
        h("p", { class: "lhd-muted", text: "Its progress, watchpoints and notes are removed. Linked chats stay in LearnHarness." }),
        h("div", { class: "lhd-row lhd-end" },
          button(ctx, "Cancel", close, dialogScope.signal, { size: "sm", variant: "ghost" }).element,
          button(ctx, "Delete path", async () => {
            try { await ctx.call("paths.delete", { pathId: path.id }); close(); handlers.back(); } catch (error) { close(); report(refineStatus, error); }
          }, dialogScope.signal, { size: "sm", variant: "destructive" }).element));
      ctx.ui.openDialog({ title: "Delete path", content, onClose: close }, { signal: dialogScope.signal });
    },
  });

  root.replaceChildren(...[
    header,
    banners,
    nodes.length
      ? h("div", { class: "lhd-path-layout" }, tree, selected ? inspector(ctx, page, selected, state, handlers, signal) : h("div"))
      : designing ? null : h("div", { class: "lhd-empty-card" }, h("p", { class: "lhd-muted", text: "This path has no nodes yet." })),
    nodes.length || !designing ? architect : null,
    h("div", {}, remove),
  ].filter((child): child is HTMLElement => !!child));
}
