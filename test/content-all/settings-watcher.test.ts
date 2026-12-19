import { describe, test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { SettingsWatcher } from "../../src/content-all/settings-watcher";
import type { ActionId } from "../../src/lib/actions";
import { setImmediate as nextMacrotask } from "node:timers/promises";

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
  disabledActions: "",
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
    await nextMacrotask();
    const live = this.pending.filter((p) => !p.signal.aborted);
    this.pending = [];
    for (const p of live) p.resolve();
    await nextMacrotask();
  }

  get waiting() {
    return this.pending.filter((p) => !p.signal.aborted).length;
  }
}

type KeySettings = Omit<
  Settings,
  "css" | "additionalSelectors" | "blackList" | "disabledActions"
>;

const PAGE_PATTERN = "https://example.com/*";

let hinting: boolean;
let calls: string[];
/** Each storage read resolves with what changed from SETTINGS. */
let readResult: () => Promise<Partial<Settings>>;
let reads: (keyof Settings)[][];
let setups: { settings: KeySettings; matched: string[]; ticket: number }[];
let updates: { matched: string[]; ticket: number }[];
let disabledActions: ReadonlySet<ActionId>[];
let lastTicket: number;
let timers: ManualWait;
let watcher: SettingsWatcher;

beforeEach(() => {
  hinting = false;
  calls = [];
  readResult = () => Promise.resolve({});
  reads = [];
  setups = [];
  updates = [];
  disabledActions = [];
  lastTicket = 0;
  timers = new ManualWait();
  watcher = new SettingsWatcher({
    hinterClient: {
      get isHinting() {
        return hinting;
      },
    },
    keyboardHandler: {
      newBlacklistTicket: () => ++lastTicket,
      setup: (settings, matched, ticket) => {
        calls.push("setup");
        setups.push({ settings, matched, ticket });
      },
      updateBlacklist: (matched, ticket) => {
        calls.push("updateBlacklist");
        updates.push({ matched, ticket });
      },
    },
    readSettings: async <K extends keyof Settings>(names: K[]) => {
      calls.push("read");
      reads.push(names);
      const all = { ...SETTINGS, ...(await readResult()) };
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- WHY: Object.fromEntries() loses the names in the types.
      return Object.fromEntries(names.map((n) => [n, all[n]])) as Pick<
        Settings,
        K
      >;
    },
    url: () => "https://example.com/",
    setDisabledActions: (ids) => {
      calls.push("setDisabledActions");
      disabledActions.push(ids);
    },
    onLoaded: () => calls.push("onLoaded"),
    wait: timers.wait,
    activeArea: () => Promise.resolve("sync"),
  });
});

void describe("SettingsWatcher.load", () => {
  void test("loads only the key settings", async () => {
    await watcher.load();
    assert.deepEqual(setups, [
      {
        settings: {
          magicKey: "Space",
          blurKey: "",
          hints: "asdfghjkl",
          stickyKey: "",
          actionKey: "",
          cancelKey: "",
          cycleKey: "Tab",
        },
        matched: [],
        ticket: 1,
      },
    ]);
  });

  void test("applies the disabled actions", async () => {
    readResult = () =>
      Promise.resolve({ disabledActions: "scroll unknown focus-tabindex" });
    await watcher.load();
    assert.deepEqual(disabledActions, [new Set(["scroll", "focus-tabindex"])]);
  });

  void test("matches the blacklist against the page URL", async () => {
    readResult = () => Promise.resolve({ blackList: PAGE_PATTERN });
    await watcher.load();
    assert.deepEqual(
      setups.map(({ matched }) => matched),
      [[PAGE_PATTERN]],
    );
  });

  void test("does not let an older load overwrite a newer one", async () => {
    const older = deferred<Partial<Settings>>();
    readResult = () => older.promise;
    const first = watcher.load();
    readResult = () => Promise.resolve({ magicKey: "KeyN" });
    const reload = watcher.handleStorageChange({ magicKey: {} }, "sync");
    await timers.fire();
    await reload;
    older.resolve({ magicKey: "KeyO" });
    await first;
    assert.deepEqual(
      setups.map(({ settings }) => settings.magicKey),
      ["KeyN"],
    );
  });
});

void describe("SettingsWatcher.handleStorageChange", () => {
  void test("reloads the settings when no session runs", async () => {
    const done = watcher.handleStorageChange({ blackList: {} }, "sync");
    await timers.fire();
    await done;
    assert.deepEqual(calls, [
      "read",
      "setDisabledActions",
      "setup",
      "onLoaded",
    ]);
  });

  void test("reloads the disabled actions when they change", async () => {
    readResult = () => Promise.resolve({ disabledActions: "scroll" });
    const done = watcher.handleStorageChange({ disabledActions: {} }, "sync");
    await timers.fire();
    await done;
    assert.deepEqual(disabledActions, [new Set(["scroll"])]);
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
    assert.deepEqual(calls, [
      "read",
      "setDisabledActions",
      "setup",
      "onLoaded",
    ]);
  });

  void test("reloads only once for changes within the debounce", async () => {
    const first = watcher.handleStorageChange({ hints: {} }, "sync");
    await nextMacrotask();
    const second = watcher.handleStorageChange({ magicKey: {} }, "sync");
    await timers.fire();
    await Promise.all([first, second]);
    assert.deepEqual(calls, [
      "read",
      "setDisabledActions",
      "setup",
      "onLoaded",
    ]);
  });

  void test("applies the blacklist now and waits for the session to end before applying the other settings", async () => {
    hinting = true;
    readResult = () => Promise.resolve({ blackList: PAGE_PATTERN });
    const done = watcher.handleStorageChange({ blackList: {} }, "sync");
    await timers.fire();
    assert.deepEqual(calls, ["read", "updateBlacklist"]);
    assert.deepEqual(updates, [{ matched: [PAGE_PATTERN], ticket: 1 }]);

    await timers.fire();
    assert.deepEqual(calls, ["read", "updateBlacklist"]);

    hinting = false;
    await timers.fire();
    await done;
    assert.deepEqual(calls, [
      "read",
      "updateBlacklist",
      "setDisabledActions",
      "setup",
      "onLoaded",
    ]);
    assert.deepEqual(
      setups.map(({ matched, ticket }) => ({ matched, ticket })),
      [{ matched: [PAGE_PATTERN], ticket: 1 }],
    );
  });

  void test("waits for a session that starts while the settings are being read", async () => {
    const read = deferred<Partial<Settings>>();
    readResult = () => read.promise;
    const done = watcher.handleStorageChange({ magicKey: {} }, "sync");
    await timers.fire();
    assert.deepEqual(calls, ["read"]);

    hinting = true;
    read.resolve({});
    await nextMacrotask();
    assert.deepEqual(calls, ["read", "updateBlacklist"]);

    hinting = false;
    await timers.fire();
    await done;
    assert.deepEqual(calls, [
      "read",
      "updateBlacklist",
      "setDisabledActions",
      "setup",
      "onLoaded",
    ]);
  });

  for (const session of [false, true]) {
    void test(`applies nothing from a read that a newer change superseded (session: ${session})`, async () => {
      hinting = session;
      const older = deferred<Partial<Settings>>();
      readResult = () => older.promise;
      const first = watcher.handleStorageChange({ blackList: {} }, "sync");
      await timers.fire();
      assert.deepEqual(calls, ["read"]);

      const second = watcher.handleStorageChange({ hints: {} }, "sync");
      older.resolve({ blackList: PAGE_PATTERN });
      await first;
      assert.deepEqual(calls, ["read"], "the older read applies nothing");

      hinting = false;
      readResult = () => Promise.resolve({});
      await timers.fire();
      await second;
      assert.deepEqual(calls, [
        "read",
        "read",
        "setDisabledActions",
        "setup",
        "onLoaded",
      ]);
      assert.deepEqual(
        setups.map(({ matched, ticket }) => ({ matched, ticket })),
        [{ matched: [], ticket: 2 }],
      );
    });
  }

  void test("prints a failed settings reload", async (t) => {
    const error = t.mock.method(console, "error", () => undefined);
    /* WHY: a DOMException that is not an AbortError must still be printed;
       only a superseded debounce is silent. */
    const failure = new DOMException(
      "storage read failed",
      "InvalidStateError",
    );
    readResult = () => Promise.reject(failure);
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
    await nextMacrotask();
    const second = watcher.handleStorageChange({ magicKey: {} }, "sync");
    await timers.fire();
    await Promise.all([first, second]);
    assert.equal(error.mock.callCount(), 0);
  });

  void test("drops a reload that waits for the session when a newer change arrives", async () => {
    hinting = true;
    const first = watcher.handleStorageChange({ blackList: {} }, "sync");
    await timers.fire();
    assert.deepEqual(calls, ["read", "updateBlacklist"]);

    const second = watcher.handleStorageChange({ hints: {} }, "sync");
    await first;
    assert.equal(timers.waiting, 1, "only the newer change keeps waiting");

    hinting = false;
    await timers.fire();
    await second;
    assert.deepEqual(calls, [
      "read",
      "updateBlacklist",
      "read",
      "setDisabledActions",
      "setup",
      "onLoaded",
    ]);
  });
});

void describe("SettingsWatcher.handleNavigateSuccess", () => {
  void test("refreshes the blacklist", async () => {
    readResult = () => Promise.resolve({ blackList: PAGE_PATTERN });
    await watcher.handleNavigateSuccess();
    assert.deepEqual(reads, [["blackList"]]);
    assert.deepEqual(updates, [{ matched: [PAGE_PATTERN], ticket: 1 }]);
  });

  void test("prints a failed refresh instead of rejecting", async (t) => {
    const error = t.mock.method(console, "error", () => undefined);
    const failure = new Error("storage read failed");
    readResult = () => Promise.reject(failure);
    await watcher.handleNavigateSuccess();
    assert.deepEqual(calls, ["read"]);
    assert.equal(error.mock.calls[0]?.arguments[0], failure);
  });
});
