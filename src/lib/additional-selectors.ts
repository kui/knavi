import JSON5 from "json5";
import GlobTrie, { GlobSyntaxError } from "./glob-trie";
import { flatMap, reduce } from "./iters";

export class AdditionalSelectors {
  private patterns: GlobTrie<string[]>;

  constructor(text: string) {
    this.patterns = parse(text);
  }

  match(url: string) {
    return Array.from(flatMap(this.patterns.collect(url), (a) => a));
  }
}

function parse(text: string): GlobTrie<string[]> {
  const obj = JSON5.parse<Record<string, string[] | string>>(text);
  if (typeof obj !== "object") {
    console.error("Invalid additional selectors", obj);
    return new GlobTrie();
  }
  return reduce(
    Object.entries(obj),
    (gt, [pattern, selectors]) => {
      try {
        if (Array.isArray(selectors) && selectors.length >= 1) {
          gt.add(pattern, selectors);
        } else if (typeof selectors === "string") {
          gt.add(pattern, [selectors]);
        } else {
          console.error("Invalid additional selectors", pattern, selectors);
        }
      } catch (e) {
        if (!(e instanceof GlobSyntaxError)) throw e;
        console.error("Invalid additional selectors pattern", pattern, e);
      }
      return gt;
    },
    new GlobTrie(),
  );
}

/**
 * Returns the keys of the Additional Selectors text that are not valid URL
 * patterns, which `AdditionalSelectors` skips. Text that does not parse as a
 * JSON5 object has no keys to report.
 */
export function invalidKeys(
  text: string,
): { pattern: string; reason: string }[] {
  let obj: unknown;
  try {
    obj = JSON5.parse(text);
  } catch {
    return [];
  }
  if (typeof obj !== "object" || obj === null) return [];
  const ret: { pattern: string; reason: string }[] = [];
  for (const pattern of Object.keys(obj)) {
    try {
      new GlobTrie<null>().add(pattern, null);
    } catch (e) {
      if (!(e instanceof GlobSyntaxError)) throw e;
      ret.push({ pattern, reason: e.message });
    }
  }
  return ret;
}
