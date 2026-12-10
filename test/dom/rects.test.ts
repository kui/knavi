import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { Coordinates, Rect } from "../../src/dom/rects.js";

const rect = new Rect({
  type: "element-border",
  origin: "layout-viewport",
  x: 1,
  y: 2,
  width: 3,
  height: 4,
});
const coordinates = new Coordinates({
  type: "element-padding",
  origin: "root-viewport",
  x: 5,
  y: 6,
});

void describe("Rect", () => {
  void test("withType keeps the origin, position and size", () => {
    assert.deepEqual(
      rect.withType("element-padding"),
      new Rect({
        type: "element-padding",
        origin: "layout-viewport",
        x: 1,
        y: 2,
        width: 3,
        height: 4,
      }),
    );
  });

  void test("withOrigin keeps the type, position and size", () => {
    assert.deepEqual(
      rect.withOrigin("root-viewport"),
      new Rect({
        type: "element-border",
        origin: "root-viewport",
        x: 1,
        y: 2,
        width: 3,
        height: 4,
      }),
    );
  });
});

void describe("Coordinates", () => {
  void test("withType keeps the origin and position", () => {
    assert.deepEqual(
      coordinates.withType("element-border"),
      new Coordinates({
        type: "element-border",
        origin: "root-viewport",
        x: 5,
        y: 6,
      }),
    );
  });

  void test("withOrigin keeps the type and position", () => {
    assert.deepEqual(
      coordinates.withOrigin("layout-viewport"),
      new Coordinates({
        type: "element-padding",
        origin: "layout-viewport",
        x: 5,
        y: 6,
      }),
    );
  });
});
