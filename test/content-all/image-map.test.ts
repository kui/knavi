import { describe, test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { getAreaRects } from "../../src/content-all/image-map.js";

// WHY: Node has no DOMRectReadOnly; intersection() only uses fromRect and its edges.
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

const image = box(100, 200, 300, 150);

/** The rects of an area on `image`, and the arguments of each warning. */
function rectsOf(t: TestContext, shape: string, coords: string) {
  const warn = t.mock.method(console, "warn", () => {});
  const area = { shape, coords };
  const rects = getAreaRects(area, image);
  const warnings = warn.mock.calls.map((c): unknown[] => c.arguments);
  return { area, rects, warnings };
}

/** Rounded, because the sides of a circle's square are irrational. */
function rounded(rects: RectJSON<"element-border", "layout-viewport">[]) {
  const round = (n: number) => Math.round(n * 1e6) / 1e6;
  return rects.map((r) =>
    box(round(r.x), round(r.y), round(r.width), round(r.height)),
  );
}

void describe("getAreaRects", () => {
  for (const coords of ["", "-1,x"]) {
    void test(`a default area is the whole image, whatever its coords are ("${coords}")`, (t) => {
      const { rects, warnings } = rectsOf(t, "default", coords);
      assert.deepEqual(rects, [image]);
      assert.deepEqual(warnings, []);
    });
  }

  void test("a rect area is placed from the corner of the image", (t) => {
    const { rects, warnings } = rectsOf(t, "rect", "10,20,50,80");
    assert.deepEqual(rects, [box(110, 220, 40, 60)]);
    assert.deepEqual(warnings, []);
  });

  void test("0 is a valid coordinate", (t) => {
    const { rects, warnings } = rectsOf(t, "rect", "0,0,30,40");
    assert.deepEqual(rects, [box(100, 200, 30, 40)]);
    assert.deepEqual(warnings, []);
  });

  void test("a circle area is the square inscribed in the circle", (t) => {
    const { rects, warnings } = rectsOf(t, "circle", "60,70,20");
    const half = 20 * Math.SQRT1_2;
    assert.deepEqual(
      rounded(rects),
      rounded([box(160 - half, 270 - half, 2 * half, 2 * half)]),
    );
    assert.deepEqual(warnings, []);
  });

  // WHY: each axis needs a case where the other's values reach beyond it, or mixing the two passes.
  for (const { spread, coords, expected } of [
    {
      spread: "taller than wide",
      coords: "40,30,90,10,70,100,20,60",
      expected: box(120, 210, 70, 90),
    },
    {
      spread: "wider than tall",
      coords: "10,50,200,70,90,90",
      expected: box(110, 250, 190, 40),
    },
  ]) {
    void test(`a poly area ${spread} is the bounding box of its points`, (t) => {
      const { rects, warnings } = rectsOf(t, "poly", coords);
      assert.deepEqual(rects, [expected]);
      assert.deepEqual(warnings, []);
    });
  }

  for (const { title, coords } of [
    { title: "a number", coords: "20,20,60,20,20,60,190" },
    { title: "0", coords: "20,20,60,20,20,60,0" },
    { title: "a unit on its own", coords: "20,20,60,20,20,60 px" },
  ]) {
    void test(`a poly area ignores an unpaired last item that is ${title}`, (t) => {
      const { rects, warnings } = rectsOf(t, "poly", coords);
      assert.deepEqual(rects, [box(120, 220, 40, 40)]);
      assert.deepEqual(warnings, []);
    });
  }

  for (const [title, coords] of [
    ["spaces", "10 20 50 80"],
    ["semicolons", "10;20;50;80"],
    ["a mix of separators", " 10\t20\n,;50\f\r80 "],
    ["separators at both ends", ",10,20,50,80;"],
  ] as const) {
    void test(`coords can be separated by ${title}`, (t) => {
      const { rects, warnings } = rectsOf(t, "rect", coords);
      assert.deepEqual(rects, [box(110, 220, 40, 60)]);
      assert.deepEqual(warnings, []);
    });
  }

  void test("coords can have a fraction", (t) => {
    const { rects, warnings } = rectsOf(t, "rect", ".5,1.5,50.5,80.5");
    assert.deepEqual(rects, [box(100.5, 201.5, 50, 79)]);
    assert.deepEqual(warnings, []);
  });

  for (const { title, item, read } of [
    { title: "not a number", item: "x", read: 0 },
    { title: "a unit on its own", item: "px", read: 0 },
    { title: "too large for a number", item: "1e400", read: 0 },
    { title: "minus infinity", item: "-Infinity", read: 0 },
    { title: "a number with a unit", item: "30px", read: 30 },
    { title: "a number after other characters", item: "x=30", read: 30 },
    { title: "a number with a plus sign", item: "+30", read: 30 },
    {
      title: "a negative number after other characters",
      item: "x-30",
      read: -30,
    },
    { title: "a fraction after other characters", item: "x.5", read: 0.5 },
  ]) {
    void test(`a coords item that is ${title} ("${item}") is read as ${read}`, (t) => {
      // WHY: a polygon shows every item in its box, including 0 and negative ones.
      const { rects, warnings } = rectsOf(t, "poly", `${item},90,60,10,60,90`);
      const same = rectsOf(t, "poly", `${read},90,60,10,60,90`).rects;
      assert.deepEqual(rects, same);
      assert.deepEqual(warnings, []);
    });
  }

  void test("an extra item that is not a number does not reject the area", (t) => {
    const { rects, warnings } = rectsOf(t, "rect", "10,20,50,80 px");
    assert.deepEqual(rects, [box(110, 220, 40, 60)]);
    assert.deepEqual(warnings, []);
  });

  void test("an area can start outside the image", (t) => {
    const { rects, warnings } = rectsOf(t, "rect", "-10,-20,50,80");
    assert.deepEqual(rects, [box(100, 200, 50, 80)]);
    assert.deepEqual(warnings, []);
  });

  void test("the center of a circle can be outside the image", (t) => {
    const { rects, warnings } = rectsOf(t, "circle", "-10,-10,60");
    const edge = -10 + 60 * Math.SQRT1_2;
    assert.deepEqual(rounded(rects), rounded([box(100, 200, edge, edge)]));
    assert.deepEqual(warnings, []);
  });

  void test("a circle with radius 0 has no rect", (t) => {
    const { rects, warnings } = rectsOf(t, "circle", "60,70,0");
    assert.deepEqual(rects, []);
    assert.deepEqual(warnings, []);
  });

  for (const [shape, coords] of [
    ["rect", "10,20,50"],
    ["rect", ""],
    ["circle", "60,70"],
    ["circle", "60,70,-20"],
    ["circle", "60,,20"],
    ["poly", ""],
    ["poly", "10,20,50,60"],
    ["poly", "10,20,50,60,70"],
  ] as const) {
    void test(`a ${shape} area with coords "${coords}" has no rect`, (t) => {
      const { area, rects, warnings } = rectsOf(t, shape, coords);
      assert.deepEqual(rects, []);
      assert.deepEqual(warnings, [["Invalid coords", area]]);
    });
  }

  for (const shape of ["", "star", "RECT", "rectangle"]) {
    void test(`a "${shape}" area is a rect`, (t) => {
      const { rects, warnings } = rectsOf(t, shape, "10,20,50,80");
      assert.deepEqual(rects, [box(110, 220, 40, 60)]);
      assert.deepEqual(warnings, []);
    });
  }

  for (const [shape, same, coords] of [
    ["DEFAULT", "default", ""],
    ["circ", "circle", "60,70,20"],
    ["CIRCLE", "circle", "60,70,20"],
    ["polygon", "poly", "10,50,200,70,90,90"],
    ["Poly", "poly", "10,50,200,70,90,90"],
  ] as const) {
    void test(`a "${shape}" area is a ${same} area`, (t) => {
      const { rects, warnings } = rectsOf(t, shape, coords);
      assert.deepEqual(rects, rectsOf(t, same, coords).rects);
      assert.deepEqual(warnings, []);
    });
  }

  for (const { shape, coords, expected } of [
    {
      shape: "rect",
      coords: "250,100,400,400",
      expected: box(350, 300, 50, 50),
    },
    {
      shape: "circle",
      coords: "0,0,100",
      expected: box(100, 200, 100 * Math.SQRT1_2, 100 * Math.SQRT1_2),
    },
    {
      shape: "poly",
      coords: "200,50,500,50,500,500",
      expected: box(300, 250, 100, 100),
    },
  ]) {
    void test(`a ${shape} area reaching beyond the image is cropped to it`, (t) => {
      const { rects } = rectsOf(t, shape, coords);
      assert.deepEqual(rounded(rects), rounded([expected]));
    });
  }

  void test("an area entirely outside the image has no rect", (t) => {
    const { rects, warnings } = rectsOf(t, "rect", "400,10,500,50");
    assert.deepEqual(rects, []);
    assert.deepEqual(warnings, []);
  });
});
