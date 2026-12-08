import { describe, test } from "node:test";
import assert from "node:assert/strict";

/* eslint-disable @typescript-eslint/no-empty-function */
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
/* eslint-enable @typescript-eslint/no-empty-function */
class FakeNode {
  readonly parent: FakeNode | null;
  declare assignedSlot?: FakeNode | null;
  constructor(parent: FakeNode | null = null) {
    this.parent = parent;
  }
  get parentNode(): FakeNode | null {
    return this.parent;
  }
  get parentElement(): FakeNode | null {
    return this.parent instanceof FakeShadowRoot ? null : this.parent;
  }
  contains(other: FakeNode | null): boolean {
    for (let n = other; n; n = n.parent) if (n === this) return true;
    return false;
  }
  getRootNode(): FakeNode {
    return this.parent ? this.parent.getRootNode() : this;
  }
}
class FakeShadowRoot extends FakeNode {
  readonly host: FakeNode;
  constructor(host: FakeNode) {
    super();
    this.host = host;
  }
}
// WHY: patch globals before importing the module so instanceof checks work in Node.js.
(globalThis as Record<string, unknown>).HTMLInputElement = FakeInput;
(globalThis as Record<string, unknown>).HTMLTextAreaElement = FakeTextarea;
(globalThis as Record<string, unknown>).ShadowRoot = FakeShadowRoot;
(globalThis as Record<string, unknown>).Element = FakeNode;
// WHY: no FakeNode belongs to this document, so shadowRootOf() never looks for a closed shadow root.
(globalThis as Record<string, unknown>).document = {};

const { containsComposed, isEditable, labelsOf, traverseComposedParent } =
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
      if (overrides["aria-disabled"])
        attrs.set("aria-disabled", overrides["aria-disabled"]);
      if (overrides["aria-readonly"])
        attrs.set("aria-readonly", overrides["aria-readonly"]);
      return {
        selectionStart: 0,
        disabled: overrides.disabled,
        readOnly: overrides.readOnly,
        getAttribute(name: string) {
          return attrs.get(name) ?? null;
        },
        /* eslint-disable @typescript-eslint/no-empty-function */
        addEventListener() {},
        dispatchEvent() {
          return true;
        },
        removeEventListener() {},
        /* eslint-enable @typescript-eslint/no-empty-function */
      } as unknown as EventTarget;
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
        isEditable({ isContentEditable: true } as unknown as EventTarget),
        true,
      ));

    void test("non-contenteditable element is not editable", () =>
      assert.equal(
        isEditable({ isContentEditable: false } as unknown as EventTarget),
        false,
      ));
  });
});

void describe("containsComposed", () => {
  const document = new FakeNode();
  const wrapper = new FakeNode(document);
  const host = new FakeNode(wrapper);
  const shadow = new FakeShadowRoot(host);
  const innerHost = new FakeNode(shadow);
  const innerShadow = new FakeShadowRoot(innerHost);
  const button = new FakeNode(innerShadow);
  const sibling = new FakeNode(document);
  const contains = (a: FakeNode, n: FakeNode | null) =>
    containsComposed(a as unknown as Node, n as unknown as Node | null);

  void test("contains a light-DOM descendant", () =>
    assert.equal(contains(wrapper, host), true));

  void test("contains itself", () => assert.equal(contains(host, host), true));

  void test("contains an element inside a descendant's shadow tree", () =>
    assert.equal(contains(wrapper, innerHost), true));

  void test("contains an element inside nested shadow trees", () =>
    assert.equal(contains(wrapper, button), true));

  void test("does not contain an unrelated element", () =>
    assert.equal(contains(sibling, button), false));

  void test("does not contain null", () =>
    assert.equal(contains(wrapper, null), false));

  void test("a shadow root contains an element in its tree", () =>
    assert.equal(contains(shadow, innerHost), true));

  void test("a shadow root contains an element in a nested shadow tree", () =>
    assert.equal(contains(shadow, button), true));

  void test("a host contains its own shadow root", () =>
    assert.equal(contains(host, shadow), true));

  void test("an element does not contain the shadow root of its sibling host", () =>
    assert.equal(contains(sibling, shadow), false));

  void test("a document contains a shadow root in its tree", () =>
    assert.equal(contains(document, shadow), true));

  void describe("slotted nodes", () => {
    // WHY: models <x-btn><span><b/></span></x-btn> whose shadow tree is <button><slot/></button>.
    const btnHost = new FakeNode(document);
    const span = new FakeNode(btnHost);
    const bold = new FakeNode(span);
    const btnShadow = new FakeShadowRoot(btnHost);
    const shadowButton = new FakeNode(btnShadow);
    const slot = new FakeNode(shadowButton);
    span.assignedSlot = slot;

    void test("shadow element contains a node slotted into it", () =>
      assert.equal(contains(shadowButton, span), true));

    void test("shadow element contains a descendant of a slotted node", () =>
      assert.equal(contains(shadowButton, bold), true));

    void test("slot contains its assigned node", () =>
      assert.equal(contains(slot, span), true));

    void test("shadow element contains a node slotted through nested slots", () => {
      // WHY: models <outer-x><span/></outer-x> whose shadow tree is <x-btn><slot/></x-btn>.
      const outerHost = new FakeNode(document);
      const nestedSpan = new FakeNode(outerHost);
      const outerShadow = new FakeShadowRoot(outerHost);
      const nestedBtnHost = new FakeNode(outerShadow);
      const outerSlot = new FakeNode(nestedBtnHost);
      const nestedBtnShadow = new FakeShadowRoot(nestedBtnHost);
      const nestedButton = new FakeNode(nestedBtnShadow);
      const nestedSlot = new FakeNode(nestedButton);
      outerSlot.assignedSlot = nestedSlot;
      nestedSpan.assignedSlot = outerSlot;
      assert.equal(contains(nestedButton, nestedSpan), true);
      assert.equal(contains(outerHost, nestedButton), true);
    });

    void test("host still contains the slotted node", () =>
      assert.equal(contains(btnHost, span), true));

    void test("unrelated shadow element does not contain a slotted node", () => {
      const otherShadow = new FakeShadowRoot(new FakeNode(document));
      assert.equal(contains(new FakeNode(otherShadow), span), false);
    });

    void test("a shadow element does not contain the light node it is not assigned", () => {
      const unassigned = new FakeNode(btnHost);
      assert.equal(contains(shadowButton, unassigned), false);
    });
  });
});

void describe("traverseComposedParent", () => {
  const wrapper = new FakeNode();
  const host = new FakeNode(wrapper);
  const shadow = new FakeShadowRoot(host);
  const innerHost = new FakeNode(shadow);
  const innerShadow = new FakeShadowRoot(innerHost);
  const button = new FakeNode(innerShadow);
  const parents = (e: FakeNode, includeSelf?: boolean) => [
    ...traverseComposedParent(e as unknown as Element, includeSelf),
  ];

  void test("steps from shadow roots to their hosts", () =>
    assert.deepEqual(parents(button), [innerHost, host, wrapper]));

  void test("includes the element itself when asked", () =>
    assert.deepEqual(parents(button, true), [
      button,
      innerHost,
      host,
      wrapper,
    ]));

  void test("yields nothing for a root element", () =>
    assert.deepEqual(parents(wrapper), []));
});

void describe("traverseComposedParent with slots", () => {
  const host = new FakeNode();
  const shadow = new FakeShadowRoot(host);
  const button = new FakeNode(shadow);
  const slot = new FakeNode(button);
  const label = new FakeNode(host);
  label.assignedSlot = slot;
  const parents = (e: FakeNode) => [
    ...traverseComposedParent(e as unknown as Element),
  ];

  void test("steps from a slotted node to its slot before its light parent", () =>
    assert.deepEqual(parents(label), [slot, button, host]));

  void test("follows a slot that is itself assigned to an outer slot", () => {
    const outerHost = new FakeNode();
    const outerShadow = new FakeShadowRoot(outerHost);
    const outerButton = new FakeNode(outerShadow);
    const outerSlot = new FakeNode(outerButton);
    const innerHost = new FakeNode(outerHost);
    const innerShadow = new FakeShadowRoot(innerHost);
    const innerSlot = new FakeNode(innerShadow);
    innerSlot.assignedSlot = outerSlot;
    assert.deepEqual(parents(innerSlot), [outerSlot, outerButton, outerHost]);
  });

  void test("falls back to the light parent when assignedSlot is null", () => {
    const closedHost = new FakeNode();
    const unassigned = new FakeNode(closedHost);
    unassigned.assignedSlot = null;
    assert.deepEqual(parents(unassigned), [closedHost]);
  });
});

void describe("labelsOf", () => {
  void test("returns no labels for an element without a labels property", () =>
    assert.deepEqual(labelsOf(new FakeNode() as unknown as Element), []));

  void test("returns no labels for a control whose labels is null", () =>
    assert.deepEqual(labelsOf({ labels: null } as unknown as Element), []));

  void test("returns the labels of a labelable control", () => {
    const label = new FakeNode();
    assert.deepEqual(labelsOf({ labels: [label] } as unknown as Element), [
      label,
    ]);
  });
});
