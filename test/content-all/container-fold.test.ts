import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { fake } from "../support/fakes.js";

class FakeNode {
  readonly parent: FakeNode | null;
  assignedSlot?: FakeNode | null;
  constructor(parent: FakeNode | null = null) {
    this.parent = parent;
  }
  get parentNode(): FakeNode | null {
    return this.parent;
  }
}
class FakeShadowRoot extends FakeNode {
  readonly host: FakeNode;
  constructor(host: FakeNode) {
    super();
    this.host = host;
  }
}
class FakeLabel extends FakeNode {
  control: FakeNode | null = null;
}
// WHY: the code checks `instanceof ShadowRoot`, `HTMLSlotElement`, `Element` and `HTMLLabelElement`, which Node.js lacks.
(globalThis as Record<string, unknown>).ShadowRoot = FakeShadowRoot;
(globalThis as Record<string, unknown>).HTMLSlotElement = FakeNode;
(globalThis as Record<string, unknown>).Element = FakeNode;
(globalThis as Record<string, unknown>).HTMLLabelElement = FakeLabel;

const { foldTargets } = await import("../../src/content-all/container-fold.js");

interface Candidate {
  element: Element;
  actualTarget?: Element;
}

function candidate(element: FakeNode, actualTarget?: FakeNode): Candidate {
  return {
    element: fake<Element>(element),
    actualTarget: actualTarget && fake<Element>(actualTarget),
  };
}

function targets(...candidates: Candidate[]): unknown[] {
  const map = foldTargets(candidates);
  return candidates.map((c) => map.get(c));
}

void describe("foldTargets", () => {
  void test("folds parts into a target that holds no other target", () => {
    const link = new FakeNode();
    const a = new FakeNode(link);
    const b = new FakeNode(link);
    assert.deepEqual(
      targets(candidate(link, link), candidate(a, link), candidate(b, link)),
      [link, link, link],
    );
  });

  void test("keeps parts of a container of another target apart", () => {
    const card = new FakeNode();
    const title = new FakeNode(card);
    const button = new FakeNode(card);
    assert.deepEqual(
      targets(
        candidate(card, card),
        candidate(title, card),
        candidate(button, button),
      ),
      [card, title, button],
    );
  });

  void test("takes the outermost ancestor below the container that holds no other target", () => {
    const card = new FakeNode();
    const header = new FakeNode(card);
    const title = new FakeNode(header);
    const icon = new FakeNode(title);
    const footer = new FakeNode(card);
    const button = new FakeNode(footer);
    assert.deepEqual(
      targets(
        candidate(icon, card),
        candidate(title, card),
        candidate(button, button),
      ),
      [header, header, button],
    );
  });

  void test("stops below an ancestor that holds another target", () => {
    const card = new FakeNode();
    const row = new FakeNode(card);
    const label = new FakeNode(row);
    const button = new FakeNode(row);
    assert.deepEqual(
      targets(candidate(label, card), candidate(button, button)),
      [label, button],
    );
  });

  void test("finds a target inside a shadow tree of the container", () => {
    const wrapper = new FakeNode();
    const part = new FakeNode(wrapper);
    const player = new FakeNode(wrapper);
    const root = new FakeShadowRoot(player);
    const play = new FakeNode(root);
    assert.deepEqual(targets(candidate(part, wrapper), candidate(play, play)), [
      part,
      play,
    ]);
  });

  void test("finds a target slotted into the container", () => {
    const host = new FakeNode();
    const slotted = new FakeNode(host);
    const root = new FakeShadowRoot(host);
    const control = new FakeNode(root);
    const slot = new FakeNode(control);
    slotted.assignedSlot = slot;
    const inner = new FakeNode(control);
    assert.deepEqual(
      targets(candidate(inner, control), candidate(slotted, slotted)),
      [inner, slotted],
    );
  });

  void test("folds the parts of a label into it when it holds only its own control", () => {
    const label = new FakeLabel();
    const input = new FakeNode(label);
    const box = new FakeNode(label);
    label.control = input;
    assert.deepEqual(
      targets(
        candidate(label, label),
        candidate(box, label),
        candidate(input, input),
      ),
      [label, label, input],
    );
  });

  void test("keeps the parts of a label apart when it holds another control", () => {
    const label = new FakeLabel();
    const input = new FakeNode(label);
    const box = new FakeNode(label);
    const link = new FakeNode(label);
    label.control = input;
    assert.deepEqual(
      targets(
        candidate(box, label),
        candidate(input, input),
        candidate(link, link),
      ),
      [box, input, link],
    );
  });

  void test("keeps the parts of a label apart when another control shares a wrapper with its own", () => {
    const label = new FakeLabel();
    const wrapper = new FakeNode(label);
    const input = new FakeNode(wrapper);
    const link = new FakeNode(wrapper);
    const box = new FakeNode(label);
    label.control = input;
    assert.deepEqual(
      targets(
        candidate(input, input),
        candidate(link, link),
        candidate(box, label),
      ),
      [input, link, box],
    );
  });
});
