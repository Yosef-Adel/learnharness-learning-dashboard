/** Small DOM + formatting helpers. All text goes through textContent (never innerHTML). */
import type { PluginButtonProps, PluginFrontendContext } from "learnharness-plugin-api";

type Child = Node | string | null | undefined | false;

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Record<string, unknown> = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === "class") element.className = String(value);
    else if (key === "text") element.textContent = String(value);
    else if (key.startsWith("on") && typeof value === "function") element.addEventListener(key.slice(2).toLowerCase(), value as EventListener);
    else if (key === "style" && typeof value === "object") Object.assign(element.style, value);
    else element.setAttribute(key, value === true ? "" : String(value));
  }
  for (const child of children) if (child !== null && child !== undefined && child !== false) element.append(child);
  return element;
}

/** Host-rendered Markdown, scoped to a signal; auto direction for RTL content. */
export function markdown(ctx: PluginFrontendContext, text: string, signal: AbortSignal, className = "lhd-md"): HTMLElement {
  const container = h("div", { class: className, dir: "auto" });
  ctx.ui.mountMarkdown(container, { text }, { signal });
  return container;
}

/** A <details> whose Markdown body mounts only when first opened. */
export function lazyDetails(ctx: PluginFrontendContext, summary: string, text: string, signal: AbortSignal, open = false): HTMLDetailsElement {
  const details = h("details", { class: "lhd-details" }, h("summary", { text: summary, dir: "auto" }));
  let mounted = false;
  const mount = () => {
    if (mounted || !details.open) return;
    mounted = true;
    details.append(markdown(ctx, text, signal));
  };
  details.addEventListener("toggle", mount);
  if (open) { details.open = true; mount(); }
  return details;
}

export function button(ctx: PluginFrontendContext, label: string, onClick: () => unknown, signal: AbortSignal, extra: Omit<Partial<PluginButtonProps>, "label" | "onClick"> = {}) {
  const slot = h("span", { class: "lhd-button" });
  const handle = ctx.ui.mountButton(slot, { label, onClick: async () => { await onClick(); }, ...extra }, { signal });
  return { element: slot, handle };
}

export function minutes(total: number): string {
  if (total < 60) return `${total}m`;
  const hours = Math.floor(total / 60);
  const rest = total % 60;
  return rest ? `${hours}h ${rest}m` : `${hours}h`;
}

export function relative(iso: string, now = Date.now()): string {
  const diff = now - Date.parse(iso);
  if (!Number.isFinite(diff)) return "";
  const minute = 60_000, hour = 60 * minute, day = 24 * hour;
  if (diff < minute) return "just now";
  if (diff < hour) return `${Math.floor(diff / minute)}m ago`;
  if (diff < day) return `${Math.floor(diff / hour)}h ago`;
  if (diff < 30 * day) return `${Math.floor(diff / day)}d ago`;
  return new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

export function compact(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(n);
}

export function percent(part: number, whole: number): number {
  return whole > 0 ? Math.round((part / whole) * 100) : 0;
}

export function progressBar(value: number, label: string): HTMLElement {
  const clamped = Math.max(0, Math.min(100, value));
  return h("div", { class: "lhd-progress", role: "progressbar", "aria-label": label, "aria-valuenow": clamped, "aria-valuemin": 0, "aria-valuemax": 100 },
    h("div", { class: "lhd-progress-fill", style: { width: `${clamped}%` } }));
}

export function errorBox(message: string): HTMLElement {
  return h("div", { class: "lhd-error", role: "alert", text: message });
}
