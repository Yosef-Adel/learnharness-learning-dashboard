/** Prompt construction for the optional, learner-initiated AI cheat-sheet. Pure. */
import type { SessionDetail } from "./types.ts";

/** Upper bound on transcript material sent to the model (characters). */
export const CHEAT_SHEET_INPUT_LIMIT = 90_000;

export const CHEAT_SHEET_SYSTEM = [
  "You turn a learner's tutoring session into a concise personal study cheat-sheet in Markdown.",
  "Write in the same language as the session material (for example Arabic material gets an Arabic sheet).",
  "Use exactly these sections, as level-2 headings (translated if the session is not in English):",
  "1. Key ideas — the essential concepts, each as a bold term followed by a one-or-two sentence explanation.",
  "2. How it fits together — a short paragraph or list showing how the ideas connect.",
  "3. My mistakes and misconceptions — based ONLY on the learner's answers that were wrong, uncertain or 'I don't know'; say what the right understanding is.",
  "4. Remember — a few crisp rules, formulas, code patterns or quotes worth memorising.",
  "5. Test yourself — 5 short questions, followed by a final 'Answers' list.",
  "Be faithful to the session: do not invent facts the session did not teach. Do not include HTML.",
].join("\n");

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}…` : text);

/** A compact text rendering of the session, prioritising goal, plan, checks and teaching prose. */
export function cheatSheetPrompt(detail: SessionDetail, limit = CHEAT_SHEET_INPUT_LIMIT): string {
  const parts: string[] = [`# Session: ${detail.summary.title}`];
  if (detail.goal) parts.push(`## Learner goal and starting point\n${clip(detail.goal, 4000)}`);
  if (detail.plan.length) parts.push(`## Plan\n${detail.plan.map((node, i) => `${i + 1}. ${node.title} [${node.status}]`).join("\n")}`);

  const checks = detail.questions.filter(q => q.stage === "lesson" && q.answered).map(q => {
    const verdict = q.correct === true ? "correct" : q.correct === false ? "WRONG" : q.dontKnow ? "I DON'T KNOW" : "ungraded";
    return `### Q (${verdict})\n${clip(q.question, 1200)}\n**Learner:** ${clip(q.answer ?? "", 1200)}\n**Reference:** ${clip(q.reference ?? "", 1200)}`;
  });
  if (checks.length) parts.push(`## Checks and the learner's answers\n${checks.join("\n\n")}`);
  if (detail.concepts.length) parts.push(`## Concepts extracted\n${detail.concepts.slice(0, 80).map(c => `- ${c.name}: ${c.statement}`).join("\n")}`);

  const head = parts.join("\n\n");
  const prose = detail.segments.flatMap(segment => segment.items).filter(item => item.kind === "prose").map(item => (item.kind === "prose" ? item.markdown : ""));
  const budget = Math.max(0, limit - head.length - 200);
  const lessons: string[] = [];
  let used = 0;
  for (const text of prose) {
    if (used + text.length > budget) {
      if (budget - used > 500) lessons.push(clip(text, budget - used));
      lessons.push("[…later lesson text omitted for length…]");
      break;
    }
    lessons.push(text);
    used += text.length + 2;
  }
  return lessons.length ? `${head}\n\n## Tutor's teaching (in order)\n${lessons.join("\n\n")}` : head;
}
