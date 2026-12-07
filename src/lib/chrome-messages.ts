import type { SingleLetter } from "./strings";

/**
 * Assigned by content-root when it accepts a hint session. Taken from the
 * clock, so it also increases across top-frame documents of a tab, as long
 * as the wall clock does not step backwards.
 */
export type SessionId = number;

/** A hint session as content-root accepted it. */
export interface HintSession {
  sessionId: SessionId;
  /**
   * The letters content-root takes as input during the session, so that every
   * frame routes the same ones whenever it loads its own settings (#212).
   * Null when content-root's settings had not loaded yet.
   */
  hintLetters: string | null;
}

export interface RuntimeMessages {
  GetSettings: {
    payload: { names: (keyof Settings)[] };
    response: Pick<Settings, keyof Settings>;
  };
  MatchAdditionalSelectors: {
    payload: { url: string };
    response: string[];
  };
  ToggleBlacklist: {
    payload: { pattern: string; lines: string[] };
    response: { added: boolean };
  };

  AttachHints: {
    payload: void;
    /** Answered as soon as content-root accepts the session, not when it ends. */
    response: HintSession;
  };
  HitHint: {
    payload: { sessionId: SessionId; key: SingleLetter };
    response: void;
  };
  CycleHint: {
    payload: { sessionId: SessionId };
    response: void;
  };
  RemoveHints: {
    payload: { sessionId: SessionId; options: ActionOptions; execute: boolean };
    response: void;
  };

  GetFrameId: {
    payload: void;
    response: number;
  };
  ExecuteAction: {
    payload: { id: ElementId; options: ActionOptions };
    response: void;
  };
  ResponseRectsFragment: {
    payload: {
      sessionId: SessionId;
      rects: ElementRects[];
    };
    response: void;
  };
  AllRectsRequest: {
    payload: {
      sessionId: SessionId;
      targetPath: string[];
      viewport: RectJSON<"actual-viewport", "root-viewport">;
      offsets: CoordinatesJSON<"layout-viewport", "root-viewport">;
    };
    response: void;
  };
  ReportFramePath: {
    payload: { path: string[] };
    response: void;
  };
  BlurUp: {
    payload: {
      path: string[];
      rect: RectJSON<"element-border", "layout-viewport"> | null;
    };
    response: void;
  };
}

export interface TabMessages {
  AttachHintsInTab: {
    payload: void;
    response: HintSession;
  };
  HitHintInTab: {
    payload: { sessionId: SessionId; key: SingleLetter };
    response: void;
  };
  CycleHintInTab: {
    payload: { sessionId: SessionId };
    response: void;
  };
  /**
   * Answers without awaiting whether `sessionId` is the live session, and if
   * so stops its input until RemoveHintsInTab ends it.
   */
  BeginRemoveHintsInTab: {
    payload: { sessionId: SessionId };
    response: boolean;
  };
  RemoveHintsInTab: {
    payload: { sessionId: SessionId; options: ActionOptions; execute: boolean };
    response: void;
  };
  /**
   * Broadcast to every frame (no frameId filter) when a session starts or is
   * asked to end, so each frame's KeyboardHandler routes keystrokes correctly
   * even when focus sits in a frame that did not initiate the session (#120).
   * Kept separate from AttachHintsInTab/RemoveHintsInTab on purpose: those
   * are 1:1 RPCs to the session-owning root frame, and frames eavesdropping
   * on them cannot observe the response.
   * Broadcasts are not ordered against each other or against the replies to
   * AttachHints, so frames drop one whose sessionId is older than the latest
   * they have seen.
   * INVARIANT: dispatch true as soon as content-root accepts the session and
   * false once RemoveHints is confirmed for the live session, before its
   * action runs (see RemoveHints in background/hinter.ts). A RemoveHints of
   * an ended session broadcasts nothing.
   */
  SyncHintingState: {
    payload:
      | ({ active: true } & HintSession)
      | { active: false; sessionId: SessionId };
    response: void;
  };

  ExecuteActionInFrame: {
    payload: { id: ElementId; options: ActionOptions };
    response: void;
  };
  ResponseRectsFragment: {
    payload: {
      sessionId: SessionId;
      rects: ElementRects[];
    };
    response: void;
  };
  AllRectsRequest: {
    payload: {
      sessionId: SessionId;
      targetPath: string[];
      viewport: RectJSON<"actual-viewport", "root-viewport">;
      offsets: CoordinatesJSON<"layout-viewport", "root-viewport">;
    };
    response: void;
  };
  BlurRelay: {
    payload: {
      targetPath: string[];
      childSegment: string;
      rect: RectJSON<"element-border", "layout-viewport"> | null;
    };
    response: void;
  };
  BlurRoot: {
    payload: { rect: RectJSON<"element-border", "layout-viewport"> | null };
    response: void;
  };
}

// WHY: use conditional inference so M can be a concrete interface (no index signature needed).
type MPayload<M, T extends keyof M> = M[T] extends { payload: infer P }
  ? P
  : never;
type MResponse<M, T extends keyof M> = M[T] extends { response: infer R }
  ? R
  : never;
type MMessage<M, T extends keyof M> = { readonly "@type": T } & MPayload<M, T>;

type MHandler<M, T extends keyof M> = (
  data: MPayload<M, T>,
  sender: chrome.runtime.MessageSender,
) => MResponse<M, T> | Promise<MResponse<M, T>>;

/**
 * An error as a reply carries it. Chrome serializes replies as JSON, which
 * drops every property of an `Error`, so the parts the sender needs are
 * copied into a plain object.
 */
interface SerializedError {
  name: string;
  message: string;
  stack?: string;
}

type MSendResponseArg<M, T extends keyof M> =
  | { response: MResponse<M, T> }
  | { error: SerializedError };

// WHY: Object.assign avoids TypeScript's spread-of-void complaint.
function makeMessage<M, T extends keyof M>(
  type: T,
  payload: MPayload<M, T>,
): MMessage<M, T> {
  return Object.assign({ "@type": type }, payload);
}

export class Router<
  M,
  // WHY: message types already registered; void means none registered yet.
  RegisteredTypes extends keyof M | void,
> {
  private readonly handlers = new Map<keyof M, MHandler<M, keyof M>>();

  // WHY: use the static factories instead of `new Router`.
  // eslint-disable-next-line @typescript-eslint/no-empty-function
  private constructor() {}

  static newRuntimeInstance(): Router<RuntimeMessages, void> {
    return new Router();
  }

  static newTabInstance(): Router<TabMessages, void> {
    return new Router();
  }

  add<T extends Exclude<keyof M, RegisteredTypes>>(
    type: T,
    handler: MHandler<M, T>,
  ): Router<M, Exclude<RegisteredTypes | T, void>> {
    this.assertUnregistered(type);
    this.handlers.set(type, handler);
    return this;
  }

  // WHY: M is fixed on the router, so merge only accepts routers of the same channel.
  merge<T extends Exclude<keyof M, RegisteredTypes>>(
    router: Router<M, T>,
  ): Router<M, Exclude<RegisteredTypes | T, void>> {
    // WHY: check every type first, so a rejected merge leaves this router unchanged.
    for (const type of router.handlers.keys()) {
      this.assertUnregistered(type);
    }
    for (const [type, handler] of router.handlers) {
      this.handlers.set(type, handler);
    }
    return this;
  }

  private assertUnregistered(type: keyof M) {
    if (this.handlers.has(type))
      throw Error(`Already registered: type=${String(type)}`);
  }

  /**
   * Returns true if the message is handled asynchronously.
   * See https://developer.chrome.com/docs/extensions/mv3/messaging/#simple.
   */
  private route<T extends keyof M>(
    message: MMessage<M, T>,
    sender: chrome.runtime.MessageSender,
    sendResponse: (arg: MSendResponseArg<M, T>) => void,
  ): boolean | void {
    const msgType = (message as { "@type": keyof M })["@type"];

    const handler = this.handlers.get(msgType);
    if (!handler) return;

    console.debug("Recieve: ", message);
    console.debug("Handle: ", handler);

    let response: MResponse<M, T> | Promise<MResponse<M, T>> | undefined;
    // WHY: boxed, because a handler can throw a falsy value such as "" or undefined.
    let thrown: { error: unknown } | undefined;
    try {
      response = handler(message, sender);
    } catch (error) {
      thrown = { error };
    }

    if (response instanceof Promise) {
      response
        .then((r) => sendResponse({ response: r }))
        .catch((e) => sendResponse(buildErrorArg(e)));
      return true;
    } else if (thrown) {
      sendResponse(buildErrorArg(thrown.error));
    } else {
      sendResponse({ response: response! });
    }
  }

  buildListener() {
    return this.route.bind(this);
  }
}

function buildErrorArg(error: unknown): { error: SerializedError } {
  if (error instanceof Error) {
    const { name, message, stack } = error;
    return { error: { name, message, stack } };
  }
  return { error: { name: "Error", message: describeThrown(error) } };
}

function describeThrown(value: unknown): string {
  if (typeof value === "string") return value;
  try {
    const json = JSON.stringify(value);
    if (json !== undefined) return json;
  } catch {
    // WHY: a BigInt or a cyclic object cannot be stringified; String() below still describes it.
  }
  try {
    return String(value);
  } catch {
    // WHY: String() throws on an object without a prototype; the sender must still get an error.
    return Object.prototype.toString.call(value);
  }
}

function unwrapReply<R>(
  type: string,
  reply: { response: R } | { error: SerializedError } | null | undefined,
): R {
  if (reply == null)
    throw Error(
      `No response for ${type}: receiver missing or handler not registered`,
    );
  if ("error" in reply) {
    const { name, message, stack } = reply.error;
    const error = new Error(message);
    error.name = name;
    if (stack !== undefined) error.stack = stack;
    throw error;
  }
  return reply.response;
}

export async function sendToRuntime<T extends keyof RuntimeMessages>(
  type: T,
  payload: MPayload<RuntimeMessages, T>,
): Promise<MResponse<RuntimeMessages, T>> {
  const msg = makeMessage<RuntimeMessages, T>(type, payload);
  const r = await chrome.runtime.sendMessage<
    typeof msg,
    MSendResponseArg<RuntimeMessages, T> | undefined
  >(msg);
  return unwrapReply(type, r);
}

export async function sendToTab<T extends keyof TabMessages>(
  tabId: number,
  type: T,
  payload: MPayload<TabMessages, T>,
  options: chrome.tabs.MessageSendOptions = {},
): Promise<MResponse<TabMessages, T>> {
  const msg = makeMessage<TabMessages, T>(type, payload);
  const r = await chrome.tabs.sendMessage<
    typeof msg,
    MSendResponseArg<TabMessages, T> | undefined
  >(tabId, msg, options);
  return unwrapReply(type, r);
}
