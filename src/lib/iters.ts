export function* takeWhile<E>(
  iter: Iterable<E>,
  p: (e: E) => boolean,
): Generator<E> {
  for (const e of iter) {
    if (!p(e)) break;
    yield e;
  }
}

export function reduce<E, R>(
  i: Iterable<E>,
  f: (u: R, e: E) => R,
  initValue: R,
): R {
  let u = initValue;
  for (const e of i) u = f(u, e);
  return u;
}

export function first<E>(i: Iterable<E>): E | null {
  for (const e of i) return e;
  return null;
}

export function last<E>(i: Iterable<E>): E | null {
  let e: E | null = null;
  for (e of i);
  return e;
}

export function* filter<E>(i: Iterable<E>, p: (e: E) => boolean): Generator<E> {
  for (const e of i) if (p(e)) yield e;
}

export function* map<E, R>(i: Iterable<E>, f: (e: E) => R): Generator<R> {
  for (const e of i) yield f(e);
}

export function* flatMap<E, R>(
  i: Iterable<E>,
  f: (e: E, index: number) => Iterable<R>,
): Generator<R> {
  let n = 0;
  for (const e of i) for (const u of f(e, n++)) yield u;
}

export function* zip<E1, E2>(
  i1: Iterable<E1>,
  i2: Iterable<E2>,
): Generator<[E1, E2]> {
  const g1 = map(i1, (e) => e);
  for (const e2 of i2) {
    const e1 = g1.next();
    if (e1.done === true) break;
    yield [e1.value, e2];
  }
}
