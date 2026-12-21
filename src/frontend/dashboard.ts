/** Home page: a calm summary, every topic with its progress percentage, recent activity and a short review list. */
import type { PluginFrontendContext } from "learnharness-plugin-api";
import type { PathSummary } from "../shared/paths.ts";
import type { ActivityDay, Overview, SessionSummary } from "../shared/types.ts";
import { compact, h, minutes, percent, progressBar, relative } from "./dom.ts";
import { type PathHandlers, pathsList } from "./paths.ts";

export interface HomeState {
  section: "topics" | "paths";
  query: string;
  sort: "recent" | "progress" | "time" | "title";
  kind: "all" | "teach" | "practice";
  showAllReview: boolean;
}

export interface HomeHandlers extends PathHandlers {
  openSession(id: string, tab?: string): void;
}

const REVIEW_PREVIEW = 4;
const ACTIVITY_DAYS = 30;

/** Plan coverage for a session, or null when it has no plan yet. */
export function topicProgress(session: SessionSummary): number | null {
  return session.plan.total ? percent(session.plan.visited, session.plan.total) : null;
}

function dayKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function stat(value: string, label: string): HTMLElement {
  return h("div", { class: "lhd-kpi" }, h("div", { class: "lhd-kpi-value", text: value }), h("div", { class: "lhd-kpi-label", text: label }));
}

function activityChart(days: readonly ActivityDay[]): HTMLElement {
  const byDay = new Map(days.map(day => [day.day, day]));
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const series: { label: string; answers: number; active: boolean }[] = [];
  for (let offset = ACTIVITY_DAYS - 1; offset >= 0; offset--) {
    const date = new Date(today);
    date.setDate(today.getDate() - offset);
    const entry = byDay.get(dayKey(date));
    series.push({
      label: `${date.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" })}: ${entry ? `${entry.answers} answers` : "no activity"}`,
      answers: entry?.answers ?? 0,
      active: !!entry,
    });
  }
  const max = Math.max(1, ...series.map(day => day.answers));
  const activeDays = series.filter(day => day.active).length;
  return h("section", { class: "lhd-side-block" },
    h("div", { class: "lhd-block-head" }, h("h3", { text: "Activity" }), h("span", { class: "lhd-muted lhd-small", text: `${activeDays} of last ${ACTIVITY_DAYS} days` })),
    h("div", { class: "lhd-bars", role: "img", "aria-label": `Answers per day over the last ${ACTIVITY_DAYS} days` },
      ...series.map(day => h("div", {
        class: `lhd-bar${day.active ? " lhd-bar-on" : ""}`,
        title: day.label,
        style: { height: day.active ? `${Math.max(12, Math.round((day.answers / max) * 100))}%` : "3px" },
      }))),
    h("div", { class: "lhd-bars-axis lhd-muted lhd-small" }, h("span", { text: `${ACTIVITY_DAYS}d ago` }), h("span", { text: "Today" })));
}

function reviewBlock(overview: Overview, state: HomeState, handlers: HomeHandlers, rerender: () => void): HTMLElement {
  const block = h("section", { class: "lhd-side-block" },
    h("div", { class: "lhd-block-head" }, h("h3", { text: "Worth reviewing" }), h("span", { class: "lhd-muted lhd-small", text: String(overview.review.length) })));
  if (!overview.review.length) {
    block.append(h("p", { class: "lhd-muted lhd-small", text: "Nothing flagged. Missed answers and “I don't know” replies appear here." }));
    return block;
  }
  const items = state.showAllReview ? overview.review : overview.review.slice(0, REVIEW_PREVIEW);
  block.append(h("ul", { class: "lhd-review-list" }, ...items.map(item => h("li", {},
    h("button", { type: "button", class: "lhd-review-item", onclick: () => handlers.openSession(item.chatId, "qa") },
      h("span", { class: "lhd-review-q", dir: "auto", text: item.question.split("\n")[0]!.replace(/[*_`#>]/g, "") }),
      h("span", { class: "lhd-muted lhd-small", dir: "auto", text: `${item.reason === "incorrect" ? "Missed" : "Didn't know"} · ${item.chatTitle}` }))))));
  if (overview.review.length > REVIEW_PREVIEW) {
    block.append(h("button", {
      type: "button", class: "lhd-text-button",
      text: state.showAllReview ? "Show less" : `Show all ${overview.review.length}`,
      onclick: () => { state.showAllReview = !state.showAllReview; rerender(); },
    }));
  }
  return block;
}

function topicRow(ctx: PluginFrontendContext, session: SessionSummary, handlers: HomeHandlers): HTMLElement {
  const done = !!session.doneAt;
  const progress = done ? 100 : topicProgress(session);
  const q = session.questions;
  const meta = [
    done ? "Marked done" : null,
    session.plan.total ? `${session.plan.visited}/${session.plan.total} steps` : "No plan yet",
    q.graded ? `${percent(q.correct, q.graded)}% quiz accuracy` : null,
    minutes(session.activeMinutes),
    relative(session.updatedAt),
  ].filter(Boolean).join(" · ");
  const flags = [session.busy ? "Tutor working" : null, session.pendingQuestion ? "Question waiting" : null, session.pendingProblem ? "Problem waiting" : null].filter(Boolean);
  return h("li", { class: "lhd-topic" },
    h("button", { type: "button", class: "lhd-topic-main", onclick: () => handlers.openSession(session.id), "aria-label": `${session.title}${progress === null ? "" : `, ${progress}% complete`}` },
      h("div", { class: "lhd-topic-line" },
        h("span", { class: "lhd-topic-title", dir: "auto", text: session.title }),
        h("span", { class: `lhd-topic-pct${progress === null ? " lhd-muted" : ""}`, text: done ? "Done" : progress === null ? "—" : `${progress}%` })),
      progressBar(progress ?? 0, "Plan progress"),
      h("div", { class: "lhd-topic-meta lhd-muted lhd-small" },
        h("span", { dir: "auto", text: meta }),
        flags.length ? h("span", { class: "lhd-flag", text: flags.join(" · ") }) : null)),
    h("button", { type: "button", class: "lhd-text-button lhd-topic-present", text: "Present", title: `Present ${session.title}`, onclick: () => handlers.openSession(session.id, "presentation") }),
    h("button", {
      type: "button", class: "lhd-text-button lhd-topic-present", text: done ? "Reopen" : "Mark done",
      title: done ? `Reopen ${session.title}` : `Mark ${session.title} as done, even if steps are unfinished`,
      onclick: () => { void ctx.call("session.setDone", { id: session.id, done: !done }).then(() => handlers.reload()); },
    }));
}

export function renderHome(ctx: PluginFrontendContext, root: HTMLElement, overview: Overview, paths: readonly PathSummary[], state: HomeState, handlers: HomeHandlers, signal: AbortSignal): void {
  const t = overview.totals;
  const summaryLine = [
    `${t.sessions} session${t.sessions === 1 ? "" : "s"}`,
    `${minutes(t.activeMinutes)} learning`,
    t.streak ? `${t.streak}-day streak` : null,
  ].filter(Boolean).join(" · ");

  const kpis = h("div", { class: "lhd-kpis" },
    stat(t.planSteps ? `${percent(t.planVisited, t.planSteps)}%` : "—", "Overall progress"),
    stat(compact(t.answered), "Questions answered"),
    stat(t.graded ? `${percent(t.correct, t.graded)}%` : "—", "Quiz accuracy"),
    stat(compact(t.concepts), "Concepts learned"));

  const list = h("ul", { class: "lhd-topics" });
  const count = h("span", { class: "lhd-muted lhd-small" });
  const searchSlot = h("div", { class: "lhd-search" });
  const sortSlot = h("div", { class: "lhd-sort" });
  const kindSlot = h("div");
  const showKind = t.teaching > 0 && t.practice > 0;

  const renderList = () => {
    const query = state.query.trim().toLowerCase();
    const sessions = overview.sessions
      .filter(session => !showKind || state.kind === "all" || session.kind === state.kind)
      .filter(session => !query || session.title.toLowerCase().includes(query));
    sessions.sort((a, b) => {
      switch (state.sort) {
        case "progress": return (topicProgress(b) ?? -1) - (topicProgress(a) ?? -1);
        case "time": return b.activeMinutes - a.activeMinutes;
        case "title": return a.title.localeCompare(b.title);
        default: return Date.parse(b.updatedAt) - Date.parse(a.updatedAt);
      }
    });
    count.textContent = sessions.length === overview.sessions.length ? String(sessions.length) : `${sessions.length} of ${overview.sessions.length}`;
    list.replaceChildren(...sessions.map(session => topicRow(ctx, session, handlers)));
    if (!sessions.length) list.append(h("li", { class: "lhd-empty", text: overview.sessions.length ? "No topics match." : "No sessions yet. Start learning in LearnHarness and your topics will appear here." }));
  };

  ctx.ui.mountInput(searchSlot, { label: "Search topics", placeholder: "Search topics…", value: state.query, onChange: value => { state.query = value; renderList(); } }, { signal });
  const sortHandle = ctx.ui.mountSelect(sortSlot, {
    label: "Sort topics", value: state.sort,
    options: [{ value: "recent", label: "Recent" }, { value: "progress", label: "Progress" }, { value: "time", label: "Time spent" }, { value: "title", label: "Name" }],
    onChange: value => { state.sort = value as HomeState["sort"]; sortHandle.update({ value }); renderList(); },
  }, { signal });
  if (showKind) {
    const kindHandle = ctx.ui.mountSegmentedControl(kindSlot, {
      label: "Session kind", value: state.kind,
      options: [{ value: "all", label: "All" }, { value: "teach", label: "Teaching" }, { value: "practice", label: "Practice" }],
      onChange: value => { state.kind = value as HomeState["kind"]; kindHandle.update({ value }); renderList(); },
    }, { signal });
  }

  const sectionSlot = h("div", { class: "lhd-section-switch" });
  const sectionHandle = ctx.ui.mountSegmentedControl(sectionSlot, {
    label: "Show", value: state.section,
    options: [{ value: "topics", label: `Topics` }, { value: "paths", label: `Paths` }],
    onChange: value => { state.section = value as HomeState["section"]; sectionHandle.update({ value }); handlers.reload(); },
  }, { signal });

  const side = h("aside", { class: "lhd-side" });
  const renderSide = () => side.replaceChildren(activityChart(overview.activity), reviewBlock(overview, state, handlers, renderSide));
  renderSide();

  root.replaceChildren(
    h("header", { class: "lhd-hero" }, h("h1", { text: "Learning Dashboard" }), h("p", { class: "lhd-muted", text: summaryLine })),
    kpis,
    h("div", { class: "lhd-layout" },
      h("section", { class: "lhd-main" },
        h("div", { class: "lhd-block-head" }, sectionSlot, state.section === "topics" ? count : h("span", { class: "lhd-muted lhd-small", text: String(paths.length) })),
        ...(state.section === "topics"
          ? [h("div", { class: "lhd-toolbar" }, searchSlot, showKind ? kindSlot : null, sortSlot), list]
          : [pathsList(ctx, paths, handlers, signal)])),
      side));
  renderList();
}
