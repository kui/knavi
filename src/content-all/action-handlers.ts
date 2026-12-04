import { nextAnimationFrame } from "../dom/animations";
import {
  isEditable,
  isScrollable,
  traverseComposedParent,
  traverseParent,
} from "../dom/elements";
import { deepActiveElement } from "../dom/shadow-roots";
import { first, flatMap, last, takeWhile } from "../lib/iters";

/** Type guard that narrows `o` to having a callable method `name`. */
function hasMethod<K extends string>(
  o: object,
  name: K,
): o is Record<K, (...args: never[]) => unknown> {
  return name in o && typeof (o as Record<K, unknown>)[name] === "function";
}

export interface ActionProfile {
  actualTarget: HTMLElement | SVGElement;
}

interface ActionHandler {
  /** True when the handler guesses clickability from styling alone. */
  heuristic?: boolean;
  getDescriptions(): ActionDescriptions;
  isSupported(target: Element): boolean | ActionProfile;
  handle(target: Element, options: MouseEventInit): Promise<void> | void;
}

interface Action {
  descriptions: ActionDescriptions;
  heuristic: boolean;
  handle(options: MouseEventInit): Promise<void> | void;
  actualTarget?: HTMLElement | SVGElement;
}

export class ActionFinder {
  private readonly handlers: ActionHandler[];

  constructor(additionalSelectors: string[]) {
    this.handlers = [...HANDLERS];
    if (additionalSelectors.length > 0) {
      this.handlers.unshift({
        getDescriptions() {
          return { short: "Click" };
        },
        isSupported(target: Element) {
          return target.matches(additionalSelectors.join(","));
        },
        async handle(target: Element, options: MouseEventInit) {
          await simulateClick(target, options);
        },
      });
    }
  }

  find(target: Element): Action | undefined {
    const profiles = first(
      flatMap(this.handlers, (handler) => {
        const profile = handler.isSupported(target);
        if (profile) return [{ profile, handler }];
        return [];
      }),
    );
    if (!profiles) return undefined;

    const { profile, handler } = profiles;
    const heuristic = handler.heuristic ?? false;
    if (profile === true) {
      return {
        descriptions: handler.getDescriptions(),
        heuristic,
        handle: (options) => handler.handle(target, options),
      };
    }

    const { actualTarget } = profile;
    return {
      descriptions: handler.getDescriptions(),
      heuristic,
      handle: (options) => handler.handle(actualTarget, options),
      actualTarget,
    };
  }
}

const HANDLERS: ActionHandler[] = [];

HANDLERS.push({
  getDescriptions() {
    return {
      short: "Blur",
      long: "Blur the active element",
    };
  },
  isSupported(target) {
    if (target === document.body) return false;
    const root = target.getRootNode() as Partial<DocumentOrShadowRoot>;
    // WHY: this runs for every hint target, and deepActiveElement() may open closed shadow roots, which is slow; the root's own activeElement rules out all but the elements on the focus path.
    if (root.activeElement !== target) return false;
    return target === deepActiveElement();
  },
  handle(target) {
    if (hasMethod(target, "blur")) {
      target.blur();
    } else {
      console.warn("Cannot blur", target);
    }
  },
});

HANDLERS.push({
  getDescriptions() {
    return {
      short: "Focus iframe",
    };
  },
  isSupported(target) {
    return target instanceof HTMLIFrameElement;
  },
  handle(target: HTMLIFrameElement) {
    target.focus();
  },
});

const CLICKABLE_INPUT_TYPES = new Set([
  "checkbox",
  "radio",
  "button",
  "image",
  "submit",
  "reset",
]);

HANDLERS.push({
  getDescriptions() {
    return {
      short: "Click",
      long: "Click the <input> element",
    };
  },
  isSupported(target) {
    return (
      target instanceof HTMLInputElement &&
      !target.disabled &&
      CLICKABLE_INPUT_TYPES.has(target.type)
    );
  },
  async handle(target: HTMLInputElement, options) {
    await simulateClick(target, options);
  },
});

HANDLERS.push({
  getDescriptions() {
    return {
      short: "Focus",
      long: "Focus the <input> element with picker",
    };
  },
  isSupported(target) {
    return (
      target instanceof HTMLInputElement && !target.readOnly && !target.disabled
    );
  },
  async handle(target: HTMLInputElement) {
    target.focus();
    await nextAnimationFrame();
    try {
      target.showPicker();
    } catch {
      // WHY: NotAllowedError when the frame lacks user activation; focus is enough.
    }
  },
});

HANDLERS.push({
  getDescriptions() {
    return {
      short: "Open",
      long: "Open the <details> element",
    };
  },
  isSupported(target) {
    return target instanceof HTMLDetailsElement && !target.open;
  },
  handle(target: HTMLDetailsElement) {
    target.open = true;
  },
});

HANDLERS.push({
  getDescriptions() {
    return {
      short: "Close",
      long: "Close the <details> element",
    };
  },
  isSupported(target) {
    return target instanceof HTMLDetailsElement && target.open;
  },
  handle(target: HTMLDetailsElement) {
    target.open = false;
  },
});

HANDLERS.push({
  getDescriptions() {
    return {
      short: "Focus",
      long: "Focus the <select> element",
    };
  },
  isSupported(target) {
    return target instanceof HTMLSelectElement && !target.disabled;
  },
  async handle(target: HTMLSelectElement) {
    target.focus();
    await nextAnimationFrame();
    if ("showPicker" in target && typeof target.showPicker === "function") {
      try {
        target.showPicker();
      } catch {
        // WHY: NotAllowedError when the frame lacks user activation; focus is enough.
      }
    }
  },
});

const CLICKABLE_SELECTORS = [
  "a[*|href]",
  "area[href]",
  "button:not([disabled])",
  "[onclick]",
  "[onmousedown]",
  "[onmouseup]",

  // WHY: see https://developer.mozilla.org/ja/docs/Web/Accessibility/ARIA/Roles
  "[role=link]",
  "[role=button]",
  "[role=checkbox]",
  "[role=menuitem]",
  "[role=menuitemcheckbox]",
  "[role=menuitemradio]",
  "[role=option]",
  "[role=radio]",
  "[role=switch]",
  "[role=tab]",
].join(",");

HANDLERS.push({
  getDescriptions() {
    return {
      short: "Click",
      long: "Click anchor, button or other clickable elements",
    };
  },
  isSupported(target) {
    // WHY: a real click on an editable element starts editing it instead of activating a clickable ancestor.
    // WHY: an element inside a shadow tree hosted within a link targets the link, as it would in light DOM (#129).
    const candidates = startsEditing(target)
      ? [target]
      : traverseComposedParent(target, true);
    for (const element of candidates)
      if (
        (element instanceof HTMLElement || element instanceof SVGElement) &&
        element.matches(CLICKABLE_SELECTORS)
      )
        return { actualTarget: element };
    return false;
  },
  async handle(target, options) {
    await simulateClick(target, options);
  },
});

/**
 * True for an editable element other than content that only inherits
 * editability from an enclosing editing host, so that a link inside a rich
 * text editor still gathers its descendants.
 */
function startsEditing(target: Element): boolean {
  if (!isEditable(target)) return false;
  if (!(target instanceof HTMLElement) || !target.isContentEditable)
    return true;
  return !(
    target.parentElement instanceof HTMLElement &&
    target.parentElement.isContentEditable
  );
}

const CLICKABLE_CURSOR_TYPES = new Set([
  "pointer",
  "cell",
  "zoom-in",
  "zoom-out",
]);
HANDLERS.push({
  heuristic: true,
  getDescriptions() {
    return {
      short: "Click?",
      long: "Click some elements which are not clickable but looks clickable (e.g. it is styled with 'cursor: pointer')",
    };
  },
  isSupported(target) {
    // WHY: an editable element inherits `cursor: pointer` from a link around it, which says nothing about clicking it.
    if (startsEditing(target)) return false;
    const parents = takeWhile(traverseParent(target, true), (element) => {
      if (!(element instanceof HTMLElement || element instanceof SVGElement))
        return false;
      const cursorStyle = element.computedStyleMap().get("cursor")?.toString();
      if (!cursorStyle) return false;
      return CLICKABLE_CURSOR_TYPES.has(cursorStyle);
    });
    const actualTarget = last(parents);
    if (
      actualTarget instanceof HTMLElement ||
      actualTarget instanceof SVGElement
    )
      return { actualTarget };
    return false;
  },
  async handle(target, options) {
    await simulateClick(target, options);
  },
});

HANDLERS.push({
  getDescriptions() {
    return {
      short: "Edit",
      long: "Focus the editable element",
    };
  },
  isSupported(target) {
    return isEditable(target);
  },
  handle(target) {
    if (hasMethod(target, "focus")) {
      target.focus();
    } else {
      console.warn("Cannot focus", target);
    }
  },
});

HANDLERS.push({
  getDescriptions() {
    return {
      short: "Focus",
      long: "Focus the 'tabindex'-ed element",
    };
  },
  isSupported(target) {
    return target.hasAttribute("tabindex");
  },
  handle(target) {
    if (hasMethod(target, "focus")) {
      target.focus();
    } else {
      console.warn("Cannot focus", target);
    }
  },
});

HANDLERS.push({
  getDescriptions() {
    return {
      short: "Scroll",
      long: "Focus the scrollable element",
    };
  },
  isSupported(target) {
    return isScrollable(target, target.computedStyleMap());
  },
  handle(element) {
    if (!hasMethod(element, "focus")) {
      console.warn("Cannot focus", element);
      return;
    }

    // WHY: make scrollable it with your keyboard.
    if (!element.hasAttribute("tabindex")) {
      element.setAttribute("tabindex", "-1");
      element.addEventListener(
        "blur",
        () => element.removeAttribute("tabindex"),
        { once: true },
      );
    }
    element.focus();
  },
});

async function simulateClick(element: Element, options: MouseEventInit) {
  const sequence = [
    () => dispatchMouseEvent("mouseover", element, options),
    () => dispatchMouseEvent("mousedown", element, options),
    () => {
      if (hasMethod(element, "focus")) element.focus();
    },
    () => dispatchMouseEvent("mouseup", element, options),
    () => dispatchMouseEvent("click", element, options),
  ];

  for (const task of sequence) {
    task();
    await nextAnimationFrame();
  }
}

function dispatchMouseEvent(
  type: string,
  element: Element,
  options: MouseEventInit,
) {
  const event = new MouseEvent(type, {
    button: 0,
    bubbles: true,
    cancelable: true,
    // WHY: real mouse events cross shadow boundaries; without this a click on shadow content never reaches the host's listeners.
    composed: true,
    ctrlKey: options.ctrlKey,
    shiftKey: options.shiftKey,
    altKey: options.altKey,
    // eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing
    metaKey: options.metaKey || options.ctrlKey,
  });
  if (!element.dispatchEvent(event)) console.debug("canceled", type);
}
