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
    const documentElement = document.documentElement;
    return {
      height: documentElement.clientHeight,
      width: documentElement.clientWidth,
    };
  },
  rect(): RectJSON<"layout-viewport", "initial-containing-block"> {
    return { ...this.offsets(), ...this.sizes() };
  },
};
