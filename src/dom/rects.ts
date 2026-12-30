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

/** Converts `rect` to the coordinates that `transform` draws it in. */
export function applyTransform<
  Type extends CoordinateType,
  Inner extends CoordinateType,
  Outer extends CoordinateType,
>(
  rect: RectJSON<Type, Inner>,
  transform: TransformJSON<Inner, Outer>,
): RectJSON<Type, Outer> {
  const { translateX, translateY, scaleX, scaleY } = transform;
  return {
    type: rect.type,
    origin: transform.origin,
    x: translateX + rect.x * scaleX,
    y: translateY + rect.y * scaleY,
    width: rect.width * scaleX,
    height: rect.height * scaleY,
  };
}

/** The inverse of `applyTransform()`. The scales must not be 0. */
export function unapplyTransform<
  Type extends CoordinateType,
  Inner extends CoordinateType,
  Outer extends CoordinateType,
>(
  rect: RectJSON<Type, Outer>,
  transform: TransformJSON<Inner, Outer>,
): RectJSON<Type, Inner> {
  const { translateX, translateY, scaleX, scaleY } = transform;
  return {
    type: rect.type,
    origin: transform.type,
    x: (rect.x - translateX) / scaleX,
    y: (rect.y - translateY) / scaleY,
    width: rect.width / scaleX,
    height: rect.height / scaleY,
  };
}

/** The transform that does the same as `inner` followed by `outer`. */
export function composeTransforms<
  Inner extends CoordinateType,
  Middle extends CoordinateType,
  Outer extends CoordinateType,
>(
  inner: TransformJSON<Inner, Middle>,
  outer: TransformJSON<Middle, Outer>,
): TransformJSON<Inner, Outer> {
  return {
    type: inner.type,
    origin: outer.origin,
    translateX: outer.translateX + inner.translateX * outer.scaleX,
    translateY: outer.translateY + inner.translateY * outer.scaleY,
    scaleX: inner.scaleX * outer.scaleX,
    scaleY: inner.scaleY * outer.scaleY,
  };
}

export function intersectionWithSameType<
  Type extends CoordinateType,
  Origin extends CoordinateType,
>(...rects: RectJSON<Type, Origin>[]): RectJSON<Type, Origin> | null {
  const [head] = rects;
  return head ? intersection(head.type, ...rects) : null;
}

/** Returns null if the rects don't intersect. */
export function intersection<
  Type extends CoordinateType,
  Origin extends CoordinateType,
>(
  type: Type,
  ...rects: RectJSON<CoordinateType, Origin>[]
): RectJSON<Type, Origin> | null {
  const [head] = rects;
  if (!head) return null;

  const domRects = rects.map((r) => DOMRectReadOnly.fromRect(r));
  const left = Math.max(...map(domRects, (r) => r.left));
  const right = Math.min(...map(domRects, (r) => r.right));
  const top = Math.max(...map(domRects, (r) => r.top));
  const bottom = Math.min(...map(domRects, (r) => r.bottom));

  if (left >= right || top >= bottom) return null;
  return {
    type,
    origin: head.origin,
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
  const [head] = rects;
  if (!head) throw new Error("rects must not be empty");

  const domRects = rects.map((r) => DOMRectReadOnly.fromRect(r));
  const left = Math.min(...map(domRects, (r) => r.left));
  const right = Math.max(...map(domRects, (r) => r.right));
  const top = Math.min(...map(domRects, (r) => r.top));
  const bottom = Math.max(...map(domRects, (r) => r.bottom));

  return {
    type: head.type,
    origin: head.origin,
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
  const target = rects.find((r) => intersectionWithSameType(rect, r) !== null);
  if (!target) return [...rects, rect];
  return rects.with(rects.indexOf(target), boundRects(rect, target));
}
