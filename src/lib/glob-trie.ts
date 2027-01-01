/**
 * WHY: TypeScript reimplementation of the unmaintained `glob-trie.js` package
 * (https://github.com/rbranson/glob-trie.js) by Rick Branson, which relied on
 * an implicit global assignment that is illegal in strict mode.
 *
 * Supported pattern syntax:
 *
 *   *      matches any character 0 to infinity times
 *   ?      matches any character exactly once
 *   \      escapes *, ?, [, ] and \
 *   [...]  matches a RegExp-compatible character class once
 *   anything else is matched at face value
 */

type Sexpr = string;

const STAR = ":*";
const ANY = ":?";
const END = ":E";

class Node<T> {
  readonly children: Node<T>[] = [];
  readonly payloads: T[] = [];
  private matcher: RegExp | null | undefined;

  constructor(
    readonly parent: Node<T> | null = null,
    readonly sexpr: Sexpr | null = null,
  ) {}

  isRoot(): boolean {
    return this.parent === null;
  }

  charClassMatcher(): RegExp | null {
    if (this.matcher === undefined) {
      const guts = this.sexpr?.match(/^:\[(.*?)\]$/)?.[1];
      this.matcher = guts === undefined ? null : charClassRegExp(guts);
    }
    return this.matcher;
  }
}

function charClassRegExp(guts: string): RegExp {
  // WHY: re-escape the guts so they are treated literally inside the class.
  return new RegExp("^[" + guts.replace(/([[\]()*?.\\])/g, "\\$1") + "]$");
}

/** Thrown by `GlobTrie.add` for a pattern that is not valid syntax. */
export class GlobSyntaxError extends Error {}

function compile(expr: string): Sexpr[] {
  const out: Sexpr[] = [];
  let inBracket = false;
  let bracketStart = 0;
  let buf = "";

  for (let i = 0; i < expr.length; i++) {
    const c = expr.charAt(i);

    if (c === "\\") {
      if (i + 1 >= expr.length)
        throw new GlobSyntaxError("Trailing backslash escapes nothing.");
      const nextc = expr.charAt(++i);
      if (inBracket) {
        buf += nextc;
      } else {
        out.push(nextc);
      }
    } else if (inBracket) {
      if (c === "]") {
        const source = expr.slice(bracketStart, i + 1);
        if (buf === "")
          throw new GlobSyntaxError(`Empty character class "${source}".`);
        try {
          charClassRegExp(buf);
        } catch {
          throw new GlobSyntaxError(`Invalid character class "${source}".`);
        }
        out.push(":[" + buf + "]");
        inBracket = false;
        buf = "";
      } else {
        buf += c;
      }
    } else {
      switch (c) {
        case "[":
          inBracket = true;
          bracketStart = i;
          buf = "";
          break;
        case "]":
          throw new GlobSyntaxError(
            'Unmatched "]"; write "\\]" to match it literally.',
          );
        case "*":
          out.push(STAR);
          break;
        case "?":
          out.push(ANY);
          break;
        default:
          out.push(c);
          break;
      }
    }
  }

  if (inBracket)
    throw new GlobSyntaxError(
      'Unclosed "["; write "\\[" to match it literally.',
    );
  out.push(END);
  return out;
}

/** Escapes the pattern syntax in `s`, so that the pattern matches `s` only. */
export function escapeGlob(s: string): string {
  return s.replace(/[\\*?[\]]/g, "\\$&");
}

const ASCII = Array.from({ length: 128 }, (_, i) => String.fromCharCode(i));

/**
 * Converts a pattern to a regular expression that matches the same ASCII
 * strings and is valid in both RE2 and JavaScript, or returns undefined when
 * the pattern matches no ASCII string. Throws GlobSyntaxError like `add`.
 */
export function globToRe2(expr: string): string | undefined {
  let source = "^";
  for (const sexpr of compile(expr)) {
    if (sexpr === STAR) {
      source += ".*";
    } else if (sexpr === ANY) {
      source += ".";
    } else if (sexpr === END) {
      source += "$";
    } else if (sexpr.length > 1) {
      // WHY: lists the characters, as RE2 rejects some classes that JavaScript accepts, such as `[^]`.
      const matcher = new Node(null, sexpr).charClassMatcher();
      const members = ASCII.filter((c) => matcher?.test(c) === true);
      if (members.length === 0) return undefined;
      source += `[${members.map(hexEscape).join("")}]`;
    } else {
      source += sexpr.replace(/[\\^$.*+?()[\]{}|]/, "\\$&");
    }
  }
  return source;
}

function hexEscape(c: string): string {
  return "\\x" + c.charCodeAt(0).toString(16).padStart(2, "0");
}

export default class GlobTrie<T> {
  private readonly root = new Node<T>();

  add(expr: string, payload: T): void {
    let node = this.root;
    for (const sexpr of compile(expr)) {
      let child = node.children.find((c) => c.sexpr === sexpr);
      if (!child) {
        child = new Node<T>(node, sexpr);
        node.children.push(child);
      }
      node = child;
    }
    node.payloads.push(payload);
  }

  collect(s: string): T[] {
    const ret: T[] = [];
    this.walk(this.root, s, 0, (node) => {
      ret.push(...node.payloads);
    });
    return ret;
  }

  private walk(
    node: Node<T>,
    s: string,
    pos: number,
    f: (node: Node<T>) => void,
  ): void {
    if (node.isRoot()) {
      for (const child of node.children) {
        this.walk(child, s, pos, f);
      }
      return;
    }

    const sexpr = node.sexpr;
    if (sexpr === null) return;

    const c = s.charAt(pos);
    if (
      c.length === 1 &&
      (sexpr === c ||
        sexpr === ANY ||
        (sexpr.charAt(1) === "[" && node.charClassMatcher()?.test(c) === true))
    ) {
      for (const child of node.children) {
        this.walk(child, s, pos + 1, f);
      }
    } else if (sexpr === STAR) {
      for (let si = pos; si <= s.length; si++) {
        for (const child of node.children) {
          this.walk(child, s, si, f);
        }
      }
    } else if (sexpr === END && pos === s.length) {
      f(node);
    }
  }
}
