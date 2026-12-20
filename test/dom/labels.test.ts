import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { partial } from "../support/fakes.js";

class FakeInput {
  type = "text";
}
class FakeLabel {
  control: unknown = null;
}
// WHY: patch globals before importing the module so instanceof checks work in Node.js.
(globalThis as Record<string, unknown>).HTMLInputElement = FakeInput;
(globalThis as Record<string, unknown>).HTMLLabelElement = FakeLabel;

const { isLabelOf, labelsForHiddenControl, labelsOf } =
  await import("../../src/dom/labels.js");

function el(value: object): Element {
  return partial<Element>(value);
}

void describe("labelsOf", () => {
  void test("returns no labels for an element without a labels property", () =>
    assert.deepEqual(labelsOf(el({})), []));

  void test("returns no labels for a control whose labels is null", () =>
    assert.deepEqual(labelsOf(el({ labels: null })), []));

  void test("returns the labels of a labelable control", () => {
    const label = new FakeLabel();
    assert.deepEqual(labelsOf(el({ labels: [label] })), [label]);
  });
});

void describe("isLabelOf", () => {
  void test("is true for a label of the control", () => {
    const input = new FakeInput();
    const label = Object.assign(new FakeLabel(), { control: input });
    assert.equal(isLabelOf(el(label), el(input)), true);
  });

  void test("is false for a label of another control", () => {
    const label = Object.assign(new FakeLabel(), { control: new FakeInput() });
    assert.equal(isLabelOf(el(label), el(new FakeInput())), false);
  });

  void test("is false for a non-label with a matching control property", () => {
    const input = new FakeInput();
    assert.equal(isLabelOf(el({ control: input }), el(input)), false);
  });
});

void describe("labelsForHiddenControl", () => {
  const label = new FakeLabel();
  const control = (overrides: object) =>
    el(Object.assign(new FakeInput(), { labels: [label] }, overrides));

  for (const type of ["checkbox", "radio"])
    void test(`returns the labels of an input of type ${type}`, () =>
      assert.deepEqual(labelsForHiddenControl(control({ type })), [label]));

  void test("returns no labels for a text input", () =>
    assert.deepEqual(labelsForHiddenControl(control({})), []));

  void test("returns no labels for a non-input element", () =>
    assert.deepEqual(
      labelsForHiddenControl(el({ type: "checkbox", labels: [label] })),
      [],
    ));
});
