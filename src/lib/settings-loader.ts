/**
 * Reads settings and applies them, dropping a read that finishes after a
 * newer one was applied.
 */
export class SettingsLoader<T> {
  private started = 0;
  private applied = 0;

  constructor(
    private readonly read: () => Promise<T>,
    private readonly apply: (settings: T) => void,
  ) {}

  /**
   * `beforeApply` runs between the read and the apply and may wait; the
   * generation is checked after it, so a load that waited past a newer applied
   * one is dropped. If it rejects, nothing is applied.
   */
  /* WHY: `started` and `applied` are separate so an older read that succeeds
     still applies when a newer read fails; a single "latest" counter would
     drop it. */
  async load(beforeApply?: (settings: T) => Promise<void>): Promise<void> {
    const generation = ++this.started;
    const settings = await this.read();
    await beforeApply?.(settings);
    if (generation < this.applied) return;
    this.applied = generation;
    this.apply(settings);
  }
}
