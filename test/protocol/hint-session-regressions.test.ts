import { describe, test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { itemAt } from "../../src/lib/arrays.js";
import type { SingleLetter } from "../../src/lib/strings.js";
import { setImmediate as nextMacrotask } from "node:timers/promises";

/**
 * Delivery orders that broke, or could break, hint sessions (#169, #170,
 * #195), each fixed by hand. SyncHintingState broadcasts wait in each frame's
 * inbox until the test delivers them.
 */

const { assertLettersReachTheirSession } =
  await import("./letter-invariant.js");
const { ManualBus, SETTINGS, World, errors, keyEvent } =
  await import("./fake-bus.js");
type World = InstanceType<typeof World>;
type Frame = World["frames"][number];

async function settle() {
  for (let i = 0; i < 10; i++) await nextMacrotask();
}

const OPTIONS = {
  shiftKey: false,
  altKey: false,
  ctrlKey: false,
  metaKey: false,
};

void describe("hint session ordering across frames", () => {
  let bus: InstanceType<typeof ManualBus>;
  let w: World;
  let A: Frame, B: Frame, C: Frame;

  beforeEach(() => {
    bus = new ManualBus();
    w = new World(bus, 3);
    w.setupRoot(SETTINGS.hints);
    A = itemAt(w.frames, 0);
    B = itemAt(w.frames, 1);
    C = itemAt(w.frames, 2);
  });

  afterEach(() => {
    assert.deepEqual(errors, []);
    assert.deepEqual(w.violations, []);
  });

  void test("(a) a stale false of the previous session after the own attach is ignored", async () => {
    A.client.attachHints().catch(() => undefined);
    await settle();
    A.deliverInbox();
    B.deliverInbox();
    await A.client.removeHints(OPTIONS, false);
    const staleFalse = A.take();

    A.client.attachHints().catch(() => undefined);
    await settle();
    A.deliverInbox();
    staleFalse.forEach((m) => A.receive(m));

    assert.equal(A.client.isHinting, true);
    assert.equal(A.client.ownsSession, true);
  });

  void test("#169 window: a stale false between the AttachHints request and its reply is ignored", async () => {
    A.client.attachHints().catch(() => undefined);
    await settle();
    A.deliverInbox();
    await A.client.removeHints(OPTIONS, false);
    const staleFalse = A.take();

    const release = bus.hold("AttachHintsInTab");
    A.client.attachHints().catch(() => undefined);
    await settle();
    staleFalse.forEach((m) => A.receive(m));
    assert.equal(A.client.isHinting, true);

    release();
    await settle();
    A.deliverInbox();
    assert.equal(A.client.isHinting, true);
  });

  void test("(b) RemoveHints from a frame that still thinks it owns the previous session does not end the newer one", async () => {
    A.client.attachHints().catch(() => undefined);
    await settle();
    B.deliverInbox();
    await B.client.removeHints(OPTIONS, false);
    B.deliverInbox();
    B.client.attachHints().catch(() => undefined);
    await settle();
    B.deliverInbox();
    assert.equal(w.removals, 1);
    // WHY: A's inbox still holds false(s1) and true(s2), so A believes it owns s1.
    assert.equal(A.client.ownsSession, true);

    await A.client.removeHints(OPTIONS, false);
    await settle();
    assert.equal(w.removals, 1);

    await B.client.removeHints(OPTIONS, false);
    assert.equal(w.removals, 2);
  });

  void test("#195: RemoveHints from a frame that still thinks it owns the previous session broadcasts no false", async () => {
    A.client.attachHints().catch(() => undefined);
    await settle();
    B.deliverInbox();
    C.deliverInbox();
    await B.client.removeHints(OPTIONS, false);
    B.deliverInbox();
    B.client.attachHints().catch(() => undefined);
    await settle();
    B.deliverInbox();
    // WHY: A and C still hold false(s1) and true(s2); C has seen only true(s1).
    assert.equal(A.client.ownsSession, true);
    const pending = C.take();

    await A.client.removeHints(OPTIONS, false);
    await settle();
    C.deliverInbox();
    assert.equal(C.client.isHinting, true);

    pending.forEach((m) => C.receive(m));
    assert.equal(C.client.isHinting, true);
    assert.equal(C.client.ownsSession, false);
  });

  void test("(c) a rejected attach from another frame does not clear the live session", async () => {
    A.client.attachHints().catch(() => undefined);
    await settle();
    A.deliverInbox();

    // WHY: B has not received true(s1) yet, so it starts its own attach.
    await assert.rejects(B.client.attachHints(), /already started/);
    await settle();
    A.deliverInbox();
    B.deliverInbox();

    assert.equal(A.client.isHinting, true);
    assert.equal(A.client.ownsSession, true);
    assert.equal(B.client.isHinting, true);
    assert.equal(B.client.ownsSession, false);
  });

  void test("(d) a late true of an older session does not move ownership back", async () => {
    A.client.attachHints().catch(() => undefined);
    await settle();
    B.deliverInbox();
    await A.client.removeHints(OPTIONS, false);
    await settle();
    B.deliverInbox();
    B.client.attachHints().catch(() => undefined);
    await settle();

    const [trueS1, ...rest] = A.take();
    assert.equal(trueS1?.active, true);
    rest.forEach((m) => A.receive(m));
    A.receive(trueS1);

    assert.equal(A.client.isHinting, true);
    assert.equal(A.client.ownsSession, false);
  });

  void test("letters typed in the #169 window reach the new session", async () => {
    A.client.attachHints().catch(() => undefined);
    await settle();
    A.deliverInbox();
    await A.client.removeHints(OPTIONS, false);
    const staleFalse = A.take();

    const release = bus.hold("AttachHintsInTab");
    A.client.attachHints().catch(() => undefined);
    await settle();
    staleFalse.forEach((m) => A.receive(m));
    const hit = A.client.hitHint("a" as SingleLetter);
    release();
    await hit;
    await settle();
    const started = A.inbox.find((m) => m.active === true);
    const hits = bus.rootReceived.filter((m) => m["@type"] === "HitHintInTab");
    assert.equal(hits.length, 1);
    assert.equal(hits[0]?.sessionId, started?.sessionId);
  });

  void test("releasing the magic key before content-root accepts ends the session once in every frame", async () => {
    const release = bus.hold("AttachHintsInTab");
    A.client.attachHints().catch(() => undefined);
    await settle();
    assert.equal(A.client.isHinting, true);
    const removed = A.client.removeHints(OPTIONS, true);
    assert.equal(A.client.isHinting, false);
    release();
    await removed;
    await settle();
    A.deliverInbox();
    B.deliverInbox();
    assert.equal(w.removals, 1);
    assert.equal(A.client.isHinting, false);
    assert.equal(B.client.isHinting, false);

    await A.client.attachHints();
    await settle();
    A.deliverInbox();
    B.deliverInbox();
    assert.equal(A.client.ownsSession, true);
    assert.equal(B.client.isHinting, true);
  });

  void test("a frame whose attach was rejected can still end the live session", async () => {
    await A.client.attachHints();
    await settle();
    await assert.rejects(B.client.attachHints());
    B.deliverInbox();
    assert.equal(B.client.isHinting, true);
    assert.equal(B.client.ownsSession, false);

    await B.client.removeHints(OPTIONS, false);
    await settle();
    A.deliverInbox();
    assert.equal(A.client.isHinting, false);
    assert.equal(w.removals, 1);
  });

  void test("removeHints while content-root's settings are loading ends the session without waiting for them", async () => {
    w.startRoot();
    A.client.attachHints().catch(() => undefined);
    await settle();
    await A.client.removeHints(OPTIONS, false);
    await settle();
    assert.equal(w.removals, 1);
    A.deliverInbox();
    assert.equal(A.client.isHinting, false);

    await A.client.attachHints();
    assert.equal(A.client.ownsSession, true);
  });

  void test("the true broadcast is sent before content-root's settings have loaded", async () => {
    w.startRoot();
    A.client.attachHints().catch(() => undefined);
    await settle();
    assert.deepEqual(
      B.inbox.map((m) => m.active),
      [true],
    );
    B.deliverInbox();
    assert.equal(B.client.isHinting, true);
  });

  function typeLetterInB() {
    return w.stroke(B.frameId, (stroke) => {
      B.keys.handleKeydown(keyEvent("keydown", "KeyA"));
      stroke.letter = stroke.hit;
      return stroke;
    });
  }

  /** Runs one microtask at a time until `done`. */
  async function microtasksUntil(done: () => boolean) {
    for (let i = 0; !done(); i++) {
      assert.ok(i < 100, "reached within 100 microtasks");
      await Promise.resolve();
    }
  }

  void test("a letter typed after the frame gave up its rejected attach, before attachHints() rejects, reaches the live session", async () => {
    A.client.attachHints().catch(() => undefined);
    await settle();
    /* WHY: B attaches before it hears of A's session and is answered after, so
       content-root rejects it while B knows the live session. */
    const release = bus.hold("AttachHintsInTab");
    const attach = w.stroke(B.frameId, (stroke) => {
      B.client.attachHints().catch(() => undefined);
      return stroke.attach;
    });
    await settle();
    B.deliverInbox();
    release();
    await microtasksUntil(() => !B.client.ownsSession);
    assert.equal(attach?.settledAt, undefined);
    const letter = typeLetterInB();
    await settle();

    assert.equal(attach?.sessionId, null);
    assert.equal(letter.arrivals.length, 1);
    assertLettersReachTheirSession(w);
    assert.deepEqual(errors.splice(0), []);
  });

  /** Runs `run` when the next AttachHints reply arrives, before the client sees it. */
  function onNextAttachReply(run: () => void) {
    const runtime = chrome.runtime as unknown as {
      sendMessage: (message: { "@type": string }) => Promise<unknown>;
    };
    const send = runtime.sendMessage;
    runtime.sendMessage = (message) => {
      const reply = send(message);
      if (message["@type"] === "AttachHints") {
        runtime.sendMessage = send;
        void reply.then(run);
      }
      return reply;
    };
  }

  void test("a letter typed after the rejection arrived, before the frame gave up its attach, goes nowhere", async () => {
    let letter: ReturnType<typeof typeLetterInB> | undefined;
    A.client.attachHints().catch(() => undefined);
    await settle();
    const release = bus.hold("AttachHintsInTab");
    onNextAttachReply(() => {
      assert.equal(B.client.ownsSession, true);
      letter = typeLetterInB();
    });
    const attach = w.stroke(B.frameId, (stroke) => {
      B.client.attachHints().catch(() => undefined);
      return stroke.attach;
    });
    await settle();
    B.deliverInbox();
    release();
    await settle();

    assert.equal(attach?.sessionId, null);
    assert.deepEqual(letter?.arrivals, []);
    assertLettersReachTheirSession(w);
    assert.deepEqual(errors.splice(0), []);
  });

  void test("#229: the true broadcast of an attach removed before its reply does not take letters", async () => {
    let letter: ReturnType<typeof typeLetterInB> | undefined;
    onNextAttachReply(() => {
      B.deliverInbox();
      assert.equal(B.client.isHinting, false);
      letter = typeLetterInB();
    });
    w.stroke(B.frameId, () => {
      B.client.attachHints().catch(() => undefined);
    });
    w.stroke(B.frameId, () => {
      B.client.removeHints(OPTIONS, false).catch(() => undefined);
    });
    await settle();

    assert.equal(letter?.hit, undefined);
    assert.deepEqual(letter?.arrivals, []);
    assert.equal(w.removals, 1);
    assertLettersReachTheirSession(w);
  });

  void test("#229: the true broadcast of an earlier removed attach does not take letters after the frame attached and removed again", async () => {
    let letter: ReturnType<typeof typeLetterInB> | undefined;
    onNextAttachReply(() => {
      B.deliverInbox();
      w.stroke(B.frameId, () => {
        B.client.removeHints(OPTIONS, false).catch(() => undefined);
      });
      assert.equal(B.client.isHinting, false);
      letter = typeLetterInB();
    });
    w.stroke(B.frameId, () => {
      B.client.attachHints().catch(() => undefined);
    });
    w.stroke(B.frameId, () => {
      B.client.removeHints(OPTIONS, false).catch(() => undefined);
    });
    w.stroke(B.frameId, () => {
      B.client.attachHints().catch(() => undefined);
    });
    await settle();
    B.deliverInbox();
    await settle();

    assert.equal(letter?.hit, undefined);
    assert.deepEqual(letter?.arrivals, []);
    assert.equal(B.client.isHinting, false);
    assertLettersReachTheirSession(w);
  });

  void test("letters typed before content-root's settings load are filtered by the letters it loads", async () => {
    w.startRoot();
    A.setHints("asdfg");
    w.stroke(A.frameId, () => {
      A.client.attachHints().catch(() => undefined);
    });
    for (const code of ["KeyG", "KeyA"] as const) {
      w.stroke(A.frameId, (stroke) => {
        A.keys.handleKeydown(keyEvent("keydown", code));
        stroke.letter = stroke.hit;
      });
    }
    await settle();
    w.setupRoot(SETTINGS.hints);
    await settle();

    assert.equal(w.rootSession?.hints, SETTINGS.hints);
    assert.equal(w.rootSession.input, "a");
    assert.ok(w.view.targets.length > 0);
    w.checkTargets("after the settings load");
    assertLettersReachTheirSession(w);
  });
});
