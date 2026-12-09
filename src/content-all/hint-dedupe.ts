import { containsComposed, labelsOf } from "../dom/elements";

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
 * mouse click would hit. Also drop one that is a label of a real control, or
 * that is inside such a label and covers where the control's hint goes: the
 * control's own hint already does what clicking there does.
 */
export function dropNestedHeuristicDuplicates<C extends DedupeCandidate>(
  candidates: C[],
): C[] {
  const dropped = new Set<C>();
  const controls = candidates.filter((c) => !c.heuristic);
  for (const candidate of candidates) {
    if (!candidate.heuristic) continue;
    if (controls.some((control) => standsInForLabel(candidate, control)))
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

function standsInForLabel(
  heuristic: DedupeCandidate,
  control: DedupeCandidate,
): boolean {
  const t = target(heuristic);
  return labelsOf(control.element).some(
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
