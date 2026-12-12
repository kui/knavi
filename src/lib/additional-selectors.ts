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
  const obj = JSON5.parse(text);
  if (!isRecord(obj)) {
    console.error("Invalid additional selectors", obj);
    return new GlobTrie();
  }
  return reduce(
    Object.entries(obj),
    (gt, [pattern, selectors]) => {
      try {
        if (
          Array.isArray(selectors) &&
          selectors.length >= 1 &&
          selectors.every((s): s is string => typeof s === "string")
        ) {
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
 * Returns why parts of the Additional Selectors text are ignored: the whole
 * text when it is not a JSON5 object, or each key that is not a valid URL
 * pattern.
 */
export function ignoredParts(text: string): string[] {
  let obj: unknown;
  try {
    obj = JSON5.parse(text);
  } catch (e) {
    return [
      `The text is not valid JSON5 and is ignored: ${e instanceof Error ? e.message : String(e)}`,
    ];
  }
  if (!isRecord(obj)) return ["The text is not a JSON5 object and is ignored."];
  const ret: string[] = [];
  for (const pattern of Object.keys(obj)) {
    try {
      new GlobTrie<null>().add(pattern, null);
    } catch (e) {
      if (!(e instanceof GlobSyntaxError)) throw e;
      ret.push(
        `Key "${pattern}" is not a valid URL pattern and is ignored: ${e.message}`,
      );
    }
  }
  return ret;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
