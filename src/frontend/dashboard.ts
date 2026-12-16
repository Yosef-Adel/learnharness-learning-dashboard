/** Home page: totals, activity, review queue and a searchable list of every session. */
import type { PluginFrontendContext } from "learnharness-plugin-api";
import type { ActivityDay, Overview, SessionSummary } from "../shared/types.ts";
import { button, compact, h, minutes, percent, progressBar, relative } from "./dom.ts";

export interface HomeState {
  query: string;
  sort: "recent" | "active" | "accuracy" | "title";
  kind: "all" | "teach" | "practice";
}

export interface HomeHandlers {
  openSession(id: string, tab?: string): void;
}

function stat(label: string, value: string, hint?: string): HTMLElement {
  return h("div", { class: "lhd-stat" },
    h("div", { class: "lhd-stat-value", text: value }),
    h("div", { class: "lhd-stat-label", text: label }),
    hint ? h("div", { class: "lhd-stat-hint", text: hint }) : null);
}

/** Last 12 weeks of activity as a GitHub-style heat strip plus a bar chart of answers. */
function activityChart(days: readonly ActivityDay[]): HTMLElement {
  const byDay = new Map(days.map(day => [day.day, day]));
  const cells: HTMLElement[] = [];
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const span = 84;
  const max = Math.max(1, ...days.map(day => day.answers));
  for (let offset = span - 1; offset >= 0; offset--) {
    const date = new Date(today);
    date.setDate(today.getDate() - offset);
    const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
    const entry = byDay.get(key);
    const level = !entry ? 0 : entry.answers === 0 ? 1 : Math.min(4, 1 + Math.ceil((entry.answers / max) * 3));
    const label = `${date.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" })}: ${entry ? `${entry.answers} answers in ${entry.sessions} session${entry.sessions === 1 ? "" : "s"}` : "no activity"}`;
    cells.push(h("div", { class: `lhd-heat lhd-heat-${level}`, title: label, "aria-label": label, role: "img" }));
  }
  return h("div", { class: "lhd-card lhd-activity" },
    h("div", { class: "lhd-card-head" }, h("h3", { text: "Activity" }), h("span", { class: "lhd-muted", text: "Last 12 weeks" })),
    h("div", { class: "lhd-heat-grid" }, ...cells),
    h("div", { class: "lhd-heat-legend" }, h("span", { class: "lhd-muted", text: "Less" }),
      ...[0, 1, 2, 3, 4].map(level => h("span", { class: `lhd-heat lhd-heat-${level}` })),
      h("span", { class: "lhd-muted", text: "More" })));
}

function sessionCard(ctx: PluginFrontendContext, session: SessionSummary, handlers: HomeHandlers, signal: AbortSignal): HTMLElement {
  const q = session.questions;
  const planPct = percent(session.plan.visited, session.plan.total);
  const badges = h("div", { class: "lhd-badges" });
  const badge = (text: string, color?: string) => {
    const slot = h("span");
    ctx.ui.mountBadge(slot, { text, ...(color ? { color } : {}) }, { signal });
    badges.append(slot);
  };
  badge(session.kind === "practice" ? "Practice" : "Teaching");
  if (session.busy) badge("Tutor working", "var(--primary)");
  if (session.pendingQuestion) badge("Question waiting", "#d97706");
  if (session.pendingProblem) badge("Problem waiting", "#d97706");
  if (q.dontKnow) badge(`${q.dontKnow} don't know`, "#a855f7");

  const facts = [
    `${q.answered} answered`,
    q.graded ? `${percent(q.correct, q.graded)}% quiz accuracy` : null,
    `${session.concepts} concepts`,
    minutes(session.activeMinutes),
  ].filter(Boolean).join(" · ");

  const open = h("button", { class: "lhd-session-main", type: "button", onclick: () => handlers.openSession(session.id) },
    h("div", { class: "lhd-session-title", dir: "auto", text: session.title }),
    h("div", { class: "lhd-muted lhd-small", text: `Last active ${relative(session.updatedAt)} · started ${new Date(session.createdAt).toLocaleDateString()}` }),
    h("div", { class: "lhd-session-facts", text: facts }));

  const plan = session.plan.total
    ? h("div", { class: "lhd-session-plan" },
      h("div", { class: "lhd-small lhd-muted", text: `Plan ${session.plan.visited}/${session.plan.total}${session.plan.current ? ` · now: ${session.plan.current}` : ""}`, dir: "auto" }),
      progressBar(planPct, "Plan progress"))
    : null;

  const actions = h("div", { class: "lhd-session-actions" },
    button(ctx, "Present", () => handlers.openSession(session.id, "presentation"), signal, { variant: "outline", size: "sm" }).element,
    button(ctx, "Continue in LearnHarness", () => ctx.app.openSession(session.id), signal, { variant: "ghost", size: "sm" }).element);

  return h("li", { class: "lhd-card lhd-session" }, open, plan, badges, actions);
}

export function renderHome(ctx: PluginFrontendContext, root: HTMLElement, overview: Overview, state: HomeState, handlers: HomeHandlers, signal: AbortSignal): void {
  const t = overview.totals;
  const stats = h("div", { class: "lhd-stats" },
    stat("Sessions", String(t.sessions), `${t.teaching} teaching · ${t.practice} practice`),
    stat("Questions answered", compact(t.answered)),
    stat("Quiz accuracy", t.graded ? `${percent(t.correct, t.graded)}%` : "—", t.graded ? `${t.correct}/${t.graded} auto-graded` : "No quizzes yet"),
    stat("Concepts learned", compact(t.concepts)),
    stat("Time learning", minutes(t.activeMinutes), "Active time, idle gaps excluded"),
    stat("Streak", `${t.streak} day${t.streak === 1 ? "" : "s"}`, `${t.activeDays} active days total`),
    stat("Plan steps covered", t.planSteps ? `${t.planVisited}/${t.planSteps}` : "—", t.planSteps ? `${percent(t.planVisited, t.planSteps)}%` : undefined));

  const review = h("div", { class: "lhd-card lhd-review" },
    h("div", { class: "lhd-card-head" }, h("h3", { text: "Worth reviewing" }), h("span", { class: "lhd-muted", text: `${overview.review.length}` })));
  if (!overview.review.length) review.append(h("p", { class: "lhd-muted", text: "Nothing flagged. Missed quiz answers and “don't know” replies show up here." }));
  else {
    const list = h("ul", { class: "lhd-review-list" });
    for (const item of overview.review.slice(0, 12)) {
      list.append(h("li", {},
        h("button", { type: "button", class: "lhd-link", onclick: () => handlers.openSession(item.chatId, "qa") },
          h("span", { class: `lhd-dot lhd-dot-${item.reason}`, "aria-hidden": "true" }),
          h("span", { class: "lhd-review-q", dir: "auto", text: item.question }),
          h("span", { class: "lhd-muted lhd-small", dir: "auto", text: `${item.reason === "incorrect" ? "Missed" : "Didn't know"} · ${item.chatTitle}` }))));
    }
    review.append(list);
  }

  const listSlot = h("ul", { class: "lhd-session-list" });
  const countLabel = h("span", { class: "lhd-muted" });
  const controls = h("div", { class: "lhd-controls" });
  const searchSlot = h("div", { class: "lhd-search" });
  const kindSlot = h("div");
  const sortSlot = h("div");
  controls.append(searchSlot, kindSlot, sortSlot);

  let listScope: AbortController | null = null;
  const renderList = () => {
    listScope?.abort();
    listScope = new AbortController();
    const scope = AbortSignal.any([signal, listScope.signal]);
    const query = state.query.trim().toLowerCase();
    const sessions = overview.sessions
      .filter(session => state.kind === "all" || session.kind === state.kind)
      .filter(session => !query || session.title.toLowerCase().includes(query));
    const accuracy = (s: SessionSummary) => (s.questions.graded ? s.questions.correct / s.questions.graded : -1);
    sessions.sort((a, b) => {
      switch (state.sort) {
        case "active": return b.activeMinutes - a.activeMinutes;
        case "accuracy": return accuracy(b) - accuracy(a);
        case "title": return a.title.localeCompare(b.title);
        default: return Date.parse(b.updatedAt) - Date.parse(a.updatedAt);
      }
    });
    countLabel.textContent = `${sessions.length} of ${overview.sessions.length}`;
    listSlot.replaceChildren(...sessions.map(session => sessionCard(ctx, session, handlers, scope)));
    if (!sessions.length) listSlot.append(h("li", { class: "lhd-empty", text: overview.sessions.length ? "No sessions match." : "No sessions yet. Start learning something in LearnHarness and it will show up here." }));
  };

  ctx.ui.mountInput(searchSlot, { label: "Search sessions", placeholder: "Search sessions…", value: state.query, onChange: value => { state.query = value; renderList(); } }, { signal });
  const kindHandle = ctx.ui.mountSegmentedControl(kindSlot, {
    label: "Session kind", value: state.kind,
    options: [{ value: "all", label: "All" }, { value: "teach", label: "Teaching" }, { value: "practice", label: "Practice" }],
    onChange: value => { state.kind = value as HomeState["kind"]; kindHandle.update({ value }); renderList(); },
  }, { signal });
  const sortHandle = ctx.ui.mountSelect(sortSlot, {
    label: "Sort sessions", value: state.sort,
    options: [{ value: "recent", label: "Most recent" }, { value: "active", label: "Most time" }, { value: "accuracy", label: "Best accuracy" }, { value: "title", label: "Title" }],
    onChange: value => { state.sort = value as HomeState["sort"]; sortHandle.update({ value }); renderList(); },
  }, { signal });

  root.replaceChildren(
    h("header", { class: "lhd-header" }, h("div", {}, h("h1", { text: "Learning Dashboard" }), h("p", { class: "lhd-muted", text: "Everything you've learned in LearnHarness, in one place." }))),
    stats,
    h("div", { class: "lhd-grid-2" }, activityChart(overview.activity), review),
    h("section", { class: "lhd-sessions" },
      h("div", { class: "lhd-card-head" }, h("h2", { text: "Sessions" }), countLabel),
      controls, listSlot));
  renderList();
}
