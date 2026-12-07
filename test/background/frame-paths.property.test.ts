import { describe, test } from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";

/* WHY: dropped duplicate reports are logged, once per generated collision. */
console.debug = () => undefined;

const framePaths = await import("../../src/background/frame-paths.js");

const TAB = 500;
const SESSION = 1;
/* WHY: every report precedes the await, so a lookup only runs into this when
   the table is broken, and shrinking then repeats the wait. */
const TIMEOUT_MS = 100;

/* WHY: few distinct segments, so that generated paths often share prefixes
   and often collide. */
const path = fc.array(fc.constantFrom("0", "1", "s0", "0,s0", '"'), {
  minLength: 1,
  maxLength: 4,
});
const pathKey = (p: readonly string[]) => JSON.stringify(p);

/** The paths of a frame tree below the top frame; frame i + 1 is at index i. */
const framePathSets = fc.uniqueArray(path, {
  maxLength: 8,
  selector: pathKey,
});

void describe("frame path table properties", () => {
  void test("every path resolves to the frame that reported it, whether looked up before or after", async () => {
    await fc.assert(
      fc.asyncProperty(
        framePathSets.chain((paths) =>
          fc.record({
            paths: fc.constant(paths),
            // WHY: a shuffle of one report and one lookup per frame.
            steps: fc.shuffledSubarray(
              paths.flatMap((_, i) => [
                { report: true, i },
                { report: false, i },
              ]),
              { minLength: paths.length * 2 },
            ),
          }),
        ),
        async ({ paths, steps }) => {
          framePaths.forgetTab(TAB);
          framePaths.reset(TAB, { sessionId: SESSION, hintLetters: null });
          const found: Promise<number | undefined>[] = [];
          for (const { report, i } of steps) {
            if (report) framePaths.report(TAB, paths[i], i + 1);
            else
              found[i] = framePaths.lookup(TAB, SESSION, paths[i], {
                timeoutMs: TIMEOUT_MS,
              });
          }
          assert.deepEqual(
            await Promise.all(found),
            paths.map((_, i) => i + 1),
          );
        },
      ),
    );
  });

  void test("a path stays with the first frame that reported it", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.record({ path, frameId: fc.integer({ min: 1, max: 9 }) }), {
          maxLength: 20,
        }),
        async (reports) => {
          framePaths.forgetTab(TAB);
          framePaths.reset(TAB, { sessionId: SESSION, hintLetters: null });
          const first = new Map<string, number>();
          for (const r of reports) {
            framePaths.report(TAB, r.path, r.frameId);
            if (!first.has(pathKey(r.path))) {
              first.set(pathKey(r.path), r.frameId);
            }
          }
          for (const r of reports) {
            assert.equal(
              await framePaths.lookup(TAB, SESSION, r.path, {
                timeoutMs: TIMEOUT_MS,
              }),
              first.get(pathKey(r.path)),
            );
          }
        },
      ),
    );
  });
});
