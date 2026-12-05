import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import {
  READABLE_DEFAULTS,
  readSettings,
  readStoredCss,
} from "../../src/lib/settings-reader";
import settingsClient from "../../src/lib/settings-client";

type Area = Record<string, unknown>;

let local: Area;
let sync: Area;
let sent: unknown[];

function fakeArea(area: () => Area) {
  return {
    get: (keys: string | string[]) => {
      const stored = area();
      const result: Area = {};
      for (const k of typeof keys === "string" ? [keys] : keys) {
        if (k in stored) result[k] = stored[k];
      }
      return Promise.resolve(result);
    },
  };
}

const g = globalThis as Record<string, unknown>;

beforeEach(() => {
  local = {};
  sync = {};
  sent = [];
  g.chrome = {
    storage: { local: fakeArea(() => local), sync: fakeArea(() => sync) },
    runtime: {
      sendMessage: (msg: unknown) => {
        sent.push(msg);
        return Promise.resolve({ response: { css: "from background" } });
      },
    },
  };
});

afterEach(() => {
  delete g.chrome;
});

void describe("readSettings", () => {
  void it("fills in the default of a key not stored", async () => {
    sync = { hints: "qwer" };
    assert.deepEqual(await readSettings(["hints", "magicKey"]), {
      hints: "qwer",
      magicKey: READABLE_DEFAULTS.magicKey,
    });
  });

  void it("keeps a stored empty string", async () => {
    sync = { blurKey: "", magicKey: "" };
    assert.deepEqual(await readSettings(["blurKey", "magicKey"]), {
      blurKey: "",
      magicKey: "",
    });
  });

  void it("reads the area the marker selects on every call", async () => {
    sync = { hints: "sync" };
    local = { hints: "local" };
    assert.equal((await readSettings(["hints"])).hints, "sync");
    local._area = "chrome-local";
    assert.equal((await readSettings(["hints"])).hints, "local");
  });
});

void describe("readStoredCss", () => {
  void it("returns undefined when css is not stored", async () => {
    assert.equal(await readStoredCss(), undefined);
  });

  for (const css of [".hint { color: red }", ""]) {
    void it(`returns the stored css ${JSON.stringify(css)}`, async () => {
      sync = { css };
      assert.equal(await readStoredCss(), css);
    });
  }
});

void describe("settingsClient.getCss", () => {
  for (const css of [".hint { color: red }", ""]) {
    void it(`returns the stored css ${JSON.stringify(css)} without asking the background`, async () => {
      sync = { css };
      assert.equal(await settingsClient.getCss(), css);
      assert.deepEqual(sent, []);
    });
  }

  void it("asks the background when css is not stored", async () => {
    assert.equal(await settingsClient.getCss(), "from background");
    assert.deepEqual(sent, [{ "@type": "GetSettings", names: ["css"] }]);
  });
});
