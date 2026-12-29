import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import type * as fc from "fast-check";
import { itemAt } from "../../src/lib/arrays.js";
import { partial } from "../support/fakes.js";
import {
  listenerOf,
  sessionIdOf,
  type Message,
  type MessageListener,
} from "../support/messages.js";

/**
 * Several frames' HinterClients and KeyboardHandlerContentAll, the background
 * router and HinterContentRoot in one process, connected by a fake
 * `chrome.runtime` / `chrome.tabs`. A Bus decides when each message is
 * delivered. The World records what the letter invariant needs to know about
 * every user action and message.
 */

export type Destination = "background" | "root" | Frame;

export interface Bus {
  /** Delivers a message by calling `invoke`, which resolves to the reply. */
  deliver(
    to: Destination,
    message: Message,
    invoke: () => Promise<unknown>,
  ): Promise<unknown>;
}

const TAB_ID = 1;
export const SETTINGS = {
  magicKey: "Space",
  stickyKey: "KeyQ",
  cancelKey: "Escape",
  actionKey: "Enter",
  cycleKey: "Tab",
  blurKey: "",
  hints: "asdf",
};

export const KEYS = {
  Space: " ",
  KeyQ: "q",
  KeyA: "a",
  KeyG: "g",
  Escape: "Escape",
  Enter: "Enter",
  Tab: "Tab",
};

export type KeyCode = keyof typeof KEYS;

const isKeyCode = (code: string): code is KeyCode => Object.hasOwn(KEYS, code);
export const KEY_CODES = Object.keys(KEYS).filter(isKeyCode);

export function keyEvent(type: "keydown" | "keyup", code: KeyCode) {
  return partial<KeyboardEvent>({
    type,
    key: KEYS[code],
    code,
    shiftKey: false,
    altKey: false,
    ctrlKey: false,
    metaKey: false,
  });
}

/** One thing the user (or the frame's page) did in one frame. */
export interface Stroke {
  at: number;
  frameId: number;
  /** Set when the frame's HinterClient started an attach. */
  attach?: {
    /** Null when content-root rejected it. */
    sessionId?: number | null;
    /** When the AttachHints reply reached the frame. */
    repliedAt?: number;
    /** When attachHints() settled, after the client had acted on the reply. */
    settledAt?: number;
  };
  /** The frame's HinterClient was asked to remove the hints. */
  removed: boolean;
  /** The key the frame's HinterClient was asked to hit. */
  hit?: string;
  /** The session the RemoveHints message of this stroke named. */
  removeSent?: number;
  /** The hint letter the frame took from the page. */
  letter?: string;
  /** The HitHintInTab messages of this stroke that reached content-root. */
  arrivals: { at: number; sessionId: number; taken: boolean }[];
}

/** Attributes every message to the stroke whose call chain sent it. */
const strokes = new AsyncLocalStorage<Stroke>();

let world: World | null = null;
const currentWorld = () => {
  if (!world) throw Error("no world");
  return world;
};
/** Routes the fake `chrome` to `w`. */
const makeCurrent = (w: World) => {
  world = w;
};

(globalThis as Record<string, unknown>).window = globalThis;
(globalThis as Record<string, unknown>).parent = globalThis;
(globalThis as Record<string, unknown>).document = {
  body: {},
  activeElement: null,
  documentElement: { clientWidth: 800, clientHeight: 600 },
};
export const fakeRuntime = {
  sendMessage: (message: Message): Promise<unknown> => {
    const stroke = strokes.getStore();
    if (stroke && message["@type"] === "RemoveHints")
      stroke.removeSent = sessionIdOf(message);
    const w = currentWorld();
    const reply = w.deliver("background", message, 0);
    const attach = stroke?.attach;
    if (attach && message["@type"] === "AttachHints") {
      // WHY: registered first, so it runs before HinterClient sees the reply.
      void reply.then(() => (attach.repliedAt = w.tick()));
    }
    return reply;
  },
};
(globalThis as Record<string, unknown>).chrome = {
  runtime: fakeRuntime,
  tabs: {
    sendMessage: (
      _tabId: number,
      message: Message,
      options: chrome.tabs.MessageSendOptions = {},
    ) => {
      const w = currentWorld();
      if (options.frameId === 0) return w.deliver("root", message, 0);
      if (options.frameId !== undefined) {
        return w.deliver(itemAt(w.frames, options.frameId), message, 0);
      }
      if (message["@type"] === "SyncHintingState" && message.active !== true) {
        w.countFalse(sessionIdOf(message));
      }
      return Promise.all(w.frames.map((f) => w.deliver(f, message, 0)));
    },
  },
};

export const errors: unknown[] = [];
console.debug = () => undefined;
// WHY: rects that reach content-root after their session ended are logged.
console.warn = () => undefined;
// WHY: printError logs each cause as ("  Caused by", cause); keep the error, not the label.
console.error = (...args: unknown[]) => errors.push(args.at(-1));

const { Router } = await import("../../src/lib/chrome-messages.js");
const { printError } = await import("../../src/lib/errors.js");
const { default: HinterClient } =
  await import("../../src/lib/hinter-client.js");
const { KeyboardHandlerContentAll } =
  await import("../../src/content-all/keyboard-handler.js");
const { HinterContentRoot, buildHinterRouter } =
  await import("../../src/content-root/hinter.js");
const { RectAggregatorClient } =
  await import("../../src/content-root/rect-aggregator-client.js");
const { router: backgroundRouter } =
  await import("../../src/background/hinter.js");
const { router: backgroundRectRouter } =
  await import("../../src/background/rect-aggregator.js");
const framePaths = await import("../../src/background/frame-paths.js");
type Blurer = ConstructorParameters<typeof KeyboardHandlerContentAll>[0];
type View = ConstructorParameters<typeof HinterContentRoot>[1];

const backgroundListener = listenerOf(
  Router.newRuntimeInstance()
    .merge(backgroundRectRouter)
    .merge(backgroundRouter),
);

function invokeListener(
  listener: MessageListener,
  message: Message,
  frameId: number,
): Promise<unknown> {
  return new Promise((resolve) => {
    let answered = false;
    const async = listener(
      message,
      { tab: partial<chrome.tabs.Tab>({ id: TAB_ID }), frameId },
      (arg) => {
        answered = true;
        // WHY: Chrome serializes replies as JSON, which drops what JSON cannot hold, such as an Error's properties.
        resolve(
          arg === undefined ? undefined : JSON.parse(JSON.stringify(arg)),
        );
      },
    );
    if (async !== true && !answered) resolve(undefined);
  });
}

/** Every delivery and every reply is a task the scheduler orders. */
export function schedulerBus(scheduler: fc.Scheduler): Bus {
  return {
    async deliver(_to, message, invoke) {
      const type = message["@type"];
      await scheduler.schedule(Promise.resolve(), `deliver ${type}`);
      const reply = await invoke();
      return scheduler.schedule(Promise.resolve(reply), `reply ${type}`);
    },
  };
}

/**
 * Delivers at once, except that SyncHintingState broadcasts wait in each
 * frame's inbox, and messages to content-root can be held, until the test
 * releases them.
 */
export class ManualBus implements Bus {
  private readonly held = new Map<string, (() => void)[]>();
  /** Messages that reached content-root, in order. */
  readonly rootReceived: Message[] = [];

  /** Holds content-root's messages of `type`; returns the release. */
  hold(type: string): () => void {
    const gate: (() => void)[] = [];
    this.held.set(type, gate);
    return () => {
      this.held.delete(type);
      gate.forEach((release) => release());
    };
  }

  async deliver(
    to: Destination,
    message: Message,
    invoke: () => Promise<unknown>,
  ) {
    if (to instanceof Frame && message["@type"] === "SyncHintingState") {
      to.inbox.push(message);
      return { response: undefined };
    }
    if (to === "root") {
      const gate = this.held.get(message["@type"]);
      if (gate) await new Promise<void>((resolve) => void gate.push(resolve));
      this.rootReceived.push(message);
    }
    return invoke();
  }
}

/** Mirrors HintView's preconditions: start() once, render() and hit() only after it. */
class FakeView {
  started = false;
  /** The targets rendered since start(). */
  readonly targets: HintedElement[] = [];
  isStarted = () => this.started;
  start() {
    if (this.started) throw Error("view already started");
    this.started = true;
    this.targets.length = 0;
  }
  render(targets: HintedElement[]) {
    if (!this.started) throw Error("render before start");
    this.targets.push(...targets);
  }
  hit() {
    if (!this.started) throw Error("hit before start");
  }
  remove() {
    if (!this.started) throw Error("remove before start");
    this.started = false;
  }
  computeCycleSet = (hit: HintedElement) => [hit];
}

/** Frame i has frameId i and is the only child of frame i - 1. */
const framePathOf = (frameId: number) => Array<string>(frameId).fill("0");

/** The content-all side of a frame, wired as in content-all.ts. */
export class Frame {
  readonly client = new HinterClient();
  blacklisted = false;
  /** The hint letters of the frame's own settings. */
  hints = SETTINGS.hints;
  readonly keys = new KeyboardHandlerContentAll(
    partial<Blurer>({ blur: () => assert.fail("blur() was not expected") }),
    this.client,
  );
  readonly path: string[];
  readonly listener: MessageListener;
  /** SyncHintingState broadcasts a ManualBus has not delivered yet. */
  inbox: Message[] = [];
  /** The SyncHintingState broadcasts delivered to this frame. */
  readonly heard: { at: number; sessionId: number; active: boolean }[] = [];
  private readonly w: World;
  readonly frameId: number;

  constructor(w: World, frameId: number, frameCount: number) {
    this.w = w;
    this.frameId = frameId;
    this.path = framePathOf(frameId);
    this.listener = listenerOf(
      Router.newTabInstance()
        .add("ExecuteActionInFrame", () => undefined)
        .add("SyncHintingState", (state) => {
          const { sessionId, active } = state;
          this.heard.push({ at: w.tick(), sessionId, active });
          if (this.client.syncHinting(state) && state.active)
            this.send({ "@type": "ReportFramePath", path: this.path });
        })
        .add("AllRectsRequest", (request) => {
          if (request.targetPath.join() !== this.path.join()) return;
          this.send({
            "@type": "ResponseRectsFragment",
            sessionId: request.sessionId,
            rects: [
              {
                id: { frameId: request.frameId, index: 0 },
                rects: [],
                descriptions: { short: "link" },
              },
            ],
          });
          if (this.frameId + 1 < frameCount)
            this.send({
              "@type": "AllRectsRequest",
              ...request,
              targetPath: framePathOf(this.frameId + 1),
            });
        }),
    );
    this.recordClientCalls();
    this.setHints(SETTINGS.hints);
  }

  private recordClientCalls() {
    const client = this.client;
    const attachHints = client.attachHints.bind(client);
    client.attachHints = () => {
      const stroke = strokes.getStore();
      const attach: NonNullable<Stroke["attach"]> = {};
      if (stroke) stroke.attach = attach;
      const promise = attachHints();
      const settled = () => {
        attach.settledAt = this.w.tick();
      };
      void promise.then(settled, settled);
      return promise;
    };
    const hitHint = client.hitHint.bind(client);
    client.hitHint = (key) => {
      const stroke = strokes.getStore();
      if (stroke) stroke.hit = key;
      return hitHint(key);
    };
    const removeHints = client.removeHints.bind(client);
    client.removeHints = (options, execute) => {
      const stroke = strokes.getStore();
      if (stroke) stroke.removed = true;
      return removeHints(options, execute);
    };
  }

  /** A settings load of this frame finishes; it may be mid-session (#212). */
  setHints(hints: string) {
    this.hints = hints;
    this.keys.setup(
      { ...SETTINGS, hints },
      this.blacklisted ? ["example.com"] : [],
      this.keys.newBlacklistTicket(),
    );
  }

  private send(message: Message) {
    this.w.deliver("background", message, this.frameId).catch(printError);
  }

  setBlacklisted(blacklisted: boolean) {
    this.blacklisted = blacklisted;
    this.keys.updateBlacklist(
      blacklisted ? ["example.com"] : [],
      this.keys.newBlacklistTicket(),
    );
  }

  /** Delivers one SyncHintingState broadcast now. */
  receive(message: Message) {
    this.listener(message, {}, () => undefined);
  }

  /** Delivers the broadcasts waiting in the inbox, in arrival order. */
  deliverInbox() {
    this.take().forEach((m) => this.receive(m));
  }

  /** Removes and returns the broadcasts waiting in the inbox. */
  take(): Message[] {
    const taken = this.inbox;
    this.inbox = [];
    return taken;
  }
}

/** Content-root's session as seen from the messages it received and answered. */
export interface RootSession {
  id: number;
  /** Null when content-root's settings had not loaded at the accept. */
  hints: string | null;
  /** The letters content-root received while the session took input. */
  input: string;
  removing: boolean;
}

export class World {
  readonly view = new FakeView();
  readonly frames: Frame[];
  readonly strokes: Stroke[] = [];
  /** When content-root accepted each session. */
  readonly acceptedAt = new Map<number, number>();
  /** The first BeginRemoveHintsInTab of each session to reach content-root. */
  readonly beginRemoves = new Map<number, { at: number; stroke?: Stroke }>();
  /** The latest session content-root accepted. */
  rootSession: RootSession | null = null;
  /** Broken invariants noticed while messages were being delivered. */
  readonly violations: string[] = [];
  /** How many sessions content-root has removed. */
  removals = 0;
  /** How many times content-root confirmed each session live on removal. */
  private readonly confirmed = new Map<number, number>();
  private readonly falses = new Map<number, number>();
  readonly unconfirmedFalses: number[] = [];
  private readonly bus: Bus;
  private clock = 0;
  private hinter!: InstanceType<typeof HinterContentRoot>;
  /** content-root and content-all of the top frame, as one listener. */
  private topListener!: MessageListener;
  private rootHints: string | null = null;

  constructor(bus: Bus, frameCount: number) {
    this.bus = bus;
    makeCurrent(this);
    errors.length = 0;
    // WHY: the table is module state and outlives the previous run's world.
    framePaths.forgetTab(TAB_ID);
    this.frames = Array.from(
      { length: frameCount },
      (_, i) => new Frame(this, i, frameCount),
    );
    this.startRoot();
  }

  /**
   * Replaces content-root with one whose settings have not loaded yet. Only
   * before any session, whose state would otherwise outlive the old one.
   */
  startRoot() {
    assert.equal(this.acceptedAt.size, 0, "no session was accepted yet");
    this.rootHints = null;
    const aggregator = new RectAggregatorClient();
    const action = aggregator.action.bind(aggregator);
    aggregator.action = (id, options) => {
      this.removals++;
      return action(id, options);
    };
    const hinter = new HinterContentRoot(aggregator, partial<View>(this.view));
    this.hinter = hinter;
    const rootListener = listenerOf(
      Router.newTabInstance()
        .add("ResponseRectsFragment", (m) => {
          aggregator.handleRects(m.sessionId, m.rects);
        })
        .merge(buildHinterRouter(hinter)),
    );
    this.topListener = (message, sender, sendResponse) => {
      let respond = sendResponse;
      const stroke = strokes.getStore();
      if (message["@type"] === "AttachHintsInTab") {
        respond = (arg) => {
          const accepted =
            arg.response === undefined ? undefined : sessionIdOf(arg.response);
          if (accepted !== undefined) {
            this.acceptedAt.set(accepted, this.tick());
            this.rootSession = {
              id: accepted,
              hints: this.rootHints,
              input: "",
              removing: false,
            };
          }
          if (stroke?.attach) stroke.attach.sessionId = accepted ?? null;
          sendResponse(arg);
        };
      }
      if (message["@type"] === "BeginRemoveHintsInTab") {
        const id = sessionIdOf(message);
        this.checkTargets("before BeginRemoveHintsInTab");
        if (!this.beginRemoves.has(id))
          this.beginRemoves.set(id, { at: this.tick(), stroke });
        respond = (arg) => {
          if (arg.response === true) {
            this.confirmed.set(id, (this.confirmed.get(id) ?? 0) + 1);
            if (this.rootSession?.id === id) this.rootSession.removing = true;
          }
          sendResponse(arg);
        };
      }
      const handled =
        rootListener(message, sender, respond) ??
        itemAt(this.frames, 0).listener(message, sender, respond);
      if (message["@type"] === "HitHintInTab") {
        const id = sessionIdOf(message);
        const session = this.rootSession;
        const taken = session?.id === id && !session.removing;
        stroke?.arrivals.push({ at: this.tick(), sessionId: id, taken });
        const { key } = message;
        assert.ok(typeof key === "string");
        if (taken && (session.hints?.includes(key) ?? true))
          session.input += key;
        this.checkTargets("after HitHintInTab");
      }
      return handled;
    };
  }

  /** Content-root's settings load finishes. */
  setupRoot(hints: string) {
    this.rootHints = hints;
    const session = this.rootSession;
    if (session?.hints === null) {
      session.hints = hints;
      session.input = Array.from(session.input)
        .filter((l) => hints.includes(l))
        .join("");
    }
    this.hinter.setup(hints);
  }

  tick() {
    return ++this.clock;
  }

  /** Runs a user action in a frame as a new stroke. */
  stroke<T>(frameId: number, run: (stroke: Stroke) => T): T {
    const stroke: Stroke = {
      at: this.tick(),
      frameId,
      removed: false,
      arrivals: [],
    };
    this.strokes.push(stroke);
    return strokes.run(stroke, run, stroke);
  }

  /**
   * Every rendered hint reflects all the letters content-root received for the
   * live session.
   */
  checkTargets(when: string) {
    const session = this.rootSession;
    if (!this.view.started || !session || session.removing) return;
    const { input } = session;
    for (const t of this.view.targets) {
      let expected: HintedElement["state"] = "disabled";
      if (input === "") expected = "init";
      else if (t.hint === input) expected = "hit";
      else if (t.hint.startsWith(input)) expected = "candidate";
      if (t.state !== expected)
        this.violations.push(
          `${when}: hint ${t.hint} is ${t.state}, not ${expected}, after input "${input}"`,
        );
    }
  }

  /** Records a SyncHintingState(false) broadcast of session `id`. */
  countFalse(id: number) {
    const count = (this.falses.get(id) ?? 0) + 1;
    this.falses.set(id, count);
    if (count > (this.confirmed.get(id) ?? 0)) this.unconfirmedFalses.push(id);
  }

  deliver(
    to: Destination,
    message: Message,
    senderFrameId: number,
  ): Promise<unknown> {
    return this.bus.deliver(to, message, () => {
      let listener = backgroundListener;
      if (to === "root") listener = this.topListener;
      else if (to instanceof Frame) listener = to.listener;
      return invokeListener(listener, message, senderFrameId);
    });
  }
}
