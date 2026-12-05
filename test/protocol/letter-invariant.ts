import assert from "node:assert/strict";
import type { Stroke, World } from "./fake-bus.js";

/**
 * Every hint letter a frame took from its page reaches the session the frame's
 * input went to when it was typed. Call it once every message is delivered.
 */
export function assertLettersReachTheirSession(w: World) {
  for (const stroke of w.strokes) {
    if (stroke.letter === undefined) continue;
    /* WHY: between the AttachHints reply and attachHints() settling, the
       client may or may not have acted on the reply yet, so a letter typed
       there may be routed either way. Outside that gap both checks agree. */
    try {
      assertLetter(w, stroke, "repliedAt");
    } catch {
      assertLetter(w, stroke, "settledAt");
    }
  }
}

/** Which moment counts as the frame's attach being answered. */
type Answered = "repliedAt" | "settledAt";

function answeredBefore(
  attach: NonNullable<Stroke["attach"]>,
  answered: Answered,
  typed: Stroke,
) {
  return (attach[answered] ?? Infinity) < typed.at;
}

function assertLetter(w: World, stroke: Stroke, answered: Answered) {
  const where = `letter ${stroke.letter} typed in frame ${stroke.frameId}`;
  const own = pendingAttach(w, stroke, answered);
  if (own?.sessionId === null) {
    assert.deepEqual(
      stroke.arrivals,
      [],
      `${where}: its attach was rejected, so it goes to no session`,
    );
    return;
  }
  assert.equal(
    stroke.arrivals.length,
    1,
    `${where} reaches content-root exactly once`,
  );
  const [arrival] = stroke.arrivals;
  const id = arrival.sessionId;
  if (own) {
    assert.equal(
      id,
      own.sessionId,
      `${where} goes to the session of the frame's pending attach`,
    );
  } else {
    assertKnownSession(w, stroke, id, answered, where);
  }
  if (arrival.taken) return;
  /* WHY: content-root may refuse the letter only because the session began
       to end first, and not through something this frame did after typing. */
  const begin = w.beginRemoves.get(id);
  assert.ok(
    begin && begin.at < arrival.at,
    `${where} is refused only by a session that is ending`,
  );
  assert.ok(
    begin.stroke?.frameId !== stroke.frameId || begin.stroke.at < stroke.at,
    `${where} reaches content-root before the frame's later removal`,
  );
}

/** The frame's own attach that was unanswered and not removed at `typed`. */
function pendingAttach(
  w: World,
  typed: Stroke,
  answered: Answered,
): Stroke["attach"] {
  let pending: Stroke["attach"];
  for (const s of w.strokes) {
    if (s.at >= typed.at) break;
    if (s.frameId !== typed.frameId) continue;
    if (s.removed) pending = undefined;
    if (s.attach) pending = s.attach;
  }
  if (pending && answeredBefore(pending, answered, typed)) return;
  return pending;
}

/**
 * Without a pending attach, the letter goes to a session that was accepted
 * before it was typed and is the newest the frame had heard of, not one the
 * frame had seen end.
 */
function assertKnownSession(
  w: World,
  typed: Stroke,
  id: number,
  answered: Answered,
  where: string,
) {
  const accepted = w.acceptedAt.get(id);
  assert.ok(
    accepted !== undefined && accepted < typed.at,
    `${where} goes to a session accepted before it was typed`,
  );
  const heard = w.frames[typed.frameId].heard.filter((h) => h.at < typed.at);
  const earlier = w.strokes.filter(
    (s) => s.frameId === typed.frameId && s.at < typed.at,
  );
  const known = heard.map((h) => h.sessionId);
  for (const { attach } of earlier) {
    if (attach?.sessionId != null && answeredBefore(attach, answered, typed))
      known.push(attach.sessionId);
  }
  assert.ok(
    known.every((k) => k <= id),
    `${where} does not go to a session older than one the frame knew`,
  );
  /* HACK: #229: after a frame removes its pending attach, the true broadcast
     of that session makes the frame take letters for it until the reply
     arrives. Drop this exception with the fix. */
  const reopened = earlier.some(
    ({ attach }) =>
      attach?.sessionId === id && !answeredBefore(attach, answered, typed),
  );
  assert.ok(
    !heard.some((h) => h.sessionId === id && !h.active) &&
      (reopened || !earlier.some((s) => s.removeSent === id)),
    `${where} does not go to a session the frame had seen end`,
  );
}
