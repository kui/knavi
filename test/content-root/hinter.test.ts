import { describe, test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { setImmediate as nextMacrotask } from "node:timers/promises";

// WHY: HinterContentRoot and RectAggregatorClient run in the root frame only, so parent === window here.
(globalThis as Record<string, unknown>).window = globalThis;
(globalThis as Record<string, unknown>).parent = globalThis;
const fakeDocument: { body: object | null; documentElement: object } = {
  body: {},
  documentElement: { clientWidth: 800, clientHeight: 600 },
};
(globalThis as Record<string, unknown>).document = fakeDocument;
const sentTypes: string[] = [];
(globalThis as Record<string, unknown>).chrome = {
  runtime: {
    sendMessage: (msg: { "@type": string }) => {
      sentTypes.push(msg["@type"]);
      return Promise.resolve({ response: undefined });
    },
  },
};

import { itemAt } from "../../src/lib/arrays.js";
import { partial, letter } from "../support/fakes.js";

const { HinterContentRoot } = await import("../../src/content-root/hinter.js");
const { RectAggregatorClient } =
  await import("../../src/content-root/rect-aggregator-client.js");
type Aggregator = ConstructorParameters<typeof HinterContentRoot>[0];
type View = ConstructorParameters<typeof HinterContentRoot>[1];

/** Mirrors HintView's preconditions: start() once, render()/remove() only after it. */
function makeView() {
  let started = false;
  let rendered = 0;
  const batches: HintedElement[][] = [];
  const hits: HintedElement[][] = [];
  const badges: unknown[] = [];
  let cycleSet: HintedElement[] | null = null;
  return {
    get rendered() {
      return rendered;
    },
    batches,
    hits,
    badges,
    setCycleSet(set: HintedElement[]) {
      cycleSet = set;
    },
    computeCycleSet: (hit: HintedElement) => cycleSet ?? [hit],
    hit(changes: HintedElement[], _descriptions: unknown, badge: unknown) {
      if (!started) throw Error("Illegal state");
      hits.push([...changes]);
      badges.push(badge);
    },
    isStarted: () => started,
    start() {
      if (started) throw Error("Illegal state");
      started = true;
    },
    render(targets: HintedElement[]) {
      if (!started) throw Error("Illegal state");
      rendered += targets.length;
      batches.push(targets);
    },
    remove() {
      if (!started) throw Error("Illegal state");
      started = false;
    },
  };
}

const OPTIONS = {
  shiftKey: false,
  altKey: false,
  ctrlKey: false,
  metaKey: false,
};
const RECTS: ElementRects[] = [
  {
    id: { frameId: 0, index: 0 },
    rects: [],
    descriptions: { short: "link" },
  },
];

void describe("HinterContentRoot", () => {
  let view: ReturnType<typeof makeView>;
  let aggregator: InstanceType<typeof RectAggregatorClient>;
  let hinter: InstanceType<typeof HinterContentRoot>;

  beforeEach(() => {
    view = makeView();
    aggregator = new RectAggregatorClient();
    hinter = new HinterContentRoot(aggregator, partial<View>(view));
  });

  const firstTargetOf = (batch: number) =>
    itemAt(itemAt(view.batches, batch), 0);

  async function attachAndRender() {
    const id = hinter.attachHints();
    await nextMacrotask();
    aggregator.handleRects(id, RECTS);
    await nextMacrotask();
    await hinter.removeHints(id, OPTIONS, false);
  }

  void test("attachHints waits for setup() instead of failing when settings load late", async () => {
    const id = hinter.attachHints();
    await nextMacrotask();
    hinter.setup("asdf");
    await nextMacrotask();
    aggregator.handleRects(id, RECTS);
    await nextMacrotask();

    assert.equal(view.rendered, 1);
    await hinter.removeHints(id, OPTIONS, false);
  });

  void test("attachHints returns the session id before any rects arrive", async () => {
    hinter.setup("asdf");
    const first = hinter.attachHints();
    assert.equal(view.rendered, 0);
    await hinter.removeHints(first, OPTIONS, false);
    const second = hinter.attachHints();
    assert.ok(second > first);
    await hinter.removeHints(second, OPTIONS, false);
  });

  void test("removeHints before setup() ends the session without waiting for it", async () => {
    const id = hinter.attachHints();
    await hinter.removeHints(id, OPTIONS, true);
    const next = hinter.attachHints();
    assert.ok(next > id);
    hinter.setup("asdf");
    await nextMacrotask();
    aggregator.handleRects(next, RECTS);
    await nextMacrotask();
    assert.equal(view.rendered, 1);
    await hinter.removeHints(next, OPTIONS, false);
  });

  void test("a new content-root's ids exceed an older one's", async (t) => {
    const now = t.mock.method(Date, "now", () => 1000);
    const old = new HinterContentRoot(aggregator, partial<View>(view));
    old.setup("asdf");
    let last = 0;
    for (let i = 0; i < 3; i++) {
      last = old.attachHints();
      await old.removeHints(last, OPTIONS, false);
    }
    // WHY: a new top document loads at least a moment after the old one's sessions.
    now.mock.mockImplementation(() => 2000);
    const next = new HinterContentRoot(aggregator, partial<View>(view));
    next.setup("asdf");
    assert.ok(next.attachHints() > last);
  });

  void test("a content-root restored after another document's sessions issues larger ids", async (t) => {
    const now = t.mock.method(Date, "now", () => 1000);
    const restored = new HinterContentRoot(aggregator, partial<View>(view));
    restored.setup("asdf");
    now.mock.mockImplementation(() => 2000);
    const other = new HinterContentRoot(aggregator, partial<View>(view));
    other.setup("asdf");
    const otherId = other.attachHints();
    await other.removeHints(otherId, OPTIONS, false);

    now.mock.mockImplementation(() => 3000);
    assert.ok(restored.attachHints() > otherId);
  });

  void test("letters typed before setup() are applied once the hint letters are known", async () => {
    const id = hinter.attachHints();
    hinter.hitHint(id, letter("z"));
    hinter.hitHint(id, letter("a"));
    hinter.setup("asdf");
    await nextMacrotask();
    aggregator.handleRects(id, RECTS);
    await nextMacrotask();

    assert.equal(firstTargetOf(0).state, "hit");
    await hinter.removeHints(id, OPTIONS, false);
  });

  void test("attachHints rejects an empty hint letter setting once it is loaded", () => {
    hinter.setup("");
    assert.throws(() => hinter.attachHints(), /hintLetters is empty/);
    hinter.setup("asdf");
    assert.doesNotThrow(() => hinter.attachHints());
  });

  void test("an empty hint letter setting loaded after attach leaves the session for RemoveHints", async () => {
    const id = hinter.attachHints();
    sentTypes.length = 0;
    hinter.setup("");
    await nextMacrotask();
    assert.ok(!sentTypes.includes("AllRectsRequest"));
    aggregator.handleRects(id, RECTS);
    await nextMacrotask();
    assert.equal(view.rendered, 0);
    assert.equal(view.isStarted(), false);
    assert.throws(() => hinter.attachHints(), /already started/);
    await hinter.removeHints(id, OPTIONS, false);
    hinter.setup("asdf");
    assert.doesNotThrow(() => hinter.attachHints());
  });

  void test("a session ended before setup() does not wait for document.body", async () => {
    const body = fakeDocument.body;
    let frames = 0;
    (globalThis as Record<string, unknown>).requestAnimationFrame = (
      cb: (t: number) => void,
    ) => {
      frames++;
      return setImmediate(() => cb(0));
    };
    fakeDocument.body = null;
    try {
      const id = hinter.attachHints();
      await hinter.removeHints(id, OPTIONS, false);
      hinter.setup("asdf");
      await nextMacrotask();
      await nextMacrotask();
      assert.equal(frames, 0);
    } finally {
      fakeDocument.body = body;
      await nextMacrotask();
      Reflect.deleteProperty(globalThis, "requestAnimationFrame");
    }
  });

  void test("a session ended while waiting for document.body renders nothing", async () => {
    const body = fakeDocument.body;
    (globalThis as Record<string, unknown>).requestAnimationFrame = (
      cb: (t: number) => void,
    ) => setImmediate(() => cb(0));
    fakeDocument.body = null;
    try {
      hinter.setup("asdf");
      const id = hinter.attachHints();
      await nextMacrotask();
      await hinter.removeHints(id, OPTIONS, false);
      sentTypes.length = 0;
      fakeDocument.body = body;
      await nextMacrotask();
      await nextMacrotask();
      // WHY: starting the aggregation would leave it waiting for rects of an ended session.
      assert.ok(!sentTypes.includes("AllRectsRequest"));
      aggregator.handleRects(id, RECTS);
      await nextMacrotask();
      assert.equal(view.rendered, 0);
      assert.equal(view.isStarted(), false);
    } finally {
      fakeDocument.body = body;
      Reflect.deleteProperty(globalThis, "requestAnimationFrame");
    }
  });

  void test("a second attachHints while a session is live rejects", async () => {
    hinter.setup("asdf");
    const id = hinter.attachHints();
    assert.throws(() => hinter.attachHints(), /already started/);
    await hinter.removeHints(id, OPTIONS, false);
  });

  void test("messages with the id of an ended session are ignored", async () => {
    hinter.setup("asdf");
    const old = hinter.attachHints();
    await nextMacrotask();
    await hinter.removeHints(old, OPTIONS, false);
    const id = hinter.attachHints();
    await nextMacrotask();
    aggregator.handleRects(id, RECTS);
    await nextMacrotask();

    hinter.hitHint(old, letter("a"));
    hinter.cycleHint(old);
    await hinter.removeHints(old, OPTIONS, true);
    assert.equal(view.hits.length, 0);
    assert.equal(view.isStarted(), true);

    await hinter.removeHints(id, OPTIONS, false);
    assert.equal(view.isStarted(), false);
  });

  void test("a rendering failure keeps the session live until RemoveHints", async () => {
    hinter.setup("asdf");
    const failing = {
      // eslint-disable-next-line @typescript-eslint/require-await, require-yield
      async *aggregate() {
        throw Error("aggregation failed");
      },
      action: () => Promise.resolve(),
    };
    const root = new HinterContentRoot(
      partial<Aggregator>(failing),
      partial<View>(view),
    );
    root.setup("asdf");
    const id = root.attachHints();
    await nextMacrotask();
    assert.throws(() => root.attachHints(), /already started/);
    await root.removeHints(id, OPTIONS, false);
    await root.removeHints(root.attachHints(), OPTIONS, false);
  });

  void test("releasing before the first rects renders nothing and keeps hinting usable", async () => {
    hinter.setup("asdf");
    const id = hinter.attachHints();
    await nextMacrotask();
    await hinter.removeHints(id, OPTIONS, true);
    aggregator.handleRects(id, RECTS);
    await nextMacrotask();

    assert.equal(view.rendered, 0);
    assert.equal(view.isStarted(), false);
    await attachAndRender();
    assert.equal(view.rendered, 1);
  });

  void test("letters typed before the first rects are applied to the first batch", async () => {
    hinter.setup("asdf");
    const id = hinter.attachHints();
    await nextMacrotask();

    assert.doesNotThrow(() => hinter.hitHint(id, letter("a")));
    assert.equal(view.hits.length, 0);

    aggregator.handleRects(id, RECTS);
    await nextMacrotask();

    assert.equal(firstTargetOf(0).state, "hit");
    assert.equal(view.hits.length, 1);
    await hinter.removeHints(id, OPTIONS, false);
  });

  void test("letters typed before the first rects are applied to later batches too", async () => {
    hinter.setup("asdf");
    const id = hinter.attachHints();
    await nextMacrotask();
    hinter.hitHint(id, letter("s"));

    // WHY: the first batch holds hint "a", the second hint "s".
    aggregator.handleRects(id, RECTS);
    await nextMacrotask();
    assert.equal(firstTargetOf(0).state, "disabled");
    aggregator.handleRects(id, RECTS);
    await nextMacrotask();

    assert.equal(firstTargetOf(1).state, "hit");
    assert.equal(view.hits.length, 1);
    assert.ok(itemAt(view.hits, 0).includes(firstTargetOf(1)));
    await hinter.removeHints(id, OPTIONS, false);
  });

  void test("later batches without a hit do not call view.hit again", async () => {
    hinter.setup("asdf");
    const id = hinter.attachHints();
    await nextMacrotask();
    hinter.hitHint(id, letter("a"));

    aggregator.handleRects(id, RECTS);
    await nextMacrotask();
    assert.equal(view.hits.length, 1);
    aggregator.handleRects(id, RECTS);
    await nextMacrotask();

    assert.equal(view.hits.length, 1);
    await hinter.removeHints(id, OPTIONS, false);
  });

  void test("a later batch does not call view.hit after the Cycle Key", async () => {
    hinter.setup("asdf");
    const id = hinter.attachHints();
    await nextMacrotask();
    hinter.hitHint(id, letter("a"));
    aggregator.handleRects(id, RECTS);
    await nextMacrotask();
    const a = firstTargetOf(0);
    const b = { ...a, hint: "zz", state: "candidate" } as HintedElement;
    view.setCycleSet([a, b]);
    hinter.cycleHint(id);
    const badge = view.badges.at(-1);
    assert.deepEqual(badge, { count: 1, index: 2, total: 2 });
    const calls = view.hits.length;

    view.setCycleSet([a, b, { ...a }, { ...a }] as HintedElement[]);
    aggregator.handleRects(id, RECTS);
    await nextMacrotask();

    assert.equal(view.hits.length, calls);
    assert.deepEqual(view.badges.at(-1), badge);
    await hinter.removeHints(id, OPTIONS, false);
  });

  void test("letters typed after an empty first batch are applied to the next batch", async () => {
    hinter.setup("asdf");
    const id = hinter.attachHints();
    await nextMacrotask();
    aggregator.handleRects(id, []);
    await nextMacrotask();
    assert.equal(view.isStarted(), true);

    hinter.hitHint(id, letter("a"));
    assert.equal(view.hits.length, 1);
    aggregator.handleRects(id, RECTS);
    await nextMacrotask();

    assert.equal(firstTargetOf(0).state, "hit");
    assert.equal(view.hits.length, 2);
    assert.ok(itemAt(view.hits, 1).includes(firstTargetOf(0)));
    await hinter.removeHints(id, OPTIONS, false);
  });

  void test("a Cycle Key and an Action Key before the first rects call neither view.hit nor an action", async () => {
    hinter.setup("asdf");
    const id = hinter.attachHints();
    await nextMacrotask();
    sentTypes.length = 0;

    hinter.cycleHint(id);
    await hinter.removeHints(id, OPTIONS, true);

    assert.equal(view.hits.length, 0);
    assert.ok(!sentTypes.includes("ExecuteAction"));
  });

  void test("a Hint Letters change during a session applies from the next session", async () => {
    hinter.setup("asdf");
    const id = hinter.attachHints();
    await nextMacrotask();
    const four = [...RECTS, ...RECTS, ...RECTS, ...RECTS];
    aggregator.handleRects(id, four);
    await nextMacrotask();
    hinter.setup("jkl;");
    aggregator.handleRects(id, RECTS);
    await nextMacrotask();
    hinter.hitHint(id, letter("a"));
    hinter.hitHint(id, letter("a"));

    assert.deepEqual(
      view.batches.map((b) => b.map((t) => t.hint)),
      [["a", "s", "d", "f"], ["aa"]],
    );
    assert.equal(firstTargetOf(1).state, "hit");
    await hinter.removeHints(id, OPTIONS, false);

    const next = hinter.attachHints();
    await nextMacrotask();
    aggregator.handleRects(next, RECTS);
    await nextMacrotask();
    assert.equal(firstTargetOf(2).hint, "j");
    await hinter.removeHints(next, OPTIONS, false);
  });

  void test("a Hint Letters change before the session starts rendering applies from the next session", async () => {
    hinter.setup("asdf");
    const id = hinter.attachHints();
    hinter.setup("jkl;");
    assert.equal(hinter.sessionHintLetters, "asdf");
    hinter.hitHint(id, letter("j"));
    hinter.hitHint(id, letter("a"));
    await nextMacrotask();
    aggregator.handleRects(id, RECTS);
    await nextMacrotask();

    assert.equal(firstTargetOf(0).hint, "a");
    assert.equal(firstTargetOf(0).state, "hit");
    await hinter.removeHints(id, OPTIONS, false);
  });

  void test("input after beginRemoveHints does not change the target of the action", async () => {
    hinter.setup("asdf");
    const id = hinter.attachHints();
    await nextMacrotask();
    aggregator.handleRects(id, RECTS);
    await nextMacrotask();
    hinter.hitHint(id, letter("a"));
    const hits = view.hits.length;

    assert.equal(hinter.beginRemoveHints(id), true);
    hinter.hitHint(id, letter("s"));
    hinter.cycleHint(id);
    assert.equal(view.hits.length, hits);
    sentTypes.length = 0;
    await hinter.removeHints(id, OPTIONS, true);

    assert.ok(sentTypes.includes("ExecuteAction"));
    assert.equal(hinter.beginRemoveHints(id), false);
  });

  void test("a batch that arrives after beginRemoveHints does not set the target of the action", async () => {
    hinter.setup("asdf");
    const id = hinter.attachHints();
    await nextMacrotask();
    hinter.hitHint(id, letter("a"));
    assert.equal(hinter.beginRemoveHints(id), true);
    aggregator.handleRects(id, RECTS);
    await nextMacrotask();
    sentTypes.length = 0;
    await hinter.removeHints(id, OPTIONS, true);

    assert.equal(view.hits.length, 0);
    assert.ok(!sentTypes.includes("ExecuteAction"));
  });

  void test("rects of an ended session's request are ignored", async () => {
    hinter.setup("asdf");
    const old = hinter.attachHints();
    await nextMacrotask();
    await hinter.removeHints(old, OPTIONS, false);
    const id = hinter.attachHints();
    await nextMacrotask();
    aggregator.handleRects(old, RECTS);
    await nextMacrotask();
    assert.equal(view.rendered, 0);
    aggregator.handleRects(id, RECTS);
    await nextMacrotask();
    assert.equal(view.rendered, 1);
    await hinter.removeHints(id, OPTIONS, false);
  });

  void test("a letter outside the session's hint letters is not taken as input", async () => {
    hinter.setup("asdf");
    const id = hinter.attachHints();
    await nextMacrotask();
    aggregator.handleRects(id, RECTS);
    await nextMacrotask();
    hinter.hitHint(id, letter("j"));
    assert.equal(view.hits.length, 0);
    assert.equal(firstTargetOf(0).state, "init");
    await hinter.removeHints(id, OPTIONS, false);
  });

  void test("a batch that arrives before any input keeps its targets init", async () => {
    hinter.setup("asdf");
    const id = hinter.attachHints();
    await nextMacrotask();
    aggregator.handleRects(id, RECTS);
    await nextMacrotask();
    assert.equal(firstTargetOf(0).state, "init");
    assert.equal(view.hits.length, 0);
    await hinter.removeHints(id, OPTIONS, false);
  });
});
