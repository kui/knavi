import { KeyHoldTracker } from "key-input-elements/key-hold-tracker";
import { KeyInput } from "key-input-elements/key-input";
import Hinter from "../lib/hinter-client";
import Blurer from "./blurer-client";
import { isEditable } from "../dom/elements";
import { isSingleLetter } from "../lib/strings";
import { printError } from "../lib/errors";

type KeySettingName =
  | "magicKey"
  | "blurKey"
  | "stickyKey"
  | "actionKey"
  | "cancelKey"
  | "cycleKey";
type SessionMode = "hold" | "sticky";
type KeySettings = Pick<Settings, KeySettingName | "hints">;

const NO_MODIFIERS: ActionOptions = {
  shiftKey: false,
  altKey: false,
  ctrlKey: false,
  metaKey: false,
};

export class KeyboardHandlerContentAll {
  private readonly tracker = new KeyHoldTracker();
  private patterns: Record<KeySettingName, KeyInput | null> = {
    magicKey: null,
    blurKey: null,
    stickyKey: null,
    actionKey: null,
    cancelKey: null,
    cycleKey: null,
  };
  private hintLetters = "";
  private matchedBlacklist: string[] = [];
  private latestBlacklistTicket = 0;
  /**
   * How the session this frame last started was begun: "hold" ends on magic
   * key release, "sticky" only via actionKey/cancelKey. Meaningful only while
   * `hinter.ownsSession`.
   */
  private mode: SessionMode = "hold";

  constructor(
    private readonly blurer: Blurer,
    private readonly hinter: Hinter,
  ) {}

  /**
   * Blacklist results come from async matches. A caller takes a ticket before
   * it starts matching and passes it back with the result, so a result that
   * resolves after a newer match began is discarded.
   */
  newBlacklistTicket(): number {
    return ++this.latestBlacklistTicket;
  }

  setup(settings: KeySettings, matchedBlacklist: string[], ticket: number) {
    this.hintLetters = settings.hints;
    this.patterns = {
      magicKey: KeyInput.parse(settings.magicKey),
      blurKey: KeyInput.parse(settings.blurKey),
      stickyKey: KeyInput.parse(settings.stickyKey),
      actionKey: KeyInput.parse(settings.actionKey),
      cancelKey: KeyInput.parse(settings.cancelKey),
      cycleKey: KeyInput.parse(settings.cycleKey),
    };
    this.updateBlacklist(matchedBlacklist, ticket);
  }

  updateBlacklist(matchedBlacklist: string[], ticket: number) {
    if (ticket !== this.latestBlacklistTicket) return;
    this.matchedBlacklist = matchedBlacklist;
    /* WHY: knavi does nothing on a blacklisted page, so a session that this
       frame started ends without running the action once the page starts
       matching (in-page navigation). Blacklist matching is per frame, and the
       frame that started the session is the page the user is acting on.
       setup() runs this too: a magic key pressed while settings were loading
       starts a session on the previous blacklist state. */
    if (matchedBlacklist.length > 0 && this.hinter.ownsSession) {
      this.endSession(NO_MODIFIERS, false);
    }
  }

  /** Returns true if the event is handled. */
  handleKeydown(event: KeyboardEvent): boolean {
    const stroke = this.tracker.keydown(event);
    const holds = (name: KeySettingName) => stroke.holds(this.patterns[name]);

    /* WHY: a session another frame owns stays visible while this frame
       matches the blacklist. A blacklisted page handles only the key needed
       to end that session and passes every other key to the page. */
    if (this.hinter.isHinting && holds("cancelKey")) {
      this.endSession(modifiers(event), false);
      return true;
    }

    if (this.isBlacklisted()) {
      return false;
    }

    if (this.hinter.isHinting) {
      if (holds("actionKey")) {
        this.endSession(modifiers(event), true);
        return true;
      }
      if (holds("cycleKey")) {
        this.hinter.cycleHint().catch(printError);
        return true;
      }
      if (isSingleLetter(event.key) && this.isHintLetter(event.key)) {
        this.hinter.hitHint(event.key).catch(printError);
        return true;
      }
      if (holds("magicKey")) {
        return true;
      }
    } else {
      if (!isEditing() && holds("magicKey")) {
        this.hinter.attachHints().catch(printError);
        this.mode = "hold";
        return true;
      }
      if (!isEditing() && holds("stickyKey")) {
        this.hinter.attachHints().catch(printError);
        this.mode = "sticky";
        return true;
      }
      if (holds("blurKey")) {
        return this.blurer.blur();
      }
    }
    return false;
  }

  /** Returns true if the event is handled. */
  handleKeyup(event: KeyboardEvent): boolean {
    const stroke = this.tracker.keyup(event);

    if (this.isBlacklisted()) {
      return false;
    }

    if (
      this.hinter.ownsSession &&
      this.mode === "hold" &&
      !stroke.holds(this.patterns.magicKey)
    ) {
      this.endSession(modifiers(event), true);
      return true;
    }
    return false;
  }

  /**
   * Resetting the tracker clears any key left "held" in it
   * because its keyup was lost, e.g. an Action Key that fired a
   * target=_blank action and opened a new tab, stealing focus before keyup
   * arrived. Without this, the stuck key would spuriously match on the next
   * session.
   */
  private endSession(options: ActionOptions, execute: boolean) {
    this.hinter.removeHints(options, execute).catch(printError);
    this.tracker.reset();
  }

  /**
   * WHY: a keydown that moves focus out of this frame (e.g. Tab) loses its
   * keyup here, sticking the key in the tracker; a stuck cycle key then
   * swallows every hint letter as a cycle match.
   */
  handleBlur() {
    this.tracker.reset();
  }

  /**
   * Just hijacks the event when hinting.
   * Returns true if the event is handled.
   */
  handleKeypress() {
    return this.hinter.isHinting && !this.isBlacklisted();
  }

  private isHintLetter(key: string) {
    /* WHY: this frame reloads its settings later than content-root, so its own
       letters can differ from the session's. They only fill in until the
       session's are known. */
    return (this.hinter.hintLetters ?? this.hintLetters).includes(key);
  }

  private isBlacklisted() {
    return this.matchedBlacklist.length > 0;
  }
}

function modifiers({
  shiftKey,
  altKey,
  ctrlKey,
  metaKey,
}: KeyboardEvent): ActionOptions {
  return { shiftKey, altKey, ctrlKey, metaKey };
}

function isEditing() {
  const e = activeElement();
  return e && isEditable(e);
}

function activeElement(): Element | undefined {
  let e: Element | null = document.activeElement;
  const stack: Element[] = [];
  while (e && !stack.includes(e)) {
    stack.unshift(e);
    e = e.shadowRoot?.activeElement ?? null;
  }
  return stack[0];
}
