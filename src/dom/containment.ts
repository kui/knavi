import { computedValue } from "./elements";

const PAINT = ["paint", "content", "strict"];
const LAYOUT_OR_PAINT = ["layout", ...PAINT];

/** Whether the element clips its content, whatever its `overflow`. */
export function hasPaintContainment(style: StylePropertyMapReadOnly): boolean {
  return isContainedBy(style, PAINT);
}

/** Whether the element contains its fixed and absolute descendants. */
export function hasLayoutOrPaintContainment(
  style: StylePropertyMapReadOnly,
): boolean {
  return isContainedBy(style, LAYOUT_OR_PAINT);
}

/** Whether any kind of containment is on, which keeps `overflow` on <body>. */
export function hasContainment(style: StylePropertyMapReadOnly): boolean {
  return (
    computedValue(style, "contain") !== "none" ||
    computedValue(style, "content-visibility") !== "visible" ||
    computedValue(style, "container-type")
      .split(" ")
      .some((v) => v === "size" || v === "inline-size")
  );
}

function isContainedBy(
  style: StylePropertyMapReadOnly,
  keywords: string[],
): boolean {
  return (
    computedValue(style, "contain")
      .split(" ")
      .some((v) => keywords.includes(v)) ||
    computedValue(style, "content-visibility") !== "visible"
  );
}
