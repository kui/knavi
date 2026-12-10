import { map } from "../lib/iters";

/**
 * Moves the origin of `target` to the type of `c`, where `c` is relative to
 * the current origin of `target`.
 */
export function offsets<
  Type extends CoordinateType,
  Origin extends CoordinateType,
  NewOrigin extends CoordinateType,
>(
  target: RectJSON<Type, Origin>,
  c: CoordinatesJSON<NewOrigin, Origin>,
): RectJSON<Type, NewOrigin>;
export function offsets<
  Type extends CoordinateType,
  Origin extends CoordinateType,
  NewOrigin extends CoordinateType,
>(
  target: CoordinatesJSON<Type, Origin>,
  c: CoordinatesJSON<NewOrigin, Origin>,
): CoordinatesJSON<Type, NewOrigin>;
export function offsets<
  Type extends CoordinateType,
  Origin extends CoordinateType,
  NewOrigin extends CoordinateType,
>(
  target: CoordinatesJSON<Type, Origin>,
  c: CoordinatesJSON<NewOrigin, Origin>,
): CoordinatesJSON<Type, NewOrigin> {
  return { ...target, origin: c.type, x: target.x - c.x, y: target.y - c.y };
}

/** Swaps the type and the origin: the origin as seen from `target`. */
export function reverse<
  Type extends CoordinateType,
  Origin extends CoordinateType,
>(target: RectJSON<Type, Origin>): RectJSON<Origin, Type>;
export function reverse<
  Type extends CoordinateType,
  Origin extends CoordinateType,
>(target: CoordinatesJSON<Type, Origin>): CoordinatesJSON<Origin, Type>;
export function reverse<
  Type extends CoordinateType,
  Origin extends CoordinateType,
>(target: CoordinatesJSON<Type, Origin>): CoordinatesJSON<Origin, Type> {
  return {
    ...target,
    type: target.origin,
    origin: target.type,
    x: -target.x,
    y: -target.y,
  };
}

export function intersectionWithSameType<
  Type extends CoordinateType,
  Origin extends CoordinateType,
>(...rects: RectJSON<Type, Origin>[]): RectJSON<Type, Origin> | null {
  if (rects.length === 0) return null;
  return intersection(rects[0].type, ...rects);
}

/** Returns null if the rects don't intersect. */
export function intersection<
  Type extends CoordinateType,
  Origin extends CoordinateType,
>(
  type: Type,
  ...rects: RectJSON<CoordinateType, Origin>[]
): RectJSON<Type, Origin> | null {
  if (rects.length === 0) return null;

  const domRects = rects.map((r) => DOMRectReadOnly.fromRect(r));
  const left = Math.max(...map(domRects, (r) => r.left));
  const right = Math.min(...map(domRects, (r) => r.right));
  const top = Math.max(...map(domRects, (r) => r.top));
  const bottom = Math.min(...map(domRects, (r) => r.bottom));

  if (left >= right || top >= bottom) return null;
  return {
    type,
    origin: rects[0].origin,
    x: left,
    y: top,
    width: right - left,
    height: bottom - top,
  };
}

export function boundRects<
  Type extends CoordinateType,
  Origin extends CoordinateType,
>(...rects: RectJSON<Type, Origin>[]): RectJSON<Type, Origin> {
  if (rects.length === 0) throw new Error("rects must not be empty");

  const domRects = rects.map((r) => DOMRectReadOnly.fromRect(r));
  const left = Math.min(...map(domRects, (r) => r.left));
  const right = Math.max(...map(domRects, (r) => r.right));
  const top = Math.min(...map(domRects, (r) => r.top));
  const bottom = Math.max(...map(domRects, (r) => r.bottom));

  return {
    type: rects[0].type,
    origin: rects[0].origin,
    x: left,
    y: top,
    width: right - left,
    height: bottom - top,
  };
}

/**
 * Resize the rect by the given sides.
 * Positive value means expanding the rect, negative value means shrinking it.
 */
export function resize<
  Type extends CoordinateType,
  Origin extends CoordinateType,
>(
  rect: RectJSON<Type, Origin>,
  arg:
    | {
        top: number;
        right: number;
        bottom: number;
        left: number;
      }
    | number,
): RectJSON<Type, Origin> {
  const edges =
    typeof arg === "number"
      ? { top: arg, right: arg, bottom: arg, left: arg }
      : arg;
  return {
    type: rect.type,
    origin: rect.origin,
    x: rect.x - edges.left,
    y: rect.y - edges.top,
    width: rect.width + edges.left + edges.right,
    height: rect.height + edges.top + edges.bottom,
  };
}

/**
 * Returns `rects` with `rect` bonded to the first one it intersects,
 * otherwise `rects` with `rect` appended.
 */
export function bondIfIntersect<
  Type extends CoordinateType,
  Origin extends CoordinateType,
>(
  rect: RectJSON<Type, Origin>,
  rects: RectJSON<Type, Origin>[],
): RectJSON<Type, Origin>[] {
  const newRects = [...rects];
  const index = rects.findIndex(
    (r) => intersectionWithSameType(rect, r) !== null,
  );
  if (index === -1) newRects.push(rect);
  else newRects.splice(index, 1, boundRects(rect, rects[index]));
  return newRects;
}
