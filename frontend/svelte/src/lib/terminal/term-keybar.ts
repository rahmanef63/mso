// Touch key bar sequences, plus the sticky-modifier transform ported from the
// legacy key-bar. Soft keyboards have no Esc/Tab/arrows/Ctrl, so interactive
// programs (vim, htop, tmux, agent CLIs) stay usable on a phone. Every entry is
// a raw VT100/xterm byte sequence written straight into the PTY.
export type KeyDef = { label: string; aria: string; seq: string };

export const PRE_KEYS: KeyDef[] = [
  { label: "Esc", aria: "Escape", seq: "\x1b" },
  { label: "Tab", aria: "Tab", seq: "\t" },
  { label: "Enter", aria: "Enter", seq: "\r" },
  { label: "Bksp", aria: "Backspace", seq: "\x7f" },
];

export const NAV_KEYS: KeyDef[] = [
  { label: "Up", aria: "Arrow up", seq: "\x1b[A" },
  { label: "Down", aria: "Arrow down", seq: "\x1b[B" },
  { label: "Left", aria: "Arrow left", seq: "\x1b[D" },
  { label: "Right", aria: "Arrow right", seq: "\x1b[C" },
  { label: "Home", aria: "Home", seq: "\x1b[H" },
  { label: "End", aria: "End", seq: "\x1b[F" },
  { label: "PgUp", aria: "Page up", seq: "\x1b[5~" },
  { label: "PgDn", aria: "Page down", seq: "\x1b[6~" },
];

export const CHORD_KEYS: KeyDef[] = [
  { label: "^C", aria: "Control C: interrupt", seq: "\x03" },
  { label: "^D", aria: "Control D: end of input", seq: "\x04" },
  { label: "^L", aria: "Control L: clear screen", seq: "\x0c" },
  { label: "^Z", aria: "Control Z: suspend", seq: "\x1a" },
  { label: "^R", aria: "Control R: reverse search", seq: "\x12" },
  { label: "^A", aria: "Control A: start of line", seq: "\x01" },
  { label: "^E", aria: "Control E: end of line", seq: "\x05" },
  { label: "^U", aria: "Control U: clear line", seq: "\x15" },
  { label: "^W", aria: "Control W: delete previous word", seq: "\x17" },
];

/** Characters a soft keyboard often hides behind a second page. */
export const SYMBOL_KEYS: KeyDef[] = [
  { label: "|", aria: "Pipe", seq: "|" },
  { label: "~", aria: "Tilde", seq: "~" },
  { label: "/", aria: "Slash", seq: "/" },
  { label: "-", aria: "Dash", seq: "-" },
  { label: "\\", aria: "Backslash", seq: "\\" },
  { label: "_", aria: "Underscore", seq: "_" },
];

export const ALL_KEYS: KeyDef[] = [...PRE_KEYS, ...NAV_KEYS, ...CHORD_KEYS, ...SYMBOL_KEYS];

export const isPrintable = (data: string): boolean =>
  data.length === 1 && data >= " " && data !== "\x7f";

/** Ctrl maps letters to charCode & 0x1f; Alt prefixes ESC. Non-printable input passes through. */
export function applyMods(data: string, ctrl: boolean, alt: boolean): string {
  if (!isPrintable(data)) return data;
  let out = data;
  if (ctrl && /^[a-z]$/i.test(out)) out = String.fromCharCode(out.toUpperCase().charCodeAt(0) & 0x1f);
  return alt ? `\x1b${out}` : out;
}

/** Sticky modifiers apply to one key press, then disarm. */
export function pressWithMods(seq: string, ctrl: boolean, alt: boolean): string {
  const printable = isPrintable(seq);
  return ctrl || alt ? applyMods(seq, ctrl && printable, alt && printable) : seq;
}

/**
 * Transform one xterm `onData` chunk while a sticky modifier is armed. Only a
 * single printable character is rewritten (the classic Ctrl/Alt transform);
 * anything else passes through and disarms nothing, so pastes stay intact.
 */
export function interceptMods(data: string, ctrl: boolean, alt: boolean): { data: string; consumed: boolean } {
  if (!ctrl && !alt) return { data, consumed: false };
  if (!isPrintable(data)) return { data, consumed: false };
  return { data: applyMods(data, ctrl, alt), consumed: true };
}

/** Arrow, Home and End keys in the form the running program asked for, as a hardware keyboard sends them. */
export function cursorKeySeq(seq: string, appCursorKeys: boolean): string {
  return appCursorKeys ? seq.replace(/^\x1b\[([ABCDHF])$/, "\x1bO$1") : seq;
}

/** Text pasted into the terminal: normalize newlines, keep Tab/CR, drop other C0 bytes. */
export function pastePayload(text: string): string {
  return text.replace(/\r\n/g, "\n").replace(/\n/g, "\r").replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, "");
}
