import { Coordinates, Rect } from "../dom/rects";

export const layout = {
  offsets(): Coordinates<"layout-viewport", "initial-containing-block"> {
    return new Coordinates({
      type: "layout-viewport",
      origin: "initial-containing-block",
      y: scrollY,
      x: scrollX,
    });
  },
  sizes(): Sizes {
    const documentElement = document.documentElement;
    return {
      height: documentElement.clientHeight,
      width: documentElement.clientWidth,
    };
  },
  rect(): Rect<"layout-viewport", "initial-containing-block"> {
    const { type, origin, x, y } = this.offsets();
    return new Rect({ type, origin, x, y, ...this.sizes() });
  },
};
