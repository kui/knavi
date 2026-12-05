import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import settingsClient from "../../src/lib/settings-client";

let sent: unknown[];
const responses: Record<string, unknown> = {
  MatchAdditionalSelectors: [".a", ".b"],
  ToggleBlacklist: { added: true },
};

beforeEach(() => {
  sent = [];
  (globalThis as Record<string, unknown>).chrome = {
    runtime: {
      sendMessage: (msg: { "@type": string }) => {
        sent.push(msg);
        return Promise.resolve({ response: responses[msg["@type"]] });
      },
    },
  };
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
    assert.deepEqual(await settingsClient.toggleBlacklist("https://a/*"), {
      added: true,
    });
    assert.deepEqual(sent, [
      { "@type": "ToggleBlacklist", pattern: "https://a/*" },
    ]);
  });
});
