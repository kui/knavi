import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { offsets, resize, reverse } from "../../src/dom/rects.js";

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
