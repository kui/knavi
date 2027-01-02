import type { Page } from "@playwright/test";
import { loadModule } from "./harness";

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * The rects `RectDetector` finds for the element, relative to `viewport`,
 * which defaults to the whole window. `scale` is how large the document is
 * drawn, as a scaled iframe draws its content.
 */
export async function detect(
  page: Page,
  selector: string,
  viewport?: Box,
  scale?: { scaleX: number; scaleY: number },
): Promise<Box[]> {
  const modules = {
    rectDetector: await loadModule(page, "content-all/rect-detector"),
    elements: await loadModule(page, "dom/elements"),
    cache: await loadModule(page, "lib/cache"),
  };
  return page.locator(selector).evaluate(
    async (element, { rectDetector, elements, cache, area, drawnAt }) => {
      const detector = new rectDetector.RectDetector(
        {
          type: "actual-viewport",
          origin: "layout-viewport",
          ...(area ?? { x: 0, y: 0, width: innerWidth, height: innerHeight }),
        },
        new cache.CachedFetcher(elements.getClientRects),
        new cache.CachedFetcher(elements.computedStyleMapOf),
        drawnAt,
      );
      const [rects = []] = await detector.detectAll([element]);
      return rects.map(({ x, y, width, height }) => ({ x, y, width, height }));
    },
    { ...modules, area: viewport, drawnAt: scale },
  );
}
