import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  applyTransform,
  bondIfIntersect,
  boundRects,
  composeTransforms,
  intersection,
  intersectionWithSameType,
  offsets,
  resize,
  reverse,
  unapplyTransform,
} from "../../src/dom/rects.js";

// WHY: Node has no DOMRectReadOnly; the helpers only use fromRect and its edges.
(globalThis as Record<string, unknown>).DOMRectReadOnly ??= {
  fromRect: ({ x = 0, y = 0, width = 0, height = 0 } = {}) => ({
    left: x,
    top: y,
    right: x + width,
    bottom: y + height,
  }),
};

function box(
  x: number,
  y: number,
  width: number,
  height: number,
): RectJSON<"element-border", "layout-viewport"> {
  return {
    type: "element-border",
    origin: "layout-viewport",
    x,
    y,
    width,
    height,
  };
}

const rect: RectJSON<"element-border", "layout-viewport"> = {
  type: "element-border",
  origin: "layout-viewport",
  x: 10,
  y: 20,
  width: 30,
  height: 40,
};
const viewport: CoordinatesJSON<"layout-viewport", "root-viewport"> = {
  type: "layout-viewport",
  origin: "root-viewport",
  x: 1,
  y: 2,
};

void describe("offsets", () => {
  void test("moves a rect to the origin of the given coordinates", () => {
    assert.deepEqual(offsets(rect, reverse(viewport)), {
      type: "element-border",
      origin: "root-viewport",
      x: 11,
      y: 22,
      width: 30,
      height: 40,
    });
  });

  void test("moves coordinates without adding a size", () => {
    const point: CoordinatesJSON<"point", "layout-viewport"> = {
      type: "point",
      origin: "layout-viewport",
      x: 5,
      y: 6,
    };
    assert.deepEqual(offsets(point, reverse(viewport)), {
      type: "point",
      origin: "root-viewport",
      x: 6,
      y: 8,
    });
  });
});

void describe("reverse", () => {
  void test("swaps the type and the origin and negates the position", () => {
    assert.deepEqual(reverse(rect), {
      type: "layout-viewport",
      origin: "element-border",
      x: -10,
      y: -20,
      width: 30,
      height: 40,
    });
  });
});

void describe("transforms", () => {
  const frame: TransformJSON<"layout-viewport", "root-viewport"> = {
    type: "layout-viewport",
    origin: "root-viewport",
    translateX: 100,
    translateY: 200,
    scaleX: 2,
    scaleY: 0.5,
  };
  const rectInRoot: RectJSON<"element-border", "root-viewport"> = {
    type: "element-border",
    origin: "root-viewport",
    x: 120,
    y: 210,
    width: 60,
    height: 20,
  };

  void test("applyTransform scales a rect on each axis and then moves it", () => {
    assert.deepEqual(applyTransform(rect, frame), rectInRoot);
  });

  void test("unapplyTransform is the inverse", () => {
    assert.deepEqual(unapplyTransform(rectInRoot, frame), rect);
  });

  void test("composeTransforms does the inner one first", () => {
    const content: TransformJSON<"element-content", "layout-viewport"> = {
      type: "element-content",
      origin: "layout-viewport",
      translateX: 10,
      translateY: 20,
      scaleX: 3,
      scaleY: 4,
    };
    assert.deepEqual(composeTransforms(content, frame), {
      type: "element-content",
      origin: "root-viewport",
      translateX: 120,
      translateY: 210,
      scaleX: 6,
      scaleY: 2,
    });
  });
});

void describe("resize", () => {
  void test("expands every side by a number", () => {
    assert.deepEqual(resize(rect, 2), {
      ...rect,
      x: 8,
      y: 18,
      width: 34,
      height: 44,
    });
  });

  void test("shrinks each side by its own amount", () => {
    assert.deepEqual(
      resize(rect, { top: -1, right: -2, bottom: -3, left: -4 }),
      {
        ...rect,
        x: 14,
        y: 21,
        width: 24,
        height: 36,
      },
    );
  });
});

void describe("intersection", () => {
  void test("returns the overlap with the given type", () => {
    assert.deepEqual(
      intersection("element-padding", box(0, 0, 10, 10), box(5, 6, 10, 10)),
      {
        type: "element-padding",
        origin: "layout-viewport",
        x: 5,
        y: 6,
        width: 5,
        height: 4,
      },
    );
  });

  void test("returns null for rects that only touch side by side", () => {
    assert.equal(
      intersection("element-border", box(0, 0, 10, 10), box(10, 0, 10, 10)),
      null,
    );
  });

  void test("returns null for rects that only touch top to bottom", () => {
    assert.equal(
      intersection("element-border", box(0, 0, 10, 10), box(0, 10, 10, 10)),
      null,
    );
  });

  void test("returns null for no rects", () => {
    assert.equal(intersection("element-border"), null);
  });
});

void describe("intersectionWithSameType", () => {
  void test("keeps the type of the first rect", () => {
    assert.deepEqual(
      intersectionWithSameType(box(0, 0, 10, 10), box(5, 6, 10, 10)),
      box(5, 6, 5, 4),
    );
  });

  void test("returns null for no rects", () => {
    assert.equal(intersectionWithSameType(), null);
  });
});

void describe("boundRects", () => {
  void test("returns the smallest rect containing all rects", () => {
    assert.deepEqual(
      boundRects(box(3, 4, 10, 10), box(20, 8, 10, 10)),
      box(3, 4, 27, 14),
    );
  });

  void test("throws for no rects", () => {
    assert.throws(() => boundRects(), {
      message: "rects must not be empty",
    });
  });
});

void describe("bondIfIntersect", () => {
  void test("merges into the first rect it intersects", () => {
    const rects = [box(100, 0, 10, 10), box(0, 0, 10, 10), box(5, 5, 10, 10)];
    assert.deepEqual(bondIfIntersect(box(8, 8, 4, 4), rects), [
      box(100, 0, 10, 10),
      box(0, 0, 12, 12),
      box(5, 5, 10, 10),
    ]);
  });

  void test("appends when it intersects none", () => {
    const rects = [box(0, 0, 10, 10)];
    assert.deepEqual(bondIfIntersect(box(20, 20, 5, 5), rects), [
      box(0, 0, 10, 10),
      box(20, 20, 5, 5),
    ]);
  });
});
