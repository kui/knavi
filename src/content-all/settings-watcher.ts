import type { KeyboardHandlerContentAll } from "./keyboard-handler";
import { BlackList } from "../lib/blacklist";
import type { ReadableSettingName } from "../lib/settings-reader";
import { SettingsLoader } from "../lib/settings-loader";
import { isRelevantChange, type SettingsArea } from "../lib/settings-change";
import { printError } from "../lib/errors";
import { wait } from "../lib/promises";

const KEY_SETTINGS = [
  "magicKey",
  "blurKey",
  "hints",
  "stickyKey",
  "actionKey",
  "cancelKey",
  "cycleKey",
] as const;
const RELEVANT_KEYS: readonly (keyof Settings)[] = [
  ...KEY_SETTINGS,
  "blackList",
];
const DEBOUNCE_MS = 200;

export interface SettingsWatcherDeps {
  hinterClient: { readonly isHinting: boolean };
  keyboardHandler: Pick<
    KeyboardHandlerContentAll,
    "newBlacklistTicket" | "setup" | "updateBlacklist"
  >;
  readSettings: <K extends ReadableSettingName>(
    names: K[],
  ) => Promise<Pick<Settings, K>>;
  url: () => string;
  onLoaded: () => void;
  wait?: (ms: number, signal: AbortSignal) => Promise<void>;
  activeArea: () => Promise<SettingsArea>;
}

interface LoadedSettings {
  keySettings: Pick<Settings, (typeof KEY_SETTINGS)[number]>;
  matchedBlacklist: string[];
  ticket: number;
}

export class SettingsWatcher {
  private readonly deps: SettingsWatcherDeps;
  private readonly wait: (ms: number, signal: AbortSignal) => Promise<void>;
  private readonly loader: SettingsLoader<LoadedSettings>;
  private debounceController: AbortController | null = null;

  constructor(deps: SettingsWatcherDeps) {
    this.deps = deps;
    this.wait = deps.wait ?? wait;
    this.loader = new SettingsLoader(
      () => this.read(),
      ({ keySettings, matchedBlacklist, ticket }) => {
        deps.keyboardHandler.setup(keySettings, matchedBlacklist, ticket);
        console.debug("settings loaded");
        deps.onLoaded();
      },
    );
  }

  load(): Promise<void> {
    return this.loader.load();
  }

  private async read(): Promise<LoadedSettings> {
    const { keyboardHandler, readSettings, url } = this.deps;
    const ticket = keyboardHandler.newBlacklistTicket();
    const pageUrl = url();
    const { blackList, ...keySettings } = await readSettings([
      ...KEY_SETTINGS,
      "blackList",
    ]);
    return {
      keySettings,
      matchedBlacklist: new BlackList(blackList).match(pageUrl),
      ticket,
    };
  }

  private async refreshBlacklist(): Promise<void> {
    const { keyboardHandler, readSettings, url } = this.deps;
    const ticket = keyboardHandler.newBlacklistTicket();
    const pageUrl = url();
    const { blackList } = await readSettings(["blackList"]);
    keyboardHandler.updateBlacklist(
      new BlackList(blackList).match(pageUrl),
      ticket,
    );
  }

  /** Never rejects; errors are printed. */
  async handleNavigateSuccess(): Promise<void> {
    await this.refreshBlacklist().catch(printError);
  }

  /** Never rejects; errors other than a superseded debounce are printed. */
  async handleStorageChange(
    changes: Record<string, unknown>,
    areaName: string,
  ): Promise<void> {
    try {
      await this.reloadOnChange(changes, areaName);
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") return;
      printError(e);
    }
  }

  private async reloadOnChange(
    changes: Record<string, unknown>,
    areaName: string,
  ): Promise<void> {
    const { hinterClient, activeArea } = this.deps;
    if (!(await isRelevantChange(changes, areaName, RELEVANT_KEYS, activeArea)))
      return;
    this.debounceController?.abort();
    this.debounceController = new AbortController();
    const { signal } = this.debounceController;
    await this.wait(DEBOUNCE_MS, signal);
    await this.loader.load(async ({ matchedBlacklist, ticket }) => {
      /* WHY: a session may be running, or have started while storage was
         being read (a check before the read is not enough). Blacklisting
         the site, or switching to a storage area whose blacklist matches (no
         `blackList` key changes then), must end it now, while the other key
         settings wait for it to end so they do not change mid-session: a new
         Magic Key matcher would not know the key is held. */
      if (!hinterClient.isHinting) return;
      this.deps.keyboardHandler.updateBlacklist(matchedBlacklist, ticket);
      while (hinterClient.isHinting) {
        await this.wait(DEBOUNCE_MS, signal);
      }
    });
  }
}
