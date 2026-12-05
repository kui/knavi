import settingsClient from "./lib/settings-client";
import { readSettings } from "./lib/settings-reader";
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

  /* WHY: The popup always uses these canonical pattern forms. A user may have
     blacklisted the same page in a different shape via the options page, in
     which case the toggle here adds a separate line rather than reusing it. */
  const sitePattern = sitePatternFor(url);
  const urlPattern = urlPatternFor(url);

  ui.siteLabel.textContent = sitePattern.pattern;
  ui.urlLabel.textContent = urlPattern.pattern;

  let blackListRaw = (await readSettings(["blackList"])).blackList ?? "";
  refreshStatus(ui, blackListRaw, url, sitePattern, urlPattern);

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "sync" && area !== "local") return;
    if (!("blackList" in changes)) return;
    blackListRaw = (changes.blackList.newValue as string) ?? "";
    refreshStatus(ui, blackListRaw, url, sitePattern, urlPattern);
  });

  ui.siteButton.addEventListener("click", () => {
    void togglePattern(popupToggleLines(blackListRaw, sitePattern), ui, tab.id);
  });
  ui.urlButton.addEventListener("click", () => {
    void togglePattern(popupToggleLines(blackListRaw, urlPattern), ui, tab.id);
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
  patterns: string[],
  ui: PopupUI,
  tabId: number | undefined,
) {
  ui.siteButton.disabled = true;
  ui.urlButton.disabled = true;
  try {
    for (const pattern of patterns)
      await settingsClient.toggleBlacklist(pattern);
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
