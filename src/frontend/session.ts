/** Session detail: overview, presentation, lesson transcript, Q&A, concepts, notes and cheat-sheet. */
import type { PluginFrontendContext } from "learnharness-plugin-api";
import type { CheatSheetState, QuestionItem, SessionDetail } from "../shared/types.ts";
import { button, compact, errorBox, h, lazyDetails, markdown, minutes, percent, progressBar, relative } from "./dom.ts";
import { mountDeck } from "./presentation.ts";

export type SessionTab = "overview" | "presentation" | "lesson" | "qa" | "concepts" | "notes" | "cheatsheet";

export const TABS: { value: SessionTab; label: string }[] = [
  { value: "overview", label: "Overview" },
  { value: "presentation", label: "Presentation" },
  { value: "lesson", label: "Lesson" },
  { value: "qa", label: "Q&A" },
  { value: "concepts", label: "Concepts" },
  { value: "notes", label: "Notes" },
  { value: "cheatsheet", label: "Cheat-sheet" },
];

export interface SessionViewState {
  tab: SessionTab;
  slide: number;
  qaFilter: "all" | "missed" | "dont-know" | "unanswered";
  conceptQuery: string;
}

export interface SessionHandlers {
  back(): void;
  /** Subscribe to cheat-sheet completion notifications for this session. */
  onCheatSheet(listener: (error: string | null) => void): () => void;
}

function questionCard(ctx: PluginFrontendContext, question: QuestionItem, signal: AbortSignal, planTitle: (id: string | null) => string | null): HTMLElement {
  const status = question.correct === true ? "correct" : question.correct === false ? "incorrect" : question.dontKnow ? "dont-know" : !question.answered ? "unanswered" : "answered";
  const statusText = { correct: "Correct", incorrect: "Missed", "dont-know": "Didn't know", unanswered: question.dismissed ? "Dismissed" : "Not answered", answered: "Answered" }[status];
  const meta = [question.stage === "diagnostic" ? "Diagnostic" : "Lesson", question.type ?? question.tool.replace(/_/g, " "), planTitle(question.nodeId)].filter(Boolean).join(" · ");
  const card = h("article", { class: `lhd-card lhd-question lhd-question-${status}` },
    h("div", { class: "lhd-question-head" },
      h("span", { class: `lhd-pill lhd-pill-${status}`, text: statusText }),
      h("span", { class: "lhd-muted lhd-small", dir: "auto", text: meta })),
    markdown(ctx, question.question, signal, "lhd-md lhd-question-text"));
  if (question.options.length) {
    const chosen = new Set((question.answer ?? "").split("\n"));
    card.append(h("ul", { class: "lhd-options" }, ...question.options.map(option =>
      h("li", { dir: "auto", class: chosen.has(option.label) ? "lhd-option-chosen" : "", text: option.label }))));
  }
  if (question.answer) card.append(h("div", { class: "lhd-answer" }, h("div", { class: "lhd-label", text: "Your answer" }), markdown(ctx, question.answer, signal)));
  if (question.reference) card.append(lazyDetails(ctx, "Reference answer", question.reference, signal));
  if (question.explanation) card.append(lazyDetails(ctx, "Explanation", question.explanation, signal));
  return card;
}

function overviewTab(ctx: PluginFrontendContext, detail: SessionDetail, signal: AbortSignal): HTMLElement {
  const s = detail.summary;
  const q = s.questions;
  const facts = h("div", { class: "lhd-stats lhd-stats-compact" },
    ...[
      ["Questions answered", `${q.answered}/${q.total}`],
      ["Quiz accuracy", q.graded ? `${percent(q.correct, q.graded)}%` : "—"],
      ["Concepts", String(s.concepts)],
      ["Active time", minutes(s.activeMinutes)],
      ["Days studied", String(s.activeDays.length)],
      ["Your messages", String(s.learnerMessages)],
      ["Side questions", String(s.sideQuestions)],
      ["Tokens processed", compact(s.tokens.input + s.tokens.output)],
    ].map(([label, value]) => h("div", { class: "lhd-stat" }, h("div", { class: "lhd-stat-value", text: value! }), h("div", { class: "lhd-stat-label", text: label! }))));

  const body = h("div", { class: "lhd-stack" }, facts);
  if (detail.goal) body.append(h("section", { class: "lhd-card" }, h("h3", { text: "Learning goal" }), markdown(ctx, detail.goal, signal)));
  if (detail.strands.length) {
    body.append(h("section", { class: "lhd-card" }, h("h3", { text: "Where you started" }),
      h("dl", { class: "lhd-strands" }, ...detail.strands.flatMap(strand => [
        h("dt", { dir: "auto", text: strand.strand }), h("dd", {}, markdown(ctx, strand.assessment, signal))]))));
  }
  if (detail.plan.length) {
    const visited = detail.plan.filter(node => node.status !== "upcoming").length;
    body.append(h("section", { class: "lhd-card" },
      h("div", { class: "lhd-card-head" }, h("h3", { text: "Plan" }), h("span", { class: "lhd-muted", text: `${visited}/${detail.plan.length} covered` })),
      progressBar(percent(visited, detail.plan.length), "Plan progress"),
      h("ol", { class: "lhd-plan" }, ...detail.plan.map(node => h("li", { class: `lhd-plan-${node.status}` },
        h("div", { class: "lhd-plan-title", dir: "auto" }, h("span", { class: "lhd-plan-marker", "aria-hidden": "true" }), node.title,
          node.status === "current" ? h("span", { class: "lhd-pill lhd-pill-current", text: "Current" }) : null),
        node.summary ? h("div", { class: "lhd-muted lhd-small", dir: "auto", text: node.summary }) : null,
        node.questions ? h("div", { class: "lhd-small lhd-muted", text: `${node.answered}/${node.questions} answered${node.graded ? ` · ${node.correct}/${node.graded} correct` : ""}` }) : null)))));
  }
  if (detail.sources.length) {
    body.append(h("section", { class: "lhd-card" }, h("h3", { text: "Sources you shared" }),
      h("ul", { class: "lhd-sources" }, ...detail.sources.map(source => h("li", { dir: "auto" }, h("code", { text: source }))))));
  }
  if (detail.briefs.length) {
    const section = h("section", { class: "lhd-card" }, h("h3", { text: "Research & reading briefs" }));
    for (const brief of detail.briefs) section.append(lazyDetails(ctx, `${brief.kind === "pdf" ? "PDF reading" : "Research"}${brief.at ? ` · ${new Date(brief.at).toLocaleString()}` : ""}`, brief.brief, signal));
    body.append(section);
  }
  return body;
}

function lessonTab(ctx: PluginFrontendContext, detail: SessionDetail, signal: AbortSignal, planTitle: (id: string | null) => string | null): HTMLElement {
  const body = h("div", { class: "lhd-stack" });
  if (!detail.segments.length) return h("p", { class: "lhd-empty", text: "The lesson hasn't started yet. It begins after the diagnostic questions." });
  detail.segments.forEach((segment, index) => {
    const title = planTitle(segment.nodeId) ?? (detail.segments.length > 1 ? `Part ${index + 1}` : "Lesson");
    const prose = segment.items.filter(item => item.kind === "prose").length;
    const asked = segment.items.length - prose;
    const details = h("details", { class: "lhd-card lhd-segment" }, h("summary", {}, h("strong", { dir: "auto", text: title }), h("span", { class: "lhd-muted lhd-small", text: ` · ${prose} explanations · ${asked} questions` })));
    let mounted = false;
    details.addEventListener("toggle", () => {
      if (mounted || !details.open) return;
      mounted = true;
      for (const item of segment.items) {
        details.append(item.kind === "prose" ? markdown(ctx, item.markdown, signal, "lhd-md lhd-prose") : questionCard(ctx, item.question, signal, planTitle));
      }
    });
    if (index === detail.segments.length - 1) details.open = true;
    body.append(details);
    if (details.open) details.dispatchEvent(new Event("toggle"));
  });
  return body;
}

function qaTab(ctx: PluginFrontendContext, detail: SessionDetail, state: SessionViewState, signal: AbortSignal, planTitle: (id: string | null) => string | null): HTMLElement {
  const list = h("div", { class: "lhd-stack" });
  const filterSlot = h("div");
  const body = h("div", { class: "lhd-stack" }, filterSlot, list);
  let scope: AbortController | null = null;
  const matches = (question: QuestionItem) => {
    switch (state.qaFilter) {
      case "missed": return question.correct === false;
      case "dont-know": return question.dontKnow;
      case "unanswered": return !question.answered;
      default: return true;
    }
  };
  const render = () => {
    scope?.abort();
    scope = new AbortController();
    const inner = AbortSignal.any([signal, scope.signal]);
    const items = detail.questions.filter(matches);
    list.replaceChildren(...items.map(question => questionCard(ctx, question, inner, planTitle)));
    if (!items.length) list.append(h("p", { class: "lhd-empty", text: "No questions match this filter." }));
  };
  const counts = {
    all: detail.questions.length,
    missed: detail.questions.filter(q => q.correct === false).length,
    "dont-know": detail.questions.filter(q => q.dontKnow).length,
    unanswered: detail.questions.filter(q => !q.answered).length,
  };
  const handle = ctx.ui.mountSegmentedControl(filterSlot, {
    label: "Filter questions", value: state.qaFilter,
    options: [
      { value: "all", label: `All (${counts.all})` },
      { value: "missed", label: `Missed (${counts.missed})` },
      { value: "dont-know", label: `Didn't know (${counts["dont-know"]})` },
      { value: "unanswered", label: `Unanswered (${counts.unanswered})` },
    ],
    onChange: value => { state.qaFilter = value as SessionViewState["qaFilter"]; handle.update({ value }); render(); },
  }, { signal });
  render();
  return body;
}

function conceptsTab(ctx: PluginFrontendContext, detail: SessionDetail, state: SessionViewState, signal: AbortSignal): HTMLElement {
  if (!detail.concepts.length) return h("p", { class: "lhd-empty", text: "No concepts from this session are in your knowledge graph yet." });
  const list = h("ul", { class: "lhd-concepts" });
  const searchSlot = h("div", { class: "lhd-search" });
  const render = () => {
    const query = state.conceptQuery.trim().toLowerCase();
    const items = detail.concepts.filter(concept => !query || concept.name.toLowerCase().includes(query) || concept.statement.toLowerCase().includes(query));
    list.replaceChildren(...items.map(concept => h("li", { class: "lhd-concept", dir: "auto" },
      h("strong", { text: concept.name }), h("span", { text: concept.statement }))));
    if (!items.length) list.append(h("li", { class: "lhd-empty", text: "No concepts match." }));
  };
  ctx.ui.mountInput(searchSlot, { label: "Search concepts", placeholder: `Search ${detail.concepts.length} concepts…`, value: state.conceptQuery, onChange: value => { state.conceptQuery = value; render(); } }, { signal });
  render();
  return h("div", { class: "lhd-stack" }, searchSlot, list);
}

function notesTab(ctx: PluginFrontendContext, detail: SessionDetail, signal: AbortSignal): HTMLElement {
  const body = h("div", { class: "lhd-stack" });
  if (detail.notes) body.append(h("section", { class: "lhd-card" }, h("h3", { text: "Tutor's notes on your understanding" }),
    h("p", { class: "lhd-muted lhd-small", text: "Written by the tutor when it compacted the conversation." }), markdown(ctx, detail.notes, signal)));
  if (detail.sideThreads.length) {
    const section = h("section", { class: "lhd-card" }, h("h3", { text: `Side questions (${detail.sideThreads.length})` }));
    for (const thread of detail.sideThreads) {
      const text = thread.messages.map(message => `**${message.role === "user" ? "You" : "Tutor"}:** ${message.text}`).join("\n\n");
      section.append(lazyDetails(ctx, thread.quote ? `“${thread.quote.slice(0, 120)}${thread.quote.length > 120 ? "…" : ""}”` : relative(thread.createdAt), text, signal));
    }
    body.append(section);
  }
  if (!body.childElementCount) body.append(h("p", { class: "lhd-empty", text: "No notes or side questions yet." }));
  return body;
}

function cheatSheetTab(ctx: PluginFrontendContext, detail: SessionDetail, handlers: SessionHandlers, signal: AbortSignal): HTMLElement {
  const body = h("div", { class: "lhd-stack" });
  const id = detail.summary.id;
  let scope: AbortController | null = null;
  let message: string | null = null;

  const load = async () => {
    try {
      render(await ctx.call<CheatSheetState>("cheatsheet.get", { id }));
    } catch (error) {
      if (!signal.aborted) body.replaceChildren(errorBox((error as Error).message));
    }
  };

  const render = (state: CheatSheetState) => {
    if (signal.aborted) return;
    scope?.abort();
    scope = new AbortController();
    const inner = AbortSignal.any([signal, scope.signal]);
    const pickerSlot = h("div", { class: "lhd-model-picker" });
    ctx.ui.mountModelPicker(pickerSlot, {
      value: state.model ?? undefined,
      disabled: state.generating,
      onChange: async model => {
        await ctx.call("cheatsheet.setModel", { model });
        await load();
      },
    }, { signal: inner });

    const actions = h("div", { class: "lhd-row" });
    if (state.generating) actions.append(h("span", { class: "lhd-spinner", "aria-hidden": "true" }), h("span", { class: "lhd-muted", text: "Writing your cheat-sheet…" }));
    else {
      actions.append(button(ctx, state.sheet ? "Regenerate" : "Generate cheat-sheet", async () => {
        message = null;
        try { render(await ctx.call<CheatSheetState>("cheatsheet.generate", { id })); }
        catch (error) { message = (error as Error).message; await load(); }
      }, inner, { disabled: !state.model }).element);
      if (state.sheet) actions.append(button(ctx, "Delete", async () => render(await ctx.call<CheatSheetState>("cheatsheet.delete", { id })), inner, { variant: "ghost" }).element);
    }

    const head = h("section", { class: "lhd-card lhd-stack" },
      h("p", { class: "lhd-muted lhd-small", text: "Condenses this session into a one-page reference using the model you choose. It runs only when you press Generate and uses your model credits; the result is saved in this plugin's data folder." }),
      h("div", { class: "lhd-row lhd-wrap" }, h("span", { class: "lhd-label", text: "Model" }), pickerSlot), actions);
    const parts: HTMLElement[] = [head];
    if (message) parts.push(errorBox(message));
    if (state.sheet) {
      const stale = Date.parse(state.sheet.sessionUpdatedAt) < Date.parse(detail.summary.updatedAt);
      parts.push(h("article", { class: "lhd-card lhd-cheatsheet" },
        h("div", { class: "lhd-muted lhd-small", text: `Generated ${relative(state.sheet.generatedAt)} with ${state.sheet.model}` }),
        stale ? h("div", { class: "lhd-warning", text: "You've learned more since this was generated. Regenerate to include it." }) : null,
        markdown(ctx, state.sheet.markdown, inner)));
    }
    body.replaceChildren(...parts);
  };

  const off = handlers.onCheatSheet(error => { message = error; void load(); });
  signal.addEventListener("abort", off, { once: true });
  body.append(h("p", { class: "lhd-muted", text: "Loading…" }));
  void load();
  return body;
}

export function renderSession(ctx: PluginFrontendContext, root: HTMLElement, detail: SessionDetail, state: SessionViewState, handlers: SessionHandlers, signal: AbortSignal): void {
  const s = detail.summary;
  const titles = new Map(detail.plan.map(node => [node.id, node.title]));
  const planTitle = (id: string | null) => (id ? titles.get(id) ?? null : null);
  const tabSlot = h("div", { class: "lhd-tabs" });
  const panel = h("div", { class: "lhd-panel", role: "tabpanel" });
  let tabScope: AbortController | null = null;

  const showTab = () => {
    tabScope?.abort();
    tabScope = new AbortController();
    const inner = AbortSignal.any([signal, tabScope.signal]);
    panel.replaceChildren();
    switch (state.tab) {
      case "overview": panel.append(overviewTab(ctx, detail, inner)); break;
      case "presentation":
        if (!detail.slides.length) panel.append(h("p", { class: "lhd-empty", text: "Nothing to present yet." }));
        else mountDeck(ctx, panel, detail.slides, inner, { title: s.title, start: state.slide, onIndex: index => { state.slide = index; } });
        break;
      case "lesson": panel.append(lessonTab(ctx, detail, inner, planTitle)); break;
      case "qa": panel.append(qaTab(ctx, detail, state, inner, planTitle)); break;
      case "concepts": panel.append(conceptsTab(ctx, detail, state, inner)); break;
      case "notes": panel.append(notesTab(ctx, detail, inner)); break;
      case "cheatsheet": panel.append(cheatSheetTab(ctx, detail, handlers, inner)); break;
    }
  };

  const tabs = ctx.ui.mountSegmentedControl(tabSlot, {
    label: "Session section", value: state.tab, options: TABS,
    onChange: value => { state.tab = value as SessionTab; tabs.update({ value }); showTab(); },
  }, { signal });

  root.replaceChildren(
    h("header", { class: "lhd-header lhd-session-header" },
      button(ctx, "← All sessions", handlers.back, signal, { variant: "ghost", size: "sm" }).element,
      h("div", { class: "lhd-grow" },
        h("h1", { dir: "auto", text: s.title }),
        h("p", { class: "lhd-muted", text: `${s.kind === "practice" ? "Practice" : "Teaching"} · started ${new Date(s.createdAt).toLocaleDateString()} · last active ${relative(s.updatedAt)}${s.model ? ` · ${s.model}` : ""}` })),
      button(ctx, "Continue in LearnHarness", () => ctx.app.openSession(s.id), signal, { variant: "outline", size: "sm" }).element),
    tabSlot, panel);
  showTab();
}
