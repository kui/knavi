import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { computeKeyConflicts } from "../../src/lib/key-conflicts";

void describe("computeKeyConflicts", () => {
  void test("reports no problem for valid Hint Letters", () => {
    const r = computeKeyConflicts({ hints: "asdf" });
    assert.equal(r.hintsError, null);
    assert.equal(r.invalid.has("hints"), false);
  });

  void test("marks empty Hint Letters invalid", () => {
    const r = computeKeyConflicts({ hints: "" });
    assert.match(r.hintsError ?? "", /empty/);
    assert.equal(r.invalid.has("hints"), true);
    assert.deepEqual(r.messages, [r.hintsError]);
  });

  void test("marks a single Hint Letter invalid", () => {
    const r = computeKeyConflicts({ hints: "a" });
    assert.match(r.hintsError ?? "", /at least two/);
    assert.equal(r.invalid.has("hints"), true);
  });

  void test("keeps key conflicts apart from the Hint Letters error", () => {
    const r = computeKeyConflicts({
      hints: "asdf",
      magicKey: "KeyA",
    });
    assert.equal(r.hintsError, null);
    assert.equal(r.invalid.has("hints"), true);
  });

  void test("treats the same keys in another order as the same binding", () => {
    const r = computeKeyConflicts({
      hints: "asdf",
      magicKey: "KeyQ + KeyW",
      stickyKey: "KeyW + KeyQ",
    });
    assert.deepEqual([...r.invalid].sort(), ["magicKey", "stickyKey"]);
    assert.match(r.messages[0] ?? "", /both bound/);
  });

  void test("treats a left or right modifier key as the modifier", () => {
    const r = computeKeyConflicts({
      hints: "asdf",
      actionKey: "ShiftLeft + Enter",
      cancelKey: "Shift + Enter",
    });
    assert.deepEqual([...r.invalid].sort(), ["actionKey", "cancelKey"]);
  });

  void test("reports a binding whose keys are part of another", () => {
    const r = computeKeyConflicts({
      hints: "asdf",
      magicKey: "Space",
      stickyKey: "Space + KeyQ",
    });
    assert.deepEqual([...r.invalid].sort(), ["magicKey", "stickyKey"]);
    assert.deepEqual(r.messages, [
      'Pressing Sticky Key ("Space + KeyQ") also triggers Peek Key ("Space").',
    ]);
  });

  void test("allows bindings that share only some keys", () => {
    const r = computeKeyConflicts({
      hints: "asdf",
      magicKey: "Space + KeyQ",
      stickyKey: "Space + KeyW",
    });
    assert.deepEqual(r.messages, []);
  });
});
