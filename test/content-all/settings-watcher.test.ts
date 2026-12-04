import { describe, test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { SettingsWatcher } from "../../src/content-all/settings-watcher";

const SETTINGS: Omit<Settings, "css"> = {
  magicKey: "Space",
  blurKey: "",
  hints: "asdfghjkl",
  stickyKey: "",
  actionKey: "",
  cancelKey: "",
  cycleKey: "Tab",
  blackList: "",
  additionalSelectors: "{}",
};

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (v: T) => void;
  reject: (e: unknown) => void;
}
function deferred<T>(): Deferred<T> {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const flush = () => new Promise<void>((r) => setImmediate(r));

/** A `wait` whose timers fire only when the test calls `fire()`. */
class ManualWait {
  private pending: { resolve: () => void; signal: AbortSignal }[] = [];

  readonly wait = (_ms: number, signal: AbortSignal) =>
    new Promise<void>((resolve, reject) => {
      signal.throwIfAborted();
      this.pending.push({ resolve, signal });
      signal.addEventListener(
        "abort",
        () => reject(new DOMException("Aborted", "AbortError")),
        {
          once: true,
        },
      );
    });

  async fire() {
    await flush();
    const live = this.pending.filter((p) => !p.signal.aborted);
    this.pending = [];
    for (const p of live) p.resolve();
    await flush();
  }

  get waiting() {
    return this.pending.filter((p) => !p.signal.aborted).length;
  }
}

type KeySettings = Omit<Settings, "css" | "additionalSelectors" | "blackList">;

let hinting: boolean;
let calls: string[];
let readBlacklist: () => Promise<void>;
let readAll: () => Promise<Partial<Settings>>;
let loaded: [KeySettings, string[]][];
let timers: ManualWait;
let watcher: SettingsWatcher;

beforeEach(() => {
  hinting = false;
  calls = [];
  readBlacklist = () => Promise.resolve();
  readAll = () => Promise.resolve({});
  loaded = [];
  timers = new ManualWait();
  watcher = new SettingsWatcher({
    hinterClient: {
      get isHinting() {
        return hinting;
      },
    },
    keyboardHandler: {
      newBlacklistTicket: () => 1,
      setup: (settings, matched) => {
        calls.push("setup");
        loaded.push([settings, matched]);
      },
      updateBlacklist: () => calls.push("updateBlacklist"),
    },
    readSettings: async <K extends keyof Settings>(names: K[]) => {
      let values: Partial<Settings> = {};
      if (names.length === 1 && names[0] === "blackList") {
        calls.push("readBlacklist");
        await readBlacklist();
      } else {
        calls.push("readSettings");
        values = await readAll();
      }
      const all = { ...SETTINGS, ...values };
      return Object.fromEntries(names.map((n) => [n, all[n]])) as Pick<
        Settings,
        K
      >;
    },
    url: () => "https://example.com/",
    onLoaded: () => calls.push("onLoaded"),
    wait: timers.wait,
    activeArea: () => Promise.resolve("sync"),
  });
});

void describe("SettingsWatcher.load", () => {
  void test("loads only the key settings", async () => {
    await watcher.load();
    assert.deepEqual(loaded, [
      [
        {
          magicKey: "Space",
          blurKey: "",
          hints: "asdfghjkl",
          stickyKey: "",
          actionKey: "",
          cancelKey: "",
          cycleKey: "Tab",
        },
        [],
      ],
    ]);
  });

  void test("matches the blacklist against the page URL", async () => {
    readAll = () => Promise.resolve({ blackList: "https://example.com/*" });
    await watcher.load();
    assert.deepEqual(
      loaded.map(([, matched]) => matched),
      [["https://example.com/*"]],
    );
  });

  void test("does not let an older load overwrite a newer one", async () => {
    const older = deferred<Partial<Settings>>();
    readAll = () => older.promise;
    const first = watcher.load();
    readAll = () => Promise.resolve({ magicKey: "KeyN" });
    const reload = watcher.handleStorageChange({ magicKey: {} }, "sync");
    await timers.fire();
    await reload;
    older.resolve({ magicKey: "KeyO" });
    await first;
    assert.deepEqual(
      loaded.map(([s]) => s.magicKey),
      ["KeyN"],
    );
  });
});

void describe("SettingsWatcher.handleStorageChange", () => {
  void test("reloads the settings when no session runs", async () => {
    const done = watcher.handleStorageChange({ blackList: {} }, "sync");
    await timers.fire();
    await done;
    assert.deepEqual(calls, ["readSettings", "setup", "onLoaded"]);
  });

  void test("ignores a change in the inactive area", async () => {
    await watcher.handleStorageChange({ hints: {} }, "local");
    assert.equal(timers.waiting, 0);
    assert.deepEqual(calls, []);
  });

  void test("reloads on a storage area switch even when the other area was active", async () => {
    const done = watcher.handleStorageChange({ _area: {} }, "local");
    await timers.fire();
    await done;
    assert.deepEqual(calls, ["readSettings", "setup", "onLoaded"]);
  });

  void test("reloads only once for changes within the debounce", async () => {
    const first = watcher.handleStorageChange({ hints: {} }, "sync");
    await flush();
    const second = watcher.handleStorageChange({ magicKey: {} }, "sync");
    await timers.fire();
    await Promise.all([first, second]);
    assert.deepEqual(calls, ["readSettings", "setup", "onLoaded"]);
  });

  void test("applies the blacklist now and waits for the session to end before applying the other settings", async () => {
    hinting = true;
    const done = watcher.handleStorageChange({ hints: {} }, "sync");
    await timers.fire();
    assert.deepEqual(calls, ["readSettings", "updateBlacklist"]);

    await timers.fire();
    assert.deepEqual(calls, ["readSettings", "updateBlacklist"]);

    hinting = false;
    await timers.fire();
    await done;
    assert.deepEqual(calls, [
      "readSettings",
      "updateBlacklist",
      "setup",
      "onLoaded",
    ]);
  });

  void test("waits for a session that starts while the settings are being read", async () => {
    const read = deferred<Partial<Settings>>();
    readAll = () => read.promise;
    const done = watcher.handleStorageChange({ magicKey: {} }, "sync");
    await timers.fire();
    assert.deepEqual(calls, ["readSettings"]);

    hinting = true;
    read.resolve({});
    await flush();
    assert.deepEqual(calls, ["readSettings", "updateBlacklist"]);

    hinting = false;
    await timers.fire();
    await done;
    assert.deepEqual(calls, [
      "readSettings",
      "updateBlacklist",
      "setup",
      "onLoaded",
    ]);
  });

  void test("prints a failed settings reload", async (t) => {
    const error = t.mock.method(console, "error", () => undefined);
    /* WHY: a DOMException that is not an AbortError must still be printed;
       only a superseded debounce is silent. */
    const failure = new DOMException(
      "storage read failed",
      "InvalidStateError",
    );
    readAll = () => Promise.reject(failure);
    const done = watcher.handleStorageChange({ hints: {} }, "sync");
    await timers.fire();
    await done;
    assert.deepEqual(
      error.mock.calls.map((c): unknown => c.arguments[0]),
      [failure],
    );
  });

  void test("prints nothing for a change superseded by a newer one", async (t) => {
    const error = t.mock.method(console, "error", () => undefined);
    const first = watcher.handleStorageChange({ hints: {} }, "sync");
    await flush();
    const second = watcher.handleStorageChange({ magicKey: {} }, "sync");
    await timers.fire();
    await Promise.all([first, second]);
    assert.equal(error.mock.callCount(), 0);
  });

  void test("drops a reload that waits for the session when a newer change arrives", async () => {
    hinting = true;
    const first = watcher.handleStorageChange({ blackList: {} }, "sync");
    await timers.fire();
    assert.deepEqual(calls, ["readSettings", "updateBlacklist"]);

    const second = watcher.handleStorageChange({ hints: {} }, "sync");
    await first;
    assert.equal(timers.waiting, 1, "only the newer change keeps waiting");

    hinting = false;
    await timers.fire();
    await second;
    assert.deepEqual(calls, [
      "readSettings",
      "updateBlacklist",
      "readSettings",
      "setup",
      "onLoaded",
    ]);
  });
});

void describe("SettingsWatcher.handleNavigateSuccess", () => {
  void test("refreshes the blacklist", async () => {
    await watcher.handleNavigateSuccess();
    assert.deepEqual(calls, ["readBlacklist", "updateBlacklist"]);
  });

  void test("prints a failed refresh instead of rejecting", async (t) => {
    const error = t.mock.method(console, "error", () => undefined);
    const failure = new Error("storage read failed");
    readBlacklist = () => Promise.reject(failure);
    await watcher.handleNavigateSuccess();
    assert.deepEqual(calls, ["readBlacklist"]);
    assert.equal(error.mock.calls[0]?.arguments[0], failure);
  });
});
