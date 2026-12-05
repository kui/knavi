import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { validateHintLetters } from "../../src/lib/hint-letters";

void describe("validateHintLetters", () => {
  void test("accepts the default letters", () => {
    assert.equal(validateHintLetters("asdfghjkl"), null);
  });

  void test("accepts two distinct letters", () => {
    assert.equal(validateHintLetters("ab"), null);
  });

  void test("rejects an empty value", () => {
    assert.match(validateHintLetters("") ?? "", /empty/);
  });

  void test("rejects a single letter", () => {
    assert.match(validateHintLetters("a") ?? "", /at least two/);
  });

  void test("rejects whitespace, including a whitespace-only value", () => {
    assert.match(validateHintLetters("   ") ?? "", /whitespace/);
    assert.match(validateHintLetters("a b") ?? "", /whitespace/);
  });

  void test("rejects a repeated letter regardless of case", () => {
    assert.match(validateHintLetters("aba") ?? "", /twice/);
    assert.match(validateHintLetters("aA") ?? "", /twice/);
  });
});

void describe("validateHintLetters (non-BMP)", () => {
  void test("rejects a character outside the Basic Multilingual Plane", () => {
    assert.match(validateHintLetters("a😀") ?? "", /Basic Multilingual/);
  });
});

void describe("validateHintLetters (uppercase forms)", () => {
  void test("rejects letters with the same uppercase form", () => {
    assert.match(validateHintLetters("aΣς") ?? "", /same in uppercase/);
    assert.match(validateHintLetters("aσς") ?? "", /same in uppercase/);
  });

  void test("rejects a letter whose uppercase form is several letters", () => {
    assert.match(validateHintLetters("ßs") ?? "", /"SS" is several letters/);
    assert.match(validateHintLetters("aß") ?? "", /"SS" is several letters/);
  });

  void test("rejects letters with the same lowercase form but different uppercase forms", () => {
    // WHY: the Kelvin sign lowercases to "k" but uppercases to itself.
    assert.match(validateHintLetters("k\u212A") ?? "", /twice/);
  });

  void test("accepts distinct non-Latin letters", () => {
    assert.equal(validateHintLetters("αβγ"), null);
  });
});
