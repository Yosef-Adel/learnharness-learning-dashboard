# Learning Dashboard for LearnHarness

A [LearnHarness](https://learnharness.com) community plugin that brings every session you've learned in into one dashboard, with a slide-deck presentation of each lesson and everything worth keeping.

## Features

**Dashboard (home)**
- Totals: sessions, questions answered, quiz accuracy, concepts learned, active learning time (idle gaps over 10 minutes excluded), streak, and plan steps covered.
- A 12-week activity heatmap.
- **Worth reviewing**: lesson questions you missed or answered "I don't know", most recent first. Click one to jump to it.
- Every session as a card, with plan progress, the current step, badges (tutor working, question waiting), search, a teaching/practice filter and sorting.

**Session page** (open it from a card, or from the dashboard button in any session's top bar)
- **Overview**: your learning goal and starting-point assessment, the plan with per-step progress and accuracy, the sources you shared, and research/PDF reading briefs.
- **Presentation**: the whole session as a slide deck. It has a title and goal, the plan, one section per plan step with the tutor's explanations split into slides, each check question with your answer, and reference answers behind a *Reveal* button. It ends with what's worth reviewing, the key concepts and where you are. Use ← → to move, jump by section, or present it full screen.
- **Lesson**: the teaching transcript grouped by plan step.
- **Q&A**: every question with your answer, the reference and the explanation. Filter by missed, didn't know or unanswered.
- **Concepts**: the knowledge-graph concepts that came from this session, searchable.
- **Notes**: the tutor's compaction notes on your understanding, and your side-question threads.
- **Cheat-sheet** (optional, AI): a one-page study sheet with key ideas, how they connect, your mistakes, things to remember and self-test questions.

**Learning paths** (the *Paths* tab on the dashboard)
- **Path Architect**: describe what you want to learn, your background and (optionally) a book or course plus its table of contents. The Architect designs a curriculum of modules and typed nodes (big picture, concept, contrast, skill, checkpoint, bridge), each anchored to a section of a real source with a goal, a hook, what to skim first and something to make. Refine it in plain language at any time; nodes you've already studied keep their history.
- **Node chats**: start a native teaching or practice chat from any node. The tutor gets the node's brief and a small set of tools to read it, mark progress, log mistakes, suggest a new node and save notes. You can also link chats you already have.
- **Watchpoints**: mistakes the tutor diagnoses are logged on the node and follow you into later nodes that pull it back in (interleaving) until you mark them resolved.
- **Suggestions, not detours**: when the tutor thinks you need a bridge or remediation node it only *suggests* it; you choose *Add to path* or *Dismiss*.
- Per-module and per-path percentages. Nothing is locked, so you can study nodes in any order.
- **Mark as done**: finish a path (button in its header) or a topic (hover a row on the Topics list) even when some nodes or steps are unfinished. It can be reopened any time and doesn't touch your LearnHarness data.

These ideas come from [learning-path-plugin](https://github.com/kerr-mwv/learning-path-plugin). This is an independent, MIT-licensed implementation and contains none of its code.

## Privacy and cost

The plugin reads your sessions and knowledge graph **read-only**; it never changes your learning data. The only exception is that starting a chat from a path node creates a normal new chat for you. Nothing is sent to a model unless you press **Generate** on the Cheat-sheet tab or design/refine a learning path. Generating uses the model you pick (in the tab or under Settings → Learning Dashboard) and your normal model credits. Generated sheets and learning paths are stored in the plugin's own `data/` folder; *Delete* removes them.

## Install

Requires LearnHarness 0.9.1 or newer.

1. Download `learning-dashboard-<version>.zip` from Releases, or build it yourself (see below).
2. Unzip it into `<your LearnHarness data folder>/plugins/learning-dashboard/dist/`.
3. Restart LearnHarness, then enable **Learning Dashboard** under Settings → Community plugins.
4. Open it from the sidebar or the graph page.

## Development

The plugin SDK types are not committed (AGPL). Copy them from the LearnHarness plugin kit first:

```sh
npm install
npm run sdk -- /path/to/learnharness-plugins   # copies types into .sdk/
npm run typecheck
npm test
npm run build                                  # → dist/
npm run install:local -- "$HOME/Library/Application Support/LearnHarness/data/plugins"
```

After installing or rebuilding, restart LearnHarness; plugins don't hot-reload.

Layout:
- `src/shared/analyze.ts`: pure analysis of a session record into summaries, lesson segments, Q&A and slides (unit-tested).
- `src/shared/cheatsheet.ts`: the cheat-sheet prompt.
- `src/backend/backend.ts`: backend operations (`overview`, `session`, `settings.get`, `cheatsheet.*`) and change notifications.
- `src/frontend/`: the dashboard view, session page, presentation deck and styles.

## License

MIT © Yosef Adel
