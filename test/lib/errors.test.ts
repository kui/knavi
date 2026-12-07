import { afterEach, beforeEach, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import {
  isTargetGoneError,
  printError,
  printErrorUnlessTargetGone,
} from "../../src/lib/errors";

const GONE = [
  "No tab with id: 12.",
  "No frame with id 3 in tab 12.",
  "Could not establish connection. Receiving end does not exist.",
  "The message port closed before a response was received.",
  "A listener indicated an asynchronous response by returning true, but the Message Port Closed before a response was received",
];

const NOT_GONE = [
  "Tab 12: No tab with id: 12.",
  "No tab with id 12",
  "Error in No frame with id 3",
  "Receiving end exists",
  "port closed",
  "",
];

let errors: unknown[][];
let debugs: unknown[][];

beforeEach(() => {
  errors = [];
  debugs = [];
  mock.method(console, "error", (...args: unknown[]) => errors.push(args));
  mock.method(console, "debug", (...args: unknown[]) => debugs.push(args));
});
afterEach(() => mock.restoreAll());

void describe("isTargetGoneError", () => {
  for (const message of GONE) {
    void it(`is true for ${JSON.stringify(message)}`, () => {
      assert.equal(isTargetGoneError(new Error(message)), true);
    });
  }
  for (const message of NOT_GONE) {
    void it(`is false for ${JSON.stringify(message)}`, () => {
      assert.equal(isTargetGoneError(new Error(message)), false);
    });
  }

  for (const message of GONE) {
    void it(`is true for an error caused by ${JSON.stringify(message)}`, () => {
      const wrapped = new Error("HitHintInTab to tab 12 frame 0 failed", {
        cause: new Error("relayed", { cause: new Error(message) }),
      });
      assert.equal(isTargetGoneError(wrapped), true);
    });
  }

  void it("is false for an error whose causes are not gone errors", () => {
    const wrapped = new Error("X to tab 1 failed", {
      cause: new Error(NOT_GONE[0], { cause: GONE[0] }),
    });
    assert.equal(isTargetGoneError(wrapped), false);
  });

  void it("is false for a value that is not an Error", () => {
    assert.equal(isTargetGoneError(GONE[0]), false);
    assert.equal(isTargetGoneError({ message: GONE[0] }), false);
    assert.equal(isTargetGoneError(null), false);
  });
});

void describe("printError", () => {
  void it("prints the error and each cause in its chain", () => {
    const root = new Error("root");
    const middle = new Error("middle", { cause: root });
    const top = new Error("top", { cause: middle });
    printError(top);
    assert.deepEqual(errors, [
      [top],
      ["  Caused by", middle],
      ["  Caused by", root],
    ]);
  });

  void it("prints a cause that is not an object and stops there", () => {
    const top = new Error("top", { cause: "reason" });
    printError(top);
    assert.deepEqual(errors, [[top], ["  Caused by", "reason"]]);
  });

  void it("prints a value that is not an object once", () => {
    printError("message");
    assert.deepEqual(errors, [["message"]]);
  });
});

void describe("printErrorUnlessTargetGone", () => {
  void it("prints only a debug line for a target-gone error", () => {
    printErrorUnlessTargetGone(new Error(GONE[0]));
    assert.deepEqual(errors, []);
    assert.equal(debugs.length, 1);
  });

  void it("prints any other error", () => {
    const e = new Error("boom");
    printErrorUnlessTargetGone(e);
    assert.deepEqual(errors, [[e]]);
  });
});
