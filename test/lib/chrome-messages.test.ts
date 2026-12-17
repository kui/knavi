import { afterEach, beforeEach, describe, mock, test } from "node:test";
import assert from "node:assert/strict";
import {
  Router,
  sendToRuntime,
  sendToTab,
} from "../../src/lib/chrome-messages";
import { setImmediate as nextMacrotask } from "node:timers/promises";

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
  await nextMacrotask();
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
    const router = Router.newRuntimeInstance().add(
      "MatchAdditionalSelectors",
      () => ["x"],
    );
    const { isAsync, replies, repliesOnReturn } = await route(
      router,
      "MatchAdditionalSelectors",
    );
    assert.equal(isAsync, undefined);
    assert.equal(repliesOnReturn, 1);
    assert.deepStrictEqual(replies, [{ response: ["x"] }]);
  });

  void test("keeps the channel open for an asynchronous handler", async () => {
    const router = Router.newRuntimeInstance().add(
      "MatchAdditionalSelectors",
      () => Promise.resolve(["x"]),
    );
    const { isAsync, replies } = await route(
      router,
      "MatchAdditionalSelectors",
    );
    assert.equal(isAsync, true);
    assert.deepStrictEqual(replies, [{ response: ["x"] }]);
  });

  void test("does not answer a message without a handler", async () => {
    const router = Router.newRuntimeInstance().add(
      "MatchAdditionalSelectors",
      () => ["x"],
    );
    const { isAsync, replies } = await route(router, "CycleHint");
    assert.equal(isAsync, undefined);
    assert.deepStrictEqual(replies, []);
  });

  void test("rejects a second handler of the same type", () => {
    const router = Router.newRuntimeInstance().add(
      "MatchAdditionalSelectors",
      () => ["x"],
    );
    assert.throws(
      // WHY: the types forbid this, so only a cast can reach the check.
      () =>
        router.add("MatchAdditionalSelectors" as never, (() => ["y"]) as never),
      /Already registered: type=MatchAdditionalSelectors/,
    );
  });

  void test("routes the handlers of a merged router", async () => {
    const router = Router.newRuntimeInstance().merge(
      Router.newRuntimeInstance().add("MatchAdditionalSelectors", () => ["x"]),
    );
    const { replies } = await route(router, "MatchAdditionalSelectors");
    assert.deepStrictEqual(replies, [{ response: ["x"] }]);
  });

  void test("rejects merging a router that handles a registered type", async () => {
    const router = Router.newRuntimeInstance().add(
      "MatchAdditionalSelectors",
      () => ["x"],
    );
    // WHY: the new type comes first, so a merge that stops midway would keep it.
    const other = Router.newRuntimeInstance()
      .add("CycleHint", () => undefined)
      .add("MatchAdditionalSelectors", () => ["y"]);
    assert.throws(
      // WHY: the types forbid this, so only the expected error lets it compile.
      // @ts-expect-error `other` handles a type that `router` already handles.
      () => router.merge(other),
      /Already registered: type=MatchAdditionalSelectors/,
    );
    const registered = await route(router, "MatchAdditionalSelectors");
    assert.deepStrictEqual(registered.replies, [{ response: ["x"] }]);
    const added = await route(router, "CycleHint");
    assert.deepStrictEqual(added.replies, []);
  });

  void test("rejects merging a router with a registered type at compile time (#258)", () => {
    assert.throws(
      () =>
        Router.newRuntimeInstance()
          .add("MatchAdditionalSelectors", () => ["x"])
          .merge(
            // @ts-expect-error the merged router handles a registered type.
            Router.newRuntimeInstance().add("MatchAdditionalSelectors", () => [
              "y",
            ]),
          ),
      /Already registered: type=MatchAdditionalSelectors/,
    );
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
      const router = Router.newRuntimeInstance().add(
        "MatchAdditionalSelectors",
        () => {
          throw value;
        },
      );
      const { isAsync, replies } = await route(
        router,
        "MatchAdditionalSelectors",
      );
      assert.equal(isAsync, undefined);
      const error = errorOf(replies);
      assert.equal(error.message, message);
      assert.equal(error.name, value instanceof Error ? value.name : "Error");
      if (value instanceof Error) assert.equal(error.stack, value.stack);
    });

    void test(`answers a rejection with ${name} as an error`, async () => {
      const router = Router.newRuntimeInstance().add(
        "MatchAdditionalSelectors",
        () => Promise.reject(value as Error),
      );
      const { isAsync, replies } = await route(
        router,
        "MatchAdditionalSelectors",
      );
      assert.equal(isAsync, true);
      const error = errorOf(replies);
      assert.equal(error.message, message);
      assert.equal(error.name, value instanceof Error ? value.name : "Error");
    });
  }

  void test("answers an error with its cause chain", async () => {
    const middle = new RangeError("middle", { cause: { code: 1 } });
    const router = Router.newRuntimeInstance().add(
      "MatchAdditionalSelectors",
      () => {
        throw new Error("outer", { cause: middle });
      },
    );
    const { replies } = await route(router, "MatchAdditionalSelectors");
    assert.deepStrictEqual((errorOf(replies) as { cause?: unknown }).cause, {
      name: "RangeError",
      message: "middle",
      stack: middle.stack,
      cause: { name: "Error", message: '{"code":1}' },
    });
  });

  void test("answers an error whose cause chain loops", async () => {
    const loop = new Error("loop");
    loop.cause = loop;
    const router = Router.newRuntimeInstance().add(
      "MatchAdditionalSelectors",
      () => {
        throw loop;
      },
    );
    const { replies } = await route(router, "MatchAdditionalSelectors");
    let depth = 0;
    for (let c: unknown = errorOf(replies); c !== undefined; depth++)
      c = (c as { cause?: unknown }).cause;
    assert.equal(depth, 10);
  });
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
      "CycleHint to background failed: ",
      [{ "@type": "CycleHint", sessionId: 1 }],
    ],
    [
      "sendToTab",
      () => sendToTab(7, "CycleHintInTab", { sessionId: 1 }, { frameId: 2 }),
      "CycleHintInTab to tab 7 frame 2 failed: ",
      [7, { "@type": "CycleHintInTab", sessionId: 1 }, { frameId: 2 }],
    ],
  ];
  for (const [name, send, prefix, args] of senders) {
    void test(`${name} sends the typed message and returns the response`, async () => {
      fakeChrome({ response: "ok" });
      assert.equal(await send(), "ok");
      assert.deepStrictEqual(calls, [args]);
    });

    void test(`${name} throws an error naming the message and target, caused by the handler's error`, async () => {
      const thrown = new TypeError("boom");
      const router = Router.newRuntimeInstance().add(
        "MatchAdditionalSelectors",
        () => {
          throw thrown;
        },
      );
      const { replies } = await route(router, "MatchAdditionalSelectors");
      fakeChrome(replies[0]);
      await assert.rejects(send, (e) => {
        assert.ok(e instanceof Error);
        assert.equal(e.message, `${prefix}boom`);
        assert.notEqual(e.stack, thrown.stack);
        const { cause } = e;
        assert.ok(cause instanceof Error);
        assert.equal(cause.name, "TypeError");
        assert.equal(cause.message, "boom");
        assert.equal(cause.stack, thrown.stack);
        return true;
      });
    });

    void test(`${name} throws an error naming the message and target when Chrome rejects the send`, async () => {
      const rejection = new Error(
        "Could not establish connection. Receiving end does not exist.",
      );
      g.chrome = {
        runtime: { sendMessage: () => Promise.reject(rejection) },
        tabs: { sendMessage: () => Promise.reject(rejection) },
      };
      await assert.rejects(send, (e) => {
        assert.ok(e instanceof Error);
        assert.equal(e.message, `${prefix}${rejection.message}`);
        assert.equal(e.cause, rejection);
        return true;
      });
    });

    void test(`${name} throws when nothing answers`, async () => {
      for (const reply of [undefined, null]) {
        fakeChrome(reply);
        await assert.rejects(send, {
          message: `${prefix}no response; receiver missing or handler not registered`,
        });
      }
    });
  }

  void test("a relayed error names every hop and keeps the original as the last cause", async () => {
    const thrown = new TypeError("boom");
    const root = Router.newTabInstance().add("CycleHintInTab", () => {
      throw thrown;
    });
    const rootReply = (await route(root, "CycleHintInTab")).replies[0];
    g.chrome = { tabs: { sendMessage: () => Promise.resolve(rootReply) } };
    const background = Router.newRuntimeInstance().add("CycleHint", () =>
      sendToTab(3, "CycleHintInTab", { sessionId: 1 }, { frameId: 0 }),
    );
    const backgroundReply = (await route(background, "CycleHint")).replies[0];
    g.chrome = {
      runtime: { sendMessage: () => Promise.resolve(backgroundReply) },
    };

    await assert.rejects(sendToRuntime("CycleHint", { sessionId: 1 }), (e) => {
      const chain = [];
      for (let c: unknown = e; c instanceof Error; c = c.cause) chain.push(c);
      assert.deepStrictEqual(
        chain.map((c) => [c.name, c.message]),
        [
          [
            "Error",
            "CycleHint to background failed: CycleHintInTab to tab 3 frame 0 failed: boom",
          ],
          ["Error", "CycleHintInTab to tab 3 frame 0 failed: boom"],
          ["TypeError", "boom"],
        ],
      );
      assert.equal(chain[2]?.stack, thrown.stack);
      return true;
    });
  });

  void test("sendToTab passes empty options by default", async () => {
    fakeChrome({ response: undefined });
    await sendToTab(7, "CycleHintInTab", { sessionId: 1 });
    assert.deepStrictEqual(calls[0]?.[2], {});
  });
});
