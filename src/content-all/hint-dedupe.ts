import { containsComposed } from "../dom/elements";
import { isCheckboxOrRadio, labelsOf } from "../dom/labels";

type Rect = RectJSON<"element-border", "root-viewport">;

// WHY: cropped rects carry rounding errors, so edges that coincide may differ slightly.
const SUBPIXEL_PX = 0.5;

export interface DedupeCandidate {
  element: Element;
  actualTarget?: Element;
  rects: Rect[];
  heuristic: boolean;
}

/**
 * Drop heuristic (`cursor`-based) candidates whose hint would do the same as
 * another's. Every rule sees the original list, including what others drop.
 */
export function dropDuplicateHints<C extends DedupeCandidate>(
  candidates: C[],
): C[] {
  const dropped = new Set([
    ...nestedSameRectsDuplicates(candidates),
    ...coveredWrappers(candidates),
    ...labelStandIns(candidates),
  ]);
  return candidates.filter((c) => !dropped.has(c));
}

/**
 * Heuristic candidates that have the same rects as a composed ancestor or
 * descendant that is either a real control or the inner heuristic one, which
 * is what a real mouse click would hit.
 */
function nestedSameRectsDuplicates<C extends DedupeCandidate>(
  candidates: C[],
): C[] {
  return [...Map.groupBy(candidates, rectsKey).values()].flatMap((group) =>
    group.filter(
      (candidate) =>
        candidate.heuristic &&
        group.some((other) => supersedes(other, candidate)),
    ),
  );
}

// WHY: only checkboxes and radios, since a hint for e.g. a text input focuses it and does not replace a click on the wrapper.
function coveredWrappers<C extends DedupeCandidate>(candidates: C[]): C[] {
  const inputs = candidates.filter(
    (c) => !c.heuristic && isCheckboxOrRadio(c.element),
  );
  return candidates.filter(
    (candidate) =>
      candidate.heuristic &&
      inputs.some(
        (input) =>
          candidate.rects.every((r) =>
            input.rects.some((outer) => containsRect(outer, r)),
          ) && containsComposed(target(candidate), target(input)),
      ),
  );
}

// WHY: an element in a label is kept unless it covers the control's hint or wraps another control, since it may have its own click handler.
function labelStandIns<C extends DedupeCandidate>(candidates: C[]): C[] {
  const controls = candidates
    .filter((c) => !c.heuristic)
    .map((control) => ({ control, labels: labelsOf(control.element) }));
  return candidates.filter(
    (candidate) =>
      candidate.heuristic &&
      controls.some(({ control, labels }) =>
        labels.some(
          (label) =>
            target(candidate) === label ||
            (containsComposed(label, target(candidate)) &&
              (coversHintOf(candidate, control) ||
                controls.some((c) => wraps(candidate, c.control)))),
        ),
      ),
  );
}

function supersedes(other: DedupeCandidate, heuristic: DedupeCandidate) {
  if (other === heuristic) return false;
  const inner = target(other);
  const outer = target(heuristic);
  if (containsComposed(outer, inner)) return true;
  return !other.heuristic && containsComposed(inner, outer);
}

function wraps(outer: DedupeCandidate, inner: DedupeCandidate): boolean {
  return (
    target(outer) !== target(inner) &&
    containsComposed(target(outer), target(inner))
  );
}

function coversHintOf(
  heuristic: DedupeCandidate,
  control: DedupeCandidate,
): boolean {
  return control.rects.some(({ x, y }) =>
    heuristic.rects.some(
      (r) => r.x <= x && x < r.x + r.width && r.y <= y && y < r.y + r.height,
    ),
  );
}

function containsRect(outer: Rect, inner: Rect): boolean {
  const slack = SUBPIXEL_PX;
  return (
    outer.x <= inner.x + slack &&
    outer.y <= inner.y + slack &&
    inner.x + inner.width <= outer.x + outer.width + slack &&
    inner.y + inner.height <= outer.y + outer.height + slack
  );
}

function target(candidate: DedupeCandidate): Element {
  return candidate.actualTarget ?? candidate.element;
}

function rectsKey({ rects }: DedupeCandidate): string {
  return rects.map((r) => `${r.x},${r.y},${r.width},${r.height}`).join(";");
}
