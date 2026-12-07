import { describe, test, beforeEach } from "node:test";
import assert from "node:assert/strict";

const sentToRuntime: { type: string; payload: unknown }[] = [];

class FakeHTMLElement {
  readonly localName = "x-host";
  readonly closedRoot: unknown;
  constructor(closedRoot: unknown = null) {
    this.closedRoot = closedRoot;
  }
}
(globalThis as Record<string, unknown>).HTMLElement = FakeHTMLElement;

(globalThis as Record<string, unknown>).chrome = {
  dom: {
    openOrClosedShadowRoot: (e: FakeHTMLElement) => e.closedRoot,
  },
  runtime: {
    sendMessage: (msg: { "@type": string }) => {
      sentToRuntime.push({ type: msg["@type"], payload: msg });
      return Promise.resolve({ response: undefined });
    },
  },
};

interface FakeWindow {
  parent: FakeWindow;
  frames: FakeWindow[];
  frameElement?: unknown;
  posted: unknown[];
  postMessage(data: unknown, targetOrigin: string): void;
}

function makeWindow(parent?: FakeWindow): FakeWindow {
  const w: FakeWindow = {
    parent: parent ?? (undefined as unknown as FakeWindow),
    frames: [],
    posted: [],
    postMessage(data) {
      w.posted.push(data);
    },
  };
  if (!parent) w.parent = w;
  return w;
}

function addChild(parent: FakeWindow): FakeWindow {
  const child = makeWindow(parent);
  parent.frames.push(child);
  return child;
}

function setGlobals(self: FakeWindow, document: unknown = emptyDocument()) {
  const g = globalThis as Record<string, unknown>;
  g.window = self;
  g.parent = self.parent;
  g.document = document;
}

function emptyDocument() {
  return {
    querySelectorAll: () => [],
    getElementsByTagName: () => [],
  };
}

/** A document whose only shadow host holds `iframes`. */
function documentWithShadowIframes(iframes: unknown[]) {
  return {
    querySelectorAll: () => [
      { shadowRoot: { querySelectorAll: () => iframes } },
    ],
    getElementsByTagName: () => [],
  };
}

/**
 * A document with a host of a closed shadow root holding `closedIframes`,
 * followed by a host of an open one holding `openIframes`.
 */
function documentWithClosedAndOpenShadowIframes(
  closedIframes: unknown[],
  openIframes: unknown[],
) {
  const doc = {
    querySelectorAll: () => [closedHost, openHost],
    getElementsByTagName: () => [],
  };
  const closedHost = Object.assign(
    new FakeHTMLElement({
      querySelectorAll: (s: string) => (s === "iframe" ? closedIframes : []),
    }),
    { shadowRoot: null, ownerDocument: doc },
  );
  const openHost = {
    shadowRoot: {
      querySelectorAll: (s: string) => (s === "iframe" ? openIframes : []),
    },
  };
  return doc;
}

const { FramePath } = await import("../../src/content-all/frame-path.js");

const ASSIGNMENT = "com.github.kui.knavi.FramePathAssignment";

void describe("FramePath.current", () => {
  void test("is empty in the top frame", () => {
    const top = makeWindow();
    setGlobals(top);
    assert.deepEqual(new FramePath().current(), []);
  });

  void test("counts indices in window.frames up to the top", () => {
    const top = makeWindow();
    addChild(top);
    const mid = addChild(top);
    addChild(mid);
    const leaf = addChild(mid);
    setGlobals(leaf);
    assert.deepEqual(new FramePath().current(), ["1", "1"]);
  });

  void test("is unknown for a cross-origin iframe in a shadow root", () => {
    const top = makeWindow();
    const child = makeWindow(top); // WHY: not in top.frames
    Object.defineProperty(child, "frameElement", {
      get() {
        throw new Error("SecurityError");
      },
    });
    setGlobals(child);
    assert.equal(new FramePath().current(), undefined);
  });

  void test("uses frameElement for a same-origin iframe in a shadow root", () => {
    const top = makeWindow();
    const child = makeWindow(top);
    const other = {};
    const iframe: { ownerDocument?: unknown } = {};
    iframe.ownerDocument = documentWithShadowIframes([other, iframe]);
    child.frameElement = iframe;
    setGlobals(child);
    assert.deepEqual(new FramePath().current(), ["s1"]);
  });

  void test("uses the path assigned by the parent when it cannot count one", () => {
    const top = makeWindow();
    const child = makeWindow(top);
    Object.defineProperty(child, "frameElement", {
      get() {
        throw new Error("SecurityError");
      },
    });
    setGlobals(child);
    const framePath = new FramePath();
    framePath.handleMessage({
      data: { "@type": ASSIGNMENT, path: ["0", "s2"] },
      source: top,
    } as unknown as MessageEvent);
    assert.deepEqual(framePath.current(), ["0", "s2"]);
  });

  void test("ignores an assignment that does not come from the parent", () => {
    const top = makeWindow();
    const child = addChild(top);
    setGlobals(child);
    const framePath = new FramePath();
    framePath.handleMessage({
      data: { "@type": ASSIGNMENT, path: ["5"] },
      source: makeWindow(),
    } as unknown as MessageEvent);
    assert.deepEqual(framePath.current(), ["0"]);
  });
});

void describe("FramePath.handleMessage", () => {
  beforeEach(() => {
    sentToRuntime.length = 0;
  });

  function setupAssignedChild() {
    const top = makeWindow();
    const frame = makeWindow(top);
    Object.defineProperty(frame, "frameElement", {
      get() {
        throw new Error("SecurityError");
      },
    });
    const grandchild = addChild(frame);
    setGlobals(frame, {
      querySelectorAll: () => [],
      getElementsByTagName: () => [
        { contentWindow: grandchild, contentDocument: null },
      ],
    });
    const assign = (framePath: InstanceType<typeof FramePath>) =>
      framePath.handleMessage({
        data: { "@type": ASSIGNMENT, path: ["s0"] },
        source: top,
      } as unknown as MessageEvent);
    return { grandchild, assign };
  }

  void test("reports the assigned path while hinting, even if unchanged", async () => {
    const { assign } = setupAssignedChild();
    const framePath = new FramePath();
    assign(framePath);
    assert.equal(sentToRuntime.length, 0);
    framePath.handleHintingState({
      active: true,
      sessionId: 1,
      hintLetters: null,
    });
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.equal(sentToRuntime.length, 1);
    assign(framePath);
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.deepEqual(
      sentToRuntime.map((m) => (m.payload as { path: string[] }).path),
      [["s0"], ["s0"]],
    );
  });

  void test("passes the assignment on to the children even if unchanged", () => {
    const { assign, grandchild } = setupAssignedChild();
    const framePath = new FramePath();
    assign(framePath);
    assign(framePath);
    assert.equal(grandchild.posted.length, 2);
  });

  void test("posts the assignment to a grandchild once when the assignment arrives before hinting starts", async () => {
    const { assign, grandchild } = setupAssignedChild();
    const framePath = new FramePath();
    assign(framePath);
    framePath.handleHintingState({
      active: true,
      sessionId: 1,
      hintLetters: null,
    });
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.equal(grandchild.posted.length, 1);
  });

  void test("posts the assignment to a grandchild once when hinting starts before the assignment arrives", async () => {
    const { assign, grandchild } = setupAssignedChild();
    const framePath = new FramePath();
    framePath.handleHintingState({
      active: true,
      sessionId: 1,
      hintLetters: null,
    });
    await new Promise<void>((resolve) => setImmediate(resolve));
    assign(framePath);
    assert.equal(grandchild.posted.length, 1);
  });

  void test("a frame with a computed path does not post its children again when it is assigned", async () => {
    const top = makeWindow();
    const frame = addChild(top);
    const shadowChild = makeWindow(frame);
    const iframe = {
      contentWindow: shadowChild,
      contentDocument: null,
    } as unknown as HTMLIFrameElement;
    setGlobals(frame, documentWithShadowIframes([iframe]));
    const framePath = new FramePath();
    framePath.handleHintingState({
      active: true,
      sessionId: 1,
      hintLetters: null,
    });
    await new Promise<void>((resolve) => setImmediate(resolve));
    framePath.handleMessage({
      data: { "@type": ASSIGNMENT, path: ["s0", "0"] },
      source: top,
    } as unknown as MessageEvent);
    assert.equal(shadowChild.posted.length, 1);
  });

  void test("ignores an assignment with an empty path", () => {
    const top = makeWindow();
    const frame = makeWindow(top);
    Object.defineProperty(frame, "frameElement", {
      get() {
        throw new Error("SecurityError");
      },
    });
    setGlobals(frame);
    const framePath = new FramePath();
    framePath.handleMessage({
      data: { "@type": ASSIGNMENT, path: [] },
      source: top,
    } as unknown as MessageEvent);
    assert.equal(framePath.current(), undefined);
  });
  void test("reports on a path request without starting hinting", async () => {
    const { assign } = setupAssignedChild();
    const framePath = new FramePath();
    framePath.handlePathRequest(1);
    await new Promise<void>((resolve) => setImmediate(resolve));
    sentToRuntime.length = 0;
    assign(framePath);
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.equal(sentToRuntime.length, 0);
  });

  void test("reports the assigned path when the session is heard after a path request that came before the assignment", async () => {
    const { assign } = setupAssignedChild();
    const framePath = new FramePath();
    framePath.handlePathRequest(1);
    assign(framePath);
    framePath.handleHintingState({
      active: true,
      sessionId: 1,
      hintLetters: null,
    });
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.deepEqual(
      sentToRuntime.map((m) => (m.payload as { path: string[] }).path),
      [["s0"]],
    );
  });
});

void describe("FramePath.matches", () => {
  void test("compares the whole path", () => {
    const top = makeWindow();
    addChild(top);
    const child = addChild(top);
    setGlobals(child);
    const framePath = new FramePath();
    assert.equal(framePath.matches(["1"]), true);
    assert.equal(framePath.matches(["0"]), false);
    assert.equal(framePath.matches(["1", "0"]), false);
    assert.equal(framePath.matches([]), false);
  });
});

void describe("FramePath.childPaths", () => {
  void test("indexes a light-DOM iframe by its window.frames position", () => {
    const top = makeWindow();
    addChild(top);
    const child = addChild(top);
    setGlobals(top);
    const iframe = { contentWindow: child } as unknown as HTMLIFrameElement;
    assert.deepEqual(new FramePath().childPaths([iframe])[0], ["1"]);
  });

  void test("names an iframe in a shadow root by its shadow index", () => {
    const top = makeWindow();
    const child = makeWindow(top);
    const iframe = { contentWindow: child } as unknown as HTMLIFrameElement;
    setGlobals(top, documentWithShadowIframes([{}, iframe]));
    assert.deepEqual(new FramePath().childPaths([iframe])[0], ["s1"]);
  });
});

void describe("FramePath assignments to light-DOM children", () => {
  beforeEach(() => {
    sentToRuntime.length = 0;
  });

  /** A frame in a shadow root of top, computed through `frameElement`, with one light child. */
  function setupShadowFrame(childContentDocument: unknown) {
    const top = makeWindow();
    const frame = makeWindow(top);
    const shadowIframe: { ownerDocument?: unknown } = {};
    shadowIframe.ownerDocument = documentWithShadowIframes([shadowIframe]);
    frame.frameElement = shadowIframe;
    const child = addChild(frame);
    setGlobals(frame, {
      querySelectorAll: () => [],
      getElementsByTagName: () => [
        { contentWindow: child, contentDocument: childContentDocument },
      ],
    });
    return child;
  }

  void test("posts to a cross-origin child of a frame whose path has a shadow-root hop", async () => {
    const child = setupShadowFrame(null);
    await new FramePath().announce();
    assert.deepEqual(child.posted, [
      { "@type": ASSIGNMENT, path: ["s0", "0"] },
    ]);
  });

  void test("does not post to a same-origin child", async () => {
    const child = setupShadowFrame({});
    await new FramePath().announce();
    assert.deepEqual(child.posted, []);
  });

  void test("does not post to a cross-origin child when the path has no shadow-root hop", async () => {
    const top = makeWindow();
    const frame = addChild(top);
    const child = addChild(frame);
    setGlobals(frame, {
      querySelectorAll: () => [],
      getElementsByTagName: () => [
        { contentWindow: child, contentDocument: null },
      ],
    });
    await new FramePath().announce();
    assert.deepEqual(child.posted, []);
  });
});

void describe("FramePath.findChild", () => {
  /** A top frame with one light-DOM iframe and one iframe in a shadow root. */
  function setupTop() {
    const top = makeWindow();
    const light = addChild(top);
    const shadow = makeWindow(top); // WHY: not in top.frames
    const lightIframe = {
      contentWindow: light,
    } as unknown as HTMLIFrameElement;
    const shadowIframe = {
      contentWindow: shadow,
    } as unknown as HTMLIFrameElement;
    setGlobals(top, {
      querySelectorAll: () => [
        { shadowRoot: { querySelectorAll: () => [{}, shadowIframe] } },
      ],
      getElementsByTagName: () => [lightIframe],
    });
    return { lightIframe, shadowIframe };
  }

  void test("resolves a numeric segment to a light-DOM iframe", () => {
    const { lightIframe } = setupTop();
    assert.equal(new FramePath().findChild("0"), lightIframe);
  });

  void test("resolves an s<n> segment to an iframe in a shadow root", () => {
    const { shadowIframe } = setupTop();
    assert.equal(new FramePath().findChild("s1"), shadowIframe);
  });

  void test("resolves the segments that childPaths produced", () => {
    const { lightIframe, shadowIframe } = setupTop();
    const framePath = new FramePath();
    for (const iframe of [lightIframe, shadowIframe]) {
      const [path] = framePath.childPaths([iframe]);
      assert.equal(framePath.findChild(path!.at(-1)!), iframe);
    }
  });

  void test("numbers an open-root iframe the same in the child and the parent when a closed-root iframe comes first", () => {
    const top = makeWindow();
    const closedChild = makeWindow(top);
    const openChild = makeWindow(top);
    const closedIframe = {
      contentWindow: closedChild,
    } as unknown as HTMLIFrameElement;
    const openFake: { contentWindow: FakeWindow; ownerDocument?: unknown } = {
      contentWindow: openChild,
    };
    const openIframe = openFake as unknown as HTMLIFrameElement;
    const topDocument = documentWithClosedAndOpenShadowIframes(
      [closedIframe],
      [openIframe],
    );
    openFake.ownerDocument = topDocument;
    openChild.frameElement = openIframe;

    setGlobals(openChild);
    const computedByChild = new FramePath().current();

    setGlobals(top, topDocument);
    const framePath = new FramePath();
    const [openPath, closedPath] = framePath.childPaths([
      openIframe,
      closedIframe,
    ]);
    assert.deepEqual(computedByChild, ["s0"]);
    assert.deepEqual(openPath, ["s0"]);
    assert.deepEqual(closedPath, ["s1"]);
    assert.equal(framePath.findChild("s0"), openIframe);
    assert.equal(framePath.findChild("s1"), closedIframe);
  });

  void test("resolves nothing for an unknown or malformed segment", () => {
    setupTop();
    const framePath = new FramePath();
    for (const segment of ["5", "s2", "s", "", "x", "-1", "1.5"]) {
      assert.equal(framePath.findChild(segment), undefined, segment);
    }
  });
});

void describe("FramePath.handleHintingState", () => {
  beforeEach(() => {
    sentToRuntime.length = 0;
  });

  const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

  void test("reports nothing until a session is heard", async () => {
    const top = makeWindow();
    setGlobals(addChild(top));
    new FramePath();
    await settle();
    assert.equal(sentToRuntime.length, 0);
  });

  void test("reports once per session when the session is heard again or the path is asked for", async () => {
    const top = makeWindow();
    setGlobals(addChild(top));
    const framePath = new FramePath();
    framePath.handleHintingState({
      active: true,
      sessionId: 1,
      hintLetters: null,
    });
    framePath.handlePathRequest(1);
    await settle();
    assert.equal(sentToRuntime.length, 1);
    framePath.handleHintingState({ active: false, sessionId: 1 });
    framePath.handleHintingState({
      active: true,
      sessionId: 2,
      hintLetters: null,
    });
    await settle();
    assert.deepEqual(
      sentToRuntime.map((m) => (m.payload as { path: string[] }).path),
      [["0"], ["0"]],
    );
  });
});

void describe("FramePath.announce", () => {
  beforeEach(() => {
    sentToRuntime.length = 0;
  });

  void test("reports the path to the background", async () => {
    const top = makeWindow();
    const child = addChild(top);
    setGlobals(child);
    await new FramePath().announce();
    assert.equal(sentToRuntime.length, 1);
    assert.equal(sentToRuntime[0].type, "ReportFramePath");
    assert.deepEqual((sentToRuntime[0].payload as { path: string[] }).path, [
      "0",
    ]);
  });

  void test("posts to a cross-origin shadow iframe but not to light-DOM children", async () => {
    const top = makeWindow();
    const lightChild = addChild(top);
    const shadowChild = makeWindow(top);
    const iframe = {
      contentWindow: shadowChild,
      contentDocument: null,
    } as unknown as HTMLIFrameElement;
    setGlobals(top, documentWithShadowIframes([iframe]));
    await new FramePath().announce();
    assert.deepEqual(shadowChild.posted, [
      { "@type": ASSIGNMENT, path: ["s0"] },
    ]);
    assert.deepEqual(lightChild.posted, []);
  });

  void test("does not post to a same-origin shadow iframe", async () => {
    const top = makeWindow();
    const shadowChild = makeWindow(top);
    const iframe = {
      contentWindow: shadowChild,
      contentDocument: {},
    } as unknown as HTMLIFrameElement;
    setGlobals(top, documentWithShadowIframes([iframe]));
    await new FramePath().announce();
    assert.deepEqual(shadowChild.posted, []);
  });

  void test("posts to a same-origin iframe in a closed shadow root, numbered after the open ones", async () => {
    const top = makeWindow();
    const closedChild = makeWindow(top);
    const openChild = makeWindow(top);
    const iframe = (w: FakeWindow) =>
      ({
        contentWindow: w,
        contentDocument: {},
      }) as unknown as HTMLIFrameElement;
    setGlobals(
      top,
      documentWithClosedAndOpenShadowIframes(
        [iframe(closedChild)],
        [iframe(openChild)],
      ),
    );
    await new FramePath().announce();
    assert.deepEqual(closedChild.posted, [
      { "@type": ASSIGNMENT, path: ["s1"] },
    ]);
    assert.deepEqual(openChild.posted, []);
  });

  void test("reports a path assigned before hinting started, when hinting starts", async () => {
    const top = makeWindow();
    const frame = makeWindow(top);
    Object.defineProperty(frame, "frameElement", {
      get() {
        throw new Error("SecurityError");
      },
    });
    setGlobals(frame);
    const framePath = new FramePath();
    framePath.handleHintingState({ active: false, sessionId: 1 });
    framePath.handleMessage({
      data: { "@type": ASSIGNMENT, path: ["s0"] },
      source: top,
    } as unknown as MessageEvent);
    await framePath.announce();
    assert.deepEqual(
      sentToRuntime.map((m) => (m.payload as { path: string[] }).path),
      [["s0"]],
    );
  });
});
