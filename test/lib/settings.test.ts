import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { READABLE_DEFAULTS } from "../../src/lib/settings-reader";
import { AdditionalSelectors } from "../../src/lib/additional-selectors";

type Store = Record<string, unknown>;
const stores: { sync: Store; local: Store } = { sync: {}, local: {} };
let writes: { area: "sync" | "local"; items: Store }[] = [];
let fetched: string[] = [];
/** Runs while the default css is being fetched. */
let duringFetch: () => void = () => undefined;

function area(name: "sync" | "local") {
  return {
    get: (keys: string | string[]) => {
      const out: Store = {};
      for (const k of typeof keys === "string" ? [keys] : keys)
        if (k in stores[name]) out[k] = stores[name][k];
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

const settings = (await import("../../src/lib/settings")).default;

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
});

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
    assert.equal(writes[0].area, "sync");
    const written = writes[0].items;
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
        Object.keys(READABLE_DEFAULTS).map((k) => [
          k,
          defaults[k as keyof Settings],
        ]),
      ),
      READABLE_DEFAULTS,
    );
  });

  void it("has additional selectors that parse and match their examples", async () => {
    const { additionalSelectors } = await settings.defaults();
    const selectors = new AdditionalSelectors(additionalSelectors);
    assert.deepEqual(selectors.match("https://www.tumblr.com/dashboard"), [
      ".note_link_current",
    ]);
  });
});
