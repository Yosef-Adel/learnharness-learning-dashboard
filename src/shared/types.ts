/** JSON shapes exchanged between the backend and the dashboard frontend. */

export interface Concept {
  id: string;
  name: string;
  statement: string;
  createdAt: string | null;
}

export interface QuestionItem {
  id: string;
  tool: string;
  /** "diagnostic" before the probe hand-off, "lesson" afterwards. */
  stage: "diagnostic" | "lesson";
  nodeId: string | null;
  type: string | null;
  question: string;
  options: { index: number; label: string }[];
  answer: string | null;
  reference: string | null;
  explanation: string | null;
  /** Only known for auto-graded questions (quizzes, graded plugin questions). */
  correct: boolean | null;
  confidence: number | null;
  dontKnow: boolean;
  dismissed: boolean;
  answered: boolean;
  answeredAt: string | null;
  at: number | null;
}

export type LessonItem =
  | { kind: "prose"; id: string; markdown: string; at: number | null }
  | { kind: "question"; question: QuestionItem };

export interface LessonSegment {
  nodeId: string | null;
  items: LessonItem[];
}

export interface PlanNodeInsight {
  id: string;
  title: string;
  summary: string | null;
  status: "current" | "visited" | "upcoming";
  questions: number;
  answered: number;
  correct: number;
  graded: number;
}

export interface ReadingBrief {
  kind: string;
  brief: string;
  at: number | null;
}

export interface SideThread {
  id: string;
  quote: string;
  createdAt: string;
  messages: { role: "user" | "assistant"; text: string; at: string }[];
}

export interface Slide {
  kind: "title" | "goal" | "plan" | "section" | "content" | "question" | "review" | "concepts" | "end";
  title: string | null;
  markdown: string;
  /** Hidden until the learner reveals it (reference answers). */
  reveal?: string | null;
  section?: string;
}

export interface SessionSummary {
  id: string;
  title: string;
  kind: "teach" | "practice";
  phase: string;
  createdAt: string;
  updatedAt: string;
  busy: boolean;
  pendingQuestion: boolean;
  pendingProblem: boolean;
  learnerMessages: number;
  questions: { total: number; answered: number; diagnostic: number; graded: number; correct: number; dontKnow: number };
  plan: { total: number; visited: number; current: string | null };
  concepts: number;
  sideQuestions: number;
  sources: number;
  activeMinutes: number;
  activeDays: string[];
  tokens: { input: number; output: number };
  model: string | null;
  /** When the learner marked this topic done, whatever its plan coverage. */
  doneAt?: string | null;
}

export interface SessionDetail {
  summary: SessionSummary;
  goal: string | null;
  strands: { strand: string; assessment: string }[];
  plan: PlanNodeInsight[];
  segments: LessonSegment[];
  questions: QuestionItem[];
  concepts: Concept[];
  notes: string | null;
  briefs: ReadingBrief[];
  sources: string[];
  sideThreads: SideThread[];
  slides: Slide[];
  /** The learning path node this chat is linked to, when any (added by the backend). */
  pathLink?: import("./paths.ts").PathLinkInfo | null;
}

export interface ActivityDay {
  day: string;
  answers: number;
  sessions: number;
}

export interface Overview {
  totals: {
    sessions: number;
    teaching: number;
    practice: number;
    answered: number;
    graded: number;
    correct: number;
    concepts: number;
    activeMinutes: number;
    planSteps: number;
    planVisited: number;
    streak: number;
    activeDays: number;
  };
  activity: ActivityDay[];
  sessions: SessionSummary[];
  review: { chatId: string; chatTitle: string; questionId: string; question: string; reason: "incorrect" | "dont-know"; at: number | null }[];
}

export interface ModelChoice {
  provider: string;
  id: string;
}

export interface CheatSheet {
  markdown: string;
  generatedAt: string;
  /** The session's updatedAt when generated, to flag stale sheets. */
  sessionUpdatedAt: string;
  model: string;
}

export interface CheatSheetState {
  sheet: CheatSheet | null;
  model: ModelChoice | null;
  generating: boolean;
}
