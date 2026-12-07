import { afterEach, beforeEach, describe, mock, test } from "node:test";
import assert from "node:assert/strict";
import {
  Router,
  sendToRuntime,
  sendToTab,
} from "../../src/lib/chrome-messages";

type Listener = ReturnType<
  ReturnType<typeof Router.newRuntimeInstance>["buildListener"]
>;

/** Chrome serializes replies as JSON on their way to the sender. */
function overTheWire(reply: unknown): unknown {
  return reply === undefined ? undefined : JSON.parse(JSON.stringify(reply));
}

/** Route one message and collect what the listener answers, as the sender gets it. */
async function route(router: { buildListener(): unknown }, type: string) {
  const listener = router.buildListener() as Listener;
  const replies: unknown[] = [];
  const isAsync = listener(
    { "@type": type } as unknown as Parameters<Listener>[0],
    {},
    (r) => replies.push(overTheWire(r)),
  );
  const repliesOnReturn = replies.length;
  await new Promise((resolve) => setImmediate(resolve));
  return { isAsync, replies, repliesOnReturn };
}

function errorOf(replies: unknown[]): {
  name: unknown;
  message: unknown;
  stack?: unknown;
} {
  assert.equal(replies.length, 1);
  const { error } = replies[0] as {
    error: { name: unknown; message: unknown };
  };
  return error;
}

function cyclic(proto: object | null = Object.prototype) {
  const o = Object.create(proto) as Record<string, unknown>;
  o.self = o;
  return o;
}

void describe("Router", () => {
  beforeEach(() => {
    mock.method(console, "debug", () => undefined);
  });
  afterEach(() => {
    mock.restoreAll();
  });

  void test("answers a synchronous handler before returning", async () => {
    const router = Router.newRuntimeInstance().add("GetFrameId", () => 3);
    const { isAsync, replies, repliesOnReturn } = await route(
      router,
      "GetFrameId",
    );
    assert.equal(isAsync, undefined);
    assert.equal(repliesOnReturn, 1);
    assert.deepStrictEqual(replies, [{ response: 3 }]);
  });

  void test("keeps the channel open for an asynchronous handler", async () => {
    const router = Router.newRuntimeInstance().add("GetFrameId", () =>
      Promise.resolve(3),
    );
    const { isAsync, replies } = await route(router, "GetFrameId");
    assert.equal(isAsync, true);
    assert.deepStrictEqual(replies, [{ response: 3 }]);
  });

  void test("does not answer a message without a handler", async () => {
    const router = Router.newRuntimeInstance().add("GetFrameId", () => 3);
    const { isAsync, replies } = await route(router, "CycleHint");
    assert.equal(isAsync, undefined);
    assert.deepStrictEqual(replies, []);
  });

  void test("rejects a second handler of the same type", () => {
    const router = Router.newRuntimeInstance().add("GetFrameId", () => 3);
    assert.throws(
      // WHY: the types forbid this, so only a cast can reach the check.
      () => router.add("GetFrameId" as never, (() => 4) as never),
      /Already registered: type=GetFrameId/,
    );
  });

  void test("routes the handlers of a merged router", async () => {
    const router = Router.newRuntimeInstance().merge(
      Router.newRuntimeInstance().add("GetFrameId", () => 3),
    );
    const { replies } = await route(router, "GetFrameId");
    assert.deepStrictEqual(replies, [{ response: 3 }]);
  });

  void test("rejects merging a router that handles a registered type", async () => {
    const router = Router.newRuntimeInstance().add("GetFrameId", () => 3);
    // WHY: the new type comes first, so a merge that stops midway would keep it.
    const other = Router.newRuntimeInstance()
      .add("CycleHint", () => undefined)
      .add("GetFrameId", () => 4);
    assert.throws(
      () => router.merge(other),
      /Already registered: type=GetFrameId/,
    );
    const registered = await route(router, "GetFrameId");
    assert.deepStrictEqual(registered.replies, [{ response: 3 }]);
    const added = await route(router, "CycleHint");
    assert.deepStrictEqual(added.replies, []);
  });

  const thrown: [string, unknown, string][] = [
    ["an Error", new Error("boom"), "boom"],
    ["a TypeError", new TypeError("boom"), "boom"],
    ["a string", "boom", "boom"],
    ["another value", { code: 1 }, '{"code":1}'],
    ["an empty string", "", ""],
    ["zero", 0, "0"],
    ["undefined", undefined, "undefined"],
    ["a BigInt", 1n, "1"],
    ["a symbol", Symbol("boom"), "Symbol(boom)"],
    ["a cyclic object", cyclic(), "[object Object]"],
    ["an object without a prototype", cyclic(null), "[object Object]"],
  ];
  for (const [name, value, message] of thrown) {
    void test(`answers a throw of ${name} as an error`, async () => {
      const router = Router.newRuntimeInstance().add("GetFrameId", () => {
        throw value;
      });
      const { isAsync, replies } = await route(router, "GetFrameId");
      assert.equal(isAsync, undefined);
      const error = errorOf(replies);
      assert.equal(error.message, message);
      assert.equal(error.name, value instanceof Error ? value.name : "Error");
      if (value instanceof Error) assert.equal(error.stack, value.stack);
    });

    void test(`answers a rejection with ${name} as an error`, async () => {
      const router = Router.newRuntimeInstance().add("GetFrameId", () =>
        Promise.reject(value as Error),
      );
      const { isAsync, replies } = await route(router, "GetFrameId");
      assert.equal(isAsync, true);
      const error = errorOf(replies);
      assert.equal(error.message, message);
      assert.equal(error.name, value instanceof Error ? value.name : "Error");
    });
  }
});

void describe("sendToRuntime and sendToTab", () => {
  const g = globalThis as Record<string, unknown>;
  let calls: unknown[][] = [];
  const fakeChrome = (reply: unknown) => {
    calls = [];
    const sendMessage = (...args: unknown[]) => {
      calls.push(args);
      return Promise.resolve(reply);
    };
    g.chrome = { runtime: { sendMessage }, tabs: { sendMessage } };
  };
  beforeEach(() => {
    mock.method(console, "debug", () => undefined);
  });
  afterEach(() => {
    delete g.chrome;
    mock.restoreAll();
  });

  const senders: [string, () => Promise<unknown>, string, unknown[]][] = [
    [
      "sendToRuntime",
      () => sendToRuntime("CycleHint", { sessionId: 1 }),
      "CycleHint",
      [{ "@type": "CycleHint", sessionId: 1 }],
    ],
    [
      "sendToTab",
      () => sendToTab(7, "CycleHintInTab", { sessionId: 1 }, { frameId: 2 }),
      "CycleHintInTab",
      [7, { "@type": "CycleHintInTab", sessionId: 1 }, { frameId: 2 }],
    ],
  ];
  for (const [name, send, type, args] of senders) {
    void test(`${name} sends the typed message and returns the response`, async () => {
      fakeChrome({ response: "ok" });
      assert.equal(await send(), "ok");
      assert.deepStrictEqual(calls, [args]);
    });

    void test(`${name} throws the error a handler threw`, async () => {
      const thrown = new TypeError("boom");
      const router = Router.newRuntimeInstance().add("GetFrameId", () => {
        throw thrown;
      });
      const { replies } = await route(router, "GetFrameId");
      fakeChrome(replies[0]);
      await assert.rejects(send, (e) => {
        assert.ok(e instanceof Error);
        assert.equal(e.name, "TypeError");
        assert.equal(e.message, "boom");
        assert.equal(e.stack, thrown.stack);
        return true;
      });
    });

    void test(`${name} throws when nothing answers`, async () => {
      for (const reply of [undefined, null]) {
        fakeChrome(reply);
        await assert.rejects(send, {
          message: `No response for ${type}: receiver missing or handler not registered`,
        });
      }
    });
  }

  void test("sendToTab passes empty options by default", async () => {
    fakeChrome({ response: undefined });
    await sendToTab(7, "CycleHintInTab", { sessionId: 1 });
    assert.deepStrictEqual(calls[0]?.[2], {});
  });
});
