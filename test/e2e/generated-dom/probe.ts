import type { HintedElement } from "./recorder";

export interface Violation {
  invariant: string;
  part: string;
  detail: string;
}

export interface Report {
  violations: Violation[];
  /** Where the hint of each part is. */
  hinted: Record<string, { x: number; y: number }>;
  /** How many links and buttons had to have a hint. */
  required: number;
}

/* WHY: page.evaluate() runs this in the page, so it can use nothing outside
   itself. Do not use code of `src/` in it: it has to judge independently. */
export function judge(hintedElements: HintedElement[]): Report {
  /** The grid step for deciding what a person can see of a target. */
  const STEP = 2;
  /** A target visible in a smaller area than this may go without a hint. */
  const MIN_SIZE = 8;
  /** From this size on, knavi samples the edges and two points between them. */
  const SPARSE_SIZE = 16;

  interface Rect {
    x: number;
    y: number;
    width: number;
    height: number;
  }

  const violations: Violation[] = [];
  const partOf = (e: Element) => e.getAttribute("data-part") ?? e.outerHTML;
  const isFrame = (e: Element): e is HTMLIFrameElement =>
    e.localName === "iframe";
  const isShadowRoot = (n: Node): n is ShadowRoot => "host" in n;
  const isStyled = (e: Element): e is HTMLElement => "style" in e;

  function flatParent(e: Element): Element | null {
    if (e.assignedSlot) return e.assignedSlot;
    if (e.parentElement) return e.parentElement;
    const root = e.getRootNode();
    if (isShadowRoot(root)) return root.host;
    return e.ownerDocument.defaultView?.frameElement ?? null;
  }

  function contains(ancestor: Element, e: Element | null): boolean {
    for (let p = e; p; p = flatParent(p)) if (p === ancestor) return true;
    return false;
  }

  function elementsIn(root: ParentNode): Element[] {
    return [...root.querySelectorAll("*")].flatMap((e) => [
      e,
      ...(e.shadowRoot ? elementsIn(e.shadowRoot) : []),
    ]);
  }

  const bodyOf = (frame: HTMLIFrameElement) => {
    const body = frame.contentDocument?.body;
    if (!body) throw new Error("An iframe has no body");
    return body;
  };

  function elementsInFrames(body: Element): Element[] {
    return elementsIn(body).flatMap((e) =>
      isFrame(e) ? [e, ...elementsInFrames(bodyOf(e))] : [e],
    );
  }

  /** Maps between an iframe's viewport and its parent's. It has no border. */
  function frameGeometry(frame: HTMLIFrameElement) {
    const { x, y, width } = frame.getBoundingClientRect();
    return { x, y, scale: width / frame.offsetWidth };
  }

  /** Converts a point in the viewport around `frame` to one in its own. */
  function toFrame(frame: HTMLIFrameElement, x: number, y: number) {
    const g = frameGeometry(frame);
    /* WHY: Chromium rounds the point it hit-tests, so it finds nothing in the
       last half pixel of a viewport, which a scaled iframe shows larger. */
    const inset = (p: number, size: number) =>
      p >= size - 0.5 && p < size ? size - 0.51 : p;
    return [
      inset((x - g.x) / g.scale, frame.offsetWidth),
      inset((y - g.y) / g.scale, frame.offsetHeight),
    ] as const;
  }

  function hit(x: number, y: number, doc: Document = document): Element | null {
    let e = doc.elementFromPoint(x, y);
    while (e?.shadowRoot) {
      const inner = e.shadowRoot.elementFromPoint(x, y);
      if (!inner || inner === e || inner.getRootNode() !== e.shadowRoot) break;
      e = inner;
    }
    if (!e || !isFrame(e) || !e.contentDocument) return e;
    return hit(...toFrame(e, x, y), e.contentDocument) ?? e;
  }

  /** The bounding box of `target` and its content in the top viewport. */
  function boxInTopViewport(target: Element): Rect {
    const rects = [target, ...target.querySelectorAll("*")].map((e) =>
      e.getBoundingClientRect(),
    );
    let left = Math.min(...rects.map((r) => r.left));
    let top = Math.min(...rects.map((r) => r.top));
    let right = Math.max(...rects.map((r) => r.right));
    let bottom = Math.max(...rects.map((r) => r.bottom));
    let frame = target.ownerDocument.defaultView?.frameElement;
    while (frame && isFrame(frame)) {
      const { x, y, scale } = frameGeometry(frame);
      left = x + left * scale;
      right = x + right * scale;
      top = y + top * scale;
      bottom = y + bottom * scale;
      frame = frame.ownerDocument.defaultView?.frameElement;
    }
    left = Math.max(left, 0);
    top = Math.max(top, 0);
    right = Math.min(right, innerWidth);
    bottom = Math.min(bottom, innerHeight);
    return { x: left, y: top, width: right - left, height: bottom - top };
  }

  /** How large one pixel of the document of `target` is drawn. */
  function scaleOfFrame(target: Element): number {
    const frame = target.ownerDocument.defaultView?.frameElement;
    if (!frame || !isFrame(frame)) return 1;
    return frameGeometry(frame).scale * scaleOfFrame(frame);
  }

  /** Whether each point of a grid over `rect` reaches `target`, by rows. */
  function reachGrid(target: Element, rect: Rect): boolean[][] {
    const axis = (length: number) =>
      Array.from(
        { length: Math.max(0, Math.floor(length / STEP)) },
        (_, i) => (i + 0.5) * STEP,
      );
    return axis(rect.height).map((dy) =>
      axis(rect.width).map((dx) =>
        contains(target, hit(rect.x + dx, rect.y + dy)),
      ),
    );
  }

  /** Like `hit()`, but sees only the document of `target` and its iframes. */
  function hitInFrameOf(target: Element, x: number, y: number) {
    const frames: HTMLIFrameElement[] = [];
    let frame = target.ownerDocument.defaultView?.frameElement;
    while (frame && isFrame(frame)) {
      frames.unshift(frame);
      frame = frame.ownerDocument.defaultView?.frameElement;
    }
    let point: readonly [number, number] = [x, y];
    for (const f of frames) point = toFrame(f, ...point);
    return hit(...point, target.ownerDocument);
  }

  // WHY: knavi does not see what a parent frame draws over a target (https://github.com/kui/knavi/issues/334).
  function isReachable(target: Element, rect: Rect): boolean {
    // WHY: next to a scrollbar, a visible strip can be so thin that only whole pixels reach it.
    for (let y = 0.5; y < rect.height; y += 0.5)
      for (let x = 0.5; x < rect.width; x += 0.5)
        if (contains(target, hitInFrameOf(target, rect.x + x, rect.y + y)))
          return true;
    return false;
  }

  /** Lets a point reach only `target`, wherever its ancestors do not clip it. */
  function isolate(target: Element, all: Element[]) {
    for (const e of all) {
      const kept = contains(target, e) || (isFrame(e) && contains(e, target));
      if (!isStyled(e)) throw new Error(`${e.localName} has no style`);
      e.style.setProperty(
        "pointer-events",
        kept ? "auto" : "none",
        "important",
      );
    }
  }

  function unclippedBox(grid: boolean[][]) {
    const rows = grid.flatMap((row, i) => (row.includes(true) ? [i] : []));
    const columns = grid.flatMap((row) =>
      row.flatMap((reached, i) => (reached ? [i] : [])),
    );
    return {
      top: Math.min(...rows),
      left: Math.min(...columns),
      rows: rows.length === 0 ? 0 : Math.max(...rows) - Math.min(...rows) + 1,
      columns:
        columns.length === 0
          ? 0
          : Math.max(...columns) - Math.min(...columns) + 1,
    };
  }

  function hasFilledRect(grid: boolean[][], rows: number, columns: number) {
    const runs = grid.map((row) => {
      let run = 0;
      return row.map((reached) => (run = reached ? run + 1 : 0) >= columns);
    });
    return (runs[0] ?? []).some((_, x) => {
      let run = 0;
      return runs.some((row) => (run = row[x] === true ? run + 1 : 0) >= rows);
    });
  }

  /* WHY: knavi hit-tests at most 4 x 4 points and the centre of the unclipped
     part, so it may miss a target of which only a small spot is visible. It
     measures a target in the pixels of its frame, which can be drawn larger. */
  function isDue(
    target: Element,
    visible: boolean[][],
    unclipped: boolean[][],
  ): boolean {
    const box = unclippedBox(unclipped);
    const scale = Math.max(1, scaleOfFrame(target));
    const width = (box.columns * STEP) / scale;
    const height = (box.rows * STEP) / scale;
    if (width < MIN_SIZE || height < MIN_SIZE) return false;
    if (width < SPARSE_SIZE || height < SPARSE_SIZE)
      return unclipped.every((row, y) =>
        row.every((reached, x) => !reached || visible[y]?.[x] === true),
      );
    return hasFilledRect(
      visible,
      Math.ceil(box.rows / 2) + 1,
      Math.ceil(box.columns / 2) + 1,
    );
  }

  /** The generated part that a hint on `e` stands for. */
  function ownerOf(e: Element): Element | null {
    for (let p: Element | null = e; p; p = flatParent(p))
      if (p.matches("a, button")) return p;
    return e.hasAttribute("data-part") ? e : null;
  }

  function resolve({ frame, index }: HintedElement): Element {
    let body = document.body;
    for (const i of frame) {
      const e = elementsIn(body)[i];
      if (!e || !isFrame(e)) throw new Error("A hinted frame is not an iframe");
      body = bodyOf(e);
    }
    const e = elementsIn(body)[index];
    if (!e) throw new Error("A hinted element is not in the document");
    return e;
  }

  const all = elementsInFrames(document.body);
  const targets = all.filter((e) => e.matches("a, button"));

  const hints = hintedElements.flatMap((h) => {
    const element = resolve(h);
    const owner = ownerOf(element);
    const [rect] = h.rects;
    if (!rect) throw new Error("A hinted element has no rect");
    if (!owner)
      violations.push({
        invariant: "only links, buttons, iframes and scrollers have hints",
        part: partOf(element),
        detail: JSON.stringify(rect),
      });
    return owner ? [{ owner, rect }] : [];
  });

  const byOwner = Map.groupBy(hints, (h) => h.owner);
  for (const [owner, own] of byOwner) {
    if (own.length > 1)
      violations.push({
        invariant: "no target has two hints",
        part: partOf(owner),
        detail: JSON.stringify(own.map((h) => h.rect)),
      });
    for (const { rect } of own) {
      if (!isReachable(owner, rect))
        violations.push({
          invariant: "a point in the hinted rect reaches the target",
          part: partOf(owner),
          detail: JSON.stringify(rect),
        });
    }
  }

  const grids = targets.map((target) => {
    const box = boxInTopViewport(target);
    return { target, box, visible: reachGrid(target, box) };
  });

  let required = 0;
  for (const { target, box, visible } of grids) {
    if (!visible.some((row) => row.includes(true))) continue;
    isolate(target, all);
    if (!isDue(target, visible, reachGrid(target, box))) continue;
    required++;
    if (!byOwner.has(target))
      violations.push({
        invariant: "a visible link or button has a hint",
        part: partOf(target),
        detail: JSON.stringify(box),
      });
  }

  for (const [owner, own] of byOwner) {
    isolate(owner, all);
    for (const { x, y, width, height } of own.map((h) => h.rect)) {
      const corners = [
        [x + 1, y + 1],
        [x + width - 1, y + 1],
        [x + 1, y + height - 1],
        [x + width - 1, y + height - 1],
      ] as const;
      if (!corners.every(([cx, cy]) => contains(owner, hit(cx, cy))))
        violations.push({
          invariant: "the hinted rect is inside the unclipped part",
          part: partOf(owner),
          detail: JSON.stringify({ x, y, width, height }),
        });
    }
  }

  return {
    violations,
    hinted: Object.fromEntries(
      [...byOwner].flatMap(([owner, [h]]) =>
        h ? [[partOf(owner), { x: h.rect.x, y: h.rect.y }]] : [],
      ),
    ),
    required,
  };
}
