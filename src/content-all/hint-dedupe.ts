import { containsComposed } from "../dom/elements";
import { labelsOf } from "../dom/labels";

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
 * another candidate's. All rules judge the original list, so a candidate one
 * rule drops still counts when another rule looks for what supersedes.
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

/**
 * Heuristic candidates that contain a real control whose rects cover theirs
 * (e.g. a transparent checkbox laid over its wrapper): a real mouse click
 * anywhere on them would hit the control.
 */
function coveredWrappers<C extends DedupeCandidate>(candidates: C[]): C[] {
  const controls = candidates.filter((c) => !c.heuristic);
  return candidates.filter(
    (candidate) =>
      candidate.heuristic &&
      controls.some(
        (control) =>
          candidate.rects.every((r) =>
            control.rects.some((outer) => containsRect(outer, r)),
          ) && containsComposed(target(candidate), target(control)),
      ),
  );
}

/**
 * Heuristic candidates that are a label of a real control, or that are inside
 * such a label and cover where the control's hint goes: the control's own hint
 * already does what clicking there does.
 */
function labelStandIns<C extends DedupeCandidate>(candidates: C[]): C[] {
  const controls = candidates
    .filter((c) => !c.heuristic)
    .map((control) => ({ control, labels: labelsOf(control.element) }));
  return candidates.filter(
    (candidate) =>
      candidate.heuristic &&
      controls.some(({ control, labels }) =>
        standsInForLabel(candidate, control, labels),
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

function standsInForLabel(
  heuristic: DedupeCandidate,
  control: DedupeCandidate,
  labels: HTMLLabelElement[],
): boolean {
  const t = target(heuristic);
  return labels.some(
    (label) =>
      t === label ||
      (containsComposed(label, t) && coversHintOf(heuristic, control)),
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
