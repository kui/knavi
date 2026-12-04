import {
  readSettings,
  readStoredCss,
  type ReadableSettingName,
} from "./settings-reader";
import { sendToRuntime } from "./chrome-messages";

/* WHY: Reads go straight to chrome.storage, so loading a page or iframe sends
   no message to the background for settings or the blacklist. */

export default {
  get<K extends ReadableSettingName>(names: K[]): Promise<Pick<Settings, K>> {
    return readSettings(names);
  },
  async getCss(): Promise<string> {
    /* WHY: the default css comes from a file in the extension, which a content
       script cannot fetch. Until a back-fill has stored it (on install, or on
       switching to an empty area), ask the background, which can. */
    return (
      (await readStoredCss()) ??
      (await sendToRuntime("GetSettings", { names: ["css"] })).css
    );
  },
  /* WHY: stays a background message: it runs only when hints are requested,
     not on page load, and parsing in the background keeps JSON5 out of every
     content script bundle. */
  matchAdditionalSelectors(url: string): Promise<string[]> {
    return sendToRuntime("MatchAdditionalSelectors", { url });
  },
  /* WHY: writes stay in the background to share its serialization queue. */
  toggleBlacklist(pattern: string): Promise<{ added: boolean }> {
    return sendToRuntime("ToggleBlacklist", { pattern });
  },
};
