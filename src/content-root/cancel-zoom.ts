// WHY: client rects include the CSS zoom of <html> and <body>, which would apply twice to a child of <body>.
export function cancelZoom(element: HTMLElement) {
  element.style.zoom = "1";
  element.style.zoom = String(1 / element.currentCSSZoom);
}
