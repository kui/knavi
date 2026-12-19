import { afterEach, beforeEach, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import { itemAt } from "../../src/lib/arrays";
import { partial } from "../support/fakes";
import { setImmediate as nextMacrotask } from "node:timers/promises";

const g = globalThis as Record<string, unknown>;
const stores = {
  sync: { blackList: "https://sync.example/*" } as Record<string, unknown>,
  local: {
    _area: "chrome-sync",
    blackList: "https://local.example/*",
  } as Record<string, unknown>,
};
let icons: { tabId: number; path: Record<16 | 48 | 128, string> }[] = [];
let storageFails = false;
/** Set to delay or fail the next read of the area marker. */
let nextMarkerRead: Promise<void> | undefined;
/** Set to delay the next read of the sync blacklist. */
let nextBlackListRead: Promise<void> | undefined;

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
      if (name === "sync" && list.includes("blackList") && nextBlackListRead) {
        const gate = nextBlackListRead;
        nextBlackListRead = undefined;
        // WHY: answers with the blacklist as it was when the read started.
        return gate.then(() => out);
      }
      return Promise.resolve(out);
    },
    QUOTA_BYTES: 0,
  };
}

interface FakeChrome {
  storage: Record<string, unknown>;
  tabs: Record<string, unknown>;
  action: Record<string, unknown>;
  runtime: Record<string, unknown>;
}

function installChrome(): FakeChrome {
  const fakeChrome = {
    storage: { sync: area("sync"), local: area("local") },
    tabs: {
      query: () =>
        Promise.resolve([{ id: 1, url: "https://local.example/page" }]),
      get: (id: number) =>
        Promise.resolve({ id, url: "https://local.example/page" }),
    },
    action: {
      setIcon: (d: (typeof icons)[number], cb: () => void) => {
        icons.push(d);
        cb();
      },
    },
    runtime: {},
  };
  g.chrome = fakeChrome;
  return fakeChrome;
}

let fakeChrome = installChrome();
const actionIcon = await import("../../src/background/action-icon");
const settings = (await import("../../src/lib/settings")).default;

const lastIsDisabled = () => {
  const icon = icons.at(-1);
  assert.ok(icon);
  return icon.path[16].includes("disabled");
};

void describe("action icon storage area", () => {
  beforeEach(async () => {
    nextMarkerRead = undefined;
    icons = [];
    stores.local._area = "chrome-sync";
    fakeChrome = installChrome();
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
  const c = fakeChrome;
  const queries: unknown[] = [];
  c.tabs.query = (q: unknown) => {
    queries.push(q);
    return Promise.resolve(opts.tabs ?? []);
  };
  c.tabs.get =
    opts.get ??
    ((id: number) => {
      const tab = opts.tabs?.find((t) => t.id === id);
      return tab
        ? Promise.resolve(tab)
        : Promise.reject(new Error(`No tab with id: ${id}.`));
    });
  c.action.setIcon = (d: IconDetails, cb: () => void) => {
    icons.push(d);
    if (opts.lastError !== undefined)
      c.runtime.lastError = { message: opts.lastError };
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
    fakeChrome = installChrome();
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
        get: (id) => Promise.resolve(partial<chrome.tabs.Tab>({ id, url })),
      });
      actionIcon.onActivated({ tabId: 5, windowId: 1 });
      await settled();
      assert.equal(icons.length, 1);
      const icon = itemAt(icons, 0);
      assert.equal(icon.tabId, 5);
      assert.equal(disabled(icon), expected);
    });
  }

  void it("onUpdated ignores changes other than the URL or the status", async () => {
    installTabs({
      tabs: [partial<chrome.tabs.Tab>({ id: 6, url: "https://sync.example/" })],
    });
    actionIcon.onUpdated(6, { title: "t" });
    await settled();
    assert.equal(icons.length, 0);

    actionIcon.onUpdated(6, { status: "loading" });
    await settled();
    actionIcon.onUpdated(6, { status: "complete" });
    await settled();
    actionIcon.onUpdated(6, { url: "https://sync.example/" });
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
        partial<chrome.tabs.Tab>({ id: 1, url: "https://sync.example/" }),
        partial<chrome.tabs.Tab>({ url: "https://sync.example/" }),
        partial<chrome.tabs.Tab>({ id: 2, url: "https://other.example/" }),
      ],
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
        Promise.resolve(
          partial<chrome.tabs.Tab>({ id, url: "https://other.example/" }),
        ),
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
        Promise.resolve(
          partial<chrome.tabs.Tab>({ id, url: "https://other.example/" }),
        ),
      lastError: "Icon invalid.",
    });
    actionIcon.onActivated({ tabId: 5, windowId: 1 });
    await settled();
    assert.equal(errors.mock.callCount(), 1);
    assert.match(String(errors.mock.calls[0]?.arguments[0]), /Icon invalid\./);
  });

  void it("does not print a setIcon error for a tab that is gone", async (t) => {
    const errors = t.mock.method(console, "error", () => undefined);
    t.mock.method(console, "debug", () => undefined);
    installTabs({
      get: (id) =>
        Promise.resolve(
          partial<chrome.tabs.Tab>({ id, url: "https://other.example/" }),
        ),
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
        Promise.resolve(
          partial<chrome.tabs.Tab>({ id, url: "https://sync.example/" }),
        ),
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
        Promise.resolve(
          partial<chrome.tabs.Tab>({ id, url: "https://sync.example/" }),
        ),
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
      tabs: [partial<chrome.tabs.Tab>({ id: 3, url: "https://sync.example/" })],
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

void describe("action icon updates overtaken by a blacklist change", () => {
  const tab = partial<chrome.tabs.Tab>({
    id: 7,
    url: "https://sync.example/",
  });
  const blackListChange = { blackList: { newValue: "" } };

  beforeEach(async () => {
    nextMarkerRead = undefined;
    nextBlackListRead = undefined;
    stores.local._area = "chrome-sync";
    stores.sync.blackList = "https://sync.example/*";
    fakeChrome = installChrome();
    await settings.getStorage(true);
    // WHY: a failed read drops the cached blacklist, as at startup.
    const errors = mock.method(console, "error", () => undefined);
    storageFails = true;
    await actionIcon.handleStorageChange(blackListChange, "sync");
    storageFails = false;
    errors.mock.restore();
    icons = [];
  });
  afterEach(() => {
    storageFails = false;
  });

  for (const [name, start] of [
    ["init", () => actionIcon.init()],
    ["onActivated", () => actionIcon.onActivated({ tabId: 7, windowId: 1 })],
    ["onUpdated", () => actionIcon.onUpdated(7, { status: "loading" })],
  ] as const) {
    void it(`${name} does not paint with a blacklist read before the change`, async () => {
      installTabs({ tabs: [tab] });
      const oldRead = Promise.withResolvers<void>();
      nextBlackListRead = oldRead.promise;
      start();
      await settled();
      assert.equal(nextBlackListRead, undefined, "the old read did not start");

      stores.sync.blackList = "";
      await actionIcon.handleStorageChange(blackListChange, "sync");
      assert.deepEqual(icons.map(disabled), [false]);

      oldRead.resolve();
      await settled();
      assert.equal(lastIsDisabled(), false);
    });
  }

  void it("paints a tab that the update after the change does not cover", async () => {
    installTabs({
      tabs: [],
      get: (id) => Promise.resolve({ ...tab, id }),
    });
    const oldRead = Promise.withResolvers<void>();
    nextBlackListRead = oldRead.promise;
    actionIcon.onUpdated(7, { status: "loading" });
    await settled();

    stores.sync.blackList = "";
    await actionIcon.handleStorageChange(blackListChange, "sync");
    assert.equal(icons.length, 0);

    oldRead.resolve();
    await settled();
    assert.deepEqual(icons.map(disabled), [false]);
  });

  void it("paints with the new blacklist when the update after the change failed", async (t) => {
    t.mock.method(console, "error", () => undefined);
    installTabs({ tabs: [tab] });
    const oldRead = Promise.withResolvers<void>();
    nextBlackListRead = oldRead.promise;
    actionIcon.onActivated({ tabId: 7, windowId: 1 });
    await settled();

    stores.sync.blackList = "";
    storageFails = true;
    await actionIcon.handleStorageChange(blackListChange, "sync");
    storageFails = false;
    assert.equal(icons.length, 0);

    oldRead.resolve();
    await settled();
    assert.deepEqual(icons.map(disabled), [false]);
  });

  void it("does not paint with the old blacklist when it changes during the tab lookup", async () => {
    const lookup = Promise.withResolvers<chrome.tabs.Tab>();
    installTabs({ tabs: [], get: () => lookup.promise });
    actionIcon.onActivated({ tabId: 7, windowId: 1 });
    await settled();

    stores.sync.blackList = "";
    await actionIcon.handleStorageChange(blackListChange, "sync");
    lookup.resolve(tab);
    await settled();
    assert.deepEqual(icons.map(disabled), [false]);
  });

  void it("paints for the URL the tab has once the blacklist is read", async () => {
    const tabs = [tab];
    installTabs({ tabs });
    const read = Promise.withResolvers<void>();
    nextBlackListRead = read.promise;
    actionIcon.onActivated({ tabId: 7, windowId: 1 });
    await settled();
    tabs[0] = { ...tab, url: "https://other.example/" };
    read.resolve();
    await settled();
    assert.deepEqual(icons.map(disabled), [false]);
  });
});
