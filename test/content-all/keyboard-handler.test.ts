import { describe, test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { partial } from "../support/fakes.js";
import { setImmediate as nextMacrotask } from "node:timers/promises";
import { itemAt } from "../../src/lib/arrays.js";

interface Sent {
  "@type": string;
  sessionId?: number;
  execute?: boolean;
}
const sent: Sent[] = [];
let lastSessionId = 0;
/** The letters content-root fixes for the next session; null before its setup(). */
let rootLetters: string | null = null;

(globalThis as Record<string, unknown>).chrome = {
  runtime: {
    sendMessage: (msg: Sent) => {
      sent.push(msg);
      if (msg["@type"] === "AttachHints")
        return Promise.resolve({
          response: { sessionId: ++lastSessionId, hintLetters: rootLetters },
        });
      return Promise.resolve({ response: undefined });
    },
  },
};
(globalThis as Record<string, unknown>).document = { activeElement: null };

const { KeyboardHandlerContentAll } =
  await import("../../src/content-all/keyboard-handler.js");
const { SettingsWatcher } =
  await import("../../src/content-all/settings-watcher.js");
const { default: HinterClient } =
  await import("../../src/lib/hinter-client.js");

const SETTINGS = {
  magicKey: "Space",
  blurKey: "",
  hints: "asdfghjkl",
  stickyKey: "",
  actionKey: "",
  cancelKey: "",
  cycleKey: "Tab",
};

type Blurer = ConstructorParameters<typeof KeyboardHandlerContentAll>[0];
type Hinter = ConstructorParameters<typeof KeyboardHandlerContentAll>[1];

const unusedBlurer = partial<Blurer>({
  blur: () => assert.fail("blur() was not expected"),
});

function makeFakeHinter() {
  return {
    isHinting: false,
    calls: [] as string[],
    ownsSession: false,
    attachHints() {
      this.isHinting = true;
      this.ownsSession = true;
      this.calls.push("attachHints");
      return Promise.resolve();
    },
    hitHint(key: string) {
      this.calls.push(`hitHint:${key}`);
      return Promise.resolve();
    },
    cycleHint() {
      this.calls.push("cycleHint");
      return Promise.resolve();
    },
    removeHints(_modifiers: unknown, execute: boolean) {
      this.isHinting = false;
      this.ownsSession = false;
      this.calls.push(execute ? "removeHints(execute)" : "removeHints(cancel)");
      return Promise.resolve();
    },
  };
}

function keyEvent(type: "keydown" | "keyup", key: string, code: string) {
  return partial<KeyboardEvent>({
    type,
    key,
    code,
    shiftKey: false,
    altKey: false,
    ctrlKey: false,
    metaKey: false,
  });
}

void describe("KeyboardHandlerContentAll", () => {
  let hinter: ReturnType<typeof makeFakeHinter>;
  let handler: InstanceType<typeof KeyboardHandlerContentAll>;

  beforeEach(() => {
    hinter = makeFakeHinter();
    handler = new KeyboardHandlerContentAll(
      unusedBlurer,
      partial<Hinter>(hinter),
    );
    handler.setup(SETTINGS, [], handler.newBlacklistTicket());
  });

  function startHinting() {
    assert.equal(
      handler.handleKeydown(keyEvent("keydown", " ", "Space")),
      true,
    );
    assert.equal(hinter.isHinting, true);
  }

  void test("hint letter triggers hitHint while hinting", () => {
    startHinting();
    assert.equal(handler.handleKeydown(keyEvent("keydown", "a", "KeyA")), true);
    assert.deepEqual(hinter.calls, ["attachHints", "hitHint:a"]);
  });

  void test("cycle key triggers cycleHint while hinting", () => {
    startHinting();
    assert.equal(
      handler.handleKeydown(keyEvent("keydown", "Tab", "Tab")),
      true,
    );
    assert.deepEqual(hinter.calls, ["attachHints", "cycleHint"]);
  });

  void test("cycle key stuck by a lost keyup is cleared on blur", () => {
    // WHY: simulates Tab moving focus out of the frame, so no keyup arrives.
    handler.handleKeydown(keyEvent("keydown", "Tab", "Tab"));
    handler.handleBlur();

    startHinting();
    handler.handleKeydown(keyEvent("keydown", "a", "KeyA"));
    assert.deepEqual(hinter.calls, ["attachHints", "hitHint:a"]);
  });

  void test("without blur reset, a stuck cycle key swallows hint letters", () => {
    handler.handleKeydown(keyEvent("keydown", "Tab", "Tab"));

    startHinting();
    handler.handleKeydown(keyEvent("keydown", "a", "KeyA"));
    assert.deepEqual(hinter.calls, ["attachHints", "cycleHint"]);
  });

  void test("reloading unchanged settings while the magic key is held keeps the session", () => {
    startHinting();
    handler.setup({ ...SETTINGS }, [], handler.newBlacklistTicket());

    handler.handleKeydown(keyEvent("keydown", "a", "KeyA"));
    handler.handleKeyup(keyEvent("keyup", "a", "KeyA"));
    assert.deepEqual(hinter.calls, ["attachHints", "hitHint:a"]);
  });

  void test("action key ends the session and runs the action", () => {
    handler.setup(
      { ...SETTINGS, actionKey: "Enter" },
      [],
      handler.newBlacklistTicket(),
    );
    startHinting();
    assert.equal(
      handler.handleKeydown(keyEvent("keydown", "Enter", "Enter")),
      true,
    );
    assert.deepEqual(hinter.calls, ["attachHints", "removeHints(execute)"]);
  });

  void test("a repeated magic key is swallowed while hinting", () => {
    startHinting();
    assert.equal(
      handler.handleKeydown(keyEvent("keydown", " ", "Space")),
      true,
    );
    assert.deepEqual(hinter.calls, ["attachHints"]);
  });

  void test("ending a session forgets a key whose keyup is lost", () => {
    handler.setup(
      { ...SETTINGS, cancelKey: "Escape" },
      [],
      handler.newBlacklistTicket(),
    );
    startHinting();
    handler.handleKeydown(keyEvent("keydown", "Escape", "Escape"));

    startHinting();
    handler.handleKeydown(keyEvent("keydown", "a", "KeyA"));
    assert.deepEqual(hinter.calls, [
      "attachHints",
      "removeHints(cancel)",
      "attachHints",
      "hitHint:a",
    ]);
  });

  void test("blur key blurs while not hinting", () => {
    const blurred: string[] = [];
    handler = new KeyboardHandlerContentAll(
      partial<Blurer>({
        blur: () => {
          blurred.push("blur");
          return true;
        },
      }),
      partial<Hinter>(hinter),
    );
    handler.setup(
      { ...SETTINGS, blurKey: "Escape" },
      [],
      handler.newBlacklistTicket(),
    );
    assert.equal(
      handler.handleKeydown(keyEvent("keydown", "Escape", "Escape")),
      true,
    );
    assert.deepEqual(blurred, ["blur"]);
  });

  void test("a key bound to nothing reaches the page in sticky mode", () => {
    handler.setup(
      { ...SETTINGS, stickyKey: "F2" },
      [],
      handler.newBlacklistTicket(),
    );
    handler.handleKeydown(keyEvent("keydown", "F2", "F2"));
    handler.handleKeyup(keyEvent("keyup", "F2", "F2"));
    assert.equal(
      handler.handleKeydown(keyEvent("keydown", "z", "KeyZ")),
      false,
    );
    assert.deepEqual(hinter.calls, ["attachHints"]);
  });

  void test("a pattern changed on reload matches the keys held before it", () => {
    startHinting();
    handler.setup(
      { ...SETTINGS, cancelKey: "Space + KeyC" },
      [],
      handler.newBlacklistTicket(),
    );

    handler.handleKeydown(keyEvent("keydown", "c", "KeyC"));
    assert.deepEqual(hinter.calls, ["attachHints", "removeHints(cancel)"]);
  });

  void test("a changed magic key takes effect on reload", () => {
    handler.setup(
      { ...SETTINGS, magicKey: "Shift+Space" },
      [],
      handler.newBlacklistTicket(),
    );

    handler.handleKeydown(keyEvent("keydown", " ", "Space"));
    assert.deepEqual(hinter.calls, []);
  });

  void test("a blacklist match during a hold session removes hints without executing", () => {
    startHinting();
    handler.updateBlacklist(["example.com"], handler.newBlacklistTicket());

    assert.deepEqual(hinter.calls, ["attachHints", "removeHints(cancel)"]);
    assert.equal(handler.handleKeyup(keyEvent("keyup", " ", "Space")), false);
    assert.deepEqual(hinter.calls, ["attachHints", "removeHints(cancel)"]);
  });

  void test("a blacklist match during a sticky session removes hints without executing", () => {
    handler.setup(
      { ...SETTINGS, magicKey: "", stickyKey: "Space" },
      [],
      handler.newBlacklistTicket(),
    );
    startHinting();
    handler.updateBlacklist(["example.com"], handler.newBlacklistTicket());

    assert.deepEqual(hinter.calls, ["attachHints", "removeHints(cancel)"]);
    assert.equal(handler.handleKeyup(keyEvent("keyup", " ", "Space")), false);
    assert.deepEqual(hinter.calls, ["attachHints", "removeHints(cancel)"]);
  });

  void test("a blacklist match does not end a session started by another frame", () => {
    hinter.isHinting = true;
    handler.updateBlacklist(["example.com"], handler.newBlacklistTicket());

    assert.deepEqual(hinter.calls, []);
  });

  void test("the cancel key ends another frame's session after this frame starts matching the blacklist", () => {
    handler.setup(
      { ...SETTINGS, cancelKey: "Escape", actionKey: "Enter" },
      [],
      handler.newBlacklistTicket(),
    );
    hinter.isHinting = true;
    handler.updateBlacklist(["example.com"], handler.newBlacklistTicket());

    assert.equal(
      handler.handleKeydown(keyEvent("keydown", "a", "KeyA")),
      false,
    );
    assert.equal(
      handler.handleKeydown(keyEvent("keydown", "Enter", "Enter")),
      false,
    );
    handler.handleKeyup(keyEvent("keyup", "Enter", "Enter"));
    assert.equal(
      handler.handleKeydown(keyEvent("keydown", "Escape", "Escape")),
      true,
    );
    assert.deepEqual(hinter.calls, ["removeHints(cancel)"]);
  });

  void test("keypress reaches a blacklisted page during another frame's session", () => {
    hinter.isHinting = true;
    assert.equal(handler.handleKeypress(), true);
    handler.updateBlacklist(["example.com"], handler.newBlacklistTicket());

    assert.equal(handler.handleKeypress(), false);
  });

  void test("the cancel key does nothing on a blacklisted page while not hinting", () => {
    handler.setup(
      { ...SETTINGS, cancelKey: "Escape" },
      ["example.com"],
      handler.newBlacklistTicket(),
    );

    assert.equal(
      handler.handleKeydown(keyEvent("keydown", "Escape", "Escape")),
      false,
    );
    assert.deepEqual(hinter.calls, []);
  });

  void test("a blacklist match while not hinting does nothing", () => {
    handler.updateBlacklist(["example.com"], handler.newBlacklistTicket());
    assert.deepEqual(hinter.calls, []);
  });

  void test("setup with a matching blacklist ends a session started while settings were loading", () => {
    // WHY: the magic key was pressed after the old state was read and before setup() ran.
    handler.setup(
      { ...SETTINGS, magicKey: "", stickyKey: "Space" },
      [],
      handler.newBlacklistTicket(),
    );
    startHinting();
    handler.setup(
      { ...SETTINGS, magicKey: "", stickyKey: "Space" },
      ["example.com"],
      handler.newBlacklistTicket(),
    );

    assert.deepEqual(hinter.calls, ["attachHints", "removeHints(cancel)"]);
  });

  void test("a blacklist result that resolves after a newer one is discarded", () => {
    const first = handler.newBlacklistTicket();
    const second = handler.newBlacklistTicket();
    handler.updateBlacklist([], second);
    handler.updateBlacklist(["example.com"], first);

    assert.equal(
      handler.handleKeydown(keyEvent("keydown", " ", "Space")),
      true,
    );
  });

  void test("a stale blacklist result does not end a session", () => {
    const first = handler.newBlacklistTicket();
    handler.updateBlacklist([], handler.newBlacklistTicket());
    startHinting();
    handler.updateBlacklist(["example.com"], first);

    assert.deepEqual(hinter.calls, ["attachHints"]);
  });

  void test("setup applies its settings even when its blacklist result is stale", () => {
    const stale = handler.newBlacklistTicket();
    handler.updateBlacklist(["example.com"], handler.newBlacklistTicket());
    handler.setup({ ...SETTINGS, hints: "xyz" }, [], stale);

    // WHY: the newer blacklist result still wins.
    assert.equal(
      handler.handleKeydown(keyEvent("keydown", " ", "Space")),
      false,
    );

    handler.updateBlacklist([], handler.newBlacklistTicket());
    startHinting();
    handler.handleKeydown(keyEvent("keydown", "x", "KeyX"));
    handler.handleKeydown(keyEvent("keydown", "a", "KeyA"));
    assert.deepEqual(hinter.calls, ["attachHints", "hitHint:x"]);
  });

  void test("the blacklist still prevents starting a session", () => {
    handler.updateBlacklist(["example.com"], handler.newBlacklistTicket());

    assert.equal(
      handler.handleKeydown(keyEvent("keydown", " ", "Space")),
      false,
    );
    assert.deepEqual(hinter.calls, []);
  });
});

void describe("KeyboardHandlerContentAll with the real HinterClient", () => {
  void test("a late SyncHintingState(true) of the previous session does not stop the magic key release from ending the new one", async () => {
    sent.length = 0;
    const hinter = new HinterClient();
    const handler = new KeyboardHandlerContentAll(unusedBlurer, hinter);
    handler.setup(SETTINGS, [], handler.newBlacklistTicket());

    handler.handleKeydown(keyEvent("keydown", " ", "Space"));
    await nextMacrotask();
    const first = lastSessionId;
    assert.ok(first);
    handler.handleKeyup(keyEvent("keyup", " ", "Space"));
    await nextMacrotask();

    handler.handleKeydown(keyEvent("keydown", " ", "Space"));
    await nextMacrotask();
    hinter.syncHinting({
      active: true,
      sessionId: first,
      hintLetters: null,
      token: "old",
    });
    sent.length = 0;
    assert.equal(handler.handleKeyup(keyEvent("keyup", " ", "Space")), true);
    await nextMacrotask();

    assert.deepEqual(
      sent.map((m) => [m["@type"], m.execute]),
      [["RemoveHints", true]],
    );
  });

  const typeLetter = (
    handler: InstanceType<typeof KeyboardHandlerContentAll>,
    key: string,
  ) => {
    const code = `Key${key.toUpperCase()}`;
    const handled = handler.handleKeydown(keyEvent("keydown", key, code));
    handler.handleKeyup(keyEvent("keyup", key, code));
    return handled;
  };

  function setUp() {
    const hinter = new HinterClient();
    const handler = new KeyboardHandlerContentAll(unusedBlurer, hinter);
    const settings = { ...SETTINGS, stickyKey: "KeyQ", cancelKey: "Escape" };
    const load = (hints: string) =>
      handler.setup({ ...settings, hints }, [], handler.newBlacklistTicket());
    return { hinter, handler, settings, load };
  }

  /**
   * A watcher whose storage reads stay pending until the test resolves them,
   * each with the settings to change from `settings`.
   */
  function watchWithPendingReads({
    hinter,
    handler,
    settings,
  }: ReturnType<typeof setUp>) {
    const reads: ((changed: Partial<Settings>) => void)[] = [];
    const watcher = new SettingsWatcher({
      hinterClient: hinter,
      keyboardHandler: handler,
      readSettings: () =>
        new Promise<Settings>((resolve) => {
          reads.push((changed) =>
            resolve({
              ...settings,
              blackList: "",
              disabledActions: "",
              css: "",
              additionalSelectors: "{}",
              ...changed,
            }),
          );
        }),
      url: () => "https://example.com/",
      setDisabledActions: () => undefined,
      onLoaded: () => undefined,
      wait: () => nextMacrotask(),
      activeArea: () => Promise.resolve("sync"),
    });
    return { watcher, reads };
  }

  /** Lets a storage change pass the change check and the debounce timer. */
  async function untilReading() {
    await nextMacrotask();
    await nextMacrotask();
  }

  void test("a settings read that resolves mid-session does not change the session's hint letters", async () => {
    const env = setUp();
    const { handler } = env;
    const { watcher, reads } = watchWithPendingReads(env);
    const first = watcher.load();
    itemAt(reads, 0)({ hints: "asdf" });
    await first;
    const reload = watcher.handleStorageChange({ hints: {} }, "sync");
    await untilReading();
    assert.equal(reads.length, 2, "the reload is reading storage");

    rootLetters = "asdf";
    typeLetter(handler, "q");
    await nextMacrotask();
    itemAt(reads, 1)({ hints: "jkl;" });
    await nextMacrotask();

    assert.equal(typeLetter(handler, "a"), true);
    assert.equal(typeLetter(handler, "j"), false);

    handler.handleKeydown(keyEvent("keydown", "Escape", "Escape"));
    await reload;
    rootLetters = "jkl;";
    typeLetter(handler, "q");
    await nextMacrotask();
    assert.equal(typeLetter(handler, "j"), true);
    assert.equal(typeLetter(handler, "a"), false);
  });

  void test("a Magic Key change read while a hold session starts waits for the session to end", async () => {
    const env = setUp();
    const { hinter, handler, load } = env;
    load("asdf");
    const { watcher, reads } = watchWithPendingReads(env);
    const reload = watcher.handleStorageChange({ magicKey: {} }, "sync");
    await untilReading();
    assert.equal(reads.length, 1, "the reload is reading storage");

    rootLetters = "asdf";
    handler.handleKeydown(keyEvent("keydown", " ", "Space"));
    await nextMacrotask();
    itemAt(reads, 0)({ hints: "asdf", magicKey: "KeyM" });
    await nextMacrotask();
    sent.length = 0;
    const removeHints = () =>
      sent.filter((m) => m["@type"] === "RemoveHints").map((m) => m.execute);

    typeLetter(handler, "a");
    await nextMacrotask();
    assert.equal(hinter.isHinting, true, "a hint letter's keyup keeps it");
    assert.deepEqual(removeHints(), []);

    handler.handleKeyup(keyEvent("keyup", " ", "Space"));
    await nextMacrotask();
    assert.deepEqual(
      removeHints(),
      [true],
      "the old Magic Key release ends it",
    );
    await reload;

    handler.handleKeydown(keyEvent("keydown", "m", "KeyM"));
    assert.equal(
      hinter.isHinting,
      true,
      "the new Magic Key applies afterwards",
    );
    handler.handleKeyup(keyEvent("keyup", "m", "KeyM"));
  });

  void test("a session started before the pending reload uses the letters content-root already applied", async () => {
    const { handler, load } = setUp();
    load("asdf");
    rootLetters = "jkl;";
    typeLetter(handler, "q");
    await nextMacrotask();

    assert.equal(typeLetter(handler, "j"), true);
    assert.equal(typeLetter(handler, "a"), false);
  });

  void test("a frame that did not start the session takes its letters from the broadcast", () => {
    const { hinter, handler, load } = setUp();
    load("asdf");
    hinter.syncHinting({
      active: true,
      sessionId: 1,
      hintLetters: "jkl;",
      token: "other",
    });

    assert.equal(typeLetter(handler, "j"), true);
    assert.equal(typeLetter(handler, "a"), false);
  });

  void test("the frame's own letters are used while the session's are unknown", async () => {
    const { handler, load } = setUp();
    load("asdf");
    rootLetters = null;
    typeLetter(handler, "q");
    assert.equal(typeLetter(handler, "a"), true, "before the reply");
    await nextMacrotask();

    assert.equal(typeLetter(handler, "a"), true, "before content-root's setup");
    assert.equal(typeLetter(handler, "j"), false);
  });
});
