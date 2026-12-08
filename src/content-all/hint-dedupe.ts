import { containsComposed } from "../dom/elements";
import { labelsOf } from "./rect-detector";

export interface DedupeCandidate {
  element: Element;
  actualTarget?: Element;
  rects: RectJSON<"element-border", "root-viewport">[];
  heuristic: boolean;
}

/**
 * Drop a heuristic (`cursor`-based) candidate when another candidate with the
 * same rects is its composed ancestor or descendant, and that other candidate
 * is either a real control or the inner heuristic one, which is what a real
 * mouse click would hit. Also drop one inside a label of a real control, since
 * the control's own hint already does what clicking the label does.
 */
export function dropNestedHeuristicDuplicates<C extends DedupeCandidate>(
  candidates: C[],
): C[] {
  const dropped = new Set<C>();
  const controlLabels = candidates
    .filter((c) => !c.heuristic)
    .flatMap((c) => labelsOf(c.element));
  for (const candidate of candidates) {
    if (!candidate.heuristic) continue;
    const t = target(candidate);
    if (controlLabels.some((label) => containsComposed(label, t)))
      dropped.add(candidate);
  }
  for (const group of Map.groupBy(candidates, rectsKey).values()) {
    if (group.length < 2) continue;
    for (const candidate of group) {
      if (!candidate.heuristic) continue;
      if (group.some((other) => supersedes(other, candidate)))
        dropped.add(candidate);
    }
  }
  return candidates.filter((c) => !dropped.has(c));
}

function supersedes(other: DedupeCandidate, heuristic: DedupeCandidate) {
  if (other === heuristic) return false;
  const inner = target(other);
  const outer = target(heuristic);
  if (containsComposed(outer, inner)) return true;
  return !other.heuristic && containsComposed(inner, outer);
}

function target(candidate: DedupeCandidate): Element {
  return candidate.actualTarget ?? candidate.element;
}

function rectsKey({ rects }: DedupeCandidate): string {
  return rects.map((r) => `${r.x},${r.y},${r.width},${r.height}`).join(";");
}
