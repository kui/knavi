import { afterEach, beforeEach, describe, it, mock } from "node:test";
import assert from "node:assert/strict";

type Store = Record<string, unknown>;
const stores: { sync: Store; local: Store } = { sync: {}, local: {} };
let writes: { area: "sync" | "local"; items: Store }[] = [];
let failNextWrite = false;
let onWrite: () => void = () => undefined;

function area(name: "sync" | "local") {
  return {
    get: (keys: string | string[]) => {
      const out: Store = {};
      for (const k of typeof keys === "string" ? [keys] : keys)
        if (k in stores[name]) out[k] = stores[name][k];
      return Promise.resolve(out);
    },
    set: (items: Store) => {
      if (failNextWrite) {
        failNextWrite = false;
        return Promise.reject(new Error("write failed"));
      }
      Object.assign(stores[name], items);
      writes.push({ area: name, items });
      onWrite();
      return Promise.resolve();
    },
  };
}

const g = globalThis as Record<string, unknown>;
g.chrome = {
  storage: { sync: area("sync"), local: area("local") },
  runtime: { getURL: (path: string) => `chrome-extension://knavi/${path}` },
};
/* WHY: resolves in microtasks only, so one setImmediate is enough to see
   whether an ignored change started a back-fill. */
g.fetch = () =>
  Promise.resolve({ text: () => Promise.resolve("/* default css */") });

const { router, onStorageChanged } =
  await import("../../src/background/settings");
const settings = (await import("../../src/lib/settings")).default;
const listener = router.buildListener();

function call(type: string, payload: Store) {
  return new Promise<unknown>((resolve, reject) => {
    (
      listener as unknown as (
        m: Store,
        s: chrome.runtime.MessageSender,
        r: (arg: { error?: Error; response?: unknown }) => void,
      ) => void
    )({ "@type": type, ...payload }, {}, (arg) =>
      arg.error ? reject(arg.error) : resolve(arg.response),
    );
  });
}

function useArea(name: "sync" | "local") {
  stores.local._area = name === "local" ? "chrome-local" : "chrome-sync";
}

beforeEach(async () => {
  stores.sync = {};
  stores.local = {};
  writes = [];
  failNextWrite = false;
  onWrite = () => undefined;
  useArea("sync");
  await settings.getStorage(true);
});

afterEach(() => {
  mock.restoreAll();
});

void describe("GetSettings", () => {
  void it("reads the active area and fills in defaults", async () => {
    stores.sync.hints = "sync";
    assert.deepEqual(await call("GetSettings", { names: ["hints", "css"] }), {
      hints: "sync",
      css: "/* default css */",
    });
  });

  void it("reads the new area right after a switch, before onStorageChanged runs (#233)", async () => {
    stores.sync.css = ".sync {}";
    stores.local.css = ".local {}";
    assert.deepEqual(await call("GetSettings", { names: ["css"] }), {
      css: ".sync {}",
    });
    useArea("local");
    assert.deepEqual(await call("GetSettings", { names: ["css"] }), {
      css: ".local {}",
    });
  });
});

void describe("the memoized area", () => {
  for (const [type, payload] of [
    ["GetSettings", { names: ["hints"] }],
    ["MatchAdditionalSelectors", { url: "https://example.com/" }],
    ["ToggleBlacklist", { pattern: "a/*", lines: ["a/*"] }],
  ] as const) {
    void it(`is left alone by ${type} after a switch`, async () => {
      const before = await settings.getStorage();
      useArea("local");
      await call(type, payload);
      assert.equal(await settings.getStorage(), before);
    });
  }
});

void describe("MatchAdditionalSelectors", () => {
  void it("matches the stored selectors against the url", async () => {
    stores.sync.additionalSelectors = `{ "https://example.com/*": ["a", "b"] }`;
    assert.deepEqual(
      await call("MatchAdditionalSelectors", { url: "https://example.com/x" }),
      ["a", "b"],
    );
  });

  void it("matches nothing when the stored selectors do not parse", async () => {
    const error = mock.method(console, "error", () => undefined);
    stores.sync.additionalSelectors = "{";
    assert.deepEqual(
      await call("MatchAdditionalSelectors", { url: "https://example.com/x" }),
      [],
    );
    assert.ok(error.mock.callCount() > 0);
  });

  void it("reads the new area right after a switch", async () => {
    stores.local.additionalSelectors = `{ "https://example.com/*": "c" }`;
    stores.sync.additionalSelectors = "{}";
    await call("MatchAdditionalSelectors", { url: "https://example.com/" });
    useArea("local");
    assert.deepEqual(
      await call("MatchAdditionalSelectors", { url: "https://example.com/" }),
      ["c"],
    );
  });
});

void describe("ToggleBlacklist", () => {
  const toggle = (pattern: string) =>
    call("ToggleBlacklist", { pattern, lines: [pattern] });

  void it("adds a pattern and removes it on the next toggle", async () => {
    stores.sync.blackList = "";
    assert.deepEqual(await toggle("a/*"), {
      added: true,
    });
    assert.equal(stores.sync.blackList, "a/*\n");
    assert.deepEqual(await toggle("a/*"), {
      added: false,
    });
    assert.equal(stores.sync.blackList, "");
  });

  void it("keeps every pattern when toggles overlap", async () => {
    stores.sync.blackList = "";
    await Promise.all([toggle("a/*"), toggle("b/*"), toggle("c/*")]);
    assert.equal(stores.sync.blackList, "a/*\nb/*\nc/*\n");
  });

  void it("runs the next toggle after one fails", async () => {
    stores.sync.blackList = "";
    failNextWrite = true;
    const failed = toggle("a/*");
    const next = toggle("b/*");
    await assert.rejects(failed, /write failed/);
    assert.deepEqual(await next, { added: true });
    assert.equal(stores.sync.blackList, "b/*\n");
  });

  void it("removes every form of a popup pattern in one write", async () => {
    stores.sync.blackList = "x/*\nescaped/*\nlegacy/*\n";
    writes = [];
    assert.deepEqual(
      await call("ToggleBlacklist", {
        pattern: "escaped/*",
        lines: ["escaped/*", "legacy/*"],
      }),
      { added: false },
    );
    assert.equal(stores.sync.blackList, "x/*\n");
    assert.equal(writes.length, 1);
  });

  void it("keeps every form of a popup pattern when the write fails", async () => {
    stores.sync.blackList = "escaped/*\nlegacy/*\n";
    failNextWrite = true;
    await assert.rejects(
      call("ToggleBlacklist", {
        pattern: "escaped/*",
        lines: ["escaped/*", "legacy/*"],
      }),
      /write failed/,
    );
    assert.equal(stores.sync.blackList, "escaped/*\nlegacy/*\n");
  });

  void it("adds only the pattern when no form of it is present", async () => {
    stores.sync.blackList = "";
    assert.deepEqual(
      await call("ToggleBlacklist", {
        pattern: "escaped/*",
        lines: ["escaped/*", "legacy/*"],
      }),
      { added: true },
    );
    assert.equal(stores.sync.blackList, "escaped/*\n");
  });

  void it("writes to the new area right after a switch", async () => {
    stores.sync.blackList = "";
    stores.local.blackList = "";
    await toggle("a/*");
    useArea("local");
    await toggle("b/*");
    assert.equal(stores.sync.blackList, "a/*\n");
    assert.equal(stores.local.blackList, "b/*\n");
  });
});

void describe("onStorageChanged", () => {
  void it("back-fills defaults into the area switched to", async () => {
    stores.local.hints = "kept";
    useArea("local");
    const written = new Promise<void>((resolve) => (onWrite = resolve));
    onStorageChanged({ _area: { newValue: "chrome-local" } }, "local");
    await written;
    assert.equal(stores.local.hints, "kept");
    assert.equal(stores.local.css, "/* default css */");
    assert.equal(stores.local.magicKey, "Space");
    assert.deepEqual(stores.sync, {});
  });

  for (const [label, changes, areaName] of [
    ["a sync change", { _area: { newValue: "chrome-local" } }, "sync"],
    [
      "a local change without the marker",
      { hints: { newValue: "x" } },
      "local",
    ],
  ] as const) {
    void it(`ignores ${label}`, async () => {
      useArea("local");
      onStorageChanged(changes, areaName);
      await new Promise((resolve) => setImmediate(resolve));
      assert.deepEqual(writes, []);
    });
  }
});
