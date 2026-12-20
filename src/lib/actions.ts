/**
 * The built-in actions, in the order their handlers are tried. The ids are
 * stored in the `disabledActions` setting, so do not rename them.
 */
export const ACTIONS = {
  blur: { short: "Blur", long: "Blur the active element" },
  "focus-iframe": { short: "Focus iframe", long: "Focus the <iframe> element" },
  "click-input": { short: "Click", long: "Click the <input> element" },
  "focus-input": {
    short: "Focus",
    long: "Focus the <input> element with picker",
  },
  "open-details": { short: "Open", long: "Open the <details> element" },
  "close-details": { short: "Close", long: "Close the <details> element" },
  "focus-select": { short: "Focus", long: "Focus the <select> element" },
  click: {
    short: "Click",
    long: "Click anchor, button or other clickable elements",
  },
  "click-heuristic": {
    short: "Click?",
    long: "Click some elements which are not clickable but looks clickable (e.g. it is styled with 'cursor: pointer')",
  },
  edit: { short: "Edit", long: "Focus the editable element" },
  "focus-tabindex": {
    short: "Focus",
    long: "Focus the 'tabindex'-ed element",
  },
  scroll: { short: "Scroll", long: "Focus the scrollable element" },
} as const satisfies Record<string, Required<ActionDescriptions>>;

export type ActionId = keyof typeof ACTIONS;

export const ACTION_IDS = Object.keys(ACTIONS).filter(isActionId);

function isActionId(id: string): id is ActionId {
  return Object.hasOwn(ACTIONS, id);
}

/** Parses the `disabledActions` setting, ignoring unknown ids. */
export function parseDisabledActions(value: string): Set<ActionId> {
  return new Set(value.split(/\s+/).filter(isActionId));
}

/** Formats ids for the `disabledActions` setting, in {@link ACTION_IDS} order. */
export function formatDisabledActions(ids: ReadonlySet<ActionId>): string {
  return ACTION_IDS.filter((id) => ids.has(id)).join(" ");
}
