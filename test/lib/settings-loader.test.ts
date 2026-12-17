import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { itemAt } from "../../src/lib/arrays";
import { SettingsLoader } from "../../src/lib/settings-loader";

interface TestSettings {
  hints: string;
}
const settings = (hints: string): TestSettings => ({ hints });

interface Deferred {
  resolve(s: TestSettings): void;
  reject(e: Error): void;
}

function deferredLoader() {
  const pending: Deferred[] = [];
  const applied: string[] = [];
  const loader = new SettingsLoader(
    () =>
      new Promise<TestSettings>(
        (resolve, reject) => void pending.push({ resolve, reject }),
      ),
    (s) => applied.push(s.hints),
  );
  return { loader, pending, applied };
}

void describe("SettingsLoader", () => {
  void it("does not let an older load overwrite a newer applied one", async () => {
    const { loader, pending, applied } = deferredLoader();
    const first = loader.load();
    const second = loader.load();
    itemAt(pending, 1).resolve(settings("new"));
    await second;
    itemAt(pending, 0).resolve(settings("old"));
    await first;
    assert.deepEqual(applied, ["new"]);
  });

  void it("applies an older load that succeeds when the newer one fails", async () => {
    const { loader, pending, applied } = deferredLoader();
    const first = loader.load();
    const second = loader.load();
    itemAt(pending, 1).reject(new Error("read failed"));
    await assert.rejects(second, /read failed/);
    itemAt(pending, 0).resolve(settings("old"));
    await first;
    assert.deepEqual(applied, ["old"]);
  });

  void it("applies each load when they do not overlap", async () => {
    const { loader, pending, applied } = deferredLoader();
    const first = loader.load();
    itemAt(pending, 0).resolve(settings("a"));
    await first;
    const second = loader.load();
    itemAt(pending, 1).resolve(settings("b"));
    await second;
    assert.deepEqual(applied, ["a", "b"]);
  });

  void it("drops a load whose beforeApply finishes after a newer load applied", async () => {
    const { loader, pending, applied } = deferredLoader();
    let release!: () => void;
    const first = loader.load(
      () => new Promise<void>((resolve) => void (release = resolve)),
    );
    itemAt(pending, 0).resolve(settings("old"));
    const second = loader.load();
    itemAt(pending, 1).resolve(settings("new"));
    await second;
    release();
    await first;
    assert.deepEqual(applied, ["new"]);
  });

  void it("applies nothing when beforeApply rejects", async () => {
    const { loader, pending, applied } = deferredLoader();
    const load = loader.load(() => Promise.reject(new Error("aborted")));
    itemAt(pending, 0).resolve(settings("a"));
    await assert.rejects(load, /aborted/);
    assert.deepEqual(applied, []);
  });
});
