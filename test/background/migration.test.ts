import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  onInstalled,
  type StorageHandle,
} from "../../src/background/migration";

function makeSettings(css: string | null) {
  let stored = css;
  let backfilled = false;
  let writes = 0;
  const storage: StorageHandle = {
    getSingle: (key: "css") => {
      assert.equal(key, "css");
      return Promise.resolve(stored);
    },
    setSingle: (key: "css", value: string) => {
      assert.equal(key, "css");
      stored = value;
      writes++;
      return Promise.resolve();
    },
  };
  return {
    settings: {
      getStorage: () => Promise.resolve(storage),
      backfillDefaults: () => {
        backfilled = true;
        return Promise.resolve();
      },
    },
    getStored: () => stored,
    wasBackfilled: () => backfilled,
    getWrites: () => writes,
  };
}

void describe("onInstalled", () => {
  void test("backfills and applies both migrations when upgrading from v3.x", async () => {
    const { settings, getStored, wasBackfilled } = makeSettings(
      ".hint { color: red; }",
    );
    await onInstalled({ reason: "update", previousVersion: "3.2.0" }, settings);

    assert.ok(wasBackfilled());
    assert.ok(getStored()!.includes(":host::backdrop"));
    assert.ok(getStored()!.includes("data-cycle-key"));
  });

  void test("backfills on fresh install without migrating", async () => {
    const { settings, getStored, wasBackfilled } = makeSettings(".hint {}");
    await onInstalled({ reason: "install" }, settings);

    assert.ok(wasBackfilled());
    assert.equal(getStored(), ".hint {}");
  });

  void test("backfills and applies 4.2.0 migration when updating from v4.0.0", async () => {
    const { settings, getStored, wasBackfilled } = makeSettings(".hint {}");
    await onInstalled({ reason: "update", previousVersion: "4.0.0" }, settings);

    assert.ok(wasBackfilled());
    assert.ok(!getStored()!.includes(":host::backdrop"));
    assert.ok(getStored()!.includes("data-cycle-key"));
  });

  void test("backfills but skips all migrations when updating from v4.2.0", async () => {
    const { settings, getStored, wasBackfilled } = makeSettings(".hint {}");
    await onInstalled({ reason: "update", previousVersion: "4.2.0" }, settings);

    assert.ok(wasBackfilled());
    assert.equal(getStored(), ".hint {}");
  });

  void test("backfills but skips migration when previousVersion is absent", async () => {
    const { settings, getStored, wasBackfilled } = makeSettings(".hint {}");
    await onInstalled({ reason: "update" }, settings);

    assert.ok(wasBackfilled());
    assert.equal(getStored(), ".hint {}");
  });

  void test("4.2.0 migration is idempotent (skips when data-cycle-key already present)", async () => {
    const original = ".hint::before { content: attr(data-cycle-key); }";
    const { settings, getStored } = makeSettings(original);
    await onInstalled({ reason: "update", previousVersion: "4.1.0" }, settings);
    assert.equal(getStored(), original);
  });

  void test("prepends the 4.2.0 cycle-badge rules above the user's css", async () => {
    const { settings, getStored } = makeSettings(".hint { color: red; }");
    await onInstalled({ reason: "update", previousVersion: "4.1.0" }, settings);

    const css = getStored()!;
    assert.ok(
      css.startsWith(
        "/* Added automatically on migration to v4.2.0. You can remove this if not needed. */\n.hint::before {",
      ),
    );
    assert.ok(css.endsWith("}\n\n.hint { color: red; }"));
    assert.ok(
      css.includes('.hint[data-state="hit"][data-cycle-key]::before {'),
    );
  });

  void test("puts the 4.0.0 backdrop rule under the 4.2.0 rules when upgrading from v3.x", async () => {
    const { settings, getStored } = makeSettings(".hint {}");
    await onInstalled({ reason: "update", previousVersion: "3.9.9" }, settings);

    const css = getStored()!;
    const backdrop =
      "/* Added automatically on migration to v4.0.0. You can remove this if not needed. */\n:host::backdrop { background-color: transparent !important; }\n\n.hint {}";
    assert.ok(css.endsWith(backdrop));
    assert.ok(css.startsWith("/* Added automatically on migration to v4.2.0."));
  });

  void test("4.0.0 migration is idempotent (skips when the backdrop rule is already present)", async () => {
    const original = ":host::backdrop { background: none; }";
    const { settings, getStored } = makeSettings(original);
    await onInstalled({ reason: "update", previousVersion: "3.0.0" }, settings);
    assert.ok(getStored()!.endsWith("\n\n" + original));
    assert.ok(!getStored()!.includes("migration to v4.0.0"));
  });

  void test("does not write css when it is unset", async () => {
    const { settings, getStored, getWrites } = makeSettings(null);
    await onInstalled({ reason: "update", previousVersion: "3.0.0" }, settings);
    assert.equal(getStored(), null);
    assert.equal(getWrites(), 0);
  });

  void test("migrates from 4.1.x but not from 4.10.0, 5.0.0 or 10.0.0", async () => {
    for (const [version, migrated] of [
      ["4.1.9", true],
      ["4.10.0", false],
      ["5.0.0", false],
      ["10.0.0", false],
    ] as const) {
      const { settings, getStored } = makeSettings(".hint {}");
      await onInstalled(
        { reason: "update", previousVersion: version },
        settings,
      );
      assert.equal(getStored() !== ".hint {}", migrated, version);
    }
  });
});
