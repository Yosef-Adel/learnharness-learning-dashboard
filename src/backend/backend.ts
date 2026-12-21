/** Backend: read-only analysis of ctx.learning records, the opt-in AI cheat-sheet and learning paths. */
import * as fs from "node:fs";
import path from "node:path";
import type { ChatListItem, PluginBackendContext } from "learnharness-plugin-api";
import { analyzeSession, buildOverview, conceptsByChat } from "../shared/analyze.ts";
import { registerPaths } from "./paths.ts";
import { CHEAT_SHEET_SYSTEM, cheatSheetPrompt } from "../shared/cheatsheet.ts";
import type { CheatSheet, CheatSheetState, Concept, ModelChoice, QuestionItem, SessionDetail, SessionSummary } from "../shared/types.ts";

const ID = /^[A-Za-z0-9_-]{1,128}$/;
const SETTINGS_VERSION = 1;

function validId(input: unknown): string {
  const id = typeof input === "object" && input !== null ? (input as { id?: unknown }).id : undefined;
  if (typeof id !== "string" || !ID.test(id)) throw new Error("A valid session id is required.");
  return id;
}

function writeJsonAtomic(file: string, value: unknown) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify(value, null, 2));
  fs.renameSync(temporary, file);
}

function readJson<T>(file: string): T | null {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8")) as T;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

export function activate(ctx: PluginBackendContext) {
  const cache = new Map<string, { key: string; summary: SessionSummary; detail: SessionDetail }>();
  const generating = new Set<string>();
  const settingsFile = path.join(ctx.dataDirectory, "settings.json");
  const doneFile = path.join(ctx.dataDirectory, "done.json");
  const readDone = (): Record<string, string> => readJson<{ version?: number; done?: Record<string, string> }>(doneFile)?.done ?? {};
  const sheetFile = (id: string) => path.join(ctx.dataDirectory, "cheatsheets", `${id}.json`);

  const readModel = (): ModelChoice | null => {
    const settings = readJson<{ version?: number; model?: ModelChoice }>(settingsFile);
    if (settings?.version && settings.version > SETTINGS_VERSION) throw new Error("Plugin settings were written by a newer version of Learning Dashboard.");
    const model = settings?.model;
    return model && typeof model.provider === "string" && typeof model.id === "string" ? { provider: model.provider, id: model.id } : null;
  };

  const paths = registerPaths(ctx, readModel);

  const concepts = (): Map<string, Concept[]> => {
    try {
      return conceptsByChat(ctx.learning.graph().propositions);
    } catch {
      return new Map();
    }
  };

  const analyze = (item: ChatListItem, byChat: Map<string, Concept[]>) => {
    const own = byChat.get(item.id) ?? [];
    const key = `${item.updatedAt}|${own.length}|${item.busy}|${item.pendingQuestion}|${item.phase}`;
    const hit = cache.get(item.id);
    if (hit && hit.key === key) return hit;
    const record = ctx.learning.getSession(item.id);
    if (!record) return null;
    const result = { key, ...analyzeSession(record, own, item) };
    cache.set(item.id, result);
    return result;
  };

  ctx.handle("overview", () => {
    const byChat = concepts();
    const summaries: SessionSummary[] = [];
    const questions = new Map<string, QuestionItem[]>();
    const live = new Set<string>();
    const done = readDone();
    for (const item of ctx.learning.listSessions()) {
      live.add(item.id);
      try {
        const result = analyze(item, byChat);
        if (!result) continue;
        summaries.push({ ...result.summary, doneAt: done[item.id] ?? null });
        questions.set(item.id, result.detail.questions);
      } catch (error) {
        console.warn(`[learning-dashboard] Skipping session ${item.id}: ${(error as Error).message}`);
      }
    }
    for (const id of cache.keys()) if (!live.has(id)) cache.delete(id);
    const total = new Set([...byChat.values()].flat().map(concept => concept.id)).size;
    return buildOverview(summaries, questions, total);
  });

  ctx.handle("session.setDone", input => {
    const id = validId(input);
    const done = readDone();
    if ((input as { done?: unknown }).done === false) delete done[id];
    else done[id] = new Date().toISOString();
    writeJsonAtomic(doneFile, { version: 1, done });
    ctx.events.emit("changed", {});
    return { doneAt: done[id] ?? null };
  });

  ctx.handle("session", input => {
    const id = validId(input);
    const item = ctx.learning.listSessions().find(session => session.id === id);
    if (!item) throw new Error("That session no longer exists.");
    const result = analyze(item, concepts());
    if (!result) throw new Error("That session no longer exists.");
    return { ...result.detail, pathLink: paths.linkFor(id) };
  });

  const sheetState = (id: string): CheatSheetState => ({ sheet: readJson<CheatSheet>(sheetFile(id)), model: readModel(), generating: generating.has(id) });

  ctx.handle("settings.get", () => ({ model: readModel() }));

  ctx.handle("cheatsheet.get", input => sheetState(validId(input)));

  ctx.handle("cheatsheet.setModel", input => {
    const model = typeof input === "object" && input !== null ? (input as { model?: unknown }).model : undefined;
    if (!model || typeof (model as ModelChoice).provider !== "string" || typeof (model as ModelChoice).id !== "string") throw new Error("A model choice is required.");
    readModel();
    writeJsonAtomic(settingsFile, { version: SETTINGS_VERSION, model: { provider: (model as ModelChoice).provider, id: (model as ModelChoice).id } });
    return readModel();
  });

  ctx.handle("cheatsheet.delete", input => {
    const id = validId(input);
    fs.rmSync(sheetFile(id), { force: true });
    return sheetState(id);
  });

  ctx.handle("cheatsheet.generate", input => {
    const id = validId(input);
    if (generating.has(id)) return sheetState(id);
    const model = readModel();
    if (!model) throw new Error("Choose a model for cheat-sheets first.");
    const item = ctx.learning.listSessions().find(session => session.id === id);
    const result = item ? analyze(item, concepts()) : null;
    if (!item || !result) throw new Error("That session no longer exists.");

    generating.add(id);
    const prompt = cheatSheetPrompt(result.detail);
    void (async () => {
      let error: string | null = null;
      try {
        const message = await ctx.inference.complete({
          model,
          purpose: "user",
          signal: ctx.signal,
          context: { systemPrompt: CHEAT_SHEET_SYSTEM, messages: [{ role: "user", content: prompt, timestamp: Date.now() }] },
        });
        const text = message.content.filter(part => part.type === "text").map(part => (part as { text: string }).text).join("\n").trim();
        if (message.stopReason === "error" || message.stopReason === "aborted") throw new Error(message.errorMessage || `The model request ended (${message.stopReason}).`);
        if (!text) throw new Error("The model returned no text.");
        if (ctx.signal.aborted) return;
        writeJsonAtomic(sheetFile(id), {
          markdown: text,
          generatedAt: new Date().toISOString(),
          sessionUpdatedAt: item.updatedAt,
          model: `${model.provider}:${model.id}`,
        } satisfies CheatSheet);
      } catch (caught) {
        error = (caught as Error).message || String(caught);
      } finally {
        generating.delete(id);
        if (!ctx.signal.aborted) ctx.events.emit("cheatsheet", { id, error });
      }
    })();
    return sheetState(id);
  });

  // Tell open dashboards to refresh when sessions change.
  let timer: ReturnType<typeof setTimeout> | undefined;
  const unsubscribe = ctx.events.on(event => {
    if (event.type !== "chats-changed" && event.type !== "turn-settled" && event.type !== "record-changed") return;
    clearTimeout(timer);
    timer = setTimeout(() => { if (!ctx.signal.aborted) ctx.events.emit("changed", {}); }, 1500);
  });
  ctx.cleanup(() => { clearTimeout(timer); unsubscribe(); });
}
