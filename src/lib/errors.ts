export function printError(error: unknown) {
  console.error(error);

  let cause = error;
  while (cause instanceof Object) {
    if ("cause" in cause) {
      cause = cause.cause;
    } else {
      break;
    }
    console.error("  Caused by", cause);
  }
}

/**
 * True when the error indicates the target tab/frame has gone away
 * (closed or navigated) between when we decided to talk to it and when
 * the call reached Chrome. These races are benign, so callers can swallow
 * them quietly instead of surfacing a misleading "error".
 */
// WHY: a relay through the background adds two links per hop, so this leaves room for several hops while stopping a cause chain that loops.
export const MAX_CAUSE_DEPTH = 10;

export function isTargetGoneError(error: unknown): boolean {
  // WHY: sendToRuntime / sendToTab wrap Chrome's error, so its message is in the cause chain.
  for (
    let e = error, depth = 0;
    e instanceof Error && depth < MAX_CAUSE_DEPTH;
    depth++
  ) {
    const m = e.message;
    if (
      m.startsWith("No tab with id:") ||
      m.startsWith("No frame with id ") ||
      m.includes("Receiving end does not exist") ||
      m.toLowerCase().includes("message port closed")
    )
      return true;
    e = e.cause;
  }
  return false;
}

export function printErrorUnlessTargetGone(error: unknown) {
  if (isTargetGoneError(error)) {
    console.debug("Target gone, ignoring:", error);
    return;
  }
  printError(error);
}
