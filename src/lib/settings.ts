import { readActiveArea } from "./settings-change";
import { READABLE_DEFAULTS } from "./settings-reader";

const DEFAULT_ADDITIONAL_SELECTORS = `{
  // Example 1
  "https://example.com/*/foo/*": [
    ".some-of",
    "#additional-css-selector",
  ],
  // Example 2
  "http://example.com/*": "you-can-use-just-one-string",

  // Tumblr
  "https://www.tumblr.com/dashboard*": [
    // Reaction buttons in tumblr dashbord
    ".note_link_current",
  ],
}`;

const DEFAULT_SETTINGS: Settings = {
  ...READABLE_DEFAULTS,
  css: "", // WHY: loaded lazily from an external file (default-style.css).
  additionalSelectors: DEFAULT_ADDITIONAL_SELECTORS,
};

export function isSettingName(name: string): name is keyof Settings {
  return Object.hasOwn(DEFAULT_SETTINGS, name);
}

const SETTINGS_KEYS = Object.keys(DEFAULT_SETTINGS).filter(isSettingName);

// WHY: storage can hold null for a key even though the types say it cannot.
function isStored<T>(value: T | null | undefined): value is T {
  return value !== undefined && value !== null;
}

class Storage {
  storage: chrome.storage.StorageArea;
  constructor(storage: chrome.storage.StorageArea) {
    this.storage = storage;
  }

  async backfillDefaults() {
    const current = await this.storage.get<Partial<Settings>>(SETTINGS_KEYS);
    const defaults: Partial<Settings> = {};
    for (const name of SETTINGS_KEYS) {
      if (isStored(current[name])) continue;
      if (name === "css") {
        defaults.css = await fetchCss();
      } else {
        defaults[name] = DEFAULT_SETTINGS[name];
      }
    }

    if (Object.keys(defaults).length === 0) return;

    /* WHY: re-read right before writing and drop any key that gained a value
       while we were computing defaults (the slow `fetchCss` in particular).
       This read-modify-write is not atomic, so a settings write landing right
       after install would otherwise be clobbered by our default. */
    const keys = Object.keys(defaults).filter(isSettingName);
    const recheck = await this.storage.get<Partial<Settings>>(keys);
    const unset: Partial<Settings> = {};
    for (const key of keys) {
      if (!isStored(recheck[key])) unset[key] = defaults[key];
    }

    if (Object.keys(unset).length > 0) {
      console.debug("Backfill settings to default values", unset);
      await this.set(unset);
    }
  }

  getRaw<K extends keyof Settings>(
    names: K[],
  ): Promise<Partial<Pick<Settings, K>>> {
    return this.storage.get<Partial<Pick<Settings, K>>>(names);
  }

  /**
   * WHY: substitutes the default value for any key still missing in storage
   * so reads stay correct even before the onInstalled back-fill has run
   * (e.g. right after a fresh install). Read-only, so no read-modify-write race.
   */
  async withDefaults<K extends keyof Settings>(
    current: Partial<Pick<Settings, K>>,
    names: K[],
  ): Promise<Pick<Settings, K>> {
    const result: Partial<Pick<Settings, K>> = {};
    for (const name of names) {
      const value = current[name];
      if (isStored(value)) {
        result[name] = value;
      } else if (name === "css") {
        result[name] = await fetchCss();
      } else {
        result[name] = DEFAULT_SETTINGS[name];
      }
    }
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- WHY: TypeScript cannot see that the loop sets every name.
    return result as Pick<Settings, K>;
  }

  async get<K extends keyof Settings>(names: K[]): Promise<Pick<Settings, K>> {
    return this.withDefaults(await this.getRaw(names), names);
  }

  async getSingle<K extends keyof Settings>(name: K): Promise<Settings[K]> {
    return (await this.get([name]))[name];
  }

  async set(items: Partial<Settings>) {
    await this.storage.set(items);
  }

  async setSingle<K extends keyof Settings>(name: K, value: Settings[K]) {
    await this.set({ [name]: value });
  }
}

const sync = new Storage(chrome.storage.sync);
const local = new Storage(chrome.storage.local);

let storage: Promise<Storage> | null = null;

export default {
  /**
   * Resolves the active storage area (sync vs local) and memoizes it. Pass
   * `force` to re-resolve after the area may have changed.
   */
  getStorage(force = false): Promise<Storage> {
    if (storage && !force) return storage;
    /* WHY: memoizes the promise, not the area, so a resolution started before a
       switch and finishing after a forced one cannot put the old area back. */
    const resolving = this.resolveStorage();
    storage = resolving;
    resolving.catch(() => {
      if (storage === resolving) storage = null;
    });
    return resolving;
  },
  /** Resolves the active storage area without reading or updating the memo. */
  async resolveStorage(): Promise<Storage> {
    return (await isLocal()) ? local : sync;
  },
  /**
   * WHY: run only from the onInstalled handler, never on ordinary startup —
   * this read-modify-write is non-atomic and could clobber a concurrent
   * settings write. Writes default values for any missing keys.
   */
  async backfillDefaults(): Promise<void> {
    const s = await this.getStorage();
    await s.backfillDefaults();
  },
  async defaults(): Promise<Settings> {
    return {
      ...DEFAULT_SETTINGS,
      css: await fetchCss(),
    };
  },
};

async function fetchCss() {
  const r = await fetch(chrome.runtime.getURL("default-style.css"));
  return r.text();
}

async function isLocal() {
  return (await readActiveArea()) === "local";
}
