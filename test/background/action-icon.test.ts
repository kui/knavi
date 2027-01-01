import { afterEach, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { itemAt } from "../../src/lib/arrays";
import { setImmediate as nextMacrotask } from "node:timers/promises";

const g = globalThis as Record<string, unknown>;
const stores = {
  sync: {} as Record<string, unknown>,
  local: {} as Record<string, unknown>,
};
let storageFails = false;
/** Set to delay the next read of the sync blacklist. */
let nextBlackListRead: Promise<void> | undefined;
/** Set to make the next `addRules()` fail. */
let addRulesError: string | undefined;

interface Rule {
  conditions: { pageUrl: { urlMatches: string } }[];
  actions: { imageData: Record<string, unknown> }[];
}
let rules: Rule[] = [];

function area(name: "sync" | "local") {
  return {
    get: (keys: string | string[]) => {
      if (storageFails && name === "sync")
        return Promise.reject(new Error("storage down"));
      const list = Array.isArray(keys) ? keys : [keys];
      const out: Record<string, unknown> = {};
      for (const k of list) if (k in stores[name]) out[k] = stores[name][k];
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

class FakeOptions {
  constructor(options: object) {
    Object.assign(this, options);
  }
}

const runtime: Record<string, unknown> = { getURL: (path: string) => path };
g.chrome = {
  storage: { sync: area("sync"), local: area("local") },
  runtime,
  declarativeContent: {
    PageStateMatcher: FakeOptions,
    SetIcon: FakeOptions,
    onPageChanged: {
      removeRules: (_ids: undefined, done: () => void) => {
        rules = [];
        setImmediate(done);
      },
      addRules: (added: Rule[], done: () => void) => {
        setImmediate(() => {
          if (addRulesError === undefined) rules.push(...added);
          else runtime.lastError = { message: addRulesError };
          done();
          delete runtime.lastError;
        });
      },
    },
  },
};

// WHY: these stand-ins pass the path of an image through, so that a test can tell which one a rule uses.
g.fetch = (path: string) =>
  Promise.resolve({ blob: () => Promise.resolve(path) });
g.createImageBitmap = (path: string) =>
  Promise.resolve({ path, width: 1, height: 1 });
g.OffscreenCanvas = class {
  private path = "";
  getContext = () => this;
  drawImage = (bitmap: { path: string }) => {
    this.path = bitmap.path;
  };
  getImageData = () => this.path;
};

const actionIcon = await import("../../src/background/action-icon");
const settings = (await import("../../src/lib/settings")).default;

const blackListChange = { blackList: { newValue: "" } };

/** Whether a registered rule shows the disabled icon for `url`. */
const isDisabled = (url: string) =>
  rules.some((r) =>
    r.conditions.some((c) => new RegExp(c.pageUrl.urlMatches).test(url)),
  );

/** Lets fire-and-forget handlers finish their promise chains. */
async function settled() {
  for (let i = 0; i < 40; i++) await nextMacrotask();
}

beforeEach(async () => {
  storageFails = false;
  nextBlackListRead = undefined;
  addRulesError = undefined;
  rules = [];
  stores.sync = { blackList: "https://sync.example/*" };
  stores.local = {
    _area: "chrome-sync",
    blackList: "https://local.example/*",
  };
  await settings.getStorage(true);
});
afterEach(settled);

void describe("action icon rules", () => {
  for (const [name, start] of [
    ["onInstalled", () => actionIcon.onInstalled()],
    ["onStartup", () => actionIcon.onStartup()],
    [
      "onStorageChanged",
      () => actionIcon.onStorageChanged(blackListChange, "sync"),
    ],
  ] as const) {
    void it(`${name} registers one rule that shows the disabled icon`, async () => {
      start();
      await settled();
      assert.equal(rules.length, 1);
      assert.deepEqual(
        itemAt(rules, 0).actions.map((a) => a.imageData),
        [
          {
            16: "icon-disabled16.png",
            48: "icon-disabled48.png",
            128: "icon-disabled128.png",
          },
        ],
      );
    });
  }

  for (const [url, expected] of [
    ["about:blank", true],
    ["blob:https://other.example/id", true],
    ["chrome://extensions/", true],
    ["data:text/html,x", true],
    ["file:///tmp/a.html", true],
    ["h:x", true],
    ["ht:x", true],
    ["htt:x", true],
    ["httpx://other.example/", true],
    ["httpsx://other.example/", true],
    ["http://other.example/", false],
    ["https://other.example/", false],
    ["https://sync.example/page", true],
  ] as const) {
    void it(`shows the ${expected ? "disabled" : "enabled"} icon for ${url}`, async () => {
      actionIcon.onInstalled();
      await settled();
      assert.equal(isDisabled(url), expected);
    });
  }
});

void describe("action icon after a storage change", () => {
  beforeEach(async () => {
    actionIcon.onInstalled();
    await settled();
  });

  void it("replaces the rules after a blackList write to the active area", async () => {
    stores.sync.blackList = "https://new.example/*";
    await actionIcon.handleStorageChange(blackListChange, "sync");
    assert.equal(rules.length, 1);
    assert.equal(isDisabled("https://new.example/"), true);
    assert.equal(isDisabled("https://sync.example/"), false);
  });

  void it("keeps the rules after a blackList write to the inactive area", async () => {
    const before = [...rules];
    await actionIcon.handleStorageChange(blackListChange, "local");
    assert.equal(rules[0], before[0]);
  });

  void it("reads the new area's blacklist after an _area change, with the settings listener not run", async () => {
    stores.local._area = "chrome-local";
    await actionIcon.handleStorageChange(
      { _area: { newValue: "chrome-local" } },
      "local",
    );
    assert.equal(isDisabled("https://local.example/"), true);
    assert.equal(isDisabled("https://sync.example/"), false);
  });

  void it("ends with the newest blacklist when an older read finishes late", async () => {
    const oldRead = Promise.withResolvers<void>();
    nextBlackListRead = oldRead.promise;
    actionIcon.onStorageChanged(blackListChange, "sync");
    await settled();
    assert.equal(nextBlackListRead, undefined, "the old read did not start");

    stores.sync.blackList = "https://new.example/*";
    actionIcon.onStorageChanged(blackListChange, "sync");
    await settled();
    oldRead.resolve();
    await settled();
    assert.equal(rules.length, 1);
    assert.equal(isDisabled("https://new.example/"), true);
    assert.equal(isDisabled("https://sync.example/"), false);
  });

  void it("prints a failed read, and registers the rules at the next change", async (t) => {
    const errors = t.mock.method(console, "error", () => undefined);
    stores.sync.blackList = "https://new.example/*";
    storageFails = true;
    await actionIcon.handleStorageChange(blackListChange, "sync");
    assert.match(String(errors.mock.calls[0]?.arguments[0]), /storage down/);
    assert.equal(isDisabled("https://sync.example/"), true);

    storageFails = false;
    await actionIcon.handleStorageChange(blackListChange, "sync");
    assert.equal(isDisabled("https://new.example/"), true);
  });

  void it("prints a failed read of the active area", async (t) => {
    const errors = t.mock.method(console, "error", () => undefined);
    t.mock.method(chrome.storage.local, "get", () =>
      Promise.reject(new Error("local storage down")),
    );
    await actionIcon.handleStorageChange(blackListChange, "sync");
    assert.match(
      String(errors.mock.calls[0]?.arguments[0]),
      /local storage down/,
    );
  });

  void it("prints an addRules error reported through lastError", async (t) => {
    const errors = t.mock.method(console, "error", () => undefined);
    addRulesError = "Rule invalid.";
    await actionIcon.handleStorageChange(blackListChange, "sync");
    assert.match(String(errors.mock.calls[0]?.arguments[0]), /Rule invalid\./);
  });
});
