export const layout = {
  offsets(): CoordinatesJSON<"layout-viewport", "initial-containing-block"> {
    return {
      type: "layout-viewport",
      origin: "initial-containing-block",
      y: scrollY,
      x: scrollX,
    };
  },
  sizes(): Sizes {
    // WHY: not document.scrollingElement, which is null in quirks mode when <body> itself scrolls.
    const element =
      document.compatMode === "BackCompat"
        ? document.body
        : document.documentElement;
    return { height: element.clientHeight, width: element.clientWidth };
  },
  rect(): RectJSON<"layout-viewport", "initial-containing-block"> {
    return { ...this.offsets(), ...this.sizes() };
  },
};
