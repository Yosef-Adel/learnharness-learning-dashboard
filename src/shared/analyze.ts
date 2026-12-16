/**
 * Pure analysis of saved LearnHarness sessions into dashboard data.
 *
 * Input is the native ChatRecord read through ctx.learning (treated defensively:
 * records evolve, so every field is optional here). No I/O, no model calls.
 */
import type { ChatRecord } from "learnharness-plugin-api";
import type {
  ActivityDay, LessonSegment, Overview, PlanNodeInsight, QuestionItem, ReadingBrief,
  SessionDetail, SessionSummary, SideThread, Slide, Concept,
} from "./types.ts";

/** Gaps longer than this between consecutive messages are treated as breaks. */
export const ACTIVE_GAP_MS = 10 * 60 * 1000;
/** Prose longer than this is split into several slides at its headings. */
const SLIDE_SPLIT_CHARS = 1400;

const QUESTION_TOOLS = new Set(["explain", "recall", "quiz", "ask_user_question", "coding_question", "chess_move_probe"]);

type AnyRecord = Record<string, unknown>;
type Msg = AnyRecord & { role?: string; timestamp?: number; id?: string; content?: unknown };

const isObject = (value: unknown): value is AnyRecord => typeof value === "object" && value !== null && !Array.isArray(value);
const str = (value: unknown): string | null => (typeof value === "string" && value.trim() ? value : null);
const num = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : null);

export interface SessionMeta {
  busy?: boolean;
  pendingQuestion?: boolean;
  pendingProblem?: boolean;
  phase?: string;
}

/** Propositions in the knowledge graph, keyed by the chats that produced them. */
export function conceptsByChat(propositions: readonly unknown[]): Map<string, Concept[]> {
  const result = new Map<string, Concept[]>();
  for (const node of propositions) {
    if (!isObject(node)) continue;
    const name = str(node.name);
    const statement = str(node.statement);
    if (!name || !statement || !Array.isArray(node.provenance)) continue;
    const chats = new Set<string>();
    for (const point of node.provenance) if (isObject(point) && typeof point.chatId === "string") chats.add(point.chatId);
    const concept: Concept = { id: String(node.id ?? name), name, statement, createdAt: str(node.createdAt) };
    for (const chatId of chats) {
      const list = result.get(chatId) ?? [];
      list.push(concept);
      result.set(chatId, list);
    }
  }
  return result;
}

function dayKey(ms: number): string {
  const date = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function userText(message: Msg): string {
  if (typeof message.content === "string") return message.content;
  if (Array.isArray(message.content)) {
    return message.content.map(part => (isObject(part) && typeof part.text === "string" ? part.text : "")).join("\n");
  }
  return "";
}

/** Paths the learner attached as `/absolute/path` code spans in their own messages. */
function attachedPaths(text: string): string[] {
  const found: string[] = [];
  for (const match of text.matchAll(/`(\/[^`\n]+)`/g)) if (match[1]) found.push(match[1]);
  return found;
}

function optionList(value: unknown): { index: number; label: string }[] {
  if (!Array.isArray(value)) return [];
  const options: { index: number; label: string }[] = [];
  value.forEach((option, position) => {
    if (isObject(option) && typeof option.label === "string") options.push({ index: num(option.index) ?? position + 1, label: option.label });
    else if (typeof option === "string") options.push({ index: position + 1, label: option });
  });
  return options;
}

function answerLabels(details: AnyRecord): string[] {
  if (!Array.isArray(details.answers)) return [];
  return details.answers.map(answer => (isObject(answer) ? str(answer.label) : str(answer))).filter((label): label is string => !!label);
}

function learnerAnswer(tool: string, details: AnyRecord): string | null {
  if (details.kind === "plugin-question") {
    const answer = details.answer;
    const text = typeof answer === "string" ? answer : answer === undefined ? null : JSON.stringify(answer);
    if (!text) return null;
    const thinking = str(details.thinking);
    const block = tool === "coding_question" ? "```\n" + text.replace(/\n+$/, "") + "\n```" : text;
    return thinking ? `${block}\n\n*Thinking:* ${thinking}` : block;
  }
  const parts: string[] = [];
  const labels = answerLabels(details);
  if (labels.length) parts.push(labels.map(label => `- ${label}`).join("\n"));
  const text = str(details.text);
  if (text) parts.push(text);
  const other = str(details.other);
  if (other) parts.push(`*Other:* ${other}`);
  const thinking = str(details.thinking);
  if (thinking) parts.push(`*Thinking:* ${thinking}`);
  return parts.length ? parts.join("\n\n") : null;
}

function quizReference(args: AnyRecord, details: AnyRecord): string | null {
  const options = optionList(details.options).length ? optionList(details.options) : optionList(args.options);
  const indices = Array.isArray(details.correctIndices) ? details.correctIndices.filter((n): n is number => typeof n === "number") : [];
  const labels = indices.map(index => options.find(option => option.index === index)?.label).filter((label): label is string => !!label);
  if (labels.length) return labels.map(label => `- ${label}`).join("\n");
  return str(args.correctAnswer);
}

function pluginGradingCorrect(details: AnyRecord): boolean | null {
  const grading = details.grading;
  if (!isObject(grading) || !isObject(grading.result)) return null;
  const status = grading.result.status;
  if (status === "passed" || status === "pass" || status === "correct") return true;
  if (status === "failed" || status === "fail" || status === "incorrect") return false;
  return null;
}

interface ParsedSession {
  questions: QuestionItem[];
  segments: LessonSegment[];
  goal: string | null;
  strands: { strand: string; assessment: string }[];
  notes: string | null;
  briefs: ReadingBrief[];
  sources: string[];
  timestamps: number[];
  learnerMessages: number;
}

/** Walk the native transcript once, pairing tool calls with their results. */
function parse(record: ChatRecord): ParsedSession {
  const messages = (Array.isArray(record.messages) ? record.messages : []) as unknown as Msg[];
  const results = new Map<string, Msg>();
  for (const message of messages) {
    if (message.role === "toolResult" && typeof message.toolCallId === "string") results.set(message.toolCallId, message);
  }

  const questions: QuestionItem[] = [];
  const segments: LessonSegment[] = [];
  const briefs: ReadingBrief[] = [];
  const sources = new Set<string>();
  const timestamps: number[] = [];
  let goal: string | null = null;
  let strands: { strand: string; assessment: string }[] = [];
  let notes: string | null = null;
  let learnerMessages = 0;
  let probeDone = false;
  let pendingProse: LessonSegment["items"] = [];
  let currentNode: string | null = null;

  const segmentFor = (nodeId: string | null): LessonSegment => {
    const last = segments[segments.length - 1];
    if (last && last.nodeId === nodeId) return last;
    const segment: LessonSegment = { nodeId, items: [] };
    segments.push(segment);
    return segment;
  };
  const flushInto = (nodeId: string | null) => {
    if (!pendingProse.length) return;
    segmentFor(nodeId).items.push(...pendingProse);
    pendingProse = [];
  };

  for (const message of messages) {
    const at = num(message.timestamp);
    if (at !== null) timestamps.push(at);

    if (message.role === "user") {
      learnerMessages++;
      for (const path of attachedPaths(userText(message))) sources.add(path);
      continue;
    }

    if (message.role === "custom") {
      const type = message.customType;
      const details = isObject(message.details) ? message.details : {};
      if (type === "compaction" && typeof message.content === "string") {
        notes = message.content.replace(/^\[SESSION HISTORY COMPACTED\][^\n]*\n*/, "").trim() || notes;
      } else if (type === "subagent-steer" && isObject(details.result) && str(details.result.brief)) {
        briefs.push({ kind: str(details.kind) ?? "brief", brief: String(details.result.brief), at });
      }
      continue;
    }

    if (message.role !== "assistant" || !Array.isArray(message.content)) continue;
    for (const part of message.content) {
      if (!isObject(part)) continue;
      if (part.type === "text" && str(part.text) && probeDone) {
        pendingProse.push({ kind: "prose", id: `${message.id ?? at}-${pendingProse.length}`, markdown: String(part.text), at });
        continue;
      }
      if (part.type !== "toolCall" || typeof part.name !== "string") continue;
      const name = part.name;
      const args = isObject(part.arguments) ? part.arguments : {};
      const id = typeof part.id === "string" ? part.id : `${message.id}-${name}`;

      if (name === "probe_done") {
        probeDone = true;
        const assessment = isObject(args.assessment) ? args.assessment : {};
        goal = str(assessment.summary) ?? goal;
        if (Array.isArray(assessment.strands)) {
          strands = assessment.strands
            .filter(isObject)
            .map(item => ({ strand: str(item.strand) ?? "", assessment: str(item.assessment) ?? "" }))
            .filter(item => item.strand || item.assessment);
        }
        continue;
      }
      if (name === "send_to_user") {
        const markdown = str(args.message);
        if (markdown && probeDone) pendingProse.push({ kind: "prose", id, markdown, at });
        continue;
      }
      if ((name === "pdf" || name === "read") && str(args.path)) sources.add(String(args.path));
      if (!QUESTION_TOOLS.has(name)) continue;

      const result = results.get(id);
      const details = result && isObject(result.details) ? result.details : {};
      const answeredAt = str(details.answeredAt);
      const dismissed = details.dismissed === true;
      const nodeId = str(args.nodeId);
      const isQuiz = name === "quiz";
      const question: QuestionItem = {
        id,
        tool: name,
        stage: probeDone ? "lesson" : "diagnostic",
        nodeId,
        type: str(args.type) ?? str(details.questionType),
        question: str(args.question) ?? str(details.questionText) ?? "",
        options: optionList(details.options).length ? optionList(details.options) : optionList(args.options),
        answer: answeredAt || details.kind ? learnerAnswer(name, details) : null,
        reference: isQuiz ? quizReference(args, details) : str(args.correctAnswer) ?? str(details.committed),
        explanation: str(details.explanation) ?? str(args.explanation),
        correct: isQuiz && typeof details.correct === "boolean" ? details.correct : details.kind === "plugin-question" ? pluginGradingCorrect(details) : null,
        confidence: num(details.confidence),
        dontKnow: details.dontKnow === true,
        dismissed,
        answered: !!answeredAt && !dismissed,
        answeredAt,
        at,
      };
      questions.push(question);

      if (probeDone) {
        const target = nodeId ?? currentNode;
        flushInto(target);
        segmentFor(target).items.push({ kind: "question", question });
        if (nodeId) currentNode = nodeId;
      }
    }
  }
  flushInto(currentNode);

  return { questions, segments, goal, strands, notes, briefs, sources: [...sources], timestamps, learnerMessages };
}

function activeMinutes(timestamps: readonly number[]): number {
  const sorted = [...timestamps].sort((a, b) => a - b);
  let total = 0;
  for (let i = 1; i < sorted.length; i++) {
    const gap = sorted[i]! - sorted[i - 1]!;
    if (gap > 0 && gap <= ACTIVE_GAP_MS) total += gap;
  }
  return Math.round(total / 60000);
}

function tokenTotals(record: ChatRecord): { input: number; output: number } {
  let input = 0;
  let output = 0;
  const add = (steps: unknown) => {
    if (!Array.isArray(steps)) return;
    for (const step of steps) {
      if (!isObject(step)) continue;
      input += (num(step.inputTokens) ?? 0) + (num(step.cacheReadTokens) ?? 0) + (num(step.cacheWriteTokens) ?? 0);
      output += num(step.outputTokens) ?? 0;
    }
  };
  for (const turn of record.turns ?? []) add((turn as unknown as AnyRecord).steps);
  for (const run of record.extractions ?? []) {
    const stages = (run as unknown as AnyRecord).stages;
    if (isObject(stages)) for (const stage of Object.values(stages)) if (isObject(stage)) add(stage.steps);
  }
  return { input, output };
}

function planInsight(record: ChatRecord, questions: readonly QuestionItem[]): PlanNodeInsight[] {
  const nodes = Array.isArray(record.tree?.nodes) ? record.tree!.nodes : [];
  const tagged = questions.filter(q => q.stage === "lesson" && q.nodeId);
  const current = tagged.length ? tagged[tagged.length - 1]!.nodeId : null;
  return nodes.map(node => {
    const own = tagged.filter(q => q.nodeId === node.id);
    const graded = own.filter(q => q.correct !== null);
    return {
      id: node.id,
      title: node.title,
      summary: node.summary ?? null,
      status: node.id === current ? "current" : own.length ? "visited" : "upcoming",
      questions: own.length,
      answered: own.filter(q => q.answered).length,
      correct: graded.filter(q => q.correct).length,
      graded: graded.length,
    };
  });
}

function summarize(record: ChatRecord, parsed: ParsedSession, plan: PlanNodeInsight[], concepts: number, meta: SessionMeta): SessionSummary {
  const lesson = parsed.questions.filter(q => q.stage === "lesson");
  const graded = parsed.questions.filter(q => q.correct !== null && q.answered);
  const days = new Set(parsed.timestamps.map(dayKey));
  const model = record.settings?.model ? `${record.settings.model.provider}:${record.settings.model.id}` : (record.turns?.at(-1)?.model ?? null);
  return {
    id: record.id,
    title: record.title || "Untitled session",
    kind: record.kind ?? "teach",
    phase: meta.phase ?? (plan.length ? "teach" : parsed.goal ? "plan" : "probe"),
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    busy: meta.busy ?? false,
    pendingQuestion: meta.pendingQuestion ?? false,
    pendingProblem: meta.pendingProblem ?? false,
    learnerMessages: parsed.learnerMessages,
    questions: {
      total: lesson.length,
      answered: lesson.filter(q => q.answered).length,
      diagnostic: parsed.questions.length - lesson.length,
      graded: graded.length,
      correct: graded.filter(q => q.correct).length,
      dontKnow: parsed.questions.filter(q => q.dontKnow).length,
    },
    plan: {
      total: plan.length,
      visited: plan.filter(node => node.status !== "upcoming").length,
      current: plan.find(node => node.status === "current")?.title ?? null,
    },
    concepts,
    sideQuestions: (record.sideChats ?? []).reduce((sum, thread) => sum + thread.messages.filter(m => m.role === "user").length, 0),
    sources: parsed.sources.length,
    activeMinutes: activeMinutes(parsed.timestamps),
    activeDays: [...days].sort(),
    tokens: tokenTotals(record),
    model,
  };
}

function sideThreads(record: ChatRecord): SideThread[] {
  return (record.sideChats ?? []).map(thread => ({
    id: thread.id,
    quote: thread.anchor?.blockText ?? "",
    createdAt: thread.createdAt,
    messages: thread.messages.map(m => ({ role: m.role, text: m.text, at: m.at })),
  })).filter(thread => thread.messages.length);
}

/** Split long prose into slides at its level-2/3 headings, keeping code fences intact. */
export function splitProse(markdown: string): { title: string | null; markdown: string }[] {
  const text = markdown.trim();
  if (text.length <= SLIDE_SPLIT_CHARS) return [titled(text)];
  const chunks: string[] = [];
  let current: string[] = [];
  let inFence = false;
  for (const line of text.split("\n")) {
    if (/^\s*(```|~~~)/.test(line)) inFence = !inFence;
    if (!inFence && /^#{1,3}\s/.test(line) && current.join("\n").trim()) {
      chunks.push(current.join("\n").trim());
      current = [];
    }
    current.push(line);
  }
  if (current.join("\n").trim()) chunks.push(current.join("\n").trim());
  // Merge very small fragments into their neighbour so slides stay meaningful.
  const merged: string[] = [];
  for (const chunk of chunks) {
    const last = merged[merged.length - 1];
    if (last !== undefined && (last.length < 300 || chunk.length < 200) && last.length + chunk.length < SLIDE_SPLIT_CHARS * 1.5) merged[merged.length - 1] = `${last}\n\n${chunk}`;
    else merged.push(chunk);
  }
  return merged.map(titled);
}

/** Promote a leading heading to the slide title (removing it from the body so it isn't shown twice). */
function titled(chunk: string): { title: string | null; markdown: string } {
  const match = /^#{1,4}\s+(.+)\n*/.exec(chunk);
  if (!match) return { title: null, markdown: chunk };
  return { title: match[1]!.replace(/[*_`]/g, "").trim(), markdown: chunk.slice(match[0].length).trim() };
}

function questionMarkdown(q: QuestionItem): string {
  const parts = [q.question];
  if (q.options.length && q.tool !== "ask_user_question") parts.push(q.options.map(option => `${option.index}. ${option.label}`).join("\n"));
  parts.push(q.answer ? `**Your answer**\n\n${q.answer.split("\n").map(line => `> ${line}`).join("\n")}` : q.dontKnow ? "**Your answer:** *I don't know*" : "*Not answered yet.*");
  return parts.join("\n\n");
}

function revealMarkdown(q: QuestionItem): string | null {
  const parts: string[] = [];
  if (q.reference) parts.push(`**Reference answer**\n\n${q.reference}`);
  if (q.explanation) parts.push(q.explanation);
  return parts.length ? parts.join("\n\n") : null;
}

/** Build the slide deck: title, goal, plan, lesson sections, review, concepts, wrap-up. */
export function buildSlides(summary: SessionSummary, detail: Omit<SessionDetail, "slides" | "summary">): Slide[] {
  const slides: Slide[] = [];
  const titles = new Map(detail.plan.map(node => [node.id, node.title]));
  const created = new Date(summary.createdAt).toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" });
  slides.push({
    kind: "title",
    title: summary.title,
    markdown: `${summary.kind === "practice" ? "Practice" : "Teaching"} session · started ${created}\n\n` +
      `**${summary.plan.total ? `${summary.plan.visited}/${summary.plan.total} plan steps` : "No plan yet"}** · ` +
      `**${summary.questions.answered}** questions answered · **${summary.concepts}** concepts · **${summary.activeMinutes}** active minutes`,
  });
  if (detail.goal) slides.push({ kind: "goal", title: "Goal & starting point", markdown: detail.goal });
  if (detail.plan.length) {
    const mark = (status: string) => (status === "current" ? "▶" : status === "visited" ? "✓" : "○");
    slides.push({
      kind: "plan",
      title: "The plan",
      markdown: detail.plan.map((node, i) => `${mark(node.status)} **${i + 1}. ${node.title}**${node.summary ? ` — ${node.summary}` : ""}`).join("\n\n"),
    });
  }
  for (const segment of detail.segments) {
    const section = segment.nodeId ? titles.get(segment.nodeId) ?? segment.nodeId : "Introduction";
    slides.push({ kind: "section", title: section, markdown: "", section });
    for (const item of segment.items) {
      if (item.kind === "prose") {
        for (const piece of splitProse(item.markdown)) slides.push({ kind: "content", title: piece.title, markdown: piece.markdown, section });
      } else {
        const q = item.question;
        slides.push({
          kind: "question",
          title: q.correct === true ? "Check · correct" : q.correct === false ? "Check · missed" : "Check",
          markdown: questionMarkdown(q),
          reveal: revealMarkdown(q),
          section,
        });
      }
    }
  }
  const missed = detail.questions.filter(q => q.correct === false || q.dontKnow);
  if (missed.length) {
    slides.push({
      kind: "review",
      title: "Worth reviewing",
      markdown: missed.slice(0, 12).map(q => `- ${q.question.split("\n")[0]!.slice(0, 220)}${q.dontKnow ? " *(you said “I don't know”)*" : ""}`).join("\n"),
    });
  }
  if (detail.concepts.length) {
    slides.push({
      kind: "concepts",
      title: `Key concepts (${detail.concepts.length})`,
      markdown: detail.concepts.slice(0, 14).map(c => `- **${c.name}** — ${c.statement}`).join("\n"),
    });
  }
  slides.push({
    kind: "end",
    title: "Where you are",
    markdown: [
      summary.plan.current ? `**Current step:** ${summary.plan.current}` : null,
      summary.plan.total ? `**Progress:** ${summary.plan.visited} of ${summary.plan.total} plan steps reached` : null,
      summary.questions.graded ? `**Quiz accuracy:** ${summary.questions.correct}/${summary.questions.graded}` : null,
      summary.pendingQuestion ? "A question is waiting for your answer in this session." : null,
    ].filter(Boolean).join("\n\n") || "Keep going!",
  });
  return slides;
}

/** Full analysis of one session. */
export function analyzeSession(record: ChatRecord, concepts: readonly Concept[] = [], meta: SessionMeta = {}): { summary: SessionSummary; detail: SessionDetail } {
  const parsed = parse(record);
  const plan = planInsight(record, parsed.questions);
  const summary = summarize(record, parsed, plan, concepts.length, meta);
  const base = {
    goal: parsed.goal,
    strands: parsed.strands,
    plan,
    segments: parsed.segments,
    questions: parsed.questions,
    concepts: [...concepts],
    notes: parsed.notes,
    briefs: parsed.briefs,
    sources: parsed.sources,
    sideThreads: sideThreads(record),
  };
  return { summary, detail: { ...base, summary, slides: buildSlides(summary, base) } };
}

/** Aggregate every session into the dashboard overview. */
export function buildOverview(summaries: readonly SessionSummary[], questionsByChat: ReadonlyMap<string, readonly QuestionItem[]>, totalConcepts: number, now = Date.now()): Overview {
  const days = new Map<string, ActivityDay>();
  const bump = (key: string, field: "answers" | "sessions") => {
    const day = days.get(key) ?? { day: key, answers: 0, sessions: 0 };
    day[field]++;
    days.set(key, day);
  };
  for (const summary of summaries) for (const key of summary.activeDays) bump(key, "sessions");
  for (const questions of questionsByChat.values()) {
    for (const q of questions) if (q.answered && q.answeredAt) bump(dayKey(Date.parse(q.answeredAt)), "answers");
  }
  let streak = 0;
  const cursor = new Date(now);
  if (!days.has(dayKey(cursor.getTime()))) cursor.setDate(cursor.getDate() - 1);
  while (days.has(dayKey(cursor.getTime()))) {
    streak++;
    cursor.setDate(cursor.getDate() - 1);
  }
  const review: Overview["review"] = [];
  const byId = new Map(summaries.map(s => [s.id, s]));
  for (const [chatId, questions] of questionsByChat) {
    for (const q of questions) {
      if (q.stage === "lesson" && (q.correct === false || q.dontKnow)) {
        review.push({ chatId, chatTitle: byId.get(chatId)?.title ?? chatId, questionId: q.id, question: q.question, reason: q.dontKnow ? "dont-know" : "incorrect", at: q.at });
      }
    }
  }
  review.sort((a, b) => (b.at ?? 0) - (a.at ?? 0));
  const sum = (pick: (s: SessionSummary) => number) => summaries.reduce((total, s) => total + pick(s), 0);
  return {
    totals: {
      sessions: summaries.length,
      teaching: summaries.filter(s => s.kind === "teach").length,
      practice: summaries.filter(s => s.kind === "practice").length,
      answered: sum(s => s.questions.answered),
      graded: sum(s => s.questions.graded),
      correct: sum(s => s.questions.correct),
      concepts: totalConcepts,
      activeMinutes: sum(s => s.activeMinutes),
      planSteps: sum(s => s.plan.total),
      planVisited: sum(s => s.plan.visited),
      streak,
      activeDays: days.size,
    },
    activity: [...days.values()].sort((a, b) => a.day.localeCompare(b.day)),
    sessions: [...summaries].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    review: review.slice(0, 30),
  };
}
