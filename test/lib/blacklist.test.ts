import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  BlackList,
  blackListRe2s,
  invalidPatterns,
  parsePatterns,
  popupPatternLinesIn,
  sitePatternFor,
  togglePattern,
  togglePopupPattern,
  urlPatternFor,
} from "../../src/lib/blacklist";

const patterns = `https://www.google.co.jp/search
https://twitter.com/*/status/*`;

void describe("BlackList", () => {
  void describe("#match", () => {
    const bl = new BlackList(patterns);
    void test("should return true if any patterns matched", () => {
      assert.deepStrictEqual(
        bl.match("https://twitter.com/k_ui/status/823418931834548226"),
        ["https://twitter.com/*/status/*"],
      );
      assert.deepStrictEqual(bl.match("https://www.google.co.jp/search"), [
        "https://www.google.co.jp/search",
      ]);
    });
    void test("should return false if no patterns matched", () => {
      assert.deepStrictEqual(bl.match("https://twitter.com/k_ui"), []);
      assert.deepStrictEqual(bl.match("https://www.google.co.jp"), []);
    });
  });
});

void describe("blackListRe2s", () => {
  void test("converts each pattern and escapes what RE2 treats specially", () => {
    assert.deepEqual(
      blackListRe2s("# comment\nhttps://a.example/?q=(1)*\n\nb\\*c"),
      ["^https://a\\.example/.q=\\(1\\).*$", "^b\\*c$"],
    );
  });
  void test("lists the characters of a class", () => {
    assert.deepEqual(blackListRe2s("[a-c\\]]"), ["^[\\x5d\\x61\\x62\\x63]$"]);
  });
  void test("skips invalid patterns and patterns that match no URL", () => {
    assert.deepEqual(blackListRe2s("a[\n[あ]\nb"), ["^b$"]);
  });
});

void describe("parsePatterns", () => {
  void test("trims lines and drops empty and comment lines", () => {
    const text = `# comment
  https://example.com/*

\thttps://foo.com/bar
# another comment`;
    assert.deepStrictEqual(parsePatterns(text), [
      "https://example.com/*",
      "https://foo.com/bar",
    ]);
  });

  void test("returns an empty array for empty text", () => {
    assert.deepStrictEqual(parsePatterns(""), []);
  });
});

void describe("togglePattern", () => {
  void test("adds to empty text", () => {
    assert.deepStrictEqual(togglePattern("", "https://example.com/*"), {
      text: "https://example.com/*\n",
      added: true,
    });
  });

  void test("adds a leading newline when text has no trailing newline", () => {
    assert.deepStrictEqual(
      togglePattern("https://a.com/*", "https://b.com/*"),
      { text: "https://a.com/*\nhttps://b.com/*\n", added: true },
    );
  });

  void test("does not duplicate a trailing newline", () => {
    assert.deepStrictEqual(
      togglePattern("https://a.com/*\n", "https://b.com/*"),
      { text: "https://a.com/*\nhttps://b.com/*\n", added: true },
    );
  });

  void test("removes an existing pattern preserving surrounding comments", () => {
    const text = `# keep me
https://a.com/*
https://b.com/*
# trailing comment`;
    assert.deepStrictEqual(togglePattern(text, "https://a.com/*"), {
      text: `# keep me
https://b.com/*
# trailing comment`,
      added: false,
    });
  });

  void test("matches against trimmed lines when removing", () => {
    const text = "  https://a.com/*  \nhttps://b.com/*\n";
    const { added } = togglePattern(text, "https://a.com/*");
    assert.equal(added, false);
  });

  void test("removes all duplicate occurrences in one toggle", () => {
    const text = "https://a.com/*\nhttps://b.com/*\nhttps://a.com/*\n";
    assert.deepStrictEqual(togglePattern(text, "https://a.com/*"), {
      text: "https://b.com/*\n",
      added: false,
    });
  });

  void test("round-trips add then remove back to original", () => {
    const original = "https://a.com/*\n";
    const added = togglePattern(original, "https://b.com/*");
    assert.equal(added.added, true);
    const removed = togglePattern(added.text, "https://b.com/*");
    assert.equal(removed.added, false);
    assert.equal(removed.text, original);
  });
});

void describe("BlackList with invalid lines", () => {
  const text = [
    "foo]",
    "[z-a]",
    "https://example.com/foo[bar",
    "a\\",
    "https://example.com/*",
  ].join("\n");

  void test("skips invalid lines and keeps matching the valid ones", () => {
    const bl = new BlackList(text);
    assert.deepStrictEqual(bl.match("https://example.com/foo"), [
      "https://example.com/*",
    ]);
    assert.deepStrictEqual(bl.match("a"), []);
    assert.deepStrictEqual(bl.match("z"), []);
  });

  void test("invalidPatterns reports each invalid line with its number", () => {
    const text2 = `# comment\n  foo]  \n\n${text}`;
    assert.deepStrictEqual(
      invalidPatterns(text2).map(({ line, pattern }) => ({ line, pattern })),
      [
        { line: 2, pattern: "foo]" },
        { line: 4, pattern: "foo]" },
        { line: 5, pattern: "[z-a]" },
        { line: 6, pattern: "https://example.com/foo[bar" },
        { line: 7, pattern: "a\\" },
      ],
    );
    for (const { reason } of invalidPatterns(text2)) assert.ok(reason);
  });

  void test("invalidPatterns returns nothing for valid text", () => {
    assert.deepStrictEqual(invalidPatterns(patterns), []);
  });
});

void describe("sitePatternFor and urlPatternFor", () => {
  for (const href of [
    "http://[::1]:8787/",
    "http://[::1]:8787/tests/a.html",
    "https://example.com/a*b/c",
    "https://example.com/a]b",
  ]) {
    void test(`match the page they are made from: ${href}`, () => {
      const url = new URL(href);
      for (const { pattern: p } of [sitePatternFor(url), urlPatternFor(url)]) {
        assert.deepStrictEqual(invalidPatterns(p), []);
        assert.deepStrictEqual(new BlackList(p).match(url.toString()), [p]);
      }
    });
  }

  void test("match only the site or the path below the page", () => {
    const url = new URL("https://example.com/a*b/c");
    const site = new BlackList(sitePatternFor(url).pattern);
    const path = new BlackList(urlPatternFor(url).pattern);
    assert.equal(site.match("https://example.com/x").length, 1);
    assert.equal(site.match("https://example.org/").length, 0);
    assert.equal(path.match("https://example.com/a*b/c/d").length, 1);
    assert.equal(path.match("https://example.com/axxb/c").length, 0);
  });
});

void describe("togglePopupPattern", () => {
  void test("adds the escaped pattern when no line of it is present", () => {
    const url = new URL("https://example.com/a*b/c");
    const p = urlPatternFor(url);
    assert.deepStrictEqual(popupPatternLinesIn("", p), []);
    assert.deepStrictEqual(togglePopupPattern("", p), {
      text: p.pattern + "\n",
      added: true,
    });
  });

  for (const { name, p, legacy } of [
    {
      name: "URL pattern with a wildcard character in the path",
      p: urlPatternFor(new URL("https://example.com/a*b/c")),
      legacy: "https://example.com/a*b/c*",
    },
    {
      name: "site pattern of an IPv6 host",
      p: sitePatternFor(new URL("http://[::1]:8787/")),
      legacy: "http://[::1]:8787/*",
    },
  ]) {
    void test(`removes the unescaped line earlier versions added: ${name}`, () => {
      const text = `https://other.com/*\n${legacy}\n`;
      assert.deepStrictEqual(popupPatternLinesIn(text, p), [legacy]);
      assert.deepStrictEqual(togglePopupPattern(text, p), {
        text: "https://other.com/*\n",
        added: false,
      });
    });
  }

  void test("removes both forms when both are present", () => {
    const p = sitePatternFor(new URL("http://[::1]:8787/"));
    const text = `http://[::1]:8787/*\n${p.pattern}\n`;
    assert.deepStrictEqual(togglePopupPattern(text, p), {
      text: "",
      added: false,
    });
  });

  void test("has one line when escaping changes nothing", () => {
    const p = sitePatternFor(new URL("https://example.com/"));
    assert.deepStrictEqual(p.lines, ["https://example.com/*"]);
  });
});

void describe("togglePattern trimming", () => {
  void test("adds the pattern without surrounding whitespace", () => {
    assert.deepStrictEqual(togglePattern("", "  https://a.com/*\t"), {
      text: "https://a.com/*\n",
      added: true,
    });
  });

  void test("removes a line equal to the trimmed pattern", () => {
    assert.deepStrictEqual(
      togglePattern("https://a.com/*\nhttps://b.com/*\n", " https://a.com/* "),
      { text: "https://b.com/*\n", added: false },
    );
  });
});
