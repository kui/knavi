import type { CachedFetcher } from "../lib/cache";
import { composedParent, computedValue } from "./elements";
import { pristine } from "./pristine";

/** The displays that neither `overflow` nor `contain` applies to, besides inline ones. */
export const NON_CLIPPING_DISPLAYS = new Set([
  "table-row",
  "table-row-group",
  "table-header-group",
  "table-footer-group",
  "table-column",
  "table-column-group",
  "ruby",
  "ruby-text",
]);

type InitialValues = readonly (readonly [property: string, initial: string])[];

const FILTERS: InitialValues = [
  ["filter", "none"],
  ["backdrop-filter", "none"],
];

const TRANSFORMS: InitialValues = [
  ["transform", "none"],
  ["translate", "none"],
  ["rotate", "none"],
  ["scale", "none"],
  ["perspective", "none"],
  ["transform-style", "flat"],
  ["offset-path", "none"],
  ["offset-position", "normal"],
];

const CONTAINMENTS = new Set(["layout", "paint", "strict", "content"]);

/**
 * The element whose box is the containing block of `element` if it is
 * `position: fixed`, or null when that is the viewport. `containers` caches
 * this function, so that elements share the results for their ancestors.
 */
export function fixedContainerOf(
  element: Element,
  styles: CachedFetcher<Element, StylePropertyMapReadOnly>,
  containers: CachedFetcher<Element, Element | null>,
): Element | null {
  return containerOf(element, styles, containers, containsFixed);
}

/** Like fixedContainerOf(), for `position: absolute`. */
export function absoluteContainerOf(
  element: Element,
  styles: CachedFetcher<Element, StylePropertyMapReadOnly>,
  containers: CachedFetcher<Element, Element | null>,
): Element | null {
  return containerOf(element, styles, containers, containsAbsolute);
}

function containerOf(
  element: Element,
  styles: CachedFetcher<Element, StylePropertyMapReadOnly>,
  containers: CachedFetcher<Element, Element | null>,
  contains: (element: Element, style: StylePropertyMapReadOnly) => boolean,
): Element | null {
  // WHY: not `offsetParent`, which only HTML elements have, and which is null for every fixed element in the older versions of Chrome that knavi supports (e.g. 119).
  if (isInTopLayer(element)) return null;
  const parent = composedParent(element);
  // WHY: the overflow of the root element clips at the viewport, not at its box.
  if (!parent || parent === document.documentElement) return null;
  if (contains(parent, styles.get(parent))) return parent;
  return containers.get(parent);
}

function containsAbsolute(
  element: Element,
  style: StylePropertyMapReadOnly,
): boolean {
  return (
    (computedValue(style, "display") !== "contents" &&
      (computedValue(style, "position") !== "static" ||
        willChangeOf(style).includes("position"))) ||
    containsFixed(element, style)
  );
}

function isInTopLayer(element: Element): boolean {
  // WHY: not the `overlay` property, which computedStyleMap() reports as none for these.
  return pristine(element).matches(":modal, :popover-open");
}

function containsFixed(
  element: Element,
  style: StylePropertyMapReadOnly,
): boolean {
  if (pristine(element).localName === "foreignObject") return true;
  const display = computedValue(style, "display");
  if (display === "contents") return false;

  const willChange = willChangeOf(style);
  const hasAny = (properties: InitialValues) =>
    properties.some(
      ([property, initial]) =>
        willChange.includes(property) ||
        computedValue(style, property) !== initial,
    );

  if (hasAny(FILTERS)) return true;
  if (display === "inline" || display === "ruby") return false;
  if (hasAny(TRANSFORMS)) return true;
  if (NON_CLIPPING_DISPLAYS.has(display)) return false;
  return (
    willChange.includes("contain") ||
    computedValue(style, "content-visibility") !== "visible" ||
    computedValue(style, "contain")
      .split(" ")
      .some((v) => CONTAINMENTS.has(v))
  );
}

function willChangeOf(style: StylePropertyMapReadOnly): string[] {
  return computedValue(style, "will-change")
    .split(/,\s*/)
    .map((name) => name.replace("-webkit-", ""));
}
