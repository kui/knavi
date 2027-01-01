import GlobTrie, { GlobSyntaxError, escapeGlob, globToRe2 } from "./glob-trie";

export class BlackList {
  private patterns: GlobTrie<string>;

  /** Lines that are not valid patterns are skipped; see `invalidPatterns`. */
  constructor(text: string) {
    const gt = new GlobTrie<string>();
    for (const p of parsePatterns(text)) {
      try {
        gt.add(p, p);
      } catch (e) {
        if (!(e instanceof GlobSyntaxError)) throw e;
      }
    }
    this.patterns = gt;
  }

  match(url: string) {
    return this.patterns.collect(url);
  }
}

/**
 * Returns an RE2 regular expression for each pattern that can match a URL.
 * Like `BlackList`, skips lines that are not valid patterns.
 */
export function blackListRe2s(text: string): string[] {
  return parsePatterns(text).flatMap((p) => {
    try {
      return globToRe2(p) ?? [];
    } catch (e) {
      if (!(e instanceof GlobSyntaxError)) throw e;
      return [];
    }
  });
}

/** Returns the normalized, non-comment, non-empty pattern lines. */
export function parsePatterns(text: string): string[] {
  return text
    .split("\n")
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && !s.startsWith("#"));
}

export interface InvalidPattern {
  /** 1-based line number in the text. */
  line: number;
  pattern: string;
  reason: string;
}

/** Returns the pattern lines that `BlackList` skips because they are invalid. */
export function invalidPatterns(text: string): InvalidPattern[] {
  const ret: InvalidPattern[] = [];
  text.split("\n").forEach((raw, i) => {
    const [pattern] = parsePatterns(raw);
    if (pattern === undefined) return;
    try {
      new GlobTrie<string>().add(pattern, pattern);
    } catch (e) {
      if (!(e instanceof GlobSyntaxError)) throw e;
      ret.push({ line: i + 1, pattern, reason: e.message });
    }
  });
  return ret;
}

/**
 * A pattern the popup adds, and the lines it treats as that pattern: the
 * pattern itself and `legacy`, the unescaped form that versions before the
 * popup escaped the URL added.
 */
export interface PopupPattern {
  pattern: string;
  lines: string[];
}

function popupPattern(raw: string, suffix: string): PopupPattern {
  const pattern = escapeGlob(raw) + suffix;
  const legacy = raw + suffix;
  return { pattern, lines: legacy === pattern ? [pattern] : [pattern, legacy] };
}

/** The pattern the popup adds to blacklist every page of `url`'s origin. */
export function sitePatternFor(url: URL): PopupPattern {
  return popupPattern(url.origin, "/*");
}

/** The pattern the popup adds to blacklist `url`'s path and below. */
export function urlPatternFor(url: URL): PopupPattern {
  return popupPattern(url.origin + url.pathname, "*");
}

/**
 * The lines of `text` that are `p`. The popup shows `p` as blacklisted when
 * any is present, and removes all of them when toggled off.
 */
export function popupPatternLinesIn(text: string, p: PopupPattern): string[] {
  const patterns = parsePatterns(text);
  return p.lines.filter((line) => patterns.includes(line));
}

/**
 * Toggles `p` in the blacklist text as the popup's button does: removes every
 * line of `p` present in `text`, or adds `p.pattern` when none is.
 */
export function togglePopupPattern(
  text: string,
  p: PopupPattern,
): { text: string; added: boolean } {
  const present = popupPatternLinesIn(text, p);
  if (present.length === 0) return togglePattern(text, p.pattern);
  return {
    text: present.reduce((t, line) => togglePattern(t, line).text, text),
    added: false,
  };
}

/**
 * Toggle a pattern in the blacklist text while preserving comments and
 * blank lines. The pattern is matched against trimmed lines.
 */
export function togglePattern(
  text: string,
  pattern: string,
): { text: string; added: boolean } {
  const target = pattern.trim();
  const lines = text.split("\n");
  const kept = lines.filter((line) => line.trim() !== target);
  if (kept.length !== lines.length) {
    return { text: kept.join("\n"), added: false };
  }
  const needsLeadingNewline = text.length > 0 && !text.endsWith("\n");
  return {
    text: text + (needsLeadingNewline ? "\n" : "") + target + "\n",
    added: true,
  };
}
