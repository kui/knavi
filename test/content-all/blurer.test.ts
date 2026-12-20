import { describe, test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { setImmediate as nextMacrotask } from "node:timers/promises";
import { itemAt } from "../../src/lib/arrays.js";
import { fake, partial } from "../support/fakes.js";
import type { Message } from "../support/messages.js";

const sentToRuntime: { type: string; payload: Message }[] = [];

(globalThis as Record<string, unknown>).chrome = {
  runtime: {
    sendMessage: (msg: Message) => {
      sentToRuntime.push({ type: msg["@type"], payload: msg });
      return Promise.resolve({ response: undefined });
    },
  },
};

const { BlurerContentAll } = await import("../../src/content-all/blurer.js");
type FramePath = ConstructorParameters<typeof BlurerContentAll>[0];

const PARENT_PATH = ["2"];

function makeFramePath(
  iframe: HTMLIFrameElement | undefined,
  ownPath = PARENT_PATH,
): FramePath {
  return partial<FramePath>({
    matches: (p: string[]) => p.join() === ownPath.join(),
    findChild: () => iframe,
  });
}

function makeRectJson(
  overrides: Partial<RectJSON<"element-border", "layout-viewport">> = {},
): RectJSON<"element-border", "layout-viewport"> {
  return {
    type: "element-border",
    origin: "layout-viewport",
    x: 10,
    y: 20,
    width: 100,
    height: 50,
    ...overrides,
  };
}

void describe("BlurerContentAll.handleBlurRelay", () => {
  beforeEach(() => {
    sentToRuntime.length = 0;
  });

  void test("propagates null rect as-is when input rect is null", async () => {
    const iframe = partial<HTMLIFrameElement>({
      tagName: "IFRAME",
      isConnected: true,
    });

    new BlurerContentAll(makeFramePath(iframe)).handleBlurRelay(
      PARENT_PATH,
      "0",
      null,
    );
    await nextMacrotask();

    assert.equal(sentToRuntime.length, 1);
    const sent = itemAt(sentToRuntime, 0);
    assert.equal(sent.type, "BlurUp");
    // INVARIANT: null rect must be forwarded, not swallowed
    assert.equal(sent.payload.rect, null);
    assert.deepEqual(sent.payload.path, PARENT_PATH);
  });

  void test("propagates null rect when iframe has no renderable content rect", async () => {
    // WHY: getClientRects returns an empty iterable (zero-size / display:none iframe).
    const iframe = fake<HTMLIFrameElement>({
      tagName: "IFRAME",
      isConnected: true,
      getClientRects: () => [],
      computedStyleMap: () => ({ get: () => undefined }),
    });

    new BlurerContentAll(makeFramePath(iframe)).handleBlurRelay(
      PARENT_PATH,
      "0",
      makeRectJson(),
    );
    await nextMacrotask();

    assert.equal(sentToRuntime.length, 1);
    const sent = itemAt(sentToRuntime, 0);
    assert.equal(sent.type, "BlurUp");
    assert.equal(sent.payload.rect, null);
  });

  void test("ignores a relay addressed to another frame's path", async () => {
    const iframe = partial<HTMLIFrameElement>({
      tagName: "IFRAME",
      isConnected: true,
    });

    new BlurerContentAll(makeFramePath(iframe)).handleBlurRelay(
      ["3"],
      "0",
      null,
    );
    await nextMacrotask();

    assert.equal(sentToRuntime.length, 0);
  });
});
