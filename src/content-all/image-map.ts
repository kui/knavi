import { traverseParent } from "../dom/elements";
import { isDocumentOrShadowRoot } from "../dom/shadow-roots";
import { filter, first } from "../lib/iters";
import { intersection } from "../dom/rects";

export function imagesOfArea(element: HTMLAreaElement): Element[] {
  const map = first(
    filter(traverseParent(element), (e) => e instanceof HTMLMapElement),
  );
  if (!(map instanceof HTMLMapElement)) return [];
  const root = map.getRootNode();
  if (!isDocumentOrShadowRoot(root)) return [];
  const keys = mapKeys(map).filter((key) => findMap(root, key) === map);
  return [...root.querySelectorAll("img[usemap]")].filter((img) =>
    keys.includes(hashName(img.getAttribute("usemap") ?? "")),
  );
}

function hashName(reference: string): string {
  const hash = reference.indexOf("#");
  return hash < 0 ? "" : reference.slice(hash + 1);
}

// WHY: Chromium drops one leading "#" from the name but not from the id, though HTML compares the name as written.
function mapKeys(map: HTMLMapElement): string[] {
  return [map.name.replace(/^#/, ""), map.id].filter((key) => key !== "");
}

function findMap(
  root: Document | ShadowRoot,
  key: string,
): Element | undefined {
  return [...root.querySelectorAll("map")].find(
    // WHY: an SVG <map> also matches the selector, but has no name property and is not an image map.
    (map) => map instanceof HTMLMapElement && mapKeys(map).includes(key),
  );
}

// WHY: the warnings below print `area`, so pass the <area> itself to tell which element is wrong.
type AreaGeometry = Pick<HTMLAreaElement, "shape" | "coords">;

export function getAreaRects(
  area: AreaGeometry,
  imgRect: RectJSON<"element-border", "layout-viewport">,
): RectJSON<"element-border", "layout-viewport">[] {
  // WHY: an area is clickable only on its image; sampling points beyond it could miss the image and drop the hint.
  return shapeRects(area, imgRect).flatMap(
    (rect) => intersection("element-border", rect, imgRect) ?? [],
  );
}

function invalidCoords(area: AreaGeometry): [] {
  console.warn("Invalid coords", area);
  return [];
}

function parseHtmlFloatList(list: string): number[] {
  return list
    .split(/[\t\n\f\r ,;]+/)
    .filter((item) => item !== "")
    .map((item) => {
      const n = Number.parseFloat(item.replace(/^[^\d.-]+/, ""));
      return Number.isFinite(n) ? n : 0;
    });
}

function shapeRects(
  area: AreaGeometry,
  imgRect: RectJSON<"element-border", "layout-viewport">,
): RectJSON<"element-border", "layout-viewport">[] {
  const shape = area.shape.toLowerCase();
  if (shape === "default") return [imgRect];

  const coords = parseHtmlFloatList(area.coords);

  if (shape === "circle" || shape === "circ") {
    const [x, y, r] = coords;
    if (x === undefined || y === undefined || r === undefined || r < 0)
      return invalidCoords(area);
    // WHY: the inscribed square, not the bounding one, so that all of the rect is on the circle.
    const d = r / Math.sqrt(2);
    return [
      {
        type: "element-border",
        origin: "layout-viewport",
        x: x - d + imgRect.x,
        y: y - d + imgRect.y,
        width: 2 * d,
        height: 2 * d,
      },
    ];
  }
  if (shape === "poly" || shape === "polygon") {
    if (coords.length < 6) return invalidCoords(area);
    const paired = coords.slice(0, coords.length - (coords.length % 2));
    const xs = paired.filter((_, i) => i % 2 === 0);
    const ys = paired.filter((_, i) => i % 2 === 1);
    const top = Math.min(...ys) + imgRect.y;
    const bottom = Math.max(...ys) + imgRect.y;
    const left = Math.min(...xs) + imgRect.x;
    const right = Math.max(...xs) + imgRect.x;
    return [
      {
        type: "element-border",
        origin: "layout-viewport",
        x: left,
        y: top,
        width: right - left,
        height: bottom - top,
      },
    ];
  }

  const [x1, y1, x2, y2] = coords;
  if (
    x1 === undefined ||
    y1 === undefined ||
    x2 === undefined ||
    y2 === undefined
  )
    return invalidCoords(area);
  return [
    {
      type: "element-border",
      origin: "layout-viewport",
      x: x1 + imgRect.x,
      y: y1 + imgRect.y,
      width: x2 - x1,
      height: y2 - y1,
    },
  ];
}
