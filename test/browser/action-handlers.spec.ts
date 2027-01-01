import { expect, test, type Page } from "@playwright/test";
import { loadModule } from "./harness";

/** "plain", then the names of the methods that the handlers call on a form. */
const NAMES = [
  "plain",
  "addEventListener",
  "blur",
  "dispatchEvent",
  "focus",
  "hasAttribute",
  "removeAttribute",
  "setAttribute",
];

interface Result {
  action: string | undefined;
  events: string[];
  focused: boolean;
  tabindex: string | null;
  tabindexAfterBlur: string | null;
}

/**
 * Runs the action found for `form`, once for each name in {@link NAMES} given
 * to a control of the form.
 */
async function runActions(
  page: Page,
  { form, focusFirst = false }: { form: string; focusFirst?: boolean },
) {
  await page.setContent("<!doctype html><body>");
  const modules = {
    actions: await loadModule(page, "content-all/action-handlers"),
    cache: await loadModule(page, "lib/cache"),
    elements: await loadModule(page, "dom/elements"),
  };
  return page.evaluate(
    async ({ m, html, names, focusFirstToo }) => {
      const results = [];
      for (const name of names) {
        document.body.innerHTML = html.replace(
          "</form>",
          `<button name="${name}"></button></form>`,
        );
        const target = document.body.firstElementChild;
        if (!target) throw new Error("No form");
        // WHY: the control hides the form's own method of the same name.
        if (focusFirstToo) HTMLElement.prototype.focus.call(target);
        const events: string[] = [];
        for (const type of [
          "mouseover",
          "mousedown",
          "mouseup",
          "click",
          "focus",
          "blur",
        ])
          EventTarget.prototype.addEventListener.call(target, type, () => {
            events.push(type);
          });
        const styles = new m.cache.CachedFetcher(m.elements.computedStyleMapOf);
        const action = new m.actions.ActionFinder([], styles).find(target);
        try {
          await action?.handle({
            shiftKey: false,
            altKey: false,
            ctrlKey: false,
            metaKey: false,
          });
        } catch (e) {
          events.push(String(e));
        }
        const state = {
          name,
          action: action?.descriptions.short,
          events: [...events],
          focused: document.activeElement === target,
          tabindex: HTMLElement.prototype.getAttribute.call(target, "tabindex"),
        };
        HTMLElement.prototype.blur.call(target);
        results.push({
          ...state,
          tabindexAfterBlur: HTMLElement.prototype.getAttribute.call(
            target,
            "tabindex",
          ),
        });
      }
      return results;
    },
    { m: modules, html: form, names: NAMES, focusFirstToo: focusFirst },
  );
}

const forEveryName = (result: Result) =>
  NAMES.map((name) => ({ name, ...result }));

test.describe("the action on a form with a control named after a method", () => {
  test("clicks and focuses a clickable form", async ({ page }) => {
    expect(
      await runActions(page, {
        form: '<form tabindex="0" role="button">text</form>',
      }),
    ).toEqual(
      forEveryName({
        action: "Click",
        events: ["mouseover", "mousedown", "focus", "mouseup", "click"],
        focused: true,
        tabindex: "0",
        tabindexAfterBlur: "0",
      }),
    );
  });

  test("focuses a form with a tabindex", async ({ page }) => {
    expect(
      await runActions(page, { form: '<form tabindex="0">text</form>' }),
    ).toEqual(
      forEveryName({
        action: "Focus",
        events: ["focus"],
        focused: true,
        tabindex: "0",
        tabindexAfterBlur: "0",
      }),
    );
  });

  test("focuses an editable form", async ({ page }) => {
    expect(
      await runActions(page, { form: "<form contenteditable>text</form>" }),
    ).toEqual(
      forEveryName({
        action: "Edit",
        events: ["focus"],
        focused: true,
        tabindex: null,
        tabindexAfterBlur: null,
      }),
    );
  });

  test("focuses a scrollable form until it loses focus", async ({ page }) => {
    expect(
      await runActions(page, {
        form: '<form style="height: 50px; overflow: auto"><p style="height: 500px"></p></form>',
      }),
    ).toEqual(
      forEveryName({
        action: "Scroll",
        events: ["focus"],
        focused: true,
        tabindex: "-1",
        tabindexAfterBlur: null,
      }),
    );
  });

  test("blurs a focused form", async ({ page }) => {
    expect(
      await runActions(page, {
        form: '<form tabindex="0">text</form>',
        focusFirst: true,
      }),
    ).toEqual(
      forEveryName({
        action: "Blur",
        events: ["blur"],
        focused: false,
        tabindex: "0",
        tabindexAfterBlur: "0",
      }),
    );
  });
});

test("the action on a select focuses it and opens its picker", async ({
  page,
}) => {
  await page.setContent("<!doctype html><select><option>a</option></select>");
  const modules = {
    actions: await loadModule(page, "content-all/action-handlers"),
    cache: await loadModule(page, "lib/cache"),
    elements: await loadModule(page, "dom/elements"),
  };
  const select = page.locator("select");
  await select.evaluate(async (target, m) => {
    const styles = new m.cache.CachedFetcher(m.elements.computedStyleMapOf);
    await new m.actions.ActionFinder([], styles).find(target)?.handle({
      shiftKey: false,
      altKey: false,
      ctrlKey: false,
      metaKey: false,
    });
  }, modules);

  await expect(select).toBeFocused();
  await expect
    .poll(() => select.evaluate((e) => e.matches(":open")))
    .toBe(true);
});
