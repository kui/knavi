import { isHtmlInputElement, isHtmlLabelElement } from "./node-guards";
import { pristine } from "./pristine";

/* WHY: clicking anywhere in a label activates its control, so hint detection
 * treats a label as part of its control. Most rules apply this to every
 * labelable element, because they act when the control is visible or already
 * has a hint, where a click on the label that only focuses the control still
 * does what the user expects. Drawing a hidden control's hint at its labels is
 * narrower (see `labelsForHiddenControl()`): when the control cannot be seen,
 * a click that only focuses it looks like nothing happened. */

export function labelsOf(element: Element): HTMLLabelElement[] {
  const { labels } = pristine(element) as Partial<HTMLInputElement>;
  return labels ? [...labels] : [];
}

export function isLabelOf(element: Element, control: Element): boolean {
  return isHtmlLabelElement(element) && element.control === control;
}

/**
 * The labels a hint for `element` may be drawn at while `element` itself is
 * hidden (e.g. a custom checkbox that hides the <input> and draws the box in
 * its <label>): those of a checkbox or radio, whose state a click on the label
 * changes; none for other controls, which only take focus (e.g. a <select>
 * replaced by a custom widget).
 */
export function labelsForHiddenControl(element: Element): HTMLLabelElement[] {
  return isCheckboxOrRadio(element) ? labelsOf(element) : [];
}

export function isCheckboxOrRadio(element: Element): boolean {
  return (
    isHtmlInputElement(element) &&
    (element.type === "checkbox" || element.type === "radio")
  );
}
