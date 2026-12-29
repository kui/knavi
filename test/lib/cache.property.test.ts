import { describe, test } from "node:test";
import assert from "node:assert/strict";
import * as fc from "fast-check";
import { Cache, CachedFetcher } from "../../src/lib/cache";

/* WHY: few keys, so that the same key comes up again. */
const keys = fc.array(fc.integer({ min: 0, max: 3 }), { maxLength: 10 });

/** A function that returns a fresh object on each call and logs its keys. */
function computing() {
  const calls: number[] = [];
  const f = (k: number) => {
    calls.push(k);
    return { k };
  };
  return { f, calls };
}

void describe("Cache", () => {
  void test("computes each key once and returns the first result again", async () => {
    await fc.assert(
      fc.property(keys, (ks) => {
        const cache = new Cache<number, { k: number }>();
        const { f, calls } = computing();
        const results = ks.map((k) => cache.getOr(k, f));
        assert.deepEqual(calls, [...new Set(ks)]);
        ks.forEach((k, i) => {
          assert.deepEqual(results[i], { k });
          assert.equal(results[i], results[ks.indexOf(k)]);
        });
      }),
    );
  });

  void test("caches a falsy result", () => {
    const cache = new Cache<string, undefined>();
    let calls = 0;
    const f = () => {
      calls++;
      return undefined;
    };
    cache.getOr("a", f);
    cache.getOr("a", f);
    assert.equal(calls, 1);
  });
});

void describe("CachedFetcher", () => {
  void test("fetches each key once and returns the first result again", async () => {
    await fc.assert(
      fc.property(keys, (ks) => {
        const { f, calls } = computing();
        const fetcher = new CachedFetcher(f);
        const results = ks.map((k) => fetcher.get(k));
        assert.deepEqual(calls, [...new Set(ks)]);
        ks.forEach((k, i) => {
          assert.deepEqual(results[i], { k });
          assert.equal(results[i], results[ks.indexOf(k)]);
        });
      }),
    );
  });
});
