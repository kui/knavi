import type { KeyboardHandlerContentAll } from "./keyboard-handler";
import { BlackList } from "../lib/blacklist";
import type { ReadableSettingName } from "../lib/settings-reader";
import { SettingsLoader } from "../lib/settings-loader";
import { isRelevantChange, type SettingsArea } from "../lib/settings-change";
import { printError } from "../lib/errors";
import { wait } from "../lib/promises";
import { parseDisabledActions, type ActionId } from "../lib/actions";

const KEY_SETTINGS = [
  "magicKey",
  "blurKey",
  "hints",
  "stickyKey",
  "actionKey",
  "cancelKey",
  "cycleKey",
] as const;
const APPLIED_SETTINGS = [...KEY_SETTINGS, "disabledActions"] as const;
const RELEVANT_KEYS: readonly (keyof Settings)[] = [
  ...APPLIED_SETTINGS,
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
  setDisabledActions: (ids: ReadonlySet<ActionId>) => void;
  onLoaded: () => void;
  wait?: (ms: number, signal: AbortSignal) => Promise<void>;
  activeArea: () => Promise<SettingsArea>;
}

type AppliedSettingName = (typeof APPLIED_SETTINGS)[number];

interface LoadedSettings<K extends AppliedSettingName> {
  settings: Pick<Settings, K>;
  matchedBlacklist: string[];
  ticket: number;
}

export class SettingsWatcher {
  private readonly deps: SettingsWatcherDeps;
  private readonly wait: (ms: number, signal: AbortSignal) => Promise<void>;
  private readonly loader: SettingsLoader<LoadedSettings<AppliedSettingName>>;
  private debounceController: AbortController | null = null;

  constructor(deps: SettingsWatcherDeps) {
    this.deps = deps;
    this.wait = deps.wait ?? wait;
    this.loader = new SettingsLoader(
      () => this.read([...APPLIED_SETTINGS]),
      ({ settings, matchedBlacklist, ticket }) => {
        const { disabledActions, ...keySettings } = settings;
        deps.setDisabledActions(parseDisabledActions(disabledActions));
        deps.keyboardHandler.setup(keySettings, matchedBlacklist, ticket);
        console.debug("settings loaded");
        deps.onLoaded();
      },
    );
  }

  load(): Promise<void> {
    return this.loader.load();
  }

  /** Reads `names` with the blacklist and matches it against the page URL. */
  private async read<K extends AppliedSettingName>(
    names: K[],
  ): Promise<LoadedSettings<K>> {
    const { keyboardHandler, readSettings, url } = this.deps;
    const ticket = keyboardHandler.newBlacklistTicket();
    const pageUrl = url();
    const { blackList, ...settings } = await readSettings([
      ...names,
      "blackList",
    ]);
    return {
      settings,
      matchedBlacklist: new BlackList(blackList).match(pageUrl),
      ticket,
    };
  }

  private async refreshBlacklist(): Promise<void> {
    const { matchedBlacklist, ticket } = await this.read([]);
    this.deps.keyboardHandler.updateBlacklist(matchedBlacklist, ticket);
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
      signal.throwIfAborted();
      /* WHY: a session may be running, or have started while storage was
         being read (a check before the read is not enough). Blacklisting
         the site, or switching to a storage area whose blacklist matches (no
         `blackList` key changes then), must end it now, while the other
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
