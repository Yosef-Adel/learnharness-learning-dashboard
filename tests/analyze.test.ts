import assert from "node:assert/strict";
import { test } from "node:test";
import type { ChatRecord } from "learnharness-plugin-api";
import { analyzeSession, buildOverview, conceptsByChat, splitProse } from "../src/shared/analyze.ts";
import { cheatSheetPrompt } from "../src/shared/cheatsheet.ts";

const T0 = Date.parse("2025-03-10T09:00:00Z");
const min = (n: number) => T0 + n * 60_000;

const call = (id: string, name: string, args: object, at: number) => ({ role: "assistant", id: `a-${id}`, timestamp: at, content: [{ type: "toolCall", id, name, arguments: args }] });
const result = (id: string, details: object, at: number) => ({ role: "toolResult", toolCallId: id, timestamp: at, content: [], details });

function fixture(): ChatRecord {
  const messages = [
    { role: "user", timestamp: min(0), content: "Teach me recursion from `/Users/me/notes.pdf`" },
    call("d1", "recall", { question: "What is a base case?" }, min(1)),
    result("d1", { kind: "explain", text: "Where it stops", answeredAt: new Date(min(2)).toISOString() }, min(2)),
    call("p", "probe_done", { assessment: { summary: "Learn **recursion**.", strands: [{ strand: "Basics", assessment: "Shaky" }] } }, min(3)),
    call("s1", "send_to_user", { message: "## Recursion\nA function calling itself." }, min(4)),
    call("q1", "quiz", { nodeId: "n1", question: "Which halts?", options: [{ index: 1, label: "No base case" }, { index: 2, label: "With base case" }] }, min(5)),
    result("q1", { options: [{ index: 1, label: "No base case" }, { index: 2, label: "With base case" }], answers: [{ label: "No base case", index: 1 }], correctIndices: [2], correct: false, answeredAt: new Date(min(6)).toISOString() }, min(6)),
    call("s2", "send_to_user", { message: "Now the call stack." }, min(7)),
    call("e1", "explain", { nodeId: "n2", type: "check", question: "Why can the stack overflow?", correctAnswer: "Too many frames" }, min(8)),
    result("e1", { kind: "explain", dontKnow: true, answeredAt: new Date(min(9)).toISOString() }, min(9)),
    call("s3", "send_to_user", { message: "Trailing wrap-up." }, min(60)),
    { role: "custom", customType: "compaction", timestamp: min(61), content: "[SESSION HISTORY COMPACTED] header\n\nLearner knows base cases." },
  ];
  return {
    id: "chat-1",
    title: "Recursion",
    kind: "teach",
    createdAt: new Date(min(0)).toISOString(),
    updatedAt: new Date(min(61)).toISOString(),
    messages,
    tree: { nodes: [{ id: "n1", title: "Base cases" }, { id: "n2", title: "Call stack" }, { id: "n3", title: "Tail calls" }], edges: [] },
  } as unknown as ChatRecord;
}

test("separates diagnostic from lesson questions and grades quizzes by correct index", () => {
  const { summary, detail } = analyzeSession(fixture());
  assert.deepEqual(detail.questions.map(q => [q.id, q.stage]), [["d1", "diagnostic"], ["q1", "lesson"], ["e1", "lesson"]]);
  const quiz = detail.questions.find(q => q.id === "q1")!;
  assert.equal(quiz.correct, false);
  assert.equal(quiz.reference, "- With base case");
  assert.equal(summary.questions.total, 2);
  assert.equal(summary.questions.graded, 1);
  assert.equal(summary.questions.dontKnow, 1);
  assert.equal(detail.goal, "Learn **recursion**.");
  assert.deepEqual(detail.sources, ["/Users/me/notes.pdf"]);
  assert.equal(detail.notes, "Learner knows base cases.");
});

test("assigns prose to the next tagged question's plan node and trailing prose to the last", () => {
  const { detail } = analyzeSession(fixture());
  const shape = detail.segments.map(s => [s.nodeId, s.items.map(i => (i.kind === "prose" ? i.markdown.slice(0, 5) : i.question.id))]);
  assert.deepEqual(shape, [["n1", ["## Re", "q1"]], ["n2", ["Now t", "e1", "Trail"]]]);
  assert.deepEqual(detail.plan.map(n => n.status), ["visited", "current", "upcoming"]);
});

test("active time ignores idle gaps over ten minutes", () => {
  // Events at 0..9 minutes then 60, 61: 9 + 1 active minutes.
  assert.equal(analyzeSession(fixture()).summary.activeMinutes, 10);
});

test("slides include sections per plan node and hide reference answers behind reveal", () => {
  const { detail } = analyzeSession(fixture());
  assert.deepEqual(detail.slides.filter(s => s.kind === "section").map(s => s.title), ["Base cases", "Call stack"]);
  const missed = detail.slides.find(s => s.kind === "question" && s.title === "Check · missed")!;
  assert.match(missed.reveal ?? "", /With base case/);
  assert.doesNotMatch(missed.markdown, /Reference answer/);
  assert.equal(detail.slides.at(-1)!.kind, "end");
});

test("splitProse splits long text at headings but never inside code fences", () => {
  const para = "word ".repeat(120);
  const text = `## One\n${para}\n\`\`\`\n## not a heading\n\`\`\`\n${para}\n## Two\n${para}\n## Three\n${para}`;
  const pieces = splitProse(text);
  assert.ok(pieces.length >= 2);
  assert.ok(pieces.every(p => (p.markdown.match(/```/g) ?? []).length % 2 === 0));
  assert.ok(!pieces.some(p => p.title === "not a heading"));
  assert.equal(pieces[0]!.title, "One");
  assert.ok(!pieces[0]!.markdown.startsWith("## One"), "leading heading is promoted, not repeated");
});

test("overview counts streaks, review items and concept provenance", () => {
  const { summary, detail } = analyzeSession(fixture());
  const overview = buildOverview([summary], new Map([[summary.id, detail.questions]]), 3, min(60 * 24));
  assert.equal(overview.totals.streak, 1);
  assert.deepEqual(overview.review.map(r => [r.questionId, r.reason]), [["e1", "dont-know"], ["q1", "incorrect"]]);
  const concepts = conceptsByChat([{ id: "c1", name: "Base case", statement: "Stops recursion", provenance: [{ chatId: "chat-1" }, { chatId: "chat-1" }] }, { name: "x" }]);
  assert.equal(concepts.get("chat-1")?.length, 1);
});

test("cheat-sheet prompt stays within its limit", () => {
  const { detail } = analyzeSession(fixture());
  const prompt = cheatSheetPrompt(detail, 400);
  assert.ok(prompt.length <= 600, `prompt was ${prompt.length} chars`);
  assert.match(cheatSheetPrompt(detail), /Recursion/);
});
