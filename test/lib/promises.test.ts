import { afterEach, beforeEach, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import { wait } from "../../src/lib/promises";
import { setImmediate as nextMacrotask } from "node:timers/promises";
import { getEventListeners } from "node:events";

/** Settles to "resolved", the rejection reason, or "pending". */
async function state(p: Promise<void>) {
  let result: unknown = "pending";
  void p.then(
    () => (result = "resolved"),
    (e: unknown) => (result = e),
  );
  await nextMacrotask();
  return result;
}

const realClearTimeout = globalThis.clearTimeout;

void describe("wait", () => {
  beforeEach(() => mock.timers.enable({ apis: ["setTimeout"] }));
  afterEach(() => {
    mock.restoreAll();
    mock.timers.reset();
    assert.equal(globalThis.clearTimeout, realClearTimeout);
  });

  void it("resolves after ms and not before", async () => {
    const p = wait(100);
    mock.timers.tick(99);
    assert.equal(await state(p), "pending");
    mock.timers.tick(1);
    assert.equal(await state(p), "resolved");
  });

  void it("resolves without a signal that aborts", async () => {
    const p = wait(100, new AbortController().signal);
    mock.timers.tick(100);
    assert.equal(await state(p), "resolved");
  });

  void it("rejects with the reason of an already aborted signal", async () => {
    const reason = new Error("stop");
    assert.equal(await state(wait(100, AbortSignal.abort(reason))), reason);
  });

  void it("rejects with the reason when the signal aborts while waiting", async () => {
    const controller = new AbortController();
    const p = wait(100, controller.signal);
    mock.timers.tick(50);
    const reason = new Error("stop");
    controller.abort(reason);
    assert.equal(await state(p), reason);
  });

  for (const [label, abort] of [
    ["already aborted", (c: AbortController) => c.abort("stop")],
    ["aborting later", null],
  ] as const) {
    void it(`rejects with an AbortError for a reason that is not an Error (${label})`, async () => {
      const controller = new AbortController();
      abort?.(controller);
      const p = wait(100, controller.signal);
      if (!abort) controller.abort("stop");
      const error = await state(p);
      assert.ok(error instanceof DOMException);
      assert.equal(error.name, "AbortError");
    });
  }

  void it("stops the timer when the signal aborts", async () => {
    const clear = mock.method(globalThis, "clearTimeout");
    const controller = new AbortController();
    const p = wait(100, controller.signal);
    controller.abort(new Error("stop"));
    await state(p);
    assert.equal(clear.mock.callCount(), 1);
  });

  void it("removes its abort listener from the signal once it resolves", async () => {
    const controller = new AbortController();
    const p = wait(100, controller.signal);
    assert.equal(getEventListeners(controller.signal, "abort").length, 1);
    mock.timers.tick(100);
    assert.equal(await state(p), "resolved");
    assert.equal(getEventListeners(controller.signal, "abort").length, 0);
  });
});
