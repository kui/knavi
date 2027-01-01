import { describe, test } from "node:test";
import assert from "node:assert/strict";
import * as fc from "fast-check";
import GlobTrie, {
  GlobSyntaxError,
  escapeGlob,
  globToRe2,
} from "../../src/lib/glob-trie";

/* WHY: few distinct characters, so that generated patterns often share trie
   nodes and often match. The punctuation is what the pattern syntax or a
   RegExp character class treats specially. */
const CHARS = Array.from("ab01/.:()*?[]\\^-");
const char = fc.constantFrom(...CHARS);
const input = fc.string({ unit: char, maxLength: 8 });

/** One element of a pattern: its source text and what it must match. */
interface Token {
  source: string;
  /** The same element as a RegExp source, the reference to compare with. */
  regexp: string;
  /** Strings this element matches. */
  sample: fc.Arbitrary<string>;
}

const escapeRegExp = (s: string) => s.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&");

const literal: fc.Arbitrary<Token> = fc
  .record({ c: char, escape: fc.boolean() })
  .map(({ c, escape }) => ({
    source: escape || "*?[]\\".includes(c) ? `\\${c}` : c,
    regexp: escapeRegExp(c),
    sample: fc.constant(c),
  }));

const any: fc.Arbitrary<Token> = fc.constant({
  source: "?",
  regexp: "[^]",
  sample: char,
});

const star: fc.Arbitrary<Token> = fc.constant({
  source: "*",
  regexp: "[^]*",
  sample: fc.string({ unit: char, maxLength: 3 }),
});

/* WHY: `^` and `-` are left out of the members, because the pattern syntax
   passes them to the RegExp class, where their meaning depends on position;
   negation and ranges are generated on purpose instead. */
const member = fc.oneof(
  fc
    .record({
      c: fc.constantFrom(...CHARS.filter((c) => c !== "^" && c !== "-")),
      escape: fc.boolean(),
    })
    .map(({ c, escape }) => ({
      source: escape || c === "]" || c === "\\" ? `\\${c}` : c,
      regexp: escapeRegExp(c),
    })),
  fc.constantFrom("a-b", "0-1").map((r) => ({ source: r, regexp: r })),
);

const charClass: fc.Arbitrary<Token> = fc
  .record({
    negated: fc.boolean(),
    members: fc.array(member, { minLength: 1, maxLength: 3 }),
  })
  .map(({ negated, members }) => {
    const not = negated ? "^" : "";
    const regexp = `[${not}${members.map((m) => m.regexp).join("")}]`;
    const matching = CHARS.filter((c) => new RegExp(regexp).test(c));
    return {
      source: `[${not}${members.map((m) => m.source).join("")}]`,
      regexp,
      sample: fc.constantFrom(...matching),
    };
  });

const singleCharToken = fc.oneof(
  { weight: 5, arbitrary: literal },
  { weight: 1, arbitrary: any },
  { weight: 1, arbitrary: charClass },
);

const tokensOf = (token: fc.Arbitrary<Token>) =>
  fc.array(token, { maxLength: 6 });

const tokens = tokensOf(
  fc.oneof(
    { weight: 7, arbitrary: singleCharToken },
    { weight: 2, arbitrary: star },
  ),
);

const sourceOf = (ts: Token[]) => ts.map((t) => t.source).join("");
const referenceOf = (ts: Token[]) =>
  new RegExp(`^${ts.map((t) => t.regexp).join("")}$`);

/** A string built to match `ts`. */
const matchingString = (ts: Token[]) =>
  fc.tuple(...ts.map((t) => t.sample)).map((parts) => parts.join(""));

/** Patterns, and strings of which some are built to match one of them. */
const patternsAndInputOf = (patternTokens: fc.Arbitrary<Token[]>) =>
  fc.array(patternTokens, { minLength: 1, maxLength: 6 }).chain((patterns) =>
    fc.record({
      patterns: fc.constant(patterns),
      s: fc.oneof(input, fc.constantFrom(...patterns).chain(matchingString)),
    }),
  );

const patternsAndInput = patternsAndInputOf(tokens);

function trieOf(patterns: string[]) {
  const trie = new GlobTrie<number>();
  patterns.forEach((p, i) => trie.add(p, i));
  return trie;
}

const numerically = (a: number, b: number) => a - b;

void describe("GlobTrie properties", () => {
  void test("matches a string exactly when the equivalent RegExp does", async () => {
    await fc.assert(
      fc.property(patternsAndInput, ({ patterns, s }) => {
        const matched = new Set(trieOf(patterns.map(sourceOf)).collect(s));
        assert.deepEqual(
          [...matched].sort(numerically),
          patterns.flatMap((p, i) => (referenceOf(p).test(s) ? [i] : [])),
        );
      }),
      { numRuns: 1000 },
    );
  });

  void test("collects each matching payload exactly once without `*`", async () => {
    await fc.assert(
      fc.property(
        patternsAndInputOf(tokensOf(singleCharToken)),
        ({ patterns, s }) => {
          assert.deepEqual(
            trieOf(patterns.map(sourceOf)).collect(s).sort(numerically),
            patterns.flatMap((p, i) => (referenceOf(p).test(s) ? [i] : [])),
          );
        },
      ),
      { numRuns: 1000 },
    );
  });

  void test("collects what matching each pattern one by one collects", async () => {
    await fc.assert(
      fc.property(patternsAndInput, ({ patterns, s }) => {
        const sources = patterns.map(sourceOf);
        const oneByOne = sources.flatMap((p, i) =>
          trieOf([p])
            .collect(s)
            .map(() => i),
        );
        assert.deepEqual(
          trieOf(sources).collect(s).sort(numerically),
          oneByOne.sort(numerically),
        );
      }),
      { numRuns: 1000 },
    );
  });

  void test("matches every string built from a pattern", async () => {
    await fc.assert(
      fc.property(
        tokens.chain((ts) => fc.tuple(fc.constant(ts), matchingString(ts))),
        ([ts, s]) => {
          assert.ok(trieOf([sourceOf(ts)]).collect(s).length > 0);
        },
      ),
      { numRuns: 1000 },
    );
  });

  void test("globToRe2 matches the same strings as the pattern", async () => {
    await fc.assert(
      fc.property(patternsAndInput, ({ patterns, s }) => {
        for (const p of patterns.map(sourceOf)) {
          const source = globToRe2(p);
          assert.equal(
            source !== undefined && new RegExp(source).test(s),
            trieOf([p]).collect(s).length > 0,
          );
        }
      }),
      { numRuns: 1000 },
    );
  });

  void test("keeps every payload added for the same pattern", async () => {
    await fc.assert(
      fc.property(
        tokens.chain((ts) => fc.tuple(fc.constant(ts), matchingString(ts))),
        fc.integer({ min: 1, max: 4 }),
        ([ts, s], count) => {
          const collected = trieOf(
            Array<string>(count).fill(sourceOf(ts)),
          ).collect(s);
          assert.deepEqual([...new Set(collected)].sort(numerically), [
            ...Array(count).keys(),
          ]);
        },
      ),
    );
  });

  void test("rejects a right bracket that closes nothing", async () => {
    await fc.assert(
      fc.property(tokens, tokens, (before, after) => {
        const pattern = `${sourceOf(before)}]${sourceOf(after)}`;
        assert.throws(() => trieOf([pattern]), GlobSyntaxError);
      }),
    );
  });

  void test("rejects a left bracket that is never closed", async () => {
    await fc.assert(
      fc.property(
        tokens,
        fc.array(member, { maxLength: 3 }),
        (before, members) => {
          const pattern = `${sourceOf(before)}[${members.map((m) => m.source).join("")}`;
          assert.throws(() => trieOf([pattern]), GlobSyntaxError);
        },
      ),
    );
  });

  void test("rejects a trailing backslash", async () => {
    await fc.assert(
      fc.property(tokens, (ts) => {
        assert.throws(() => trieOf([`${sourceOf(ts)}\\`]), GlobSyntaxError);
      }),
    );
  });

  void test("an escaped string matches that string only", async () => {
    await fc.assert(
      fc.property(input, input, (s, t) => {
        assert.equal(trieOf([escapeGlob(s)]).collect(t).length > 0, s === t);
      }),
      { numRuns: 1000 },
    );
  });
});
