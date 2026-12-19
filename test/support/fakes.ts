import assert from "node:assert/strict";
import { isSingleLetter, type SingleLetter } from "../../src/lib/strings.js";

/**
 * Types `members` as a `T` that has only some of its members. Use `fake()`
 * when the values are fakes themselves.
 */
export function partial<T extends object>(members: Partial<T>): T {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- WHY: a test gives only the members the code under test reads.
  return members as T;
}

/**
 * Types a fake as the `T` it stands in for. Checks the names of its members
 * but not their types, so prefer `partial()` when the values are real.
 */
export function fake<T extends object>(members: {
  [K in keyof T]?: unknown;
}): T {
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- WHY: Node.js lacks the real DOM and Chrome objects.
  return members as T;
}

export function letter(s: string): SingleLetter {
  assert.ok(isSingleLetter(s));
  return s;
}
