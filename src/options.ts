import * as storageForm from "storage-form";
import * as keyInput from "key-input-elements";
import settings from "./lib/settings";
import { waitUntil } from "./dom/animations";
import { printError } from "./lib/errors";
import { KEY_LABELS, computeKeyConflicts } from "./lib/key-conflicts";
import { invalidPatterns } from "./lib/blacklist";
import { ignoredParts } from "./lib/additional-selectors";
import {
  ACTIONS,
  ACTION_IDS,
  formatDisabledActions,
  parseDisabledActions,
} from "./lib/actions";

async function init() {
  await waitUntil(() => Boolean(document.body));

  const body = document.body;
  await settings.getStorage();

  storageForm.register();
  keyInput.register();
  registerKnaviStorageUsage();

  initRestoreButton(body);
  initValuesetButton(body);
  initKeyConflictValidation(body);
  initPatternValidation(body);
  initActionToggles(body);
}

/* WHY: storage-form stores one string per control name, so the checkboxes
   have no name and keep the hidden `disabledActions` output in sync instead. */
function initActionToggles(body: HTMLElement) {
  const output = body.querySelector<HTMLOutputElement>("#disabled-actions");
  const list = body.querySelector<HTMLUListElement>("#action-toggles");
  if (!output || !list) return;

  const checkboxes = ACTION_IDS.map((id) => {
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.value = id;
    const label = document.createElement("label");
    label.append(checkbox, ` ${ACTIONS[id].long}`);
    const li = document.createElement("li");
    li.append(label);
    list.append(li);
    return { id, checkbox };
  });

  const render = () => {
    const disabled = parseDisabledActions(output.value);
    for (const { id, checkbox } of checkboxes)
      checkbox.checked = !disabled.has(id);
  };
  output.addEventListener("change", render);
  list.addEventListener("change", () => {
    output.value = formatDisabledActions(
      new Set(checkboxes.filter((c) => !c.checkbox.checked).map((c) => c.id)),
    );
    dispatchChangeEvent(output);
  });
  render();
}

/* WHY: invalid patterns are only reported, not kept out of storage: each
   setting is saved as one text, so rejecting it would also drop the user's
   edits to every valid entry, and BlackList and AdditionalSelectors skip
   invalid patterns. */
function initInvalidPatternList(
  textarea: HTMLTextAreaElement,
  summary: HTMLElement,
  heading: string,
  itemsOf: (text: string) => string[],
) {
  let shown: string[] = [];
  const validate = () => {
    const items = itemsOf(textarea.value);
    /* WHY: the summary is a live region; rebuilding it on every keystroke
       would make screen readers read the whole list again. */
    if (
      items.length === shown.length &&
      items.every((item, i) => item === shown[i])
    )
      return;
    shown = items;
    summary.replaceChildren();
    summary.hidden = items.length === 0;
    if (items.length === 0) return;

    const title = document.createElement("strong");
    title.textContent = heading;
    const ul = document.createElement("ul");
    for (const item of items) {
      const li = document.createElement("li");
      li.textContent = item;
      ul.appendChild(li);
    }
    summary.append(title, ul);
  };

  textarea.addEventListener("input", validate);
  textarea.addEventListener("change", validate);
  validate();
}

function initPatternValidation(body: HTMLElement) {
  const blackList = body.querySelector<HTMLTextAreaElement>("#blackList");
  const blackListErrors = body.querySelector<HTMLElement>("#blacklist-errors");
  if (blackList && blackListErrors)
    initInvalidPatternList(
      blackList,
      blackListErrors,
      "These lines are not valid patterns and are ignored:",
      (text) =>
        invalidPatterns(text).map(
          ({ line, pattern, reason }) => `Line ${line}: ${pattern} (${reason})`,
        ),
    );

  const selectors = body.querySelector<HTMLTextAreaElement>(
    "#additional-selectors",
  );
  const selectorsErrors = body.querySelector<HTMLElement>(
    "#additional-selectors-errors",
  );
  if (selectors && selectorsErrors)
    initInvalidPatternList(
      selectors,
      selectorsErrors,
      "Some Additional Selectors are ignored:",
      ignoredParts,
    );
}

function initKeyConflictValidation(body: HTMLElement) {
  const inputs = new Map<string, HTMLInputElement>();
  for (const name of Object.keys(KEY_LABELS)) {
    const el = body.querySelector<HTMLInputElement>(`[name="${name}"]`);
    if (el) inputs.set(name, el);
  }
  const summary = document.querySelector<HTMLElement>("#key-conflicts");

  const validate = () => {
    const values: Record<string, string> = {};
    for (const [name, el] of inputs) values[name] = el.value;
    const { messages, invalid, hintsError, patternErrors } =
      computeKeyConflicts(values);

    for (const [name, el] of inputs) {
      const ownError = name === "hints" ? hintsError : patternErrors.get(name);
      el.setCustomValidity(
        ownError ??
          (invalid.has(name) ? "This key conflicts with another setting." : ""),
      );
    }

    if (summary) renderSummary(summary, messages);
  };

  const renderSummary = (summary: HTMLElement, messages: string[]) => {
    summary.replaceChildren();
    summary.hidden = messages.length === 0;
    if (messages.length === 0) return;

    const title = document.createElement("strong");
    title.textContent =
      "Key configuration problems (the settings concerned are not saved until resolved):";
    const ul = document.createElement("ul");
    for (const msg of messages) {
      const li = document.createElement("li");
      li.textContent = msg;
      ul.appendChild(li);
    }
    summary.append(title, ul);
  };

  /* WHY: storage-form decides whether to store an edit after the event
     propagates, so setting the validity on bubbling keeps invalid values out
     of storage. */
  body.addEventListener("input", validate);
  body.addEventListener("change", validate);
  validate();
}

interface ValueContaienrElement extends HTMLElement {
  name: string;
  value: string;
}

function isValueContainer(element: unknown): element is ValueContaienrElement {
  return Boolean(
    element &&
    typeof element === "object" &&
    "name" in element &&
    "value" in element,
  );
}

function initRestoreButton(body: HTMLElement) {
  for (const element of body.querySelectorAll("[data-restore-target]")) {
    if (!(element instanceof HTMLElement)) continue;
    console.log("restore button: ", element);
    element.addEventListener("click", () => {
      (async () => {
        const targetSelector = element.dataset.restoreTarget;
        if (!targetSelector) return;
        const defaultSettingValues = await settings.defaults();
        for (const target of document.querySelectorAll<HTMLElement>(
          targetSelector,
        )) {
          console.log("restore: ", target);
          if (!isValueContainer(target)) {
            console.warn("unknown element: ", target);
          } else if (!(target as HTMLInputElement).name) {
            throw new Error("name is not specified");
          } else if (target.name in defaultSettingValues) {
            target.value = defaultSettingValues[target.name as keyof Settings];
            dispatchChangeEvent(target);
          } else {
            throw new Error(`unknown setting name: ${target.name}`);
          }
        }
      })().catch(printError);
    });
  }
}

/**
 * Sets the target input(s) selected by `data-valueset-target` to a value:
 *   - `data-valueset-default` (boolean): the input's default value, or
 *   - `data-valueset="<literal>"`: a fixed value (e.g. "" to disable a key).
 * The button is disabled while every target already holds that value, since
 * clicking it would be a no-op.
 */
function initValuesetButton(body: HTMLElement) {
  for (const element of body.querySelectorAll("[data-valueset-target]")) {
    if (!(element instanceof HTMLButtonElement)) continue;
    console.log("valueset button: ", element);
    const targetSelector = element.dataset.valuesetTarget;
    if (!targetSelector) continue;
    const literal = element.dataset.valueset ?? "";
    const valueFor = (target: HTMLInputElement) =>
      element.hasAttribute("data-valueset-default")
        ? target.defaultValue
        : literal;

    element.addEventListener("click", () => {
      for (const target of document.querySelectorAll<HTMLInputElement>(
        targetSelector,
      )) {
        console.log("valueset: ", target, valueFor(target));
        target.value = valueFor(target);
        dispatchChangeEvent(target);
      }
    });

    const syncDisabled = () => {
      const targets =
        document.querySelectorAll<HTMLInputElement>(targetSelector);
      element.disabled =
        targets.length > 0 &&
        [...targets].every((t) => t.value === valueFor(t));
    };
    body.addEventListener("input", syncDisabled);
    body.addEventListener("change", syncDisabled);
    syncDisabled();
  }
}

const knaviStorageUsageTemplate = document.querySelector<HTMLTemplateElement>(
  "#knavi-storage-usage-template",
)!;
if (!knaviStorageUsageTemplate) {
  throw new Error("knavi-storage-usage-template is not found");
}

interface AreaHandlerElement extends HTMLElement {
  name: string;
  areaHandler: unknown;
}

class KnaviStorageUsageElement extends HTMLElement {
  constructor() {
    super();
    const template = knaviStorageUsageTemplate.content.cloneNode(true);
    if (!(template instanceof DocumentFragment))
      throw new Error("unexpected template type");
    this.attachShadow({ mode: "open" });
    if (!this.shadowRoot) throw new Error("unexpected null");
    this.shadowRoot.appendChild(template);
  }

  connectedCallback() {
    const name = this.getAttribute("name");
    if (name) {
      if (!this.shadowRoot) throw new Error("unexpected null");
      for (const element of this.shadowRoot.querySelectorAll("*")) {
        if (!("areaHandler" in element)) continue;
        (element as AreaHandlerElement).name = name;
      }
    }
  }
}

function registerKnaviStorageUsage() {
  customElements.define("knavi-storage-usage", KnaviStorageUsageElement);
}

function dispatchChangeEvent(element: HTMLElement) {
  element.dispatchEvent(new Event("change", { bubbles: true }));
}

init().catch(printError);
