export class Cache<Key, Value> {
  // WHY: boxed, so that a cached undefined differs from a missing entry.
  private readonly c = new Map<Key, { value: Value }>();

  getOr(k: Key, f: (k: Key) => Value): Value {
    const cached = this.c.get(k);
    if (cached) return cached.value;

    const value = f(k);
    this.c.set(k, { value });
    return value;
  }

  clear(): void {
    this.c.clear();
  }
}

export class CachedFetcher<Key, Value> {
  private readonly c = new Cache<Key, Value>();

  constructor(private readonly fallback: (k: Key) => Value) {}

  get(k: Key): Value {
    return this.c.getOr(k, this.fallback);
  }

  clear(): void {
    this.c.clear();
  }
}
