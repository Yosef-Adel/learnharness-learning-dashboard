/** Learning Dashboard frontend: one plugin view that routes between the home page and a session page. */
import type { PluginFrontendContext } from "learnharness-plugin-api";
import type { ModelChoice, Overview, SessionDetail } from "../shared/types.ts";
import { type HomeState, renderHome } from "./dashboard.ts";
import { errorBox, h } from "./dom.ts";
import { renderSession, type SessionTab, type SessionViewState } from "./session.ts";

const VIEW_ID = "dashboard";

type Route = { page: "home" } | { page: "session"; id: string };

export function activate(ctx: PluginFrontendContext): () => void {
  // Navigation state survives leaving and re-entering the view within this window.
  let route: Route = { page: "home" };
  const home: HomeState = { query: "", sort: "recent", kind: "all", showAllReview: false };
  const sessionStates = new Map<string, SessionViewState>();
  const sessionState = (id: string): SessionViewState => {
    let state = sessionStates.get(id);
    if (!state) sessionStates.set(id, state = { tab: "overview", slide: 0, qaFilter: "all", conceptQuery: "" });
    return state;
  };
  const cheatSheetListeners = new Set<(id: string, error: string | null) => void>();
  let refreshMounted: (() => void) | null = null;

  ctx.onNotification(event => {
    if (event.topic === "changed") refreshMounted?.();
    if (event.topic === "cheatsheet") {
      const data = (event.data ?? {}) as { id?: string; error?: string | null };
      if (typeof data.id === "string") for (const listener of cheatSheetListeners) listener(data.id, data.error ?? null);
    }
  });
  ctx.onResync(() => refreshMounted?.());

  const openSessionPage = (id: string, tab?: SessionTab) => {
    route = { page: "session", id };
    if (tab) sessionState(id).tab = tab;
    refreshMounted?.();
  };

  ctx.registerView({
    id: VIEW_ID,
    name: "Learning Dashboard",
    mount(container, signal) {
      const root = h("div", { class: "lhd-root" });
      container.append(root);
      let renderScope: AbortController | null = null;
      let loadToken = 0;
      let lastRoute = "";
      let lastSignature = "";

      const load = async () => {
        const token = ++loadToken;
        const current = route;
        const key = current.page === "home" ? "home" : `session:${current.id}`;
        const firstLoad = key !== lastRoute;
        if (firstLoad) root.replaceChildren(h("div", { class: "lhd-loading", text: "Loading your learning…" }));
        try {
          const data = current.page === "home"
            ? await ctx.call<Overview>("overview")
            : await ctx.call<SessionDetail>("session", { id: current.id });
          if (signal.aborted || token !== loadToken) return;
          // Background refreshes fire for any session; only re-render when this page's data changed.
          const signature = JSON.stringify(data);
          if (!firstLoad && signature === lastSignature) return;
          // Don't yank a live presentation from under the learner.
          if (!firstLoad && current.page === "session" && sessionState(current.id).tab === "presentation") return;
          lastSignature = signature;
          renderScope?.abort();
          renderScope = new AbortController();
          const scope = AbortSignal.any([signal, renderScope.signal]);
          lastRoute = key;
          const scrollTop = firstLoad ? 0 : container.scrollTop;
          if (current.page === "home") {
            renderHome(ctx, root, data as Overview, home, { openSession: (id, tab) => openSessionPage(id, tab as SessionTab | undefined) }, scope);
          } else {
            const id = current.id;
            renderSession(ctx, root, data as SessionDetail, sessionState(id), {
              back: () => { route = { page: "home" }; void load(); },
              onCheatSheet: listener => {
                const wrapped = (eventId: string, error: string | null) => { if (eventId === id) listener(error); };
                cheatSheetListeners.add(wrapped);
                return () => cheatSheetListeners.delete(wrapped);
              },
            }, scope);
          }
          container.scrollTop = scrollTop;
        } catch (error) {
          if (signal.aborted || token !== loadToken) return;
          if (current.page === "session") {
            root.replaceChildren(errorBox((error as Error).message), h("button", { type: "button", class: "lhd-text-button", text: "← Back to all topics", onclick: () => { route = { page: "home" }; void load(); } }));
          } else root.replaceChildren(errorBox((error as Error).message));
          lastRoute = "";
          lastSignature = "";
        }
      };

      refreshMounted = () => { void load(); };
      signal.addEventListener("abort", () => { refreshMounted = null; renderScope?.abort(); }, { once: true });
      void load();
      return () => root.remove();
    },
  });

  ctx.registerAction({ id: "open", name: "Learning Dashboard", run: () => { route = { page: "home" }; ctx.app.openView(VIEW_ID); refreshMounted?.(); } });
  ctx.placeAction({ id: "open-sidebar", actionId: "open", location: "sidebar" });
  ctx.placeAction({ id: "open-graph", actionId: "open", location: "graph" });

  ctx.registerAction({
    id: "open-session",
    name: "Open in Learning Dashboard",
    run: context => {
      if (context.surface !== "session") return;
      route = { page: "session", id: context.sessionId };
      ctx.app.openView(VIEW_ID);
      refreshMounted?.();
    },
  });
  ctx.placeAction({ id: "open-session-top-bar", actionId: "open-session", location: "top-bar", sessions: ["teaching", "practice"], iconOnly: true });

  ctx.registerSettings((container, signal) => {
    const slot = h("div");
    const status = h("p", { class: "lhd-muted lhd-small" });
    container.append(h("div", { class: "lhd-settings" },
      h("h3", { text: "Cheat-sheet model" }),
      h("p", { class: "lhd-muted lhd-small", text: "Used only when you press Generate on a session's Cheat-sheet tab. Nothing is sent to a model otherwise." }),
      slot, status));
    let picker: ReturnType<typeof ctx.ui.mountModelPicker> | null = null;
    const show = (model: ModelChoice | null) => {
      if (signal.aborted) return;
      const props = {
        value: model ?? undefined,
        onChange: async (value: ModelChoice) => {
          const saved = await ctx.call<ModelChoice | null>("cheatsheet.setModel", { model: value });
          picker?.update({ value: saved ?? undefined });
          status.textContent = "Saved.";
        },
      };
      if (picker) picker.update(props);
      else picker = ctx.ui.mountModelPicker(slot, props, { signal });
    };
    ctx.call<{ model: ModelChoice | null }>("settings.get").then(state => show(state.model), error => {
      status.textContent = (error as Error).message;
      show(null);
    });
  });

  return () => { refreshMounted = null; cheatSheetListeners.clear(); };
}
