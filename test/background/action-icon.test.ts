import { afterEach, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { setImmediate as nextMacrotask } from "node:timers/promises";

const g = globalThis as Record<string, unknown>;
const stores = {
  sync: { blackList: "https://sync.example/*" } as Record<string, unknown>,
  local: {
    _area: "chrome-sync",
    blackList: "https://local.example/*",
  } as Record<string, unknown>,
};
let icons: { tabId: number; path: Record<number, string> }[] = [];
let storageFails = false;
/** Set to delay or fail the next read of the area marker. */
let nextMarkerRead: Promise<void> | undefined;

function area(name: "sync" | "local") {
  return {
    get: (keys: string | string[]) => {
      if (storageFails && name === "sync")
        return Promise.reject(new Error("storage down"));
      const list = Array.isArray(keys) ? keys : [keys];
      const out: Record<string, unknown> = {};
      for (const k of list) if (k in stores[name]) out[k] = stores[name][k];
      if (keys === "_area" && nextMarkerRead) {
        const gate = nextMarkerRead;
        nextMarkerRead = undefined;
        // WHY: answers with the marker as it was when the read started.
        return gate.then(() => out);
      }
      return Promise.resolve(out);
    },
    QUOTA_BYTES: 0,
  };
}

function installChrome() {
  g.chrome = {
    storage: { sync: area("sync"), local: area("local") },
    tabs: {
      query: () =>
        Promise.resolve([{ id: 1, url: "https://local.example/page" }]),
    },
    action: {
      setIcon: (d: (typeof icons)[number], cb: () => void) => {
        icons.push(d);
        cb();
      },
    },
    runtime: {},
  };
}

installChrome();
const actionIcon = await import("../../src/background/action-icon");
const settings = (await import("../../src/lib/settings")).default;

const lastIsDisabled = () => icons.at(-1)!.path[16].includes("disabled");

void describe("action icon storage area", () => {
  beforeEach(async () => {
    nextMarkerRead = undefined;
    icons = [];
    stores.local._area = "chrome-sync";
    installChrome();
    await settings.getStorage(true);
    // WHY: fills the cache with the sync blacklist.
    await actionIcon.handleStorageChange(
      { blackList: { newValue: "" } },
      "sync",
    );
  });
  afterEach(() => {
    icons = [];
  });

  void it("shows the sync blacklist state while sync is active", () => {
    assert.equal(lastIsDisabled(), false);
  });

  void it("reads the new area's blacklist after an _area change, with the settings listener not run", async () => {
    stores.local._area = "chrome-local";
    await actionIcon.handleStorageChange(
      { _area: { newValue: "chrome-local" } },
      "local",
    );
    assert.equal(lastIsDisabled(), true);
  });

  void it("uses the new area in the next update after a read started before the _area change finishes after it", async (t) => {
    t.mock.method(console, "error", () => undefined);
    // WHY: a failed read drops the cached blacklist.
    storageFails = true;
    await actionIcon.handleStorageChange(
      { blackList: { newValue: "" } },
      "sync",
    );
    storageFails = false;
    // WHY: a failed forced resolution leaves no area memoized, as at startup.
    const failure = Promise.withResolvers<void>();
    nextMarkerRead = failure.promise;
    const failing = settings.getStorage(true);
    failure.reject(new Error("storage down"));
    await assert.rejects(failing, /storage down/);

    const marker = Promise.withResolvers<void>();
    nextMarkerRead = marker.promise;
    actionIcon.init();
    assert.equal(nextMarkerRead, undefined, "init() did not read the marker");
    stores.local._area = "chrome-local";
    await actionIcon.handleStorageChange(
      { _area: { newValue: "chrome-local" } },
      "local",
    );
    marker.resolve();
    await settled();

    icons = [];
    await actionIcon.handleStorageChange(
      { blackList: { newValue: "" } },
      "local",
    );
    assert.deepEqual(icons.map(disabled), [true]);
  });

  void it("does not refresh for a blackList write to the inactive area", async () => {
    icons = [];
    stores.local.blackList = "https://elsewhere.example/*";
    await actionIcon.handleStorageChange(
      { blackList: { newValue: "" } },
      "local",
    );
    assert.equal(icons.length, 0);
  });

  void it("refreshes for a blackList write to the active area", async () => {
    stores.sync.blackList = "https://sync.example/*\nhttps://local.example/*";
    await actionIcon.handleStorageChange(
      { blackList: { newValue: "" } },
      "sync",
    );
    assert.equal(lastIsDisabled(), true);
  });
});

type IconDetails = (typeof icons)[number];

/** Lets fire-and-forget handlers finish their promise chains. */
async function settled() {
  for (let i = 0; i < 20; i++) await nextMacrotask();
}

function installTabs(opts: {
  tabs?: chrome.tabs.Tab[];
  get?: (tabId: number) => Promise<chrome.tabs.Tab>;
  lastError?: string;
}) {
  const c = g.chrome as {
    tabs: Record<string, unknown>;
    action: Record<string, unknown>;
    runtime: Record<string, unknown>;
  };
  const queries: unknown[] = [];
  c.tabs.query = (q: unknown) => {
    queries.push(q);
    return Promise.resolve(opts.tabs ?? []);
  };
  if (opts.get) c.tabs.get = opts.get;
  c.action.setIcon = (d: IconDetails, cb: () => void) => {
    icons.push(d);
    if (opts.lastError) c.runtime.lastError = { message: opts.lastError };
    cb();
    delete c.runtime.lastError;
  };
  return queries;
}

const disabled = (d: IconDetails) => d.path[16].includes("disabled");

void describe("action icon per tab", () => {
  afterEach(() => {
    storageFails = false;
  });
  beforeEach(async () => {
    nextMarkerRead = undefined;
    stores.local._area = "chrome-sync";
    stores.sync.blackList = "https://sync.example/*";
    installChrome();
    await settings.getStorage(true);
    // WHY: reloads the sync blacklist into the cache, replacing what other tests left.
    await actionIcon.handleStorageChange(
      { blackList: { newValue: "" } },
      "sync",
    );
    icons = [];
  });

  for (const [url, expected] of [
    [undefined, true],
    ["not a url", true],
    ["chrome://extensions/", true],
    ["file:///tmp/a.html", true],
    ["http://other.example/", false],
    ["https://other.example/", false],
    ["https://sync.example/page", true],
  ] as const) {
    void it(`onActivated shows the ${expected ? "disabled" : "enabled"} icon for ${url}`, async () => {
      installTabs({
        get: (id) => Promise.resolve({ id, url } as chrome.tabs.Tab),
      });
      actionIcon.onActivated({ tabId: 5, windowId: 1 });
      await settled();
      assert.equal(icons.length, 1);
      assert.equal(icons[0].tabId, 5);
      assert.equal(disabled(icons[0]), expected);
    });
  }

  void it("onUpdated ignores changes other than the URL or the status", async () => {
    installTabs({});
    const tab = { id: 6, url: "https://sync.example/" } as chrome.tabs.Tab;
    actionIcon.onUpdated(6, { title: "t" }, tab);
    await settled();
    assert.equal(icons.length, 0);

    actionIcon.onUpdated(6, { status: "loading" }, tab);
    await settled();
    actionIcon.onUpdated(6, { status: "complete" }, tab);
    await settled();
    actionIcon.onUpdated(6, { url: "https://sync.example/" }, tab);
    await settled();
    assert.deepEqual(
      icons.map((d) => [d.tabId, disabled(d)]),
      [
        [6, true],
        [6, true],
        [6, true],
      ],
    );
  });

  void it("init updates every active tab that has an id, each by its own URL", async () => {
    const queries = installTabs({
      tabs: [
        { id: 1, url: "https://sync.example/" },
        { url: "https://sync.example/" },
        { id: 2, url: "https://other.example/" },
      ] as chrome.tabs.Tab[],
    });
    actionIcon.init();
    await settled();
    assert.deepEqual(queries, [{ active: true }]);
    assert.deepEqual(
      icons.map((d) => d.path),
      [
        {
          16: "icon-disabled16.png",
          48: "icon-disabled48.png",
          128: "icon-disabled128.png",
        },
        { 16: "icon16.png", 48: "icon48.png", 128: "icon128.png" },
      ],
    );
    assert.deepEqual(
      icons.map((d) => [d.tabId, disabled(d)]),
      [
        [1, true],
        [2, false],
      ],
    );
  });

  void it("prints nothing when setIcon succeeds", async (t) => {
    const errors = t.mock.method(console, "error", () => undefined);
    installTabs({
      get: (id) =>
        Promise.resolve({
          id,
          url: "https://other.example/",
        } as chrome.tabs.Tab),
    });
    actionIcon.onActivated({ tabId: 5, windowId: 1 });
    await settled();
    assert.equal(icons.length, 1);
    assert.equal(errors.mock.callCount(), 0);
  });

  void it("prints a setIcon error reported through lastError", async (t) => {
    const errors = t.mock.method(console, "error", () => undefined);
    installTabs({
      get: (id) =>
        Promise.resolve({
          id,
          url: "https://other.example/",
        } as chrome.tabs.Tab),
      lastError: "Icon invalid.",
    });
    actionIcon.onActivated({ tabId: 5, windowId: 1 });
    await settled();
    assert.equal(errors.mock.callCount(), 1);
    assert.match(String(errors.mock.calls[0].arguments[0]), /Icon invalid\./);
  });

  void it("does not print a setIcon error for a tab that is gone", async (t) => {
    const errors = t.mock.method(console, "error", () => undefined);
    t.mock.method(console, "debug", () => undefined);
    installTabs({
      get: (id) =>
        Promise.resolve({
          id,
          url: "https://other.example/",
        } as chrome.tabs.Tab),
      lastError: "No tab with id: 5.",
    });
    actionIcon.onActivated({ tabId: 5, windowId: 1 });
    await settled();
    assert.equal(icons.length, 1);
    assert.equal(errors.mock.callCount(), 0);
  });

  void it("reads the blacklist once and reuses it", async () => {
    installTabs({
      get: (id) =>
        Promise.resolve({
          id,
          url: "https://sync.example/",
        } as chrome.tabs.Tab),
    });
    actionIcon.onActivated({ tabId: 5, windowId: 1 });
    await settled();
    stores.sync.blackList = "";
    actionIcon.onActivated({ tabId: 5, windowId: 1 });
    await settled();
    assert.deepEqual(icons.map(disabled), [true, true]);
  });

  void it("reads the blacklist again after a failed read", async (t) => {
    t.mock.method(console, "error", () => undefined);
    installTabs({
      get: (id) =>
        Promise.resolve({
          id,
          url: "https://sync.example/",
        } as chrome.tabs.Tab),
    });
    storageFails = true;
    // WHY: replaces the blacklist cached by beforeEach; reading it again fails.
    await actionIcon.handleStorageChange(
      { blackList: { newValue: "" } },
      "sync",
    );
    actionIcon.onActivated({ tabId: 5, windowId: 1 });
    await settled();
    assert.equal(icons.length, 0);

    storageFails = false;
    actionIcon.onActivated({ tabId: 5, windowId: 1 });
    await settled();
    assert.deepEqual(icons.map(disabled), [true]);
  });

  void it("onStorageChanged reloads the blacklist and updates the active tabs", async () => {
    installTabs({
      tabs: [{ id: 3, url: "https://sync.example/" }] as chrome.tabs.Tab[],
    });
    stores.sync.blackList = "";
    actionIcon.onStorageChanged({ blackList: { newValue: "" } }, "sync");
    await settled();
    assert.deepEqual(
      icons.map((d) => [d.tabId, disabled(d)]),
      [[3, false]],
    );
  });

  void it("handleStorageChange prints a failed reload instead of rejecting", async (t) => {
    const errors = t.mock.method(console, "error", () => undefined);
    installTabs({});
    storageFails = true;
    try {
      await actionIcon.handleStorageChange(
        { blackList: { newValue: "" } },
        "sync",
      );
    } finally {
      storageFails = false;
    }
    assert.match(String(errors.mock.calls[0]?.arguments[0]), /storage down/);
  });
});
