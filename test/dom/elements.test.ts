import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { partial } from "../support/fakes.js";

class FakeInput implements EventTarget {
  type = "text";
  disabled = false;
  readOnly = false;
  addEventListener() {}
  dispatchEvent() {
    return true;
  }
  removeEventListener() {}
}
class FakeTextarea implements EventTarget {
  disabled = false;
  readOnly = false;
  addEventListener() {}
  dispatchEvent() {
    return true;
  }
  removeEventListener() {}
}
// WHY: patch globals before importing the module so instanceof checks work in Node.js.
(globalThis as Record<string, unknown>).HTMLInputElement = FakeInput;
(globalThis as Record<string, unknown>).HTMLTextAreaElement = FakeTextarea;

const { getBorderTransform, isEditable } =
  await import("../../src/dom/elements.js");

function input(overrides: Partial<FakeInput> = {}): EventTarget {
  return Object.assign(new FakeInput(), overrides);
}
function textarea(overrides: Partial<FakeTextarea> = {}): EventTarget {
  return Object.assign(new FakeTextarea(), overrides);
}

void describe("isEditable", () => {
  void describe("HTMLInputElement", () => {
    void test("text input is editable", () =>
      assert.equal(isEditable(input({ type: "text" })), true));

    void test("email input is editable", () =>
      assert.equal(isEditable(input({ type: "email" })), true));

    void test("number input is editable", () =>
      assert.equal(isEditable(input({ type: "number" })), true));

    void test("date input is editable", () =>
      assert.equal(isEditable(input({ type: "date" })), true));

    void test("search input is editable", () =>
      assert.equal(isEditable(input({ type: "search" })), true));

    void test("disabled input is not editable", () =>
      assert.equal(isEditable(input({ disabled: true })), false));

    void test("readonly input is not editable", () =>
      assert.equal(isEditable(input({ readOnly: true })), false));

    void test("checkbox is not editable", () =>
      assert.equal(isEditable(input({ type: "checkbox" })), false));

    void test("radio is not editable", () =>
      assert.equal(isEditable(input({ type: "radio" })), false));

    void test("hidden is not editable", () =>
      assert.equal(isEditable(input({ type: "hidden" })), false));

    void test("file is not editable", () =>
      assert.equal(isEditable(input({ type: "file" })), false));

    void test("range is not editable", () =>
      assert.equal(isEditable(input({ type: "range" })), false));

    void test("color is not editable", () =>
      assert.equal(isEditable(input({ type: "color" })), false));

    void test("button is not editable", () =>
      assert.equal(isEditable(input({ type: "button" })), false));

    void test("submit is not editable", () =>
      assert.equal(isEditable(input({ type: "submit" })), false));
  });

  void describe("HTMLTextAreaElement", () => {
    void test("textarea is editable", () =>
      assert.equal(isEditable(textarea()), true));

    void test("disabled textarea is not editable", () =>
      assert.equal(isEditable(textarea({ disabled: true })), false));

    void test("readonly textarea is not editable", () =>
      assert.equal(isEditable(textarea({ readOnly: true })), false));
  });

  void describe("custom element with selectionStart", () => {
    function customEl(
      overrides: {
        disabled?: boolean;
        readOnly?: boolean;
        "aria-disabled"?: string;
        "aria-readonly"?: string;
      } = {},
    ): EventTarget {
      const attrs = new Map<string, string>();
      if (overrides["aria-disabled"] !== undefined)
        attrs.set("aria-disabled", overrides["aria-disabled"]);
      if (overrides["aria-readonly"] !== undefined)
        attrs.set("aria-readonly", overrides["aria-readonly"]);
      return Object.assign(new EventTarget(), {
        getAttribute: (name: string) => attrs.get(name) ?? null,
        selectionStart: 0,
        disabled: overrides.disabled,
        readOnly: overrides.readOnly,
      });
    }

    void test("custom element with selectionStart is editable", () =>
      assert.equal(isEditable(customEl()), true));

    void test("custom element with disabled=true is not editable", () =>
      assert.equal(isEditable(customEl({ disabled: true })), false));

    void test("custom element with readOnly=true is not editable", () =>
      assert.equal(isEditable(customEl({ readOnly: true })), false));

    void test('custom element with aria-disabled="true" is not editable', () =>
      assert.equal(isEditable(customEl({ "aria-disabled": "true" })), false));

    void test('custom element with aria-readonly="true" is not editable', () =>
      assert.equal(isEditable(customEl({ "aria-readonly": "true" })), false));
  });

  void describe("contenteditable", () => {
    void test("contenteditable element is editable", () =>
      assert.equal(
        isEditable(
          Object.assign(new EventTarget(), { isContentEditable: true }),
        ),
        true,
      ));

    void test("non-contenteditable element is not editable", () =>
      assert.equal(
        isEditable(
          Object.assign(new EventTarget(), { isContentEditable: false }),
        ),
        false,
      ));
  });
});

void describe("getBorderTransform", () => {
  const transformOf = (drawn: Sizes, offset: Sizes) =>
    getBorderTransform(
      partial<HTMLElement>({
        offsetWidth: offset.width,
        offsetHeight: offset.height,
      }),
      {
        type: "element-border",
        origin: "layout-viewport",
        x: 5,
        y: 6,
        ...drawn,
      },
    );

  void test("scales each axis by its own ratio", () =>
    assert.deepEqual(
      transformOf({ width: 200, height: 20 }, { width: 100, height: 40 }),
      {
        type: "element-border",
        origin: "layout-viewport",
        translateX: 5,
        translateY: 6,
        scaleX: 2,
        scaleY: 0.5,
      },
    ));

  void test("does not take the rounding of an offset size for a scale", () => {
    const { scaleX, scaleY } = transformOf(
      { width: 100.4, height: 50.5 },
      { width: 100, height: 51 },
    );
    assert.deepEqual([scaleX, scaleY], [1, 1]);
  });

  void test("scales from a difference of 1px on", () => {
    const { scaleX, scaleY } = transformOf(
      { width: 101, height: 49 },
      { width: 100, height: 50 },
    );
    assert.deepEqual([scaleX, scaleY], [1.01, 0.98]);
  });

  void test("does not divide by an offset size of 0", () => {
    const { scaleX, scaleY } = transformOf(
      { width: 8, height: 8 },
      { width: 0, height: 0 },
    );
    assert.deepEqual([scaleX, scaleY], [1, 1]);
  });
});
