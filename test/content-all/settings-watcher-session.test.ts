import { test } from "node:test";
import assert from "node:assert/strict";

(globalThis as Record<string, unknown>).document = { activeElement: null };

const { KeyboardHandlerContentAll } =
  await import("../../src/content-all/keyboard-handler.js");
const { SettingsWatcher } =
  await import("../../src/content-all/settings-watcher.js");

const SETTINGS = {
  magicKey: "Space",
  blurKey: "",
  hints: "asdfghjkl",
  stickyKey: "",
  actionKey: "",
  cancelKey: "",
  cycleKey: "Tab",
};

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function keyEvent(type: "keydown" | "keyup", key: string, code: string) {
  return {
    type,
    key,
    code,
    shiftKey: false,
    altKey: false,
    ctrlKey: false,
    metaKey: false,
  } as KeyboardEvent;
}

void test("a Magic Key change read while a hold session starts waits for the session to end", async () => {
  const removed: boolean[] = [];
  const hinter = {
    isHinting: false,
    ownsSession: false,
    hintLetters: null,
    attachHints() {
      this.isHinting = this.ownsSession = true;
      return Promise.resolve();
    },
    hitHint: () => Promise.resolve(),
    removeHints(_options: unknown, execute: boolean) {
      this.isHinting = this.ownsSession = false;
      removed.push(execute);
      return Promise.resolve();
    },
  };
  const handler = new KeyboardHandlerContentAll(null as never, hinter as never);
  handler.setup(SETTINGS, [], handler.newBlacklistTicket());

  const reads: ((magicKey: string) => void)[] = [];
  const watcher = new SettingsWatcher({
    hinterClient: hinter,
    keyboardHandler: handler,
    readSettings: () =>
      new Promise((resolve) => {
        reads.push((magicKey) =>
          resolve({ ...SETTINGS, magicKey, blackList: "" } as never),
        );
      }),
    url: () => "https://example.com/",
    onLoaded: () => undefined,
    wait: flush,
    activeArea: () => Promise.resolve("sync"),
  });

  const reload = watcher.handleStorageChange({ magicKey: {} }, "sync");
  // WHY: one turn for the change check, one for the debounce timer.
  await flush();
  await flush();
  assert.equal(reads.length, 1, "the reload is reading storage");

  assert.equal(handler.handleKeydown(keyEvent("keydown", " ", "Space")), true);
  reads[0]("KeyM");
  await flush();

  handler.handleKeydown(keyEvent("keydown", "a", "KeyA"));
  handler.handleKeyup(keyEvent("keyup", "a", "KeyA"));
  assert.equal(
    hinter.isHinting,
    true,
    "a hint letter's keyup keeps the session",
  );

  handler.handleKeyup(keyEvent("keyup", " ", "Space"));
  assert.deepEqual(removed, [true], "releasing the old Magic Key ends it");
  await reload;

  assert.equal(handler.handleKeydown(keyEvent("keydown", "m", "KeyM")), true);
  assert.equal(hinter.isHinting, true, "the new Magic Key applies afterwards");
});
