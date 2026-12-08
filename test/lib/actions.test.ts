import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  ACTION_IDS,
  formatDisabledActions,
  parseDisabledActions,
} from "../../src/lib/actions";

void describe("parseDisabledActions", () => {
  void test("returns nothing for the default value", () => {
    assert.deepEqual(parseDisabledActions(""), new Set());
  });

  void test("splits on any whitespace", () => {
    assert.deepEqual(
      parseDisabledActions(" scroll\n\tedit  "),
      new Set(["scroll", "edit"]),
    );
  });

  void test("ignores unknown ids and inherited property names", () => {
    assert.deepEqual(
      parseDisabledActions("removed-action constructor toString blur"),
      new Set(["blur"]),
    );
  });
});

void describe("formatDisabledActions", () => {
  void test("orders the ids as the actions are tried", () => {
    assert.equal(
      formatDisabledActions(new Set(["scroll", "blur", "click"])),
      "blur click scroll",
    );
  });

  void test("round-trips through parseDisabledActions", () => {
    const all = new Set(ACTION_IDS);
    assert.deepEqual(parseDisabledActions(formatDisabledActions(all)), all);
  });
});
