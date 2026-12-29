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

  void test("reduce folds from the left like Array#reduce", async () => {
    await fc.assert(
      fc.property(values, (a) => {
        const f = (u: string, e: number) => `(${u}${e})`;
        assert.equal(iters.reduce(a, f, "_"), a.reduce(f, "_"));
      }),
    );
  });

  void test("first returns the first element without pulling the rest, or null", async () => {
    await fc.assert(
      fc.property(values, (a) => {
        const { iterable, state } = counted(a);
        assert.equal(iters.first(iterable), a.length > 0 ? a[0] : null);
        assert.equal(state.pulled, Math.min(a.length, 1));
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

  void test("filter, map and flatMap agree with the Array methods", async () => {
    await fc.assert(
      fc.property(values, threshold, (a, t) => {
        assert.deepEqual(
          Array.from(iters.filter(a, (e) => e < t)),
          a.filter((e) => e < t),
        );
        assert.deepEqual(
          Array.from(iters.map(a, (e) => e * 10)),
          a.map((e) => e * 10),
        );
        const f = (e: number, index: number) =>
          Array.from({ length: e % 3 }, () => [e, index]);
        assert.deepEqual(Array.from(iters.flatMap(a, f)), a.flatMap(f));
      }),
    );
  });

  void test("filter, map and flatMap are lazy", async () => {
    await fc.assert(
      fc.property(values, (a) => {
        for (const make of [
          (i: Iterable<number>) => iters.filter(i, () => true),
          (i: Iterable<number>) => iters.map(i, (e) => e),
          (i: Iterable<number>) => iters.flatMap(i, (e) => [e]),
        ]) {
          const { iterable, state } = counted(a);
          const g = make(iterable);
          assert.equal(state.pulled, 0);
          g.next();
          assert.equal(state.pulled, Math.min(a.length, 1));
        }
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
