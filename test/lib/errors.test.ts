import { afterEach, beforeEach, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import { printError } from "../../src/lib/errors";

let errors: unknown[][];

beforeEach(() => {
  errors = [];
  mock.method(console, "error", (...args: unknown[]) => errors.push(args));
});
afterEach(() => mock.restoreAll());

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
