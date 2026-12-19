/** Type guard that narrows `o` to having a callable method `name`. */
export function hasMethod<K extends string>(
  o: object,
  name: K,
): o is Record<K, (...args: never[]) => unknown> {
  return typeof Reflect.get(o, name) === "function";
}
