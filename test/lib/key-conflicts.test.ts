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

  void test("treats missing Hint Letters as empty", () => {
    const r = computeKeyConflicts({ magicKey: "KeyS" });
    assert.match(r.hintsError ?? "", /empty/);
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

  void test("names both values of the same binding as written", () => {
    const r = computeKeyConflicts({
      hints: "asdf",
      actionKey: "ShiftLeft + Enter",
      cancelKey: "Shift  +  Enter",
    });
    assert.deepEqual(r.messages, [
      'Action Key and Cancel Key are both bound to "ShiftLeft + Enter" and "Shift + Enter".',
    ]);
  });

  void test("allows a hinting key that adds keys to the Peek Key", () => {
    for (const name of ["actionKey", "cancelKey", "cycleKey"]) {
      const r = computeKeyConflicts({
        hints: "asdf",
        magicKey: "Space",
        [name]: "Space + Enter",
      });
      assert.deepEqual(r.messages, [], name);
    }
  });

  void test("reports a hinting key that is part of the Peek Key", () => {
    const r = computeKeyConflicts({
      hints: "asdf",
      magicKey: "Space + KeyQ",
      actionKey: "Space",
    });
    assert.deepEqual([...r.invalid].sort(), ["actionKey", "magicKey"]);
  });

  void test("reports the Cycle Key against the other hinting keys", () => {
    for (const name of ["magicKey", "actionKey", "cancelKey"]) {
      const r = computeKeyConflicts({
        hints: "asdf",
        [name]: "Tab",
        cycleKey: "Tab",
      });
      assert.deepEqual([...r.invalid].sort(), [name, "cycleKey"].sort(), name);
    }
  });

  void test("reports a hinting key that adds only modifiers to the Peek Key", () => {
    const r = computeKeyConflicts({
      hints: "asdf",
      magicKey: "Space",
      actionKey: "Shift + Space",
    });
    assert.deepEqual([...r.invalid].sort(), ["actionKey", "magicKey"]);
  });

  void test("reports a hinting key that adds a Hint Letter to the Peek Key", () => {
    const r = computeKeyConflicts({
      hints: "asdf",
      magicKey: "Space",
      actionKey: "Space + KeyA",
    });
    assert.deepEqual([...r.invalid].sort(), ["actionKey", "magicKey"]);
  });

  void test("reports each pair of keys that fire in the same phase", () => {
    const pairs = [
      ["magicKey", "stickyKey"],
      ["magicKey", "blurKey"],
      ["magicKey", "actionKey"],
      ["magicKey", "cancelKey"],
      ["magicKey", "cycleKey"],
      ["stickyKey", "blurKey"],
      ["actionKey", "cancelKey"],
      ["actionKey", "cycleKey"],
      ["cancelKey", "cycleKey"],
    ] as const;
    for (const [a, b] of pairs) {
      const r = computeKeyConflicts({
        hints: "asdf",
        [a]: "KeyQ",
        [b]: "KeyQ",
      });
      assert.deepEqual([...r.invalid].sort(), [a, b].sort(), `${a} ${b}`);
    }
  });

  void test("names the value once when both are written the same", () => {
    const r = computeKeyConflicts({
      hints: "asdf",
      magicKey: "KeyQ",
      stickyKey: "KeyQ",
    });
    assert.deepEqual(r.messages, [
      'Peek Key and Sticky Key are both bound to "KeyQ".',
    ]);
  });

  void test("reports a hinting key that is part of another hinting key", () => {
    const r = computeKeyConflicts({
      hints: "asdf",
      actionKey: "Enter",
      cancelKey: "KeyQ + Enter",
    });
    assert.deepEqual([...r.invalid].sort(), ["actionKey", "cancelKey"]);
  });

  void test("reports a hinting key that adds a Hint Letter among other keys", () => {
    const r = computeKeyConflicts({
      hints: "asdf",
      magicKey: "Space",
      actionKey: "Space + KeyA + Enter",
    });
    assert.deepEqual([...r.invalid].sort(), ["actionKey", "magicKey"]);
  });

  void test("only treats a whole modifier code as a modifier", () => {
    for (const code of ["IntlShiftLeft", "ShiftLeftExtra"]) {
      const r = computeKeyConflicts({
        hints: "asdf",
        magicKey: "Space",
        actionKey: `Space + ${code}`,
      });
      assert.deepEqual(r.messages, [], code);
    }
  });

  void test("reports each hinting-phase key that types a Hint Letter", () => {
    const labels = [
      ["magicKey", "Peek Key"],
      ["actionKey", "Action Key"],
      ["cancelKey", "Cancel Key"],
      ["cycleKey", "Cycle Key"],
    ] as const;
    for (const [name, label] of labels) {
      const r = computeKeyConflicts({ hints: "ASDF", [name]: "KeyA" });
      assert.deepEqual(r.messages, [`${label} ("a") is also a Hint Letter.`]);
      assert.deepEqual([...r.invalid].sort(), [name, "hints"].sort(), name);
    }
  });

  void test("allows Sticky Key and Blur Key to type a Hint Letter", () => {
    for (const name of ["stickyKey", "blurKey"]) {
      const r = computeKeyConflicts({ hints: "asdf", [name]: "KeyA" });
      assert.deepEqual(r.messages, [], name);
    }
  });

  void test("ignores spaces around a key when matching Hint Letters", () => {
    const r = computeKeyConflicts({ hints: "asdf", actionKey: "  KeyA  " });
    assert.deepEqual(r.messages, ['Action Key ("a") is also a Hint Letter.']);
  });

  void test("reports a key with an empty part, not its Hint Letter", () => {
    for (const actionKey of ["KeyA +", "+ KeyA", "Ctrl +", "KeyQ + + KeyW"]) {
      const r = computeKeyConflicts({ hints: "asdf", actionKey });
      const message = `Action Key ("${actionKey}") is not a valid key.`;
      assert.deepEqual(r.messages, [message], actionKey);
      assert.deepEqual([...r.invalid], ["actionKey"], actionKey);
      assert.deepEqual(
        [...r.patternErrors],
        [["actionKey", message]],
        actionKey,
      );
    }
  });

  void test("reports a modifier name used as a key", () => {
    for (const cancelKey of ["Ctrl", "KeyQ + Shift"]) {
      const r = computeKeyConflicts({ hints: "asdf", cancelKey });
      const message = `Cancel Key ("${cancelKey}") is not a valid key.`;
      assert.deepEqual(r.messages, [message], cancelKey);
      assert.deepEqual([...r.invalid], ["cancelKey"], cancelKey);
      assert.deepEqual(
        [...r.patternErrors],
        [["cancelKey", message]],
        cancelKey,
      );
    }
  });

  void test("reports every key setting that is not a valid key", () => {
    const names = [
      "magicKey",
      "stickyKey",
      "blurKey",
      "actionKey",
      "cancelKey",
      "cycleKey",
    ];
    const r = computeKeyConflicts({
      hints: "asdf",
      ...Object.fromEntries(names.map((name) => [name, "Ctrl +"])),
    });
    assert.deepEqual([...r.patternErrors.keys()], names);
    assert.deepEqual([...r.invalid], names);
    assert.equal(r.messages.length, names.length);
  });

  void test("treats a blank key setting as unbound", () => {
    const r = computeKeyConflicts({ hints: "asdf", actionKey: "  " });
    assert.deepEqual(r.messages, []);
    assert.deepEqual([...r.invalid], []);
    assert.deepEqual([...r.patternErrors], []);
  });

  void test("trims a key setting that is not a valid key in its message", () => {
    const r = computeKeyConflicts({ hints: "asdf", actionKey: " Ctrl + " });
    assert.deepEqual(r.messages, ['Action Key ("Ctrl +") is not a valid key.']);
  });

  void test("allows a key with modifiers that contains a Hint Letter", () => {
    const r = computeKeyConflicts({ hints: "asdf", actionKey: "Ctrl + KeyA" });
    assert.deepEqual(r.messages, []);
  });
});
