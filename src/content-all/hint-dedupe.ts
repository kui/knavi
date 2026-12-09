import { containsComposed } from "../dom/elements";
import { labelsOf } from "../dom/labels";

export interface DedupeCandidate {
  element: Element;
  actualTarget?: Element;
  rects: RectJSON<"element-border", "root-viewport">[];
  heuristic: boolean;
}

/**
 * Drop heuristic (`cursor`-based) candidates whose hint would do the same as
 * another candidate's. Both rules judge the original list, so a candidate one
 * rule drops still counts when the other rule looks for what supersedes.
 */
export function dropDuplicateHints<C extends DedupeCandidate>(
  candidates: C[],
): C[] {
  const dropped = new Set([
    ...nestedSameRectsDuplicates(candidates),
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

function target(candidate: DedupeCandidate): Element {
  return candidate.actualTarget ?? candidate.element;
}

function rectsKey({ rects }: DedupeCandidate): string {
  return rects.map((r) => `${r.x},${r.y},${r.width},${r.height}`).join(";");
}
