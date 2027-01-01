export function* takeWhile<E>(
  iter: Iterable<E>,
  p: (e: E) => boolean,
): Generator<E> {
  for (const e of iter) {
    if (!p(e)) break;
    yield e;
  }
}

export function last<E>(i: Iterable<E>): E | null {
  let e: E | null = null;
  for (e of i);
  return e;
}

export function* zip<E1, E2>(
  i1: Iterable<E1>,
  i2: Iterable<E2>,
): Generator<[E1, E2]> {
  const g1 = i1[Symbol.iterator]();
  for (const e2 of i2) {
    const e1 = g1.next();
    if (e1.done === true) break;
    yield [e1.value, e2];
  }
}
