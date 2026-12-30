import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { fake } from "../support/fakes.js";

class FakeNode {
  readonly parent: FakeNode | null;
  assignedSlot?: FakeNode | null;
  labels?: FakeNode[];
  constructor(parent: FakeNode | null = null) {
    this.parent = parent;
  }
  get parentNode(): FakeNode | null {
    return this.parent;
  }
  contains(other: FakeNode | null): boolean {
    for (let n = other; n; n = n.parent) if (n === this) return true;
    return false;
  }
  getRootNode(): FakeNode {
    return this.parent ? this.parent.getRootNode() : this;
  }
}
class FakeShadowRoot extends FakeNode {
  readonly host: FakeNode;
  constructor(host: FakeNode) {
    super();
    this.host = host;
  }
}
class FakeInput extends FakeNode {
  type = "checkbox";
}
// WHY: the code checks `instanceof ShadowRoot` and `HTMLInputElement`, which Node.js lacks.
(globalThis as Record<string, unknown>).ShadowRoot = FakeShadowRoot;
(globalThis as Record<string, unknown>).HTMLInputElement = FakeInput;

const { dropDuplicateHints } =
  await import("../../src/content-all/hint-dedupe.js");

type Candidate = Parameters<typeof dropDuplicateHints>[0][number];

function rect(x: number, y = 0): RectJSON<"element-border", "root-viewport"> {
  return {
    type: "element-border",
    origin: "root-viewport",
    x,
    y,
    width: 100,
    height: 20,
  };
}

function candidate(
  element: FakeNode,
  heuristic: boolean,
  rects = [rect(0)],
): Candidate {
  return { element: fake<Element>(element), rects, heuristic };
}

function survivors(...candidates: Candidate[]): unknown[] {
  return dropDuplicateHints(candidates).map((c) => c.element);
}

void describe("dropDuplicateHints: nested candidates with the same rects", () => {
  const wrapper = new FakeNode();
  const button = new FakeNode(wrapper);
  const host = new FakeNode();
  const inner = new FakeNode(new FakeShadowRoot(host));

  void test("drops a heuristic wrapper around a real control", () =>
    assert.deepEqual(
      survivors(candidate(wrapper, true), candidate(button, false)),
      [button],
    ));

  void test("drops a heuristic descendant of a real control", () =>
    assert.deepEqual(
      survivors(candidate(button, true), candidate(wrapper, false)),
      [wrapper],
    ));

  void test("keeps the inner one of two heuristic candidates across a shadow boundary", () =>
    assert.deepEqual(survivors(candidate(host, true), candidate(inner, true)), [
      inner,
    ]));

  void test("drops a heuristic slotted node inside a real shadow control", () => {
    const slotHost = new FakeNode();
    const slottedLabel = new FakeNode(slotHost);
    const shadowButton = new FakeNode(new FakeShadowRoot(slotHost));
    slottedLabel.assignedSlot = new FakeNode(shadowButton);
    assert.deepEqual(
      survivors(candidate(slottedLabel, true), candidate(shadowButton, false)),
      [shadowButton],
    );
  });

  void test("keeps a real slotted node inside a heuristic shadow control", () => {
    const slotHost = new FakeNode();
    const slottedLabel = new FakeNode(slotHost);
    const shadowBox = new FakeNode(new FakeShadowRoot(slotHost));
    slottedLabel.assignedSlot = new FakeNode(shadowBox);
    assert.deepEqual(
      survivors(candidate(shadowBox, true), candidate(slottedLabel, false)),
      [slottedLabel],
    );
  });

  void test("keeps both when the rects differ", () =>
    assert.deepEqual(
      survivors(
        candidate(wrapper, true, [rect(0)]),
        candidate(button, false, [rect(0, 1)]),
      ),
      [wrapper, button],
    ));

  // WHY: without a separator between rects, both lists would read "0,0,100,2015,30,100,20".
  void test("keeps both when two rects differ only in where their numbers split", () =>
    assert.deepEqual(
      survivors(
        candidate(wrapper, true, [rect(0), rect(15, 30)]),
        candidate(button, false, [{ ...rect(0), height: 201 }, rect(5, 30)]),
      ),
      [wrapper, button],
    ));

  void test("keeps both when neither contains the other", () => {
    const sibling = new FakeNode();
    assert.deepEqual(
      survivors(candidate(sibling, true), candidate(button, false)),
      [sibling, button],
    );
  });

  void test("keeps both real controls", () =>
    assert.deepEqual(
      survivors(candidate(wrapper, false), candidate(button, false)),
      [wrapper, button],
    ));

  void test("compares the actual click targets", () => {
    const link = new FakeNode();
    const linkChild = new FakeNode(link);
    const viaLink: Candidate = {
      ...candidate(new FakeNode(), true),
      actualTarget: fake<Element>(link),
    };
    assert.deepEqual(survivors(viaLink, candidate(linkChild, false)), [
      linkChild,
    ]);
  });
});

void describe("dropDuplicateHints: wrappers covered by a checkbox", () => {
  const wrapper = new FakeNode();
  const input = new FakeInput(wrapper);

  void test("drops a heuristic wrapper within the rects of a checkbox inside it", () =>
    assert.deepEqual(
      survivors(
        candidate(wrapper, true, [rect(10)]),
        candidate(input, false, [{ ...rect(0), width: 300 }]),
      ),
      [input],
    ));

  void test("drops a heuristic wrapper reaching beyond the checkbox by a rounding error", () =>
    assert.deepEqual(
      survivors(
        candidate(wrapper, true, [{ ...rect(0), width: 100.01 }]),
        candidate(input, false, [rect(0)]),
      ),
      [input],
    ));

  for (const [side, x, y] of [
    ["left", -10, 0],
    ["right", 10, 0],
    ["top", 0, -10],
  ] as const)
    void test(`keeps a heuristic wrapper reaching beyond the checkbox only on the ${side}`, () =>
      assert.deepEqual(
        survivors(
          candidate(wrapper, true, [rect(x, y)]),
          candidate(input, false, [rect(0)]),
        ),
        [wrapper, input],
      ));

  void test("drops a heuristic wrapper reaching beyond every side of the checkbox by exactly the slack", () =>
    assert.deepEqual(
      survivors(
        candidate(wrapper, true, [
          { ...rect(-0.5, -0.5), width: 101, height: 21 },
        ]),
        candidate(input, false, [rect(0)]),
      ),
      [input],
    ));

  void test("drops a heuristic wrapper covered by one of the checkbox's rects", () =>
    assert.deepEqual(
      survivors(
        candidate(wrapper, true, [rect(0)]),
        candidate(input, false, [rect(0), rect(0, 30)]),
      ),
      [input],
    ));

  void test("keeps a heuristic wrapper when a checkbox covers only one of its rects", () =>
    assert.deepEqual(
      survivors(
        candidate(wrapper, true, [rect(0), rect(0, 30)]),
        candidate(input, false, [rect(0)]),
      ),
      [wrapper, input],
    ));

  void test("keeps a heuristic wrapper covered by another kind of real control", () => {
    const other = new FakeNode(wrapper);
    assert.deepEqual(
      survivors(
        candidate(wrapper, true, [rect(10)]),
        candidate(other, false, [{ ...rect(0), width: 300 }]),
      ),
      [wrapper, other],
    );
  });

  void test("keeps a checkbox that is itself heuristic, as a disabled one is", () =>
    assert.deepEqual(survivors(candidate(input, true)), [input]));

  void test("keeps a heuristic candidate covered by a checkbox outside it", () => {
    const sibling = new FakeNode();
    assert.deepEqual(
      survivors(
        candidate(sibling, true, [rect(10)]),
        candidate(input, false, [{ ...rect(0), width: 300 }]),
      ),
      [sibling, input],
    );
  });
});

void describe("dropDuplicateHints: labels of real controls", () => {
  void test("drops a heuristic label of a real control", () => {
    const label = new FakeNode();
    const input = new FakeNode();
    input.labels = [label];
    assert.deepEqual(
      survivors(
        candidate(label, true, [rect(0)]),
        candidate(input, false, [rect(0, 1)]),
      ),
      [input],
    );
  });

  void test("drops a heuristic label of a real control away from the control's hint", () => {
    const label = new FakeNode();
    const input = new FakeNode();
    input.labels = [label];
    assert.deepEqual(
      survivors(
        candidate(label, true, [rect(200)]),
        candidate(input, false, [rect(0)]),
      ),
      [input],
    );
  });

  void test("drops a heuristic node inside a label of a real control that covers the control's hint", () => {
    const label = new FakeNode();
    const span = new FakeNode(label);
    const input = new FakeNode();
    input.labels = [label];
    assert.deepEqual(
      survivors(
        candidate(span, true, [rect(0)]),
        candidate(input, false, [rect(10, 5)]),
      ),
      [input],
    );
  });

  void test("keeps a heuristic node inside a label of a real control away from the control's hint", () => {
    const label = new FakeNode();
    const span = new FakeNode(label);
    const input = new FakeNode();
    input.labels = [label];
    assert.deepEqual(
      survivors(
        candidate(span, true, [rect(200)]),
        candidate(input, false, [rect(0)]),
      ),
      [span, input],
    );
  });

  void test("keeps a heuristic node inside a label of a real control that covers the control but not its hint", () => {
    const label = new FakeNode();
    const span = new FakeNode(label);
    const input = new FakeNode();
    input.labels = [label];
    assert.deepEqual(
      survivors(
        candidate(span, true, [rect(50)]),
        candidate(input, false, [rect(0)]),
      ),
      [span, input],
    );
  });

  // WHY: a hint is drawn at its rect's top-left corner, and a rect excludes its right and bottom edges.
  for (const [where, x, y] of [
    ["left of", 100, 0],
    ["above", 0, 20],
    ["below", 0, -1],
  ] as const)
    void test(`keeps a heuristic node inside a label of a real control ${where} the control's hint`, () => {
      const label = new FakeNode();
      const span = new FakeNode(label);
      const input = new FakeNode();
      input.labels = [label];
      assert.deepEqual(
        survivors(
          candidate(span, true, [rect(0)]),
          candidate(input, false, [rect(x, y)]),
        ),
        [span, input],
      );
    });

  void test("drops a heuristic node inside a label of a real control whose top-left corner is the control's hint", () => {
    const label = new FakeNode();
    const span = new FakeNode(label);
    const input = new FakeNode();
    input.labels = [label];
    assert.deepEqual(
      survivors(
        candidate(span, true, [rect(0)]),
        candidate(input, false, [rect(0)]),
      ),
      [input],
    );
  });

  void test("drops a heuristic node inside a label of a real control that covers the hint of one of the control's rects", () => {
    const label = new FakeNode();
    const span = new FakeNode(label);
    const input = new FakeNode();
    input.labels = [label];
    assert.deepEqual(
      survivors(
        candidate(span, true, [rect(0)]),
        candidate(input, false, [rect(200), rect(10, 5)]),
      ),
      [input],
    );
  });

  void test("drops a heuristic node inside a label of a real control when one of the node's rects covers the control's hint", () => {
    const label = new FakeNode();
    const span = new FakeNode(label);
    const input = new FakeNode();
    input.labels = [label];
    assert.deepEqual(
      survivors(
        candidate(span, true, [rect(200), rect(0)]),
        candidate(input, false, [rect(10, 5)]),
      ),
      [input],
    );
  });

  void test("drops a heuristic node inside a label of a real control that wraps another real control", () => {
    const label = new FakeNode();
    const text = new FakeNode(label);
    const link = new FakeNode(text);
    const input = new FakeNode();
    input.labels = [label];
    assert.deepEqual(
      survivors(
        candidate(text, true, [rect(0, 20)]),
        candidate(link, false, [rect(50, 20)]),
        candidate(input, false, [rect(0)]),
      ),
      [link, input],
    );
  });

  void test("keeps a heuristic wrapper around a label of a real control", () => {
    const row = new FakeNode();
    const label = new FakeNode(row);
    const input = new FakeNode();
    input.labels = [label];
    assert.deepEqual(
      survivors(
        candidate(row, true, [rect(0)]),
        candidate(input, false, [rect(0, 1)]),
      ),
      [row, input],
    );
  });

  void test("drops a heuristic wrapper with the same rects as a dropped label", () => {
    const row = new FakeNode();
    const label = new FakeNode(row);
    const input = new FakeNode();
    input.labels = [label];
    assert.deepEqual(
      survivors(
        candidate(row, true, [rect(0)]),
        candidate(label, true, [rect(0)]),
        candidate(input, false, [rect(0, 1)]),
      ),
      [input],
    );
  });

  void test("keeps a heuristic label of a control that is not hinted", () => {
    const label = new FakeNode();
    const input = new FakeNode();
    input.labels = [label];
    assert.deepEqual(survivors(candidate(label, true)), [label]);
  });

  void test("keeps a real control inside a label of another real control", () => {
    const label = new FakeNode();
    const link = new FakeNode(label);
    const input = new FakeNode();
    input.labels = [label];
    assert.deepEqual(
      survivors(
        candidate(link, false, [rect(0)]),
        candidate(input, false, [rect(0, 1)]),
      ),
      [link, input],
    );
  });

  void test("keeps a heuristic label of a heuristic control", () => {
    const label = new FakeNode();
    const control = new FakeNode();
    control.labels = [label];
    assert.deepEqual(
      survivors(
        candidate(label, true, [rect(0)]),
        candidate(control, true, [rect(0, 1)]),
      ),
      [label, control],
    );
  });
});
