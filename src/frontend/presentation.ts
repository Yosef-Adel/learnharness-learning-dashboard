/** Slide-deck presentation of one session, inline or full-screen in a host surface. */
import type { PluginFrontendContext } from "learnharness-plugin-api";
import type { Slide } from "../shared/types.ts";
import { button, h, markdown } from "./dom.ts";

export interface DeckOptions {
  title: string;
  start: number;
  onIndex?: (index: number) => void;
  fullscreen?: boolean;
}

/** Index of the section-divider (or first) slide for each slide position. */
function sectionStarts(slides: readonly Slide[]): { options: { value: string; label: string }[]; startOf: (index: number) => number } {
  const options: { value: string; label: string }[] = [];
  const starts: number[] = [];
  let current = 0;
  slides.forEach((slide, index) => {
    if (index === 0 || slide.kind === "section" || (slide.kind !== "content" && slide.kind !== "question")) {
      current = index;
      options.push({ value: String(index), label: `${index + 1}. ${slide.kind === "section" ? slide.title : slide.title ?? slide.kind}`.slice(0, 90) });
    }
    starts.push(current);
  });
  return { options, startOf: index => starts[index] ?? 0 };
}

export function mountDeck(ctx: PluginFrontendContext, container: HTMLElement, slides: readonly Slide[], signal: AbortSignal, options: DeckOptions): void {
  let index = Math.max(0, Math.min(slides.length - 1, options.start));
  let slideScope: AbortController | null = null;
  const sections = sectionStarts(slides);

  const stage = h("div", { class: "lhd-slide-stage" });
  const counter = h("span", { class: "lhd-deck-counter", "aria-live": "polite" });
  const sectionSlot = h("div", { class: "lhd-deck-sections" });
  const root = h("div", { class: `lhd-deck${options.fullscreen ? " lhd-deck-full" : ""}`, tabindex: "0", "aria-roledescription": "slide deck", "aria-label": options.title });

  const prev = button(ctx, "Previous", () => go(index - 1), signal, { variant: "outline", size: "sm" });
  const next = button(ctx, "Next", () => go(index + 1), signal, { size: "sm" });
  const toolbar = h("div", { class: "lhd-deck-toolbar" }, prev.element, counter, next.element, sectionSlot);
  if (!options.fullscreen) {
    toolbar.append(button(ctx, "Present full screen", () => openFullscreen(ctx, slides, options.title, index, i => { go(i); }, signal), signal, { variant: "secondary", size: "sm" }).element);
  }
  const sectionSelect = ctx.ui.mountSelect(sectionSlot, {
    label: "Jump to section",
    value: "0",
    options: sections.options,
    onChange: value => go(Number(value)),
  }, { signal });

  root.append(toolbar, stage, h("div", { class: "lhd-deck-hint", text: "← → to move · Home/End for first/last" }));
  container.append(root);

  root.addEventListener("keydown", event => {
    const target = event.target as HTMLElement;
    if (target.closest("input, textarea, select, [contenteditable], [role='listbox'], [role='combobox']")) return;
    const moves: Record<string, () => number> = {
      ArrowRight: () => index + 1, ArrowDown: () => index + 1, PageDown: () => index + 1,
      ArrowLeft: () => index - 1, ArrowUp: () => index - 1, PageUp: () => index - 1,
      Home: () => 0, End: () => slides.length - 1,
    };
    const move = moves[event.key];
    if (!move || event.altKey || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    go(move());
  }, { signal });

  function go(target: number) {
    if (signal.aborted) return;
    index = Math.max(0, Math.min(slides.length - 1, target));
    render();
    options.onIndex?.(index);
  }

  function render() {
    slideScope?.abort();
    slideScope = new AbortController();
    const scope = AbortSignal.any([signal, slideScope.signal]);
    const slide = slides[index];
    stage.replaceChildren();
    counter.textContent = `${index + 1} / ${slides.length}`;
    prev.handle.update({ disabled: index === 0 });
    next.handle.update({ disabled: index === slides.length - 1 });
    sectionSelect.update({ value: String(sections.startOf(index)) });
    if (!slide) return;

    const card = h("article", { class: `lhd-slide lhd-slide-${slide.kind}`, dir: "auto" });
    if (slide.section && slide.kind !== "section") card.append(h("div", { class: "lhd-slide-eyebrow", text: slide.section }));
    if (slide.title) card.append(h(slide.kind === "title" || slide.kind === "section" ? "h1" : "h2", { class: "lhd-slide-heading", text: slide.title }));
    if (slide.markdown) card.append(markdown(ctx, slide.markdown, scope, "lhd-md lhd-slide-body"));
    if (slide.reveal) {
      const revealSlot = h("div", { class: "lhd-slide-reveal" });
      const reveal = button(ctx, "Reveal reference answer", () => {
        reveal.element.remove();
        revealSlot.append(markdown(ctx, slide.reveal!, scope, "lhd-md lhd-reveal-body"));
      }, scope, { variant: "outline", size: "sm" });
      revealSlot.append(reveal.element);
      card.append(revealSlot);
    }
    stage.append(card);
    stage.scrollTop = 0;
  }

  render();
  if (options.fullscreen) requestAnimationFrame(() => { if (!signal.aborted) root.focus(); });
}

function openFullscreen(ctx: PluginFrontendContext, slides: readonly Slide[], title: string, start: number, onClose: (index: number) => void, signal: AbortSignal) {
  let last = start;
  let closed = false;
  const finish = () => { if (!closed) { closed = true; onClose(last); } };
  const surface = ctx.ui.openSurface({
    title: `${title} — presentation`,
    background: "opaque",
    content: (container, contentSignal) => {
      container.classList.add("lhd-surface");
      // Explicit dispose() does not run onClose, so report the position ourselves.
      const close = button(ctx, "Exit presentation", () => { finish(); surface.dispose(); }, contentSignal, { variant: "ghost", size: "sm" });
      container.append(h("div", { class: "lhd-surface-bar" }, h("strong", { text: title, dir: "auto" }), close.element));
      mountDeck(ctx, container, slides, contentSignal, { title, start, fullscreen: true, onIndex: i => { last = i; } });
      return () => container.replaceChildren();
    },
    onClose: finish,
  }, { signal });
}
