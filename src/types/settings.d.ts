declare interface Settings {
  /**
   * "magicKey" is the legacy storage key; the UI label is "Peek Key".
   * Renaming the storage key would invalidate existing users' settings, so
   * only the label was updated.
   */
  magicKey: string;
  hints: string;
  blurKey: string;
  stickyKey: string;
  actionKey: string;
  cancelKey: string;
  cycleKey: string;
  css: string;
  blackList: string;
  additionalSelectors: string;
  /** Ids from `ACTIONS` in src/lib/actions.ts, separated by spaces. */
  disabledActions: string;
}
