import { test } from "node:test";
import assert from "node:assert/strict";
import { fake, partial } from "../support/fakes.js";
import { cancelZoom } from "../../src/content-root/hinter-view.js";

// WHY: the Chromium that runs the other tests always has `currentCSSZoom`.
void test("cancelZoom() leaves the zoom at 1 without currentCSSZoom, as before Chrome 128", () => {
  const style = partial<CSSStyleDeclaration>({ zoom: "" });
  cancelZoom(fake<HTMLElement>({ style }));
  assert.equal(style.zoom, "1");
});
