import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  requireFrameId,
  requireTabId,
} from "../../src/background/sender-guards";

const sender = (s: object) => s as chrome.runtime.MessageSender;

void describe("sender guards", () => {
  void test("return the sender's tab id and frame id, including 0", () => {
    assert.equal(requireTabId(sender({ tab: { id: 0 } })), 0);
    assert.equal(requireFrameId(sender({ frameId: 0 })), 0);
  });

  void test("throw for a sender without a tab id", () => {
    assert.throws(() => requireTabId(sender({})), /sender\.tab\.id/);
    assert.throws(() => requireTabId(sender({ tab: {} })), /sender\.tab\.id/);
  });

  void test("throw for a sender without a frame id", () => {
    assert.throws(() => requireFrameId(sender({ tab: { id: 1 } })), /frameId/);
  });
});
