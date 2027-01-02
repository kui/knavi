import type { JSHandle, Page } from "@playwright/test";
import { build } from "esbuild";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type * as ActionHandlersModule from "../../src/content-all/action-handlers";
import type * as ClipperModule from "../../src/content-all/clipper";
import type * as ContainerFoldModule from "../../src/content-all/container-fold";
import type * as HintDedupeModule from "../../src/content-all/hint-dedupe";
import type * as HitTesterModule from "../../src/content-all/hit-tester";
import type * as RectDetectorModule from "../../src/content-all/rect-detector";
import type * as ViewportsModule from "../../src/content-root/viewports";
import type * as ContainmentModule from "../../src/dom/containment";
import type * as ElementsModule from "../../src/dom/elements";
import type * as LabelsModule from "../../src/dom/labels";
import type * as ShadowRootsModule from "../../src/dom/shadow-roots";
import { itemAt } from "../../src/lib/arrays";
import type * as CacheModule from "../../src/lib/cache";

/** The modules under `src/` that tests load, by path without the extension. */
interface Modules {
  "content-all/action-handlers": typeof ActionHandlersModule;
  "content-all/clipper": typeof ClipperModule;
  "content-all/container-fold": typeof ContainerFoldModule;
  "content-all/hint-dedupe": typeof HintDedupeModule;
  "content-all/hit-tester": typeof HitTesterModule;
  "content-all/rect-detector": typeof RectDetectorModule;
  "content-root/viewports": typeof ViewportsModule;
  "dom/containment": typeof ContainmentModule;
  "dom/elements": typeof ElementsModule;
  "dom/labels": typeof LabelsModule;
  "dom/shadow-roots": typeof ShadowRootsModule;
  "lib/cache": typeof CacheModule;
}

const SRC = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../src",
);

const bundles = new Map<keyof Modules, Promise<string>>();

function bundle(name: keyof Modules): Promise<string> {
  let code = bundles.get(name);
  if (!code) {
    code = bundleIife(name);
    bundles.set(name, code);
  }
  return code;
}

/** Bundles `src/<name>.ts` into an expression that evaluates to its exports. */
async function bundleIife(name: keyof Modules): Promise<string> {
  const { outputFiles } = await build({
    entryPoints: [path.join(SRC, `${name}.ts`)],
    bundle: true,
    write: false,
    format: "iife",
    globalName: "exported",
    // WHY: same as scripts/build.ts, so that the tests run the code that ships.
    target: "chrome128",
    tsconfig: path.join(SRC, "tsconfig.content-all.json"),
  });
  return `(() => { ${itemAt(outputFiles, 0).text}\nreturn exported; })()`;
}

/**
 * Evaluates `src/<name>.ts` in the document `page` shows now and returns a
 * handle to its exports, to pass to `evaluate()`. Call it after `goto()` or
 * `setContent()`.
 */
export async function loadModule<Name extends keyof Modules>(
  page: Page,
  name: Name,
): Promise<JSHandle<Modules[Name]>> {
  // WHY: a page without the extension has no chrome.dom. Closed shadow roots look absent here, so test them in test/e2e/.
  await page.evaluate(() => {
    const dom = { openOrClosedShadowRoot: (e: Element) => e.shadowRoot };
    Object.assign(globalThis, { chrome: { dom } });
  });
  return page.evaluateHandle<Modules[Name]>(await bundle(name));
}
