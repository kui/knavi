import { KeyInput } from "key-input-elements/key-input";
import { keyCodeToChars } from "./key-chars";
import { validateHintLetters } from "./hint-letters";

/* WHY: "magicKey" is the legacy storage key; see src/types/settings.d.ts for why
   the UI label diverges from it. */
export const KEY_LABELS: Record<string, string> = {
  magicKey: "Peek Key",
  stickyKey: "Sticky Key",
  blurKey: "Blur Key",
  actionKey: "Action Key",
  cancelKey: "Cancel Key",
  cycleKey: "Cycle Key",
  hints: "Hint Letters",
};

/* WHY: Key-pattern pairs that must not overlap: bound to the same keys, or
   one bound to a part of the other's keys. The keyboard handler fires a key
   while the held keys include its pattern, so the smaller pattern fires
   whenever the larger one does, and is often pressed first.

   Keys are split by the phase in which they fire:
     - while NOT hinting: Peek Key, Sticky Key, Blur Key
     - while hinting:     Action Key, Cancel Key, Cycle Key, hint letters
       (the Peek Key is also held throughout a hold session, so it overlaps
        the hinting phase too)
   Keys that only ever fire in different phases can safely share a binding.
   Hence Blur Key may share with Action/Cancel/Cycle/hints, and Sticky Key may
   share with Action/Cancel/Cycle/hints. */
const KEY_PAIR_CONFLICTS: [string, string][] = [
  ["magicKey", "stickyKey"],
  ["magicKey", "blurKey"],
  ["magicKey", "actionKey"],
  ["magicKey", "cancelKey"],
  ["magicKey", "cycleKey"],
  ["stickyKey", "blurKey"],
  ["actionKey", "cancelKey"],
  ["actionKey", "cycleKey"],
  ["cancelKey", "cycleKey"],
];

/* WHY: the Peek Key is held throughout a hold session, and the handler checks
   the keys of the hinting phase before it, so they may add keys to it, such as
   "Space + Enter" for the Action Key with the default Peek Key. */
const HINTING_KEYS = new Set(["actionKey", "cancelKey", "cycleKey"]);

type Named = [name: string, pattern: KeyInput];

function pairConflict(a: Named, b: Named): string | null {
  if (a[1].equals(b[1])) {
    return `${KEY_LABELS[a[0]]} and ${KEY_LABELS[b[0]]} are both bound to "${a[1].toString()}".`;
  }
  if (a[1].isSubsetOf(b[1])) return subsetConflict(a, b);
  if (b[1].isSubsetOf(a[1])) return subsetConflict(b, a);
  return null;
}

function subsetConflict([sub, ksub]: Named, [sup, ksup]: Named) {
  if (sub === "magicKey" && HINTING_KEYS.has(sup)) return null;
  return `Pressing ${KEY_LABELS[sup]} ("${ksup.toString()}") also triggers ${KEY_LABELS[sub]} ("${ksub.toString()}").`;
}

/* WHY: Key patterns that must not coincide with a hint letter: only keys that fire
   during the hinting phase. (Sticky Key and Blur Key fire only while not
   hinting, so they are excluded.) */
const HINTS_VS_KEYS = ["magicKey", "actionKey", "cancelKey", "cycleKey"];

/** Normalize a key-input pattern string (e.g. "Ctrl + KeyA") for comparison. */
function normalizeKeyPattern(value: string): string {
  return value
    .split("+")
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
    .join(" + ");
}

/**
 * Return the hint letter that a bare single-key pattern (no modifiers/history)
 * would type, or null. Covers letters, digits, and punctuation across common
 * keyboard layouts via `keyCodeToChars`.
 */
function conflictingHintChar(value: string, hints: string): string | null {
  const n = normalizeKeyPattern(value);
  if (n === "" || n.includes(" + ")) return null;
  return keyCodeToChars(n).find((c) => hints.includes(c.toLowerCase())) ?? null;
}

export function computeKeyConflicts(values: Record<string, string>): {
  messages: string[];
  invalid: Set<string>;
  hintsError: string | null;
} {
  const messages: string[] = [];
  const invalid = new Set<string>();

  const patterns = new Map<string, KeyInput>();
  for (const name of new Set(KEY_PAIR_CONFLICTS.flat())) {
    const pattern = KeyInput.parse(values[name] ?? "");
    if (pattern) patterns.set(name, pattern);
  }
  for (const [a, b] of KEY_PAIR_CONFLICTS) {
    const ka = patterns.get(a);
    const kb = patterns.get(b);
    const message = ka && kb && pairConflict([a, ka], [b, kb]);
    if (!message) continue;
    messages.push(message);
    invalid.add(a);
    invalid.add(b);
  }

  const hintsError = validateHintLetters(values.hints ?? "");
  if (hintsError) {
    messages.push(hintsError);
    invalid.add("hints");
  }

  const hints = (values.hints ?? "").toLowerCase();
  for (const name of HINTS_VS_KEYS) {
    const ch = conflictingHintChar(values[name] ?? "", hints);
    if (ch) {
      messages.push(`${KEY_LABELS[name]} ("${ch}") is also a Hint Letter.`);
      invalid.add(name);
      invalid.add("hints");
    }
  }

  return { messages, invalid, hintsError };
}
