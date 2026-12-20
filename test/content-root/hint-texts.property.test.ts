import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { partial } from "../support/fakes.js";
import fc from "fast-check";
import { validateHintLetters } from "../../src/lib/hint-letters.js";

// WHY: HinterContentRoot runs in the root frame only, so parent === window here.
(globalThis as Record<string, unknown>).window = globalThis;
(globalThis as Record<string, unknown>).parent = globalThis;
(globalThis as Record<string, unknown>).document = { body: {} };

const { HinterContentRoot } = await import("../../src/content-root/hinter.js");
type Aggregator = ConstructorParameters<typeof HinterContentRoot>[0];
type View = ConstructorParameters<typeof HinterContentRoot>[1];

/**
 * Runs one hint session in which the rects arrive in batches of `sizes`, and
 * returns the hint texts of each batch.
 */
async function hintBatches(
  letters: string,
  sizes: readonly number[],
): Promise<string[][]> {
  const batches: string[][] = [];
  const done = Promise.withResolvers<void>();
  const aggregator = {
    // eslint-disable-next-line @typescript-eslint/require-await
    async *aggregate() {
      for (const size of sizes) {
        yield Array.from({ length: size }, (_, index): ElementRects => ({
          id: { frameId: 0, index },
          rects: [],
          descriptions: { short: "link" },
        }));
      }
      done.resolve();
    },
    action: () => Promise.resolve(),
  };
  const view = {
    isStarted: () => true,
    render: (targets: HintedElement[]) => {
      batches.push(targets.map((t) => t.hint));
    },
  };
  const hinter = new HinterContentRoot(
    partial<Aggregator>(aggregator),
    partial<View>(view),
  );
  hinter.setup(letters);
  hinter.attachHints();
  await done.promise;
  return batches;
}

const hintLetters = fc
  .uniqueArray(
    fc.oneof(
      fc.constantFrom(...Array.from("asdfjkl;ASDF1.")),
      fc.string({ unit: "grapheme", minLength: 1, maxLength: 1 }),
    ),
    { minLength: 2, maxLength: 30, selector: (c) => c.toLowerCase() },
  )
  .map((chars) => chars.join(""))
  .filter((letters) => validateHintLetters(letters) === null)
  /* WHY: validateHintLetters accepts letters that look the same in uppercase,
     which the default CSS shows (https://github.com/kui/knavi/issues/239). */
  .filter((letters) => {
    const shown = Array.from(letters).map((c) => c.toUpperCase());
    return (
      shown.every((c) => c.length === 1) && new Set(shown).size === shown.length
    );
  });

/* WHY: few letters need long hints to cover the targets, which is where the
   generator builds hints out of earlier ones. */
const letterSets = fc.oneof(hintLetters, fc.constantFrom("as", "asd", "asdf"));

const batchSizes = fc.array(fc.nat({ max: 150 }), {
  minLength: 1,
  maxLength: 5,
});

const sum = (ns: readonly number[]) => ns.reduce((a, b) => a + b, 0);

/** The lengths of the `count` shortest distinct strings over `base` letters. */
function shortestLengths(base: number, count: number): number[] {
  const lengths: number[] = [];
  for (let length = 1; lengths.length < count; length++) {
    const room = Math.min(base ** length, count - lengths.length);
    for (let i = 0; i < room; i++) lengths.push(length);
  }
  return lengths;
}

/** Orders strings by the position of their letters in `letters`. */
function byLetterOrder(letters: string) {
  const rank = (s: string) =>
    Array.from(s)
      .map((c) => String.fromCharCode(letters.indexOf(c) + 1))
      .join("");
  return (a: string, b: string) =>
    rank(a) < rank(b) ? -1 : rank(a) > rank(b) ? 1 : 0;
}

void describe("hint text properties", () => {
  void test("every target gets its own hint made of the hint letters", async () => {
    await fc.assert(
      fc.asyncProperty(letterSets, batchSizes, async (letters, sizes) => {
        const batches = await hintBatches(letters, sizes);
        const hints = batches.flat();

        assert.deepEqual(
          batches.map((b) => b.length),
          sizes.filter((n) => n > 0),
        );
        // WHY: the default CSS shows hints in uppercase.
        assert.equal(
          new Set(hints.map((h) => h.toUpperCase())).size,
          hints.length,
        );
        for (const hint of hints) {
          assert.ok(hint.length > 0);
          assert.ok(Array.from(hint).every((c) => letters.includes(c)));
        }
      }),
    );
  });

  void test("the hints are as short as distinct hints can be", async () => {
    await fc.assert(
      fc.asyncProperty(letterSets, batchSizes, async (letters, sizes) => {
        const hints = (await hintBatches(letters, sizes)).flat();
        assert.deepEqual(
          hints.map((h) => h.length).sort((a, b) => a - b),
          shortestLengths(letters.length, sum(sizes)),
        );
      }),
    );
  });

  void test("every single letter and doubled letter is used before other hints of two letters", async () => {
    await fc.assert(
      fc.asyncProperty(hintLetters, async (letters) => {
        const chars = Array.from(letters);
        const hints = (await hintBatches(letters, [chars.length * 2])).flat();
        assert.deepEqual(
          new Set(hints),
          new Set([...chars, ...chars.map((c) => c + c)]),
        );
      }),
    );
  });

  void test("how the rects are split into batches does not change which hints are used", async () => {
    await fc.assert(
      fc.asyncProperty(letterSets, batchSizes, async (letters, sizes) => {
        const split = (await hintBatches(letters, sizes)).flat();
        const whole = (await hintBatches(letters, [sum(sizes)])).flat();
        assert.deepEqual(new Set(split), new Set(whole));
      }),
    );
  });

  void test("each batch is in the order of the hint letters", async () => {
    await fc.assert(
      fc.asyncProperty(letterSets, batchSizes, async (letters, sizes) => {
        for (const batch of await hintBatches(letters, sizes)) {
          assert.deepEqual(batch, [...batch].sort(byLetterOrder(letters)));
        }
      }),
    );
  });
});
