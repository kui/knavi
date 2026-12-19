export function wait(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const abort = (reason: unknown) =>
      reject(
        reason instanceof Error
          ? reason
          : new DOMException("Aborted", "AbortError"),
      );

    if (signal?.aborted === true) {
      abort(signal.reason);
      return;
    }
    const onAbort = () => {
      clearTimeout(timeoutId);
      abort(signal?.reason);
    };
    const timeoutId = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}
