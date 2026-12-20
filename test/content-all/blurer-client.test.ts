import { describe, test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { partial } from "../support/fakes.js";
import { setImmediate as nextMacrotask } from "node:timers/promises";

const sentToRuntime: { type: string; payload: unknown }[] = [];

(globalThis as Record<string, unknown>).chrome = {
  runtime: {
    sendMessage: (msg: { "@type": string }) => {
      sentToRuntime.push({ type: msg["@type"], payload: msg });
      return Promise.resolve({ response: undefined });
    },
  },
};

const { default: BlurerClient } =
  await import("../../src/content-all/blurer-client.js");
type FramePath = ConstructorParameters<typeof BlurerClient>[0];

const body = {};

function setGlobals(activeElement: unknown) {
  const g = globalThis as Record<string, unknown>;
  const fakeWindow = {};
  g.window = fakeWindow;
  g.parent = {}; // WHY: not the top frame
  g.document = { activeElement, body };
}

void describe("BlurerClient.blur", () => {
  beforeEach(() => {
    sentToRuntime.length = 0;
  });

  void test("handles the key and blurs locally when the frame's path is unknown", async () => {
    let blurred = false;
    setGlobals({ blur: () => (blurred = true) });
    const client = new BlurerClient(
      partial<FramePath>({
        current: () => undefined,
      }),
    );

    assert.equal(client.blur(), true);
    await nextMacrotask();

    assert.equal(blurred, true);
    assert.equal(sentToRuntime.length, 0);
  });

  void test("leaves the key to the page when the path is unknown and nothing has focus", () => {
    setGlobals(body);
    const client = new BlurerClient(
      partial<FramePath>({
        current: () => undefined,
      }),
    );

    assert.equal(client.blur(), false);
    assert.equal(sentToRuntime.length, 0);
  });
});
