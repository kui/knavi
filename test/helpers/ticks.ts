/** Resolves in a later macrotask, after every pending promise callback has run. */
export function nextMacrotask(): Promise<void> {
  return new Promise((resolve) => void setImmediate(resolve));
}
