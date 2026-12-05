import settingsClient from "./lib/settings-client";
import { readSettings } from "./lib/settings-reader";
import { isRelevantChange, readActiveArea } from "./lib/settings-change";
import {
  BlackList,
  type PopupPattern,
  popupPatternLinesIn,
  popupToggleLines,
  sitePatternFor,
  urlPatternFor,
} from "./lib/blacklist";
import { printError } from "./lib/errors";

interface PopupUI {
  statusEl: HTMLElement;
  siteButton: HTMLButtonElement;
  urlButton: HTMLButtonElement;
  siteLabel: HTMLElement;
  urlLabel: HTMLElement;
  reloadButton: HTMLButtonElement;
}

function updateButtonState(
  button: HTMLButtonElement,
  label: string,
  isPresent: boolean,
) {
  const labelEl = button.querySelector(".btn-label");
  if (!labelEl) throw new Error("button is missing its .btn-label element");
  if (isPresent) {
    labelEl.textContent = `Remove ${label} from blacklist`;
    button.classList.add("is-removed");
  } else {
    labelEl.textContent = `Blacklist ${label}`;
    button.classList.remove("is-removed");
  }
}

function refreshStatus(
  ui: PopupUI,
  blackListRaw: string,
  url: URL,
  sitePattern: PopupPattern,
  urlPattern: PopupPattern,
) {
  const blackList = new BlackList(blackListRaw);

  updateButtonState(
    ui.siteButton,
    "site",
    popupPatternLinesIn(blackListRaw, sitePattern).length > 0,
  );
  updateButtonState(
    ui.urlButton,
    "URL",
    popupPatternLinesIn(blackListRaw, urlPattern).length > 0,
  );

  const matches = blackList.match(url.toString());
  if (matches.length > 0) {
    const matchedByButtonPattern = matches.some(
      (m) => sitePattern.lines.includes(m) || urlPattern.lines.includes(m),
    );
    ui.statusEl.textContent = matchedByButtonPattern
      ? "Disabled (blacklisted)"
      : `Disabled (matched: ${matches[0]})`;
    ui.statusEl.className = "status disabled";
  } else {
    ui.statusEl.textContent = "Enabled";
    ui.statusEl.className = "status enabled";
  }
}

async function init() {
  const ui = initUI();

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  let url: URL;
  try {
    url = new URL(tab?.url ?? tab?.pendingUrl ?? "");
  } catch {
    showInvalidPage(ui);
    return;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    showInvalidPage(ui);
    return;
  }

  const sitePattern = sitePatternFor(url);
  const urlPattern = urlPatternFor(url);

  ui.siteLabel.textContent = sitePattern.pattern;
  ui.urlLabel.textContent = urlPattern.pattern;

  /* WHY: reads can finish out of order; only the latest one is shown. */
  let reads = 0;
  const refresh = async () => {
    const read = ++reads;
    const { blackList } = await readSettings(["blackList"]);
    if (read === reads)
      refreshStatus(ui, blackList, url, sitePattern, urlPattern);
  };
  /* WHY: registered before the first read, so that a change made while it
     runs is not missed. */
  chrome.storage.onChanged.addListener((changes, area) => {
    void (async () => {
      if (await isRelevantChange(changes, area, ["blackList"], readActiveArea))
        await refresh();
    })().catch(printError);
  });
  await refresh();

  ui.siteButton.addEventListener("click", () => {
    void togglePattern(sitePattern, ui, tab.id);
  });
  ui.urlButton.addEventListener("click", () => {
    void togglePattern(urlPattern, ui, tab.id);
  });
  ui.reloadButton.addEventListener("click", () => {
    if (tab.id != null) {
      chrome.tabs.reload(tab.id, () => window.close());
    } else {
      window.close();
    }
  });
}

function initUI(): PopupUI {
  const statusEl = document.getElementById("status");
  const siteButton = document.getElementById("blacklist-site");
  const urlButton = document.getElementById("blacklist-url");
  const siteLabel = document.getElementById("site-pattern");
  const urlLabel = document.getElementById("url-pattern");
  const reloadButton = document.getElementById("reload");
  if (
    !(statusEl instanceof HTMLElement) ||
    !(siteButton instanceof HTMLButtonElement) ||
    !(urlButton instanceof HTMLButtonElement) ||
    !(siteLabel instanceof HTMLElement) ||
    !(urlLabel instanceof HTMLElement) ||
    !(reloadButton instanceof HTMLButtonElement)
  ) {
    throw new Error("popup.html is missing expected elements");
  }
  return { statusEl, siteButton, urlButton, siteLabel, urlLabel, reloadButton };
}

function showInvalidPage(ui: PopupUI) {
  ui.statusEl.textContent = "Not available on this page";
  ui.statusEl.className = "status disabled";
  ui.siteButton.disabled = true;
  ui.urlButton.disabled = true;
  ui.siteLabel.textContent = "";
  ui.urlLabel.textContent = "";
}

async function togglePattern(
  pattern: PopupPattern,
  ui: PopupUI,
  tabId: number | undefined,
) {
  ui.siteButton.disabled = true;
  ui.urlButton.disabled = true;
  try {
    /* WHY: read again rather than taken from the last refresh, which can
       predate the previous click's write; toggling from it could add back a
       line that click removed. */
    const { blackList } = await readSettings(["blackList"]);
    for (const line of popupToggleLines(blackList, pattern))
      await settingsClient.toggleBlacklist(line);
    if (tabId != null) ui.reloadButton.hidden = false;
  } catch (e) {
    printError(e);
    ui.statusEl.textContent = "Failed to update blacklist";
    ui.statusEl.className = "status error";
  } finally {
    ui.siteButton.disabled = false;
    ui.urlButton.disabled = false;
  }
}

init().catch(printError);
