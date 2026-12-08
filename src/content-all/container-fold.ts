import { traverseComposedParent } from "../dom/elements";

export interface FoldCandidate {
  element: Element;
  actualTarget?: Element;
}

/**
 * The element each candidate's hint should stand for and click: its
 * `actualTarget`, unless that target contains another candidate's target.
 * Such a target is a container of independent controls rather than one
 * control, so the candidate instead takes the outermost of its own composed
 * ancestors that contains no other target (or itself, when none does).
 */
export function foldTargets<C extends FoldCandidate>(
  candidates: C[],
): Map<C, Element> {
  const containers = new Set<Element>();
  for (const candidate of candidates) {
    for (const ancestor of traverseComposedParent(target(candidate))) {
      /* INVARIANT: every ancestor of a marked element is marked, so the walk
         can stop at the first one already marked. */
      if (containers.has(ancestor)) break;
      containers.add(ancestor);
    }
  }

  return new Map(
    candidates.map((candidate) => {
      const t = target(candidate);
      if (!containers.has(t)) return [candidate, t];
      let outermost = candidate.element;
      for (const ancestor of traverseComposedParent(candidate.element)) {
        // INVARIANT: `t` is marked, so the walk stops at it at the latest.
        if (containers.has(ancestor)) break;
        outermost = ancestor;
      }
      return [candidate, outermost];
    }),
  );
}

function target(candidate: FoldCandidate): Element {
  return candidate.actualTarget ?? candidate.element;
}
