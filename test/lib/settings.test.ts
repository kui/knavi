import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { membersOf } from "../support/messages.js";
import { itemAt } from "../../src/lib/arrays";
import { READABLE_DEFAULTS } from "../../src/lib/settings-reader";
import { AdditionalSelectors } from "../../src/lib/additional-selectors";

type Store = Record<string, unknown>;
const stores: { sync: Store; local: Store } = { sync: {}, local: {} };
let writes: { area: "sync" | "local"; items: Store }[] = [];
let fetched: string[] = [];
/** Runs while the default css is being fetched. */
let duringFetch: () => void = () => undefined;
/** Set to delay or fail the next read of the area marker. */
let nextMarkerRead: Promise<void> | undefined;

function area(name: "sync" | "local") {
  return {
    get: (keys: string | string[]) => {
      const out: Store = {};
      for (const k of typeof keys === "string" ? [keys] : keys)
        if (k in stores[name]) out[k] = stores[name][k];
      if (keys === "_area" && nextMarkerRead) {
        const gate = nextMarkerRead;
        nextMarkerRead = undefined;
        // WHY: answers with the marker as it was when the read started.
        return gate.then(() => out);
      }
      return Promise.resolve(out);
    },
    set: (items: Store) => {
      Object.assign(stores[name], items);
      writes.push({ area: name, items });
      return Promise.resolve();
    },
  };
}

const DEFAULT_CSS = "/* default css */";
const g = globalThis as Record<string, unknown>;
g.chrome = {
  storage: { sync: area("sync"), local: area("local") },
  runtime: { getURL: (path: string) => `chrome-extension://knavi/${path}` },
};
g.fetch = (url: string) => {
  fetched.push(url);
  duringFetch();
  return Promise.resolve({ text: () => Promise.resolve(DEFAULT_CSS) });
};

const { default: settings, isSettingName } =
  await import("../../src/lib/settings");

const ALL_KEYS = [
  ...Object.keys(READABLE_DEFAULTS),
  "css",
  "additionalSelectors",
].sort();

function useArea(name: "sync" | "local") {
  stores.local._area = name === "local" ? "chrome-local" : "chrome-sync";
}

beforeEach(async () => {
  stores.sync = {};
  stores.local = {};
  writes = [];
  fetched = [];
  duringFetch = () => undefined;
  nextMarkerRead = undefined;
  useArea("sync");
  await settings.getStorage(true);
});

void describe("getStorage", () => {
  void it("keeps the resolved area until forced", async () => {
    stores.sync.hints = "sync";
    stores.local.hints = "local";
    useArea("local");
    assert.equal(
      await (await settings.getStorage()).getSingle("hints"),
      "sync",
    );
    assert.equal(
      await (await settings.getStorage(true)).getSingle("hints"),
      "local",
    );
    assert.equal(
      await (await settings.getStorage()).getSingle("hints"),
      "local",
    );
  });

  void it("keeps the forced area when an earlier resolution finishes last", async () => {
    stores.sync.hints = "sync";
    stores.local.hints = "local";
    await emptyMemo();
    const marker = Promise.withResolvers<void>();
    nextMarkerRead = marker.promise;
    const early = settings.getStorage();
    useArea("local");
    await settings.getStorage(true);
    marker.resolve();
    await early;
    assert.equal(
      await (await settings.getStorage()).getSingle("hints"),
      "local",
    );
  });

  void it("resolves again after a failed resolution", async () => {
    stores.local.hints = "local";
    await emptyMemo();
    useArea("local");
    assert.equal(
      await (await settings.getStorage()).getSingle("hints"),
      "local",
    );
  });

  void it("keeps the forced area when an earlier resolution fails afterwards", async () => {
    await emptyMemo();
    const marker = Promise.withResolvers<void>();
    nextMarkerRead = marker.promise;
    const early = settings.getStorage();
    const forced = await settings.getStorage(true);
    marker.reject(new Error("storage down"));
    await assert.rejects(early, /storage down/);
    useArea("local");
    assert.equal(await settings.getStorage(), forced);
  });
});

/** A failed forced resolution leaves no area memoized, as at startup. */
async function emptyMemo() {
  const marker = Promise.withResolvers<void>();
  nextMarkerRead = marker.promise;
  const failing = settings.getStorage(true);
  marker.reject(new Error("storage down"));
  await assert.rejects(failing, /storage down/);
}

void describe("resolveStorage", () => {
  void it("resolves the area the marker selects and leaves the memo alone", async () => {
    stores.sync.hints = "sync";
    stores.local.hints = "local";
    const memo = await settings.getStorage();
    useArea("local");
    assert.equal(
      await (await settings.resolveStorage()).getSingle("hints"),
      "local",
    );
    assert.equal(await settings.getStorage(), memo);
  });
});

void describe("Storage reads and writes", () => {
  void it("returns stored values, including empty strings", async () => {
    stores.sync.hints = "qwer";
    stores.sync.blurKey = "";
    stores.sync.css = "";
    const storage = await settings.getStorage();
    assert.deepEqual(await storage.get(["hints", "blurKey", "css"]), {
      hints: "qwer",
      blurKey: "",
      css: "",
    });
    assert.deepEqual(fetched, []);
  });

  void it("fills in the defaults of keys not stored, css from the bundled file", async () => {
    stores.sync.cycleKey = null;
    const storage = await settings.getStorage();
    const values = await storage.get(["hints", "cycleKey", "css"]);
    assert.deepEqual(values, {
      hints: READABLE_DEFAULTS.hints,
      cycleKey: READABLE_DEFAULTS.cycleKey,
      css: DEFAULT_CSS,
    });
    assert.deepEqual(fetched, ["chrome-extension://knavi/default-style.css"]);
  });

  void it("does not fetch the css when it is not asked for", async () => {
    await (await settings.getStorage()).get(["hints"]);
    assert.deepEqual(fetched, []);
  });

  void it("writes to the active area", async () => {
    useArea("local");
    const storage = await settings.getStorage(true);
    await storage.setSingle("hints", "zxcv");
    assert.deepEqual(writes, [{ area: "local", items: { hints: "zxcv" } }]);
    assert.equal(await storage.getSingle("hints"), "zxcv");
  });
});

void describe("backfillDefaults", () => {
  void it("writes the default of every key not stored, and keeps the rest", async () => {
    stores.sync.hints = "qwer";
    stores.sync.blurKey = "";
    await settings.backfillDefaults();
    assert.equal(writes.length, 1);
    const write = itemAt(writes, 0);
    assert.equal(write.area, "sync");
    const written = write.items;
    assert.deepEqual(
      Object.keys(written).sort(),
      ALL_KEYS.filter((k) => k !== "hints" && k !== "blurKey"),
    );
    assert.equal(written.css, DEFAULT_CSS);
    assert.equal(written.magicKey, READABLE_DEFAULTS.magicKey);
    assert.equal(stores.sync.hints, "qwer");
    assert.equal(stores.sync.blurKey, "");
  });

  void it("writes nothing when every key is stored", async () => {
    for (const k of ALL_KEYS) stores.sync[k] = "x";
    await settings.backfillDefaults();
    assert.deepEqual(writes, []);
    assert.deepEqual(fetched, []);
  });

  void it("does not overwrite a key written while the css was fetched", async () => {
    duringFetch = () => {
      stores.sync.hints = "written meanwhile";
      stores.sync.css = ".meanwhile {}";
    };
    await settings.backfillDefaults();
    assert.equal(stores.sync.hints, "written meanwhile");
    assert.equal(stores.sync.css, ".meanwhile {}");
    assert.equal(stores.sync.magicKey, READABLE_DEFAULTS.magicKey);
  });

  void it("writes nothing when every missing key was written while the css was fetched", async () => {
    for (const k of ALL_KEYS) if (k !== "css") stores.sync[k] = "x";
    duringFetch = () => (stores.sync.css = ".meanwhile {}");
    await settings.backfillDefaults();
    assert.deepEqual(writes, []);
  });
});

void describe("defaults", () => {
  void it("has every key, with css from the bundled file", async () => {
    const defaults = await settings.defaults();
    assert.deepEqual(Object.keys(defaults).sort(), ALL_KEYS);
    assert.equal(defaults.css, DEFAULT_CSS);
    assert.deepEqual(
      Object.fromEntries(
        Object.keys(READABLE_DEFAULTS).map((k) => [k, membersOf(defaults)[k]]),
      ),
      READABLE_DEFAULTS,
    );
  });

  void it("are what isSettingName() accepts", () => {
    assert.deepEqual(ALL_KEYS.filter(isSettingName), ALL_KEYS);
    assert.equal(isSettingName("unknown"), false);
    assert.equal(isSettingName("toString"), false);
  });

  void it("has additional selectors that parse and match their examples", async () => {
    const { additionalSelectors } = await settings.defaults();
    const selectors = new AdditionalSelectors(additionalSelectors);
    assert.deepEqual(selectors.match("https://www.tumblr.com/dashboard"), [
      ".note_link_current",
    ]);
  });
});
