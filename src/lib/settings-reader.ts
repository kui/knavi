import { readActiveArea } from "./settings-change";

/* WHY: content scripts read straight from chrome.storage, so loading a page
   or iframe sends no message to the background for settings or the
   blacklist. They import this module, so it holds only what they read.
   `css` (its default is a file that only the background can fetch) and
   `additionalSelectors` (matched in the background) stay in settings.ts. */
export type ReadableSettingName = Exclude<
  keyof Settings,
  "css" | "additionalSelectors"
>;

export const READABLE_DEFAULTS: Pick<Settings, ReadableSettingName> = {
  magicKey: "Space",
  hints: "asdfghjkl",
  blurKey: "",
  stickyKey: "",
  actionKey: "",
  cancelKey: "",
  cycleKey: "Tab",
  disabledActions: "",
  blackList: `# Example (Start with # if you want comments)
http://k-ui.jp/*
`,
};

/* WHY: resolved on every read: the area can be switched at runtime, and a
   content script outlives the area that was active when it loaded. */
async function activeArea(): Promise<chrome.storage.StorageArea> {
  return (await readActiveArea()) === "local"
    ? chrome.storage.local
    : chrome.storage.sync;
}

/**
 * Reads `names` from the active storage area, filling in the default of any
 * key not stored yet (before the onInstalled back-fill, or in an area that was
 * just switched to).
 */
export async function readSettings<K extends ReadableSettingName>(
  names: K[],
): Promise<Pick<Settings, K>> {
  const stored = await (
    await activeArea()
  ).get<Partial<Pick<Settings, K>>>(names);
  const result: Partial<Pick<Settings, K>> = {};
  for (const name of names) {
    result[name] = stored[name] ?? READABLE_DEFAULTS[name];
  }
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- WHY: TypeScript cannot see that the loop sets every name.
  return result as Pick<Settings, K>;
}

/** Returns the stored `css`, or `undefined` if the active area has none. */
export async function readStoredCss(): Promise<string | undefined> {
  const { css } = await (
    await activeArea()
  ).get<Partial<Pick<Settings, "css">>>("css");
  return css;
}
