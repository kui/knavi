import { test } from "node:test";
import assert from "node:assert/strict";

const { Frame, SETTINGS, World } = await import("./fake-bus.js");

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

void test("a path request for a session of a replaced top document does not start hinting in the new one", async () => {
  const w = new World({ deliver: (_to, _m, invoke) => invoke() }, 2);
  w.setupRoot(SETTINGS.hints);
  await w.frames[0].client.attachHints();
  const sessionId = w.rootSession?.id;
  assert.ok(sessionId);

  // WHY: a path nobody reports keeps the lookup asking the frames again.
  void w.deliver(
    "background",
    {
      "@type": "AllRectsRequest",
      sessionId,
      targetPath: ["9"],
      viewport: { x: 0, y: 0, width: 800, height: 600 },
      offsets: { x: 0, y: 0 },
    },
    0,
  );

  // WHY: the top document is replaced while the lookup waits.
  await sleep(10);
  w.acceptedAt.clear();
  w.rootSession = null;
  w.startRoot();
  w.setupRoot(SETTINGS.hints);
  for (let i = 0; i < w.frames.length; i++)
    w.frames[i] = new Frame(w, i, w.frames.length);
  await sleep(150);

  assert.deepEqual(
    w.frames.map((f) => f.client.isHinting),
    [false, false],
  );
  await w.frames[0].client.attachHints();
});
