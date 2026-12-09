/**
 * A label stands in for its control: clicking anywhere in a label activates
 * the control, so hint detection treats the label as part of the control.
 *
 * Most rules apply this to every labelable element, because they act when the
 * control itself is visible or already has a hint: there, a click on the label
 * that only focuses the control still does what the user expects (see
 * `labelsOf()` and `isLabelOf()`).
 *
 * Drawing a hint at the label of a hidden control is narrower (see
 * `isToggledByLabel()`): when the control cannot be seen, a click that only
 * focuses it looks like nothing happened.
 */

/** The labels whose click activates `element`; none if it is not labelable. */
export function labelsOf(element: Element): HTMLLabelElement[] {
  const { labels } = element as Partial<HTMLInputElement>;
  return labels ? [...labels] : [];
}

/** Whether `element` is a label whose click activates `control`. */
export function isLabelOf(element: Element, control: Element): boolean {
  return element instanceof HTMLLabelElement && element.control === control;
}

/**
 * Whether clicking the element's label changes its state, so a hint drawn at
 * the label does something even when the element itself is hidden (e.g. a
 * custom checkbox that hides the <input> and draws the box in its <label>).
 * Other controls only take focus, which does nothing visible while they are
 * hidden (e.g. a <select> replaced by a custom widget).
 */
export function isToggledByLabel(element: Element): boolean {
  return (
    element instanceof HTMLInputElement &&
    (element.type === "checkbox" || element.type === "radio")
  );
}
