import { nextAnimationFrame } from "../dom/animations";
import {
  isEditable,
  isScrollable,
  traverseComposedParent,
  traverseParent,
} from "../dom/elements";
import { pristine } from "../dom/pristine";
import { isDocumentOrShadowRoot } from "../dom/shadow-roots";
import type { CachedFetcher } from "../lib/cache";
import { first, flatMap, last, takeWhile } from "../lib/iters";
import { ACTIONS, type ActionId } from "../lib/actions";
import { hasMethod } from "../lib/objects";

type StyleFetcher = CachedFetcher<Element, StylePropertyMapReadOnly>;

export interface ActionProfile {
  actualTarget: HTMLElement | SVGElement;
}

interface ActionHandler {
  /** True when the handler guesses clickability from styling alone. */
  heuristic?: boolean;
  getDescriptions(): ActionDescriptions;
  isSupported(
    target: Element,
    styleFetcher: StyleFetcher,
  ): boolean | ActionProfile;
  handle(target: Element, options: ActionOptions): Promise<void> | void;
}

interface BuiltinActionHandler extends Omit<ActionHandler, "getDescriptions"> {
  id: ActionId;
}

interface Action {
  descriptions: ActionDescriptions;
  heuristic: boolean;
  handle(options: ActionOptions): Promise<void> | void;
  /** Runs the same action on `target` in place of the element it was found for. */
  handleAt(target: Element, options: ActionOptions): Promise<void> | void;
  actualTarget?: HTMLElement | SVGElement;
}

let disabledActions: ReadonlySet<ActionId> = new Set();

/** Leaves `ids` out of the {@link ActionFinder}s created after this call. */
export function setDisabledActions(ids: ReadonlySet<ActionId>) {
  disabledActions = ids;
}

export class ActionFinder {
  private readonly handlers: ActionHandler[];

  constructor(
    additionalSelectors: string[],
    private readonly styleFetcher: StyleFetcher,
  ) {
    this.handlers = HANDLERS.filter(({ id }) => !disabledActions.has(id)).map(
      (handler) => ({
        ...handler,
        getDescriptions: () => ACTIONS[handler.id],
      }),
    );
    if (additionalSelectors.length > 0) {
      this.handlers.unshift({
        getDescriptions() {
          return { short: "Click" };
        },
        isSupported(target: Element) {
          return pristine(target).matches(additionalSelectors.join(","));
        },
        async handle(target: Element, options: ActionOptions) {
          await simulateClick(target, options);
        },
      });
    }
  }

  find(target: Element): Action | undefined {
    const profiles = first(
      flatMap(this.handlers, (handler) => {
        const profile = handler.isSupported(target, this.styleFetcher);
        if (profile === false) return [];
        return [{ profile, handler }];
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
        handleAt: (t, options) => handler.handle(t, options),
      };
    }

    const { actualTarget } = profile;
    return {
      descriptions: handler.getDescriptions(),
      heuristic,
      handle: (options) => handler.handle(actualTarget, options),
      handleAt: (t, options) => handler.handle(t, options),
      actualTarget,
    };
  }
}

const HANDLERS: BuiltinActionHandler[] = [];

HANDLERS.push({
  id: "blur",
  isSupported(target) {
    if (target === document.body) return false;
    // WHY: hosts on the focus path match too, which is wanted: blurring a host also blurs what is focused inside it.
    const root = pristine(target).getRootNode();
    return isDocumentOrShadowRoot(root) && root.activeElement === target;
  },
  handle(target) {
    const element = pristine(target);
    if (hasMethod(element, "blur")) {
      element.blur();
    } else {
      console.warn("Cannot blur", target);
    }
  },
});

HANDLERS.push({
  id: "focus-iframe",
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
  id: "click-input",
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
  id: "focus-input",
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
  id: "open-details",
  isSupported(target) {
    return target instanceof HTMLDetailsElement && !target.open;
  },
  handle(target: HTMLDetailsElement) {
    target.open = true;
  },
});

HANDLERS.push({
  id: "close-details",
  isSupported(target) {
    return target instanceof HTMLDetailsElement && target.open;
  },
  handle(target: HTMLDetailsElement) {
    target.open = false;
  },
});

HANDLERS.push({
  id: "focus-select",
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
  id: "click",
  isSupported(target) {
    // WHY: a real click on an editable element starts editing it instead of activating a clickable ancestor.
    // WHY: an element inside a shadow tree hosted within a link targets the link, as it would in light DOM (#129).
    const candidates = startsEditing(target)
      ? [target]
      : traverseComposedParent(target, true);
    for (const element of candidates)
      if (
        (element instanceof HTMLElement || element instanceof SVGElement) &&
        // WHY: not pristine(), whose check would add up over every ancestor of every element.
        Element.prototype.matches.call(element, CLICKABLE_SELECTORS)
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
  if (!(target instanceof HTMLElement) || !pristine(target).isContentEditable)
    return true;
  const { parentElement } = pristine(target);
  return !(
    parentElement instanceof HTMLElement &&
    pristine(parentElement).isContentEditable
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
  id: "click-heuristic",
  isSupported(target, styleFetcher) {
    // WHY: an editable element inherits `cursor: pointer` from a link around it, which says nothing about clicking it.
    if (startsEditing(target)) return false;
    const parents = takeWhile(traverseParent(target, true), (element) => {
      if (!(element instanceof HTMLElement || element instanceof SVGElement))
        return false;
      const cursorStyle = styleFetcher.get(element).get("cursor")?.toString();
      return (
        cursorStyle !== undefined && CLICKABLE_CURSOR_TYPES.has(cursorStyle)
      );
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
  id: "edit",
  isSupported(target) {
    return isEditable(target);
  },
  handle(target) {
    const element = pristine(target);
    if (hasMethod(element, "focus")) {
      element.focus();
    } else {
      console.warn("Cannot focus", target);
    }
  },
});

HANDLERS.push({
  id: "focus-tabindex",
  isSupported(target) {
    return pristine(target).hasAttribute("tabindex");
  },
  handle(target) {
    const element = pristine(target);
    if (hasMethod(element, "focus")) {
      element.focus();
    } else {
      console.warn("Cannot focus", target);
    }
  },
});

HANDLERS.push({
  id: "scroll",
  isSupported(target, styleFetcher) {
    return isScrollable(target, styleFetcher.get(target));
  },
  handle(target) {
    const element = pristine(target);
    if (!hasMethod(element, "focus")) {
      console.warn("Cannot focus", target);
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

async function simulateClick(element: Element, options: ActionOptions) {
  const sequence = [
    () => dispatchMouseEvent("mouseover", element, options),
    () => dispatchMouseEvent("mousedown", element, options),
    () => {
      const focusable = pristine(element);
      if (hasMethod(focusable, "focus")) focusable.focus();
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
  options: ActionOptions,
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
    metaKey: options.metaKey || options.ctrlKey,
  });
  if (!pristine(element).dispatchEvent(event)) console.debug("canceled", type);
}
