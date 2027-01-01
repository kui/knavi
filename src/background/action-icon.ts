import settings from "../lib/settings";
import { blackListRe2s } from "../lib/blacklist";
import { printError } from "../lib/errors";
import {
  AREA_MARKER,
  isRelevantChange,
  readActiveArea,
} from "../lib/settings-change";

const DISABLED_ICON = {
  16: "icon-disabled16.png",
  48: "icon-disabled48.png",
  128: "icon-disabled128.png",
};

// WHY: RE2 has no negative lookahead to write "neither http: nor https:" with.
const NOT_WEB_PAGE = "^(?:[^h]|h[^t]|ht[^t]|htt[^p]|http[^s:]|https[^:])";

async function loadImageData(path: string): Promise<ImageData> {
  const response = await fetch(chrome.runtime.getURL(path));
  const bitmap = await createImageBitmap(await response.blob());
  const { width, height } = bitmap;
  const context = new OffscreenCanvas(width, height).getContext("2d");
  if (!context) throw new Error(`No 2d context to draw ${path}`);
  context.drawImage(bitmap, 0, 0);
  return context.getImageData(0, 0, width, height);
}

async function loadDisabledIcon(): Promise<Record<number, ImageData>> {
  return Object.fromEntries(
    await Promise.all(
      Object.entries(DISABLED_ICON).map(
        async ([size, path]) => [size, await loadImageData(path)] as const,
      ),
    ),
  );
}

function callChecked(call: (callback: () => void) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    call(() => {
      const err = chrome.runtime.lastError;
      if (err) reject(new Error(err.message));
      else resolve();
    });
  });
}

async function replaceRules(): Promise<void> {
  const { onPageChanged, PageStateMatcher, SetIcon } =
    chrome.declarativeContent;
  const storage = await settings.getStorage();
  const blackList = await storage.getSingle("blackList");
  const imageData = await loadDisabledIcon();
  /* HACK: no second rule for the enabled icon: after history.pushState ends a
     match of the higher-priority rule, Chrome 161 ignores the other's icon. */
  const rule = {
    conditions: [NOT_WEB_PAGE, ...blackListRe2s(blackList)].map(
      (urlMatches) => new PageStateMatcher({ pageUrl: { urlMatches } }),
    ),
    actions: [new SetIcon({ imageData })],
  };
  await callChecked((done) => onPageChanged.removeRules(undefined, done));
  await callChecked((done) => onPageChanged.addRules([rule], done));
}

let registration: Promise<void> = Promise.resolve();

/**
 * Registers the rules that show the disabled icon, for the current blacklist.
 * Never rejects; errors are printed.
 */
function registerRules(): Promise<void> {
  // WHY: one at a time, so that the last one to finish has read the newest blacklist.
  registration = registration.then(replaceRules).catch(printError);
  return registration;
}

export function onInstalled() {
  void registerRules();
}

/** Retries what may have failed in the previous browser session. */
export function onStartup() {
  void registerRules();
}

export function onStorageChanged(
  changes: Record<string, chrome.storage.StorageChange>,
  area: chrome.storage.AreaName,
) {
  void handleStorageChange(changes, area);
}

/** Never rejects; errors are printed. */
export async function handleStorageChange(
  changes: Record<string, chrome.storage.StorageChange>,
  area: chrome.storage.AreaName,
): Promise<void> {
  try {
    if (!(await isRelevantChange(changes, area, ["blackList"], readActiveArea)))
      return;
    /* WHY: getStorage() memoizes the area, and the listener of the settings
       module that resets it may run after this one. */
    if (area === "local" && AREA_MARKER in changes) {
      await settings.getStorage(true);
    }
    await registerRules();
  } catch (e) {
    printError(e);
  }
}
