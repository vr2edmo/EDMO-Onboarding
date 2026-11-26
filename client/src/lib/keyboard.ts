const TYPING_TAGS = new Set(['INPUT', 'SELECT', 'TEXTAREA']);

/** True when a key event comes from a control the user is typing in. */
export function isTyping(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  return Boolean(el && (TYPING_TAGS.has(el.tagName) || el.isContentEditable));
}
