import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import settingsClient from "../../src/lib/settings-client";

let sync: Record<string, unknown>;
let sent: unknown[];
const responses: Record<string, unknown> = {
  GetSettings: { css: "from background" },
  MatchAdditionalSelectors: [".a", ".b"],
  ToggleBlacklist: { added: true },
};

beforeEach(() => {
  sync = {};
  sent = [];
  const area = (stored: () => Record<string, unknown>) => ({
    get: (keys: string | string[]) => {
      const out: Record<string, unknown> = {};
      for (const k of typeof keys === "string" ? [keys] : keys)
        if (k in stored()) out[k] = stored()[k];
      return Promise.resolve(out);
    },
  });
  (globalThis as Record<string, unknown>).chrome = {
    storage: { sync: area(() => sync), local: area(() => ({})) },
    runtime: {
      sendMessage: (msg: { "@type": string }) => {
        sent.push(msg);
        return Promise.resolve({ response: responses[msg["@type"]] });
      },
    },
  };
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

void describe("settingsClient", () => {
  void it("asks the background to match additional selectors", async () => {
    assert.deepEqual(
      await settingsClient.matchAdditionalSelectors("https://example.com/"),
      [".a", ".b"],
    );
    assert.deepEqual(sent, [
      { "@type": "MatchAdditionalSelectors", url: "https://example.com/" },
    ]);
  });

  void it("asks the background to toggle a blacklist pattern", async () => {
    assert.deepEqual(
      await settingsClient.toggleBlacklist({
        pattern: "https://a/x*",
        lines: ["https://a/x*", "https://a/y*"],
      }),
      { added: true },
    );
    assert.deepEqual(sent, [
      {
        "@type": "ToggleBlacklist",
        pattern: "https://a/x*",
        lines: ["https://a/x*", "https://a/y*"],
      },
    ]);
  });
});
