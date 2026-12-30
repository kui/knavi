/* WHY: a control in a <form> replaces the form's DOM property of the same name
   (`<input name="parentNode">`), and detection reads every element of the page. */

/**
 * `node` with the DOM properties of `HTMLElement` even if it is a `<form>` whose
 * controls replace some of them. Only read a property from the result: for a
 * form it is not the element itself.
 */
export function pristine<N extends EventTarget>(node: N): N {
  return isForm(node) ? new Proxy<N>(node, PRISTINE_FORM) : node;
}

export function isForm(node: EventTarget & { [Symbol.toStringTag]?: string }) {
  // WHY: `instanceof` is false for a form the page moved here from another frame, and `localName` can be replaced.
  return node[Symbol.toStringTag] === "HTMLFormElement";
}

const PRISTINE_FORM: ProxyHandler<EventTarget> = {
  get(form, name): unknown {
    const value: unknown = Reflect.get(HTMLElement.prototype, name, form);
    return typeof value === "function" ? value.bind(form) : value;
  },
};
