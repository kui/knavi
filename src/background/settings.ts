import settings from "../lib/settings";
import { togglePopupPattern } from "../lib/blacklist";
import { AdditionalSelectors } from "../lib/additional-selectors";
import { Router } from "../lib/chrome-messages";
import { printError } from "../lib/errors";
import { AREA_MARKER } from "../lib/settings-change";

/* WHY: Serializes ToggleBlacklist read-modify-write so rapid toggles (e.g. quick
   clicks in the popup) do not lose updates. Note this does not guard against
   the options page, which saves the whole blacklist text directly rather than
   going through this message. */
let toggleQueue: Promise<unknown> = Promise.resolve();

/* WHY: The active storage area (sync vs local) is selected by the `_area` marker
   in local storage. When the user switches it, invalidate the memoized area
   and back-fill defaults into the newly active area: onInstalled only ran on
   install/update, so a later switch would otherwise leave that area empty. */
export function onStorageChanged(
  changes: Record<string, chrome.storage.StorageChange>,
  area: chrome.storage.AreaName,
) {
  if (area !== "local" || !(AREA_MARKER in changes)) return;
  settings
    .getStorage(true)
    .then(() => settings.backfillDefaults())
    .catch(printError);
}

/* WHY: content scripts get the same onChanged event as onStorageChanged and
   may message the background before it runs, so the handlers resolve the area
   themselves rather than use the memoized one. They leave the memo alone: a
   resolution started before a switch could finish last and leave the old area
   there for action-icon and the back-fill. */
export const router = Router.newRuntimeInstance()
  .add("GetSettings", async (message) => {
    const storage = await settings.resolveStorage();
    return storage.get(message.names);
  })
  .add("MatchAdditionalSelectors", async (message) => {
    const storage = await settings.resolveStorage();
    let additionalSelectors;
    try {
      additionalSelectors = new AdditionalSelectors(
        await storage.getSingle("additionalSelectors"),
      );
    } catch (e) {
      printError(e);
      additionalSelectors = new AdditionalSelectors("{}");
    }
    return additionalSelectors.match(message.url);
  })
  .add("ToggleBlacklist", (message) => {
    const run = async () => {
      const storage = await settings.resolveStorage();
      const current = await storage.getSingle("blackList");
      const { text, added } = togglePopupPattern(current, message);
      await storage.setSingle("blackList", text);
      return { added };
    };
    /* WHY: .then(run, run): run even if previous toggle failed, so a transient
       error doesn't permanently block the queue. */
    const next = toggleQueue.then(run, run);
    toggleQueue = next.catch(() => undefined);
    return next;
  });
