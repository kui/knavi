import { beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import type { SingleLetter } from "../../src/lib/strings.js";
import { setImmediate as nextMacrotask } from "node:timers/promises";

let sent: string[] = [];
let messages: unknown[] = [];
let releaseRemove: () => void = () => undefined;
let releaseAttach: () => void = () => undefined;
let failAttach = false;
let nextSessionId = 1;
(globalThis as Record<string, unknown>).chrome = {
  runtime: {
    sendMessage: async (msg: {
      "@type": string;
      key?: string;
      sessionId?: number;
    }) => {
      const fail = failAttach;
      messages.push(msg);
      // WHY: record at send time so the order reflects when each message was sent.
      const id = msg.sessionId === undefined ? "" : `@${msg.sessionId}`;
      sent.push(
        msg.key === undefined
          ? msg["@type"]
          : `${msg["@type"]}:${msg.key}${id}`,
      );
      if (msg["@type"] === "RemoveHints") {
        await new Promise<void>((resolve) => void (releaseRemove = resolve));
      }
      if (msg["@type"] === "AttachHints") {
        // WHY: the real AttachHints is answered once content-root starts the session.
        await new Promise<void>((resolve) => void (releaseAttach = resolve));
        if (fail) return { error: { name: "Error", message: "attach failed" } };
        return {
          response: { sessionId: nextSessionId++, hintLetters: "asdf" },
        };
      }
      return { response: undefined };
    },
  },
};

const { default: HinterClient, TabSession } =
  await import("../../src/lib/hinter-client.js");
/** The token of the latest AttachHints sent. */
const ownToken = () => {
  const attach = messages.findLast(
    (m): m is { "@type": "AttachHints"; token: string } =>
      (m as { "@type": string })["@type"] === "AttachHints",
  );
  assert.ok(attach);
  return attach.token;
};
const options = {
  shiftKey: false,
  altKey: false,
  ctrlKey: false,
  metaKey: false,
};

void describe("TabSession", () => {
  void test("keeps the live session's hint letters", () => {
    const s = new TabSession();
    s.apply({ active: true, sessionId: 1, hintLetters: "asdf" });
    assert.equal(s.hintLetters, "asdf");
    s.apply({ active: false, sessionId: 1 });
    assert.equal(s.hintLetters, null);
    s.apply({ active: true, sessionId: 2, hintLetters: "jkl;" });
    assert.equal(s.hintLetters, "jkl;");
  });

  void test("drops updates older than the latest id", () => {
    const s = new TabSession();
    assert.equal(
      s.apply({ active: true, sessionId: 2, hintLetters: null }),
      true,
    );
    assert.equal(s.apply({ active: false, sessionId: 1 }), false);
    assert.equal(
      s.apply({ active: true, sessionId: 1, hintLetters: null }),
      false,
    );
    assert.equal(s.id, 2);
  });

  void test("a true after the false of the same id does not revive it", () => {
    const s = new TabSession();
    assert.equal(s.apply({ active: false, sessionId: 3 }), true);
    assert.equal(
      s.apply({ active: true, sessionId: 3, hintLetters: null }),
      false,
    );
    assert.equal(s.id, null);
  });

  void test("a duplicate true is applied as a no-op", () => {
    const s = new TabSession();
    s.apply({ active: true, sessionId: 1, hintLetters: null });
    assert.equal(
      s.apply({ active: true, sessionId: 1, hintLetters: null }),
      true,
    );
    assert.equal(s.id, 1);
  });
});

void describe("HinterClient", () => {
  beforeEach(() => {
    sent = [];
    messages = [];
    releaseRemove = () => undefined;
    releaseAttach = () => undefined;
    failAttach = false;
    nextSessionId = 1;
  });

  void test("keys typed while the previous RemoveHints is pending are sent in order after attach", async () => {
    nextSessionId = 2;
    const client = new HinterClient();
    client.syncHinting({
      active: true,
      sessionId: 1,
      hintLetters: null,
      token: "other",
    });
    const removing = client.removeHints(options, true);
    await nextMacrotask();

    const attaching = client.attachHints();
    // WHY: the keyboard handler routes letters to hitHint only when isHinting.
    assert.equal(client.isHinting, true);
    const hits = [
      client.hitHint("a" as SingleLetter),
      client.hitHint("s" as SingleLetter),
    ];
    await nextMacrotask();
    assert.deepEqual(sent, ["RemoveHints"]);

    releaseRemove();
    await removing;
    await nextMacrotask();
    assert.deepEqual(sent, ["RemoveHints", "AttachHints"]);
    releaseAttach();
    await attaching;
    await Promise.all(hits);
    assert.deepEqual(sent, [
      "RemoveHints",
      "AttachHints",
      "HitHint:a@2",
      "HitHint:s@2",
    ]);
  });

  void test("a failed AttachHints resets isHinting", async () => {
    failAttach = true;
    const client = new HinterClient();
    const attaching = client.attachHints();
    await nextMacrotask();
    assert.equal(client.isHinting, true);

    releaseAttach();
    await assert.rejects(attaching, /attach failed/);
    assert.equal(client.isHinting, false);
  });

  void test("removeHints of a failed attach sends nothing", async () => {
    failAttach = true;
    const client = new HinterClient();
    const attaching = client.attachHints().catch(() => undefined);
    await nextMacrotask();

    const removing = client.removeHints(options, false);
    releaseAttach();
    await attaching;
    await removing;
    assert.deepEqual(sent, ["AttachHints"]);
  });

  void test("cycleHint typed while the previous RemoveHints is pending is sent after attach", async () => {
    nextSessionId = 2;
    const client = new HinterClient();
    client.syncHinting({
      active: true,
      sessionId: 1,
      hintLetters: null,
      token: "other",
    });
    const removing = client.removeHints(options, true);
    await nextMacrotask();

    const attaching = client.attachHints();
    const cycling = client.cycleHint();
    await nextMacrotask();
    assert.deepEqual(sent, ["RemoveHints"]);

    releaseRemove();
    await removing;
    await nextMacrotask();
    releaseAttach();
    await attaching;
    await cycling;
    assert.deepEqual(sent, ["RemoveHints", "AttachHints", "CycleHint"]);
  });

  void test("removeHints right after hitHint is sent after the queued key", async () => {
    const client = new HinterClient();
    const attaching = client.attachHints();
    const hit = client.hitHint("a" as SingleLetter);
    const removing = client.removeHints(options, false);
    assert.equal(client.isHinting, false);
    await nextMacrotask();
    releaseAttach();
    await attaching;
    await nextMacrotask();
    releaseRemove();
    await Promise.all([hit, removing]);
    assert.deepEqual(sent, ["AttachHints", "HitHint:a@1", "RemoveHints"]);
  });

  void test("a late failure of an older attach does not reset a newer session", async () => {
    failAttach = true;
    const client = new HinterClient();
    const first = client.attachHints().catch(() => undefined);
    await nextMacrotask();
    const releaseFirst = releaseAttach;
    failAttach = false;

    const removing = client.removeHints(options, false);
    const second = client.attachHints();
    assert.equal(client.isHinting, true);

    releaseFirst();
    await first;
    await removing;
    assert.equal(client.isHinting, true);

    await nextMacrotask();
    releaseAttach();
    await second;
    assert.equal(client.isHinting, true);
    assert.equal(client.ownsSession, true);
    assert.deepEqual(sent, ["AttachHints", "AttachHints"]);
  });

  void test("a removeHints typed while attach waits for the previous RemoveHints is sent after AttachHints", async () => {
    const client = new HinterClient();
    client.syncHinting({
      active: true,
      sessionId: 1,
      hintLetters: null,
      token: "other",
    });
    const first = client.removeHints(options, true);
    await nextMacrotask();
    const attaching = client.attachHints();
    const second = client.removeHints(options, true);
    await nextMacrotask();
    assert.deepEqual(sent, ["RemoveHints"]);

    releaseRemove();
    await first;
    await nextMacrotask();
    releaseAttach();
    await attaching;
    await nextMacrotask();
    assert.deepEqual(sent, ["RemoveHints", "AttachHints", "RemoveHints"]);

    releaseRemove();
    await second;
    assert.equal(client.isHinting, false);
  });

  void test("a late false of the previous session while attach is pending keeps hinting", async () => {
    nextSessionId = 2;
    const client = new HinterClient();
    client.syncHinting({
      active: true,
      sessionId: 1,
      hintLetters: null,
      token: "other",
    });
    const removing = client.removeHints(options, true);
    const attaching = client.attachHints();

    client.syncHinting({ active: false, sessionId: 1 });
    assert.equal(client.isHinting, true);
    await nextMacrotask();
    releaseRemove();
    await removing;
    await nextMacrotask();
    client.syncHinting({ active: false, sessionId: 1 });
    assert.equal(client.isHinting, true);
    releaseAttach();
    await attaching;
    client.syncHinting({ active: false, sessionId: 1 });
    assert.equal(client.isHinting, true);
    assert.equal(client.ownsSession, true);

    client.syncHinting({ active: false, sessionId: 2 });
    assert.equal(client.isHinting, false);
  });

  void test("the own reply counts as the start even before the true broadcast", async () => {
    const client = new HinterClient();
    const attaching = client.attachHints();
    await nextMacrotask();
    releaseAttach();
    await attaching;
    assert.equal(client.ownsSession, true);
    client.syncHinting({
      active: true,
      sessionId: 1,
      hintLetters: null,
      token: "other",
    });
    assert.equal(client.ownsSession, true);
  });

  void test("after removing a pending attach, another frame's live session takes the input", async () => {
    nextSessionId = 1;
    const client = new HinterClient();
    const attaching = client.attachHints();
    await nextMacrotask();
    const removing = client.removeHints(options, false);
    assert.equal(client.isHinting, false);

    client.syncHinting({
      active: true,
      sessionId: 5,
      hintLetters: null,
      token: "other",
    });
    assert.equal(client.isHinting, true);
    assert.equal(client.ownsSession, false);
    const hit = client.hitHint("a" as SingleLetter);

    releaseAttach();
    await attaching;
    await nextMacrotask();
    releaseRemove();
    await Promise.all([removing, hit]);
    assert.deepEqual(sent, ["AttachHints", "RemoveHints", "HitHint:a@5"]);
  });

  void test("the frame owns its session while the attach reply is pending", async () => {
    const client = new HinterClient();
    const attaching = client.attachHints();
    await nextMacrotask();
    assert.equal(client.ownsSession, true);
    releaseAttach();
    await attaching;
  });

  void test("removing a pending attach leaves nothing live when the reply arrives", async () => {
    const client = new HinterClient();
    const attaching = client.attachHints();
    await nextMacrotask();
    const removing = client.removeHints(options, false);
    releaseAttach();
    await attaching;
    assert.equal(client.isHinting, false);
    assert.equal(client.ownsSession, false);
    await nextMacrotask();
    releaseRemove();
    await removing;
  });

  void test("the true broadcast of a removed pending attach is not reported as live, before or after its false", async () => {
    const client = new HinterClient();
    const attaching = client.attachHints();
    await nextMacrotask();
    const removing = client.removeHints(options, false);
    const own = {
      active: true as const,
      sessionId: 1,
      hintLetters: "asdf",
      token: ownToken(),
    };
    assert.equal(client.syncHinting({ active: false, sessionId: 1 }), true);
    assert.equal(client.syncHinting(own), false);
    assert.equal(client.isHinting, false);

    releaseAttach();
    await attaching;
    await nextMacrotask();
    releaseRemove();
    await removing;

    const second = new HinterClient();
    const secondAttaching = second.attachHints();
    await nextMacrotask();
    const secondRemoving = second.removeHints(options, false);
    assert.equal(
      second.syncHinting({ ...own, sessionId: 2, token: ownToken() }),
      false,
    );
    assert.equal(second.isHinting, false);
    releaseAttach();
    await secondAttaching;
    await nextMacrotask();
    releaseRemove();
    await secondRemoving;
  });

  void test("#229: the true broadcast of a removed pending attach does not revive it", async () => {
    const client = new HinterClient();
    const attaching = client.attachHints();
    await nextMacrotask();
    const removing = client.removeHints(options, false);
    assert.equal(client.isHinting, false);
    client.syncHinting({
      active: true,
      sessionId: 1,
      hintLetters: "asdf",
      token: ownToken(),
    });
    assert.equal(client.isHinting, false);
    await assert.rejects(client.hitHint("a" as SingleLetter));

    releaseAttach();
    await attaching;
    assert.equal(client.isHinting, false);
    await nextMacrotask();
    releaseRemove();
    await removing;
    assert.deepEqual(sent, ["AttachHints", "RemoveHints"]);
  });

  void test("#229: removing a pending attach after its true broadcast ends it", async () => {
    const client = new HinterClient();
    const attaching = client.attachHints();
    await nextMacrotask();
    client.syncHinting({
      active: true,
      sessionId: 1,
      hintLetters: "asdf",
      token: ownToken(),
    });
    const removing = client.removeHints(options, false);
    assert.equal(client.isHinting, false);

    releaseAttach();
    await attaching;
    assert.equal(client.isHinting, false);
    await nextMacrotask();
    releaseRemove();
    await removing;
    assert.deepEqual(messages.at(-1), {
      "@type": "RemoveHints",
      sessionId: 1,
      options,
      execute: false,
    });
  });

  void test("#229: the true broadcast of an earlier removed attach does not revive it after the frame attached again", async () => {
    const client = new HinterClient();
    const first = client.attachHints();
    await nextMacrotask();
    const firstToken = ownToken();
    const removeFirst = client.removeHints(options, false);
    const second = client.attachHints();
    client.syncHinting({
      active: true,
      sessionId: 1,
      hintLetters: "asdf",
      token: firstToken,
    });
    const removeSecond = client.removeHints(options, false);
    assert.equal(client.isHinting, false);
    await assert.rejects(client.hitHint("a" as SingleLetter));

    releaseAttach();
    await first;
    await nextMacrotask();
    releaseRemove();
    await removeFirst;
    await nextMacrotask();
    releaseAttach();
    await second;
    await nextMacrotask();
    releaseRemove();
    await removeSecond;
    assert.equal(client.isHinting, false);
    assert.deepEqual(sent, [
      "AttachHints",
      "RemoveHints",
      "AttachHints",
      "RemoveHints",
    ]);
    assert.deepEqual(
      messages
        .filter((m) => (m as { "@type": string })["@type"] === "RemoveHints")
        .map((m) => (m as { sessionId: number }).sessionId),
      [1, 2],
    );
  });

  void test("after the true broadcast of a removed attach, an older true is ignored", async () => {
    const client = new HinterClient();
    const attaching = client.attachHints();
    await nextMacrotask();
    const removing = client.removeHints(options, false);
    client.syncHinting({
      active: true,
      sessionId: 5,
      hintLetters: "asdf",
      token: ownToken(),
    });
    assert.equal(
      client.syncHinting({
        active: true,
        sessionId: 4,
        hintLetters: "asdf",
        token: "other",
      }),
      false,
    );
    assert.equal(client.isHinting, false);

    releaseAttach();
    await attaching;
    await nextMacrotask();
    releaseRemove();
    await removing;
  });

  void test("an attach started by its true broadcast stays owned when the reply then fails", async () => {
    failAttach = true;
    const client = new HinterClient();
    const attaching = client.attachHints();
    await nextMacrotask();
    client.syncHinting({
      active: true,
      sessionId: 1,
      hintLetters: "asdf",
      token: ownToken(),
    });
    releaseAttach();
    await assert.rejects(attaching);
    assert.equal(client.isHinting, true);
    assert.equal(client.ownsSession, true);
  });

  void test("the true broadcast of a pending attach starts it before the reply", async () => {
    const client = new HinterClient();
    const attaching = client.attachHints();
    await nextMacrotask();
    client.syncHinting({
      active: true,
      sessionId: 1,
      hintLetters: "asdf",
      token: ownToken(),
    });
    assert.equal(client.ownsSession, true);
    assert.equal(client.hintLetters, "asdf");
    const hit = client.hitHint("a" as SingleLetter);

    releaseAttach();
    await Promise.all([attaching, hit]);
    assert.equal(client.ownsSession, true);
    assert.deepEqual(sent, ["AttachHints", "HitHint:a@1"]);
  });

  void test("letters and cycles queued behind a failed attach are not sent", async () => {
    failAttach = true;
    const client = new HinterClient();
    const attaching = client.attachHints();
    const hit = client.hitHint("a" as SingleLetter);
    const cycling = client.cycleHint();
    await nextMacrotask();
    releaseAttach();
    await assert.rejects(attaching, /attach failed/);
    await Promise.all([hit, cycling]);
    assert.deepEqual(sent, ["AttachHints"]);
  });

  void test("a session announced by another frame is not owned", async () => {
    const client = new HinterClient();
    const attaching = client.attachHints();
    await nextMacrotask();
    releaseAttach();
    await attaching;
    client.syncHinting({ active: false, sessionId: 1 });
    client.syncHinting({
      active: true,
      sessionId: 2,
      hintLetters: null,
      token: "other",
    });
    assert.equal(client.isHinting, true);
    assert.equal(client.ownsSession, false);
  });

  void test("a failed AttachHints does not make a later session from another frame owned", async () => {
    failAttach = true;
    const client = new HinterClient();
    const attaching = client.attachHints();
    await nextMacrotask();
    releaseAttach();
    await assert.rejects(attaching, /attach failed/);

    client.syncHinting({
      active: true,
      sessionId: 1,
      hintLetters: null,
      token: "other",
    });
    assert.equal(client.ownsSession, false);
  });

  void test("rejects input while no session is live", async () => {
    const client = new HinterClient();
    for (const send of [
      () => client.hitHint("a" as SingleLetter),
      () => client.cycleHint(),
      () => client.removeHints(options, false),
    ])
      await assert.rejects(send, /Illegal state/);
    assert.deepEqual(sent, []);
  });

  void test("rejects attachHints while a session is live", async () => {
    const client = new HinterClient();
    client.syncHinting({
      active: true,
      sessionId: 1,
      hintLetters: null,
      token: "other",
    });
    const rejected = assert.rejects(client.attachHints(), /Illegal state/);
    await nextMacrotask();
    // WHY: an AttachHints sent anyway is never answered unless released.
    assert.deepEqual(sent, []);
    await rejected;
  });

  void test("hides another session's hint letters while an own attach is pending", async () => {
    const client = new HinterClient();
    const attaching = client.attachHints();
    await nextMacrotask();
    client.syncHinting({
      active: true,
      sessionId: 5,
      hintLetters: "jk",
      token: "other",
    });
    assert.equal(client.hintLetters, null);
    releaseAttach();
    await attaching;
  });

  void test("a late true of a removed session does not revive it", async () => {
    const client = new HinterClient();
    client.syncHinting({
      active: true,
      sessionId: 4,
      hintLetters: null,
      token: "other",
    });
    const removing = client.removeHints(options, false);
    assert.equal(
      client.syncHinting({
        active: true,
        sessionId: 4,
        hintLetters: null,
        token: "other",
      }),
      false,
    );
    assert.equal(client.isHinting, false);
    await nextMacrotask();
    releaseRemove();
    await removing;
  });

  void test("sends the live session's id with each message", async () => {
    const client = new HinterClient();
    client.syncHinting({
      active: true,
      sessionId: 4,
      hintLetters: null,
      token: "other",
    });
    await client.hitHint("a" as SingleLetter);
    await client.cycleHint();
    const removeOptions = { ...options, shiftKey: true };
    const removing = client.removeHints(removeOptions, true);
    await nextMacrotask();
    releaseRemove();
    await removing;
    assert.deepStrictEqual(messages, [
      { "@type": "HitHint", sessionId: 4, key: "a" },
      { "@type": "CycleHint", sessionId: 4 },
      {
        "@type": "RemoveHints",
        sessionId: 4,
        options: removeOptions,
        execute: true,
      },
    ]);
  });
});
