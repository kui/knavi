import { test } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
import { itemAt } from "../../src/lib/arrays.js";
import type { KeyCode, Stroke } from "./fake-bus.js";
import { assertLettersReachTheirSession } from "./letter-invariant.js";

/**
 * Runs the hint session protocol of several frames, the background and
 * content-root in one process. Every message delivery and every reply is a
 * task of a fast-check scheduler, so each run delivers them in a different
 * order, interleaved with the user's key events. Rects are collected through
 * the background's AllRectsRequest routing and frame path table, from frames
 * nested in one another.
 */

const { KEYS, SETTINGS, World, errors, keyEvent, schedulerBus } =
  await import("./fake-bus.js");
type World = InstanceType<typeof World>;

/* WHY: a bug that needs two sessions in a rare delivery order shows up in
   about one run in 1500; raise the count to search harder locally. */
const NUM_RUNS = Number(process.env.KNAVI_PROTOCOL_RUNS ?? 3000);
const FRAME_COUNT = 3;
/** Differs from SETTINGS.hints in both directions: it lacks "a" and adds "g". */
const OTHER_HINTS = "sdfg";

interface KeyAction {
  frame: number;
  type: "keydown" | "keyup" | "blur";
  code: KeyCode;
}

/**
 * The user types a hint letter with no other key held, so unlike a bare
 * keydown of it, a stuck Action or Cycle Key cannot claim it.
 */
interface LetterAction {
  frame: number;
  type: "letter";
  code: "KeyA" | "KeyG";
}

/** The frame's page starts or stops matching the blacklist, e.g. an in-page navigation. */
interface BlacklistAction {
  frame: number;
  type: "blacklist";
  match: boolean;
}

/** A frame applies a Hint Letters change, whenever its reload finishes. */
interface HintsAction {
  frame: number;
  type: "hints";
  hints: string;
}

/** Content-root applies a Hint Letters change. */
interface RootHintsAction {
  type: "rootHints";
  hints: string;
}

type Action =
  KeyAction | LetterAction | BlacklistAction | HintsAction | RootHintsAction;

const keyAction: fc.Arbitrary<KeyAction> = fc.record({
  frame: fc.integer({ min: 0, max: FRAME_COUNT - 1 }),
  type: fc.constantFrom("keydown", "keyup", "blur"),
  code: fc.constantFrom(...(Object.keys(KEYS) as KeyCode[])),
});

const letterAction: fc.Arbitrary<LetterAction> = fc.record({
  frame: fc.integer({ min: 0, max: FRAME_COUNT - 1 }),
  type: fc.constant("letter"),
  code: fc.constantFrom("KeyA", "KeyG"),
});

const blacklistAction: fc.Arbitrary<BlacklistAction> = fc.record({
  frame: fc.integer({ min: 0, max: FRAME_COUNT - 1 }),
  type: fc.constant("blacklist"),
  match: fc.boolean(),
});

const hints = fc.constantFrom(SETTINGS.hints, OTHER_HINTS);

const hintsAction: fc.Arbitrary<HintsAction> = fc.record({
  frame: fc.integer({ min: 0, max: FRAME_COUNT - 1 }),
  type: fc.constant("hints"),
  hints,
});

const rootHintsAction: fc.Arbitrary<RootHintsAction> = fc.record({
  type: fc.constant("rootHints"),
  hints,
});

const action: fc.Arbitrary<Action> = fc.oneof(
  { arbitrary: keyAction, weight: 4 },
  { arbitrary: letterAction, weight: 2 },
  { arbitrary: blacklistAction, weight: 1 },
  { arbitrary: hintsAction, weight: 1 },
  { arbitrary: rootHintsAction, weight: 1 },
);

function press(w: World, a: Action) {
  if (a.type === "rootHints") {
    w.setupRoot(a.hints);
    return;
  }
  const f = itemAt(w.frames, a.frame);
  if (a.type === "hints") {
    f.setHints(a.hints);
    return;
  }
  w.stroke(a.frame, (stroke) => {
    switch (a.type) {
      case "blacklist":
        f.setBlacklisted(a.match);
        return;
      case "blur":
        f.keys.handleBlur();
        return;
      case "keyup":
        f.keys.handleKeyup(keyEvent("keyup", a.code));
        return;
      case "keydown":
        f.keys.handleKeydown(keyEvent("keydown", a.code));
        stroke.letter = stroke.hit;
        return;
      case "letter":
        typeLetter(w, a, stroke);
    }
  });
}

function typeLetter(w: World, a: LetterAction, stroke: Stroke) {
  const f = itemAt(w.frames, a.frame);
  const key = KEYS[a.code];
  f.keys.handleBlur();
  const expected =
    !f.blacklisted &&
    f.client.isHinting &&
    (f.client.hintLetters ?? f.hints).includes(key);
  const taken = f.keys.handleKeydown(keyEvent("keydown", a.code));
  if (taken !== expected)
    w.violations.push(
      `frame ${a.frame} took letter ${key}: ${taken}, expected ${expected}`,
    );
  if (expected) stroke.letter = key;
}

/** Errors the protocol reports by design, not bugs. */
function isExpectedError(e: unknown) {
  /* WHY: two frames can start a session at once; content-root accepts the
     first and rejects the other. */
  return e instanceof Error && e.message.includes("already started hinting");
}

function assertSettled(w: World) {
  const hinting = w.frames.map((f) => f.client.isHinting);
  assert.deepEqual(
    hinting,
    hinting.map(() => w.view.started),
    "every frame agrees with content-root on whether a session is live",
  );
  const owners = w.frames.filter((f) => f.client.ownsSession).length;
  assert.equal(
    owners,
    w.view.started ? 1 : 0,
    "a live session has exactly one owning frame",
  );
  assert.equal(
    w.frames.some((f) => f.blacklisted && f.client.ownsSession),
    false,
    "a frame whose blacklist matches owns no session",
  );
  if (w.view.started) {
    assert.deepEqual(
      [...new Set(w.view.targets.map((t) => t.id.frameId))].sort(
        (a, b) => a - b,
      ),
      w.frames.map((f) => f.frameId),
      "every frame's rects reach content-root",
    );
  }
  assert.deepEqual(
    w.unconfirmedFalses,
    [],
    "SyncHintingState(false) is broadcast only for a session content-root confirmed live",
  );
  assert.deepEqual(
    errors.filter((e) => !isExpectedError(e)),
    [],
  );
  w.checkTargets("once settled");
  assert.deepEqual(w.violations, []);
  assertLettersReachTheirSession(w);
}

/** Types letters, so call it once the session has settled. */
async function assertHintLetters(w: World, s: fc.Scheduler) {
  const session = w.rootSession;
  if (!w.view.started || !session) return;
  const typed: Stroke[] = [];
  for (const f of w.frames) {
    if (f.blacklisted) continue;
    for (const code of ["KeyA", "KeyG"] as const) {
      press(w, { frame: f.frameId, type: "letter", code });
      const stroke = w.strokes.at(-1);
      assert.ok(stroke);
      assert.equal(
        stroke.letter !== undefined,
        session.hints?.includes(KEYS[code]),
        `frame ${f.frameId} takes ${code} iff it is a hint letter of the session`,
      );
      if (stroke.letter !== undefined) typed.push(stroke);
    }
    f.keys.handleBlur();
  }
  await s.waitIdle();
  for (const stroke of typed) {
    assert.deepEqual(
      stroke.arrivals.map((a) => [a.sessionId, a.taken]),
      [[session.id, true]],
      `the live session takes letter ${stroke.letter} of frame ${stroke.frameId}`,
    );
  }
  assertSettled(w);
}

function labelOf(a: Action): string {
  switch (a.type) {
    case "letter":
      return `letter ${a.code} in frame ${a.frame}`;
    case "blacklist":
      return `blacklist ${a.match} in frame ${a.frame}`;
    case "hints":
      return `hints ${a.hints} in frame ${a.frame}`;
    case "rootHints":
      return `hints ${a.hints} in content-root`;
    case "blur":
    case "keydown":
    case "keyup":
      return `${a.type} ${a.code} in frame ${a.frame}`;
  }
}

void test("frames, the background and content-root settle on one session state in any delivery order", async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.scheduler(),
      fc.array(action, { maxLength: 16 }),
      async (s, actions) => {
        const w = new World(schedulerBus(s), FRAME_COUNT);
        w.setupRoot(SETTINGS.hints);
        s.scheduleSequence(
          actions.map((a) => ({
            label: labelOf(a),
            builder: () => {
              press(w, a);
              return Promise.resolve();
            },
          })),
        );
        await s.waitIdle();
        assertSettled(w);
        await assertHintLetters(w, s);

        /* WHY: whatever state the actions left, the user can still end the
           session from any frame. */
        const f = itemAt(w.frames, FRAME_COUNT - 1);
        f.keys.handleBlur();
        press(w, { frame: f.frameId, type: "keydown", code: "Escape" });
        await s.waitIdle();
        assertSettled(w);
        assert.equal(w.view.started, false, "Escape ends the session");

        /* WHY: and can start the next one, from a frame other than the one
           that ended it. */
        const g = itemAt(w.frames, 0);
        press(w, { frame: g.frameId, type: "blacklist", match: false });
        g.keys.handleBlur();
        press(w, { frame: g.frameId, type: "keydown", code: "KeyQ" });
        await s.waitIdle();
        assertSettled(w);
        assert.equal(w.view.started, true, "the sticky key starts a session");
        assert.equal(g.client.ownsSession, true);
        await assertHintLetters(w, s);

        /* WHY: a frame that does not own the session can still end it after
           its page starts matching the blacklist (#196). */
        const h = itemAt(w.frames, 1);
        press(w, { frame: h.frameId, type: "blacklist", match: true });
        await s.waitIdle();
        assert.equal(w.view.started, true, "the owner's session stays live");
        h.keys.handleBlur();
        press(w, { frame: h.frameId, type: "keydown", code: "Escape" });
        await s.waitIdle();
        assertSettled(w);
        assert.equal(
          w.view.started,
          false,
          "Escape from a blacklisted frame ends the session",
        );
      },
    ),
    { numRuns: NUM_RUNS },
  );
});
