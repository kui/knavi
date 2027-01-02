/* WHY: an element the page moved here from another frame, and what it leads to,
   keep that frame's classes, so `instanceof` is false for them. */

type Tagged = EventTarget & { [Symbol.toStringTag]?: string };

const SVG_NS = "http://www.w3.org/2000/svg";

export function isDocument(node: Node): node is Document {
  return node.nodeType === 9;
}

export function isDocumentOrShadowRoot(
  node: Node,
): node is Document | ShadowRoot {
  return "activeElement" in node;
}

export function isShadowRoot(node: Tagged): node is ShadowRoot {
  // WHY: a form can have controls named after any member, such as `host`.
  return node[Symbol.toStringTag] === "ShadowRoot";
}

export function isElement(target: EventTarget): target is Element {
  return "getAttribute" in target;
}

export function isHtmlElement(element: Element): element is HTMLElement {
  return "offsetWidth" in element;
}

export function isSvgElement(element: Element): element is SVGElement {
  return element.namespaceURI === SVG_NS;
}

export function isHtmlAreaElement(node: Tagged): node is HTMLAreaElement {
  return node[Symbol.toStringTag] === "HTMLAreaElement";
}

export function isHtmlDetailsElement(node: Tagged): node is HTMLDetailsElement {
  return node[Symbol.toStringTag] === "HTMLDetailsElement";
}

export function isHtmlIFrameElement(node: Tagged): node is HTMLIFrameElement {
  return node[Symbol.toStringTag] === "HTMLIFrameElement";
}

export function isHtmlInputElement(node: Tagged): node is HTMLInputElement {
  return node[Symbol.toStringTag] === "HTMLInputElement";
}

export function isHtmlLabelElement(node: Tagged): node is HTMLLabelElement {
  return node[Symbol.toStringTag] === "HTMLLabelElement";
}

export function isHtmlMapElement(node: Tagged): node is HTMLMapElement {
  return node[Symbol.toStringTag] === "HTMLMapElement";
}

export function isHtmlSelectElement(node: Tagged): node is HTMLSelectElement {
  return node[Symbol.toStringTag] === "HTMLSelectElement";
}

export function isHtmlTextAreaElement(
  node: Tagged,
): node is HTMLTextAreaElement {
  return node[Symbol.toStringTag] === "HTMLTextAreaElement";
}
