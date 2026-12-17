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

const HINTING_KEYS = new Set(["actionKey", "cancelKey", "cycleKey"]);
const MODIFIER_CODE = /^(?:Shift|Control|Alt|Meta)(?:Left|Right)$/;

interface Binding {
  name: string;
  pattern: KeyInput;
  /** The setting value as the user wrote it, normalized. */
  text: string;
}

function pairConflict(a: Binding, b: Binding, hints: string): string | null {
  if (a.pattern.equals(b.pattern)) {
    const keys =
      a.text === b.text ? `"${a.text}"` : `"${a.text}" and "${b.text}"`;
    return `${KEY_LABELS[a.name]} and ${KEY_LABELS[b.name]} are both bound to ${keys}.`;
  }
  const [sub, sup] = a.pattern.isSubsetOf(b.pattern)
    ? [a, b]
    : b.pattern.isSubsetOf(a.pattern)
      ? [b, a]
      : [];
  if (!sub || !sup || addsKeysToHeldPeekKey(sub, sup, hints)) return null;
  return `Pressing ${KEY_LABELS[sup.name]} ("${sup.text}") also triggers ${KEY_LABELS[sub.name]} ("${sub.text}").`;
}

/* WHY: the Peek Key is held throughout a hold session, and the handler checks
   the keys of the hinting phase before it, so they may add keys to it, such as
   "Space + Enter" for the Action Key with the default Peek Key. The added keys
   must include one besides modifiers, which a held Peek Key would repeat, and
   must not type a Hint Letter, which the hinting key would take over. */
function addsKeysToHeldPeekKey(sub: Binding, sup: Binding, hints: string) {
  if (sub.name !== "magicKey" || !HINTING_KEYS.has(sup.name)) return false;
  const held = new Set(sub.pattern.history.codes("olderToNewer"));
  const added = sup.pattern.history
    .codes("olderToNewer")
    .filter((c) => !held.has(c) && !MODIFIER_CODE.test(c));
  return (
    added.length > 0 &&
    !added.some((c) =>
      keyCodeToChars(c).some((ch) => hints.includes(ch.toLowerCase())),
    )
  );
}

/* WHY: Key patterns that must not coincide with a hint letter: only keys that fire
   during the hinting phase. (Sticky Key and Blur Key fire only while not
   hinting, so they are excluded.) */
const HINTS_VS_KEYS = ["magicKey", "actionKey", "cancelKey", "cycleKey"];

/** Normalize the spacing of a key-input pattern string (e.g. "Ctrl + KeyA"). */
function normalizeKeyPattern(value: string): string {
  return value
    .split("+")
    .map((s) => s.trim())
    .join(" + ");
}

/**
 * Return the hint letter that a bare single-key pattern (no modifiers/history)
 * would type, or null. Covers letters, digits, and punctuation across common
 * keyboard layouts via `keyCodeToChars`.
 */
function conflictingHintChar(text: string, hints: string): string | null {
  if (text.includes(" + ")) return null;
  return (
    keyCodeToChars(text).find((c) => hints.includes(c.toLowerCase())) ?? null
  );
}

export function computeKeyConflicts(values: Record<string, string>): {
  messages: string[];
  invalid: Set<string>;
  hintsError: string | null;
  /** Messages for the key settings that are not a key pattern, by name. */
  patternErrors: Map<string, string>;
} {
  const messages: string[] = [];
  const invalid = new Set<string>();

  const hints = (values.hints ?? "").toLowerCase();
  const bindings = new Map<string, Binding>();
  const patternErrors = new Map<string, string>();
  for (const name of new Set(KEY_PAIR_CONFLICTS.flat())) {
    const value = values[name] ?? "";
    const pattern = KeyInput.parse(value);
    if (pattern) {
      bindings.set(name, { name, pattern, text: normalizeKeyPattern(value) });
    } else if (value.trim() !== "") {
      const message = `${KEY_LABELS[name]} ("${value.trim()}") is not a valid key.`;
      patternErrors.set(name, message);
      messages.push(message);
      invalid.add(name);
    }
  }
  for (const [a, b] of KEY_PAIR_CONFLICTS) {
    const ba = bindings.get(a);
    const bb = bindings.get(b);
    const message = ba && bb ? pairConflict(ba, bb, hints) : null;
    if (message === null) continue;
    messages.push(message);
    invalid.add(a);
    invalid.add(b);
  }

  const hintsError = validateHintLetters(values.hints ?? "");
  if (hintsError !== null) {
    messages.push(hintsError);
    invalid.add("hints");
  }

  for (const name of HINTS_VS_KEYS) {
    const binding = bindings.get(name);
    const ch = binding ? conflictingHintChar(binding.text, hints) : null;
    if (ch !== null) {
      messages.push(`${KEY_LABELS[name]} ("${ch}") is also a Hint Letter.`);
      invalid.add(name);
      invalid.add("hints");
    }
  }

  return { messages, invalid, hintsError, patternErrors };
}
