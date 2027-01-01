import { describe, test } from "node:test";
import assert from "node:assert/strict";
import * as fc from "fast-check";
import * as iters from "../../src/lib/iters";

/* WHY: small values, so that predicates split the arrays both ways. */
const values = fc.array(fc.integer({ min: 0, max: 5 }), { maxLength: 8 });
const threshold = fc.integer({ min: 0, max: 5 });

/** An iterable over `a` that counts how many elements were pulled. */
function counted<E>(a: E[]) {
  const state = { pulled: 0 };
  const iterable = {
    *[Symbol.iterator]() {
      for (const e of a) {
        state.pulled++;
        yield e;
      }
    },
  };
  return { iterable, state };
}

void describe("iters", () => {
  void test("takeWhile yields the longest prefix that satisfies p, and pulls one element past it", async () => {
    await fc.assert(
      fc.property(values, threshold, (a, t) => {
        const { iterable, state } = counted(a);
        const p = (e: number) => e < t;
        const stop = a.findIndex((e) => !p(e));
        const prefix = stop < 0 ? a : a.slice(0, stop);
        assert.deepEqual([...iters.takeWhile(iterable, p)], prefix);
        assert.equal(state.pulled, stop < 0 ? a.length : stop + 1);
      }),
    );
  });

  void test("last returns the last element, or null", async () => {
    await fc.assert(
      fc.property(values, (a) => {
        assert.equal(iters.last(a), a.length > 0 ? a.at(-1) : null);
      }),
    );
  });

  void test("zip pairs elements up to the shorter iterable", async () => {
    await fc.assert(
      fc.property(values, values, (a, b) => {
        const n = Math.min(a.length, b.length);
        assert.deepEqual(
          [...iters.zip(a, b)],
          a.slice(0, n).map((e, i) => [e, b[i]]),
        );
      }),
    );
  });
});
