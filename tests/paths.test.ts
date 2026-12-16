import assert from "node:assert/strict";
import { test } from "node:test";
import { acceptPivot, allNodes, applyDraft, emptyPath, extractJson, linkChat, nodeBrief, pathProgress } from "../src/shared/paths.ts";

const NOW = "2026-01-01T00:00:00.000Z";
const base = () => emptyPath({ title: "", goal: "Learn Rust ownership", background: "TS dev", sourceTitle: "The Rust Book", sourceText: "" }, NOW);

const draft = {
  title: "Rust ownership",
  reply: "Done.",
  modules: [
    { title: "Basics", nodes: [
      { id: "map", type: "holistic", title: "Memory map" },
      { id: "moves", type: "concept", title: "Moves", interleave: ["map", "later", "moves"], artifact: { type: "micro_program", why: "Write it." } },
    ] },
    { title: "Borrowing", nodes: [
      { id: "later", type: "weird", title: "Borrow vs move", interleave: ["moves"] },
      { title: "" },
    ] },
  ],
};

test("extractJson reads fenced and bare objects", () => {
  assert.deepEqual(extractJson("Here:\n```json\n{\"a\": 1}\n```"), { a: 1 });
  assert.deepEqual(extractJson("text {\"b\": [1]} trailing"), { b: [1] });
  assert.throws(() => extractJson("no json here"));
});

test("applyDraft normalizes types, drops empty nodes and keeps only backward interleaving", () => {
  const path = applyDraft(base(), draft, NOW);
  assert.equal(path.title, "Rust ownership");
  assert.deepEqual(allNodes(path).map(node => node.id), ["map", "moves", "later"]);
  assert.equal(allNodes(path)[2]!.type, "concept");
  assert.deepEqual(allNodes(path)[1]!.interleave, ["map"]);
  assert.deepEqual(allNodes(path)[2]!.interleave, ["moves"]);
  assert.equal(allNodes(path)[1]!.artifact.type, "micro_program");
  assert.throws(() => applyDraft(base(), { modules: [] }, NOW));
});

test("refining keeps history on kept ids and preserves dropped nodes that were studied", () => {
  const path = applyDraft(base(), draft, NOW);
  linkChat(path, "moves", "chat-1", "teach", NOW);
  allNodes(path)[0]!.errors.push({ id: "e1", category: "misconception", description: "x", chatId: null, at: NOW, resolved: false });
  const refined = applyDraft(path, { modules: [{ title: "Only", nodes: [{ id: "moves", type: "concept", title: "Moves, revised" }] }] }, NOW);
  const moves = allNodes(refined).find(node => node.id === "moves")!;
  assert.equal(moves.title, "Moves, revised");
  assert.equal(moves.status, "in_progress");
  assert.equal(moves.chats[0]!.chatId, "chat-1");
  assert.equal(refined.modules.at(-1)!.id, "m-kept");
  assert.deepEqual(refined.modules.at(-1)!.nodes.map(node => node.id), ["map"]);
});

test("progress counts in-progress nodes as half", () => {
  const path = applyDraft(base(), draft, NOW);
  allNodes(path)[0]!.status = "consolidated";
  allNodes(path)[1]!.status = "in_progress";
  assert.deepEqual(pathProgress(path), { total: 3, consolidated: 1, inProgress: 1, percent: 50 });
});

test("a chat links to one node and accepting a pivot inserts after its node", () => {
  const path = applyDraft(base(), draft, NOW);
  linkChat(path, "map", "chat-1", "teach", NOW);
  linkChat(path, "moves", "chat-1", "teach", NOW);
  assert.equal(allNodes(path).filter(node => node.chats.length).length, 1);
  path.pivots.push({ id: "p1", type: "bridge", title: "Stack vs heap", goal: "g", diagnosis: "d", afterNodeId: "map", chatId: null, at: NOW, state: "pending" });
  const added = acceptPivot(path, "p1", NOW);
  assert.deepEqual(path.modules[0]!.nodes.map(node => node.id), ["map", added.id, "moves"]);
  assert.equal(path.pivots[0]!.state, "accepted");
  assert.throws(() => acceptPivot(path, "p1", NOW));
});

test("the brief carries watchpoints from interleaved earlier nodes", () => {
  const path = applyDraft(base(), draft, NOW);
  allNodes(path)[0]!.errors.push({ id: "e1", category: "prerequisite_gap", description: "Unsure what the stack is", chatId: null, at: NOW, resolved: false });
  const brief = nodeBrief(path, allNodes(path)[1]!, "practice");
  assert.match(brief, /Unsure what the stack is \(from "Memory map"\)/);
  assert.match(brief, /Practice mode/);
  assert.doesNotMatch(nodeBrief(path, allNodes(path)[2]!, "teach"), /Unsure what the stack is/);
});
